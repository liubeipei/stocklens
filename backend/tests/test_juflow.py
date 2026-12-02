from urllib.parse import parse_qs, urlsplit

from app.services import juflow, offsite


def test_juflow_uses_allowed_source_and_deduplicates_refresh(monkeypatch, tmp_path):
    source_id = "b43bfa49-4af0-47e0-bf30-879590a669c7"
    monkeypatch.setenv("JUFLOW_BASE_URL", "http://127.0.0.1:8080")
    monkeypatch.setenv("JUFLOW_API_KEY", "test-service-key")
    monkeypatch.setenv("JUFLOW_SOURCE_IDS", source_id)
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.setattr(offsite, "REFRESH_MIN_AGE", 0)
    original = "<p>东方财富 300059 净流出 5 亿元。</p>"
    article = {"title": "市场观察", "content": original, "url": "https://example.com/report",
               "published_at": "2026-12-01T08:00:00Z", "source": {"id": source_id, "display_name": "研究订阅"}}

    def read(url, key):
        assert key == "test-service-key"
        assert urlsplit(url).path == "/api/v1/articles/"
        assert parse_qs(urlsplit(url).query)["source_id"] == [source_id]
        return {"articles": [article, {**article, "url": "https://example.com/duplicate"},
                             {**article, "source": {"id": "unapproved"}, "title": "private"}]}

    monkeypatch.setattr(juflow, "_read", read)
    first = offsite.get_offsite("juflow", "300059", company="东方财富")
    assert first["stats"] == {"fetched": 2, "inserted": 1, "skipped": 1}
    assert len(first["items"]) == 1
    assert first["items"][0]["raw_text"] == original
    assert first["items"][0]["published_at"] == "2026-12-01 16:00:00"
    assert first["items"][0]["clean_text"] == "东方财富 300059 净流出 5 亿元。"
    second = offsite.get_offsite("juflow", "300059", company="东方财富", refresh=True)
    assert second["stats"] == {"fetched": 2, "inserted": 0, "skipped": 2}


def test_juflow_parses_utc_z_dates_and_anchors_linkless_items(monkeypatch):
    source_id = "b43bfa49-4af0-47e0-bf30-879590a669c7"
    source = {"id": source_id, "display_name": "金十数据", "home_url": "https://www.jin10.com/", "platform": "jin10"}
    monkeypatch.setattr(juflow, "_read", lambda url, key: {"articles": [
        {"title": "无链接快讯", "summary": "内容", "url": "", "published_at": "2026-12-02T02:24:55Z", "source": source}]})
    rows = juflow.fetch_articles(("http://127.0.0.1:8680", "k", (source_id,)))
    assert rows[0][3] == "2026-12-02 10:24:55"
    assert rows[0][4].startswith("https://www.jin10.com/#") and len(rows[0][4]) == len("https://www.jin10.com/#") + 12
