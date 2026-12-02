'use client';

import { useEffect, useState } from 'react';

type Detail = {
  title: string;
  company: string;
  stock_code: string;
  published_at: string;
  source_name: string;
  clean_text: string;
  url: string;
  pdf_url: string | null;
  pages: number;
};
type Result = { detail: Detail } | { error: string };

const api = (process.env.NEXT_PUBLIC_API_BASE_URL ?? '').replace(/\/$/, '');

export default function AnnouncementDetail({ code, articleId }: { code: string; articleId: string }) {
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setResult(null);
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    async function load() {
      try {
        const response = await fetch(
          `${api}/api/announcements/${encodeURIComponent(code)}/${encodeURIComponent(articleId)}`,
          { signal: controller.signal },
        );
        const body = await response.json() as { data?: Detail; error?: { message?: string } };
        if (!response.ok || !body.data) throw new Error(body.error?.message ?? '暂时无法加载公告详情');
        if (active) setResult({ detail: body.data });
      } catch (cause) {
        if (active) setResult({ error: cause instanceof Error && !['AbortError', 'SyntaxError'].includes(cause.name)
          ? cause.message : '暂时无法加载公告详情' });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [code, articleId]);

  return <main className="announcement-page">
    <a className="announcement-back" href="/#news">返回公告列表</a>
    {!result && <p role="status">正在加载公告详情…</p>}
    {result && 'error' in result && <p role="alert">{result.error}</p>}
    {result && 'detail' in result && <article>
      <header>
        <p className="announcement-source">{result.detail.source_name}</p>
        <h1>{result.detail.title}</h1>
        <p className="announcement-meta">{result.detail.company} {result.detail.stock_code} · <time dateTime={result.detail.published_at}>{result.detail.published_at}</time></p>
      </header>
      {result.detail.pages > 1 && <p className="announcement-note">当前展示第 1 页，共 {result.detail.pages} 页。完整公告请阅读原始 PDF。</p>}
      <div className="announcement-body">
        {result.detail.clean_text.split(/\n\n+/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
      <footer>
        <a href={result.detail.url} target="_blank" rel="noreferrer">来源页面</a>
        {result.detail.pdf_url && <a href={result.detail.pdf_url} target="_blank" rel="noreferrer">原始 PDF</a>}
      </footer>
    </article>}
  </main>;
}
