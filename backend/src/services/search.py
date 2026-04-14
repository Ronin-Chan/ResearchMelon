"""Web search adapters used by the researcher node."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

from ddgs import DDGS

from core.config import SearchAPI

SUPPORTED_SEARCH_BACKENDS = {SearchAPI.DUCKDUCKGO.value, SearchAPI.ADVANCED.value}


@dataclass
class SearchSource:
    title: str
    url: str
    snippet: str


class WebSearchService:
    def __init__(self, max_results: int = 5) -> None:
        self.max_results = max_results

    def search(self, query: str, requested_backend: str | None) -> tuple[list[SearchSource], str, list[str]]:
        backend = (requested_backend or SearchAPI.DUCKDUCKGO.value).strip().lower()
        notices: list[str] = []

        if backend not in SUPPORTED_SEARCH_BACKENDS:
            notices.append(
                f"Search backend '{backend}' is not available in the LangGraph backend. Falling back to duckduckgo."
            )
            backend = SearchAPI.DUCKDUCKGO.value

        try:
            with DDGS() as ddgs:
                results = list(ddgs.text(query, max_results=self.max_results))
        except Exception as exc:
            notices.append(f"Web search failed: {exc}")
            return [], backend, notices

        sources: list[SearchSource] = []
        for item in results:
            title = str(item.get("title") or "Untitled source").strip()
            url = str(item.get("href") or "").strip()
            snippet = str(item.get("body") or "").strip()
            if not url:
                continue
            sources.append(SearchSource(title=title, url=url, snippet=snippet))

        return sources, backend, notices


def format_sources_for_event(sources: Iterable[SearchSource]) -> str:
    lines: list[str] = []
    for source in sources:
        lines.append(f"* {source.title} : {source.url}")
        lines.append(f"Most relevant content from source: {source.snippet}")
        lines.append("Full source content limited to: snippet-only mode")
        lines.append("")
    return "\n".join(lines).strip()
