"""Daily benchmark series and provider-reported order-size money-flow data."""

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date
import json
from math import isfinite
import os
from pathlib import Path
import sqlite3
from threading import Lock
from time import monotonic
from urllib.parse import urlencode

from .market_quotes import HISTORY, MARKETS, QuoteNotFound, QuoteUnavailable, _kline_bars, _market, get_market_quote
from .offsite import download
from .stock_directory import _akshare, catalog

BENCHMARKS = {
    "sh000300": "沪深300",
    "sz399976": "中证新能源汽车",
    "sz399986": "中证银行",
    "sz399997": "中证白酒",
    "sz399989": "中证医疗",
    "sh000993": "全指信息",
}
DEFAULT_SECTOR = {"300750": "sz399976", "002594": "sz399976", "600519": "sz399997", "000001": "sz399986"}
FLOW_FIELDS = {
    "main": "主力净流入-净额", "main_percent": "主力净流入-净占比",
    "extra_large": "超大单净流入-净额", "large": "大单净流入-净额",
    "medium": "中单净流入-净额", "small": "小单净流入-净额",
}
FLOW_DAILY = "https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get"
_cache = OrderedDict()
_cache_lock = Lock()
_locks = tuple(Lock() for _ in range(19))
_pool = ThreadPoolExecutor(max_workers=8)


def _sector(code):
    industry = (catalog().get(code, {}).get("industry") or "")
    for words, symbol in (
        (("银行",), "sz399986"), (("白酒",), "sz399997"),
        (("医疗",), "sz399989"), (("电子", "计算机", "半导体"), "sh000993"),
        (("动力电池", "新能源汽车"), "sz399976"),
    ):
        if any(word in industry for word in words):
            return symbol
    return DEFAULT_SECTOR.get(code)


def _benchmark(symbol):
    query = urlencode({"param": f"{symbol},day,,,300,"}, safe=",")
    payload = json.loads(download(f"{HISTORY}/fqkline/get?{query}", {
        "User-Agent": "Mozilla/5.0", "Referer": "https://gu.qq.com/",
    }))
    bars = _kline_bars(payload["data"][symbol].get("day") or [])
    return {"symbol": symbol, "name": BENCHMARKS[symbol], "source": "腾讯行情",
            "points": [{"date": bar["time"], "close": bar["close"]} for bar in bars]}


def _numeric(value):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if isfinite(value) else None


def _money_flow(code):
    from requests.exceptions import Timeout

    source = "东方财富 · AKShare"
    try:
        table = _akshare().stock_fund_flow_individual_hist_em(symbol=code, market=_market(code))
        rows = table.to_dict("records")
    except Timeout:
        # Use the existing HTTP adapter when the SDK hits a connection timeout.
        # Provider rate-limit errors propagate to the cached-data path.
        params = {"lmt": "0", "klt": "101", "secid": f"{1 if _market(code) == 'sh' else 0}.{code}",
                  "fields1": "f1,f2,f3,f7", "fields2": ",".join(f"f{i}" for i in range(51, 66)),
                  "ut": "b2884a393a59ad64002292a3e90d46a5"}
        payload = json.loads(download(f"{FLOW_DAILY}?{urlencode(params)}", {"User-Agent": "Mozilla/5.0"}))
        columns = ("日期", FLOW_FIELDS["main"], FLOW_FIELDS["small"], FLOW_FIELDS["medium"],
                   FLOW_FIELDS["large"], FLOW_FIELDS["extra_large"], FLOW_FIELDS["main_percent"])
        rows = [dict(zip(columns, row.split(","))) for row in payload["data"]["klines"] if isinstance(row, str)]
        source = "东方财富"
    points = {}
    for row in rows:
        try:
            stamp = date.fromisoformat(str(row["日期"])[:10]).isoformat()
        except (KeyError, ValueError):
            continue
        fields = {key: _numeric(row.get(name)) for key, name in FLOW_FIELDS.items()}
        if fields["main"] is not None:
            points[stamp] = {"date": stamp, **fields}
    return {"source": source, "points": [points[stamp] for stamp in sorted(points)[-120:]]}


def _flow_cache(code, result=None):
    root = Path(__file__).resolve().parents[2]
    default = (root.parent if root.name == "backend" else root) / "data" / "market_research.sqlite3"
    path = Path(os.getenv("STOCKLENS_RESEARCH_DB", str(default)))
    try:
        if result is None and not path.is_file():
            return None
        path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(path, timeout=3)) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS money_flow (code TEXT PRIMARY KEY, payload TEXT NOT NULL)")
            if result is not None:
                db.execute("INSERT OR REPLACE INTO money_flow VALUES (?, ?)", (code, json.dumps(result, ensure_ascii=False)))
                return None
            row = db.execute("SELECT payload FROM money_flow WHERE code = ?", (code,)).fetchone()
            return json.loads(row[0]) if row else None
    except (OSError, sqlite3.Error, ValueError):
        return None


def _stock_series(code):
    try:
        quote = get_market_quote(code, "day", adjust="qfq")
    except (QuoteNotFound, QuoteUnavailable):
        quote = get_market_quote(code, "day")
    return {"name": quote["name"], "source": quote["source"], "adjust": quote["adjust"],
            "status": "stale" if quote["status"] == "stale" else "live",
            "points": [{"date": bar["time"], "close": bar["close"]} for bar in quote["points"]]}


def _cached(key, fetch, lifetime):
    with _locks[hash(key) % len(_locks)]:
        with _cache_lock:
            previous = _cache.get(key)
            if previous:
                _cache.move_to_end(key)
        now = monotonic()
        if previous and now < previous[0]:
            return previous[1]
        try:
            result = fetch(key[1])
            if not result["points"]:
                raise ValueError("来源未提供有效记录")
            result = {"status": "live", **result}
            if key[0] == "flow":
                _flow_cache(key[1], result)
            retry_at = now + lifetime
        except Exception:
            data = previous[1] if previous else None
            if key[0] == "flow" and not (data and data["points"]):
                data = _flow_cache(key[1])
            result = {**data, "status": "stale"} if data and data["points"] else {"status": "unavailable", "points": []}
            retry_at = now + 300
        with _cache_lock:
            _cache[key] = (retry_at, result)
            if len(_cache) > 128:
                _cache.popitem(last=False)
        return result


def get_market_research(code, sector="auto"):
    if not MARKETS.fullmatch(code):
        raise ValueError("请输入沪深京 A 股六位代码")
    if sector not in {"auto", "none", *(symbol for symbol in BENCHMARKS if symbol != "sh000300")}:
        raise ValueError("不支持该板块指数")
    symbol = _sector(code) if sector == "auto" else sector if sector != "none" else None
    baseline = _pool.submit(_cached, ("index", "sh000300"), _benchmark, 90)
    stock = _pool.submit(_cached, ("stock", code), _stock_series, 90)
    flow = _pool.submit(_cached, ("flow", code), _money_flow, 150)
    selected = _pool.submit(_cached, ("index", symbol), _benchmark, 90) if symbol else None
    return {
        "market": {"name": BENCHMARKS["sh000300"], **baseline.result()},
        "stock": stock.result(),
        "sector": {"name": BENCHMARKS[symbol], **selected.result()} if selected else None,
        "selected_sector": symbol,
        "sectors": [{"symbol": key, "name": name} for key, name in BENCHMARKS.items() if key != "sh000300"],
        "flow": flow.result(),
    }
