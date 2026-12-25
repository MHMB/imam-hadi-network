"""Storing and listing receipt files.

The browser's file name and content type are never trusted: the type comes
from the first bytes, and the server picks the name on disk.
"""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from fastapi import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.errors import FieldError
from app.models import AppUser, Loan, Payment, Receipt
from app.schemas.receipt import ReceiptOut
from app.services.audit import record

MAX_BYTES = 10 * 1024 * 1024


def _sniff(head: bytes) -> tuple[str, str] | None:
    """(content type, extension) from the file's own first bytes."""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp", ".webp"
    if head.startswith(b"%PDF-"):
        return "application/pdf", ".pdf"
    return None


def receipt_path(stored_name: str) -> Path:
    return settings.upload_dir / "receipts" / stored_name


def _write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)


async def add_receipt(
    session: AsyncSession, user: AppUser, loan_id: int, payment_id: int | None, upload: UploadFile
) -> Receipt:
    if await session.get(Loan, loan_id) is None:
        raise FieldError("loan_id", "این قرض پیدا نشد.", code="not_found")
    if payment_id is not None:
        payment = await session.get(Payment, payment_id)
        if payment is None or payment.loan_id != loan_id:
            raise FieldError("payment_id", "این پرداخت متعلق به این قرض نیست.")
    data = await upload.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise FieldError("file", "حجم فایل باید کمتر از ۱۰ مگابایت باشد.")
    kind = _sniff(data[:16])
    if kind is None:
        raise FieldError("file", "فقط عکس (JPG، PNG، WebP) یا PDF پذیرفته می‌شود.")
    content_type, ext = kind

    path = receipt_path(f"{uuid4().hex}{ext}")
    try:
        await asyncio.to_thread(_write, path, data)
        receipt = Receipt(
            loan_id=loan_id,
            stored_name=path.name,
            content_type=content_type,
            size=len(data),
            payment_id=payment_id,
            created_by=user.id,
        )
        session.add(receipt)
        await session.flush()
        # Logged on the loan, so its history and the re-import guard both see it.
        await record(
            session,
            user,
            action="add_receipt",
            entity="loan",
            entity_id=loan_id,
            before=None,
            after={"receipt_id": receipt.id, "stored_name": path.name},
        )
        await session.commit()
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return receipt


async def list_receipts(session: AsyncSession, loan_id: int) -> list[ReceiptOut]:
    rows = await session.execute(
        select(Receipt, AppUser.username)
        .outerjoin(AppUser, AppUser.id == Receipt.created_by)
        .where(Receipt.loan_id == loan_id, Receipt.deleted_at.is_(None))
        .order_by(Receipt.id)
    )
    return [
        ReceiptOut(
            id=r.id,
            payment_id=r.payment_id,
            content_type=r.content_type,
            size=r.size,
            created_by=username or "—",
            created_at=r.created_at,
        )
        for r, username in rows
    ]


async def get_receipt(session: AsyncSession, receipt_id: int) -> Receipt | None:
    receipt = await session.get(Receipt, receipt_id)
    return receipt if receipt is not None and receipt.deleted_at is None else None


async def remove_receipt(session: AsyncSession, user: AppUser, receipt_id: int) -> int | None:
    """Hide the receipt; returns its loan id.  The file stays on disk."""
    receipt = await get_receipt(session, receipt_id)
    if receipt is None:
        return None
    receipt.deleted_at = datetime.now(UTC)
    await record(
        session,
        user,
        action="remove_receipt",
        entity="loan",
        entity_id=receipt.loan_id,
        before={"receipt_id": receipt.id, "stored_name": receipt.stored_name},
        after=None,
    )
    await session.commit()
    return receipt.loan_id
