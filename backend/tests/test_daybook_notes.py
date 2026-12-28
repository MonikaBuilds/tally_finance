"""
Day Book review notes, comments and saved filters (TFI-only data).

The store tests run against a small in-memory fake of the mysql-connector
connection, so they need no database. The endpoint tests mock the store
functions and only assert routing, permission and CSRF behaviour.
"""

import json
from datetime import date

import pytest
from fastapi.testclient import TestClient

import app.security.permissions as permissions
from app.main import app
from app.security.auth import UserContext, get_current_user
from app.security import daybook_store


# ------------------------------------------------------------------
# pure helpers
# ------------------------------------------------------------------

def test_make_voucher_key_normalizes_case_and_whitespace():
    key = daybook_store.make_voucher_key(
        " Sales ", "INV-001", "2026-03-31", " Apex Office Solutions "
    )

    assert key == "sales|inv-001|2026-03-31|apex office solutions"


def test_make_voucher_key_is_stable_for_missing_ledger():
    first = daybook_store.make_voucher_key("Journal", "12", "2026-03-31", None)
    second = daybook_store.make_voucher_key("journal", "12", "2026-03-31", "")

    assert first == second == "journal|12|2026-03-31|"


def test_normalize_filter_params_keeps_only_known_fields():
    params = {
        "from_date": "2026-04-01",
        "to_date": "2026-04-30",
        "voucher_type": "Sales",
        "view": "all",
        "basis": "accounting",
        "search": "apex",
        "detailed": True,
        "unexpected": "drop me",
        "blank": "",
    }

    normalized = daybook_store.normalize_filter_params(params)

    assert normalized == {
        "from_date": "2026-04-01",
        "to_date": "2026-04-30",
        "voucher_type": "Sales",
        "view": "all",
        "basis": "accounting",
        "search": "apex",
        "detailed": "1",
    }


def test_normalize_filter_params_drops_falsey_values():
    normalized = daybook_store.normalize_filter_params(
        {"from_date": "", "view": None, "detailed": False}
    )
    assert normalized == {}


# ------------------------------------------------------------------
# fake MySQL connection for store tests
# ------------------------------------------------------------------

