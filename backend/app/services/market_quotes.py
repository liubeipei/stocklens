"""Public A-share bars and server-side technical indicators."""

from collections import OrderedDict
from datetime import datetime, time as clock_time, timedelta, timezone
from itertools import groupby
import json
from math import isfinite
import re
from threading import Lock
from time import monotonic
from urllib.parse import urlencode

from .offsite import download


SOURCE = "腾讯行情"
HISTORY = "https://web.ifzq.gtimg.cn/appstock/app"
MINUTE_KLINE = "https://ifzq.gtimg.cn/appstock/app/kline/mkline"
MARKETS = re.compile(r"(?:00|30|60|68|43|83|87|88|92)\d{4}")
TZ = timezone(timedelta(hours=8))
BAR_LIMIT = 300
LINE_PERIODS = {"minute", "5day"}
CALENDAR_PERIODS = {"day", "week", "month", "quarter", "year"}
MINUTE_PERIODS = {"m1", "m5", "m15", "m30", "m60", "m120"}
PERIODS = LINE_PERIODS | CALENDAR_PERIODS | MINUTE_PERIODS
TTL = 20
MAX_STALE = 86400
_CACHE_LIMIT = 96
_cache = OrderedDict()
_cache_lock = Lock()
_request_locks = tuple(Lock() for _ in range(16))


class QuoteUnavailable(Exception):
    pass


class QuoteNotFound(Exception):
    pass


def _market(code):
    return "sh" if code.startswith(("60", "68")) else "sz" if code.startswith(("00", "30")) else "bj"


def _kline_bars(lines, *, intraday=False):
    bars = {}
    for row in lines:
        if not isinstance(row, list):
            continue
        try:
            stamp = datetime.strptime(row[0], "%Y%m%d%H%M" if intraday else "%Y-%m-%d")
            opening, closing, high, low, volume = map(float, row[1:6])
        except (ValueError, TypeError, IndexError):
            continue
        if not all(map(isfinite, (opening, closing, high, low, volume))):
            continue
        if not 0 < low <= min(opening, closing) <= max(opening, closing) <= high or volume < 0:
            continue
        time = stamp.strftime("%Y-%m-%d %H:%M" if intraday else "%Y-%m-%d")
        bars[stamp] = {"time": time, "open": opening, "high": high, "low": low, "close": closing, "volume": volume}
    return [bars[stamp] for stamp in sorted(bars)[-BAR_LIMIT:]]


