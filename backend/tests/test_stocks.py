import os

os.environ["ALLOWED_ORIGINS"] = "http://localhost:3000"

from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    assert client.get("/api/health").json()["data"]["status"] == "ok"


def test_quote_and_leading_zero_code():
    assert client.get("/api/stocks/300059/quote").json()["data"]["name"] == "东方财富"
    assert client.get("/api/stocks/000001/quote").json()["data"]["code"] == "000001"


def test_invalid_and_unknown_codes():
    assert client.get("/api/stocks/123/quote").status_code == 400
    assert client.get("/api/stocks/999999/quote").status_code == 404


def test_history_and_search():
    history = client.get("/api/stocks/600519/history?period=5d").json()["data"]
    assert len(history["points"]) == 5
    assert history["points"][-1]["close"] == 1798
    matches = client.get("/api/stocks/search?q=茅台").json()["data"]
    assert matches[0]["code"] == "600519"


def test_cors_allowed():
    response = client.options("/api/health", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"})
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"

