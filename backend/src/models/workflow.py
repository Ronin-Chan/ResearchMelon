"""Data models shared by API and workflow layers."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional


@dataclass(kw_only=True)
class TodoItem:
    id: int
    title: str
    intent: str
    query: str
    status: str = field(default="pending")
    summary: Optional[str] = field(default=None)
    sources_summary: Optional[str] = field(default=None)
    source_items: list[dict] = field(default_factory=list)
    evidence: list[dict] = field(default_factory=list)
    note_id: Optional[str] = field(default=None)
    note_path: Optional[str] = field(default=None)


@dataclass(kw_only=True)
class SummaryStateOutput:
    running_summary: str
    report_markdown: str
    todo_items: list[TodoItem] = field(default_factory=list)
