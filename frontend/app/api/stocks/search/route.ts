import { ok, searchStocks } from '@/lib/server-data';

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  return ok(searchStocks(q));
}
