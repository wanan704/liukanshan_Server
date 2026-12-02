from types import SimpleNamespace

from core.utils.memo_store import MemoStore
from plugins_func.functions import device_memo
from plugins_func.register import Action, ToolType, all_function_registry


def test_empty_and_device_isolated_response(tmp_path, monkeypatch):
    store = MemoStore(tmp_path / "memos.db")
    monkeypatch.setattr(device_memo, "memo_store", store)
    store.add("device-a", "设备A的备忘录")

    empty = device_memo.get_device_memo(SimpleNamespace(device_id="device-b"))
    assert empty.action == Action.RESPONSE
    assert empty.response == "暂无备忘录"

    response = device_memo.get_device_memo(SimpleNamespace(device_id="device-a"))
    assert response.action == Action.RESPONSE
    assert response.response == "1、设备A的备忘录"


def test_reads_at_most_five_items_with_bounded_length(tmp_path, monkeypatch):
    store = MemoStore(tmp_path / "memos.db")
    monkeypatch.setattr(device_memo, "memo_store", store)
    for index in range(6):
        store.add("device-a", f"第{index}条" + "长" * 200)

    result = device_memo.get_device_memo(SimpleNamespace(device_id="device-a"))
    lines = result.response.splitlines()
    assert result.action == Action.RESPONSE
    assert len(lines) == 6
    assert [line.split("、", 1)[0] for line in lines[:5]] == ["1", "2", "3", "4", "5"]
    assert all(line.endswith("……") for line in lines[:5])
    assert lines[-1] == "还有1条备忘录未朗读。"
    assert len(result.response) <= device_memo.MAX_RESPONSE_LENGTH


def test_function_registration():
    function = all_function_registry["get_device_memo"]
    assert function.type == ToolType.SYSTEM_CTL
    parameters = function.description["function"]["parameters"]
    assert parameters["properties"] == {}
    assert parameters["required"] == []
