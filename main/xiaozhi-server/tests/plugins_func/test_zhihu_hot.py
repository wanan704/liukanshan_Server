import httpx
import pytest

from plugins_func.functions import get_zhihu_hot as zhihu_module
from plugins_func.register import Action


def _payload(count=2):
    return {
        "data": [
            {
                "detail_text": f"{index} 万热度",
                "target": {
                    "id": 1000 + index,
                    "type": "question",
                    "title": f"热榜标题{index}",
                    "url": f"https://api.zhihu.com/questions/{1000 + index}",
                },
            }
            for index in range(1, count + 1)
        ]
    }


class FakeResponse:
    def __init__(self, status_code=200, payload=None, json_error=None):
        self.status_code = status_code
        self.payload = payload
        self.json_error = json_error

    def json(self):
        if self.json_error is not None:
            raise self.json_error
        return self.payload


class FakeAsyncClient:
    response = None
    requests = []

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc_info):
        return False

    async def get(self, url, headers=None):
        self.requests.append({"url": url, "headers": headers})
        return self.response


@pytest.fixture
def fake_http(monkeypatch):
    FakeAsyncClient.requests = []
    FakeAsyncClient.response = FakeResponse(payload=_payload())
    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)
    return FakeAsyncClient


def test_parse_hot_items_returns_top10():
    items = zhihu_module._parse_hot_items(_payload(12))

    assert len(items) == 10
    assert items[0] == {
        "title": "热榜标题1",
        "url": "https://www.zhihu.com/question/1001",
        "heat": "1 万热度",
    }


@pytest.mark.parametrize("payload", [None, [], {}, {"data": "invalid"}])
def test_parse_hot_items_rejects_invalid_payload(payload):
    assert zhihu_module._parse_hot_items(payload) == []


def test_parse_hot_items_skips_invalid_entries():
    payload = {
        "data": [
            None,
            {"target": None},
            {"target": {"title": ""}},
            _payload(1)["data"][0],
        ]
    }

    items = zhihu_module._parse_hot_items(payload)

    assert len(items) == 1
    assert items[0]["title"] == "热榜标题1"


async def test_fetch_zhihu_hot_uses_public_api(fake_http):
    items = await zhihu_module.fetch_zhihu_hot()

    assert len(items) == 2
    assert fake_http.requests[0]["url"] == zhihu_module.ZHIHU_HOT_API_URL
    assert fake_http.requests[0]["headers"]["Accept"] == "application/json"


async def test_fetch_zhihu_hot_returns_empty_on_http_error(fake_http):
    fake_http.response = FakeResponse(status_code=403, payload={})

    assert await zhihu_module.fetch_zhihu_hot() == []


async def test_get_zhihu_hot_builds_llm_report(monkeypatch):
    async def fake_fetch():
        return zhihu_module._parse_hot_items(_payload(2))

    monkeypatch.setattr(zhihu_module, "fetch_zhihu_hot", fake_fetch)

    response = await zhihu_module.get_zhihu_hot(None)

    assert response.action == Action.REQLLM
    assert "1. 热榜标题1（1 万热度）" in response.result
    assert "2. 热榜标题2（2 万热度）" in response.result


async def test_get_zhihu_hot_handles_fetch_failure(monkeypatch):
    async def fake_fetch():
        return []

    monkeypatch.setattr(zhihu_module, "fetch_zhihu_hot", fake_fetch)

    response = await zhihu_module.get_zhihu_hot(None)

    assert response.action == Action.REQLLM
    assert "暂时无法获取知乎热榜" in response.result
