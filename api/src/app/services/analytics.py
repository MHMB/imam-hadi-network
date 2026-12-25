"""Reports over the loan book.

- ``get_report``: loans *given* inside a Jalali date range, plus the
  installments falling due in it.  The workbook has no loan date, so for
  imported loans it is estimated (see ``loan_date``) and marked as such.
- ``get_circulation``: whole-history monthly repayment flow (home page).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterator
from decimal import Decimal
from typing import Literal

from sqlalchemy import Integer, case, cast, func, literal, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.jalali import MONTHS_PER_YEAR, add_months, last_day_of_month
from app.models import Installment, Loan, LoanParty, LoanTopic, Person
from app.models.enums import InstallmentStatus, LoanPartyRole
from app.schemas.analytics import (
    CirculationMonth,
    CirculationResponse,
    ReportBucket,
    ReportDue,
    ReportLoan,
    ReportPerson,
    ReportPersonRef,
    ReportResponse,
    ReportTopic,
    ReportTotals,
)
from app.services.money import PAID, REMAINING

Triple = tuple[int, int, int]
BucketKind = Literal["day", "month", "season"]
BucketKey = tuple[int, int, int]

PERSIAN_MONTH_NAMES = [
    "فروردین",
    "اردیبهشت",
    "خرداد",
    "تیر",
    "مرداد",
    "شهریور",
    "مهر",
    "آبان",
    "آذر",
    "دی",
    "بهمن",
    "اسفند",
]
SEASON_NAMES = ["بهار", "تابستان", "پاییز", "زمستان"]
MONTHS_PER_SEASON = 3


def _persian_digits(value: int) -> str:
    return str(value).translate(str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹"))


def _label_with_persian_digits(year: int, month: int) -> str:
    return f"{PERSIAN_MONTH_NAMES[month - 1]} {_persian_digits(year)}"


# ------------------------------------------------------------------ report


def loan_date(issued: Triple | None, first_due: Triple | None) -> tuple[Triple, bool] | None:
    """(date, is it approximate).

    The real pay-out date when known, else one month before the first
    installment, which is how loans are normally scheduled.
    """
    if issued is not None:
        return issued, False
    if first_due is None:
        return None
    y, m, d = first_due
    return add_months(y, m, min(d, last_day_of_month(y, m)), -1), True


def bucket_kind(start: Triple, end: Triple) -> BucketKind:
    """One month → days, up to a year → months, longer → seasons."""
    months = (end[0] - start[0]) * MONTHS_PER_YEAR + end[1] - start[1] + 1
    if months == 1:
        return "day"
    return "month" if months <= MONTHS_PER_YEAR else "season"


def _bucket_key(kind: BucketKind, d: Triple) -> BucketKey:
    if kind == "day":
        return d
    if kind == "month":
        return (d[0], d[1], 0)
    return (d[0], (d[1] - 1) // MONTHS_PER_SEASON, 0)


def _empty_buckets(
    kind: BucketKind, start: Triple, end: Triple
) -> Iterator[tuple[BucketKey, ReportBucket]]:
    """Every bucket of the range in order, so quiet periods show as zero."""
    if kind == "day":
        for day in range(start[2], end[2] + 1):
            yield (start[0], start[1], day), ReportBucket(label_fa=_persian_digits(day))
        return
    y, m = start[0], start[1]
    seen: set[BucketKey] = set()
    while (y, m) <= (end[0], end[1]):
        key = _bucket_key(kind, (y, m, 1))
        if key not in seen:
            seen.add(key)
            label = (
                _label_with_persian_digits(y, m)
                if kind == "month"
                else f"{SEASON_NAMES[key[1]]} {_persian_digits(y)}"
            )
            yield key, ReportBucket(label_fa=label)
        y, m, _ = add_months(y, m, 1, 1)


async def _loans_in_range(session: AsyncSession, start: Triple, end: Triple) -> list[ReportLoan]:
    """Loans given in the range, newest first, without their people yet."""
    # yyyymmdd as one integer, so MIN picks the earliest date.
    first_due = (
        select(
            LoanParty.loan_id,
            func.min(
                cast(Installment.due_persian_year, Integer) * 10000
                + Installment.due_persian_month * 100
                + Installment.due_day_of_month
            ).label("ymd"),
        )
        .join(Installment, Installment.loan_party_id == LoanParty.id)
        .where(LoanParty.role == LoanPartyRole.lender)
        .group_by(LoanParty.loan_id)
        .subquery()
    )
    rows = (
        await session.execute(
            select(Loan, LoanTopic.name, first_due.c.ymd)
            .join(LoanTopic, LoanTopic.id == Loan.topic_id)
            .outerjoin(first_due, first_due.c.loan_id == Loan.id)
        )
    ).all()
    out: list[ReportLoan] = []
    for loan, topic_name, ymd in rows:
        issued = (
            (loan.issued_persian_year, loan.issued_persian_month, loan.issued_persian_day)
            if loan.issued_persian_year and loan.issued_persian_month and loan.issued_persian_day
            else None
        )
        first = (ymd // 10000, ymd // 100 % 100, ymd % 100) if ymd else None
        dated = loan_date(issued, first)
        if dated is None or not start <= dated[0] <= end:
            continue
        out.append(
            ReportLoan(
                id=loan.id,
                loan_number=loan.loan_number,
                channel_number=loan.channel_number,
                persian_year=loan.persian_year,
                date=dated[0],
                approximate=dated[1],
                topic_name=topic_name,
                borrowers=[],
                lenders=[],
                total=Decimal(loan.total_amount),
            )
        )
    out.sort(key=lambda r: (r.date, r.id), reverse=True)
    return out


async def _attach_people(session: AsyncSession, loans: list[ReportLoan]) -> list[ReportPerson]:
    """Fill each loan's borrowers / lenders; return everyone with their totals."""
    by_id = {ln.id: ln for ln in loans}
    people: dict[int, ReportPerson] = {}
    rows = await session.execute(
        select(LoanParty.loan_id, LoanParty.role, LoanParty.amount, Person.id, Person.full_name)
        .join(Person, Person.id == LoanParty.person_id)
        .where(LoanParty.loan_id.in_(by_id))
        .order_by(LoanParty.loan_id, LoanParty.display_order)
    )
    for loan_id, role, amount, person_id, full_name in rows:
        ref = ReportPersonRef(id=person_id, full_name=full_name)
        p = people.setdefault(person_id, ReportPerson(id=person_id, full_name=full_name))
        if role is LoanPartyRole.borrower:
            by_id[loan_id].borrowers.append(ref)
            p.borrowed_loans += 1
            p.borrowed_amount += Decimal(amount)
        else:
            by_id[loan_id].lenders.append(ref)
            p.lent_loans += 1
            p.lent_amount += Decimal(amount)
    return sorted(
        people.values(), key=lambda p: (-(p.borrowed_amount + p.lent_amount), p.full_name)
    )


