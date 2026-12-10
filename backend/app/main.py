import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.repositories.mock_repository import MockRepository
from app.routers.stocks import router as stocks_router
from app.services.announcements import AnnouncementUnavailable, get_announcement_detail, get_announcements
from app.services.envfile import load_env_file
from app.services.bloggers import get_blogger, list_bloggers
from app.services.hotfeed import get_hot, refresh_market
from app.services.offsite import OffsiteUnavailable, get_item, get_offsite, start_auto_refresh
from app.services.juflow import JuFlowNotConfigured
from app.services.stock_service import InvalidPeriod, StockNotFound, StockService
from app.services.stock_directory import stock_name

load_env_file()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Scheduled polling of the preset watchlist; STOCKLENS_AUTO_REFRESH_MINUTES=0 disables it.
    minutes = int(os.getenv("STOCKLENS_AUTO_REFRESH_MINUTES", "5"))
    watchlist = {stock["code"]: stock["name"] for stock in app.state.repository.all()}
    poller = start_auto_refresh(watchlist, minutes, extra_jobs=(lambda log: refresh_market(watchlist, log),))
    yield
    if poller:
        poller.stop()


app = FastAPI(title="StockLens Mock API", version="1.0.0", lifespan=lifespan)
origins = [item.strip() for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",") if item.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["*"])
app.state.repository = MockRepository()
app.state.service = StockService(app.state.repository)
app.include_router(stocks_router)


@app.get("/api/offsite")
@app.post("/api/offsite")
def offsite(request: Request, kind: str, code: str, q: str = "", sort: str = "time"):
    company = stock_name(code, (request.app.state.repository.get(code) or {}).get("name", ""))
    try:
        return {"success": True, "data": get_offsite(kind, code, q, company,
                                                    refresh=request.method == "POST", sort=sort)}
    except ValueError as exc:
        return error(400, "INVALID_REQUEST", str(exc))
    except (OffsiteUnavailable, JuFlowNotConfigured) as exc:
        return error(503, "SOURCE_UNAVAILABLE", str(exc))


@app.get("/api/hot")
@app.post("/api/hot")
def hot(request: Request, q: str = "", sort: str = "time"):
    names = {stock["code"]: stock["name"] for stock in request.app.state.repository.all()}
    try:
        return {"success": True, "data": get_hot(q, sort, refresh=request.method == "POST", names=names)}
    except ValueError as exc:
        return error(400, "INVALID_REQUEST", str(exc))
    except OffsiteUnavailable as exc:
        return error(503, "SOURCE_UNAVAILABLE", str(exc))


@app.get("/api/bloggers")
def bloggers():
    try:
        return {"success": True, "source": "juflow", "data": list_bloggers()}
    except ValueError as exc:
        return error(400, "INVALID_REQUEST", str(exc))


@app.get("/api/bloggers/{blogger_id}")
@app.post("/api/bloggers/{blogger_id}")
def blogger_detail(request: Request, blogger_id: str):
    try:
        return {"success": True, "source": "juflow", "data": get_blogger(blogger_id, refresh=request.method == "POST")}
    except KeyError:
        return error(404, "BLOGGER_NOT_FOUND", "未找到这位博主")
    except ValueError as exc:
        return error(400, "INVALID_REQUEST", str(exc))
    except (OffsiteUnavailable, JuFlowNotConfigured) as exc:
        return error(503, "SOURCE_UNAVAILABLE", str(exc))


@app.get("/api/news/{item_id}")
def news_detail(item_id: str):
    try:
        item = get_item(item_id)
    except ValueError as exc:
        return error(400, "INVALID_REQUEST", str(exc))
    if item is None:
        return error(404, "NEWS_NOT_FOUND", "未找到这条资讯，可能尚未抓取或已过期")
    return {"success": True, "source": "public", "data": item}


def error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"success": False, "error": {"code": code, "message": message}})


@app.exception_handler(StockNotFound)
def not_found(_: Request, __: StockNotFound):
    return error(404, "STOCK_NOT_FOUND", "未找到该股票")


@app.exception_handler(InvalidPeriod)
def invalid_period(_: Request, __: InvalidPeriod):
    return error(400, "INVALID_PERIOD", "无效的行情周期")


@app.exception_handler(HTTPException)
def http_error(_: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "HTTP_ERROR", "message": str(exc.detail)}
    return error(exc.status_code, detail.get("code", "HTTP_ERROR"), detail.get("message", "请求失败"))


@app.exception_handler(RequestValidationError)
def validation_error(_: Request, __: RequestValidationError):
    return error(400, "INVALID_REQUEST", "请求参数不正确")


@app.get("/api/health")
def health():
    return {"success": True, "source": "mock", "data": {"status": "ok"}}


@app.get("/api/announcements")
def announcements(code: str = Query(pattern=r"^[0-9]{6}$"), q: str = Query("", max_length=80)):
    try:
        return {"success": True, "source": "eastmoney", "data": get_announcements(code, q)}
    except AnnouncementUnavailable as exc:
        return error(503, "SOURCE_UNAVAILABLE", str(exc))


@app.get("/api/announcements/{code}/{article_id}")
def announcement_detail(code: str, article_id: str):
    try:
        record = get_announcement_detail(code, article_id)
    except ValueError as exc:
        return error(400, "INVALID_REQUEST", str(exc))
    except AnnouncementUnavailable as exc:
        return error(503, "SOURCE_UNAVAILABLE", str(exc))
    if record is None:
        return error(404, "ANNOUNCEMENT_NOT_FOUND", "未找到这条公告")
    return {"success": True, "source": "eastmoney", "data": record}

