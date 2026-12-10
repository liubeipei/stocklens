'use client';

import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';

const sources = { all: '全部', social: '讨论', news: '资讯', announcement: '公告', policy: '政策', juflow: '订阅' };
type Kind = keyof typeof sources;
type Item = {
  id: string; kind: Exclude<Kind, 'all'>; title: string; publisher: string; published_at: string | null; clean_text: string;
  hot_score?: number; href?: string; relevance?: 'direct' | 'mention' | 'macro' | 'community';
  sentiment?: 'positive' | 'negative' | 'uncertain' | 'not_applicable';
};
type Feed = {
  items: Item[]; checked_at: string; status: 'live' | 'cached' | 'stale' | 'partial';
  stats?: { fetched: number; inserted: number; skipped: number } | null;
  failed_sources?: string[];
  auto_refresh?: { interval_minutes: number; last_run: string | null };
};
type AnnouncementFeed = {
  checked_at: string; status: Feed['status']; source_name: string;
  items: { id: string; stock_code: string; title: string; published_at: string; clean_text: string }[];
};
type Sort = 'time' | 'hot';
export type StockNewsClue = { id: string; title: string; publisher: string; date: string };
const kindBadge = { news: '新闻', policy: '政策', social: '股吧', juflow: 'JuFlow', announcement: '公告' };
const statusLabel = { live: '同步完成', cached: '已读取缓存', stale: '信源暂不可用，显示上次记录', partial: '部分公告暂未获取' };
const relevance = { direct: '标题命中个股', mention: '检索相关', macro: '政策背景', community: '个股讨论区' };
const sentiment = { positive: '正向表达', negative: '负向表达', uncertain: '难判断', not_applicable: '未分析' };
const snippet = (text: string) => { const line = text.split(/\n\n+/)[0].trim(); return line.length > 110 ? `${line.slice(0, 110)}…` : line; };

