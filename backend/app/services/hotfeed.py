"""Market-wide hot A-share information, independent of any single stock.

Sources
- JuFlow subscriptions (财联社 / 同花顺 / 金十 / 第一财经 ...): read through JuFlow's API.
- 东方财富 7x24 快讯: fetched directly, so the board still works if JuFlow is not configured.

Every item goes through the same clean / fingerprint-dedup / SQLite pipeline as the per-stock
feeds (see offsite.py). The stored history accumulates, so the board shows recent items, not
only the last scan.
Stock searches also read the corresponding company news feed.
"""

from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import re
from threading import Lock
from time import time

from . import juflow, offsite
from .offsite import OffsiteUnavailable

EASTMONEY_724 = ("https://np-weblist.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724"
                 "&fastColumn=102&sortEnd=&pageSize=40&req_trace=stocklens")
HOT_TTL = 300
HISTORY_LIMIT = 300
_CODE = re.compile(r"(?<!\d)(?:00[0-3]|30[01]|60[0-5]|68[89])\d{3}(?!\d)")
_QUOTE = re.compile(r"^[01]\.(\d{6})$")
_SCOPE = "market"
_KEY = json.dumps(["market"])
_LOCK = Lock()


def search_724():
    payload = json.loads(offsite.download(EASTMONEY_724, {"Referer": "https://kuaixun.eastmoney.com/"}))
    rows = payload["data"]["fastNewsList"]
    if not isinstance(rows, list):
        raise ValueError("Missing 7x24 list")
    records = []
    for item in rows:
        url = offsite.canonical(f"https://finance.eastmoney.com/a/{item.get('code', '')}.html",
                                r"finance\.eastmoney\.com", r"/a/\d{14,24}\.html")
        title, body = item.get("title") or "", item.get("summary") or ""
        if not url or not title:
            continue
        codes = [m[1] for m in map(_QUOTE.match, item.get("stockList") or []) if m]
        engagement = int(item.get("pinglun_Num") or 0) + int(item.get("share") or 0)
        records.append((title, body, "东方财富 7x24", item.get("showTime"), url, "excerpt",
                        {"engagement": engagement, "codes": codes}))
    return records


def _mentions(item, extra_codes, names):
    text = item["title"] + " " + item["clean_text"]
    codes = list(dict.fromkeys([*extra_codes, *_CODE.findall(text)]))
    for code, name in names.items():
        if name and name in text and code not in codes:
            codes.append(code)
    return [{"code": code, "name": names.get(code, "")} for code in codes[:6]]


def _gather(names, settings):
    """Return (rows, failed_source_names). Each source is isolated so one failure is not fatal."""
    rows, failed = [], []
    try:
        rows += search_724()
    except offsite._SOURCE_ERRORS:
        failed.append("东方财富 7x24")
    if settings:
        try:
            rows += juflow.fetch_articles(settings)
        except offsite._SOURCE_ERRORS:
            failed.append("JuFlow")
    return rows, failed


def _stock_query(keyword, names):
    if keyword in names or _CODE.fullmatch(keyword):
        return keyword, names.get(keyword, "")
    if len(keyword) < 2:
        return None
    matches = [(code, name) for code, name in names.items() if keyword in name]
    return matches[0] if len(matches) == 1 else None


def _matches_item(item, terms, code=""):
    text = (item["title"] + " " + item["clean_text"]).casefold()
    if code and (code in _CODE.findall(text) or any(m["code"] == code for m in item.get("mentions", []))):
        return True
    return any(term.casefold() in text for term in terms if term)


def _market_items(db, scan, terms=(), code=""):
    items = []
    for item_id in json.loads(scan[1]):
        row = db.execute("SELECT payload FROM offsite_items WHERE id=?", (item_id,)).fetchone()
        if row:
            item = json.loads(row[0])
            if (not terms and not code) or _matches_item(item, terms, code):
                items.append(item)
    return items


def _make_feed(items, sort, checked_at, state, stats, failed, settings, keyword="", code="", name=""):
    for item in items:
        item["hot_score"] = offsite.hot_score(item, keyword, code, name)
    if sort == "hot":
        items.sort(key=lambda item: (item["hot_score"], item["published_at"] or ""), reverse=True)
    else:
        items.sort(key=lambda item: item["published_at"] or "", reverse=True)
    counts = {}
    for item in items:
        counts[item["publisher"]] = counts.get(item["publisher"], 0) + 1
    return {
        "items": items, "status": state, "stats": stats, "sort": sort, "checked_at": checked_at,
        "sources": [{"name": source, "count": count} for source, count in sorted(counts.items(), key=lambda kv: -kv[1])],
        "failed_sources": failed, "juflow_configured": settings is not None,
        "auto_refresh": offsite.auto_refresh_state(),
    }


