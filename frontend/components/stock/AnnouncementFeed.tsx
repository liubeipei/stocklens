'use client';

import { useEffect, useState } from 'react';

type Announcement = {
  id: string;
  company: string;
  stock_code: string;
  title: string;
  published_at: string;
};
type Feed = {
  source_name: string;
  status: 'live' | 'cached' | 'partial' | 'stale';
  checked_at: string;
  items: Announcement[];
};

const labels = {
  live: '已同步最新公告',
  cached: '已读取本地记录',
  partial: '部分公告正文暂未获取',
  stale: '信源暂不可用，显示已保存记录',
};

export default function AnnouncementFeed({ code, api }: { code: string; api: string }) {
  const [input, setInput] = useState('');
  const [lookup, setLookup] = useState({ code, keyword: '', revision: 0 });
  const [feed, setFeed] = useState<Feed | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timer = window.setTimeout(() => controller.abort(), 20000);
    const params = new URLSearchParams({ code: lookup.code, q: lookup.keyword });
    async function load() {
      setLoading(true);
      setError('');
      setFeed(null);
      try {
        const response = await fetch(`${api}/api/announcements?${params}`, { signal: controller.signal });
        const body = await response.json() as { success: boolean; data?: Feed; error?: { message?: string } };
        if (!response.ok || !body.success || !body.data) throw new Error(body.error?.message || '公告服务暂不可用');
        if (active) setFeed(body.data);
      } catch (cause) {
        if (active) {
          const message = cause instanceof Error && cause.name !== 'SyntaxError' && cause.name !== 'AbortError'
            ? cause.message : '暂时无法加载公告，请重试';
          setError(message);
        }
      } finally {
        window.clearTimeout(timer);
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [api, lookup]);

  return <section className="announcement-feed" aria-labelledby="announcement-title">
    <header className="announcement-heading">
      <div><h2 id="announcement-title">上市公司公告</h2><p>东方财富 · 真实信源</p></div>
      <span>查询股票 {lookup.code}</span>
    </header>
    <form className="announcement-search" onSubmit={(event) => {
      event.preventDefault();
      const value = input.trim();
      setLookup((last) => /^\d{6}$/.test(value)
        ? { code: value, keyword: '', revision: last.revision + 1 }
        : { ...last, keyword: value, revision: last.revision + 1 });
    }}>
      <label><span className="sr-only">股票代码或公告关键词</span><input value={input} maxLength={80} onChange={(event) => setInput(event.target.value)} placeholder="输入股票代码或关键词，如：回购"/></label>
      <button type="submit">查询公告</button>
    </form>
    <p className="announcement-help">输入六位代码可切换股票；输入关键词可筛选当前股票已采集的公告标题和正文。</p>
    {loading && <p className="announcement-status" role="status">正在获取并清洗公告…</p>}
    {error && <p className="announcement-status" role="alert">{error} <button type="button" onClick={() => setLookup((last) => ({ ...last, revision: last.revision + 1 }))}>重试</button></p>}
    {feed && <>
      <p className="announcement-status" role="status">
        {labels[feed.status]} · {feed.items.length} 条 · {new Date(feed.checked_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
      </p>
      {!feed.items.length && <p className="announcement-help">{lookup.keyword ? '没有匹配的公告，试试其他关键词。' : '暂未获取到该股票的公告。'}</p>}
      <ul className="announcement-list">
        {feed.items.map((item) => <li key={item.id}>
          <a className="announcement-row" href={`/announcements/${item.stock_code}/${item.id}`}>
            <span><strong>{item.title}</strong><small>{item.company} {item.stock_code} · {item.published_at}</small></span>
            <span aria-hidden="true">查看详情</span>
          </a>
        </li>)}
      </ul>
    </>}
  </section>;
}