def _people(loans: list[ReportLoan]) -> tuple[set[int], set[int]]:
    return (
        {p.id for ln in loans for p in ln.borrowers},
        {p.id for ln in loans for p in ln.lenders},
    )


async def get_report(session: AsyncSession, start: Triple, end: Triple) -> ReportResponse:
    """Everything the report page shows for ``start``..``end`` (inclusive).

    People are counted once per bucket and once in the totals, so buckets
    need not add up to the total.
    """
    # ponytail: aggregates ~2k loans in Python; move to SQL past ~50k.
    loans = await _loans_in_range(session, start, end)
    people = await _attach_people(session, loans)

    kind = bucket_kind(start, end)
    buckets = dict(_empty_buckets(kind, start, end))
    by_bucket: dict[BucketKey, list[ReportLoan]] = defaultdict(list)
    by_topic: dict[str, list[ReportLoan]] = defaultdict(list)
    for ln in loans:
        by_bucket[_bucket_key(kind, ln.date)].append(ln)
        by_topic[ln.topic_name].append(ln)
    for key, group in by_bucket.items():
        borrowers, lenders = _people(group)
        b = buckets[key]
        b.loans, b.borrowers, b.lenders = len(group), len(borrowers), len(lenders)
        b.amount = sum((ln.total for ln in group), Decimal(0))

    due_triple = (
        Installment.due_persian_year,
        Installment.due_persian_month,
        Installment.due_day_of_month,
    )
    due_rows = (
        await session.execute(
            select(
                *due_triple,
                func.count(),
                func.sum(case((Installment.amount_paid > 0, PAID), else_=0)),
                func.sum(
                    case((Installment.status == InstallmentStatus.unpaid, REMAINING), else_=0)
                ),
            )
            .join(LoanParty, LoanParty.id == Installment.loan_party_id)
            .where(
                LoanParty.role == LoanPartyRole.lender,
                tuple_(*due_triple) >= tuple_(*(literal(v) for v in start)),
                tuple_(*due_triple) <= tuple_(*(literal(v) for v in end)),
            )
            .group_by(*due_triple)
        )
    ).all()
    count, paid, unpaid = 0, Decimal(0), Decimal(0)
    for y, m, d, n, row_paid, row_unpaid in due_rows:
        b = buckets[_bucket_key(kind, (y, m, d))]
        b.due_paid += Decimal(row_paid)
        b.due_unpaid += Decimal(row_unpaid)
        count += n
        paid += Decimal(row_paid)
        unpaid += Decimal(row_unpaid)
    due_total = paid + unpaid

    topics = []
    for name, group in by_topic.items():
        borrowers, lenders = _people(group)
        topics.append(
            ReportTopic(
                topic_name=name,
                loans=len(group),
                borrowers=len(borrowers),
                lenders=len(lenders),
                amount=sum((ln.total for ln in group), Decimal(0)),
            )
        )
    topics.sort(key=lambda t: t.amount, reverse=True)

    all_borrowers, all_lenders = _people(loans)
    return ReportResponse(
        bucket=kind,
        totals=ReportTotals(
            loans=len(loans),
            borrowers=len(all_borrowers),
            lenders=len(all_lenders),
            people=len(people),
            amount=sum((ln.total for ln in loans), Decimal(0)),
            approximate=sum(ln.approximate for ln in loans),
        ),
        due=ReportDue(
            count=count,
            amount_total=due_total,
            amount_paid=paid,
            amount_unpaid=unpaid,
            payment_rate_pct=round(float(paid / due_total * 100), 2) if due_total else 0.0,
        ),
        buckets=list(buckets.values()),
        topics=topics,
        loans=loans,
        people=people,
    )


# ------------------------------------------------------------- circulation


async def get_circulation(session: AsyncSession) -> CirculationResponse:
    """Whole-history monthly repayment flow for the home-page chart.

    One row per Jalali (year, month) that has any lender-side installment
    due, oldest first: how much fell due, how much of it is paid.
    """
    rows = (
        await session.execute(
            select(
                Installment.due_persian_year.label("year"),
                Installment.due_persian_month.label("month"),
                func.count().label("count"),
                func.coalesce(
                    func.sum(
                        case(
                            (Installment.amount_paid > 0, PAID),
                            else_=0,
                        )
                    ),
                    0,
                ).label("paid_amount"),
                func.coalesce(
                    func.sum(
                        case(
                            (Installment.status == InstallmentStatus.unpaid, REMAINING),
                            else_=0,
                        )
                    ),
                    0,
                ).label("unpaid_amount"),
            )
            .select_from(Installment)
            .join(LoanParty, LoanParty.id == Installment.loan_party_id)
            .where(LoanParty.role == LoanPartyRole.lender)
            .group_by(Installment.due_persian_year, Installment.due_persian_month)
            .order_by(Installment.due_persian_year, Installment.due_persian_month)
        )
    ).all()
    months = []
    for r in rows:
        paid = Decimal(r.paid_amount)
        unpaid = Decimal(r.unpaid_amount)
        months.append(
            CirculationMonth(
                persian_year=r.year,
                persian_month=r.month,
                label_fa=_label_with_persian_digits(r.year, r.month),
                count=r.count,
                amount_total=paid + unpaid,
                amount_paid=paid,
                amount_unpaid=unpaid,
            )
        )
    return CirculationResponse(months=months)
