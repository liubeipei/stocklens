"""Read a deployment-approved set of JuFlow subscription sources."""

from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import os
from urllib.parse import urlencode, urlsplit, urlunsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID


MAX_SOURCES = 8


class JuFlowNotConfigured(Exception):
    pass


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def config():
    base = os.getenv("JUFLOW_BASE_URL", "").strip().rstrip("/")
    key = os.getenv("JUFLOW_API_KEY", "").strip()
    ids = os.getenv("JUFLOW_SOURCE_IDS", "")
    missing = "请在 StockLens 服务端配置 JuFlow 实例地址、API Key 和允许展示的订阅源 ID。"
    if not all((base, key, ids)):
        raise JuFlowNotConfigured(missing)
    try:
        allowed = tuple(dict.fromkeys(str(UUID(value.strip())) for value in ids.split(",") if value.strip()))
        parts = urlsplit(base)
        secure = parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in {"localhost", "127.0.0.1", "::1"})
        if not secure or not parts.hostname or parts.username or parts.password or parts.query or parts.fragment or not 1 <= len(allowed) <= MAX_SOURCES:
            raise ValueError
    except ValueError:
        raise JuFlowNotConfigured("JuFlow 地址需使用 HTTPS 或本机 HTTP，并配置 1–8 个有效订阅源 UUID。") from None
    return base, key, allowed


def _read(url, key):
    request = Request(url, headers={"X-API-Key": key, "Accept": "application/json"})
    with build_opener(_NoRedirect).open(request, timeout=5) as response:
        raw = response.read(3_000_001)
    if len(raw) > 3_000_000:
        raise ValueError("JuFlow response exceeds size limit")
    return json.loads(raw)


def fetch_articles(settings, source_ids=None):
    """Read JuFlow articles. source_ids limits the call to those UUIDs; the hot-feed allowlist is unchanged."""
    base, key, allowed = settings
    selected = allowed if source_ids is None else tuple(dict.fromkeys(str(UUID(value)) for value in source_ids))
    records = []
    for source_id in selected:
        query = urlencode({"source_id": source_id, "limit": 20})
        rows = _read(f"{base}/api/v1/articles/?{query}", key)["articles"]
        if not isinstance(rows, list):
            raise ValueError("Invalid JuFlow article list")
        for item in rows:
            source = item.get("source") or {}
            if source.get("id") != source_id:
                continue
            raw_url = item.get("url") or ""
            synthetic = not raw_url
            if not raw_url and source.get("home_url"):
                # Some wire feeds (e.g. Jin10) publish no per-item link; anchor on the feed home page.
                digest = sha256(f"{item.get('title')}|{item.get('published_at')}".encode()).hexdigest()[:12]
                raw_url = f"{source['home_url'].rstrip('/')}/#{digest}"
            url = urlsplit(raw_url)
            if url.scheme not in {"https", "http"} or not url.hostname or url.username or url.password:
                continue
            try:
                published = datetime.fromisoformat((item.get("published_at") or "").replace("Z", "+00:00"))  # py3.9 cannot parse a trailing Z
                date = published.astimezone(timezone(timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S") if published.tzinfo else None
            except ValueError:
                date = None
            body = item.get("content")
            coverage = "body" if body and source.get("platform") != "eastmoney_stock_news" else "excerpt"
            cover = item.get("cover_image")
            records.append((item.get("title") or "", body or item.get("summary") or "",
                            source.get("display_name") or "JuFlow 订阅源", date,
                            urlunsplit(url if synthetic else url._replace(fragment="")), coverage,
                            {"images": [cover]} if isinstance(cover, str) and cover else {}))
    return records
