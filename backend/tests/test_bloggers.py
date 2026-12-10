from datetime import datetime, timedelta, timezone
import json

from app.services import bloggers, juflow, offsite


def test_blogger_timeline_uses_roster_name(monkeypatch, tmp_path):
    roster = tmp_path / "roster.json"
    roster.write_text(
        '{"bloggers":[{"id":"xueqiu-danbin","name":"但斌","platform":"xueqiu",'
        '"home_url":"https://xueqiu.com/u/1102105103","avatar_url":"javascript:alert(1)",'
        '"summary":"公开讨论","source_id":"b43bfa49-4af0-47e0-bf30-879590a669c7","fetch_status":"ok"}]}',
        encoding="utf-8")
    monkeypatch.setenv("STOCKLENS_BLOGGER_ROSTER", str(roster))
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.setenv("JUFLOW_BASE_URL", "http://127.0.0.1:8680")
    monkeypatch.setenv("JUFLOW_API_KEY", "test-key")
    monkeypatch.setenv("JUFLOW_SOURCE_IDS", "11111111-1111-4111-8111-111111111111")
    monkeypatch.setattr(offsite, "REFRESH_MIN_AGE", 0)

    now = datetime.now(timezone(timedelta(hours=8))).replace(tzinfo=None)

    def fetch(settings, source_ids=None):
        assert source_ids == ("b43bfa49-4af0-47e0-bf30-879590a669c7",)
        recent = now.strftime("%Y-%m-%d %H:%M:%S")
        old = (now - timedelta(days=10)).strftime("%Y-%m-%d %H:%M:%S")
        recent_body = "<p>讨论一家公司的生意和自由现金流。</p>"
        old_body = "<p>这是十天前的另一篇讨论，不应出现在近三天里。</p>"
        return [("公司笔记", recent_body, "雪球用户1102105103", recent, "https://xueqiu.com/1102105103/1", "excerpt", {}),
                ("旧帖", old_body, "雪球用户1102105103", old, "https://xueqiu.com/1102105103/2", "excerpt", {})]

    monkeypatch.setattr(juflow, "fetch_articles", fetch)
    data = bloggers.get_blogger("xueqiu-danbin", refresh=True)
    assert data["blogger"]["avatar_url"] is None
    assert data["window_days"] == 3
    assert [item["title"] for item in data["items"]] == ["公司笔记"]
    assert data["items"][0]["publisher"] == "但斌"
    assert data["items"][0]["kind"] == "blogger"
    assert data["items"][0]["relevance"] == "profile"
    assert data["stats"]["inserted"] == 2

    saved = json.loads(roster.read_text(encoding="utf-8"))
    saved["bloggers"][0]["window_days"] = 30
    roster.write_text(json.dumps(saved, ensure_ascii=False), encoding="utf-8")
    extended = bloggers.get_blogger("xueqiu-danbin")
    assert extended["window_days"] == 30
    assert [item["title"] for item in extended["items"]] == ["公司笔记", "旧帖"]
