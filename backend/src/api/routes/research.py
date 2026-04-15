"""Research API routes and request orchestration."""

from __future__ import annotations

import json
import threading
import time
from queue import Empty, Queue
from typing import Any, Iterator

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from api.schemas.research import (
    PlanResponse,
    ResearchRequest,
    ResearchResponse,
    RunDetailResponse,
    RunSummaryResponse,
    TopicAssistResponse,
)
from core.auth import get_current_user
from core.config import Configuration
from core.database import ResearchRun, User, UserSettings, get_db
from core.secrets import decrypt_secret
from services.llm import LLMAuthorizationError, LLMClient
from services.research_agent import DeepResearchAgent

router = APIRouter(prefix="/research")


def _build_config(
    payload: ResearchRequest,
    header_api_key: str | None = None,
    fallback_api_key: str | None = None,
    fallback_settings: dict[str, Any] | None = None,
) -> Configuration:
    api_key = (payload.api_key or header_api_key or fallback_api_key or "").strip()
    if not api_key:
        raise ValueError(
            "api_key is required in request payload (or x-api-key header)."
        )

    stored = fallback_settings or {}
    overrides: dict[str, Any] = {"llm_api_key": api_key}

    provider_from_settings = stored.get("llmProvider")
    if payload.llm_provider is not None:
        overrides["llm_provider"] = payload.llm_provider
    elif isinstance(provider_from_settings, str) and provider_from_settings.strip():
        overrides["llm_provider"] = provider_from_settings
    provider = (payload.llm_provider or "").strip().lower()
    if not provider and isinstance(overrides.get("llm_provider"), str):
        provider = str(overrides["llm_provider"]).strip().lower()
    if provider == "deepseek":
        overrides["deepseek_api_key"] = api_key
    else:
        overrides["openai_api_key"] = api_key

    model_value = payload.model if payload.model is not None else stored.get("model")
    if isinstance(model_value, str):
        model_value = model_value.strip()
    if model_value:
        overrides["deepseek_model" if provider == "deepseek" else "openai_model"] = (
            model_value
        )
    base_url_value = payload.base_url if payload.base_url is not None else stored.get("baseUrl")
    if isinstance(base_url_value, str):
        base_url_value = base_url_value.strip()
    if base_url_value:
        overrides[
            "deepseek_base_url" if provider == "deepseek" else "openai_base_url"
        ] = base_url_value
    search_api_value = payload.search_api if payload.search_api is not None else stored.get("searchApi")
    if isinstance(search_api_value, str):
        search_api_value = search_api_value.strip()
    if search_api_value:
        overrides["search_api"] = search_api_value
    max_planning_value = (
        payload.max_planning_tasks
        if payload.max_planning_tasks is not None
        else stored.get("maxPlanningTasks")
    )
    if max_planning_value is not None:
        overrides["max_planning_tasks"] = max_planning_value
    max_results_value = (
        payload.max_search_results
        if payload.max_search_results is not None
        else stored.get("maxSearchResults")
    )
    if max_results_value is not None:
        overrides["max_search_results"] = max_results_value
    max_retries_value = (
        payload.max_task_retries
        if payload.max_task_retries is not None
        else stored.get("maxTaskRetries")
    )
    if max_retries_value is not None:
        overrides["max_task_retries"] = max_retries_value
    timeout_value = (
        payload.llm_timeout_seconds
        if payload.llm_timeout_seconds is not None
        else stored.get("llmTimeoutSeconds")
    )
    if timeout_value is not None:
        overrides["llm_timeout_seconds"] = timeout_value
    if payload.sse_heartbeat_seconds is not None:
        overrides["sse_heartbeat_seconds"] = payload.sse_heartbeat_seconds
    if payload.researcher_max_concurrency is not None:
        overrides["researcher_max_concurrency"] = payload.researcher_max_concurrency
    source_threshold_value = (
        payload.source_credibility_threshold
        if payload.source_credibility_threshold is not None
        else stored.get("sourceCredibilityThreshold")
    )
    if source_threshold_value is not None:
        overrides["source_credibility_threshold"] = source_threshold_value

    claim_threshold_value = (
        payload.claim_confidence_threshold
        if payload.claim_confidence_threshold is not None
        else stored.get("claimConfidenceThreshold")
    )
    if claim_threshold_value is not None:
        overrides["claim_confidence_threshold"] = claim_threshold_value

    source_filter_value = (
        payload.filter_by_source_credibility
        if payload.filter_by_source_credibility is not None
        else stored.get("filterBySourceCredibility")
    )
    if source_filter_value is not None:
        overrides["filter_by_source_credibility"] = source_filter_value

    claim_filter_value = (
        payload.filter_by_claim_confidence
        if payload.filter_by_claim_confidence is not None
        else stored.get("filterByClaimConfidence")
    )
    if claim_filter_value is not None:
        overrides["filter_by_claim_confidence"] = claim_filter_value

    return Configuration.from_env(overrides=overrides)