def _calendar_bars(months, period):
    def window(bar):
        year, month, _ = bar["time"].split("-")
        return (year, (int(month) - 1) // 3) if period == "quarter" else year

    for _, group in groupby(months, key=window):
        bars = list(group)
        yield {"time": bars[-1]["time"], "open": bars[0]["open"], "close": bars[-1]["close"],
               "high": max(bar["high"] for bar in bars), "low": min(bar["low"] for bar in bars),
               "volume": sum(bar["volume"] for bar in bars)}


def _minute_bars(data):
    if not isinstance(data, dict) or not isinstance(data.get("data"), list):
        return []
    try:
        session = datetime.strptime(data["date"], "%Y%m%d").date().isoformat()
    except (KeyError, TypeError, ValueError):
        return []
    rows = {}
    for line in data["data"]:
        if not isinstance(line, str):
            continue
        fields = line.split()
        try:
            stamp = datetime.strptime(fields[0], "%H%M").time()
            close, cumulative = map(float, fields[1:3])
        except (ValueError, IndexError):
            continue
        if not (clock_time(9, 30) <= stamp <= clock_time(11, 30) or clock_time(13) <= stamp <= clock_time(15)):
            continue
        if isfinite(close) and isfinite(cumulative) and close > 0 and cumulative >= 0:
            rows[stamp] = close, cumulative, _positive_number(fields[3] if len(fields) > 3 else None)
    bars, previous, previous_amount = [], 0.0, 0.0
    for stamp, (close, cumulative, amount) in sorted(rows.items()):
        if cumulative < previous:  # An inconsistent cumulative update is skipped.
            continue
        turnover = amount - previous_amount if amount is not None and previous_amount is not None and amount >= previous_amount else None
        bars.append({"time": f"{session} {stamp:%H:%M}", "open": None, "high": None, "low": None,
                     "close": close, "volume": cumulative - previous,
                     "amount": turnover,
                     "average": round(amount / (cumulative * 100), 4) if amount and cumulative else None})
        previous, previous_amount = cumulative, amount
    return bars


def _five_day_bars(sessions, reference):
    by_date = {}
    for item in sessions if isinstance(sessions, list) else []:
        bars = _minute_bars(item)
        if bars:
            by_date[bars[0]["time"][:10]] = bars
    dates = sorted(by_date)[-5:]
    previous = None
    for date in dates:
        bars = by_date[date]
        base = reference if date == dates[-1] and reference else previous
        yield from ({**bar, "reference": base} for bar in bars)
        previous = bars[-1]["close"]


def _positive_number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if isfinite(number) and number > 0 else None


def _limit_events(quote, price, previous_close):
    if len(quote) < 49 or previous_close is None:
        return []
    events = []
    for direction, field, session_field in (("up", 47, 33), ("down", 48, 34)):
        limit = _positive_number(quote[field])
        extreme = _positive_number(quote[session_field])
        if limit is None or (limit - previous_close) * (1 if direction == "up" else -1) <= 0:
            continue
        at_limit = abs(price - limit) < .001
        if at_limit or (extreme is not None and abs(extreme - limit) < .001):
            events.append({"direction": direction, "at_limit": at_limit, "price": limit})
    return events


def add_indicators(bars, *, daily):
    closes, volumes = [], []
    fast = slow = bars[0]["close"]
    dea = 0.0
    for index, bar in enumerate(bars):
        close, volume = bar["close"], bar["volume"]
        closes.append(close)
        fast += (close - fast) * 2 / 13
        slow += (close - slow) * 2 / 27
        dif = fast - slow
        dea += (dif - dea) * 2 / 10
        indicator = {
            f"ma{window}": round(sum(closes[-window:]) / window, 4) if len(closes) >= window else None
            for window in (5, 10, 20, 30, 60)
        }
        indicator.update(dif=round(dif, 4) if index >= 25 else None,
                         dea=round(dea, 4) if index >= 33 else None,
                         macd=round(2 * (dif - dea), 4) if index >= 33 else None)
        # Compare with the 20 completed bars before this day, excluding this bar.
        average = sum(volumes[-20:]) / 20 if daily and len(volumes) >= 20 else 0.0
        ratio = volume / average if average > 0 else None
        volumes.append(volume)
        yield {**bar, **indicator, "volume_ratio": round(ratio, 2) if ratio is not None else None,
               "volume_spike": ratio is not None and ratio >= 2.0}


def _fetch(code, period, adjust):
    market = _market(code)
    symbol = market + code
    intraday_kline = period in MINUTE_PERIODS
    upstream_period = "month" if period in {"quarter", "year"} else period
    if period in LINE_PERIODS:
        endpoint = f"{HISTORY}/{'minute' if period == 'minute' else 'day'}/query"
        params = {"code": symbol}
    elif intraday_kline:
        endpoint, params = MINUTE_KLINE, {"param": f"{symbol},{period},,{BAR_LIMIT}"}
    else:
        suffix = "qfq" if adjust == "qfq" else ""
        endpoint = f"{HISTORY}/fqkline/get"
        params = {"param": f"{symbol},{upstream_period},,,{BAR_LIMIT},{suffix}"}
    try:
        payload = json.loads(download(f"{endpoint}?{urlencode(params, safe=',')}",
                                      {"User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/"}))
    except (OSError, ValueError) as exc:
        raise QuoteUnavailable("暂时无法连接行情源，请稍后刷新") from exc
    if not isinstance(payload, dict):
        raise QuoteUnavailable("行情源响应格式异常")
    data = payload.get("data")
    if payload.get("code") in {0, 1} and (data in (None, []) or isinstance(data, dict) and symbol not in data):
        raise QuoteNotFound("行情源未找到该股票的数据")
    if payload.get("code") != 0 or not isinstance(data, dict) or not isinstance(data.get(symbol), dict):
        raise QuoteUnavailable("行情源暂未返回该股票的有效响应")
    item = data[symbol]
    quote = (item.get("qt") or {}).get(symbol)
    if not isinstance(quote, list) or len(quote) < 5 or str(quote[2]) != code:
        raise QuoteNotFound("行情源未找到该股票的数据")
    reference = _positive_number(quote[4])
    if period == "minute":
        bars = _minute_bars(item.get("data"))
    elif period == "5day":
        bars = list(_five_day_bars(item.get("data"), reference))
    else:
        field = ("qfq" if adjust == "qfq" else "") + upstream_period
        bars = _kline_bars(item.get(field) or [], intraday=intraday_kline)
        if period in {"quarter", "year"}:
            bars = list(_calendar_bars(bars, period))
    if not bars:
        raise QuoteUnavailable("行情源暂未提供有效的前复权行情" if adjust == "qfq" else "行情源暂未提供有效数据")
    latest = None
    if len(quote) > 30 and (price := _positive_number(quote[3])):
        try:
            stamp = datetime.strptime(quote[30], "%Y%m%d%H%M%S")
            latest = {"price": price, "reference": reference, "as_of": stamp.isoformat(sep=" ")}
            events = _limit_events(quote, price, reference)
            if events:
                latest["limit_events"] = events
        except (TypeError, ValueError):
            pass
    return {
        "code": code, "name": quote[1] or code, "exchange": market.upper(),
        "source": SOURCE, "source_url": f"https://gu.qq.com/{symbol}",
        "period": period, "adjust": adjust, "as_of": bars[-1]["time"], "fetched_at": datetime.now(TZ).isoformat(timespec="seconds"),
        "reference": reference if period == "minute" else None,
        "latest": latest, "points": list(add_indicators(bars, daily=period == "day")),
    }


def get_market_quote(code, period, *, refresh=False, adjust="raw"):
    if not MARKETS.fullmatch(code):
        raise ValueError("请输入沪深京 A 股六位代码，例如 600519")
    if period not in PERIODS:
        raise ValueError("不支持该行情周期")
    if adjust not in {"raw", "qfq"} or (period not in CALENDAR_PERIODS and adjust != "raw"):
        raise ValueError("仅日 K 及以上周期支持前复权")
    key = (code, period, adjust)
    with _request_locks[hash(key) % len(_request_locks)]:
        with _cache_lock:
            cached = _cache.get(key)
            if cached:
                _cache.move_to_end(key)
        if cached and monotonic() - cached[0] < (5 if refresh else TTL):
            return {**cached[1], "status": "cached"}
        try:
            data = _fetch(code, period, adjust)
        except (QuoteUnavailable, QuoteNotFound):
            if cached and monotonic() - cached[0] <= MAX_STALE:
                return {**cached[1], "status": "stale"}
            raise
        with _cache_lock:
            _cache[key] = (monotonic(), data)
            _cache.move_to_end(key)
            if len(_cache) > _CACHE_LIMIT:
                _cache.popitem(last=False)
        return {**data, "status": "live"}
