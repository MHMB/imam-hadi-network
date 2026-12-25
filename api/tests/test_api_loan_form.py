"""Council, guarantee chain, «یک‌درمیان» schedules and receipts."""

from __future__ import annotations

import asyncio
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.errors import FieldError
from app.importer.runner import parse_workbook
from app.importer.writer import AppDataInYears, write_parse_result
from app.schemas.loan_write import SchedulePreviewRequest
from app.services.loan_write import preview_schedule

pytestmark = pytest.mark.integration

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def _alternate(amounts: list[str], months: int) -> list[Any]:
    req = SchedulePreviewRequest.model_validate(
        {
            "lenders": [{"person_id": i, "amount": a} for i, a in enumerate(amounts, start=1)],
            "months": months,
            "first_due": {"year": 1405, "month": 11, "day": 5},
            "mode": "alternate",
        }
    )
    return preview_schedule(req).lenders


def test_alternate_lenders_take_turns_and_get_all_their_money() -> None:
    lenders = _alternate(["10", "6", "5"], 10)
    due = [[(i.year, i.month) for i in ln.installments] for ln in lenders]
    assert [len(d) for d in due] == [4, 3, 3]
    assert due[0][:2] == [(1405, 11), (1406, 2)]
    assert due[1][0] == (1405, 12)
    assert due[2][0] == (1406, 1)
    months = [m for d in due for m in d]
    assert len(set(months)) == 10  # exactly one lender per month
    for ln in lenders:
        assert sum(i.amount for i in ln.installments) == ln.amount


def test_alternate_needs_a_month_per_lender() -> None:
    with pytest.raises(FieldError) as e:
        _alternate(["1", "1", "1"], 2)
    assert e.value.field == "months"
    assert len(_alternate(["4"], 4)[0].installments) == 4  # one lender = every month


async def _people(c: AsyncClient, n: int) -> list[int]:
    return [p["id"] for p in (await c.get(f"/api/persons?page_size={n}")).json()["items"]]


async def _body(c: AsyncClient, borrower: int, lender: int, **extra: Any) -> dict[str, Any]:
    inst = {"year": 1405, "month": 9, "day": 1, "amount": "3"}
    return {
        "borrower_id": borrower,
        "topic_id": (await c.get("/api/topics")).json()[0]["id"],
        "lenders": [{"person_id": lender, "amount": "3", "installments": [inst]}],
        **extra,
    }


async def _create(c: AsyncClient, body: dict[str, Any]) -> int:
    r = await c.post("/api/loans", json=body)
    assert r.status_code == 201, r.text
    return int(r.json()["id"])


def _field(r: Any) -> str:
    assert r.status_code == 422, r.text
    return str(r.json()["detail"][0]["loc"][1])


@pytest.mark.asyncio
async def test_council_rule_starts_with_the_first_member(seeded_client: AsyncClient) -> None:
    c = seeded_client
    borrower, lender, outsider, member = await _people(c, 4)
    legacy = await _create(c, await _body(c, borrower, lender, guarantor_id=outsider))

    r = await c.put(f"/api/persons/{member}/council", json={"member": True})
    assert [p["id"] for p in r.json()] == [member]
    assert (await c.get("/api/persons/council")).json() == r.json()

    assert (
        _field(
            await c.post("/api/loans", json=await _body(c, borrower, lender, guarantor_id=outsider))
        )
        == "guarantor_id"
    )
    await _create(c, await _body(c, borrower, lender, guarantor_id=member))
    # A loan from before the rule stays editable with its old guarantor.
    r = await c.patch(f"/api/loans/{legacy}", json={"guarantor_id": outsider, "description": "x"})
    assert r.status_code == 200, r.text

    r = await c.put(f"/api/persons/{member}/council", json={"member": False})
    assert r.json() == []
    log = (await c.get(f"/api/audit?entity=person&entity_id={member}")).json()
    assert [e["after"] for e in log[:2]] == [{"is_council": False}, {"is_council": True}]
    assert (await c.put("/api/persons/999999999/council", json={"member": True})).status_code == 404


