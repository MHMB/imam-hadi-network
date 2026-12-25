"""FastAPI application entrypoint.

Run with::

    uvicorn app.main:app --reload
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app import __version__
from app.config import settings
from app.csrf import same_origin_only
from app.db import SessionLocal
from app.errors import FieldError, field_error_handler
from app.logging import configure_logging, get_logger
from app.routers import analytics as analytics_router
from app.routers import audit as audit_router
from app.routers import issue as issue_router
from app.routers import kpi as kpi_router
from app.routers import liaison as liaison_router
from app.routers import loan as loan_router
from app.routers import overdue as overdue_router
from app.routers import payment as payment_router
from app.routers import person as person_router
from app.routers import receipt as receipt_router
from app.routers import topic as topic_router

log = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Process lifecycle hooks."""
    configure_logging()
    log.info("api.startup", env=settings.app_env, version=__version__)
    yield
    log.info("api.shutdown")


app = FastAPI(
    title="Imam Hadi Network API",
    version=__version__,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["*"],
)

app.add_exception_handler(FieldError, field_error_handler)
app.middleware("http")(same_origin_only)
app.include_router(kpi_router.router)
app.include_router(loan_router.router)
app.include_router(overdue_router.router)
app.include_router(person_router.router)
app.include_router(topic_router.router)
app.include_router(issue_router.router)
app.include_router(analytics_router.router)
app.include_router(audit_router.router)
app.include_router(liaison_router.router)
app.include_router(payment_router.router)
app.include_router(receipt_router.router)


@app.get("/api/health", tags=["meta"])
async def health() -> dict[str, str]:
    """Liveness + DB connectivity check."""
    db_ok = "ok"
    try:
        async with SessionLocal() as session:
            await session.execute(text("SELECT 1"))
    except Exception as exc:  # pragma: no cover — defensive
        log.error("health.db_failed", error=str(exc))
        db_ok = "fail"
    return {"db": db_ok, "version": __version__}


@app.get("/api/version", tags=["meta"])
async def version() -> dict[str, str]:
    """Return application version (also reported by /api/health)."""
    return {"version": __version__}
