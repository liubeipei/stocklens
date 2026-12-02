from app.services import announcements


def test_ingestion_preserves_raw_and_deduplicates_cleaned_content(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_ANNOUNCEMENTS_DB", str(tmp_path / "announcements.sqlite3"))
    first, second = "AN202612010000000001", "AN202612010000000002"
    companies = [{"stock_code": "000001", "short_name": "平安银行"}]
    raw = "<p>关于回购\u200b计划</p>\r\n\r\n  公告正文  "
    calls = []

    def source(url, params):
        calls.append(url)
        if url == announcements.LIST_URL:
            assert params["stock_list"] == "000001"
            return {"list": [
                {"art_code": article, "codes": companies, "notice_date": "2026-12-01"}
                for article in (first, first, second)
            ]}
        return {
            "notice_title": "平安银行:回购公告",
            "notice_content": raw if params["art_code"] == first else "关于回购计划\n\n公告正文",
        }

    monkeypatch.setattr(announcements, "fetch_json", source)
    result = announcements.get_announcements("000001")
    assert result["status"] == "live"
    assert len(result["items"]) == 1
    assert result["items"][0]["title"] == "回购公告"
    assert result["items"][0]["raw_text"] == raw
    assert result["items"][0]["clean_text"] == "关于回购计划\n\n公告正文"
    detail = announcements.get_announcement_detail("000001", first)
    assert detail["clean_text"] == result["items"][0]["clean_text"]
    assert "raw_text" not in detail
    assert announcements.get_announcement_detail("000001", second) is None
    assert calls.count(announcements.DETAIL_URL) == 2
    assert announcements.get_announcements("000001", "回购")["status"] == "cached"
    assert announcements.get_announcements("000001", "分红")["items"] == []
    assert calls.count(announcements.LIST_URL) == 1

    monkeypatch.setattr(announcements, "TTL", 0)

    def unavailable(*args):
        raise OSError("offline")

    monkeypatch.setattr(announcements, "fetch_json", unavailable)
    fallback = announcements.get_announcements("000001")
    assert fallback["status"] == "stale"
    assert fallback["items"] == result["items"]