class _FakeCursor:
    """Enough of the mysql cursor API for this store module."""

    def __init__(self, storage):
        self.storage = storage
        self._rows = []
        self.rowcount = 0

    def execute(self, sql, params=()):
        statement = " ".join(sql.split()).upper()

        if statement.startswith("CREATE TABLE"):
            return

        if statement.startswith("INSERT INTO DAY_BOOK_REVIEWS"):
            self._insert_review(params)
            return

        if statement.startswith("INSERT INTO DAY_BOOK_COMMENTS"):
            self._insert_comment(params)
            return

        if statement.startswith("SELECT") and "FROM DAY_BOOK_REVIEWS" in statement:
            self._rows = list(self.storage["reviews"])
            return

        if statement.startswith("SELECT") and "FROM DAY_BOOK_COMMENTS" in statement:
            self._rows = list(self.storage["comments"])
            return

        if statement.startswith("DELETE FROM DAY_BOOK_COMMENTS"):
            comment_id, org, user_id = params
            before = len(self.storage["comments"])
            self.storage["comments"] = [
                row for row in self.storage["comments"]
                if not (
                    row["comment_id"] == comment_id
                    and row["organization_id"] == org
                    and row["created_by"] == user_id
                )
            ]
            self.rowcount = before - len(self.storage["comments"])
            return

        if statement.startswith("INSERT INTO DAY_BOOK_SAVED_FILTERS"):
            filter_id, org, user_id, name, company, params_json = params
            self.storage["filters"].append(
                {
                    "filter_id": filter_id,
                    "organization_id": org,
                    "user_id": user_id,
                    "name": name,
                    "company_name": company,
                    "params_json": params_json,
                    "created_at": "2026-04-01T10:00:00",
                }
            )
            return

        if statement.startswith("SELECT") and "FROM DAY_BOOK_SAVED_FILTERS" in statement:
            self._rows = list(self.storage["filters"])
            return

        if statement.startswith("DELETE FROM DAY_BOOK_SAVED_FILTERS"):
            filter_id, org, user_id = params
            before = len(self.storage["filters"])
            self.storage["filters"] = [
                row for row in self.storage["filters"]
                if not (
                    row["filter_id"] == filter_id
                    and row["organization_id"] == org
                    and row["user_id"] == user_id
                )
            ]
            self.rowcount = before - len(self.storage["filters"])
            return

        raise AssertionError(f"Unhandled SQL in fake cursor: {sql}")

    def _insert_review(self, params):
        (
            review_id,
            org,
            company,
            _voucher_hash,
            voucher_key,
            voucher_type,
            voucher_number,
            voucher_date,
            ledger_name,
            status,
            reviewed_by,
            reviewed_by_name,
        ) = params

        existing = next(
            (
                row for row in self.storage["reviews"]
                if row["organization_id"] == org
                and row["company_name"] == company
                and row["voucher_key"] == voucher_key
            ),
            None,
        )

        payload = {
            "review_id": review_id,
            "organization_id": org,
            "company_name": company,
            "voucher_key": voucher_key,
            "voucher_type": voucher_type,
            "voucher_number": voucher_number,
            "voucher_date": voucher_date,
            "ledger_name": ledger_name,
            "status": status,
            "reviewed_by": reviewed_by,
            "reviewed_by_name": reviewed_by_name,
            "updated_at": "2026-04-01T10:00:00",
        }

        if existing is not None:
            existing.update(payload)
        else:
            self.storage["reviews"].append(payload)

    def _insert_comment(self, params):
        (
            comment_id,
            org,
            company,
            _voucher_hash,
            voucher_key,
            voucher_type,
            voucher_number,
            voucher_date,
            ledger_name,
            comment,
            created_by,
            created_by_name,
        ) = params

        self.storage["comments"].append(
            {
                "comment_id": comment_id,
                "organization_id": org,
                "company_name": company,
                "voucher_key": voucher_key,
                "voucher_type": voucher_type,
                "voucher_number": voucher_number,
                "voucher_date": voucher_date,
                "ledger_name": ledger_name,
                "comment": comment,
                "created_by": created_by,
                "created_by_name": created_by_name,
                "created_at": "2026-04-01T10:00:00",
            }
        )

    def fetchall(self):
        return list(self._rows)

    def fetchone(self):
        if not self._rows:
            return None
        if isinstance(self._rows[0], dict):
            return self._rows[-1]
        return self._rows[-1]

    def close(self):
        pass


class _FakeConnection:
    def __init__(self, storage):
        self.storage = storage
        self.committed = False

    def cursor(self, dictionary=False):
        return _FakeCursor(self.storage)

    def commit(self):
        self.committed = True

    def rollback(self):
        pass

    def start_transaction(self):
        pass

    def close(self):
        pass


@pytest.fixture
def fake_db(monkeypatch):
    storage = {"reviews": [], "comments": [], "filters": []}

    def _get_connection():
        return _FakeConnection(storage)

    monkeypatch.setattr(daybook_store, "get_connection", _get_connection)

    return storage


def test_review_status_round_trip(fake_db):
    result = daybook_store.set_review_status(
        organization_id="org",
        company_name="ABC Pvt Ltd",
        voucher_type="Sales",
        voucher_number="INV-1",
        voucher_date="2026-03-31",
        ledger_name="Apex",
        status="reviewed",
        user_id="u1",
        username="monika",
    )

    assert result["status"] == "reviewed"
    assert result["voucher_key"] == "sales|inv-1|2026-03-31|apex"

    reviews = daybook_store.list_reviews(
        organization_id="org",
        company_name="ABC Pvt Ltd",
    )

    assert reviews["sales|inv-1|2026-03-31|apex"]["status"] == "reviewed"
    assert reviews["sales|inv-1|2026-03-31|apex"]["reviewed_by_name"] == "monika"


def test_review_can_be_toggled_back_to_open(fake_db):
    kwargs = dict(
        organization_id="org",
        company_name="ABC Pvt Ltd",
        voucher_type="Sales",
        voucher_number="INV-1",
        voucher_date="2026-03-31",
        ledger_name="Apex",
        user_id="u1",
        username="monika",
    )

    daybook_store.set_review_status(status="reviewed", **kwargs)
    daybook_store.set_review_status(status="open", **kwargs)

    # An Open review is the default, so it is not returned in the payload.
    reviews = daybook_store.list_reviews(
        organization_id="org",
        company_name="ABC Pvt Ltd",
    )

    assert reviews == {}


