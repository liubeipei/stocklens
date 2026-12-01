import json
from pathlib import Path
from typing import Any


class MockRepository:
    def __init__(self) -> None:
        path = Path(__file__).resolve().parents[1] / "mock" / "stocks.json"
        payload = json.loads(path.read_text(encoding="utf-8"))
        stocks = payload.get("stocks", [])
        self._stocks = {stock["code"]: stock for stock in stocks}
        if len(self._stocks) != len(stocks):
            raise ValueError("Mock 股票代码必须唯一")
        for stock in stocks:
            self._validate(stock)

    @staticmethod
    def _validate(stock: dict[str, Any]) -> None:
        last_date = ""
        for row in stock["history"]:
            date, open_, high, low, close, volume = row
            if date <= last_date or low > min(open_, close) or high < max(open_, close) or volume < 0:
                raise ValueError(f"{stock['code']} 历史数据不合法")
            last_date = date

    def all(self) -> list[dict[str, Any]]:
        return list(self._stocks.values())

    def get(self, code: str) -> dict[str, Any] | None:
        return self._stocks.get(code)

