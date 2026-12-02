import asyncio
from typing import TYPE_CHECKING

from config.logger import setup_logging
from core.utils.util import get_ip_info
from plugins_func.register import register_function, ToolType, ActionResponse, Action

if TYPE_CHECKING:
    from core.connection import ConnectionHandler


TAG = __name__
logger = setup_logging()

GET_CURRENT_LOCATION_FUNCTION_DESC = {
    "type": "function",
    "function": {
        "name": "get_current_location",
        "description": (
            "获取用户当前所在的大致城市或地区。当用户询问“我在哪里”、"
            "“当前地区是哪里”、“我现在在哪个城市”或类似问题时调用。"
            "结果根据网络IP估算，仅用于回答当前地区，不用于查询天气。"
        ),
        "parameters": {
            "type": "object",
            "properties": {},
            "required": [],
        },
    },
}


@register_function(
    "get_current_location", GET_CURRENT_LOCATION_FUNCTION_DESC, ToolType.SYSTEM_CTL
)
async def get_current_location(conn: "ConnectionHandler"):
    """根据客户端IP获取大致城市，失败时使用插件配置的默认城市。"""
    from core.utils.cache.manager import cache_manager, CacheType

    location_config = conn.config.get("plugins", {}).get("get_current_location", {})
    default_location = location_config.get("default_location", "")
    client_ip = conn.client_ip
    location = ""
    location_source = "网络IP"

    if client_ip:
        cached_ip_info = cache_manager.get(CacheType.IP_INFO, client_ip)
        if cached_ip_info:
            location = cached_ip_info.get("city") or ""
        else:
            ip_info = await asyncio.to_thread(get_ip_info, client_ip, logger)
            if ip_info:
                cache_manager.set(CacheType.IP_INFO, client_ip, ip_info)
                location = ip_info.get("city") or ""

    if not location:
        location = default_location
        location_source = "配置的默认城市"

    if not location:
        return ActionResponse(
            Action.REQLLM,
            "暂时无法根据网络IP确定当前地区，也未配置默认城市。"
            "请如实告知用户，不要编造位置。",
            None,
        )

    location_report = (
        f"根据{location_source}获取到当前大致城市：{location}。\n"
        "请简洁地告诉用户当前大致所在地区，并说明网络定位可能存在偏差。"
        "不要编造省份、区县、街道或经纬度等未提供的信息。"
    )
    return ActionResponse(Action.REQLLM, location_report, None)
