import { findStock, missingStock, ok, quote } from '@/lib/server-data';

export async function GET(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stock = findStock(code);
  return stock ? ok(quote(stock)) : missingStock();
}