@pytest.mark.asyncio
async def test_guarantee_chain_is_ordered_replaceable_and_checked(
    seeded_client: AsyncClient,
) -> None:
    c = seeded_client
    borrower, lender, main, a, b = await _people(c, 5)
    for bad in ([a, a], [borrower], [main]):
        body = await _body(c, borrower, lender, guarantor_id=main, intermediary_ids=bad)
        assert _field(await c.post("/api/loans", json=body)) == "intermediary_ids"

    loan_id = await _create(
        c,
        await _body(
            c,
            borrower,
            lender,
            guarantor_id=main,
            intermediary_ids=[b, a],
            channel_number=" ۱۲۳ ",
        ),
    )
    d = (await c.get(f"/api/loans/{loan_id}")).json()
    assert [p["id"] for p in d["intermediaries"]] == [b, a]
    assert d["loan"]["channel_number"] == "123"
    brokered = (await c.get(f"/api/persons/{a}")).json()["brokered"]["loans"]
    assert loan_id in [ln["loan_id"] for ln in brokered]

    # Omitted = unchanged; a list replaces, including reordering.
    d = (await c.patch(f"/api/loans/{loan_id}", json={"note_flagged": True})).json()
    assert [p["id"] for p in d["intermediaries"]] == [b, a]
    d = (await c.patch(f"/api/loans/{loan_id}", json={"intermediary_ids": [a, b]})).json()
    assert [p["id"] for p in d["intermediaries"]] == [a, b]
    log = (await c.get(f"/api/audit?entity=loan&entity_id={loan_id}")).json()
    assert log[0]["before"]["intermediaries"] != log[0]["after"]["intermediaries"]
    # Moving the main guarantor onto someone already in the chain is refused.
    r = await c.patch(f"/api/loans/{loan_id}", json={"guarantor_id": a})
    assert _field(r) == "intermediary_ids"
    d = (await c.patch(f"/api/loans/{loan_id}", json={"intermediary_ids": []})).json()
    assert d["intermediaries"] == []


@pytest.mark.asyncio
async def test_merge_keeps_one_place_in_the_chain(seeded_client: AsyncClient) -> None:
    c = seeded_client
    borrower, lender = await _people(c, 2)
    ids = []
    for i in range(3):
        r = await c.post("/api/persons", json={"full_name": f"واسط {i}", "phone": f"0912000000{i}"})
        ids.append(r.json()["id"])
    x, y, z = ids
    loan_id = await _create(c, await _body(c, borrower, lender, intermediary_ids=[x, y, z]))
    other = await _create(c, await _body(c, borrower, lender, intermediary_ids=[z]))
    guarded = await _create(
        c, await _body(c, borrower, lender, guarantor_id=x, intermediary_ids=[z, y])
    )
    await c.put(f"/api/persons/{z}/council", json={"member": True})
    r = await c.post(f"/api/persons/{x}/merge", json={"drop_ids": [z]})
    assert r.status_code == 200, r.text

    async def chain(i: int) -> list[int]:
        return [p["id"] for p in (await c.get(f"/api/loans/{i}")).json()["intermediaries"]]

    assert await chain(loan_id) == [x, y]
    assert await chain(other) == [x]
    assert await chain(guarded) == [y]
    assert [p["id"] for p in (await c.get("/api/persons/council")).json()] == [x]


