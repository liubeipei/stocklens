"""Fetch and persist public A-share announcements from Eastmoney."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
from html import unescape
import json
import os
from pathlib import Path
import re
import sqlite3
from threading import Lock
from time import time
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen


LIST_URL = "https://np-anotice-stock.eastmoney.com/api/security/ann"
DETAIL_URL = "https://np-cnotice-stock.eastmoney.com/api/content/ann"
SOURCE = "东方财富 · 上市公司公告"
TTL = 900
BATCH = 5
_LOCKS = tuple(Lock() for _ in range(16))
_DETAIL_POOL = ThreadPoolExecutor(max_workers=6)


class AnnouncementUnavailable(Exception):
    pass


def clean_text(value: str) -> str:
    value = unescape(value).replace("\r\n", "\n").replace("\r", "\n")
    value = re.sub(r"<(?:script|style)\b[^>]*>.*?</(?:script|style)\s*>", "", value, flags=re.I | re.S)
    value = re.sub(r"<(?:br\s*/?|/p|/div)\s*>", "\n", value, flags=re.I)
    value = re.sub(r"</?[a-z][^<>]*>", "", value, flags=re.I)
    value = re.sub(r"[\u200b\u200c\u200d\ufeff]", "", value)
    paragraphs = []
    for paragraph in re.split(r"\n[^\S\n]*\n+", value.strip()):
        paragraph = re.sub(r"(?<=[\u3400-\u9fff])[^\S\n]*\n[^\S\n]*(?=[\u3400-\u9fff])", "", paragraph)
        paragraph = re.sub(r"\s+", " ", paragraph).strip()
        if paragraph:
            paragraphs.append(paragraph)
    return "\n\n".join(paragraphs)


def fetch_json(url, params):
    req = Request(url + "?" + urlencode(params), headers={"Accept": "application/json", "User-Agent": "StockLens/2.0"})
    with urlopen(req, timeout=4) as response:
        payload = response.read(2_000_001)
    if len(payload) > 2_000_000:
        raise ValueError("Upstream payload is too large")
    data = json.loads(payload).get("data")
    if not isinstance(data, dict):
        raise ValueError("Upstream response has no data object")
    return data


def fetch_record(item, code, fetched_at):
    article_id = item.get("art_code", "")
    if not isinstance(article_id, str) or not re.fullmatch(r"AN\d{12,24}", article_id):
        raise ValueError("Invalid announcement ID")
    codes = item.get("codes") or []
    matching = next((record for record in codes if record.get("stock_code") == code), None)
    if not matching:
        raise ValueError("Announcement does not match stock")
    detail = fetch_json(DETAIL_URL, {"art_code": article_id, "client_source": "web", "page_index": 1})
    raw = detail.get("notice_content") or ""
    title = clean_text(detail.get("notice_title") or item.get("title") or "")
    cleaned = clean_text(raw)
    published_at = (item.get("notice_date") or "")[:10]
    if not title or not cleaned or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", published_at):
        raise ValueError("Announcement has incomplete text or metadata")
    company = matching.get("short_name") or code
    prefix = company + ":"
    if title.startswith(prefix):
        title = title[len(prefix):].lstrip()
    url = f"https://data.eastmoney.com/notices/detail/{code}/{article_id}.html"
    pdf = detail.get("attach_url_web") or ""
    parsed = urlparse(pdf)
    if parsed.scheme != "https" or parsed.netloc != "pdf.dfcfw.com":
        pdf = None
    fingerprint = sha256(re.sub(r"\s+", "", cleaned).encode()).hexdigest()
    return (code, article_id, company, title, published_at, url, pdf, raw, cleaned,
            fingerprint, fetched_at, max(1, int(detail.get("page_size") or 1)))


def _connect():
    default = Path(__file__).resolve().parents[3] / "data" / "announcements.sqlite3"
    path = Path(os.environ.get("STOCKLENS_ANNOUNCEMENTS_DB", str(default)))
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=5)
    db.row_factory = sqlite3.Row
    with db:
        db.execute("""
            CREATE TABLE IF NOT EXISTS announcements (
                stock_code TEXT NOT NULL, id TEXT NOT NULL, company TEXT NOT NULL,
                title TEXT NOT NULL, published_at TEXT NOT NULL, url TEXT NOT NULL,
                pdf_url TEXT, raw_text TEXT NOT NULL, clean_text TEXT NOT NULL,
                fingerprint TEXT NOT NULL, fetched_at REAL NOT NULL, pages INTEGER NOT NULL,
                PRIMARY KEY (stock_code, id), UNIQUE (stock_code, fingerprint)
            )
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS announcement_refresh (
                stock_code TEXT PRIMARY KEY, checked_at REAL NOT NULL, partial INTEGER NOT NULL
            )
        """)
    return db


def _refresh(db, code, now):
    listing = fetch_json(LIST_URL, {
        "sr": -1, "page_size": BATCH, "page_index": 1, "ann_type": "A", "stock_list": code,
    }).get("list")
    if not isinstance(listing, list):
        raise ValueError("Upstream response has no announcement list")
    seen = set()
    jobs = []
    for item in listing[:BATCH]:
        article_id = item.get("art_code")
        if article_id in seen:
            continue
        seen.add(article_id)
        exists = db.execute("SELECT 1 FROM announcements WHERE stock_code=? AND id=?", (code, article_id)).fetchone()
        if not exists:
            jobs.append(_DETAIL_POOL.submit(fetch_record, item, code, now))
    records = []
    for job in jobs:
        try:
            records.append(job.result())
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    if jobs and len(jobs) == len(listing) and not records:
        raise ValueError("The source returned no usable announcement text")
    partial = len(jobs) != len(records)
    with db:
        db.executemany("INSERT OR IGNORE INTO announcements VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", records)
        db.execute("INSERT OR REPLACE INTO announcement_refresh VALUES (?, ?, ?)", (code, now, partial))
    return "partial" if partial else "live"


def get_announcements(code: str, keyword: str = ""):
    if not re.fullmatch(r"[0-9]{6}", code) or len(keyword) > 80:
        raise ValueError("请输入六位股票代码，关键词最多 80 字")
    with _LOCKS[int(code) % len(_LOCKS)], closing(_connect()) as db:
        now = time()
        refreshed = db.execute("SELECT * FROM announcement_refresh WHERE stock_code=?", (code,)).fetchone()
        state = "cached"
        if refreshed is None or now - refreshed["checked_at"] >= TTL:
            try:
                state = _refresh(db, code, now)
                refreshed = db.execute("SELECT * FROM announcement_refresh WHERE stock_code=?", (code,)).fetchone()
            except (OSError, ValueError, TypeError, AttributeError):
                if refreshed is None:
                    raise AnnouncementUnavailable("公告源暂时不可用，请稍后重试") from None
                state = "stale"
        elif refreshed["partial"]:
            state = "partial"
        keyword = keyword.strip().casefold()
        rows = db.execute(
            """SELECT id, stock_code, company, title, published_at, url, pdf_url,
                      raw_text, clean_text, pages FROM announcements WHERE stock_code=?
               ORDER BY published_at DESC, id DESC""", (code,)
        )
        items = []
        for row in rows:
            if keyword and keyword not in f"{row['company']} {row['title']} {row['clean_text']}".casefold():
                continue
            items.append(dict(row))
            if len(items) == 12:
                break
        return {
            "code": code, "source_name": SOURCE, "status": state, "items": items,
            "checked_at": datetime.fromtimestamp(refreshed["checked_at"], timezone.utc).isoformat(),
        }


def get_announcement_detail(code: str, article_id: str):
    if not re.fullmatch(r"[0-9]{6}", code) or not re.fullmatch(r"AN[0-9]{12,24}", article_id):
        raise ValueError("无效的股票代码或公告编号")

    def read():
        with closing(_connect()) as db:
            return db.execute(
                """SELECT id, stock_code, company, title, published_at, url, pdf_url,
                          clean_text, pages FROM announcements WHERE stock_code=? AND id=?""",
                (code, article_id),
            ).fetchone()

    row = read()
    if row is None:
        get_announcements(code)
        row = read()
    return {**dict(row), "source_name": SOURCE} if row is not None else None
