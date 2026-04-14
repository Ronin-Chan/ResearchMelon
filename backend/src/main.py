"""FastAPI entrypoint for ResearchMelon backend."""

from __future__ import annotations

import os

from api.app import create_app

app = create_app()


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host=host, port=port, reload=True, log_level="info")

