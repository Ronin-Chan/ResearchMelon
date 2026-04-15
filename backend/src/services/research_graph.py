"""LangGraph-based workflow orchestration for deep research."""

from __future__ import annotations

import operator
import queue
import re
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from typing import Annotated, Any, TypedDict

from langgraph.graph import END, START, StateGraph

from core.config import Configuration
from services.llm import LLMClient, LLMAuthorizationError
from services.prompts import (
    PLANNER_SYSTEM_PROMPT,
    REPORT_SYSTEM_PROMPT,
    RESEARCH_SUMMARY_SYSTEM_PROMPT,
    build_planner_prompt,
    build_report_prompt,
    build_task_summary_prompt,
)
from services.search import WebSearchService, format_sources_for_event, source_to_dict


class ResearchGraphState(TypedDict, total=False):
    topic: str
    requested_search_api: str | None
    approved_tasks: list[dict[str, Any]] | None
    tasks: list[dict[str, Any]]
    completed_tasks: list[dict[str, Any]]
    final_report: str
    events: Annotated[list[dict[str, Any]], operator.add]
    errors: Annotated[list[str], operator.add]
    emitter: Callable[[dict[str, Any]], None]


class ResearchGraphBuilder:
    def __init__(self, config: Configuration, llm_client: LLMClient, search_service: WebSearchService) -> None:
        self.config = config
        self.llm = llm_client
        self.search = search_service
        self._graph = self._build_graph()

    def _build_graph(self):
        graph = StateGraph(ResearchGraphState)
        graph.add_node("plan", self._plan_node)
        graph.add_node("research", self._research_node)
        graph.add_node("synthesize", self._synthesize_node)

        graph.add_edge(START, "plan")
        graph.add_conditional_edges(
            "plan",
            self._route_after_plan,
            {
                "research": "research",
                "end": END,
            },
        )
        graph.add_edge("research", "synthesize")
        graph.add_edge("synthesize", END)
        return graph.compile()

    @staticmethod
    def _emit(state: ResearchGraphState, event: dict[str, Any]) -> None:
        emitter = state.get("emitter")
        if callable(emitter):
            emitter(event)

    @staticmethod
    def _route_after_plan(state: ResearchGraphState) -> str:
        tasks = state.get("tasks")
        if isinstance(tasks, list) and tasks:
            return "research"
        return "end"

    def plan(self, topic: str, approved_tasks: list[dict[str, Any]] | None = None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        if approved_tasks:
            tasks = self._normalize_tasks(approved_tasks, topic)
            events = [
                {"type": "status", "message": "Using user-approved task list."},
                {"type": "todo_list", "tasks": deepcopy(tasks), "step": 0},
            ]
            return tasks, events

        tasks, planner_events = self._planner_node(topic)
        return tasks, planner_events

    def run_stream(
        self,
        *,
        topic: str,
        requested_search_api: str | None,
        approved_tasks: list[dict[str, Any]] | None = None,
    ) -> Iterator[dict[str, Any]]:
        event_queue: queue.Queue[dict[str, Any] | None] = queue.Queue()

        def emit(event: dict[str, Any]) -> None:
            event_queue.put(event)

        def run_graph() -> None:
            try:
                self._graph.invoke(
                    {
                        "topic": topic,
                        "requested_search_api": requested_search_api,
                        "approved_tasks": approved_tasks,
                        "emitter": emit,
                    }
                )
            except Exception as exc:
                emit({"type": "error", "detail": str(exc)})
            finally:
                event_queue.put(None)

        producer = threading.Thread(target=run_graph, daemon=True)
        producer.start()

        while True:
            event = event_queue.get()
            if event is None:
                break
            yield event

    def _plan_node(self, state: ResearchGraphState) -> ResearchGraphState:
        topic = str(state.get("topic") or "").strip()
        approved_tasks = state.get("approved_tasks")
        tasks, planner_events = self.plan(topic, approved_tasks)
        for event in planner_events:
            self._emit(state, event)

        if not tasks:
            self._emit(state, {"type": "error", "detail": "Planner produced no tasks."})

        return {
            "tasks": tasks,
            "completed_tasks": [],
        }

    def _research_node(self, state: ResearchGraphState) -> ResearchGraphState:
        tasks = state.get("tasks") if isinstance(state.get("tasks"), list) else []
        if not tasks:
            return {"completed_tasks": []}

        requested_backend = str(
            state.get("requested_search_api") or self.config.search_api.value
        )

        self._emit(
            state,
            {
                "type": "status",
                "message": "Researcher agent is collecting and validating sources in parallel.",
            },
        )
        max_workers = min(max(1, int(self.config.researcher_max_concurrency)), max(1, len(tasks)))
        self._emit(
            state,
            {
                "type": "status",
                "message": (
                    f"Researcher concurrency set to {max_workers} workers "
                    f"(configured={self.config.researcher_max_concurrency}, tasks={len(tasks)})."
                ),
            },
        )

        task_by_id: dict[int, dict[str, Any]] = {int(task["id"]): deepcopy(task) for task in tasks}
        work_queue: queue.Queue[dict[str, Any]] = queue.Queue()

        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            future_to_task_id: dict[Any, int] = {}
            for task in tasks:
                future = executor.submit(
                    self._research_task_worker,
                    str(state.get("topic") or ""),
                    requested_backend,
                    deepcopy(task),
                    work_queue,
                )
                future_to_task_id[future] = int(task.get("id", 0))

            completed = 0
            total = len(tasks)
            started_at = time.perf_counter()
            idle_warning_seconds = max(8, int(self.config.sse_heartbeat_seconds))
            hard_timeout_seconds = max(
                60,
                int(self.config.llm_timeout_seconds) * 3 * max(1, len(tasks)),
            )
            while completed < total:
                elapsed = time.perf_counter() - started_at
                if elapsed >= hard_timeout_seconds:
                    pending_ids = sorted(
                        task_id
                        for task_id, snapshot in task_by_id.items()
                        if str(snapshot.get("status") or "pending") in {"pending", "in_progress"}
                    )
                    self._emit(
                        state,
                        {
                            "type": "status",
                            "message": (
                                "Research stage timeout reached; marking remaining tasks as failed "
                                f"(pending={pending_ids})."
                            ),
                        },
                    )
                    for task_id in pending_ids:
                        snapshot = dict(task_by_id.get(task_id, {"id": task_id}))
                        snapshot["status"] = "failed"
                        snapshot["summary"] = (
                            f"Task timed out after {hard_timeout_seconds}s while waiting for worker completion."
                        )
                        snapshot.setdefault("sources_summary", "")
                        snapshot.setdefault("source_items", [])
                        snapshot.setdefault("evidence", [])
                        task_by_id[task_id] = snapshot
                        self._emit(
                            state,
                            {
                                "type": "task_status",
                                "task_id": task_id,
                                "status": "failed",
                                "title": snapshot.get("title"),
                                "intent": snapshot.get("intent"),
                                "query": snapshot.get("query"),
                                "summary": snapshot.get("summary"),
                                "sources_summary": snapshot.get("sources_summary"),
                                "source_items": snapshot.get("source_items"),
                                "evidence": snapshot.get("evidence"),
                            },
                        )
                    break

                try:
                    event = work_queue.get(timeout=idle_warning_seconds)
                except queue.Empty:
                    self._emit(
                        state,
                        {
                            "type": "status",
                            "message": (
                                "Research workers are still running; waiting for task updates..."
                            ),
                        },
                    )
                    continue

                if event.get("type") == "_task_done":
                    completed += 1
                    finished_task = event.get("task")
                    if isinstance(finished_task, dict):
                        task_id = int(finished_task.get("id", 0))
                        if task_id in task_by_id:
                            task_by_id[task_id] = finished_task
                    continue
                self._emit(state, event)

            for future, task_id in future_to_task_id.items():
                if not future.done():
                    future.cancel()
                    continue
                try:
                    future.result()
                except Exception as exc:
                    snapshot = dict(task_by_id.get(task_id, {"id": task_id}))
                    if str(snapshot.get("status") or "") != "failed":
                        snapshot["status"] = "failed"
                        snapshot["summary"] = f"Task worker crashed: {exc}"
                        snapshot.setdefault("sources_summary", "")
                        snapshot.setdefault("source_items", [])
                        snapshot.setdefault("evidence", [])
                        task_by_id[task_id] = snapshot
                        self._emit(
                            state,
                            {
                                "type": "task_status",
                                "task_id": task_id,
                                "status": "failed",
                                "title": snapshot.get("title"),
                                "intent": snapshot.get("intent"),
                                "query": snapshot.get("query"),
                                "summary": snapshot.get("summary"),
                                "sources_summary": snapshot.get("sources_summary"),
                                "source_items": snapshot.get("source_items"),
                                "evidence": snapshot.get("evidence"),
                            },
                        )

        completed_tasks = [task_by_id[key] for key in sorted(task_by_id.keys())]
        return {"completed_tasks": completed_tasks}

    def _synthesize_node(self, state: ResearchGraphState) -> ResearchGraphState:
        completed_tasks = state.get("completed_tasks")
        if not isinstance(completed_tasks, list):
            completed_tasks = []

        self._emit(
            state,
            {"type": "status", "message": "Synthesizer agent is drafting the final report."},
        )
        report = self._synthesize_report(str(state.get("topic") or ""), completed_tasks)
        self._emit(
            state,
            {"type": "final_report", "report": report, "note_id": None, "note_path": None},
        )
        return {"final_report": report}

    def _planner_node(self, topic: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        events: list[dict[str, Any]] = [{"type": "status", "message": "Planner agent is decomposing the topic."}]
        tasks: list[dict[str, Any]] = []

        try:
            payload = self.llm.complete_json(
                system_prompt=PLANNER_SYSTEM_PROMPT,
                user_prompt=build_planner_prompt(topic, self.config.max_planning_tasks),
                model=self.config.provider_model("planner"),
                required_key="tasks",
            )
            raw_tasks = payload.get("tasks")
            if isinstance(raw_tasks, list):
                tasks = self._normalize_tasks(raw_tasks, topic)
        except LLMAuthorizationError:
            raise
        except Exception as exc:
            events.append({"type": "status", "message": f"Planner fallback activated: {exc}"})

        if not tasks:
            tasks = self._normalize_tasks(
                [
                    {
                        "id": 1,
                        "title": "Baseline landscape",
                        "intent": "Map current state and key definitions",
                        "query": topic,
                    },
                    {
                        "id": 2,
                        "title": "Recent developments",
                        "intent": "Identify latest changes and signals",
                        "query": f"{topic} latest developments",
                    },
                    {
                        "id": 3,
                        "title": "Risks and opportunities",
                        "intent": "Compare upside, downside, and tradeoffs",
                        "query": f"{topic} risks opportunities analysis",
                    },
                ][: self.config.max_planning_tasks],
                topic,
            )

        events.append({"type": "todo_list", "tasks": deepcopy(tasks), "step": 0})
        return tasks, events

    def _normalize_tasks(self, raw_tasks: list[dict[str, Any]], topic: str) -> list[dict[str, Any]]:
        tasks: list[dict[str, Any]] = []
        for index, task in enumerate(raw_tasks[: self.config.max_planning_tasks], start=1):
            if not isinstance(task, dict):
                continue
            title = str(task.get("title") or f"Task {index}").strip()
            intent = str(task.get("intent") or "Collect reliable information").strip()
            query = str(task.get("query") or topic).strip() or topic
            task_id = task.get("id")
            if isinstance(task_id, int):
                normalized_id = task_id
            elif isinstance(task_id, str) and task_id.isdigit():
                normalized_id = int(task_id)
            else:
                normalized_id = index

            tasks.append(
                {
                    "id": normalized_id,
                    "title": title,
                    "intent": intent,
                    "query": query,
                    "status": "pending",
                    "summary": "",
                    "sources_summary": "",
                    "source_items": [],
                    "evidence": [],
                    "note_id": None,
                    "note_path": None,
                }
            )
        return tasks

    def _research_task_worker(
        self,
        topic: str,
        requested_backend: str,
        task: dict[str, Any],
        out_queue: queue.Queue[dict[str, Any]],
    ) -> None:
        task_id = int(task.get("id", 0))
        task_started = time.perf_counter()

        def emit(event: dict[str, Any]) -> None:
            out_queue.put(event)

        done_emitted = False
        try:
            local_llm = LLMClient(self.config)
            task["status"] = "in_progress"
            emit({"type": "task_metrics", "task_id": task_id, "phase": "started", "elapsed_ms": 0})
            emit(
                {
                    "type": "task_status",
                    "task_id": task_id,
                    "status": "in_progress",
                    "title": task.get("title"),
                    "intent": task.get("intent"),
                    "query": task.get("query"),
                    "note_id": None,
                    "note_path": None,
                }
            )
            emit(
                {
                    "type": "status",
                    "task_id": task_id,
                    "message": f"Task {task_id} started web search: {task.get('query')}",
                }
            )

            query = str(task.get("query") or topic).strip() or topic
            sources, backend, notices = self.search.search(query, requested_backend)
            for notice in notices:
                emit({"type": "status", "message": notice, "task_id": task_id})

            if not sources:
                task["status"] = "skipped"
                task["summary"] = "No sources were retrieved for this task."
                emit(
                    {
                        "type": "task_status",
                        "task_id": task_id,
                        "status": "skipped",
                        "title": task.get("title"),
                        "intent": task.get("intent"),
                        "query": task.get("query"),
                        "summary": task["summary"],
                        "sources_summary": "",
                        "source_items": [],
                        "evidence": [],
                        "note_id": None,
                        "note_path": None,
                    }
                )
                emit(
                    {
                        "type": "task_metrics",
                        "task_id": task_id,
                        "phase": "finished",
                        "elapsed_ms": int((time.perf_counter() - task_started) * 1000),
                    }
                )
                emit({"type": "_task_done", "task": task})
                done_emitted = True
                return

            source_items = [source_to_dict(source) for source in sources]
            sources_summary = format_sources_for_event(sources)
            task["sources_summary"] = sources_summary
            task["source_items"] = source_items

            emit(
                {
                    "type": "sources",
                    "task_id": task_id,
                    "latest_sources": sources_summary,
                    "sources_summary": sources_summary,
                    "source_items": source_items,
                    "raw_context": sources_summary,
                    "backend": backend,
                    "note_id": None,
                    "note_path": None,
                }
            )

            summary_pieces: list[str] = []
            try:
                for chunk in local_llm.complete_stream(
                    system_prompt=RESEARCH_SUMMARY_SYSTEM_PROMPT,
                    user_prompt=build_task_summary_prompt(task, sources_summary),
                    model=self.config.provider_model("researcher"),
                    temperature=0.1,
                    max_tokens=900,
                ):
                    summary_pieces.append(chunk)
                    emit(
                        {
                            "type": "task_summary_chunk",
                            "task_id": task_id,
                            "content": chunk,
                            "note_id": None,
                        }
                    )
            except LLMAuthorizationError:
                raise
            except Exception:
                fallback_summary = local_llm.complete(
                    system_prompt=RESEARCH_SUMMARY_SYSTEM_PROMPT,
                    user_prompt=build_task_summary_prompt(task, sources_summary),
                    model=self.config.provider_model("researcher"),
                    temperature=0.1,
                    max_tokens=900,
                )
                summary_pieces = [fallback_summary]
                emit(
                    {
                        "type": "task_summary_chunk",
                        "task_id": task_id,
                        "content": fallback_summary,
                        "note_id": None,
                    }
                )

            summary = "".join(summary_pieces).strip()
            task["summary"] = summary
            task["status"] = "completed"
            task["evidence"] = self._apply_evidence_filters(
                self._build_evidence(summary, source_items)
            )

            emit(
                {
                    "type": "task_status",
                    "task_id": task_id,
                    "status": "completed",
                    "title": task.get("title"),
                    "intent": task.get("intent"),
                    "query": task.get("query"),
                    "summary": summary,
                    "sources_summary": sources_summary,
                    "source_items": source_items,
                    "evidence": task["evidence"],
                    "note_id": None,
                    "note_path": None,
                }
            )
            emit({"type": "task_evidence", "task_id": task_id, "evidence": task["evidence"]})
            emit(
                {
                    "type": "task_metrics",
                    "task_id": task_id,
                    "phase": "finished",
                    "elapsed_ms": int((time.perf_counter() - task_started) * 1000),
                }
            )
            emit({"type": "_task_done", "task": task})
            done_emitted = True
        except LLMAuthorizationError as exc:
            task["status"] = "failed"
            task["summary"] = str(exc)
            emit({"type": "error", "detail": str(exc), "task_id": task_id})
            emit(
                {
                    "type": "task_status",
                    "task_id": task_id,
                    "status": "failed",
                    "title": task.get("title"),
                    "intent": task.get("intent"),
                    "query": task.get("query"),
                    "summary": task["summary"],
                    "sources_summary": task.get("sources_summary", ""),
                    "source_items": task.get("source_items", []),
                    "evidence": task.get("evidence", []),
                }
            )
            emit(
                {
                    "type": "task_metrics",
                    "task_id": task_id,
                    "phase": "failed",
                    "elapsed_ms": int((time.perf_counter() - task_started) * 1000),
                }
            )
            emit({"type": "_task_done", "task": task})
            done_emitted = True
        except Exception as exc:
            task["status"] = "failed"
            task["summary"] = f"Task processing failed: {exc}"
            emit(
                {
                    "type": "task_status",
                    "task_id": task_id,
                    "status": "failed",
                    "title": task.get("title"),
                    "intent": task.get("intent"),
                    "query": task.get("query"),
                    "summary": task["summary"],
                    "sources_summary": task.get("sources_summary", ""),
                    "source_items": task.get("source_items", []),
                    "evidence": task.get("evidence", []),
                }
            )
            emit(
                {
                    "type": "task_metrics",
                    "task_id": task_id,
                    "phase": "failed",
                    "elapsed_ms": int((time.perf_counter() - task_started) * 1000),
                }
            )
            emit({"type": "_task_done", "task": task})
            done_emitted = True
        finally:
            if not done_emitted:
                emit({"type": "_task_done", "task": task})

    def _synthesize_report(self, topic: str, tasks: list[dict[str, Any]]) -> str:
        completed = [task for task in tasks if task.get("status") == "completed"]
        prepared_completed = [self._prepare_task_for_report(task) for task in completed]
        try:
            report = self.llm.complete(
                system_prompt=REPORT_SYSTEM_PROMPT,
                user_prompt=build_report_prompt(topic, prepared_completed),
                model=self.config.provider_model("synthesizer"),
                temperature=0.1,
                max_tokens=2200,
            )
            return report
        except LLMAuthorizationError:
            raise
        except Exception as exc:
            lines = [f"# Research Report\n\nTopic: {topic}\n", "## Task Outcomes"]
            for task in prepared_completed:
                lines.append(f"- {task.get('title')}: {task.get('summary')}")
            lines.append(f"\nReport generation fallback used due to error: {exc}")
            return "\n".join(lines)

    @staticmethod
    def _tokenize(text: str) -> set[str]:
        return {
            token
            for token in re.findall(r"[a-zA-Z][a-zA-Z0-9_-]{2,}", text.lower())
            if token not in {"the", "and", "for", "with", "from", "that", "this"}
        }

    def _build_evidence(self, summary: str, source_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not summary or not source_items:
            return []

        sentences = [segment.strip() for segment in re.split(r"(?<=[.!?])\s+", summary) if segment.strip()]
        evidence: list[dict[str, Any]] = []

        for sentence in sentences[:8]:
            sentence_tokens = self._tokenize(sentence)
            if not sentence_tokens:
                continue

            scored_sources: list[tuple[float, dict[str, Any]]] = []
            for source in source_items:
                pool = f"{source.get('snippet', '')} {source.get('page_excerpt', '')}"
                source_tokens = self._tokenize(pool)
                if not source_tokens:
                    continue
                overlap = sentence_tokens.intersection(source_tokens)
                score = len(overlap) / max(len(sentence_tokens), 1)
                if score <= 0:
                    continue
                weighted = score * (0.6 + 0.4 * float(source.get("credibility_score", 0.0)))
                scored_sources.append((weighted, source))

            if not scored_sources:
                continue

            scored_sources.sort(key=lambda item: item[0], reverse=True)
            top = scored_sources[:2]
            confidence = min(0.99, round(sum(item[0] for item in top), 3))
            evidence.append(
                {
                    "claim": sentence,
                    "confidence": confidence,
                    "sources": [
                        {
                            "title": src.get("title"),
                            "url": src.get("url"),
                            "credibility_score": src.get("credibility_score"),
                            "citation_validated": src.get("citation_validated"),
                        }
                        for _, src in top
                    ],
                }
            )

        return evidence

    def _apply_evidence_filters(self, evidence: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not self.config.filter_by_claim_confidence and not self.config.filter_by_source_credibility:
            return evidence

        claim_threshold = float(self.config.claim_confidence_threshold)
        filtered: list[dict[str, Any]] = []

        for item in evidence:
            confidence = float(item.get("confidence") or 0.0)
            if self.config.filter_by_claim_confidence and confidence < claim_threshold:
                continue

            next_item = dict(item)
            sources = next_item.get("sources")
            if isinstance(sources, list) and self.config.filter_by_source_credibility:
                trusted_sources = [source for source in sources if self._is_trusted_source(source)]
                if not trusted_sources:
                    continue
                next_item["sources"] = trusted_sources
            filtered.append(next_item)
        return filtered

    def _prepare_task_for_report(self, task: dict[str, Any]) -> dict[str, Any]:
        prepared = dict(task)
        source_items = prepared.get("source_items")
        evidence = prepared.get("evidence")

        if isinstance(evidence, list):
            prepared["evidence"] = self._apply_evidence_filters(evidence)

        if self.config.filter_by_source_credibility and isinstance(source_items, list):
            trusted_sources = [source for source in source_items if self._is_trusted_source(source)]
            prepared["source_items"] = trusted_sources
            prepared["sources_summary"] = self._format_sources_summary(trusted_sources)
        return prepared

    def _is_trusted_source(self, source: dict[str, Any]) -> bool:
        score = float(source.get("credibility_score") or 0.0)
        validated = bool(source.get("citation_validated"))
        return score >= float(self.config.source_credibility_threshold) and validated

    @staticmethod
    def _format_sources_summary(source_items: list[dict[str, Any]]) -> str:
        if not source_items:
            return "No sources matched the configured source credibility filter."
        lines: list[str] = []
        for source in source_items:
            lines.append(f"* {source.get('title') or 'Untitled'} : {source.get('url') or ''}")
            lines.append(f"Most relevant content from source: {source.get('snippet') or ''}")
            lines.append(
                "Credibility: "
                f"{float(source.get('credibility_score') or 0.0):.2f} | Citation validated: "
                f"{'yes' if source.get('citation_validated') else 'no'} | Domain: {source.get('domain') or 'unknown'}"
            )
            lines.append("")
        return "\n".join(lines).strip()