@pytest.mark.asyncio
async def test_receipts(
    seeded_client: AsyncClient,
    sample_xlsm_path: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    c = seeded_client
    monkeypatch.setattr(settings, "upload_dir", tmp_path)
    listing = (await c.get("/api/loans?status=active&page_size=2")).json()["items"]
    loan_id, other_id = listing[0]["id"], listing[1]["id"]
    url = f"/api/loans/{loan_id}/receipts"

    async def send(data: bytes, name: str = "a.png", **form: Any) -> Any:
        return await c.post(url, files={"file": (name, data, "image/png")}, data=form)

    assert _field(await send(b"<html><script>alert(1)</script>")) == "file"
    assert _field(await send(PNG + b"0" * (10 * 1024 * 1024))) == "file"
    assert not (tmp_path / "receipts").exists()

    paid = {"year": 1405, "month": 9, "day": 1}
    r = await c.post(f"/api/loans/{other_id}/payments", json={"amount": "0.001", "paid": paid})
    assert r.status_code == 201, r.text
    assert _field(await send(PNG, payment_id=r.json()[0]["id"])) == "payment_id"

    r = await c.post(f"/api/loans/{loan_id}/payments", json={"amount": "0.001", "paid": paid})
    payment_id = r.json()[0]["id"]
    r = await send(PNG, "../../evil.html", payment_id=payment_id)
    assert r.status_code == 201, r.text
    (receipt,) = r.json()
    assert (receipt["payment_id"], receipt["content_type"]) == (payment_id, "image/png")
    (stored,) = (tmp_path / "receipts").iterdir()
    assert stored.suffix == ".png"
    assert stored.stat().st_mode & 0o777 == 0o600

    r = await c.get(f"/api/receipts/{receipt['id']}/file")
    assert r.content == PNG
    assert r.headers["content-type"] == "image/png"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "no-store" in r.headers["cache-control"]

    # Removing hides it; the file stays, and the loan's history tells the story.
    assert (await c.delete(f"/api/receipts/{receipt['id']}")).json() == []
    assert (await c.get(f"/api/receipts/{receipt['id']}/file")).status_code == 404
    assert (await c.delete(f"/api/receipts/{receipt['id']}")).status_code == 404
    assert stored.exists()
    log = (await c.get(f"/api/audit?entity=loan&entity_id={loan_id}")).json()
    assert [e["action"] for e in log[:2]] == ["remove_receipt", "add_receipt"]


@pytest.mark.asyncio
async def test_receipt_alone_blocks_a_reimport(
    seeded_client: AsyncClient,
    sample_xlsm_path: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "upload_dir", tmp_path)
    loan_id = (await seeded_client.get("/api/loans?page_size=1")).json()["items"][0]["id"]
    r = await seeded_client.post(
        f"/api/loans/{loan_id}/receipts", files={"file": ("a.pdf", b"%PDF-1.7 x", "x/y")}
    )
    assert r.json()[0]["content_type"] == "application/pdf"
    engine = create_async_engine(str(settings.database_url))
    async with async_sessionmaker(engine)() as session:
        with pytest.raises(AppDataInYears):
            await write_parse_result(
                session,
                source_path=sample_xlsm_path,
                sha256="0" * 64,
                duration_ms=1,
                result=parse_workbook(sample_xlsm_path),
            )
    await engine.dispose()


def test_split_still_exact_for_odd_amounts() -> None:
    (a, b) = _alternate(["1", "0.1"], 7)
    assert sum(i.amount for i in a.installments) == Decimal("1")
    assert sum(i.amount for i in b.installments) == Decimal("0.1")


@pytest.mark.asyncio
async def test_the_same_save_sent_twice_is_stored_once(seeded_client: AsyncClient) -> None:
    c = seeded_client
    borrower, lender = await _people(c, 2)
    body = await _body(c, borrower, lender, client_key=str(uuid4()))
    # At the same moment, then again later.
    a, b = await asyncio.gather(c.post("/api/loans", json=body), c.post("/api/loans", json=body))
    loan_id = await _create(c, body)
    assert (a.status_code, a.json()["id"], b.json()["id"]) == (201, loan_id, loan_id)
    assert await _create(c, {**body, "client_key": str(uuid4())}) != loan_id

    pay = {
        "amount": "1",
        "paid": {"year": 1405, "month": 9, "day": 1},
        "client_key": str(uuid4()),
    }
    url = f"/api/loans/{loan_id}/payments"
    await asyncio.gather(c.post(url, json=pay), c.post(url, json=pay))
    r = await c.post(url, json=pay)
    assert (r.status_code, len(r.json())) == (201, 1)
    assert Decimal(str((await c.get(f"/api/loans/{loan_id}")).json()["totals"]["paid"])) == 1


@pytest.mark.asyncio
async def test_new_topic(seeded_client: AsyncClient) -> None:
    c = seeded_client
    r = await c.post("/api/topics", json={"name": "  خرید   دوچرخه "})
    assert r.status_code == 201, r.text
    topics = {t["id"]: t["name"] for t in (await c.get("/api/topics")).json()}
    assert topics[r.json()["id"]] == "خرید دوچرخه"
    again = await c.post("/api/topics", json={"name": "خرید دوچرخه"})
    assert again.json() == r.json()
    assert _field(await c.post("/api/topics", json={"name": "  "})) == "name"
