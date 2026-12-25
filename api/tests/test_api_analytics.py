"""Integration tests for ``GET /api/analytics/monthly``."""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.importer.runner import run_import
from app.main import app
from app.services.analytics import bucket_kind, loan_date
from tests.db_tables import WIPE_TABLES as _WIPE_TABLES

pytestmark = pytest.mark.integration


@pytest.fixture
async def seeded_client(sample_xlsm_path: Path) -> AsyncIterator[AsyncClient]:
    engine = create_async_engine(str(settings.database_url))
    sessionmaker = async_sessionmaker(engine, expire_on_commit=False)

    async def wipe() -> None:
        async with engine.begin() as conn:
            for t in _WIPE_TABLES:
                await conn.exec_driver_sql(f"DELETE FROM {t}")

    await wipe()
    async with sessionmaker() as session:
        await run_import(session, sample_xlsm_path)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    await wipe()
    await engine.dispose()


# --- pure unit ---


def test_loan_date_prefers_the_real_one_and_estimates_otherwise() -> None:
    assert loan_date((1405, 3, 7), (1405, 5, 1)) == ((1405, 3, 7), False)
    assert loan_date(None, (1405, 5, 1)) == ((1405, 4, 1), True)
    # Farvardin steps back into Esfand; a 31st is clamped, as is a legacy اسفند ۳۰.
    assert loan_date(None, (1405, 1, 31)) == ((1404, 12, 29), True)
    assert loan_date(None, (1402, 12, 30)) == ((1402, 11, 29), True)
    assert loan_date(None, None) is None


def test_bucket_kind_follows_the_range_length() -> None:
    assert bucket_kind((1405, 3, 1), (1405, 3, 31)) == "day"
    assert bucket_kind((1404, 7, 1), (1405, 6, 31)) == "month"
    assert bucket_kind((1404, 7, 1), (1405, 7, 1)) == "season"


# --- integration ---

ALL = "/api/analytics/report?date_from=1390-01-01&date_to=1420-12-01"


@pytest.mark.asyncio
async def test_report_over_everything_matches_the_kpis(seeded_client: AsyncClient) -> None:
    kpi = (await seeded_client.get("/api/kpi")).json()
    r = await seeded_client.get(ALL)
    assert r.status_code == 200, r.text
    body = r.json()
    t = body["totals"]
    assert body["bucket"] == "season"
    assert t["loans"] == kpi["loans_total"] == len(body["loans"])
    assert float(t["amount"]) == 148
    assert t["approximate"] == t["loans"]  # nothing in the workbook has a loan date
    assert t["people"] == len(body["people"])
    assert float(body["due"]["amount_unpaid"]) == float(kpi["outstanding_total"])
    # Loans and money (not people) add up across time and across topics.
    for part in ("buckets", "topics"):
        assert sum(b["loans"] for b in body[part]) == t["loans"]
        assert sum(float(b["amount"]) for b in body[part]) == float(t["amount"])
    assert sum(float(b["due_paid"]) for b in body["buckets"]) == float(body["due"]["amount_paid"])
    assert sum(float(p["borrowed_amount"]) for p in body["people"]) == float(t["amount"])


@pytest.mark.asyncio
async def test_report_range_is_inclusive_and_zero_filled(seeded_client: AsyncClient) -> None:
    loans = (await seeded_client.get(ALL)).json()["loans"]
    y, m, d = loans[0]["date"]
    day = f"{y}-{m:02}-{d:02}"
    one = (await seeded_client.get(f"/api/analytics/report?date_from={day}&date_to={day}")).json()
    assert one["bucket"] == "day"
    assert [ln["id"] for ln in one["loans"]] == [
        ln["id"] for ln in loans if ln["date"] == [y, m, d]
    ]
    empty = (
        await seeded_client.get("/api/analytics/report?date_from=1410-01-01&date_to=1410-06-31")
    ).json()
    assert [b["loans"] for b in empty["buckets"]] == [0] * 6
    assert empty["due"]["payment_rate_pct"] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "query",
    [
        "",
        "date_from=1405-01-01",
        "date_from=1405-02-01&date_to=1405-01-01",
        "date_from=1405-07-31&date_to=1405-08-01",
    ],
)
async def test_report_rejects_bad_ranges(client: AsyncClient, query: str) -> None:
    assert (await client.get(f"/api/analytics/report?{query}")).status_code == 422


@pytest.mark.asyncio
async def test_circulation_shape_and_consistency(seeded_client: AsyncClient) -> None:
    r = await seeded_client.get("/api/analytics/circulation")
    assert r.status_code == 200, r.text
    months = r.json()["months"]
    assert months, "sample data spans many due months"
    prev = None
    for m in months:
        assert set(m) == {
            "persian_year",
            "persian_month",
            "label_fa",
            "count",
            "amount_total",
            "amount_paid",
            "amount_unpaid",
        }
        assert float(m["amount_paid"]) + float(m["amount_unpaid"]) == float(m["amount_total"])
        key = (m["persian_year"], m["persian_month"])
        if prev is not None:
            assert key > prev, "months must be ordered oldest-first"
        prev = key

    # Cross-check one month against the report.
    target = next(m for m in months if (m["persian_year"], m["persian_month"]) == (1404, 6))
    due = (
        await seeded_client.get("/api/analytics/report?date_from=1404-06-01&date_to=1404-06-31")
    ).json()["due"]
    assert float(target["amount_total"]) == float(due["amount_total"])
    assert target["count"] == due["count"]
