import httpx
from typing import TYPE_CHECKING

from config.logger import setup_logging
from plugins_func.register import register_function, ToolType, ActionResponse, Action

if TYPE_CHECKING:
    from core.connection import ConnectionHandler


TAG = __name__
logger = setup_logging()

ZHIHU_HOT_API_URL = "https://api.zhihu.com/topstory/hot-list"
DEFAULT_HOT_LIMIT = 10

GET_ZHIHU_HOT_FUNCTION_DESC = {
    "type": "function",
    "function": {
        "name": "get_zhihu_hot",
        "description": "当用户说“每日知乎”，或要求查看、收听知乎当前热榜和热门问题时调用，实时获取知乎热榜前10条。",
        "parameters": {
            "type": "object",
            "properties": {
                "lang": {
                    "type": "string",
                    "description": "返回用户使用的语言code，例如zh_CN/zh_HK/en_US/ja_JP等，默认zh_CN",
                },
            },
            "required": ["lang"],
        },
    },
}


def _parse_hot_items(payload):
    """解析知乎移动端公开热榜接口，最多保留前10条有效数据。"""
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        return []

    items = []
    for raw_item in payload["data"]:
        if not isinstance(raw_item, dict):
            continue
        target = raw_item.get("target")
        if not isinstance(target, dict):
            continue

        title = target.get("title")
        if not isinstance(title, str) or not title.strip():
            continue

        question_id = target.get("id")
        url = target.get("url", "")
        if target.get("type") == "question" and question_id is not None:
            url = f"https://www.zhihu.com/question/{question_id}"

        heat = raw_item.get("detail_text", "")
        items.append(
            {
                "title": title.strip(),
                "url": url,
                "heat": heat.strip() if isinstance(heat, str) else "",
            }
        )
        if len(items) >= DEFAULT_HOT_LIMIT:
            break

    return items


async def fetch_zhihu_hot():
    """从知乎公开接口获取当前热榜。"""
    try:
        headers = {
            "User-Agent": "Mozilla/5.0",
            "Accept": "application/json",
        }
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=3.0)) as client:
            response = await client.get(ZHIHU_HOT_API_URL, headers=headers)

        if response.status_code != 200:
            logger.bind(tag=TAG).error(
                f"获取知乎热榜失败：HTTP {response.status_code}"
            )
            return []

        return _parse_hot_items(response.json())
    except Exception as e:
        logger.bind(tag=TAG).error(f"获取知乎热榜失败: {e}")
        return []


@register_function("get_zhihu_hot", GET_ZHIHU_HOT_FUNCTION_DESC, ToolType.SYSTEM_CTL)
async def get_zhihu_hot(conn: "ConnectionHandler", lang: str = "zh_CN"):
    """获取知乎当前热榜前10条，交给大语言模型自然播报。"""
    items = await fetch_zhihu_hot()
    if not items:
        return ActionResponse(
            Action.REQLLM,
            "抱歉，暂时无法获取知乎热榜，请稍后再试。",
            None,
        )

    hot_lines = []
    for index, item in enumerate(items, start=1):
        heat = f"（{item['heat']}）" if item["heat"] else ""
        hot_lines.append(f"{index}. {item['title']}{heat}")

    hot_report = (
        f"以下是刚从知乎公开热榜接口获取的当前热榜前{len(items)}条：\n\n"
        + "\n".join(hot_lines)
        + f"\n\n请用{lang}按榜单顺序自然、简洁地向用户播报，不要编造榜单之外的内容。"
    )
    return ActionResponse(Action.REQLLM, hot_report, None)
