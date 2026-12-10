import json

import pytest

from app.services import market_quotes


def test_tencent_limits_distinguish_touch_and_latest_at_limit():
    quote = ["0"] * 49
    quote[33], quote[34], quote[47], quote[48] = "22.00", "18.05", "22.00", "18.00"
    assert market_quotes._limit_events(quote, 21.5, 20) == [
        {"direction": "up", "at_limit": False, "price": 22.0},
    ]
    assert market_quotes._limit_events(quote, 22, 20)[0]["at_limit"]
    quote[47], quote[48] = "-1", "-1"
    assert market_quotes._limit_events(quote, 22, 20) == []


def test_server_indicators_have_warmup_and_exclude_today_from_volume_reference():
    bars = [{"close": 10.0, "volume": 100.0} for _ in range(35)]
    bars[-1] = {"close": 15.0, "volume": 200.0}
    points = list(market_quotes.add_indicators(bars, daily=True))
    assert points[18]["ma20"] is None
    assert points[19]["ma20"] == 10.0
    assert points[32]["macd"] is None
    assert points[33]["macd"] == 0
    assert points[-1]["ma5"] == 11
    assert points[-1]["ma20"] == 10.25
    dif = 5 * (2 / 13 - 2 / 27)
    assert points[-1]["dif"] == round(dif, 4)
    assert points[-1]["macd"] == round(2 * dif * (1 - 2 / 10), 4)
    assert points[-1]["volume_spike"] and points[-1]["volume_ratio"] == 2


def test_quote_adapters_keep_real_ohlc_and_convert_cumulative_minute_volume(monkeypatch):
    data = {
        "day": [["2026-12-08", "10", "11", "12", "9", "17"]],
        "data": {"date": "20261208", "data": [
            "1230 5.00 99", "0931 11 17 18100", "0930 10 6 6000", "0932 11 16 17000",
        ]},
        "qt": {"sh600519": ["1", "贵州茅台", "600519", "11", "10"]},
    }
    calls = []

    def download(url, _headers):
        calls.append(url)
        return json.dumps({"code": 0, "data": {"sh600519": data}})

    monkeypatch.setattr(market_quotes, "download", download)
    monkeypatch.setattr(market_quotes, "_cache", market_quotes.OrderedDict())
    daily = market_quotes.get_market_quote("600519", "day")
    assert daily["points"][0]["high"] == 12
    assert daily["points"][0]["open"] == 10
    minute = market_quotes.get_market_quote("600519", "minute")
    assert [point["volume"] for point in minute["points"]] == [6, 11]
    assert minute["reference"] == 10 and minute["as_of"] == "2026-12-08 09:31"
    assert minute["points"][1]["open"] is None
    assert minute["points"][1]["average"] == round(18100 / 1700, 4)
    assert [point["amount"] for point in minute["points"]] == [6000, 12100]
    assert market_quotes.get_market_quote("600519", "minute")["status"] == "cached"
    assert len(calls) == 2


def test_forward_adjusted_history_uses_its_own_series_and_cache(monkeypatch):
    raw = ["2026-12-08", "10", "11", "12", "9", "17"]
    adjusted = ["2026-12-08", "9", "10", "11", "8", "17"]
    item = {"qt": {"sh600519": ["1", "贵州茅台", "600519", "11", "10"]}, "day": [raw]}
    calls = []

    def download(url, _headers):
        calls.append(url)
        payload = {**item, "qfqday": [adjusted]} if url.endswith(",qfq") else item
        return json.dumps({"code": 0, "data": {"sh600519": payload}})

    monkeypatch.setattr(market_quotes, "download", download)
    monkeypatch.setattr(market_quotes, "_cache", market_quotes.OrderedDict())
    assert market_quotes.get_market_quote("600519", "day")["points"][0]["close"] == 11
    quote = market_quotes.get_market_quote("600519", "day", adjust="qfq")
    assert quote["adjust"] == "qfq" and quote["points"][0]["close"] == 10
    assert market_quotes.get_market_quote("600519", "day", adjust="qfq")["status"] == "cached"
    assert len(calls) == 2 and calls[-1].endswith(",qfq")
    monkeypatch.setattr(market_quotes, "download", lambda *_: json.dumps({"code": 0, "data": {"sh600519": item}}))
    monkeypatch.setattr(market_quotes, "_cache", market_quotes.OrderedDict())
    with pytest.raises(market_quotes.QuoteUnavailable, match="前复权"):
        market_quotes.get_market_quote("600519", "day", adjust="qfq")


def test_long_periods_roll_up_monthly_prices_and_volume(monkeypatch):
    months = [
        ["2025-12-31", "11", "12", "13", "10", "20"],
        ["2026-01-30", "12", "14", "15", "11", "30"],
        ["2026-03-31", "13", "11", "14", "10", "40"],
        ["2026-04-30", "11", "12", "16", "9", "50"],
    ]

    def download(url, _headers):
        assert ",month," in url
        return json.dumps({"code": 0, "data": {"sh600519": {
            "month": months, "qt": {"sh600519": ["1", "贵州茅台", "600519", "12", "11"]},
        }}})

    monkeypatch.setattr(market_quotes, "download", download)
    monkeypatch.setattr(market_quotes, "_cache", market_quotes.OrderedDict())
    quarter = market_quotes.get_market_quote("600519", "quarter")["points"]
    assert [(bar["time"], bar["open"], bar["close"], bar["high"], bar["low"], bar["volume"]) for bar in quarter] == [
        ("2025-12-31", 11, 12, 13, 10, 20), ("2026-03-31", 12, 11, 15, 10, 70), ("2026-04-30", 11, 12, 16, 9, 50),
    ]
    year = market_quotes.get_market_quote("600519", "year")["points"]
    assert len(year) == 2 and year[-1]["open"] == 12 and year[-1]["volume"] == 120


def test_intraday_periods_parse_native_candles_and_reset_daily_totals(monkeypatch):
    quote = ["1", "贵州茅台", "600519", "12", "11"] + [""] * 25 + ["20261208161300"]
    item = {"qt": {"sh600519": quote}, "m5": [["202612081405", "10", "11", "12", "9", "7"]], "data": [
        {"date": "20261208", "data": ["0930 11 2 2200", "0931 12 5 5800"]},
        {"date": "20261207", "data": ["1500 11 10 11000"]},
    ]}

    def download(url, _headers):
        assert "/day/query" in url or ("/kline/mkline" in url and ",m5," in url)
        return json.dumps({"code": 0, "data": {"sh600519": item}})

    monkeypatch.setattr(market_quotes, "download", download)
    monkeypatch.setattr(market_quotes, "_cache", market_quotes.OrderedDict())
    five_day = market_quotes.get_market_quote("600519", "5day")
    assert [bar["volume"] for bar in five_day["points"]] == [10, 2, 3]
    assert [bar["reference"] for bar in five_day["points"]] == [None, 11, 11]
    candle = market_quotes.get_market_quote("600519", "m5")
    assert candle["points"][0]["time"] == "2026-12-08 14:05"
    assert candle["points"][0]["high"] == 12 and candle["points"][0]["low"] == 9
    assert candle["latest"] == {"price": 12, "reference": 11, "as_of": "2026-12-08 16:13:00"}
