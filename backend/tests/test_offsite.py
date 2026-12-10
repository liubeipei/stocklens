import json

from app.services import offsite


def test_news_deduplicates_cleans_and_preserves_evidence(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    original = "<em>东方财富</em>净流出9.14亿元。"
    monkeypatch.setattr(offsite, "search_news", lambda _: [
        ("东方财富资金流向", original, "证券时报网", "2026-12-01 10:00:00", "https://finance.eastmoney.com/a/20261201000000.html", "excerpt"),
        ("重复转载", "东方财富净流出 9.14亿元。", "另一媒体", "2026-12-01 11:00:00", "https://finance.eastmoney.com/a/20261201000001.html", "excerpt"),
    ])
    data = offsite.get_offsite("news", "300059", "流出", "东方财富")
    assert data["status"] == "live"
    assert len(data["items"]) == 1
    item = data["items"][0]
    assert item["raw_text"] == original
    assert item["clean_text"] == "东方财富净流出9.14亿元。"
    assert item["verification"] == "single_source"
    assert item["metrics"][0] == {"name": "净流出", "value": "9.14", "unit": "亿元", "evidence": item["clean_text"]}
    assert offsite.get_offsite("news", "300059", "流出", "东方财富")["status"] == "cached"


def test_social_labels_only_clear_expressions():
    assert offsite.analyze("social", "帖子", "我不看好。")["sentiment"] == "negative"
    assert offsite.analyze("social", "帖子", "你真看好吗？")["sentiment"] == "uncertain"
    assert offsite.analyze("social", "帖子", "有人看涨，也有人看空。")["sentiment"] == "uncertain"


def test_social_skips_recommended_boards_and_requires_a_stock_mention_in_replies(monkeypatch):
    rows = [
        {"post_id": 12345, "post_type": 0, "stockbar_code": "000001", "post_title": "跨吧推荐提到茅台"},
        {"post_id": 12346, "post_type": 0, "stockbar_code": "600519", "post_title": "茅台分红讨论",
         "reply_list": [
             {"reply_id": 98001, "reply_text": "蜜雪冰城的门店很多"},
             {"reply_id": 98002, "reply_text": "我在看茅台的年度分红"},
         ]},
        {"post_id": 12347, "post_type": 0, "stockbar_code": "600519", "post_title": "市场讨论"},
    ]
    links = '<a data-postid="12346" href="/news,600519,12346.html">帖子</a>'
    monkeypatch.setattr(offsite, "download", lambda _: "var article_list=" + json.dumps({"re": rows}) + links)

    def post(code, post_id):
        assert post_id != "12345"
        title = "讨论贵茅的分红" if post_id == "12346" else "看看大盘"
        return title, title, "东方财富股吧", None, f"https://guba.eastmoney.com/news,{code},{post_id}.html", "post"

    monkeypatch.setattr(offsite, "social_entry", post)
    results = list(offsite._records(offsite.search_social("600519"), "social", "600519", "贵州茅台"))
    assert [(item["coverage"], item["clean_text"]) for item in results] == [
        ("post", "讨论贵茅的分红"),
        ("reply", "我在看茅台的年度分红"),
    ]

    def body_unavailable(*_):
        raise ValueError("No post body")

    monkeypatch.setattr(offsite, "social_entry", body_unavailable)
    results = list(offsite._records(offsite.search_social("600519"), "social", "600519", "贵州茅台"))
    assert [(item["coverage"], item["clean_text"]) for item in results] == [
        ("excerpt", "茅台分红讨论"),
        ("reply", "我在看茅台的年度分红"),
    ]


def test_full_post_replaces_excerpt_when_available(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.setattr(offsite, "REFRESH_MIN_AGE", 0)
    url = "https://guba.eastmoney.com/news,600519,12346.html"
    rows = [("茅台分红讨论", "茅台分红讨论", "东方财富股吧", None, url, "excerpt")]
    monkeypatch.setattr(offsite, "search_social", lambda *_: rows)
    data = offsite.get_offsite("social", "600519")
    item_id = data["items"][0]["id"]
    rows[:] = [("茅台讨论", "我在看茅台的年度分红", "东方财富股吧", None, url, "post")]
    data = offsite.get_offsite("social", "600519", refresh=True)
    assert [(i["id"], i["coverage"], i["clean_text"]) for i in data["items"]] == [
        (item_id, "post", "我在看茅台的年度分红"),
    ]


def test_social_filters_unrelated_legacy_cache_in_each_stock_feed(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.delenv("JUFLOW_BASE_URL", raising=False)
    monkeypatch.setattr(offsite, "search_news", lambda _: [])
    url = "https://guba.eastmoney.com/news,600519,12346.html"
    rows = [
        ("评论 · 茅台讨论", "蜜雪冰城的门店很多", "东方财富股吧", None, url + "#reply-98001", "reply"),
        ("贵州茅台分红", "分红相关讨论", "东方财富股吧", None, url, "post"),
        ("市场讨论", "某个长数字是 16005199", "东方财富股吧", None, url + "#reply-98002", "reply"),
        ("生活闲聊", "$贵州茅台(SH600519)$ 今天去郊游了", "东方财富股吧", None, url + "0", "post"),
        ("下周差不多该分红了", "$贵州茅台(SH600519)$ 下周差不多该分红了", "东方财富股吧",
         None, url + "1", "post"),
        ("春节的茅台、中秋的月饼", "年底还是喝茅台", "东方财富股吧", None, url + "2", "excerpt"),
    ]
    monkeypatch.setattr(offsite, "search_social", lambda *_: rows)
    with monkeypatch.context() as legacy:
        legacy.setattr(offsite, "_social_relevant", lambda *_: True)
        assert len(offsite.get_offsite("social", "600519")["items"]) == 6

    data = offsite.get_offsite("social", "600519")
    assert data["status"] == "cached"
    assert [item["title"] for item in data["items"]] == ["贵州茅台分红", "下周差不多该分红了"]
    assert offsite.get_offsite("all", "600519")["items"] == data["items"]


def _rows(prefix, count, hour):
    return [(f"{prefix}{i}", f"{prefix}正文{i} 净流出{i + 1}亿元。", "来源", f"2026-12-01 {hour:02d}:00:00",
             f"https://finance.eastmoney.com/a/2026120100000{i}{hour}.html", "excerpt") for i in range(count)]


def test_aggregate_merges_sources_and_hot_sort_prefers_title_hits(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.delenv("JUFLOW_BASE_URL", raising=False)
    monkeypatch.setattr(offsite, "search_news", lambda _: [
        ("无关市场快讯", "大盘整体震荡，成交额放大。" * 5, "媒体A", "2026-12-01 23:00:00", "https://finance.eastmoney.com/a/20261201000010.html", "excerpt"),
        ("东方财富发布新产品", "东方财富推出新服务。" * 5, "媒体B", "2026-12-01 09:00:00", "https://finance.eastmoney.com/a/20261201000011.html", "excerpt"),
    ])
    monkeypatch.setattr(offsite, "search_social", lambda *_: [
        ("东方财富怎么看", "我看好东方财富的长期价值", "东方财富股吧", "2026-12-01 10:00:00", "https://guba.eastmoney.com/news,300059,1234567.html", "post"),
    ])
    data = offsite.get_offsite("all", "300059", company="东方财富", sort="time")
    assert {item["kind"] for item in data["items"]} == {"news", "social"}
    assert data["sources"] == ["news", "social"]
    assert data["stats"] == {"fetched": 3, "inserted": 3, "skipped": 0}
    assert [item["published_at"] for item in data["items"]] == sorted((i["published_at"] for i in data["items"]), reverse=True)
    hot = offsite.get_offsite("all", "300059", company="东方财富", sort="hot")
    assert hot["items"][-1]["title"] == "无关市场快讯"
    assert hot["items"][0]["hot_score"] >= hot["items"][-1]["hot_score"]
    try:
        offsite.get_offsite("all", "300059", sort="bogus")
    except ValueError:
        pass
    else:
        raise AssertionError("invalid sort must be rejected")


def test_refresh_watchlist_is_idempotent_and_records_state(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.setattr(offsite, "REFRESH_MIN_AGE", 0)
    monkeypatch.setattr(offsite, "search_news", lambda _: _rows("新闻", 3, 9))
    monkeypatch.setattr(offsite, "search_social", lambda *_: _rows("东方财富帖子", 2, 10))
    logs = []
    first = offsite.refresh_watchlist({"300059": "东方财富"}, log=logs.append)
    assert first["300059:news"]["inserted"] == 3 and first["300059:social"]["inserted"] == 2
    second = offsite.refresh_watchlist({"300059": "东方财富"}, log=logs.append)
    assert second["300059:news"]["inserted"] == 0 and second["300059:news"]["skipped"] == 3
    assert offsite.auto_refresh_state()["last_run"] is not None
    assert any("[auto-fetch] 300059 news" in line for line in logs)
