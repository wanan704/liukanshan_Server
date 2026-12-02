import asyncio
import json
from types import SimpleNamespace

import pytest

from core.handle import intentHandler


def make_conn(functions):
    return SimpleNamespace(
        intent_type="function_call",
        config={
            "selected_module": {"Intent": "function_call"},
            "Intent": {"function_call": {"functions": functions}},
        },
    )


@pytest.mark.parametrize("plugin_name", ["device_memo", "get_device_memo"])
@pytest.mark.parametrize("command", ["查看备忘录。", "读取备忘录！", "朗读备忘录"])
def test_exact_memo_command_uses_existing_function_call_path(
    monkeypatch, plugin_name, command
):
    conn = make_conn([plugin_name])
    captured = {}

    async def no_exit(conn_arg, text):
        return False

    async def no_wakeup(conn_arg, text):
        return False

    async def process(conn_arg, intent_result, original_text):
        captured["intent"] = json.loads(intent_result)
        captured["original_text"] = original_text
        return True

    async def unexpected_llm(*args):
        raise AssertionError("精确备忘录命令不应调用LLM")

    monkeypatch.setattr(intentHandler, "check_direct_exit", no_exit)
    monkeypatch.setattr(intentHandler, "checkWakeupWords", no_wakeup)
    monkeypatch.setattr(intentHandler, "process_intent_result", process)
    monkeypatch.setattr(intentHandler, "analyze_intent_with_llm", unexpected_llm)

    assert asyncio.run(intentHandler.handle_user_intent(conn, command)) is True
    function_call = captured["intent"]["function_call"]
    assert function_call["name"] == "get_device_memo"
    assert json.loads(function_call["arguments"]) == {}
    assert captured["original_text"] == command
    assert isinstance(conn.sentence_id, str) and len(conn.sentence_id) == 32


@pytest.mark.parametrize(
    "functions,text",
    [
        ([], "查看备忘录"),
        (["device_memo"], "请查看备忘录"),
        (["device_memo"], "查看备忘录内容"),
    ],
)
def test_memo_interception_is_exact_and_requires_enabled_plugin(
    monkeypatch, functions, text
):
    conn = make_conn(functions)

    async def no_exit(conn_arg, filtered_text):
        return False

    async def no_wakeup(conn_arg, filtered_text):
        return False

    async def unexpected_process(*args):
        raise AssertionError("不应拦截该输入")

    monkeypatch.setattr(intentHandler, "check_direct_exit", no_exit)
    monkeypatch.setattr(intentHandler, "checkWakeupWords", no_wakeup)
    monkeypatch.setattr(intentHandler, "process_intent_result", unexpected_process)

    assert asyncio.run(intentHandler.handle_user_intent(conn, text)) is False
    assert not hasattr(conn, "sentence_id")
