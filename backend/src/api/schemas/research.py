"""Research request/response schemas."""

from __future__ import annotations

from typing import Any

from pydantic import AliasChoices, BaseModel, Field

from core.config import SearchAPI


class ResearchRequest(BaseModel):
    topic: str = Field(..., description="Research topic supplied by the user")
    api_key: str | None = Field(
        default=None,
        validation_alias=AliasChoices("api_key", "apiKey"),
        description="User-provided API key for the selected LLM provider",
    )
    search_api: SearchAPI | None = Field(default=None)
    llm_provider: str | None = Field(default=None, description="openai or deepseek")
    model: str | None = Field(
        default=None, description="Provider model override for this request"
    )
    base_url: str | None = Field(
        default=None, description="Provider base URL override for this request"
    )
    max_planning_tasks: int | None = Field(default=None, ge=1, le=10)
    max_search_results: int | None = Field(default=None, ge=1, le=20)
    max_task_retries: int | None = Field(default=None, ge=0, le=5)
    llm_timeout_seconds: int | None = Field(default=None, ge=5, le=300)
    sse_heartbeat_seconds: int | None = Field(default=None, ge=2, le=60)
    researcher_max_concurrency: int | None = Field(default=None, ge=1, le=16)
    source_credibility_threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    claim_confidence_threshold: float | None = Field(default=None, ge=0.0, le=1.0)
    filter_by_source_credibility: bool | None = Field(default=None)
    filter_by_claim_confidence: bool | None = Field(default=None)
    approved_tasks: list[dict[str, Any]] | None = Field(default=None)


class ResearchResponse(BaseModel):
    run_id: str
    report_markdown: str
    todo_items: list[dict[str, Any]] = Field(default_factory=list)


class TopicAssistResponse(BaseModel):
    topic: str


class PlanResponse(BaseModel):
    tasks: list[dict[str, Any]] = Field(default_factory=list)


class RunSummaryResponse(BaseModel):
    id: str
    topic: str
    status: str
    created_at: str
    updated_at: str
    llm_provider: str | None = None
    model: str | None = None
    search_api: str | None = None
    report_preview: str


class RunDetailResponse(BaseModel):
    id: str
    topic: str
    status: str
    report_markdown: str
    todo_items: list[dict[str, Any]]
    error_message: str | None = None
    created_at: str
    updated_at: str
    llm_provider: str | None = None
    model: str | None = None
    search_api: str | None = None

