import os

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.repositories.mock_repository import MockRepository
from app.routers.stocks import router as stocks_router
from app.services.stock_service import InvalidPeriod, StockNotFound, StockService

app = FastAPI(title="StockLens Mock API", version="1.0.0")
origins = [item.strip() for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",") if item.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET"], allow_headers=["*"])
app.state.service = StockService(MockRepository())
app.include_router(stocks_router)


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

