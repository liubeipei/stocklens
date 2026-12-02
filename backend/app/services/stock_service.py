from typing import Any

from app.repositories.mock_repository import MockRepository
from app.services import series


class StockNotFound(Exception):
    pass


class InvalidPeriod(Exception):
    pass


class StockService:
    periods = {"5d", "day", "week", "month", *series.PERIODS}

    def __init__(self, repository: MockRepository) -> None:
        self.repository = repository

    def _stock(self, code: str) -> dict[str, Any]:
        stock = self.repository.get(code)
        if not stock:
            raise StockNotFound(code)
        return stock

    def search(self, query: str) -> list[dict[str, Any]]:
        q = query.strip().lower()
        if not q:
            return []
        matches = [s for s in self.repository.all() if q in s["code"] or q in s["name"].lower()]
        return [self.summary(item) for item in matches[:8]]

    @staticmethod
    def summary(stock: dict[str, Any]) -> dict[str, Any]:
        previous = stock["previous_close"]
        change = round(stock["price"] - previous, 2)
        return {"code": stock["code"], "name": stock["name"], "exchange": stock["exchange"], "price": stock["price"], "change_percent": round(change / previous * 100, 2)}

    def quote(self, code: str) -> dict[str, Any]:
        stock = self._stock(code)
        previous = stock["previous_close"]
        change = round(stock["price"] - previous, 2)
        keys = ("code", "name", "exchange", "currency", "as_of", "price", "previous_close", "open", "high", "low", "volume", "turnover_amount")
        result = {key: stock.get(key) for key in keys}
        result.update(change=change, change_percent=round(change / previous * 100, 2), market_cap=None, turnover_rate=None, pe_ttm=None, **series.extras(stock))
        return result

    def history(self, code: str, period: str) -> dict[str, Any]:
        if period not in self.periods:
            raise InvalidPeriod(period)
        stock = self._stock(code)
        if period in series.PERIODS:
            detail = series.history(stock, period)
            return {"code": code, "period": period, "timezone": "Asia/Shanghai", "currency": stock["currency"],
                    "adjustment": "none", **detail}
        rows = stock["history"][-5:] if period == "5d" else stock["history"]
        if period in {"week", "month"}:
            size = 5 if period == "week" else 20
            rows = [self._aggregate(rows[i:i + size]) for i in range(0, len(rows), size)]
        points = [dict(zip(("date", "open", "high", "low", "close", "volume"), row)) for row in rows]
        return {"code": code, "period": period, "timezone": "Asia/Shanghai", "currency": stock["currency"], "adjustment": "none", "points": points}

    @staticmethod
    def _aggregate(rows: list[list[Any]]) -> list[Any]:
        return [rows[-1][0], rows[0][1], max(row[2] for row in rows), min(row[3] for row in rows), rows[-1][4], sum(row[5] for row in rows)]

    def sparklines(self, codes: list[str]) -> list[dict[str, Any]]:
        return [series.sparkline(self._stock(code)) for code in codes]

    def profile(self, code: str) -> dict[str, Any]:
        stock = self._stock(code)
        keys = ("code", "name", "industry", "description", "founded_at", "headquarters")
        return {key: stock.get(key) for key in keys}

    def news(self, code: str, content_type: str) -> list[dict[str, Any]]:
        stock = self._stock(code)
        items = stock["news"]
        return items if content_type == "all" else [item for item in items if item["content_type"] == content_type]

    def events(self, code: str) -> list[dict[str, Any]]:
        return self._stock(code)["events"]

    def related(self, code: str) -> list[dict[str, Any]]:
        stock = self._stock(code)
        return [self.summary(item) for related_code in stock["related"] if (item := self.repository.get(related_code))]

