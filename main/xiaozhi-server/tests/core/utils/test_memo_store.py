import sqlite3

import pytest

from core.utils.memo_store import MemoLimitError, MemoStore, MemoValidationError


def test_add_list_delete_and_persistence(tmp_path):
    db_path = tmp_path / "memos.db"
    store = MemoStore(db_path)
    first = store.add("device-a", "  第一条备忘录  ")
    second = store.add("device-a", "第二条备忘录")

    assert first["content"] == "第一条备忘录"
    assert set(first) == {"id", "content", "created_at"}
    assert [item["id"] for item in store.list("device-a")] == [
        second["id"],
        first["id"],
    ]

    reopened = MemoStore(db_path)
    assert [item["id"] for item in reopened.list("device-a")] == [
        second["id"],
        first["id"],
    ]
    assert reopened.delete("device-a", first["id"]) is True
    assert reopened.delete("device-a", first["id"]) is False
    assert [item["id"] for item in reopened.list("device-a")] == [second["id"]]

    with sqlite3.connect(db_path) as conn:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0].lower() == "wal"


def test_device_isolation_and_delete_requires_matching_device(tmp_path):
    store = MemoStore(tmp_path / "memos.db")
    memo_a = store.add("device-a", "设备A")
    store.add("device-b", "设备B")

    assert [item["content"] for item in store.list("device-a")] == ["设备A"]
    assert [item["content"] for item in store.list("device-b")] == ["设备B"]
    assert store.delete("device-b", memo_a["id"]) is False
    assert len(store.list("device-a")) == 1


@pytest.mark.parametrize("content", [None, 123, "", "   ", "\n\t"])
def test_content_rejects_missing_blank_and_non_string(tmp_path, content):
    store = MemoStore(tmp_path / "memos.db")
    with pytest.raises(MemoValidationError):
        store.add("device-a", content)


def test_content_length_boundaries(tmp_path):
    store = MemoStore(tmp_path / "memos.db")
    item = store.add("device-a", "备" * 1000)
    assert len(item["content"]) == 1000
    with pytest.raises(MemoValidationError, match="1000"):
        store.add("device-a", "备" * 1001)


def test_per_device_limit_and_invalid_identifiers(tmp_path):
    store = MemoStore(tmp_path / "memos.db")
    for index in range(100):
        store.add("device-a", f"备忘录{index}")
    store.add("device-b", "其他设备仍可添加")

    with pytest.raises(MemoLimitError, match="100"):
        store.add("device-a", "超出上限")
    with pytest.raises(MemoValidationError, match="设备ID"):
        store.list("  ")
    for memo_id in (None, 0, -1, True, 1.5, "abc"):
        with pytest.raises(MemoValidationError, match="备忘录ID"):
            store.delete("device-a", memo_id)