export default function OffsiteFeed({ code, api, onStockNews }: {
  code: string; api: string; onStockNews: (items: StockNewsClue[]) => void;
}) {
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('time');
  const [value, setValue] = useState('');
  const [query, setQuery] = useState({ code, keyword: '', revision: 0, refresh: false });
  const [result, setResult] = useState<{ feed: Feed } | { error: string } | null>(null);
  const announcements = kind === 'announcement';

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 22000);
    setResult(null);
    const params = new URLSearchParams({ code: query.code, q: query.keyword });
    if (!announcements) { params.set('kind', kind); params.set('sort', sort); }
    async function load() {
      try {
        const response = await fetch(`${api}/api/${announcements ? 'announcements' : 'offsite'}?${params}`, {
          method: query.refresh && !announcements ? 'POST' : 'GET', signal: controller.signal,
        });
        const body = await response.json() as { data?: Feed | AnnouncementFeed; error?: { message?: string } };
        if (!response.ok || !body.data) throw new Error(body.error?.message ?? '暂时无法获取这类信息');
        const feed: Feed = 'source_name' in body.data ? {
          status: body.data.status, checked_at: body.data.checked_at,
          items: body.data.items.map((item) => ({ ...item, kind: 'announcement', publisher: '东方财富', href: `/announcements/${item.stock_code}/${item.id}` })),
        } : body.data;
        if (active) {
          setResult({ feed });
          if (query.code === code && !query.keyword && kind === 'all' && sort === 'time') {
            onStockNews(feed.items.flatMap((item) =>
              item.published_at && (item.kind === 'news' || item.kind === 'juflow')
                ? [{ id: item.id, title: item.title, publisher: item.publisher, date: item.published_at.slice(0, 10) }]
                : []));
          }
        }
      } catch (error) {
        if (active) setResult({ error: error instanceof Error && !['AbortError', 'SyntaxError'].includes(error.name)
          ? error.message : '暂时无法获取这类信息，请重试' });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [api, announcements, code, kind, onStockNews, query, sort]);

  const feed = result && 'feed' in result ? result.feed : null;
  const count = (label: Item['sentiment']) => feed?.items.filter((item) => item.kind === 'social' && item.sentiment === label).length ?? 0;
  const refresh = () => setQuery((previous) => ({ ...previous, revision: previous.revision + 1, refresh: true }));
  return <section className="announcement-feed offsite stock-feed" aria-labelledby="offsite-heading">
    <header className="announcement-heading">
      <h2 id="offsite-heading">场外信息</h2>
      <span>{kind === 'policy' ? '全国政策' : `股票 ${query.code}`}</span>
    </header>
    <div className="stock-feed-tabs" role="group" aria-label="场外信息分类">
      {(Object.keys(sources) as Kind[]).map((id) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => {
        if (id === kind) return;
        setResult(null);
        setKind(id);
        setQuery((previous) => ({ ...previous, refresh: false }));
      }}>{sources[id]}</button>)}
    </div>
    <div className="stock-feed-tools">
      <div className="stock-feed-sort" role="group" aria-label="排序方式">
        <button type="button" aria-pressed={announcements || sort === 'time'} onClick={() => {
          if (!announcements && sort !== 'time') { setResult(null); setSort('time'); setQuery((previous) => ({ ...previous, refresh: false })); }
        }}>{announcements ? '最新公告' : '新帖'}</button>
        {!announcements && <button type="button" aria-pressed={sort === 'hot'} onClick={() => {
          if (sort !== 'hot') { setResult(null); setSort('hot'); setQuery((previous) => ({ ...previous, refresh: false })); }
        }}>热帖</button>}
      </div>
      <form className="stock-feed-search" role="search" onSubmit={(event) => {
        event.preventDefault();
        const input = value.trim();
        setResult(null);
        setQuery((previous) => /^\d{6}$/.test(input) && kind !== 'policy'
          ? { code: input, keyword: '', revision: previous.revision + 1, refresh: false }
          : { ...previous, keyword: input, revision: previous.revision + 1, refresh: false });
      }}>
        <input type="search" aria-label="搜索场外信息" value={value} maxLength={60} onChange={(event) => setValue(event.target.value)}
          placeholder={kind === 'policy' ? '搜索政策标题' : announcements ? '搜索该股票公告' : '搜索该股票相关信息'}/>
        <button type="submit" aria-label="搜索"><Search size={18}/></button>
      </form>
    </div>
    {!result && <p className="announcement-status" role="status">正在读取{kind === 'all' ? '场外信息' : sources[kind]}…</p>}
    {result && 'error' in result && <p className="announcement-status" role="alert">{result.error} <button type="button" onClick={refresh}>重试</button></p>}
    {feed && <>
      <div className="stock-feed-status">
        <p role="status">{statusLabel[feed.status]} · {feed.items.length} 条 · {new Date(feed.checked_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</p>
        <button type="button" onClick={refresh}>{announcements ? '刷新公告' : kind === 'juflow' ? '同步订阅' : '立即抓取'}</button>
      </div>
      {feed.failed_sources?.length ? <p className="announcement-status" role="alert">部分信源暂不可用：{feed.failed_sources.map((id) => kindBadge[id as keyof typeof kindBadge] ?? id).join('、')}</p> : null}
      {feed.stats && <p className="offsite-label">本次处理 {feed.stats.fetched} 条 · 新增 {feed.stats.inserted} 条 · 去重或过滤 {feed.stats.skipped} 条</p>}
      {!!feed.auto_refresh?.interval_minutes && <p className="offsite-label">自选股每 {feed.auto_refresh.interval_minutes} 分钟自动抓取{feed.auto_refresh.last_run && ` · 最近 ${new Date(feed.auto_refresh.last_run).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit' })}`}</p>}
      {(kind === 'social' || kind === 'all') && feed.items.some((item) => item.kind === 'social') && <p className="offsite-sentiment">股吧样本 {feed.items.filter((item) => item.kind === 'social').length} 条 · 正向 {count('positive')} · 负向 {count('negative')} · 难判断 {count('uncertain')}<br/>规则识别帖子与评论中的表达，仅统计当前结果。</p>}
      {!feed.items.length && <p className="announcement-help">当前范围没有匹配内容，可以更换关键词。</p>}
      <ul className="announcement-list offsite-list">
        {feed.items.map((item) => <li key={item.id}>
          <a className="news-link" href={item.href ?? `#/news/${item.id}`}>
            <strong>{item.title}</strong>
            <small><span className="offsite-badge">{kindBadge[item.kind]}</span>{item.publisher} · {item.published_at ?? '未提供时间'}{item.relevance && ` · ${relevance[item.relevance]}`}{item.kind === 'social' && item.sentiment && ` · ${sentiment[item.sentiment]}`}{sort === 'hot' && item.hot_score != null && ` · 热度 ${item.hot_score}`}</small>
            <span className="news-snippet">{snippet(item.clean_text)}</span>
          </a>
        </li>)}
      </ul>
    </>}
  </section>;
}
