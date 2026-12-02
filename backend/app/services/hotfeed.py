"""Market-wide hot A-share information, independent of any single stock.

Sources
- JuFlow subscriptions (财联社 / 同花顺 / 金十 / 第一财经 ...): read through JuFlow's API.
- 东方财富 7x24 快讯: fetched directly, so the board still works if JuFlow is not configured.

Every item goes through the same clean / fingerprint-dedup / SQLite pipeline as the per-stock
feeds (see offsite.py). The stored history accumulates, so the board shows recent items, not
only the last scan.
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


def get_hot(keyword="", sort="time", refresh=False, names=None):
    names = names or {}
    keyword = keyword.strip()
    if sort not in offsite.SORTS or len(keyword) > 60:
        raise ValueError("关键词最多 60 字，排序只能是 time 或 hot")
    try:
        settings = juflow.config()
    except juflow.JuFlowNotConfigured:
        settings = None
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
        items = []
        terms = ()
        if keyword:
            terms = (keyword, names.get(keyword, "")) if re.fullmatch(r"[0-9]{6}", keyword) else (keyword,)
        for item_id in json.loads(scan[1]):
            row = db.execute("SELECT payload FROM offsite_items WHERE id=?", (item_id,)).fetchone()
            if row is None:
                continue
            item = json.loads(row[0])
            text = (item["title"] + " " + item["clean_text"]).casefold()
            codes = {m["code"] for m in item.get("mentions", [])}
            if terms and not any(t and (t.casefold() in text or t in codes) for t in terms):
                continue
            item["hot_score"] = offsite.hot_score(item, keyword if not re.fullmatch(r"[0-9]{6}", keyword) else "", "", "")
            items.append(item)
    if sort == "hot":
        items.sort(key=lambda item: (item["hot_score"], item["published_at"] or ""), reverse=True)
    else:
        items.sort(key=lambda item: item["published_at"] or "", reverse=True)
    counts = {}
    for item in items:
        counts[item["publisher"]] = counts.get(item["publisher"], 0) + 1
    return {
        "items": items, "status": state, "stats": stats, "sort": sort,
        "checked_at": datetime.fromtimestamp(scan[0], timezone.utc).isoformat(),
        "sources": [{"name": name, "count": count} for name, count in sorted(counts.items(), key=lambda kv: -kv[1])],
        "failed_sources": failed, "juflow_configured": settings is not None,
        "auto_refresh": offsite.auto_refresh_state(),
    }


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
