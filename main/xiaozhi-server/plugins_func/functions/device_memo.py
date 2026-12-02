from typing import TYPE_CHECKING

from core.utils.memo_store import MemoStoreError, memo_store
from plugins_func.register import Action, ActionResponse, ToolType, register_function

if TYPE_CHECKING:
    from core.connection import ConnectionHandler

MAX_SPEAK_ITEMS = 5
MAX_CONTENT_PREVIEW_LENGTH = 80
MAX_RESPONSE_LENGTH = 500


get_device_memo_function_desc = {
    "type": "function",
    "function": {
        "name": "get_device_memo",
        "description": "查看、读取或朗读当前设备的备忘录",
        "parameters": {
            "type": "object",
            "properties": {},
            "required": [],
        },
    },
}


def _format_memos(memos):
    if not memos:
        return "暂无备忘录"

    lines = []
    for index, memo in enumerate(memos[:MAX_SPEAK_ITEMS], start=1):
        content = memo["content"]
        if len(content) > MAX_CONTENT_PREVIEW_LENGTH:
            content = content[:MAX_CONTENT_PREVIEW_LENGTH] + "……"
        lines.append(f"{index}、{content}")

    remaining = len(memos) - len(lines)
    if remaining:
        lines.append(f"还有{remaining}条备忘录未朗读。")
    response = "\n".join(lines)
    if len(response) > MAX_RESPONSE_LENGTH:
        raise ValueError("备忘录朗读内容超出长度限制")
    return response


@register_function(
    "get_device_memo", get_device_memo_function_desc, ToolType.SYSTEM_CTL
)
def get_device_memo(conn: "ConnectionHandler"):
    try:
        response = _format_memos(memo_store.list(conn.device_id))
        return ActionResponse(
            action=Action.RESPONSE, result=response, response=response
        )
    except MemoStoreError as exc:
        return ActionResponse(
            action=Action.RESPONSE, result=str(exc), response=str(exc)
        )
    except Exception:
        response = "备忘录读取失败，请稍后重试"
        return ActionResponse(
            action=Action.RESPONSE, result=response, response=response
        )
