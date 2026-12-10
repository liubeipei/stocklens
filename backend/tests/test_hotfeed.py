import pytest

from app.services import hotfeed, juflow, offsite

NAMES = {"300059": "东方财富", "600519": "贵州茅台"}
EM = "https://finance.eastmoney.com/a/{}.html"


def wire(title, body, published, number, codes=(), engagement=0):
    return (title, body, "东方财富 7x24", published, EM.format(f"2026120200000000{number:02d}"), "excerpt",
            {"engagement": engagement, "codes": list(codes)})


@pytest.fixture(autouse=True)
def isolated(monkeypatch, tmp_path):
    monkeypatch.setenv("STOCKLENS_OFFSITE_DB", str(tmp_path / "offsite.sqlite3"))
    monkeypatch.setattr(offsite, "REFRESH_MIN_AGE", 0)
    monkeypatch.delenv("JUFLOW_BASE_URL", raising=False)
    offsite._PAGE_FAILED.clear()

    def no_network(url, headers=None):
        raise OSError("network disabled in tests")
    monkeypatch.setattr(offsite, "download", no_network)


def test_hot_board_works_without_juflow_and_dedups_reruns(monkeypatch):
    monkeypatch.setattr(hotfeed, "search_724", lambda: [
        wire("<b>贵州茅台</b>发布公告", "<p>贵州茅台拟派现。（文章来源：东方财富）</p>", "2026-12-02 10:00:00", 1, ["600519"], 30),
        wire("央行开展逆回购", "央行今日开展 1000 亿元逆回购。", "2026-12-02 09:00:00", 2),
    ])
    first = hotfeed.get_hot(names=NAMES, refresh=True)
    assert first["juflow_configured"] is False
    assert first["stats"] == {"fetched": 2, "inserted": 2, "skipped": 0}
    top = first["items"][0]
    assert top["title"] == "贵州茅台发布公告" and "<" not in top["clean_text"] and "文章来源" not in top["clean_text"]
    assert top["raw_text"].startswith("<p>") and top["mentions"] == [{"code": "600519", "name": "贵州茅台"}]
    assert top["kind"] == "market"
    second = hotfeed.get_hot(names=NAMES, refresh=True)
    assert second["stats"] == {"fetched": 2, "inserted": 0, "skipped": 2}
    assert len(second["items"]) == 2


def test_hot_sort_keyword_and_code_filter(monkeypatch):
    monkeypatch.setattr(hotfeed, "search_724", lambda: [
        wire("普通快讯", "没有股票。" * 10, "2026-12-02 11:00:00", 1),
        wire("热门快讯", "市场情绪高涨。" * 10, "2026-12-02 08:00:00", 2, engagement=40),
        wire("提到茅台", "贵州茅台股价上涨。", "2026-12-02 07:00:00", 3),
    ])
    assert [i["title"] for i in hotfeed.get_hot(sort="time", names=NAMES, refresh=True)["items"]][0] == "普通快讯"
    hot = hotfeed.get_hot(sort="hot", names=NAMES)["items"]
    assert hot[0]["hot_score"] >= hot[-1]["hot_score"]
    stock = hotfeed.get_hot("600519", names=NAMES)
    assert [i["title"] for i in stock["items"]] == ["提到茅台"]
    assert stock["status"] == "stale" and stock["failed_sources"] == ["东方财富资讯检索"]
    assert [i["title"] for i in hotfeed.get_hot("热门", names=NAMES)["items"]] == ["热门快讯"]
    with pytest.raises(ValueError):
        hotfeed.get_hot(sort="bogus")


def test_stock_search_queries_company_news_without_global_hot_history(monkeypatch):
    calls = []
    report = wire("贵州茅台换帅", "贵州茅台旗下进出口公司换帅。", "2026-12-02 10:00:00", 1)
    unrelated = wire("行业快讯", "大盘成交量上升。", "2026-12-02 11:00:00", 2)

    def search_news(query):
        calls.append(query)
        return [report[:6], unrelated[:6]]

    monkeypatch.setattr(offsite, "search_news", search_news)
    for query in ("贵州茅台", "茅台", "600519"):
        data = hotfeed.get_hot(query, names=NAMES, sort="hot")
        assert len(data["items"]) == 1
        item = data["items"][0]
        assert item["title"] == report[0]
        assert item["kind"] == "news"
        assert item["mentions"] == [{"code": "600519", "name": "贵州茅台"}]
    assert calls == ["600519"]

    monkeypatch.setattr(hotfeed, "search_724", lambda: [
        report, wire("另有茅台快讯", "贵州茅台出现新消息。", "2026-12-02 12:00:00", 3),
    ])
    assert len(hotfeed.get_hot(names=NAMES, refresh=True)["items"]) == 2
    assert [i["title"] for i in hotfeed.get_hot("600519", names=NAMES)["items"]] == ["另有茅台快讯", report[0]]


