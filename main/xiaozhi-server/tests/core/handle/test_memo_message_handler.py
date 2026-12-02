import asyncio
import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from core.handle.textHandler import memoMessageHandler
from core.handle.textHandler.memoMessageHandler import MemoTextMessageHandler
from core.handle.textMessageHandlerRegistry import TextMessageHandlerRegistry
from core.utils.memo_store import MemoStore


class WebSocket:
    def __init__(self):
        self.messages = []

    async def send(self, message):
        self.messages.append(json.loads(message))


@pytest.fixture
def memo_runtime(tmp_path, monkeypatch):
    store = MemoStore(tmp_path / "memos.db")
    monkeypatch.setattr(memoMessageHandler, "memo_store", store)
    logger = Mock()
    logger.bind.return_value = logger
    websocket = WebSocket()
    conn = SimpleNamespace(device_id="device-a", websocket=websocket, logger=logger)
    return store, conn, websocket


def run_handler(conn, websocket, **message):
    message.update(type="memo", request_id=message.get("request_id", "request-1"))
    asyncio.run(MemoTextMessageHandler().handle(conn, message))
    return websocket.messages[-1]


def test_add_list_delete(memo_runtime):
    store, conn, websocket = memo_runtime
    added = run_handler(conn, websocket, action="add", content="  记得浇水  ")
    assert added == {
        "type": "memo",
        "action": "add",
        "request_id": "request-1",
        "ok": True,
        "item": added["item"],
    }
    assert added["item"]["content"] == "记得浇水"

    listed = run_handler(conn, websocket, action="list", request_id="request-2")
    assert listed["request_id"] == "request-2"
    assert listed["ok"] is True
    assert listed["items"] == [added["item"]]

    deleted = run_handler(
        conn, websocket, action="delete", memo_id=added["item"]["id"]
    )
    assert deleted["ok"] is True
    assert deleted["memo_id"] == added["item"]["id"]
    assert store.list("device-a") == []


def test_spoofed_device_fields_are_ignored(memo_runtime):
    store, conn, websocket = memo_runtime
    store.add("device-b", "其他设备的秘密")
    run_handler(
        conn,
        websocket,
        action="add",
        content="当前设备",
        device_id="device-b",
        target_device_id="device-b",
        deviceId="device-b",
    )

    response = run_handler(
        conn, websocket, action="list", device_id="device-b", target_device_id="device-b"
    )
    assert [item["content"] for item in response["items"]] == ["当前设备"]
    assert [item["content"] for item in store.list("device-b")] == ["其他设备的秘密"]


def test_missing_device_invalid_input_limit_and_unknown_action(memo_runtime):
    store, conn, websocket = memo_runtime
    conn.device_id = None
    response = run_handler(conn, websocket, action="list")
    assert response["ok"] is False
    assert "设备ID" in response["error"]

    conn.device_id = "device-a"
    response = run_handler(conn, websocket, action="unknown")
    assert response["ok"] is False
    assert response["error"] == "不支持的备忘录操作"

    response = run_handler(conn, websocket, action="add", content=" ")
    assert response["ok"] is False
    assert "不能为空" in response["error"]

    response = run_handler(conn, websocket, action="delete", memo_id="invalid")
    assert response["ok"] is False
    assert "备忘录ID" in response["error"]

    for index in range(100):
        store.add("device-a", f"备忘录{index}")
    response = run_handler(conn, websocket, action="add", content="超出上限")
    assert response["ok"] is False
    assert "上限" in response["error"]


def test_delete_missing_memo_returns_chinese_error(memo_runtime):
    _, conn, websocket = memo_runtime
    response = run_handler(conn, websocket, action="delete", memo_id=999)
    assert response["ok"] is False
    assert response["error"] == "未找到要删除的备忘录"


def test_memo_handler_is_registered():
    registry = TextMessageHandlerRegistry()
    assert isinstance(registry.get_handler("memo"), MemoTextMessageHandler)
