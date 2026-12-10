import re

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

from ..services.market_quotes import QuoteNotFound, QuoteUnavailable, get_market_quote
from ..services.market_research import get_market_research
from ..services.stock_directory import company_profile, search_stocks

router = APIRouter(prefix="/api/stocks", tags=["stocks"])


def ok(data):
    return {"success": True, "source": "mock", "data": data}


def valid_code(code: str) -> None:
    if not re.fullmatch(r"[0-9]{6}", code):
        from fastapi import HTTPException
        raise HTTPException(status_code=400, detail={"code": "INVALID_CODE", "message": "请输入六位股票代码"})


@router.get("/search")
def search(request: Request, q: str = Query(min_length=1, max_length=30)):
    return {"success": True, "source": "directory", "data": search_stocks(q, request.app.state.repository.all())}


@router.get("/sparklines")
def sparklines(request: Request, codes: str = Query(max_length=120)):
    items = [code for code in codes.split(",") if code][:12]
    for code in items:
        valid_code(code)
    return ok(request.app.state.service.sparklines(items))


@router.get("/{code}/quote")
def quote(request: Request, code: str):
    valid_code(code)
    return ok(request.app.state.service.quote(code))


@router.get("/{code}/history")
def history(request: Request, code: str, period: str = "5d"):
    valid_code(code)
    return ok(request.app.state.service.history(code, period))


@router.get("/{code}/market")
def market(code: str, period: str = "day", refresh: bool = False, adjust: str = "raw"):
    try:
        return {"success": True, "source": "tencent", "data": get_market_quote(code, period, refresh=refresh, adjust=adjust)}
    except ValueError as exc:
        return JSONResponse({"success": False, "error": {"code": "INVALID_REQUEST", "message": str(exc)}}, 400)
    except QuoteNotFound as exc:
        return JSONResponse({"success": False, "error": {"code": "STOCK_NOT_FOUND", "message": str(exc)}}, 404)
    except QuoteUnavailable as exc:
        return JSONResponse({"success": False, "error": {"code": "QUOTE_UNAVAILABLE", "message": str(exc)}}, 503)


@router.get("/{code}/profile")
def profile(request: Request, code: str):
    valid_code(code)
    data = company_profile(code, request.app.state.repository.get(code))
    if data is None:
        return JSONResponse({"success": False, "error": {"code": "STOCK_NOT_FOUND", "message": "暂无该股票资料"}}, 404)
    return {"success": True, "source": data["source"], "data": data}


@router.get("/{code}/market-research")
def market_research(code: str, sector: str = "auto"):
    try:
        return {"success": True, "source": "market", "data": get_market_research(code, sector)}
    except ValueError as exc:
        return JSONResponse({"success": False, "error": {"code": "INVALID_REQUEST", "message": str(exc)}}, 400)


@router.get("/{code}/news")
def news(request: Request, code: str, type: str = "all"):
    valid_code(code)
    if type not in {"all", "news", "announcement", "discussion", "report"}:
        from fastapi import HTTPException
        raise HTTPException(status_code=400, detail={"code": "INVALID_NEWS_TYPE", "message": "无效的资讯分类"})
    return ok(request.app.state.service.news(code, type))


@router.get("/{code}/events")
def events(request: Request, code: str):
    valid_code(code)
    return ok(request.app.state.service.events(code))


@router.get("/{code}/related")
def related(request: Request, code: str):
    valid_code(code)
    return ok(request.app.state.service.related(code))

