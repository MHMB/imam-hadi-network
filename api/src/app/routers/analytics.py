"""Analytics router."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.db import SessionDep
from app.routers.overdue import JALALI_DATE, parse_jalali
from app.schemas.analytics import CirculationResponse, ReportResponse
from app.services.analytics import get_circulation, get_report

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get(
    "/report",
    response_model=ReportResponse,
    summary="Loans, people and amounts in a Jalali date range",
)
async def report(
    session: SessionDep,
    date_from: str = Query(pattern=JALALI_DATE, description="Jalali YYYY-MM-DD, inclusive"),
    date_to: str = Query(pattern=JALALI_DATE, description="Jalali YYYY-MM-DD, inclusive"),
) -> ReportResponse:
    start = parse_jalali(date_from, "date_from")
    end = parse_jalali(date_to, "date_to")
    if start > end:
        raise HTTPException(status_code=422, detail="date_from is after date_to")
    return await get_report(session, start, end)


@router.get(
    "/circulation",
    response_model=CirculationResponse,
    summary="Whole-history monthly money circulation (installments due vs paid)",
)
async def circulation(session: SessionDep) -> CirculationResponse:
    return await get_circulation(session)
