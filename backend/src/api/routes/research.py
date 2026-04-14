"""Research API routes and request orchestration."""

from __future__ import annotations

import json
from typing import Any, Iterator

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from api.schemas.research import (
    ResearchRequest,
    ResearchResponse,
    RunDetailResponse,
    RunSummaryResponse,
    TopicAssistResponse,
)
from core.auth import get_current_user
from core.config import Configuration
from core.database import ResearchRun, User, get_db
from services.llm import LLMAuthorizationError, LLMClient
from services.research_agent import DeepResearchAgent

router = APIRouter(prefix="/research")


def _build_config(
    payload: ResearchRequest, header_api_key: str | None = None
) -> Configuration:
    api_key = (payload.api_key or header_api_key or "").strip()
    if not api_key:
        raise ValueError(
            "api_key is required in request payload (or x-api-key header)."
        )

    overrides: dict[str, Any] = {"llm_api_key": api_key}
    if payload.llm_provider is not None:
        overrides["llm_provider"] = payload.llm_provider
    provider = (payload.llm_provider or "").strip().lower()
    if provider == "deepseek":
        overrides["deepseek_api_key"] = api_key
    else:
        overrides["openai_api_key"] = api_key

    if payload.model is not None:
        overrides["deepseek_model" if provider == "deepseek" else "openai_model"] = (
            payload.model
        )
    if payload.base_url is not None:
        overrides[
            "deepseek_base_url" if provider == "deepseek" else "openai_base_url"
        ] = payload.base_url
    if payload.search_api is not None:
        overrides["search_api"] = payload.search_api
    if payload.max_planning_tasks is not None:
        overrides["max_planning_tasks"] = payload.max_planning_tasks
    if payload.max_search_results is not None:
        overrides["max_search_results"] = payload.max_search_results
    if payload.max_task_retries is not None:
        overrides["max_task_retries"] = payload.max_task_retries
    if payload.llm_timeout_seconds is not None:
        overrides["llm_timeout_seconds"] = payload.llm_timeout_seconds

    return Configuration.from_env(overrides=overrides)


def _normalize_task_id(task_id: Any) -> int | None:
    if isinstance(task_id, int):
        return task_id
    if isinstance(task_id, str):
        try:
            return int(task_id)
        except ValueError:
            return None
    return None


def _update_task_snapshot(
    task_snapshot: list[dict[str, Any]], event: dict[str, Any]
) -> list[dict[str, Any]]:
    event_type = str(event.get("type") or "")
    if event_type == "todo_list":
        tasks = event.get("tasks")
        if isinstance(tasks, list):
            return [t for t in tasks if isinstance(t, dict)]
        return task_snapshot

    if event_type in {"task_status", "sources", "task_summary_chunk"}:
        task_id = _normalize_task_id(event.get("task_id"))
        if task_id is None:
            return task_snapshot
        for idx, task in enumerate(task_snapshot):
            if _normalize_task_id(task.get("id")) != task_id:
                continue
            merged = dict(task)
            if event_type == "task_summary_chunk":
                merged["summary"] = (
                    f"{merged.get('summary', '')}{event.get('content', '')}"
                )
            else:
                for key in (
                    "title",
                    "intent",
                    "query",
                    "status",
                    "summary",
                    "sources_summary",
                ):
                    if key in event and event[key] is not None:
                        merged[key] = event[key]
            task_snapshot[idx] = merged
            break
    return task_snapshot


def _run_to_summary_payload(run: ResearchRun) -> RunSummaryResponse:
    preview = (run.report_markdown or "").strip()
    if len(preview) > 200:
        preview = f"{preview[:200].rstrip()}..."
    return RunSummaryResponse(
        id=run.id,
        topic=run.topic,
        status=run.status,
        created_at=run.created_at.isoformat(),
        updated_at=run.updated_at.isoformat(),
        llm_provider=run.llm_provider,
        model=run.model,
        search_api=run.search_api,
        report_preview=preview,
    )


def _run_to_detail_payload(run: ResearchRun) -> RunDetailResponse:
    return RunDetailResponse(
        id=run.id,
        topic=run.topic,
        status=run.status,
        report_markdown=run.report_markdown or "",
        todo_items=run.todo_items or [],
        error_message=run.error_message,
        created_at=run.created_at.isoformat(),
        updated_at=run.updated_at.isoformat(),
        llm_provider=run.llm_provider,
        model=run.model,
        search_api=run.search_api,
    )


