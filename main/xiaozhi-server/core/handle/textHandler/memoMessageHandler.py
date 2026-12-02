import asyncio
import json
from typing import Any, Dict, TYPE_CHECKING

from core.handle.textMessageHandler import TextMessageHandler
from core.handle.textMessageType import TextMessageType
from core.utils.memo_store import MemoStoreError, memo_store

if TYPE_CHECKING:
    from core.connection import ConnectionHandler

TAG = __name__


class MemoTextMessageHandler(TextMessageHandler):
    @property
    def message_type(self) -> TextMessageType:
        return TextMessageType.MEMO

    @staticmethod
    def _response(msg_json, **fields):
        response = {
            "type": TextMessageType.MEMO.value,
            "action": msg_json.get("action"),
            "request_id": msg_json.get("request_id"),
        }
        response.update(fields)
        return response

    async def handle(
        self, conn: "ConnectionHandler", msg_json: Dict[str, Any]
    ) -> None:
        action = msg_json.get("action")
        if action not in ("list", "add", "delete"):
            await self._send(
                conn, self._response(msg_json, ok=False, error="不支持的备忘录操作")
            )
            return

        device_id = getattr(conn, "device_id", None)
        try:
            if action == "list":
                items = await asyncio.to_thread(memo_store.list, device_id)
                response = self._response(msg_json, ok=True, items=items)
            elif action == "add":
                item = await asyncio.to_thread(
                    memo_store.add, device_id, msg_json.get("content")
                )
                response = self._response(msg_json, ok=True, item=item)
            else:
                memo_id = msg_json.get("memo_id")
                deleted = await asyncio.to_thread(
                    memo_store.delete, device_id, memo_id
                )
                if deleted:
                    response = self._response(msg_json, ok=True, memo_id=memo_id)
                else:
                    response = self._response(
                        msg_json, ok=False, error="未找到要删除的备忘录"
                    )
        except MemoStoreError as exc:
            response = self._response(msg_json, ok=False, error=str(exc))
        except Exception as exc:
            conn.logger.bind(tag=TAG).error(
                f"备忘录操作失败: {type(exc).__name__}"
            )
            response = self._response(
                msg_json, ok=False, error="备忘录操作失败，请稍后重试"
            )

        await self._send(conn, response)

    @staticmethod
    async def _send(conn, response):
        await conn.websocket.send(json.dumps(response, ensure_ascii=False))
