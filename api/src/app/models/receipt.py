"""Payment receipts (photos / PDFs) attached to a loan or to one of its payments.

Only metadata lives here; the file is ``UPLOAD_DIR/receipts/<stored_name>``.
Removing a receipt only hides it, so nothing uploaded is ever lost by a click.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class Receipt(Base):
    __tablename__ = "receipt"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    loan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("loan.id", ondelete="CASCADE"), nullable=False, index=True
    )
    stored_name: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    """Random name chosen by the server; the uploaded name is never used."""
    content_type: Mapped[str] = mapped_column(String(32), nullable=False)
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    payment_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("payment.id", ondelete="CASCADE"), index=True, default=None
    )
    """NULL = uploaded with the loan itself, not with a payment."""
    created_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("app_user.id", ondelete="RESTRICT"), default=None
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, init=False
    )

    __table_args__ = (CheckConstraint("size > 0", name="size_positive"),)
