import { findStock, missingStock, ok } from '@/lib/server-data';

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stock = findStock(code);
  if (!stock) return missingStock();
  const type = new URL(request.url).searchParams.get('type') ?? 'all';
  return ok(type === 'all' ? stock.news : stock.news.filter((item) => item.content_type === type));
}