def test_hot_merges_juflow_dedups_across_sources_and_survives_partial_failure(monkeypatch):
    source = "b43bfa49-4af0-47e0-bf30-879590a669c7"
    monkeypatch.setenv("JUFLOW_BASE_URL", "http://127.0.0.1:8680")
    monkeypatch.setenv("JUFLOW_API_KEY", "k")
    monkeypatch.setenv("JUFLOW_SOURCE_IDS", source)
    monkeypatch.setattr(hotfeed, "search_724", lambda: [wire("同一条电报", "央行宣布降准 0.5 个百分点。", "2026-12-02 10:00:00", 1)])
    monkeypatch.setattr(juflow, "fetch_articles", lambda settings: [
        ("财联社转载", "央行宣布降准0.5个百分点。", "财联社电报", "2026-12-02 10:01:00", "https://www.cls.cn/detail/1", "excerpt"),
        ("金十独家", "美联储官员讲话。", "金十数据", "2026-12-02 10:02:00", "https://www.jin10.com/#abc", "excerpt"),
    ])
    data = hotfeed.get_hot(names=NAMES, refresh=True)
    assert data["juflow_configured"] is True
    assert data["stats"] == {"fetched": 3, "inserted": 2, "skipped": 1}  # cross-source wire copy removed
    assert {s["name"] for s in data["sources"]} == {"东方财富 7x24", "金十数据"}

    def broken(settings):
        raise OSError("JuFlow down")

    monkeypatch.setattr(juflow, "fetch_articles", broken)
    partial = hotfeed.get_hot(names=NAMES, refresh=True)
    assert partial["failed_sources"] == ["JuFlow"] and len(partial["items"]) == 2


def test_hot_fails_cleanly_when_nothing_available(monkeypatch):
    def broken():
        raise OSError("down")

    monkeypatch.setattr(hotfeed, "search_724", broken)
    with pytest.raises(offsite.OffsiteUnavailable):
        hotfeed.get_hot(names=NAMES, refresh=True)


def test_restore_missing_timestamp_without_overwriting_existing(monkeypatch):
    row = lambda published: ("同一条", "内容足够长。" * 5, "东方财富 7x24", published, EM.format("20261202000000001"), "excerpt", {})
    monkeypatch.setattr(hotfeed, "search_724", lambda: [row(None)])
    assert hotfeed.get_hot(refresh=True)["items"][0]["published_at"] is None
    monkeypatch.setattr(hotfeed, "search_724", lambda: [row("2026-12-02 10:00:00")])
    assert hotfeed.get_hot(refresh=True)["items"][0]["published_at"] == "2026-12-02 10:00:00"
    monkeypatch.setattr(hotfeed, "search_724", lambda: [row("2026-12-02 11:11:11")])
    assert hotfeed.get_hot(refresh=True)["items"][0]["published_at"] == "2026-12-02 10:00:00"


def test_news_detail_lookup_returns_stored_item(monkeypatch):
    monkeypatch.setattr(hotfeed, "search_724", lambda: [wire("贵州茅台发布公告", "贵州茅台拟派现。", "2026-12-02 10:00:00", 1, ["600519"], 30)])
    item = hotfeed.get_hot(names=NAMES, refresh=True)["items"][0]
    stored = offsite.get_item(item["id"])
    assert stored["title"] == "贵州茅台发布公告" and stored["clean_text"] and stored["url"].startswith("https://")
    assert offsite.get_item("0" * 24) is None
    with pytest.raises(ValueError):
        offsite.get_item("../etc/passwd")


EM_PAGE = """<html><div class="side"><img src="https://np-newspic.dfcfw.com/download/D111_w800h600.jpg"></div>
<div class="txtinfos" id="ContentBody"><p>正文</p><div class="box"><img src="https://np-newspic.dfcfw.com/download/D222_w1505h960.jpg" alt="image"></div>
<img src="//g1.dfcfw.com/g4/202106/20210618093603.png"><img src="data:image/png;base64,AAA"><img src="https://x.eastmoney.com/pixel.gif"></div>
<div class="after"><img src="https://np-newspic.dfcfw.com/download/D333_w800h600.jpg"></div></html>"""


def test_images_from_raw_html_and_filtering():
    raw = ('<p>x</p><img src="//img.jin10.com/news/a.png/lite"><img src="/rel/pic.jpg">'
           '<img src="http://image.cls.cn/images/20261202/ban_934x165.png"><img src="https://127.0.0.1/a.png">'
           '<img src="https://image.cls.cn/img/vcg/p_800x600.jpeg"><img src="https://img.jin10.com/news/a.png/lite">')
    assert offsite._images_from_html(raw, "https://www.cls.cn/detail/1", ["https://cdn.example.com/cover.jpg"]) == [
        "https://cdn.example.com/cover.jpg", "https://img.jin10.com/news/a.png/lite", "https://www.cls.cn/rel/pic.jpg",
        "https://image.cls.cn/img/vcg/p_800x600.jpeg"]


def test_news_detail_fetches_article_page_images_once(monkeypatch):
    monkeypatch.setattr(hotfeed, "search_724", lambda: [wire("贵州茅台发布公告", "贵州茅台拟派现。", "2026-12-02 10:00:00", 1, ["600519"], 30),
                                                         wire("茅台新闻二", "茅台二号消息。", "2026-12-02 09:00:00", 2, ["600519"])])
    items = {i["title"]: i for i in hotfeed.get_hot(names=NAMES, refresh=True)["items"]}
    calls = []
    monkeypatch.setattr(offsite, "download", lambda url, headers=None: calls.append(url) or EM_PAGE)
    detail = offsite.get_item(items["贵州茅台发布公告"]["id"])
    assert detail["images"] == ["https://np-newspic.dfcfw.com/download/D222_w1505h960.jpg"]
    assert [r["title"] for r in detail["related"]] == ["茅台新闻二"]
    assert offsite.get_item(items["贵州茅台发布公告"]["id"])["images"] == detail["images"] and len(calls) == 1


def test_news_detail_page_failure_is_not_fatal(monkeypatch):
    monkeypatch.setattr(hotfeed, "search_724", lambda: [wire("无图快讯", "没有图片的快讯正文。", "2026-12-02 10:00:00", 3)])
    item = hotfeed.get_hot(names=NAMES, refresh=True)["items"][0]
    def boom(url, headers=None):
        raise OSError("down")
    monkeypatch.setattr(offsite, "download", boom)
    assert offsite.get_item(item["id"])["images"] == []