def _load_server_api_key(db: Session, user_id: str) -> str | None:
    row = db.query(UserSettings).filter(UserSettings.user_id == user_id).first()
    if not row or not row.encrypted_api_key:
        return None
    return decrypt_secret(row.encrypted_api_key)


def _load_user_settings(db: Session, user_id: str) -> dict[str, Any]:
    row = db.query(UserSettings).filter(UserSettings.user_id == user_id).first()
    if not row or not isinstance(row.settings_json, dict):
        return {}
    return row.settings_json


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

    if event_type in {"task_status", "sources", "task_summary_chunk", "task_evidence"}:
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
            elif event_type == "task_evidence":
                if isinstance(event.get("evidence"), list):
                    merged["evidence"] = event.get("evidence")
            else:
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


@router.delete("/history/{run_id}")
def history_delete(
    run_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    row = (
        db.query(ResearchRun)
        .filter(ResearchRun.id == run_id, ResearchRun.user_id == current_user.id)
        .first()
    )
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Research run not found."
        )
    db.delete(row)
    db.commit()
    return {"detail": "Research run deleted permanently."}


@router.post("/topic-assist", response_model=TopicAssistResponse)
def assist_topic(
    payload: ResearchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> TopicAssistResponse:
    topic_hint = payload.topic.strip()
    if not topic_hint:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a short topic hint first.",
        )

    try:
        config = _build_config(
            payload,
            header_api_key=request.headers.get("x-api-key"),
            fallback_api_key=_load_server_api_key(db, current_user.id),
            fallback_settings=_load_user_settings(db, current_user.id),
        )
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


