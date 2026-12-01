import { failure, findStock, history, missingStock, ok, type Period } from '@/lib/server-data';

const periods = new Set<Period>(['5d', 'day', 'week', 'month']);

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stock = findStock(code);
  if (!stock) return missingStock();
  const period = (new URL(request.url).searchParams.get('period') ?? '5d') as Period;
  return periods.has(period) ? ok(history(stock, period)) : failure(400, 'INVALID_PERIOD', '无效的行情周期');
}
