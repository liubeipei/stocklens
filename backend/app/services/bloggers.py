"""Curated blogger roster and per-blogger timelines read from JuFlow."""

from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
from time import time
from urllib.parse import urlsplit
from uuid import UUID

from . import juflow, offsite
from .offsite import OffsiteUnavailable

TTL = 300
DEFAULT_DAYS = 3
_ID = re.compile(r"[a-z0-9-]{1,40}")
_PLATFORMS = {
    "xueqiu": "雪球", "weibo": "微博", "zhihu": "知乎", "wechat_mp": "微信公众号",
    "xiaohongshu": "小红书", "csdn": "CSDN", "eastmoney": "财富号",
}


def roster_path():
    default = Path(__file__).resolve().parents[3] / "data" / "bloggers" / "roster.json"
    return Path(os.getenv("STOCKLENS_BLOGGER_ROSTER", str(default)))


def _avatar(value):
    if not value:
        return None
    parts = urlsplit(str(value))
    if parts.scheme not in {"http", "https"} or not parts.hostname or parts.username or parts.password:
        return None
    return str(value)


def load_roster():
    path = roster_path()
    if not path.is_file():
        return []
    payload = json.loads(path.read_text(encoding="utf-8"))
    rows = payload.get("bloggers") if isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        raise ValueError("博主名单格式不正确")
    people = []
    for row in rows:
        if not isinstance(row, dict) or not _ID.fullmatch(str(row.get("id") or "")):
            continue
        source_id = str(row.get("source_id") or "")
        try:
            source_id = str(UUID(source_id)) if source_id else ""
        except ValueError:
            source_id = ""
        people.append({
            "id": row["id"],
            "name": str(row.get("name") or "未命名")[:40],
            "platform": str(row.get("platform") or ""),
            "platform_label": _PLATFORMS.get(row.get("platform"), row.get("platform") or "其他"),
            "home_url": str(row.get("home_url") or ""),
            "avatar_url": _avatar(row.get("avatar_url")),
            "summary": str(row.get("summary") or "")[:120],
            "source_id": source_id,
            "fetch_status": str(row.get("fetch_status") or "empty"),
            "window_days": window_days(row.get("window_days")),
        })
    return people


def window_days(override=None):
    """How many recent days of a blogger's posts to show. STOCKLENS_BLOGGER_DAYS, default 3, clamped to 1–30."""
    try:
        days = int(override if override is not None else os.getenv("STOCKLENS_BLOGGER_DAYS", str(DEFAULT_DAYS)))
    except (TypeError, ValueError):
        days = DEFAULT_DAYS
    return min(max(days, 1), 30)


def _recent(published, days, now=None):
    text = str(published or "").replace("T", " ")[:19]
    moment = None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            moment = datetime.strptime(text, fmt)
            break
        except ValueError:
            continue
    if moment is None:
        return False
    now = now or datetime.now(timezone(timedelta(hours=8))).replace(tzinfo=None)
    return now - timedelta(days=days) <= moment <= now + timedelta(hours=6)


def _hint(person, shown, days):
    rule = f"只显示近 {days} 天"
    if shown:
        return rule
    if person["platform"] == "xueqiu":
        return f"{rule}。这次没有文章：雪球对 RSSHub 的浏览器返回了验证页，正文没有抓下来，订阅仍保留。"
    if person["platform"] == "wechat_mp":
        return f"{rule}。这次没有文章：当前 RSSHub 没有按公众号名称抓取的路由，订阅仍保留。"
    return f"{rule}。这次没有文章，订阅仍保留。"


def public_blogger(person):
    return {key: person[key] for key in ("id", "name", "platform", "platform_label", "home_url", "avatar_url", "summary", "fetch_status")}


def list_bloggers():
    return {"bloggers": [public_blogger(person) for person in load_roster()]}


def get_blogger(blogger_id, refresh=False):
    if not _ID.fullmatch(blogger_id or ""):
        raise ValueError("博主编号不正确")
    person = next((item for item in load_roster() if item["id"] == blogger_id), None)
    if person is None:
        raise KeyError(blogger_id)
    key = json.dumps(["blogger", blogger_id])
    with closing(offsite._database()) as db:
        scan = db.execute("SELECT checked, ids FROM offsite_scans WHERE key=?", (key,)).fetchone()
        state, stats = "cached", None
        if not person["source_id"]:
            days = person["window_days"]
            return {"blogger": public_blogger(person), "items": [], "status": "empty", "stats": None,
                    "window_days": days, "hint": _hint(person, [], days), "checked_at": None}
        if scan is None or time() - scan[0] >= (offsite.REFRESH_MIN_AGE if refresh else TTL):
            try:
                settings = juflow.config()
                rows = juflow.fetch_articles(settings, (person["source_id"],))
                named = [(*row[:2], person["name"], *row[3:]) for row in rows]
                records = list(offsite._records(named, "blogger", "", ""))
                with db:
                    ids, inserted = offsite._save_records(db, "blogger:" + blogger_id, records)
                    scan = (time(), json.dumps(ids))
                    db.execute("INSERT OR REPLACE INTO offsite_scans VALUES (?, ?, ?)", (key, *scan))
                stats = {"fetched": len(rows), "inserted": inserted, "skipped": len(rows) - inserted}
                state = "live" if rows else "empty"
            except offsite._SOURCE_ERRORS:
                if scan is None:
                    raise OffsiteUnavailable("这位博主的内容暂时读不到，请稍后重试") from None
                state = "stale"
        items = []
        for item_id in json.loads(scan[1]):
            row = db.execute("SELECT payload FROM offsite_items WHERE id=?", (item_id,)).fetchone()
            if row is not None:
                items.append(json.loads(row[0]))
        days = person["window_days"]
        items = [item for item in items if _recent(item.get("published_at"), days)]
        items.sort(key=lambda item: item.get("published_at") or "", reverse=True)
        if not items and state == "cached":
            state = "empty"
        return {
            "blogger": public_blogger(person), "items": items, "status": state, "stats": stats,
            "window_days": days, "hint": _hint(person, items, days),
            "checked_at": datetime.fromtimestamp(scan[0], timezone.utc).isoformat(),
        }
