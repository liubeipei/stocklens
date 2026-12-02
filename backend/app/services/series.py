"""Deterministic DEMO price series for the chart periods (1天 ... 全部).

The mock data set only stores ~10 trading days per stock. To draw Apple-Stocks-style charts for
longer ranges and for intraday, we extend it with a seeded random walk: the same stock always
yields the same curve, the stored days are never altered, and every figure stays demo data.
"""

from datetime import date, datetime, timedelta
import math
import random

PERIODS = ("1d", "1w", "1m", "3m", "6m", "ytd", "1y", "2y", "5y", "10y", "all")
_DAYS = {"1w": 5, "1m": 21, "3m": 63, "6m": 126, "1y": 252, "2y": 504, "5y": 1260, "10y": 2520}
_HISTORY_DAYS = 2520
_cache = {}


def _business_days_back(start, count):
    day, out = start, []
    while len(out) < count:
        day -= timedelta(days=1)
        if day.weekday() < 5:
            out.append(day)
    return out  # newest first


def daily_rows(stock):
    """Known rows + generated earlier rows, oldest first: [date, open, high, low, close, volume]."""
    known = stock["history"]
    key = (stock["code"], len(known), known[-1][4])
    if key in _cache:
        return _cache[key]
    rng = random.Random(f"{stock['code']}:daily")
    first = known[0]
    anchor = math.log(first[1])
    phase = rng.uniform(0, 6.28)
    vol = 0.016
    avg_volume = sum(row[5] for row in known) / len(known)
    dates = _business_days_back(datetime.strptime(first[0], "%Y-%m-%d").date(), _HISTORY_DAYS)
    x, closes = anchor, []
    for step, _ in enumerate(dates, 1):
        vol = min(0.03, max(0.009, vol + rng.gauss(0, 0.0007)))
        target = anchor + 0.32 * (math.sin(step / 260 + phase) - math.sin(phase))
        x += 0.01 * (target - x) + rng.gauss(0, vol)
        closes.append(round(math.exp(x), 2))  # closes[0] is the day before `first`
    rows = []
    for index in range(len(dates) - 1, -1, -1):  # oldest first
        close = closes[index]
        previous = closes[index + 1] if index + 1 < len(closes) else close
        open_ = round(previous * (1 + rng.gauss(0, 0.004)), 2)
        high = round(max(open_, close) * (1 + abs(rng.gauss(0, 0.007))), 2)
        low = round(min(open_, close) * (1 - abs(rng.gauss(0, 0.007))), 2)
        rows.append([dates[index].isoformat(), open_, high, max(low, 0.01), close,
                     int(avg_volume * rng.uniform(0.55, 1.5))])
    rows.extend([list(row) for row in known])
    _cache[key] = rows
    return rows


def _weekly(rows, size=5):
    out = []
    for start in range(0, len(rows), size):
        group = rows[start:start + size]
        out.append([group[-1][0], group[0][1], max(r[2] for r in group), min(r[3] for r in group),
                    group[-1][4], sum(r[5] for r in group)])
    return out


def _session_stamps():
    stamps = []
    for start, count in ((datetime(2000, 1, 1, 9, 30), 121), (datetime(2000, 1, 1, 13, 1), 120)):
        stamps += [(start + timedelta(minutes=i)).strftime("%H:%M") for i in range(count)]
    return stamps


def intraday(stock):
    """241 one-minute points of the last session, bridging open -> close inside [low, high]."""
    rng = random.Random(f"{stock['code']}:intraday")
    day = stock["as_of"][:10]
    stamps = _session_stamps()
    n = len(stamps)
    open_, close, high, low = stock["open"], stock["price"], stock["high"], stock["low"]
    spread = max(high - low, open_ * 0.002)
    walk, level = [], 0.0
    for _ in range(n):
        level += rng.gauss(0, 1)
        walk.append(level)
    phase = rng.uniform(0, 6.28)
    prices = []
    for i in range(n):
        t = i / (n - 1)
        bridge = (walk[i] - t * walk[-1]) / math.sqrt(n)
        wave = math.sin(2 * math.pi * (t * 1.6) + phase) * math.sin(math.pi * t)
        prices.append(open_ + (close - open_) * t + spread * (0.55 * bridge + 0.16 * wave))
    prices = [min(high, max(low, p)) for p in prices]
    prices[0], prices[-1] = open_, close
    inner = range(1, n - 1)
    prices[max(inner, key=prices.__getitem__)] = high
    prices[min(inner, key=prices.__getitem__)] = low
    weights = [(1 + 2.2 * math.exp(-i / 15) + 1.6 * math.exp(-(n - 1 - i) / 15)) * rng.uniform(0.6, 1.4) for i in range(n)]
    scale = stock["volume"] / sum(weights)
    points, previous = [], open_
    for i in range(n):
        price = round(prices[i], 2)
        points.append({"date": f"{day} {stamps[i]}", "open": round(previous, 2), "high": round(max(previous, price), 2),
                       "low": round(min(previous, price), 2), "close": price, "volume": int(weights[i] * scale)})
        previous = price
    return points


def history(stock, period):
    """Points for one of PERIODS plus the dashed reference level."""
    if period == "1d":
        points = intraday(stock)
        return {"granularity": "minute", "reference": stock["previous_close"], "points": points}
    rows = daily_rows(stock)
    if period == "ytd":
        year = rows[-1][0][:4]
        rows = [r for r in rows if r[0] >= f"{year}-01-01"]
    elif period != "all":
        rows = rows[-_DAYS[period]:]
    granularity = "day"
    if period in {"5y", "10y", "all"}:
        rows, granularity = _weekly(rows), "week"
    points = [dict(zip(("date", "open", "high", "low", "close", "volume"), r)) for r in rows]
    return {"granularity": granularity, "reference": points[0]["open"] if len(points) > 1 else points[0]["close"], "points": points}


def extras(stock):
    """52-week range and average volume for the stats grid."""
    rows = daily_rows(stock)[-252:]
    return {"week52_high": max(r[2] for r in rows), "week52_low": min(r[3] for r in rows),
            "avg_volume": int(sum(r[5] for r in rows[-30:]) / len(rows[-30:]))}


def sparkline(stock, points=48):
    """Small intraday close series for the watchlist rows."""
    closes = [p["close"] for p in intraday(stock)]
    step = max(1, len(closes) // points)
    sampled = closes[::step]
    if sampled[-1] != closes[-1]:
        sampled.append(closes[-1])
    return {"code": stock["code"], "previous_close": stock["previous_close"], "closes": sampled}
