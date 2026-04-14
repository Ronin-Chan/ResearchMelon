"""Public agent API powered by a LangGraph workflow."""

from __future__ import annotations

from typing import Any, Iterator

from core.config import Configuration
from models.workflow import SummaryStateOutput, TodoItem
from services.llm import LLMClient
from services.research_graph import ResearchGraphBuilder
from services.search import WebSearchService


class DeepResearchAgent:
    def __init__(self, config: Configuration | None = None) -> None:
        self.config = config or Configuration.from_env()
        self.llm_client = LLMClient(self.config)
        self.search_service = WebSearchService(
            max_results=self.config.max_search_results,
            query_timeout_seconds=max(10, int(self.config.llm_timeout_seconds)),
        )
        self.workflow = ResearchGraphBuilder(
            config=self.config,
            llm_client=self.llm_client,
            search_service=self.search_service,
        )

    def plan(self, topic: str) -> list[dict[str, Any]]:
        tasks, _events = self.workflow.plan(topic=topic, approved_tasks=None)
        return tasks

    def run(self, topic: str, approved_tasks: list[dict[str, Any]] | None = None) -> SummaryStateOutput:
        tasks: dict[int, dict[str, Any]] = {}
        report = ""

        for event in self.run_stream(topic=topic, approved_tasks=approved_tasks):
            event_type = str(event.get("type") or "")
            if event_type == "todo_list":
                event_tasks = event.get("tasks")
                if isinstance(event_tasks, list):
                    tasks = {
                        int(task.get("id", idx + 1)): dict(task)
                        for idx, task in enumerate(event_tasks)
                        if isinstance(task, dict)
                    }
            elif event_type == "task_status":
                task_id = event.get("task_id")
                if isinstance(task_id, str) and task_id.isdigit():
                    task_id = int(task_id)
                if isinstance(task_id, int):
                    merged = dict(tasks.get(task_id, {"id": task_id}))
                    for key in (
                        "title",
                        "intent",
                        "query",
                        "status",
                        "summary",
                        "sources_summary",
                        "source_items",
                        "evidence",
                    ):
                        if key in event and event.get(key) is not None:
                            merged[key] = event.get(key)
                    tasks[task_id] = merged
            elif event_type == "task_summary_chunk":
                task_id = event.get("task_id")
                if isinstance(task_id, str) and task_id.isdigit():
                    task_id = int(task_id)
                if isinstance(task_id, int):
                    merged = dict(tasks.get(task_id, {"id": task_id}))
                    merged["summary"] = f"{merged.get('summary', '')}{event.get('content', '')}"
                    tasks[task_id] = merged
            elif event_type == "sources":
                task_id = event.get("task_id")
                if isinstance(task_id, str) and task_id.isdigit():
                    task_id = int(task_id)
                if isinstance(task_id, int):
                    merged = dict(tasks.get(task_id, {"id": task_id}))
                    merged["sources_summary"] = event.get("sources_summary") or merged.get("sources_summary", "")
                    if isinstance(event.get("source_items"), list):
                        merged["source_items"] = event.get("source_items")
                    tasks[task_id] = merged
            elif event_type == "task_evidence":
                task_id = event.get("task_id")
                if isinstance(task_id, str) and task_id.isdigit():
                    task_id = int(task_id)
                if isinstance(task_id, int):
                    merged = dict(tasks.get(task_id, {"id": task_id}))
                    if isinstance(event.get("evidence"), list):
                        merged["evidence"] = event.get("evidence")
                    tasks[task_id] = merged
            elif event_type == "final_report":
                report = str(event.get("report") or "")

        todo_items = [self._to_todo_item(tasks[key]) for key in sorted(tasks.keys())]
        return SummaryStateOutput(
            running_summary=report,
            report_markdown=report,
            todo_items=todo_items,
        )

    def run_stream(
        self,
        topic: str,
        approved_tasks: list[dict[str, Any]] | None = None,
    ) -> Iterator[dict[str, Any]]:
        try:
            yield {"type": "topic_used", "topic": topic}
            yield {
                "type": "status",
                "message": (
                    "Workflow starting with 3 agents: planner -> researcher -> synthesizer "
                    f"({self.config.llm_provider}, model={self.config.provider_model('planner')})."
                ),
            }
            for event in self.workflow.run_stream(
                topic=topic,
                requested_search_api=self.config.search_api.value,
                approved_tasks=approved_tasks,
            ):
                yield event
            yield {"type": "done"}
        except Exception as exc:  # pragma: no cover
            yield {"type": "error", "code": "workflow_error", "detail": str(exc)}

    @staticmethod
    def _to_todo_item(task: dict[str, Any]) -> TodoItem:
        return TodoItem(
            id=int(task.get("id", 0)),
            title=str(task.get("title") or "Task"),
            intent=str(task.get("intent") or ""),
            query=str(task.get("query") or ""),
            status=str(task.get("status") or "pending"),
            summary=str(task.get("summary") or ""),
            sources_summary=str(task.get("sources_summary") or ""),
            source_items=task.get("source_items") if isinstance(task.get("source_items"), list) else [],
            evidence=task.get("evidence") if isinstance(task.get("evidence"), list) else [],
            note_id=None,
            note_path=None,
        )
