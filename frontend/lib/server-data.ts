import payload from './stocks.json';

export type RawStock = (typeof payload.stocks)[number];
export type Period = '5d' | 'day' | 'week' | 'month';

const stocks = payload.stocks as RawStock[];

export function findStock(code: string) {
  return stocks.find((stock) => stock.code === code);
}

export function summary(stock: RawStock) {
  const change = Number((stock.price - stock.previous_close).toFixed(2));
  return { code: stock.code, name: stock.name, exchange: stock.exchange, price: stock.price, change_percent: Number((change / stock.previous_close * 100).toFixed(2)) };
}

export function quote(stock: RawStock) {
  const change = Number((stock.price - stock.previous_close).toFixed(2));
  return { code: stock.code, name: stock.name, exchange: stock.exchange, currency: stock.currency, as_of: stock.as_of, price: stock.price, previous_close: stock.previous_close, open: stock.open, high: stock.high, low: stock.low, volume: stock.volume, turnover_amount: stock.turnover_amount, change, change_percent: Number((change / stock.previous_close * 100).toFixed(2)), market_cap: null, turnover_rate: null, pe_ttm: null };
}

function aggregate(rows: RawStock['history']) {
  return [rows.at(-1)![0], rows[0][1], Math.max(...rows.map((row) => Number(row[2]))), Math.min(...rows.map((row) => Number(row[3]))), rows.at(-1)![4], rows.reduce((sum, row) => sum + Number(row[5]), 0)] as RawStock['history'][number];
}

export function history(stock: RawStock, period: Period) {
  let rows = period === '5d' ? stock.history.slice(-5) : stock.history;
  if (period === 'week' || period === 'month') {
    const size = period === 'week' ? 5 : 20;
    rows = Array.from({ length: Math.ceil(rows.length / size) }, (_, index) => aggregate(rows.slice(index * size, (index + 1) * size)));
  }
  return { code: stock.code, period, timezone: 'Asia/Shanghai', currency: stock.currency, adjustment: 'none', points: rows.map(([date, open, high, low, close, volume]) => ({ date, open, high, low, close, volume })) };
}

export const ok = (data: unknown) => Response.json({ success: true, source: 'mock', data });
export const failure = (status: number, code: string, message: string) => Response.json({ success: false, error: { code, message } }, { status });
export const missingStock = () => failure(404, 'STOCK_NOT_FOUND', '未找到该股票');

export function searchStocks(query: string) {
  const q = query.trim().toLowerCase();
  return q ? stocks.filter((stock) => stock.code.includes(q) || stock.name.toLowerCase().includes(q)).slice(0, 8).map(summary) : [];
}

export function relatedStocks(stock: RawStock) {
  return stock.related.flatMap((code) => {
    const item = findStock(code);
    return item ? [summary(item)] : [];
  });
}