def test_set_review_status_rejects_unknown_status(fake_db):
    with pytest.raises(ValueError):
        daybook_store.set_review_status(
            organization_id="org",
            company_name="ABC Pvt Ltd",
            voucher_type="Sales",
            voucher_number="INV-1",
            voucher_date="2026-03-31",
            ledger_name="Apex",
            status="maybe",
            user_id="u1",
            username="monika",
        )


def test_add_and_list_comments_marks_author_delete(fake_db):
    daybook_store.add_comment(
        organization_id="org",
        company_name="ABC Pvt Ltd",
        voucher_type="Purchase",
        voucher_number="P-9",
        voucher_date="2026-03-31",
        ledger_name="Apex Office Solutions",
        comment="Checked with the vendor",
        user_id="u1",
        username="monika",
    )

    threads = daybook_store.list_comments(
        organization_id="org",
        company_name="ABC Pvt Ltd",
        viewer_user_id="u1",
    )

    key = "purchase|p-9|2026-03-31|apex office solutions"
    assert key in threads
    assert threads[key][0]["comment"] == "Checked with the vendor"
    assert threads[key][0]["can_delete"] is True

    # Another user cannot delete it, so the control is hidden for them.
    other_view = daybook_store.list_comments(
        organization_id="org",
        company_name="ABC Pvt Ltd",
        viewer_user_id="u2",
    )
    assert other_view[key][0]["can_delete"] is False


def test_add_comment_requires_text(fake_db):
    with pytest.raises(ValueError):
        daybook_store.add_comment(
            organization_id="org",
            company_name="ABC Pvt Ltd",
            voucher_type="Purchase",
            voucher_number="P-9",
            voucher_date="2026-03-31",
            ledger_name="Apex",
            comment="   ",
            user_id="u1",
            username="monika",
        )


def test_delete_comment_only_by_author(fake_db):
    saved = daybook_store.add_comment(
        organization_id="org",
        company_name="ABC Pvt Ltd",
        voucher_type="Purchase",
        voucher_number="P-9",
        voucher_date="2026-03-31",
        ledger_name="Apex",
        comment="Note",
        user_id="u1",
        username="monika",
    )

    # A different user cannot delete it.
    assert daybook_store.delete_comment(
        organization_id="org",
        comment_id=saved["comment_id"],
        user_id="u2",
    ) is False

    assert daybook_store.delete_comment(
        organization_id="org",
        comment_id=saved["comment_id"],
        user_id="u1",
    ) is True


def test_saved_filter_round_trip(fake_db):
    created = daybook_store.create_saved_filter(
        organization_id="org",
        user_id="u1",
        name="Sales this month",
        company_name="ABC Pvt Ltd",
        params={"from_date": "2026-04-01", "voucher_type": "Sales", "detailed": True},
    )

    assert created["params"]["detailed"] == "1"

    listed = daybook_store.list_saved_filters(
        organization_id="org",
        user_id="u1",
        company_name="ABC Pvt Ltd",
    )

    assert len(listed) == 1
    assert listed[0]["name"] == "Sales this month"
    assert listed[0]["params"]["voucher_type"] == "Sales"


def test_saved_filter_requires_a_value(fake_db):
    with pytest.raises(ValueError):
        daybook_store.create_saved_filter(
            organization_id="org",
            user_id="u1",
            name="Empty",
            company_name="ABC Pvt Ltd",
            params={},
        )


def test_saved_filter_delete_scoped_to_owner(fake_db):
    created = daybook_store.create_saved_filter(
        organization_id="org",
        user_id="u1",
        name="Mine",
        company_name="ABC Pvt Ltd",
        params={"view": "all"},
    )

    assert daybook_store.delete_saved_filter(
        organization_id="org",
        user_id="u2",
        filter_id=created["filter_id"],
    ) is False

    assert daybook_store.delete_saved_filter(
        organization_id="org",
        user_id="u1",
        filter_id=created["filter_id"],
    ) is True


