"""``Loan`` and ``LoanParty``.

A loan has a single total amount, one topic, and N parties on each side.
``LoanParty.role`` distinguishes borrowers from lenders.  Invariant
(enforced by importer, not DB): ``Σ borrower amounts = Σ lender amounts =
loan.total_amount``.

Per-loan guarantor lives on ``Loan.guarantor_id`` (Phase 1 sample: only
set on year-1405 rows).  The four guarantor *slots* on a person sit on
``person_guarantor`` instead.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy import Enum as SqlEnum
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models import Base
from app.models.contact import platform_enum
from app.models.enums import LoanOrigin, LoanPartyRole, Platform
from app.models.mixins import TimestampMixin

if TYPE_CHECKING:
    from app.models.import_ import Import
    from app.models.installment import Installment
    from app.models.person import Person
    from app.models.topic import LoanTopic


class Loan(Base, TimestampMixin):
    """One loan in one year — the central business entity."""

    __tablename__ = "loan"

    # --- required ---
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    persian_year: Mapped[int] = mapped_column(SmallInteger, nullable=False, index=True)
    loan_number: Mapped[str] = mapped_column(String(32), nullable=False)
    """Whatever the xlsm column ``ش`` / ``#ش`` contained (string for
    flexibility: legacy data sometimes carries trailing decimals)."""

    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False)
    """In million toman.  ``numeric(18,3)`` preserves fractional millions
    such as ``5.5`` without binary-float rounding."""

    topic_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("loan_topic.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    import_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("import.id", ondelete="RESTRICT"),
        nullable=True,
    )
    """The Excel import that wrote this loan; NULL for loans created in the app."""

    origin: Mapped[LoanOrigin] = mapped_column(
        SqlEnum(
            LoanOrigin,
            native_enum=False,
            length=16,
            name="ck_loan_origin",
            values_callable=lambda e: [m.value for m in e],
            create_constraint=True,
            validate_strings=True,
        ),
        nullable=False,
        default=LoanOrigin.import_,
        server_default=LoanOrigin.import_.value,
    )
    """``import`` = written by the Excel importer; ``app`` = created in the app.
    The importer guard refuses / asks before deleting a year holding ``app`` loans."""

    # --- optional ---
    channel_number: Mapped[str | None] = mapped_column(String(32), default=None)
    guarantor_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("person.id", ondelete="RESTRICT"),
        index=True,
        default=None,
    )
    liaison_label: Mapped[str | None] = mapped_column(String(80), index=True, default=None)
    description: Mapped[str | None] = mapped_column(Text, default=None)
    """Free-text note (the sheet's توضیح column, or typed in the app)."""
    note_flagged: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    """Admin marked the note as important — loan lists show a strong badge."""
    source_platform: Mapped[Platform | None] = mapped_column(
        platform_enum("ck_loan_source_platform"), nullable=True, default=None
    )
    """Where the request came in (Bale, Eitaa, …)."""
    liaison_person_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("person.id", ondelete="RESTRICT"),
        index=True,
        default=None,
    )
    """The broker as a person; ``liaison_label`` keeps the raw text («روابط» stays label-only)."""
    issued_persian_year: Mapped[int | None] = mapped_column(SmallInteger, default=None)
    issued_persian_month: Mapped[int | None] = mapped_column(SmallInteger, default=None)
    issued_persian_day: Mapped[int | None] = mapped_column(SmallInteger, default=None)
    """Date the money was paid out (known for loans created in the app)."""
    client_key: Mapped[uuid.UUID | None] = mapped_column(unique=True, default=None)
    """Sent by the form: the same save sent twice (slow network) is stored once."""
    created_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("app_user.id", ondelete="RESTRICT"), default=None
    )

    # --- relationships ---
    # init=False on every relationship side — otherwise MappedAsDataclass
    # passes the relationship attribute (e.g. topic=None) through __init__,
    # and SQLAlchemy synchronises the FK columns (topic_id, import_id, ...)
    # to None to match.  We pass the FK ids directly in the writer; the
    # ORM objects are fetched separately when needed.
    topic: Mapped[LoanTopic] = relationship(init=False)
    guarantor: Mapped[Person | None] = relationship(
        foreign_keys=[guarantor_id],
        init=False,
    )
    import_: Mapped[Import | None] = relationship(
        back_populates="loans",
        foreign_keys=[import_id],
        init=False,
    )
    parties: Mapped[list[LoanParty]] = relationship(
        back_populates="loan",
        cascade="all, delete-orphan",
        order_by="LoanParty.display_order",
        init=False,
        default_factory=list,
    )

    __table_args__ = (
        UniqueConstraint("persian_year", "loan_number", name="unique_year_number"),
        CheckConstraint("total_amount > 0", name="total_amount_positive"),
    )


class LoanParty(Base):
    """A person on one side of a loan (borrower or lender).

    Phase 1 importer emits exactly one ``borrower`` party per loan with
    ``amount = loan.total_amount`` and N ``lender`` parties whose amounts
    sum to the same total.  Schema accepts any N-to-N combination — the
    parser is the only spot that would change for multi-borrower xlsm
    revisions or a future write-UI.
    """

    __tablename__ = "loan_party"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, init=False)
    loan_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("loan.id", ondelete="CASCADE"),
        nullable=False,
    )
    person_id: Mapped[int] = mapped_column(
        BigInteger,
        ForeignKey("person.id", ondelete="RESTRICT"),
        nullable=False,
    )
    role: Mapped[LoanPartyRole] = mapped_column(
        SqlEnum(
            LoanPartyRole,
            native_enum=False,
            length=16,
            name="ck_loan_party_role",
            create_constraint=True,
            validate_strings=True,
        ),
        nullable=False,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 3), nullable=False)
    display_order: Mapped[int] = mapped_column(SmallInteger, nullable=False)

    # --- relationships --- (init=False — see note on Loan.topic)
    loan: Mapped[Loan] = relationship(back_populates="parties", init=False)
    person: Mapped[Person] = relationship(init=False)
    installments: Mapped[list[Installment]] = relationship(
        back_populates="loan_party",
        cascade="all, delete-orphan",
        order_by="(Installment.due_persian_year, Installment.due_persian_month,"
        " Installment.due_day_of_month)",
        init=False,
        default_factory=list,
    )

    __table_args__ = (
        UniqueConstraint("loan_id", "role", "person_id", name="unique_role_person"),
        CheckConstraint("amount > 0", name="amount_positive"),
        # Composite indexes for the dashboard's hottest access patterns:
        # - loan detail   → (loan_id, role) to fetch borrowers / lenders separately
        # - person profile → (person_id, role) for per-person aggregation
        Index("ix_loan_party_loan_role", "loan_id", "role"),
        Index("ix_loan_party_person_role", "person_id", "role"),
    )


class LoanIntermediary(Base):
    """«ضامن واسط»: one link of the guarantee chain of a loan, in order.

    Position 1 is the closest to the main guarantor (``Loan.guarantor_id``);
    the last one is the person who deals directly with the borrower.
    """

    __tablename__ = "loan_intermediary"

    loan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("loan.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    person_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("person.id", ondelete="RESTRICT"), nullable=False, index=True
    )

    __table_args__ = (
        UniqueConstraint("loan_id", "person_id", name="uq_loan_intermediary_loan_person"),
        CheckConstraint("position >= 1", name="position_positive"),
    )