@router.get("/history", response_model=list[RunSummaryResponse])
def history(
    current_user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> list[RunSummaryResponse]:
    rows = (
        db.query(ResearchRun)
        .filter(ResearchRun.user_id == current_user.id)
        .order_by(ResearchRun.created_at.desc())
        .all()
    )
    return [_run_to_summary_payload(row) for row in rows]


@router.get("/history/{run_id}", response_model=RunDetailResponse)
def history_detail(
    run_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> RunDetailResponse:
    row = (
        db.query(ResearchRun)
        .filter(ResearchRun.id == run_id, ResearchRun.user_id == current_user.id)
        .first()
    )
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Research run not found."
        )
    return _run_to_detail_payload(row)


@router.post("/topic-assist", response_model=TopicAssistResponse)
def assist_topic(
    payload: ResearchRequest,
    request: Request,
    _current_user: User = Depends(get_current_user),
) -> TopicAssistResponse:
    topic_hint = payload.topic.strip()
    if not topic_hint:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a short topic hint first.",
        )

    try:
        config = _build_config(payload, header_api_key=request.headers.get("x-api-key"))
        llm = LLMClient(config)
        model = payload.model or config.provider_model("planner")
        suggestion = llm.complete(
            system_prompt=(
                "You help users turn rough research hints into a strong research topic. "
                "Return exactly one concise topic line, no bullets, no markdown, no preface."
            ),
            user_prompt=(
                f"User hint: {topic_hint}\n\n"
                "Generate one polished, specific, researchable topic title that captures "
                "scope, intent, and likely comparison/analysis dimensions. "
                "Keep it under 24 words."
            ),
            model=model,
            temperature=0.4,
            max_tokens=120,
        )
        cleaned = suggestion.strip().strip('"').strip("'")
        if cleaned.lower().startswith("topic:"):
            cleaned = cleaned.split(":", 1)[1].strip()
        if not cleaned:
            cleaned = topic_hint
        return TopicAssistResponse(topic=cleaned)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LLMAuthorizationError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=500, detail=f"Topic assist failed: {exc}") from exc


@router.post("", response_model=ResearchResponse)
def run_research(
    payload: ResearchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchResponse:
    try:
        config = _build_config(payload, header_api_key=request.headers.get("x-api-key"))
        agent = DeepResearchAgent(config=config)
        result = agent.run(payload.topic)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=500, detail=f"Research failed: {exc}") from exc

    todo_payload = [
        {
            "id": item.id,
            "title": item.title,
            "intent": item.intent,
            "query": item.query,
            "status": item.status,
            "summary": item.summary,
            "sources_summary": item.sources_summary,
            "note_id": item.note_id,
            "note_path": item.note_path,
        }
        for item in result.todo_items
    ]

    run = ResearchRun(
        user_id=current_user.id,
        topic=payload.topic.strip(),
        status="completed",
        report_markdown=result.report_markdown,
        todo_items=todo_payload,
        llm_provider=config.llm_provider,
        model=payload.model or config.provider_model("synthesizer"),
        search_api=config.search_api.value,
        error_message=None,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    return ResearchResponse(
        run_id=run.id,
        report_markdown=result.report_markdown,
        todo_items=todo_payload,
    )


@router.post("/stream")
def stream_research(
    payload: ResearchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    try:
        config = _build_config(payload, header_api_key=request.headers.get("x-api-key"))
        agent = DeepResearchAgent(config=config)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    run = ResearchRun(
        user_id=current_user.id,
        topic=payload.topic.strip(),
        status="running",
        report_markdown="",
        todo_items=[],
        llm_provider=config.llm_provider,
        model=payload.model or config.provider_model("synthesizer"),
        search_api=config.search_api.value,
        error_message=None,
    )
    db.add(run)
    db.commit()
    db.refresh(run)

    def event_iterator() -> Iterator[str]:
        task_snapshot: list[dict[str, Any]] = []
        final_report = ""
        run_status = "running"
        error_detail: str | None = None
        try:
            started_event = {"type": "run_started", "run_id": run.id}
            yield f"data: {json.dumps(started_event, ensure_ascii=False)}\n\n"

            for event in agent.run_stream(payload.topic):
                task_snapshot = _update_task_snapshot(task_snapshot, event)
                if event.get("type") == "final_report":
                    final_report = str(event.get("report") or "")
                if event.get("type") == "error":
                    run_status = "failed"
                    error_detail = str(event.get("detail") or "Unexpected research error")
                if event.get("type") == "done" and run_status == "running":
                    run_status = "completed"
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        except Exception as exc:  # pragma: no cover
            run_status = "failed"
            error_detail = str(exc)
            error_payload = {"type": "error", "detail": error_detail}
            yield f"data: {json.dumps(error_payload, ensure_ascii=False)}\n\n"
        finally:
            try:
                run.status = run_status if run_status != "running" else "completed"
                run.todo_items = task_snapshot
                run.report_markdown = final_report
                run.error_message = error_detail
                db.add(run)
                db.commit()
            except Exception:
                db.rollback()

    return StreamingResponse(
        event_iterator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )

