"""Topics router — GET /api/topics?year=NNNN."""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.auth import CurrentUser
from app.db import SessionDep
from app.schemas.loan_write import CreatedResponse
from app.schemas.topic import TopicCreate, TopicSummary
from app.services.topic import create_topic, list_topics

router = APIRouter(prefix="/api", tags=["topics"])


@router.get(
    "/topics",
    response_model=list[TopicSummary],
    summary="Loan topics with per-year counts + outstanding",
)
async def topics(
    session: SessionDep,
    year: int | None = Query(default=None, ge=1300, le=1500, description="Filter by Jalali year"),
) -> list[TopicSummary]:
    return await list_topics(session, year=year)


@router.post(
    "/topics",
    response_model=CreatedResponse,
    status_code=201,
    summary="Add a loan topic (returns the existing one when the name is taken)",
)
async def topic_create(
    session: SessionDep, user: CurrentUser, body: TopicCreate
) -> CreatedResponse:
    return CreatedResponse(id=(await create_topic(session, user, body.name)).id)
