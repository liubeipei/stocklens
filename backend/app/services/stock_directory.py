"""Searchable A-share directory and company profiles backed by AKShare."""

from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import json
import logging
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from threading import Lock, Thread
from time import time
from unicodedata import normalize

from .announcements import clean_text
from .market_quotes import MARKETS, _market
from .offsite import download

LOG = logging.getLogger(__name__)
DIRECTORY_URL = "https://static.cninfo.com.cn/new/data/szse_stock.json"
EXCHANGE = {"sh": "SSE", "sz": "SZSE", "bj": "BSE"}
REFRESH_INTERVAL = 86400
_lock = Lock()
_company_lock = Lock()
_catalog = None
_next_refresh = 0.0
_PROFILE_ADMIN = re.compile(r"验资(?:复核|报告)?|出资方式|注册号|统一社会信用代码|企业法人营业执照|折股|折为股份|发起人协议|创立大会")
_PROFILE_BUSINESS = re.compile(r"主营业务|主要业务|主要产品|主要从事|业务涵盖|业务包括|专注于|致力于")


def _cache_path():
    root = Path(__file__).resolve().parents[2]
    default = (root.parent if root.name == "backend" else root) / "data" / "stock_directory.json"
    return Path(os.getenv("STOCKLENS_STOCK_DIRECTORY", str(default)))


def _text(value):
    text = "" if value is None else str(value).strip()
    return None if text.lower() in {"", "-", "nan", "nat", "none", "<na>"} else text


@lru_cache(maxsize=1)
def _akshare():
    import akshare
    from akshare.utils.context import set_timeout

    set_timeout((4, 6))
    return akshare


def _read_market(fetch, params, code_key, name_key, exchange):
    if hasattr(fetch, "cache_clear"):
        fetch.cache_clear()
    rows = {}
    for record in fetch(**params).to_dict("records"):
        code = str(record.get(code_key, "")).zfill(6)
        name = _text(record.get(name_key))
        if name and MARKETS.fullmatch(code) and EXCHANGE[_market(code)] == exchange:
            rows[code] = {"code": code, "name": name, "exchange": exchange,
                          "industry": _text(record.get("所属行业")),
                          "listed_at": _text(record.get("上市日期") or record.get("A股上市日期"))}
    if not rows:
        raise ValueError("交易所目录为空")
    return rows


def _backup_directory():
    rows = {}
    for item in json.loads(download(DIRECTORY_URL))["stockList"]:
        code = str(item.get("code", ""))
        name = _text(item.get("zwjc"))
        if item.get("category") == "A股" and name and MARKETS.fullmatch(code):
            rows[code] = {"code": code, "name": name, "exchange": EXCHANGE[_market(code)],
                          "pinyin": _text(item.get("pinyin"))}
    return rows


def _refresh(previous):
    global _catalog, _next_refresh
    rows = dict(previous)
    exchange_count = 0
    try:
        rows.update({code: {**rows.get(code, {}), **item} for code, item in _backup_directory().items()})
        if rows:
            with _lock:
                _catalog = dict(rows)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        LOG.warning("巨潮证券目录暂不可用：%s", type(exc).__name__)
    try:
        ak = _akshare()
        sources = [
            (ak.stock_info_sh_name_code, {"symbol": "主板A股"}, "证券代码", "证券简称", "SSE"),
            (ak.stock_info_sh_name_code, {"symbol": "科创板"}, "证券代码", "证券简称", "SSE"),
            (ak.stock_info_sz_name_code, {"symbol": "A股列表"}, "A股代码", "A股简称", "SZSE"),
            (ak.stock_info_bj_name_code, {}, "证券代码", "证券简称", "BSE"),
        ]
        with ThreadPoolExecutor(max_workers=4) as pool:
            for result in [pool.submit(_read_market, *source) for source in sources]:
                try:
                    exchange_rows = result.result()
                except Exception as exc:
                    LOG.warning("AKShare 交易所目录暂不可用：%s", type(exc).__name__)
                    continue
                for code, item in exchange_rows.items():
                    rows[code] = {**rows.get(code, {}), **item}
                exchange_count += 1
    except Exception as exc:
        LOG.warning("AKShare 暂不可用，使用已有证券目录：%s", type(exc).__name__)

    try:
        if rows:
            path = _cache_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temp:
                temp_path = Path(temp.name)
                try:
                    json.dump(rows, temp, ensure_ascii=False)
                    temp.close()
                    temp_path.replace(path)
                finally:
                    temp_path.unlink(missing_ok=True)
    except OSError as exc:
        LOG.warning("证券目录未写入磁盘缓存：%s", type(exc).__name__)
    finally:
        with _lock:
            _catalog = rows
            _next_refresh = time() + (REFRESH_INTERVAL if exchange_count == 4 else 3600 if rows else 300)
    return rows


