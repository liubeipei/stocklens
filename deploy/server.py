#!/usr/bin/env python3
"""StockLens single-port deployment server."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse


ROOT = Path(__file__).resolve().parent
# In the repository the shared service lives in backend/. The tarball ships
# that same app package beside this entry point.
sys.path.insert(0, str(ROOT.parent / "backend" if (ROOT.parent / "backend" / "app").is_dir() else ROOT))
from app.services.announcements import AnnouncementUnavailable, get_announcement_detail, get_announcements
from app.services.envfile import load_env_file
from app.services.bloggers import get_blogger, list_bloggers
from app.services.hotfeed import get_hot, refresh_market
from app.services.market_quotes import QuoteNotFound, QuoteUnavailable, get_market_quote
from app.services.market_research import get_market_research
from app.services.stock_directory import catalog, company_profile, search_stocks, stock_name
from app.services import series
from app.services.offsite import OffsiteUnavailable, get_item, get_offsite, start_auto_refresh
from app.services.juflow import JuFlowNotConfigured

load_env_file(ROOT / "stocklens.env")
SITE = ROOT / "site"
PORT = int(os.getenv("PORT", "21797"))
STOCKS = {
    stock["code"]: stock
    for stock in json.loads((ROOT / "stocks.json").read_text(encoding="utf-8"))["stocks"]
}
PERIODS = {"5d", "day", "week", "month", *series.PERIODS}
NEWS_TYPES = {"all", "news", "announcement", "discussion", "report"}


def summary(stock: dict) -> dict:
    change = round(stock["price"] - stock["previous_close"], 2)
    return {
        "code": stock["code"],
        "name": stock["name"],
        "exchange": stock["exchange"],
        "price": stock["price"],
        "change_percent": round(change / stock["previous_close"] * 100, 2),
    }


def quote(stock: dict) -> dict:
    keys = (
        "code", "name", "exchange", "currency", "as_of", "price",
        "previous_close", "open", "high", "low", "volume", "turnover_amount",
    )
    result = {key: stock.get(key) for key in keys}
    change = round(stock["price"] - stock["previous_close"], 2)
    result.update(
        change=change,
        change_percent=round(change / stock["previous_close"] * 100, 2),
        market_cap=None,
        turnover_rate=None,
        pe_ttm=None,
        **series.extras(stock),
    )
    return result


def aggregate(rows: list[list], size: int) -> list[list]:
    output = []
    for start in range(0, len(rows), size):
        group = rows[start:start + size]
        output.append([
            group[-1][0], group[0][1], max(row[2] for row in group),
            min(row[3] for row in group), group[-1][4], sum(row[5] for row in group),
        ])
    return output


class Handler(SimpleHTTPRequestHandler):
    server_version = "StockLens/1.0"

    def log_message(self, format: str, *args) -> None:
        print(f"[{self.log_date_time_string()}] {format % args}", flush=True)

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def ok(self, data, source="mock") -> None:
        self.send_json(200, {"success": True, "source": source, "data": data})

    def fail(self, status: int, code: str, message: str) -> None:
        self.send_json(status, {"success": False, "error": {"code": code, "message": message}})

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self.handle_api(parsed.path, parse_qs(parsed.query))
            return
        self.serve_site(parsed.path)

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path not in {"/api/offsite", "/api/hot"} and not parsed.path.startswith("/api/bloggers/"):
            self.fail(404, "NOT_FOUND", "接口不存在")
            return
        self.handle_api(parsed.path, parse_qs(parsed.query))

    def handle_api(self, path: str, query: dict[str, list[str]]) -> None:
        if path == "/api/bloggers":
            try:
                self.ok(list_bloggers(), source="juflow")
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            return
        blogger = re.fullmatch(r"/api/bloggers/([^/]+)/?", path)
        if blogger:
            try:
                self.ok(get_blogger(blogger[1], refresh=self.command == "POST"), source="juflow")
            except KeyError:
                self.fail(404, "BLOGGER_NOT_FOUND", "未找到这位博主")
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            except (OffsiteUnavailable, JuFlowNotConfigured) as exc:
                self.fail(503, "SOURCE_UNAVAILABLE", str(exc))
            return
        if path == "/api/hot":
            try:
                data = get_hot(query.get("q", [""])[0], query.get("sort", ["time"])[0], refresh=self.command == "POST",
                               names={code: stock["name"] for code, stock in STOCKS.items()})
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            except OffsiteUnavailable as exc:
                self.fail(503, "SOURCE_UNAVAILABLE", str(exc))
            else:
                self.ok(data, source="public")
            return
        news = re.fullmatch(r"/api/news/([^/]+)/?", path)
        if news:
            try:
                item = get_item(news[1])
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            else:
                if item is None:
                    self.fail(404, "NEWS_NOT_FOUND", "未找到这条资讯，可能尚未抓取或已过期")
                else:
                    self.ok(item, source="public")
            return
        if path == "/api/offsite":
            code = query.get("code", [""])[0]
            try:
                data = get_offsite(query.get("kind", [""])[0], code, query.get("q", [""])[0],
                                   stock_name(code, STOCKS.get(code, {}).get("name", "")), refresh=self.command == "POST",
                                   sort=query.get("sort", ["time"])[0])
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            except (OffsiteUnavailable, JuFlowNotConfigured) as exc:
                self.fail(503, "SOURCE_UNAVAILABLE", str(exc))
            else:
                self.ok(data, source="public")
            return
        detail = re.fullmatch(r"/api/announcements/([^/]+)/([^/]+)/?", path)
        if detail:
            try:
                record = get_announcement_detail(*detail.groups())
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            except AnnouncementUnavailable as exc:
                self.fail(503, "SOURCE_UNAVAILABLE", str(exc))
            else:
                if record is None:
                    self.fail(404, "ANNOUNCEMENT_NOT_FOUND", "未找到这条公告")
                else:
                    self.ok(record, source="eastmoney")
            return
        if path == "/api/announcements":
            try:
                data = get_announcements(query.get("code", [""])[0], query.get("q", [""])[0])
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            except AnnouncementUnavailable as exc:
                self.fail(503, "SOURCE_UNAVAILABLE", str(exc))
            else:
                self.ok(data, source="eastmoney")
            return
        if path == "/api/health":
            self.ok({"status": "ok"})
            return
        if path == "/api/stocks/sparklines":
            codes = [code for code in query.get("codes", [""])[0].split(",") if code][:12]
            if not codes or any(code not in STOCKS for code in codes):
                self.fail(404, "STOCK_NOT_FOUND", "未找到该股票")
            else:
                self.ok([series.sparkline(STOCKS[code]) for code in codes])
            return
        if path == "/api/stocks/search":
            needle = query.get("q", [""])[0][:30]
            self.ok(search_stocks(needle, STOCKS.values()), source="directory")
            return

        research = re.fullmatch(r"/api/stocks/([^/]+)/market-research", path)
        if research:
            try:
                self.ok(get_market_research(research[1], query.get("sector", ["auto"])[0]), source="market")
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            return

        market = re.fullmatch(r"/api/stocks/([^/]+)/market", path)
        if market:
            try:
                refresh = query.get("refresh", [""])[0] in {"1", "true"}
                data = get_market_quote(market[1], query.get("period", ["day"])[0], refresh=refresh,
                                        adjust=query.get("adjust", ["raw"])[0])
                self.ok(data, source="tencent")
            except ValueError as exc:
                self.fail(400, "INVALID_REQUEST", str(exc))
            except QuoteNotFound as exc:
                self.fail(404, "STOCK_NOT_FOUND", str(exc))
            except QuoteUnavailable as exc:
                self.fail(503, "QUOTE_UNAVAILABLE", str(exc))
            return

        match = re.fullmatch(r"/api/stocks/([^/]+)/(quote|history|profile|news|events|related)", path)
        if not match:
            self.fail(404, "NOT_FOUND", "接口不存在")
            return
        code, endpoint = match.groups()
        if not re.fullmatch(r"[0-9]{6}", code):
            self.fail(400, "INVALID_CODE", "请输入六位股票代码")
            return
        stock = STOCKS.get(code)
        if endpoint == "profile":
            data = company_profile(code, stock)
            if data is None:
                self.fail(404, "STOCK_NOT_FOUND", "暂无该股票资料")
            else:
                self.ok(data, source=data["source"])
            return
        if stock is None:
            self.fail(404, "STOCK_NOT_FOUND", "未找到该股票")
            return

        if endpoint == "quote":
            self.ok(quote(stock))
        elif endpoint == "events":
            self.ok(stock["events"])
        elif endpoint == "related":
            self.ok([summary(STOCKS[item]) for item in stock["related"] if item in STOCKS])
        elif endpoint == "news":
            news_type = query.get("type", ["all"])[0]
            if news_type not in NEWS_TYPES:
                self.fail(400, "INVALID_NEWS_TYPE", "无效的资讯分类")
                return
            self.ok(stock["news"] if news_type == "all" else [item for item in stock["news"] if item["content_type"] == news_type])
        else:
            period = query.get("period", ["5d"])[0]
            if period not in PERIODS:
                self.fail(400, "INVALID_PERIOD", "无效的行情周期")
                return
            if period in series.PERIODS:
                self.ok({"code": code, "period": period, "timezone": "Asia/Shanghai", "currency": stock["currency"],
                         "adjustment": "none", **series.history(stock, period)})
                return
            rows = stock["history"][-5:] if period == "5d" else stock["history"]
            if period in {"week", "month"}:
                rows = aggregate(rows, 5 if period == "week" else 20)
            keys = ("date", "open", "high", "low", "close", "volume")
            self.ok({
                "code": code, "period": period, "timezone": "Asia/Shanghai",
                "currency": stock["currency"], "adjustment": "none",
                "points": [dict(zip(keys, row)) for row in rows],
            })

    def serve_site(self, request_path: str) -> None:
        relative = unquote(request_path).lstrip("/") or "index.html"
        candidate = (SITE / relative).resolve()
        try:
            candidate.relative_to(SITE.resolve())
        except ValueError:
            self.fail(403, "FORBIDDEN", "禁止访问")
            return
        if not candidate.is_file():
            candidate = SITE / "index.html"
        body = candidate.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", f"{mimetypes.guess_type(candidate.name)[0] or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if "/assets/" in str(candidate) else "no-cache")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    if not (SITE / "index.html").is_file():
        raise SystemExit("Missing deploy/site/index.html")
    os.environ.setdefault("STOCKLENS_ANNOUNCEMENTS_DB", str(ROOT / "data" / "announcements.sqlite3"))
    os.environ.setdefault("STOCKLENS_OFFSITE_DB", str(ROOT / "data" / "offsite.sqlite3"))
    catalog()
    watchlist = {code: stock["name"] for code, stock in STOCKS.items()}
    start_auto_refresh(watchlist, int(os.getenv("STOCKLENS_AUTO_REFRESH_MINUTES", "5")),
                       log=lambda message: print(message, flush=True),
                       extra_jobs=(lambda log: refresh_market(watchlist, log),))
    host = os.getenv("STOCKLENS_HOST", "0.0.0.0")
    server = ThreadingHTTPServer((host, PORT), Handler)
    print(f"StockLens listening on http://{host}:{PORT}", flush=True)
    server.serve_forever()
