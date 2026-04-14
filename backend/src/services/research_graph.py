"""LangGraph workflow for 3-agent deep research."""

from __future__ import annotations

import operator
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
from services.search import WebSearchService, format_sources_for_event


class ResearchGraphState(TypedDict, total=False):
    topic: str
    requested_search_api: str | None
    tasks: list[dict[str, Any]]
    final_report: str
    events: Annotated[list[dict[str, Any]], operator.add]
    errors: Annotated[list[str], operator.add]


class ResearchGraphBuilder:
    def __init__(self, config: Configuration, llm_client: LLMClient, search_service: WebSearchService) -> None:
        self.config = config
        self.llm = llm_client
        self.search = search_service

    def build(self):
        graph = StateGraph(ResearchGraphState)
        graph.add_node("planner", self._planner_node)
        graph.add_node("researcher", self._researcher_node)
        graph.add_node("synthesizer", self._synthesizer_node)

        graph.add_edge(START, "planner")
        graph.add_edge("planner", "researcher")
        graph.add_edge("researcher", "synthesizer")
        graph.add_edge("synthesizer", END)

        return graph.compile()

    def _planner_node(self, state: ResearchGraphState) -> ResearchGraphState:
        topic = state.get("topic", "").strip()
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
                for index, task in enumerate(raw_tasks[: self.config.max_planning_tasks], start=1):
                    if not isinstance(task, dict):
                        continue
                    title = str(task.get("title") or f"Task {index}").strip()
                    intent = str(task.get("intent") or "Collect reliable information").strip()
                    query = str(task.get("query") or topic).strip() or topic
                    tasks.append(
                        {
                            "id": index,
                            "title": title,
                            "intent": intent,
                            "query": query,
                            "status": "pending",
                            "summary": "",
                            "sources_summary": "",
                            "note_id": None,
                            "note_path": None,
                        }
                    )
        except LLMAuthorizationError:
            raise
        except Exception as exc:
            events.append({"type": "status", "message": f"Planner fallback activated: {exc}"})

        if not tasks:
            tasks = [
                {
                    "id": 1,
                    "title": "Baseline landscape",
                    "intent": "Map current state and key definitions",
                    "query": topic,
                    "status": "pending",
                    "summary": "",
                    "sources_summary": "",
                    "note_id": None,
                    "note_path": None,
                },
                {
                    "id": 2,
                    "title": "Recent developments",
                    "intent": "Identify latest changes and signals",
                    "query": f"{topic} latest developments",
                    "status": "pending",
                    "summary": "",
                    "sources_summary": "",
                    "note_id": None,
                    "note_path": None,
                },
                {
                    "id": 3,
                    "title": "Risks and opportunities",
                    "intent": "Compare upside, downside, and tradeoffs",
                    "query": f"{topic} risks opportunities analysis",
                    "status": "pending",
                    "summary": "",
                    "sources_summary": "",
                    "note_id": None,
                    "note_path": None,
                },
            ][: self.config.max_planning_tasks]

        events.append({"type": "todo_list", "tasks": deepcopy(tasks), "step": 0})
        return {"tasks": tasks, "events": events}

    def _researcher_node(self, state: ResearchGraphState) -> ResearchGraphState:
        tasks = deepcopy(state.get("tasks", []))
        topic = state.get("topic", "")
        requested_backend = state.get("requested_search_api") or self.config.search_api.value

        events: list[dict[str, Any]] = [{"type": "status", "message": "Researcher agent is collecting sources."}]

        for task in tasks:
            task_id = task["id"]
            task["status"] = "in_progress"
            events.append(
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

            query = str(task.get("query") or topic).strip() or topic
            sources, backend, notices = self.search.search(query, requested_backend)
            for notice in notices:
                events.append({"type": "status", "message": notice, "task_id": task_id})

            if not sources:
                task["status"] = "skipped"
                task["summary"] = "No sources were retrieved for this task."
                events.append(
                    {
                        "type": "task_status",
                        "task_id": task_id,
                        "status": "skipped",
                        "title": task.get("title"),
                        "intent": task.get("intent"),
                        "query": task.get("query"),
                        "summary": task["summary"],
                        "sources_summary": "",
                        "note_id": None,
                        "note_path": None,
                    }
                )
                continue

            sources_summary = format_sources_for_event(sources)
            task["sources_summary"] = sources_summary

            events.append(
                {
                    "type": "sources",
                    "task_id": task_id,
                    "latest_sources": sources_summary,
                    "sources_summary": sources_summary,
                    "raw_context": sources_summary,
                    "backend": backend,
                    "note_id": None,
                    "note_path": None,
                }
            )

            try:
                summary = self.llm.complete(
                    system_prompt=RESEARCH_SUMMARY_SYSTEM_PROMPT,
                    user_prompt=build_task_summary_prompt(task, sources_summary),
                    model=self.config.provider_model("researcher"),
                    temperature=0.1,
                    max_tokens=900,
                )
            except LLMAuthorizationError:
                raise
            except Exception as exc:
                summary = f"Task summary generation failed: {exc}"

            task["summary"] = summary
            task["status"] = "completed"

            events.append(
                {
                    "type": "task_summary_chunk",
                    "task_id": task_id,
                    "content": summary,
                    "note_id": None,
                }
            )
            events.append(
                {
                    "type": "task_status",
                    "task_id": task_id,
                    "status": "completed",
                    "title": task.get("title"),
                    "intent": task.get("intent"),
                    "query": task.get("query"),
                    "summary": summary,
                    "sources_summary": sources_summary,
                    "note_id": None,
                    "note_path": None,
                }
            )

        return {"tasks": tasks, "events": events}

    def _synthesizer_node(self, state: ResearchGraphState) -> ResearchGraphState:
        topic = state.get("topic", "")
        tasks = deepcopy(state.get("tasks", []))
        completed = [task for task in tasks if task.get("status") == "completed"]

        events: list[dict[str, Any]] = [{"type": "status", "message": "Synthesizer agent is drafting the final report."}]

        try:
            report = self.llm.complete(
                system_prompt=REPORT_SYSTEM_PROMPT,
                user_prompt=build_report_prompt(topic, completed),
                model=self.config.provider_model("synthesizer"),
                temperature=0.1,
                max_tokens=2200,
            )
        except LLMAuthorizationError:
            raise
        except Exception as exc:
            lines = [f"# Research Report\n\nTopic: {topic}\n", "## Task Outcomes"]
            for task in completed:
                lines.append(f"- {task.get('title')}: {task.get('summary')}")
            lines.append(f"\nReport generation fallback used due to error: {exc}")
            report = "\n".join(lines)

        events.append({"type": "final_report", "report": report, "note_id": None, "note_path": None})
        return {"final_report": report, "events": events}