def catalog():
    global _catalog, _next_refresh
    with _lock:
        if _catalog is None:
            path = _cache_path()
            try:
                _catalog = json.loads(path.read_text(encoding="utf-8"))
                _next_refresh = path.stat().st_mtime + REFRESH_INTERVAL
            except (OSError, ValueError):
                _catalog = {}
        if time() >= _next_refresh:
            _next_refresh = float("inf")
            Thread(target=_refresh, args=(_catalog,), daemon=True).start()
        return _catalog


def search_stocks(query, fallback):
    term = normalize("NFKC", query).strip().casefold()
    if not term:
        return []
    rows = {**{item["code"]: item for item in fallback}, **catalog()}
    matches = []
    for code, item in rows.items():
        name = item["name"].casefold()
        pinyin = item.get("pinyin") or ""
        if any(term in value for value in (code, name, pinyin)):
            rank = 0 if term in (code, name) else 1 if any(value.startswith(term) for value in (code, name, pinyin)) else 2
            matches.append((rank, code, item))
    return [{key: item[key] for key in ("code", "name", "exchange")}
            for _, _, item in sorted(matches)[:8]]


def stock_name(code, fallback=""):
    return catalog().get(code, {}).get("name") or fallback


def _company_description(record):
    def sentences(field):
        value = clean_text(_text(record.get(field)) or "")
        value = re.sub(r"^\s*(?:主营业务|机构简介)\s*[：:]\s*", "", value)
        unique = {}
        for part in re.split(r"(?<=[。！？；])|\n+", value):
            part = part.strip()
            key = re.sub(r"\s+", "", part).rstrip("。！？；.!?;")
            if any(char.isalnum() for char in key) and not _PROFILE_ADMIN.search(part):
                unique.setdefault(key, part)
        return list(unique.values())

    parts = sentences("主营业务")
    if not parts:
        parts = sentences("机构简介")
        parts = [part for part in parts if _PROFILE_BUSINESS.search(part)] or parts
    return "".join(part if part.endswith(tuple("。！？；.!?;")) else part + "。" for part in parts) or None


@lru_cache(maxsize=512)
def _company(code, _hour):
    try:
        # AKShare uses MiniRacer here, which can crash on concurrent first use on macOS.
        with _company_lock:
            records = _akshare().stock_profile_cninfo(symbol=code).to_dict("records")
        record = next((item for item in records if str(item.get("A股代码", "")).zfill(6) == code), None)
        if record:
            return {"name": _text(record.get("A股简称")), "full_name": _text(record.get("公司名称")),
                    "industry": _text(record.get("所属行业")), "description": _company_description(record),
                    "founded_at": _text(record.get("成立日期")), "listed_at": _text(record.get("上市日期")),
                    "office_address": _text(record.get("办公地址")), "source": "akshare"}
    except Exception as exc:
        LOG.warning("AKShare 公司资料暂不可用（%s）：%s", code, type(exc).__name__)
    return {}


def company_profile(code, fallback=None):
    identity = catalog().get(code)
    if not identity:
        if fallback:
            return {**{key: fallback.get(key) for key in
                       ("code", "name", "exchange", "industry", "description", "founded_at", "headquarters")},
                    "source": "mock"}
        return None
    company = {key: value for key, value in _company(code, int(time() // 3600)).items() if value is not None}
    return {**{key: identity.get(key) for key in ("code", "name", "exchange", "industry", "listed_at")},
            "source": "directory", **company}


if __name__ == "__main__":
    try:
        previous = json.loads(_cache_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        previous = {}
    print(f"可检索的 A 股目录：{len(_refresh(previous))} 只")
