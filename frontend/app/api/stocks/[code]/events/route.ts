import { findStock, missingStock, ok } from '@/lib/server-data';

export async function GET(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stock = findStock(code);
  return stock ? ok(stock.events) : missingStock();
}
