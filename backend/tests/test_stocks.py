import os

os.environ["ALLOWED_ORIGINS"] = "http://localhost:3000"

from fastapi.testclient import TestClient
from app.main import app
from app.services import stock_directory

client = TestClient(app)


def test_health():
    assert client.get("/api/health").json()["data"]["status"] == "ok"


def test_quote_and_leading_zero_code():
    assert client.get("/api/stocks/300059/quote").json()["data"]["name"] == "东方财富"
    assert client.get("/api/stocks/000001/quote").json()["data"]["code"] == "000001"


def test_invalid_and_unknown_codes():
    assert client.get("/api/stocks/123/quote").status_code == 400
    assert client.get("/api/stocks/999999/quote").status_code == 404


def test_history_and_search(monkeypatch):
    monkeypatch.setattr(stock_directory, "catalog", lambda: {
        "601318": {"code": "601318", "name": "中国平安", "exchange": "SSE", "pinyin": "zgpa"},
        "000002": {"code": "000002", "name": "万科A", "exchange": "SZSE"},
    })
    history = client.get("/api/stocks/600519/history?period=5d").json()["data"]
    assert len(history["points"]) == 5
    assert history["points"][-1]["close"] == 1798
    matches = client.get("/api/stocks/search?q=茅台").json()["data"]
    assert matches[0]["code"] == "600519"
    assert client.get("/api/stocks/search?q=zgpa").json()["data"][0]["code"] == "601318"
    assert client.get("/api/stocks/search?q=０００００２").json()["data"][0]["code"] == "000002"


def test_profile_for_stock_outside_demo_list(monkeypatch):
    monkeypatch.setattr(stock_directory, "catalog", lambda: {
        "601318": {"code": "601318", "name": "中国平安", "exchange": "SSE"},
    })
    monkeypatch.setattr(stock_directory, "_company", lambda *_: {"industry": "保险业", "source": "akshare"})
    data = client.get("/api/stocks/601318/profile").json()["data"]
    assert (data["name"], data["exchange"], data["industry"], data["source"]) == ("中国平安", "SSE", "保险业", "akshare")


def test_company_description_keeps_business_and_filters_registry_noise():
    business = "公司主要从事动力电池的研发和生产。"
    admin = "会计师事务所出具《验资报告》，公司取得营业执照。"
    assert stock_directory._company_description({
        "主营业务": f"<p>主营业务：{business}{business}</p>", "机构简介": admin,
    }) == business
    assert stock_directory._company_description({"机构简介": admin + business}) == business
    assert stock_directory._company_description({"主营业务": "--", "机构简介": admin}) is None


def test_cors_allowed():
    response = client.options("/api/health", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"})
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"



def test_apple_style_periods_sparklines_and_quote_extras():
    intraday = client.get("/api/stocks/600519/history?period=1d").json()["data"]
    assert intraday["granularity"] == "minute" and len(intraday["points"]) == 241
    assert intraday["points"][-1]["close"] == 1798 and intraday["reference"] == 1790.5
    assert min(p["low"] for p in intraday["points"]) == 1782 and max(p["high"] for p in intraday["points"]) == 1810
    for period, granularity in (("1m", "day"), ("1y", "day"), ("10y", "week"), ("all", "week"), ("ytd", "day")):
        data = client.get(f"/api/stocks/600519/history?period={period}").json()["data"]
        assert data["granularity"] == granularity and data["points"][-1]["close"] == 1798
    again = client.get("/api/stocks/600519/history?period=1y").json()["data"]
    assert again["points"] == client.get("/api/stocks/600519/history?period=1y").json()["data"]["points"]
    assert client.get("/api/stocks/600519/history?period=bogus").status_code == 400
    quote = client.get("/api/stocks/600519/quote").json()["data"]
    assert quote["week52_low"] < 1798 < quote["week52_high"] and quote["avg_volume"] > 0
    spark = client.get("/api/stocks/sparklines?codes=600519,000001").json()["data"]
    assert [s["code"] for s in spark] == ["600519", "000001"] and spark[0]["closes"][-1] == 1798
    assert client.get("/api/stocks/sparklines?codes=999999").status_code == 404
