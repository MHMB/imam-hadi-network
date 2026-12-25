"""Response shapes for /api/analytics/* endpoints."""

from __future__ import annotations

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field


class ReportTotals(BaseModel):
    loans: int
    borrowers: int  # distinct people
    lenders: int  # distinct people
    people: int  # distinct people on either side
    amount: Decimal
    approximate: int
    """Loans whose date is estimated from the first installment."""


class ReportDue(BaseModel):
    """Lender-side installments falling due inside the range."""

    count: int
    amount_total: Decimal
    amount_paid: Decimal
    amount_unpaid: Decimal
    payment_rate_pct: float = Field(ge=0, le=100)  # 0 if total=0


class ReportBucket(BaseModel):
    label_fa: str
    loans: int = 0
    borrowers: int = 0
    lenders: int = 0
    amount: Decimal = Decimal(0)
    due_paid: Decimal = Decimal(0)
    due_unpaid: Decimal = Decimal(0)


class ReportTopic(BaseModel):
    topic_name: str
    loans: int
    borrowers: int
    lenders: int
    amount: Decimal


class ReportPersonRef(BaseModel):
    id: int
    full_name: str


class ReportLoan(BaseModel):
    id: int
    loan_number: str
    channel_number: str | None
    persian_year: int
    date: tuple[int, int, int]
    approximate: bool
    topic_name: str
    borrowers: list[ReportPersonRef]
    lenders: list[ReportPersonRef]
    total: Decimal


class ReportPerson(BaseModel):
    id: int
    full_name: str
    borrowed_loans: int = 0
    borrowed_amount: Decimal = Decimal(0)
    lent_loans: int = 0
    lent_amount: Decimal = Decimal(0)


class ReportResponse(BaseModel):
    """Loans given in a Jalali date range, by time and topic, with the full lists."""

    bucket: Literal["day", "month", "season"]
    totals: ReportTotals
    due: ReportDue
    buckets: list[ReportBucket]
    topics: list[ReportTopic]
    loans: list[ReportLoan]
    people: list[ReportPerson]


class CirculationMonth(BaseModel):
    """One Jalali month of repayment flow (lender-side installments due)."""

    persian_year: int
    persian_month: int = Field(ge=1, le=12)
    label_fa: str  # "خرداد ۱۴۰۴"
    count: int = Field(ge=0)
    amount_total: Decimal
    amount_paid: Decimal
    amount_unpaid: Decimal


class CirculationResponse(BaseModel):
    """Whole-history monthly money circulation, oldest month first."""

    months: list[CirculationMonth]
