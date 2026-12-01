import { findStock, missingStock, ok } from '@/lib/server-data';

export async function GET(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const stock = findStock(code);
  if (!stock) return missingStock();
  return ok({ code, name: stock.name, industry: stock.industry, description: stock.description, founded_at: stock.founded_at, headquarters: stock.headquarters });
}
