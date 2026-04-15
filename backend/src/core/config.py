"""Configuration model for the LangGraph backend."""

from __future__ import annotations

import os
from enum import Enum
from pathlib import Path
from typing import Any, Optional

from dotenv import load_dotenv
from pydantic import BaseModel, Field


class SearchAPI(str, Enum):
    ADVANCED = "advanced"
    DUCKDUCKGO = "duckduckgo"
    TAVILY = "tavily"
    PERPLEXITY = "perplexity"
    SEARXNG = "searxng"


class Configuration(BaseModel):
    llm_provider: str = Field(default="openai")
    llm_api_key: Optional[str] = Field(default=None)

    openai_api_key: Optional[str] = Field(default=None)
    openai_model: str = Field(default="gpt-4.1-mini")
    openai_base_url: str = Field(default="https://api.openai.com/v1")

    deepseek_api_key: Optional[str] = Field(default=None)
    deepseek_model: str = Field(default="deepseek-chat")
    deepseek_base_url: str = Field(default="https://api.deepseek.com/v1")

    planner_model: Optional[str] = Field(default=None)
    researcher_model: Optional[str] = Field(default=None)
    synthesizer_model: Optional[str] = Field(default=None)

    max_planning_tasks: int = Field(default=3)
    max_search_results: int = Field(default=5)
    max_task_retries: int = Field(default=2)
    llm_timeout_seconds: int = Field(default=60)
    sse_heartbeat_seconds: int = Field(default=10, ge=2, le=60)
    researcher_max_concurrency: int = Field(default=4, ge=1, le=16)
    source_credibility_threshold: float = Field(default=0.55, ge=0.0, le=1.0)
    claim_confidence_threshold: float = Field(default=0.55, ge=0.0, le=1.0)
    filter_by_source_credibility: bool = Field(default=False)
    filter_by_claim_confidence: bool = Field(default=False)

    search_api: SearchAPI = Field(default=SearchAPI.DUCKDUCKGO)

    @classmethod
    def from_env(cls, overrides: Optional[dict[str, Any]] = None) -> "Configuration":
        env_path = Path(__file__).resolve().parents[2] / ".env"
        load_dotenv(env_path, override=False)

        raw: dict[str, Any] = {}
        for field_name in cls.model_fields.keys():
            env_value = os.getenv(field_name.upper())
            if env_value is not None:
                raw[field_name] = env_value

        aliases = {
            "llm_provider": os.getenv("LLM_PROVIDER"),
            "llm_api_key": os.getenv("LLM_API_KEY"),
            "openai_api_key": os.getenv("OPENAI_API_KEY"),
            "openai_model": os.getenv("OPENAI_MODEL"),
            "openai_base_url": os.getenv("OPENAI_BASE_URL"),
            "deepseek_api_key": os.getenv("DEEPSEEK_API_KEY"),
            "deepseek_model": os.getenv("DEEPSEEK_MODEL"),
            "deepseek_base_url": os.getenv("DEEPSEEK_BASE_URL"),
            "planner_model": os.getenv("PLANNER_MODEL"),
            "researcher_model": os.getenv("RESEARCHER_MODEL"),
            "synthesizer_model": os.getenv("SYNTHESIZER_MODEL"),
            "search_api": os.getenv("SEARCH_API"),
            "max_planning_tasks": os.getenv("MAX_PLANNING_TASKS"),
            "max_search_results": os.getenv("MAX_SEARCH_RESULTS"),
            "max_task_retries": os.getenv("MAX_TASK_RETRIES"),
            "llm_timeout_seconds": os.getenv("LLM_TIMEOUT_SECONDS"),
            "sse_heartbeat_seconds": os.getenv("SSE_HEARTBEAT_SECONDS"),
            "researcher_max_concurrency": os.getenv("RESEARCHER_MAX_CONCURRENCY"),
            "source_credibility_threshold": os.getenv("SOURCE_CREDIBILITY_THRESHOLD"),
            "claim_confidence_threshold": os.getenv("CLAIM_CONFIDENCE_THRESHOLD"),
            "filter_by_source_credibility": os.getenv("FILTER_BY_SOURCE_CREDIBILITY"),
            "filter_by_claim_confidence": os.getenv("FILTER_BY_CLAIM_CONFIDENCE"),
        }
        for key, value in aliases.items():
            if value is not None:
                raw[key] = value

        if overrides:
            for key, value in overrides.items():
                if value is not None:
                    raw[key] = value

        provider = str(raw.get("llm_provider", "openai")).strip().lower()
        if provider not in {"openai", "deepseek"}:
            raise ValueError("LLM_PROVIDER must be 'openai' or 'deepseek'.")
        raw["llm_provider"] = provider

        return cls(**raw)

    def provider_model(self, role: str) -> str:
        if role == "planner" and self.planner_model:
            return self.planner_model
        if role == "researcher" and self.researcher_model:
            return self.researcher_model
        if role == "synthesizer" and self.synthesizer_model:
            return self.synthesizer_model

        if self.llm_provider == "deepseek":
            return self.deepseek_model
        return self.openai_model

    def provider_api_key(self) -> str:
        if self.llm_provider == "deepseek":
            key = self.deepseek_api_key or self.llm_api_key
            if not key:
                raise ValueError("DEEPSEEK_API_KEY (or LLM_API_KEY) is required for deepseek provider.")
            return key

        key = self.openai_api_key or self.llm_api_key
        if not key:
            raise ValueError("OPENAI_API_KEY (or LLM_API_KEY) is required for openai provider.")
        return key

    def provider_base_url(self) -> str:
        if self.llm_provider == "deepseek":
            return self.deepseek_base_url
        return self.openai_base_url
