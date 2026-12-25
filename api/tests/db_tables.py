"""Tables integration tests wipe, children before parents (FK order).

One list for every test module: add a new table here once.
"""

WIPE_TABLES = (
    "audit_log",
    "receipt",
    "payment_allocation",
    "payment",
    "person_contact",
    "liaison_alias",
    "person_alias",
    "data_issue",
    "installment",
    "loan_party",
    "loan_intermediary",
    "loan",
    "import",
    "person_guarantor",
    "person",
    "app_user",
)
