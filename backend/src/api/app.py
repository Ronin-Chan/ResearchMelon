"""FastAPI application factory."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from api.routes.auth import router as auth_router
from api.routes.health import router as health_router
from api.routes.research import router as research_router
from core.database import init_database


def create_app() -> FastAPI:
    app = FastAPI(title="ResearchMelon LangGraph Backend")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.on_event("startup")
    def on_startup() -> None:
        init_database()

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(research_router)
    return app

