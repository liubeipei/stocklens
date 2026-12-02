#!/usr/bin/env python3
"""Subscribe the proposed bloggers in data/bloggers/candidates.json to JuFlow.

Reads deploy/stocklens.env for the existing reader account. Does not rotate the API key
and does not change the five market-wire subscriptions.
"""

import json
import sys
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
CANDIDATES = ROOT / "data" / "bloggers" / "candidates.json"
ROSTER = ROOT / "data" / "bloggers" / "roster.json"
REPORT = ROOT / "data" / "bloggers" / "report.md"
ENV_FILE = ROOT / "deploy" / "stocklens.env"
PATTERNS = {
    "xueqiu": r"^https?://xueqiu\.com/(?:u/)?\d+$",
    "weibo": r"^https?://(?:www\.)?weibo\.com/u/\d+$",
    "zhihu": r"^https?://(?:www\.)?zhihu\.com/(?:people|column)/[^/]+$",
    "xiaohongshu": r"^https?://(?:www\.)?xiaohongshu\.com/user/profile/\w+$",
    "csdn": r"^https?://blog\.csdn\.net/[^/]+$",
    "eastmoney": r"^https?://guba\.eastmoney\.com/people/\w+$",
    "wechat_mp": r"^[^./]+$",
}


def env():
    values = {}
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.startswith("#"):
            name, value = line.split("=", 1)
            values[name.strip()] = value.strip()
    return values


def call(base, method, path, body=None, token=None, key=None):
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if key:
        headers["X-API-Key"] = key
    request = Request(f"{base}/api/v1{path}", method=method, headers=headers,
                      data=json.dumps(body).encode() if body is not None else None)
    try:
        with urlopen(request, timeout=40) as response:
            return response.status, json.loads(response.read() or b"null")
    except HTTPError as exc:
        return exc.code, json.loads(exc.read() or b"null")


def main():
    import re
    saved = env()
    base = saved["JUFLOW_BASE_URL"].rstrip("/")
    password = saved["JUFLOW_SETUP_PASSWORD"]
    api_key = saved.get("JUFLOW_API_KEY", "")
    status, data = call(base, "POST", "/auth/login",
                        {"email": "stocklens-reader@juflow.app", "password": password})
    if status not in (200, 201):
        sys.exit(f"JuFlow login failed ({status})")
    token = data["access_token"]
    payload = json.loads(CANDIDATES.read_text(encoding="utf-8"))
    chosen = [item for item in payload["candidates"] if item.get("decision") == "propose"]
    chosen.sort(key=lambda item: item.get("rank") or 99)
    chosen = chosen[:8]
    status, existing = call(base, "GET", "/subscriptions/", token=token)
    if status != 200:
        sys.exit(f"Cannot list subscriptions ({status})")
    by_uid = {item["source"]["platform_uid"]: item for item in existing}
    wires = [item["source"]["platform"] for item in existing if item["source"]["platform"] in
             {"cls_telegraph", "cls_depth", "ths_realtime", "jin10", "yicai_brief"}]
    roster, lines = [], ["# 博主订阅报告", "", f"日期：{payload.get('researched_at', '')}", ""]
    for item in chosen:
        pattern = PATTERNS.get(item["platform"])
        target = item["home_url"] if item["platform"] != "wechat_mp" else item["name"]
        if not pattern or not re.fullmatch(pattern, target):
            lines.append(f"- 失败 {item['name']}：地址不符合 {item['platform']} 适配器")
            continue
        status, data = call(base, "POST", "/subscriptions/",
                            {"url": target, "fetch_interval": 300, "notify_enabled": False}, token=token)
        sub = data if status in (200, 201) else None
        if sub is None and status == 400 and "已经订阅" in json.dumps(data, ensure_ascii=False):
            sub = by_uid.get(target.rsplit("/", 1)[-1]) or by_uid.get(item["name"])
        if not sub or "source" not in sub:
            lines.append(f"- 失败 {item['name']}：JuFlow {status} {str(data)[:160]}")
            continue
        call(base, "PUT", f"/subscriptions/{sub['id']}", {"custom_name": item["name"]}, token=token)
        source_id = sub["source"]["id"]
        count = 0
        for _ in range(4):
            status, articles = call(base, "GET", f"/articles/?source_id={source_id}&limit=5", key=api_key)
            count = len(articles.get("articles", [])) if status == 200 and isinstance(articles, dict) else 0
            if count:
                break
            time.sleep(5)
        roster.append({
            "id": item["id"], "name": item["name"], "platform": item["platform"],
            "home_url": item["home_url"], "avatar_url": item.get("avatar_url") or None,
            "summary": item["summary"], "source_id": source_id,
            "fetch_status": "ok" if count else "empty", "subscribed_at": payload.get("researched_at"),
        })
        lines.append(f"- 已订阅 {item['name']}（{item['platform']}），文章 {count} 篇，source {source_id}")
    ROSTER.write_text(json.dumps({"researched_at": payload.get("researched_at"), "bloggers": roster},
                                 ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lines += ["", f"快讯源仍在：{', '.join(wires) or '未看到五个快讯源'}", ""]
    REPORT.write_text("\n".join(lines), encoding="utf-8")
    print(f"roster {len(roster)} bloggers; wires {len(wires)}")


if __name__ == "__main__":
    main()