def _search_stock(keyword, code, name, names, sort, refresh, settings):
    terms = (name, keyword) if keyword != code else (name,)
    try:
        news = offsite.get_offsite("news", code, company=name, refresh=refresh)
    except (OffsiteUnavailable, *offsite._SOURCE_ERRORS):
        news = None
    with closing(offsite._database()) as db:
        scan = db.execute("SELECT checked, ids FROM offsite_scans WHERE key=?", (_KEY,)).fetchone()
        items = _market_items(db, scan, terms, code) if scan else []
    if news is None and not items:
        raise OffsiteUnavailable("个股财经新闻暂不可用，请稍后重试")
    if news is not None:
        urls = {item["url"] for item in items}
        fingerprints = {offsite._fingerprint(item["clean_text"]) for item in items}
        for item in news["items"]:
            fingerprint = offsite._fingerprint(item["clean_text"])
            if item["url"] in urls or fingerprint in fingerprints or not _matches_item(item, terms, code):
                continue
            item["mentions"] = _mentions(item, (code,), names)
            items.append(item)
            urls.add(item["url"])
            fingerprints.add(fingerprint)
    state = news["status"] if news is not None else "stale"
    checked_at = news["checked_at"] if news is not None else datetime.fromtimestamp(scan[0], timezone.utc).isoformat()
    return _make_feed(items, sort, checked_at, state, news["stats"] if news is not None else None,
                      ["东方财富资讯检索"] if state == "stale" else [], settings, code=code, name=name or keyword)


def get_hot(keyword="", sort="time", refresh=False, names=None):
    names = names or {}
    keyword = keyword.strip()
    if sort not in offsite.SORTS or len(keyword) > 60:
        raise ValueError("关键词最多 60 字，排序只能是 time 或 hot")
    try:
        settings = juflow.config()
    except juflow.JuFlowNotConfigured:
        settings = None
    stock = _stock_query(keyword, names)
    if stock:
        return _search_stock(keyword, *stock, names, sort, refresh, settings)
    with _LOCK, closing(offsite._database()) as db:
        scan = db.execute("SELECT checked, ids FROM offsite_scans WHERE key=?", (_KEY,)).fetchone()
        state, stats, failed = "cached", None, []
        age_limit = offsite.REFRESH_MIN_AGE if refresh else HOT_TTL
        if scan is None or time() - scan[0] >= age_limit:
            rows, failed = _gather(names, settings)
            if rows:
                extras = {row[4]: row[6] if len(row) > 6 else {} for row in rows}
                records = []
                for item in offsite._records(rows, "market", "", ""):
                    extra = extras.get(item["url"], {})
                    item["engagement"] = int(extra.get("engagement", 0))
                    item["mentions"] = _mentions(item, extra.get("codes", []), names)
                    records.append(item)
                with db:
                    ids, inserted = offsite._save_records(db, _SCOPE, records)
                    previous = json.loads(scan[1]) if scan else []
                    merged = list(dict.fromkeys(ids + previous))[:HISTORY_LIMIT]
                    scan = (time(), json.dumps(merged))
                    db.execute("INSERT OR REPLACE INTO offsite_scans VALUES (?, ?, ?)", (_KEY, *scan))
                stats = {"fetched": len(rows), "inserted": inserted, "skipped": len(rows) - inserted}
                state = "live"
            elif scan is None:
                raise OffsiteUnavailable("热点信源暂时不可用，请稍后重试")
            else:
                state = "stale"
        items = _market_items(db, scan, (keyword,) if keyword else ())
    checked_at = datetime.fromtimestamp(scan[0], timezone.utc).isoformat()
    return _make_feed(items, sort, checked_at, state, stats, failed, settings, keyword=keyword)


def refresh_market(names, log=print):
    """Job for the background poller."""
    try:
        data = get_hot(refresh=True, names=names)
    except (OffsiteUnavailable, *offsite._SOURCE_ERRORS) as exc:
        log(f"[auto-fetch] market hot failed: {exc}")
        return
    stats = data["stats"] or {"fetched": 0, "inserted": 0, "skipped": 0}
    log(f"[auto-fetch] market hot status={data['status']} fetched={stats['fetched']} "
        f"inserted={stats['inserted']} skipped={stats['skipped']} stored={len(data['items'])}")