def test_list_saved_filters_parses_json_string(fake_db):
    fake_db["filters"].append(
        {
            "filter_id": "f1",
            "organization_id": "org",
            "user_id": "u1",
            "name": "Stored",
            "company_name": None,
            "params_json": json.dumps({"search": "apex"}),
            "created_at": "2026-04-01T10:00:00",
        }
    )

    listed = daybook_store.list_saved_filters(
        organization_id="org",
        user_id="u1",
        company_name="ABC Pvt Ltd",
    )

    assert listed[0]["params"] == {"search": "apex"}


# ------------------------------------------------------------------
# endpoint permission wiring
# ------------------------------------------------------------------

@pytest.fixture
def as_user(monkeypatch):
    """Sign in as a synthetic user holding only the given permissions."""

    def _sign_in(*granted: str):
        user = UserContext(
            user_id="qa-user",
            allowed_companies=("ABC Pvt Ltd",),
            organization_id="qa-org",
        )
        app.dependency_overrides[get_current_user] = lambda: user
        monkeypatch.setattr(
            permissions,
            "user_has_permission",
            lambda user_id, code: code in granted,
        )
        return user

    yield _sign_in
    app.dependency_overrides.pop(get_current_user, None)


def test_notes_route_requires_day_book_permission(as_user):
    as_user("inventory")

    response = TestClient(app).get(
        "/api/v1/day-book/notes",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 403
    assert "day_book" in response.json()["detail"]


def test_notes_route_denies_profit_loss_without_day_book(as_user):
    as_user("profit_loss", "sensitive_data")

    response = TestClient(app).get(
        "/api/v1/day-book/notes",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 403
    assert "day_book" in response.json()["detail"]


def test_saved_filters_route_requires_day_book_permission(as_user):
    as_user("inventory")

    response = TestClient(app).get(
        "/api/v1/day-book/saved-filters",
        params={"company_name": "ABC Pvt Ltd"},
    )

    assert response.status_code == 403


def test_review_write_refuses_another_company(as_user, monkeypatch):
    """A review cannot be posted against a company the user cannot access."""
    as_user("day_book", "sensitive_data")

    # Never let the request reach the store: authorization must fail first.
    monkeypatch.setattr(
        "app.api.daybook.set_review_status",
        lambda **kwargs: pytest.fail("store must not be called for a denied company"),
    )

    response = TestClient(app).post(
        "/api/v1/day-book/reviews",
        json={
            "company_name": "Some Other Company",
            "voucher_type": "Sales",
            "voucher_number": "INV-1",
            "voucher_date": "2026-03-31",
            "ledger_name": "Apex",
            "status": "reviewed",
        },
    )

    assert response.status_code == 403


def test_comment_write_refuses_another_company(as_user, monkeypatch):
    as_user("day_book", "sensitive_data")
    monkeypatch.setattr(
        "app.api.daybook.add_comment",
        lambda **kwargs: pytest.fail("store must not be called for a denied company"),
    )

    response = TestClient(app).post(
        "/api/v1/day-book/comments",
        json={
            "company_name": "Some Other Company",
            "voucher_type": "Sales",
            "voucher_number": "INV-1",
            "voucher_date": "2026-03-31",
            "ledger_name": "Apex",
            "comment": "hi",
        },
    )

    assert response.status_code == 403


def test_review_write_succeeds_for_authorized_company(as_user, monkeypatch):
    as_user("day_book", "sensitive_data")

    captured = {}

    def fake_set_review_status(**kwargs):
        captured.update(kwargs)
        return {
            "voucher_key": "sales|inv-1|2026-03-31|apex",
            "status": kwargs["status"],
            "reviewed_by": kwargs["user_id"],
            "reviewed_by_name": kwargs["username"],
        }

    # The username lookup hits MySQL; stub it out for an offline test.
    monkeypatch.setattr("app.api.daybook.get_user_by_id", lambda user_id: None)
    monkeypatch.setattr("app.api.daybook.set_review_status", fake_set_review_status)

    response = TestClient(app).post(
        "/api/v1/day-book/reviews",
        json={
            "company_name": "ABC Pvt Ltd",
            "voucher_type": "Sales",
            "voucher_number": "INV-1",
            "voucher_date": "2026-03-31",
            "ledger_name": "Apex",
            "status": "reviewed",
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["success"] is True
    assert body["review"]["status"] == "reviewed"
    assert captured["company_name"] == "ABC Pvt Ltd"
    assert captured["voucher_date"] == "2026-03-31"
