"""Public news, policy and community feeds with conservative evidence labels."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from threading import Lock
from time import time
from urllib.parse import urlencode, urljoin, urlsplit, urlunsplit
from urllib.request import Request, urlopen

from .announcements import clean_text
from . import juflow


NEWS = "https://search-api-web.eastmoney.com/search/jsonp"
POLICY = "https://www.gov.cn/zhengce/zuixin/ZUIXINZHENGCE.json"
SOCIAL = "https://guba.eastmoney.com"
KINDS = {"news", "policy", "social", "juflow"}
SORTS = {"time", "hot"}
HOT_WINDOW_HOURS = 72
TTL = 900
REFRESH_MIN_AGE = 20
_LOCKS = tuple(Lock() for _ in range(16))
_POOL = ThreadPoolExecutor(max_workers=6)
_SOURCE_ERRORS = (OSError, ValueError, TypeError, AttributeError, KeyError)
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?")
_TOPICS = ("资本市场", "金融", "证券", "货币", "财政", "税收", "投资", "产业", "科技", "消费", "绿色", "新能源")
_PROMO = re.compile(r"加微信|加群领取|免费荐股|扫码加群|带单开户")
_NOTICE = re.compile(r"上市公司(?:重大事项)?公告.*(?:快递|汇总)|(?:关于|董事会决议|股东会决议).{0,80}的公告|公告编号[：:]")
_SOCIAL_ALIASES = {
    "600519": ("茅台", "贵茅"),
    "300750": ("宁德时代", "宁王"),
    "300059": ("东方财富", "东财"),
    "002594": ("比亚迪",),
    "000001": ("平安银行",),
}
_SOCIAL_STOCK_TAG = re.compile(r"\$[^$\n]*\((?:SH|SZ|BJ)(\d{6})\)\$", re.I)
_SOCIAL_STOCK_TOPIC = re.compile(
    r"分红|回购|财报|业绩|营收|利润|净流[入出]|估值|股价|股息|股东|市盈率|市值|成交[量额]|"
    r"持仓|仓位|加仓|减仓|开盘|收盘|涨停|跌停|看[涨跌好空]|双[顶底]|长期价值|"
    r"产量|销量|定价|渠道|门店|APP", re.I,
)
_SOCIAL_PROMO = re.compile(r"想致富.{0,12}开户|开户就[赴找选]|开户链接")
_NOISE_INLINE = re.compile(r"[（(]\s*(?:文章|本文)?来源[：:][^）)\n]{0,40}[）)]|(?:免责声明|风险提示)[：:][^\n]*$|点击查看原文[^\n]*$|[（(]责任编辑[：:][^）)\n]{0,20}[）)]")
_NOISE_LINE = re.compile(r"^(?:（?(?:文章来源|免责声明)[：:]|点击查看原文|打开(?:APP|应用)阅读全文)", re.I)
_METRIC = re.compile(r"(净流入|净流出|净买入|同比|环比|利率|增长|下降|上涨|下跌|涨幅|跌幅|规模|投资额|金额|额度|收益率|价格)[^。；！？\n]{0,18}?([+−-]?\d+(?:\.\d+)?)[ ]*(个百分点|亿元|万元|万亿元|基点|万股|元|[%％])")
_SENTIMENT = {
    "positive": ("看好", "看涨", "值得期待", "乐观", "有望反弹"),
    "negative": ("看空", "看跌", "担忧", "悲观", "不看好", "失望", "走势偏弱", "浪费时间"),
}


class OffsiteUnavailable(Exception):
    pass


def download(url, headers=None):
    req = Request(url, headers={"User-Agent": "StockLens/2.1", "Accept": "*/*", **(headers or {})})
    try:
        with urlopen(req, timeout=5) as response:
            body = response.read(12_000_001)
    except OSError:
        try:
            body = subprocess.run(
                ["/usr/bin/curl", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
                 "--connect-timeout", "4", "--max-time", "7", "--max-filesize", "12000000", url],
                check=True, capture_output=True, timeout=8,
            ).stdout
        except (OSError, subprocess.SubprocessError) as exc:
            raise OSError("Public source did not respond") from exc
    if len(body) > 12_000_000:
        raise ValueError("Too large")
    return body.decode("utf-8-sig")


def canonical(url, host_pattern, path_pattern):
    parts = urlsplit(url or "")
    if parts.scheme not in {"http", "https"} or not re.fullmatch(host_pattern, parts.netloc):
        return None
    if not re.fullmatch(path_pattern, parts.path):
        return None
    return urlunsplit(("https", parts.netloc, parts.path, "", ""))


def search_news(query):
    params = {
        "uid": "", "keyword": query, "type": ["cmsArticleWebOld"],
        "client": "web", "clientType": "web",
        "param": {"cmsArticleWebOld": {"searchScope": "default", "sort": "default", "pageIndex": 1, "pageSize": 12}},
    }
    payload = download(NEWS + "?" + urlencode({"cb": "stocklens", "param": json.dumps(params, ensure_ascii=False)}))
    match = re.fullmatch(r"stocklens\((.*)\);?\s*", payload, re.S)
    if not match:
        raise ValueError("Unexpected news response")
    rows = json.loads(match[1])["result"]["cmsArticleWebOld"]
    if not isinstance(rows, list):
        raise ValueError("Missing news results")
    records = []
    for item in rows:
        url = canonical(item.get("url"), r"[a-z]+\.eastmoney\.com", r"/a/\d{14,24}\.html")
        title, raw = item.get("title") or "", item.get("content") or ""
        if url and not _NOTICE.search(clean_text(title) + " " + raw[:120]):
            records.append((title, raw, item.get("mediaName") or "东方财富资讯", item.get("date"), url, "excerpt"))
    return records


class PolicyBody(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.depth = 0
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "div" and (self.depth or dict(attrs).get("id") == "UCAP-CONTENT"):
            self.depth += 1
        if self.depth:
            self.parts.append(self.get_starttag_text())

    def handle_endtag(self, tag):
        if self.depth:
            self.parts.append(f"</{tag}>")
            if tag == "div":
                self.depth -= 1

    def handle_data(self, data):
        if self.depth:
            self.parts.append(data)

    def handle_entityref(self, name):
        self.handle_data(f"&{name};")

    def handle_charref(self, name):
        self.handle_data(f"&#{name};")


def policy_entry(item, url):
    parser = PolicyBody()
    parser.feed(download(url))
    raw = "".join(parser.parts)
    if len(clean_text(raw)) < 30:
        raise ValueError("Policy content not extracted")
    return item["TITLE"], raw, "中国政府网", item["DOCRELPUBTIME"], url, "body"


def search_policy(query):
    rows = json.loads(download(POLICY))
    if not isinstance(rows, list):
        raise ValueError("Missing policy directory")
    selected = []
    for row in rows[:180]:
        title = row.get("TITLE") or ""
        url = canonical(row.get("URL"), r"www\.gov\.cn", r"/zhengce/(?:content/)?\d{6}/content_\d+\.htm")
        hit = query.casefold() in title.casefold() if query else any(word in title for word in _TOPICS)
        if hit and url:
            selected.append((row, url))
        if len(selected) == 5:
            break
    return _collect(selected, lambda item: policy_entry(*item))


def embedded_json(html, name):
    match = re.search(r"\bvar\s+" + name + r"\s*=\s*", html)
    if not match:
        raise ValueError("Public page data missing")
    return json.JSONDecoder().raw_decode(html[match.end():])[0]


def social_entry(code, post_id):
    url = f"{SOCIAL}/news,{code},{post_id}.html"
    item = embedded_json(download(url), "post_article")
    if str(item.get("post_id")) != post_id or item.get("post_type") != 0:
        raise ValueError("Unexpected community post")
    return (item.get("post_title") or "股吧讨论", item.get("post_content") or "",
            "东方财富股吧", item.get("post_publish_time"), url, "post")


def _collect(selected, fetch):
    records = []
    for job in [_POOL.submit(fetch, item) for item in selected]:
        try:
            records.append(job.result())
        except _SOURCE_ERRORS:
            continue
    if selected and not records:
        raise ValueError("No source text could be read")
    return records


class PostLinks(HTMLParser):
    def __init__(self, base):
        super().__init__()
        self.base = base
        self.urls = {}

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag != "a" or not fields.get("data-postid") or not fields.get("href"):
            return
        href = urljoin(self.base, fields["href"])
        url = canonical(href, r"guba\.eastmoney\.com", r"/news,[\w]+,\d+\.html") or canonical(
            href, r"caifuhao\.eastmoney\.com", r"/news/\d+"
        )
        if url:
            self.urls[fields["data-postid"]] = url


def _mentions_stock(text, code, company):
    names = (company, *_SOCIAL_ALIASES.get(code, ()))
    return any(name and name in text for name in names) or bool(re.search(rf"(?<!\d){code}(?!\d)", text))


def _social_relevant(code, company, title, body, coverage):
    # A reply must identify the stock on its own. The quoted parent title is context.
    text = body if coverage == "reply" else title + "\n" + body
    if _SOCIAL_PROMO.search(text):
        return False
    prose = _SOCIAL_STOCK_TAG.sub("", text)
    if not _SOCIAL_STOCK_TOPIC.search(prose):
        return False
    if _mentions_stock(prose, code, company):
        return True
    # A single-stock tag supplies context only when the post has a financial topic.
    return coverage == "post" and set(_SOCIAL_STOCK_TAG.findall(text)) == {code}


def search_social(code, company=""):
    base = f"{SOCIAL}/topic,{code}.html"
    html = download(base)
    rows = embedded_json(html, "article_list")["re"]
    if not isinstance(rows, list):
        raise ValueError("Missing community list")
    # The topic page mixes this stock's posts with recommendations from other boards.
    board_rows = [item for item in rows if str(item.get("stockbar_code", "")) == code]
    candidates = {}
    for item in board_rows:
        post_id = str(item.get("post_id", ""))
        if item.get("post_type") == 0 and re.fullmatch(r"\d{5,18}", post_id):
            candidates.setdefault(post_id, item)
    title_hits = {post_id for post_id, item in candidates.items()
                  if _mentions_stock(clean_text(item.get("post_title") or ""), code, company)}
    selected = sorted(candidates, key=title_hits.__contains__, reverse=True)[:8]
    links = PostLinks(base)
    links.feed(html)

    def read_post(post_id):
        try:
            post = social_entry(code, post_id)
            if not clean_text(post[1]):
                raise ValueError("Public post body is empty")
            return post
        except _SOURCE_ERRORS:
            url = f"{SOCIAL}/news,{code},{post_id}.html"
            if post_id not in title_hits or links.urls.get(post_id) != url:
                raise
            item = candidates[post_id]
            title = item["post_title"]
            return title, title, "东方财富股吧", item.get("post_publish_time"), url, "excerpt"

    replies = []
    for item in board_rows:
        title = clean_text(item.get("post_title") or "")
        if not title or _NOTICE.search(title):
            continue
        parent_id = str(item.get("post_id", ""))
        parent = links.urls.get(parent_id)
        if not parent:
            continue
        for reply in item.get("reply_list") or []:
            reply_id = str(reply.get("reply_id", ""))
            body = reply.get("reply_text") or ""
            if re.fullmatch(r"\d{5,18}", reply_id) and _mentions_stock(clean_text(body), code, company):
                replies.append((f"评论 · {title}", body, "东方财富股吧", reply.get("reply_time"),
                                parent + "#reply-" + reply_id, "reply"))
            if len(replies) == 6:
                break
        if len(replies) == 6:
            break
    try:
        posts = _collect(selected, read_post)
    except ValueError:
        if not replies:
            raise
        posts = []
    return posts + replies


def analyze(kind, title, body):
    metrics = []
    seen = set()
    for sentence in re.split(r"(?<=[。！？；])|\n+", title + "\n" + body):
        for match in _METRIC.finditer(sentence):
            name, value, unit = match.groups()
            if (name, value, unit) in seen:
                continue
            seen.add((name, value, unit))
            start = max(0, match.start() - 100)
            metrics.append({"name": name, "value": value, "unit": unit,
                            "evidence": sentence[start:match.end() + 100].strip()})
            if len(metrics) == 5:
                break
        if len(metrics) == 5:
            break
    if kind != "social":
        return {"metrics": metrics, "sentiment": "not_applicable", "sentiment_evidence": []}
    text = body.replace("不看好", "看空")
    signals = {label: [word for word in words if word in text] for label, words in _SENTIMENT.items()}
    positive, negative = signals["positive"], signals["negative"]
    ambiguous = re.search(r"[？?]|(?:并非|不太|未必|不再)(?:看好|看涨|看空|看跌)|呵呵|笑死", text)
    label = "uncertain" if ambiguous or bool(positive) == bool(negative) else ("positive" if positive else "negative")
    return {"metrics": [], "sentiment": label, "sentiment_evidence": positive + negative}


class _Images(HTMLParser):
    """Collect <img> sources; with `container`, only those inside <div id=container> (article body)."""

    def __init__(self, container=None):
        super().__init__(convert_charrefs=True)
        self.container = container
        self.active = container is None
        self.depth = 0
        self.urls = []

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if not self.active:
            if tag == "div" and fields.get("id") == self.container:
                self.active, self.depth = True, 1
            return
        if tag == "div":
            self.depth += 1
        elif tag == "img":
            src = fields.get("src") or fields.get("data-src") or fields.get("data-original")
            if src:
                self.urls.append(src)

    def handle_endtag(self, tag):
        if self.container and self.active and tag == "div":
            self.depth -= 1
            if self.depth <= 0:
                self.active = False


# Site chrome (QR codes, ads, tracking pixels, icons) is not article imagery.
_CHROME_HOST = re.compile(r"g\d\.dfcfw\.com|np-metadata\.eastmoney\.com|[\w.-]*gravatar\.com")
_CHROME_PATH = re.compile(r"(?:^|[/_.-])(?:icon|logo|avatar|emoji|qrcode|qr|sprite|pixel|spacer|blank|loading)(?:[/_.-]|$)|\.(?:gif|svg|ico)$", re.I)
_DIMENSIONS = re.compile(r"[_-]w?(\d{2,4})[xh](\d{2,4})\.", re.I)


def clean_images(urls, base="", limit=6):
    """Keep only plausible, public http(s) article images; upgrade to https and drop duplicates."""
    kept = []
    for src in urls:
        src = html.unescape(str(src or "")).strip()
        if not src or src.startswith("data:"):
            continue
        url = urljoin(base, src) if base else ("https:" + src if src.startswith("//") else src)
        parts = urlsplit(url)
        host = parts.hostname or ""
        if (parts.scheme not in {"http", "https"} or "." not in host or parts.username or parts.password
                or re.fullmatch(r"[\d.]+", host) or _CHROME_HOST.fullmatch(host) or _CHROME_PATH.search(parts.path)):
            continue
        size = _DIMENSIONS.search(parts.path)
        if size and (int(size[1]) < 120 or int(size[2]) < 80 or int(size[1]) / int(size[2]) > 4):
            continue  # thumbnails and thin banners
        url = urlunsplit(("https", parts.netloc, parts.path, parts.query, ""))
        if url not in kept:
            kept.append(url)
        if len(kept) == limit:
            break
    return kept


def _images_from_html(raw, base, extra=()):
    parser = _Images()
    try:
        parser.feed(raw or "")
    except (AssertionError, ValueError):
        pass
    return clean_images([*extra, *parser.urls], base)


def _page_images(url):
    """Article images from the East Money original page (only its ContentBody, not the site chrome)."""
    page = canonical(url, r"[a-z]+\.eastmoney\.com", r"/a/\d{14,24}\.html")
    if not page:
        return []
    parser = _Images("ContentBody")
    parser.feed(download(page))
    return clean_images(parser.urls, page)


_PAGE_FAILED = {}


def _records(rows, kind, code, company):
    fingerprints = set()
    urls = set()
    for row in rows:
        title, raw, publisher, published, url, coverage = row[:6]
        extra = row[6] if len(row) > 6 else {}
        title = clean_text(title)[:280]
        body = "\n\n".join(part for part in clean_text(raw).split("\n\n") if not _NOISE_LINE.match(part))
        body = "\n\n".join(filter(None, (_NOISE_INLINE.sub("", part).strip() for part in body.split("\n\n"))))
        if not title or not body or _PROMO.search(body) or _NOTICE.search(title) or url in urls:
            continue
        if kind == "social" and not _social_relevant(code, company, title, body, coverage):
            continue
        fingerprint = _fingerprint(body)
        if fingerprint in fingerprints:
            continue
        fingerprints.add(fingerprint)
        urls.add(url)
        combined = title + " " + body
        if kind == "news":
            relevance = "direct" if code in combined or (company and company in combined) else "mention"
            if relevance == "direct" and code not in title and (not company or company not in title):
                relevance = "mention"
        elif kind == "policy":
            relevance = "macro"
        elif kind == "market":
            relevance = "market"
        elif kind == "blogger":
            relevance = "profile"
        else:
            relevance = "community"
        date = _DATE.fullmatch(str(published or "").strip())
        yield {
            "id": sha256(((kind + ":" if kind in {"juflow", "market", "blogger"} else "") + url).encode()).hexdigest()[:24], "kind": kind, "title": title,
            "publisher": clean_text(publisher)[:100], "url": url, "published_at": date[0] if date else None,
            "coverage": coverage, "relevance": relevance, "raw_text": raw, "clean_text": body,
            "verification": {"news": "single_source", "policy": "official_origin", "social": "user_opinion", "juflow": "single_source", "market": "single_source", "blogger": "single_source"}[kind],
            "engagement": int(extra.get("engagement", 0)), "mentions": list(extra.get("mentions", [])),
            "images": _images_from_html(raw, url, extra.get("images", ())), "images_page_checked": False,
            **analyze(kind, title, body),
        }


def _fingerprint(text):
    return sha256(re.sub(r"\s+", "", text).encode()).hexdigest()


def _database():
    default = Path(__file__).resolve().parents[3] / "data" / "offsite.sqlite3"
    path = Path(os.getenv("STOCKLENS_OFFSITE_DB", str(default)))
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=5)
    with db:
        db.execute("CREATE TABLE IF NOT EXISTS offsite_items (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS offsite_scans (key TEXT PRIMARY KEY, checked REAL NOT NULL, ids TEXT NOT NULL)")
        db.execute("""CREATE TABLE IF NOT EXISTS offsite_fingerprints (
            scope TEXT NOT NULL, fingerprint TEXT NOT NULL, item_id TEXT NOT NULL,
            PRIMARY KEY (scope, fingerprint)
        )""")
    return db


def _save_records(db, scope, records):
    ids = []
    inserted = 0
    for item in records:
        item_id = item["id"]
        if item["kind"] == "juflow":
            item_id = sha256((scope + item_id).encode()).hexdigest()[:24]
            item = {**item, "id": item_id}
        fingerprint = _fingerprint(item["clean_text"])
        db.execute("INSERT OR IGNORE INTO offsite_fingerprints VALUES (?, ?, ?)", (scope, fingerprint, item_id))
        existing_id = db.execute("SELECT item_id FROM offsite_fingerprints WHERE scope=? AND fingerprint=?",
                                 (scope, fingerprint)).fetchone()[0]
        ids.append(existing_id)
        if existing_id == item_id:
            payload = json.dumps(item, ensure_ascii=False)
            added = db.execute("INSERT OR IGNORE INTO offsite_items VALUES (?, ?)", (item_id, payload)).rowcount
            inserted += added
            if not added and item["kind"] == "social" and item["coverage"] == "post":
                db.execute("UPDATE offsite_items SET payload=? WHERE id=? AND json_extract(payload, '$.coverage')='excerpt'",
                           (payload, item_id))
            if not added and item.get("published_at"):
                # Self-heal rows stored earlier without a timestamp; never touches rows that already have one.
                db.execute("UPDATE offsite_items SET payload=json_set(payload, '$.published_at', ?) "
                           "WHERE id=? AND json_extract(payload, '$.published_at') IS NULL",
                           (item["published_at"], item_id))
    return list(dict.fromkeys(ids)), inserted


def _get_single(kind, code, keyword="", company="", refresh=False):
    if kind not in KINDS or not re.fullmatch(r"[0-9]{6}", code) or len(keyword) > 60:
        raise ValueError("请输入六位股票代码，关键词最多 60 字")
    keyword = keyword.strip()
    query = keyword if kind in {"news", "policy"} else ""
    settings = juflow.config() if kind == "juflow" else None
    scope = "juflow:" + sha256(repr((settings[0], settings[2])).encode()).hexdigest() if settings else kind
    key = json.dumps([scope, code, query.casefold()])
    with _LOCKS[int(code) % len(_LOCKS)], closing(_database()) as db:
        scan = db.execute("SELECT checked, ids FROM offsite_scans WHERE key=?", (key,)).fetchone()
        state = "cached"
        stats = None
        if scan is None or time() - scan[0] >= (REFRESH_MIN_AGE if refresh else TTL):
            try:
                if kind == "news":
                    rows = search_news(" ".join(part for part in (code, query) if part))
                elif kind == "policy":
                    rows = search_policy(query)
                elif kind == "social":
                    rows = search_social(code, company)
                else:
                    rows = juflow.fetch_articles(settings)
                    terms = (code, company) if not keyword else (keyword,)
                    rows = [row for row in rows if any(term and term.casefold() in (row[0] + " " + clean_text(row[1])).casefold() for term in terms)]
                records = list(_records(rows, kind, code, company))
                with db:
                    ids, inserted = _save_records(db, scope, records)
                    scan = (time(), json.dumps(ids))
                    db.execute("INSERT OR REPLACE INTO offsite_scans VALUES (?, ?, ?)", (key, *scan))
                stats = {"fetched": len(rows), "inserted": inserted, "skipped": len(rows) - inserted}
                state = "live"
            except _SOURCE_ERRORS:
                if scan is None:
                    raise OffsiteUnavailable("信源暂时不可用，请稍后重试") from None
                state = "stale"
        ids = json.loads(scan[1])
        records = []
        for item_id in ids:
            row = db.execute("SELECT payload FROM offsite_items WHERE id=?", (item_id,)).fetchone()
            if row is None:
                continue
            item = json.loads(row[0])
            if kind == "social" and not _social_relevant(code, company, item["title"], item["clean_text"], item["coverage"]):
                continue
            combined = (item["title"] + " " + item["clean_text"]).casefold()
            if keyword and keyword.casefold() not in combined:
                continue
            if kind in {"news", "juflow"}:
                item["relevance"] = "direct" if code in item["title"] or company and company in item["title"] else "mention"
            records.append(item)
        records.sort(key=lambda item: (
            bool(keyword and keyword.casefold() in item["title"].casefold()),
            item["relevance"] == "direct", item["published_at"] or "",
        ), reverse=True)
        return {"items": records, "status": state, "stats": stats,
                "checked_at": datetime.fromtimestamp(scan[0], timezone.utc).isoformat()}


def hot_score(item, keyword, code, company, now=None):
    """Simple explainable heat: title hits x5 + 72h freshness x3 + metrics + body substance."""
    terms = [keyword] if keyword else [code, company]
    title = item["title"].casefold()
    hits = sum(1 for term in terms if term and term.casefold() in title)
    age = float(HOT_WINDOW_HOURS)
    moment = None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            moment = datetime.strptime((item.get("published_at") or "").replace("T", " "), fmt)
            break
        except ValueError:
            continue
    if moment:
        beijing = now or datetime.now(timezone.utc).astimezone(timezone(timedelta(hours=8))).replace(tzinfo=None)
        age = max(0.0, (beijing - moment).total_seconds() / 3600)
    fresh = max(0.0, 1 - age / HOT_WINDOW_HOURS)
    substance = min(len(item["clean_text"]) / 500, 1)
    buzz = min(item.get("engagement", 0), 40) / 20 + min(len(item.get("mentions", [])), 2) * 0.5
    return round(hits * 5 + fresh * 3 + min(len(item["metrics"]), 3) * 0.5 + substance + buzz, 2)


def _aggregate_kinds():
    kinds = ["news", "social"]
    try:
        juflow.config()
        kinds.append("juflow")
    except juflow.JuFlowNotConfigured:
        pass
    return kinds


_AGG_POOL = ThreadPoolExecutor(max_workers=4)


def get_offsite(kind, code, keyword="", company="", refresh=False, sort="time"):
    """kind=all merges every configured stock-level source; sort=hot ranks by hot_score."""
    if sort not in SORTS:
        raise ValueError("排序方式只能是 time 或 hot")
    if kind == "all":
        if not re.fullmatch(r"[0-9]{6}", code) or len(keyword) > 60:
            raise ValueError("请输入六位股票代码，关键词最多 60 字")
        kinds = _aggregate_kinds()
        jobs = {name: _AGG_POOL.submit(_get_single, name, code, keyword, company, refresh) for name in kinds}
        parts, failed = [], []
        for name, job in jobs.items():
            try:
                parts.append(job.result())
            except (OffsiteUnavailable, *_SOURCE_ERRORS):
                failed.append(name)
        if not parts:
            raise OffsiteUnavailable("信源暂时不可用，请稍后重试")
        items = [item for part in parts for item in part["items"]]
        stats = [part["stats"] for part in parts if part["stats"]]
        data = {
            "items": items,
            "status": "stale" if failed or any(p["status"] == "stale" for p in parts) else
                      ("live" if any(p["status"] == "live" for p in parts) else "cached"),
            "stats": {key: sum(s[key] for s in stats) for key in ("fetched", "inserted", "skipped")} if stats else None,
            "checked_at": max(part["checked_at"] for part in parts),
            "sources": [part_kind for part_kind in kinds if part_kind not in failed],
            "failed_sources": failed,
        }
    else:
        data = _get_single(kind, code, keyword, company, refresh)
        data["sources"], data["failed_sources"] = [kind], []
    keyword = keyword.strip()
    for item in data["items"]:
        item["hot_score"] = hot_score(item, keyword, code, company)
    if sort == "hot":
        data["items"].sort(key=lambda item: (item["hot_score"], item["published_at"] or ""), reverse=True)
    else:
        data["items"].sort(key=lambda item: item["published_at"] or "", reverse=True)
    data["sort"] = sort
    data["auto_refresh"] = auto_refresh_state()
    return data


# --- scheduled polling (free-play B) -------------------------------------
_AUTO = {"interval_minutes": 0, "last_run": None, "last_result": None}


def auto_refresh_state():
    return dict(_AUTO)


def get_item(item_id):
    """One stored item (news/market/social/juflow) by id, for the news detail page; None if unknown."""
    if not re.fullmatch(r"[0-9a-f]{24}", item_id or ""):
        raise ValueError("资讯编号不正确")
    with closing(_database()) as db:
        row = db.execute("SELECT payload FROM offsite_items WHERE id=?", (item_id,)).fetchone()
        if not row:
            return None
        item = json.loads(row[0])
        changed = False
        if "images" not in item:  # stored before image support: recover from the saved raw text
            item["images"], changed = _images_from_html(item.get("raw_text"), item["url"]), True
        if not item["images"] and not item.get("images_page_checked") and time() - _PAGE_FAILED.get(item_id, 0) > 600:
            try:
                item["images"], item["images_page_checked"], changed = _page_images(item["url"]), True, True
            except _SOURCE_ERRORS:
                _PAGE_FAILED[item_id] = time()  # retry later instead of blocking every visit
        if changed:
            with db:
                db.execute("UPDATE offsite_items SET payload=? WHERE id=?", (json.dumps(item, ensure_ascii=False), item_id))
        item["related"] = _related(db, item)
    return item


def _related(db, item, limit=5):
    codes = [m["code"] for m in item.get("mentions", [])]
    if codes:
        marks = ",".join("?" * len(codes))
        rows = db.execute(
            f"SELECT payload FROM offsite_items WHERE id<>? AND EXISTS (SELECT 1 FROM json_each(payload, '$.mentions') "
            f"WHERE json_extract(value, '$.code') IN ({marks})) ORDER BY json_extract(payload, '$.published_at') DESC LIMIT ?",
            (item["id"], *codes, limit)).fetchall()
    else:
        rows = db.execute(
            "SELECT payload FROM offsite_items WHERE id<>? AND json_extract(payload, '$.publisher')=? "
            "ORDER BY json_extract(payload, '$.published_at') DESC LIMIT ?", (item["id"], item["publisher"], limit)).fetchall()
    return [{key: related.get(key) for key in ("id", "kind", "title", "publisher", "published_at")}
            for related in map(json.loads, (row[0] for row in rows))]


def refresh_watchlist(stocks, kinds=("news", "social"), log=print):
    """Poll every watchlist stock once; used by the background thread and by tests."""
    summary = {}
    for code, name in stocks.items():
        for kind in kinds:
            try:
                result = _get_single(kind, code, "", name, refresh=True)
            except (OffsiteUnavailable, *_SOURCE_ERRORS) as exc:
                log(f"[auto-fetch] {code} {kind} failed: {exc}")
                continue
            stats = result["stats"] or {"fetched": 0, "inserted": 0, "skipped": 0}
            summary[f"{code}:{kind}"] = stats
            _AUTO["last_run"] = datetime.now(timezone.utc).isoformat()
            _AUTO["last_result"] = summary
            log(f"[auto-fetch] {code} {kind} status={result['status']} fetched={stats['fetched']} "
                f"inserted={stats['inserted']} skipped={stats['skipped']}")
    return summary


def start_auto_refresh(stocks, interval_minutes=5, log=print, extra_jobs=()):
    """Start a daemon thread; interval_minutes <= 0 disables it."""
    import threading
    if interval_minutes <= 0:
        return None
    _AUTO["interval_minutes"] = interval_minutes
    stop = threading.Event()

    def loop():
        while not stop.is_set():
            try:
                refresh_watchlist(stocks, log=log)
                for job in extra_jobs:
                    job(log)
            except Exception as exc:  # never let the poller die
                log(f"[auto-fetch] unexpected error: {exc}")
            stop.wait(interval_minutes * 60)

    thread = threading.Thread(target=loop, name="offsite-auto-refresh", daemon=True)
    thread.start()
    thread.stop = stop.set
    return thread
