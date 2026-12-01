#!/usr/bin/env python3
"""StockLens single-port deployment server (Python standard library only)."""

from __future__ import annotations

import json
import mimetypes
import os
import re
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse


ROOT = Path(__file__).resolve().parent
SITE = ROOT / "site"
PORT = int(os.getenv("PORT", "21797"))
STOCKS = {
    stock["code"]: stock
    for stock in json.loads((ROOT / "stocks.json").read_text(encoding="utf-8"))["stocks"]
}
PERIODS = {"5d", "day", "week", "month"}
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

    def ok(self, data) -> None:
        self.send_json(200, {"success": True, "source": "mock", "data": data})

    def fail(self, status: int, code: str, message: str) -> None:
        self.send_json(status, {"success": False, "error": {"code": code, "message": message}})

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self.handle_api(parsed.path, parse_qs(parsed.query))
            return
        self.serve_site(parsed.path)

    def handle_api(self, path: str, query: dict[str, list[str]]) -> None:
        if path == "/api/health":
            self.ok({"status": "ok"})
            return
        if path == "/api/stocks/search":
            needle = query.get("q", [""])[0].strip().lower()
            matches = [stock for stock in STOCKS.values() if needle and (needle in stock["code"] or needle in stock["name"].lower())]
            self.ok([summary(stock) for stock in matches[:8]])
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
        if stock is None:
            self.fail(404, "STOCK_NOT_FOUND", "未找到该股票")
            return

        if endpoint == "quote":
            self.ok(quote(stock))
        elif endpoint == "profile":
            self.ok({key: stock.get(key) for key in ("code", "name", "industry", "description", "founded_at", "headquarters")})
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
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"StockLens listening on http://0.0.0.0:{PORT}", flush=True)
    server.serve_forever()