@router.post("/plan", response_model=PlanResponse)
def plan_research(
    payload: ResearchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PlanResponse:
    try:
        config = _build_config(
            payload,
            header_api_key=request.headers.get("x-api-key"),
            fallback_api_key=_load_server_api_key(db, current_user.id),
            fallback_settings=_load_user_settings(db, current_user.id),
        )
        agent = DeepResearchAgent(config=config)
        tasks = agent.plan(payload.topic)
        return PlanResponse(tasks=tasks)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LLMAuthorizationError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:  # pragma: no cover
        raise HTTPException(status_code=500, detail=f"Planning failed: {exc}") from exc


@router.post("", response_model=ResearchResponse)
def run_research(
    payload: ResearchRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResearchResponse:
    try:
        config = _build_config(
            payload,
            header_api_key=request.headers.get("x-api-key"),
            fallback_api_key=_load_server_api_key(db, current_user.id),
            fallback_settings=_load_user_settings(db, current_user.id),
        )
        agent = DeepResearchAgent(config=config)
        result = agent.run(payload.topic, approved_tasks=payload.approved_tasks)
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
            "source_items": item.source_items,
            "evidence": item.evidence,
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
        config = _build_config(
            payload,
            header_api_key=request.headers.get("x-api-key"),
            fallback_api_key=_load_server_api_key(db, current_user.id),
            fallback_settings=_load_user_settings(db, current_user.id),
        )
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
        effective_topic = payload.topic.strip()
        heartbeat_seconds = max(2, int(config.sse_heartbeat_seconds))
        event_queue: Queue[dict[str, Any] | None] = Queue()

        def produce_events() -> None:
            try:
                for event in agent.run_stream(payload.topic, approved_tasks=payload.approved_tasks):
                    event_queue.put(event)
            finally:
                event_queue.put(None)

        producer_thread = threading.Thread(target=produce_events, daemon=True)
        producer_thread.start()
        try:
            started_event = {"type": "run_started", "run_id": run.id}
            yield f"data: {json.dumps(started_event, ensure_ascii=False)}\n\n"

            while True:
                try:
                    queued = event_queue.get(timeout=heartbeat_seconds)
                except Empty:
                    heartbeat_event = {
                        "type": "heartbeat",
                        "run_id": run.id,
                        "timestamp": int(time.time()),
                        "status": run_status,
                    }
                    yield f"data: {json.dumps(heartbeat_event, ensure_ascii=False)}\n\n"
                    continue

                if queued is None:
                    break

                event = queued
                if event.get("type") == "topic_used":
                    event_topic = str(event.get("topic") or "").strip()
                    if event_topic:
                        effective_topic = event_topic
                task_snapshot = _update_task_snapshot(task_snapshot, event)
                if event.get("type") == "final_report":
                    final_report = str(event.get("report") or "")
                if event.get("type") == "error":
                    run_status = "failed"
                    error_detail = str(event.get("detail") or "Unexpected research error")
                if event.get("type") == "done" and run_status == "running":
                    run_status = "completed"

                # Persist incremental progress to support reconnect/resume by run_id.
                try:
                    run.status = run_status
                    run.topic = effective_topic or run.topic
                    run.todo_items = task_snapshot
                    run.report_markdown = final_report
                    run.error_message = error_detail
                    db.add(run)
                    db.commit()
                except Exception:
                    db.rollback()

                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        except Exception as exc:  # pragma: no cover
            run_status = "failed"
            error_detail = str(exc)
            error_payload = {"type": "error", "code": "stream_iterator_error", "detail": error_detail}
            yield f"data: {json.dumps(error_payload, ensure_ascii=False)}\n\n"
        finally:
            try:
                run.status = run_status if run_status != "running" else "completed"
                run.topic = effective_topic or run.topic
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


@router.get("/stream/resume/{run_id}")
def resume_research_stream(
    run_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    row = (
        db.query(ResearchRun)
        .filter(ResearchRun.id == run_id, ResearchRun.user_id == current_user.id)
        .first()
    )
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Research run not found."
        )

    def resume_iterator() -> Iterator[str]:
        last_updated_at: str | None = None
        idle_ticks = 0
        max_idle_ticks = 60 * 20  # ~20 min with 1s polling

        started = {"type": "resume_started", "run_id": run_id}
        yield f"data: {json.dumps(started, ensure_ascii=False)}\n\n"

        while True:
            current = (
                db.query(ResearchRun)
                .filter(ResearchRun.id == run_id, ResearchRun.user_id == current_user.id)
                .first()
            )
            if not current:
                payload = {"type": "error", "code": "run_not_found_after_resume", "detail": "Research run not found."}
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                return

            updated_str = current.updated_at.isoformat() if current.updated_at else ""
            changed = updated_str != last_updated_at
            if changed:
                last_updated_at = updated_str
                snapshot = {
                    "type": "run_snapshot",
                    "run_id": current.id,
                    "topic": current.topic,
                    "status": current.status,
                    "todo_items": current.todo_items or [],
                    "report_markdown": current.report_markdown or "",
                    "error_message": current.error_message,
                    "updated_at": updated_str,
                }
                yield f"data: {json.dumps(snapshot, ensure_ascii=False)}\n\n"
                idle_ticks = 0
            else:
                idle_ticks += 1
                heartbeat = {
                    "type": "heartbeat",
                    "run_id": current.id,
                    "timestamp": int(time.time()),
                    "status": current.status,
                }
                yield f"data: {json.dumps(heartbeat, ensure_ascii=False)}\n\n"

            if current.status == "completed":
                if current.report_markdown:
                    report_event = {
                        "type": "final_report",
                        "report": current.report_markdown,
                        "run_id": current.id,
                    }
                    yield f"data: {json.dumps(report_event, ensure_ascii=False)}\n\n"
                yield f"data: {json.dumps({'type': 'done'}, ensure_ascii=False)}\n\n"
                return

            if current.status == "failed":
                payload = {
                    "type": "error",
                    "code": "run_failed",
                    "detail": current.error_message or "Research run failed.",
                }
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                return

            if idle_ticks >= max_idle_ticks:
                payload = {
                    "type": "error",
                    "code": "resume_timeout",
                    "detail": "Resume stream timed out waiting for run updates.",
                }
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
                return

            time.sleep(1)

    return StreamingResponse(
        resume_iterator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )

