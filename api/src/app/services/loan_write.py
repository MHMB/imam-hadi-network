"""Creating and editing loans, and the installment-schedule generator.

All money math lives here (never in the browser).  Amounts are million
toman with 3 decimals, i.e. 1,000-toman resolution.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from decimal import ROUND_DOWN, Decimal
from typing import Any

import jdatetime
from sqlalchemy import BigInteger, cast, delete, exists, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import FieldError
from app.importer.names import normalize_display
from app.jalali import add_months, is_valid
from app.models import (
    AppUser,
    Installment,
    Loan,
    LoanIntermediary,
    LoanParty,
    LoanTopic,
    Person,
)
from app.models.enums import InstallmentStatus, LoanOrigin, LoanPartyRole
from app.schemas.loan_write import (
    JalaliDate,
    LenderSchedule,
    LoanCreate,
    LoanUpdate,
    ScheduledInstallment,
    SchedulePreview,
    SchedulePreviewRequest,
)
from app.services.audit import record, snapshot

STEP = Decimal("0.001")
_ASCII_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_LOAN_NUMBER_LOCK = 7_340_001  # pg_advisory_xact_lock key for "next loan number"


def _today_year() -> int:
    return int(jdatetime.date.fromgregorian(date=date.today()).year)


def split_equal(amount: Decimal, months: int) -> list[Decimal]:
    """``amount`` in ``months`` equal parts; the rounding remainder goes on the last."""
    base = (amount / months).quantize(STEP, rounding=ROUND_DOWN)
    if base <= 0:
        raise FieldError("months", f"مبلغ {amount} برای {months} قسط کم است؛ تعداد ماه را کم کنید.")
    return [base] * (months - 1) + [amount - base * (months - 1)]


def preview_schedule(req: SchedulePreviewRequest) -> SchedulePreview:
    """«همه متناسب»: every lender is repaid every month, pro rata.
    «یک‌درمیان»: one lender per month, taking turns in the order given."""
    fd = req.first_due
    if not is_valid(fd.year, fd.month, fd.day):
        raise FieldError("first_due", "تاریخ اولین قسط معتبر نیست.")
    dates = [add_months(fd.year, fd.month, fd.day, i) for i in range(req.months)]
    step = len(req.lenders) if req.mode == "alternate" else 1
    if req.months < step:
        raise FieldError(
            "months", f"در حالت یک‌درمیان، تعداد ماه باید دست‌کم {step} (تعداد قرض‌دهنده‌ها) باشد."
        )
    out = []
    for i, share in enumerate(req.lenders):
        turns = dates[i::step] if step > 1 else dates
        out.append(
            LenderSchedule(
                person_id=share.person_id,
                amount=share.amount,
                installments=[
                    ScheduledInstallment(year=y, month=m, day=d, amount=part)
                    for (y, m, d), part in zip(
                        turns, split_equal(share.amount, len(turns)), strict=True
                    )
                ],
            )
        )
    return SchedulePreview(lenders=out)


def validate_schedule(lenders: Iterable[LenderSchedule]) -> None:
    """Any (possibly edited) grid: each lender's row sums to their amount."""
    seen: set[int] = set()
    for i, ln in enumerate(lenders):
        if ln.person_id in seen:
            raise FieldError(f"lenders.{i}", "هر قرض‌دهنده فقط یک بار می‌آید؛ مبلغ‌ها را جمع کنید.")
        seen.add(ln.person_id)
        if not ln.installments:
            raise FieldError(f"lenders.{i}", "این قرض‌دهنده هیچ قسطی ندارد.")
        for inst in ln.installments:
            if not is_valid(inst.year, inst.month, inst.day):
                raise FieldError(
                    f"lenders.{i}", f"تاریخ {inst.year}/{inst.month}/{inst.day} معتبر نیست."
                )
        total = sum((inst.amount for inst in ln.installments), Decimal(0))
        if total != ln.amount:
            raise FieldError(
                f"lenders.{i}",
                f"جمع اقساط ({total}) با مبلغ این قرض‌دهنده ({ln.amount}) برابر نیست.",
            )


async def _require_people(session: AsyncSession, ids: dict[str, int | None]) -> None:
    wanted = {pid for pid in ids.values() if pid is not None}
    found = set((await session.execute(select(Person.id).where(Person.id.in_(wanted)))).scalars())
    for field, pid in ids.items():
        if pid is not None and pid not in found:
            raise FieldError(field, "این فرد پیدا نشد.")


async def _require_council(session: AsyncSession, person_id: int) -> None:
    """Main guarantors come from «شورای خادمین», once that list has been filled in."""
    if await session.scalar(select(exists().where(Person.is_council))) and not await session.scalar(
        select(Person.is_council).where(Person.id == person_id)
    ):
        raise FieldError("guarantor_id", "ضامن اصلی باید از اعضای شورای خادمین باشد.")


def _check_chain(chain: list[int], borrower_ids: set[int], guarantor_id: int | None) -> None:
    if len(set(chain)) != len(chain):
        raise FieldError("intermediary_ids", "یک نفر دو بار به‌عنوان ضامن واسط آمده است.")
    if borrower_ids & set(chain):
        raise FieldError("intermediary_ids", "قرض‌گیرنده نمی‌تواند ضامن واسط همین قرض باشد.")
    if guarantor_id in chain:
        raise FieldError("intermediary_ids", "ضامن اصلی نمی‌تواند ضامن واسط هم باشد.")


async def _chain(session: AsyncSession, loan_id: int) -> list[tuple[int, str]]:
    """(person id, name) of the loan's intermediaries, in order."""
    rows = await session.execute(
        select(Person.id, Person.full_name)
        .join(LoanIntermediary, LoanIntermediary.person_id == Person.id)
        .where(LoanIntermediary.loan_id == loan_id)
        .order_by(LoanIntermediary.position)
    )
    return [(pid, name) for pid, name in rows]


def _add_chain(session: AsyncSession, loan_id: int, chain: list[int]) -> None:
    for position, pid in enumerate(chain, start=1):
        session.add(LoanIntermediary(loan_id=loan_id, position=position, person_id=pid))


async def _audit_snapshot(session: AsyncSession, loan: Loan) -> dict[str, Any]:
    names = [name for _, name in await _chain(session, loan.id)]
    return {**snapshot(loan), "intermediaries": "، ".join(names) or None}


def _channel_number(raw: str | None) -> str | None:
    return normalize_display(raw).translate(_ASCII_DIGITS) or None


async def _require_topic(session: AsyncSession, topic_id: int) -> None:
    if await session.get(LoanTopic, topic_id) is None:
        raise FieldError("topic_id", "این موضوع پیدا نشد.")


async def next_loan_number(session: AsyncSession) -> str:
    """Loan numbers are one sequence across years; serialised by an advisory lock."""
    await session.execute(text(f"SELECT pg_advisory_xact_lock({_LOAN_NUMBER_LOCK})"))
    current = (
        await session.execute(
            select(func.max(cast(func.substring(Loan.loan_number, r"^\d+"), BigInteger)))
        )
    ).scalar_one()
    return str((current or 0) + 1)


async def loan_state(session: AsyncSession, loan: Loan) -> dict[str, Any]:
    """Loan row + parties + installments, for the audit trail."""
    parties = (
        (await session.execute(select(LoanParty).where(LoanParty.loan_id == loan.id)))
        .scalars()
        .all()
    )
    insts = (
        (
            await session.execute(
                select(Installment).where(Installment.loan_party_id.in_([p.id for p in parties]))
            )
        )
        .scalars()
        .all()
    )
    return {
        **await _audit_snapshot(session, loan),
        "parties": [snapshot(p) for p in parties],
        "installments": [snapshot(i) for i in insts],
    }


async def create_loan(session: AsyncSession, user: AppUser, body: LoanCreate) -> Loan:
    validate_schedule(body.lenders)
    lender_ids = [ln.person_id for ln in body.lenders]
    if body.borrower_id in lender_ids:
        raise FieldError("borrower_id", "قرض‌گیرنده نمی‌تواند قرض‌دهنده همین قرض باشد.")
    if body.guarantor_id is not None and body.guarantor_id == body.borrower_id:
        raise FieldError("guarantor_id", GUARANTOR_IS_BORROWER)
    await _require_people(
        session,
        {
            "borrower_id": body.borrower_id,
            "guarantor_id": body.guarantor_id,
            "liaison_person_id": body.liaison_person_id,
            **{f"lenders.{i}": pid for i, pid in enumerate(lender_ids)},
            **{f"intermediary_ids.{i}": pid for i, pid in enumerate(body.intermediary_ids)},
        },
    )
    if body.guarantor_id is not None:
        await _require_council(session, body.guarantor_id)
    _check_chain(body.intermediary_ids, {body.borrower_id}, body.guarantor_id)
    await _require_topic(session, body.topic_id)
    if body.issued and not is_valid(body.issued.year, body.issued.month, body.issued.day):
        raise FieldError("issued", "تاریخ پرداخت قرض معتبر نیست.")

    total = sum((ln.amount for ln in body.lenders), Decimal(0))
    year = body.persian_year or (body.issued.year if body.issued else _today_year())
    number = await next_loan_number(session)
    # Checked under the number lock, so a repeat waits for the first one to commit.
    if body.client_key is not None:
        done = await session.scalar(select(Loan).where(Loan.client_key == body.client_key))
        if done is not None:
            return done
    loan = Loan(
        persian_year=year,
        loan_number=number,
        total_amount=total,
        topic_id=body.topic_id,
        import_id=None,
        origin=LoanOrigin.app,
        guarantor_id=body.guarantor_id,
        channel_number=_channel_number(body.channel_number),
        liaison_label=body.liaison_label,
        liaison_person_id=body.liaison_person_id,
        source_platform=body.source_platform,
        description=(body.description or "").strip() or None,
        note_flagged=body.note_flagged,
        issued_persian_year=body.issued.year if body.issued else None,
        issued_persian_month=body.issued.month if body.issued else None,
        issued_persian_day=body.issued.day if body.issued else None,
        created_by=user.id,
        client_key=body.client_key,
    )
    session.add(loan)
    await session.flush()
    _add_chain(session, loan.id, body.intermediary_ids)
    session.add(
        LoanParty(
            loan_id=loan.id,
            person_id=body.borrower_id,
            role=LoanPartyRole.borrower,
            amount=total,
            display_order=0,
        )
    )
    for order, ln in enumerate(body.lenders, start=1):
        party = LoanParty(
            loan_id=loan.id,
            person_id=ln.person_id,
            role=LoanPartyRole.lender,
            amount=ln.amount,
            display_order=order,
        )
        session.add(party)
        await session.flush()
        for inst in ln.installments:
            session.add(
                Installment(
                    loan_party_id=party.id,
                    due_persian_year=inst.year,
                    due_persian_month=inst.month,
                    due_day_of_month=inst.day,
                    amount=inst.amount,
                    status=InstallmentStatus.unpaid,
                )
            )
    await session.flush()
    await record(
        session,
        user,
        action="create",
        entity="loan",
        entity_id=loan.id,
        before=None,
        after=await loan_state(session, loan),
    )
    await session.commit()
    return loan


GUARANTOR_IS_BORROWER = "قرض‌گیرنده نمی‌تواند ضامن همین قرض باشد."


def _set_issued(loan: Loan, issued: JalaliDate | None) -> None:
    if issued is not None and not is_valid(issued.year, issued.month, issued.day):
        raise FieldError("issued", "تاریخ پرداخت قرض معتبر نیست.")
    loan.issued_persian_year = issued.year if issued else None
    loan.issued_persian_month = issued.month if issued else None
    loan.issued_persian_day = issued.day if issued else None


async def _update_guarantee(session: AsyncSession, loan: Loan, body: LoanUpdate) -> None:
    """Check the new main guarantor / chain and replace the chain when one is given.
    (``update_loan`` itself writes ``guarantor_id``.)"""
    fields = body.model_fields_set
    borrower_ids = set(
        (
            await session.execute(
                select(LoanParty.person_id).where(
                    LoanParty.loan_id == loan.id, LoanParty.role == LoanPartyRole.borrower
                )
            )
        ).scalars()
    )
    # Only a *new* guarantor is checked: legacy rows where guarantor == borrower
    # must stay editable (the dialog resends unchanged fields).
    if (
        "guarantor_id" in fields
        and body.guarantor_id is not None
        and body.guarantor_id != loan.guarantor_id
    ):
        if body.guarantor_id in borrower_ids:
            raise FieldError("guarantor_id", GUARANTOR_IS_BORROWER)
        await _require_council(session, body.guarantor_id)
    chain = body.intermediary_ids
    if chain is None and "guarantor_id" in fields:
        chain = [pid for pid, _ in await _chain(session, loan.id)]
    if chain is not None:
        _check_chain(
            chain,
            borrower_ids,
            body.guarantor_id if "guarantor_id" in fields else loan.guarantor_id,
        )
    if body.intermediary_ids is not None:
        await session.execute(delete(LoanIntermediary).where(LoanIntermediary.loan_id == loan.id))
        _add_chain(session, loan.id, body.intermediary_ids)


async def update_loan(
    session: AsyncSession, user: AppUser, loan_id: int, body: LoanUpdate
) -> Loan | None:
    loan = await session.get(Loan, loan_id, with_for_update=True)
    if loan is None:
        return None
    before = await _audit_snapshot(session, loan)
    fields = body.model_fields_set
    await _require_people(
        session,
        {
            **{f: getattr(body, f) for f in ("guarantor_id", "liaison_person_id") if f in fields},
            **{f"intermediary_ids.{i}": p for i, p in enumerate(body.intermediary_ids or [])},
        },
    )
    await _update_guarantee(session, loan, body)
    if "channel_number" in fields:
        loan.channel_number = _channel_number(body.channel_number)
    if "topic_id" in fields:
        if body.topic_id is None:
            raise FieldError("topic_id", "موضوع لازم است.")
        await _require_topic(session, body.topic_id)
        loan.topic_id = body.topic_id
    for f in ("guarantor_id", "liaison_person_id", "source_platform"):
        if f in fields:
            setattr(loan, f, getattr(body, f))
    if "description" in fields:
        loan.description = (body.description or "").strip() or None
    if "note_flagged" in fields:
        loan.note_flagged = bool(body.note_flagged)
    if "issued" in fields:
        _set_issued(loan, body.issued)
    await session.flush()
    after = await _audit_snapshot(session, loan)
    if after != before:
        await record(
            session,
            user,
            action="update",
            entity="loan",
            entity_id=loan.id,
            before=before,
            after=after,
        )
    await session.commit()
    return loan
