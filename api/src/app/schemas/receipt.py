"""Receipt files attached to a loan or a payment."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class ReceiptOut(BaseModel):
    id: int
    payment_id: int | None
    content_type: str
    size: int
    created_by: str
    created_at: datetime
