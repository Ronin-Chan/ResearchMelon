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
        self.search_service = WebSearchService(max_results=self.config.max_search_results)
        self.graph = ResearchGraphBuilder(
            config=self.config,
            llm_client=self.llm_client,
            search_service=self.search_service,
        ).build()

    def run(self, topic: str) -> SummaryStateOutput:
        initial_state = {
            "topic": topic,
            "requested_search_api": self.config.search_api.value,
            "tasks": [],
            "events": [],
            "errors": [],
        }
        result = self.graph.invoke(initial_state)

        todo_items = [self._to_todo_item(task) for task in result.get("tasks", [])]
        report = str(result.get("final_report") or "")

        return SummaryStateOutput(
            running_summary=report,
            report_markdown=report,
            todo_items=todo_items,
        )

    def run_stream(self, topic: str) -> Iterator[dict[str, Any]]:
        initial_state = {
            "topic": topic,
            "requested_search_api": self.config.search_api.value,
            "tasks": [],
            "events": [],
            "errors": [],
        }

        try:
            yield {
                "type": "status",
                "message": (
                    "Workflow starting with 3 agents: planner -> researcher -> synthesizer "
                    f"({self.config.llm_provider}, model={self.config.provider_model('planner')})."
                ),
            }
            for update in self.graph.stream(initial_state, stream_mode="updates"):
                for node_update in update.values():
                    events = node_update.get("events", []) if isinstance(node_update, dict) else []
                    for event in events:
                        yield event
            yield {"type": "done"}
        except Exception as exc:  # pragma: no cover
            yield {"type": "error", "detail": str(exc)}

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
            note_id=None,
            note_path=None,
        )
