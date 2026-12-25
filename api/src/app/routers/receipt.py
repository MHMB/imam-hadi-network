"""Receipt files that are not scoped to a loan URL: view and remove."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from app.auth import CurrentUser
from app.db import SessionDep
from app.schemas.receipt import ReceiptOut
from app.services.receipt import get_receipt, list_receipts, receipt_path, remove_receipt

router = APIRouter(prefix="/api/receipts", tags=["receipts"])


@router.get("/{receipt_id}/file", response_class=FileResponse, summary="The receipt itself")
async def file(session: SessionDep, receipt_id: int) -> FileResponse:
    receipt = await get_receipt(session, receipt_id)
    if receipt is None or not (path := receipt_path(receipt.stored_name)).is_file():
        raise HTTPException(status_code=404, detail="receipt not found")
    return FileResponse(
        path,
        media_type=receipt.content_type,
        filename=f"receipt-{receipt.id}{path.suffix}",
        content_disposition_type="inline",
        headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"},
    )


@router.delete(
    "/{receipt_id}",
    response_model=list[ReceiptOut],
    summary="Remove a receipt from the loan (the file is kept on the server)",
)
async def remove(session: SessionDep, user: CurrentUser, receipt_id: int) -> list[ReceiptOut]:
    loan_id = await remove_receipt(session, user, receipt_id)
    if loan_id is None:
        raise HTTPException(status_code=404, detail="receipt not found")
    return await list_receipts(session, loan_id)
