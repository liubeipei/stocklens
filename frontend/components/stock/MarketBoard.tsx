'use client';

import { useEffect, useMemo, useState } from 'react';

type Mention = { code: string; name: string };
type Item = {
  id: string; title: string; publisher: string; url: string; published_at: string | null;
  coverage: 'excerpt' | 'body'; clean_text: string; raw_text: string; hot_score: number;
  engagement: number; mentions: Mention[]; metrics: { name: string; value: string; unit: string; evidence: string }[];
};
type Feed = {
  items: Item[]; checked_at: string; status: 'live' | 'cached' | 'stale'; sort: 'time' | 'hot';
  stats: { fetched: number; inserted: number; skipped: number } | null;
  sources: { name: string; count: number }[]; failed_sources: string[]; juflow_configured: boolean;
  auto_refresh?: { interval_minutes: number; last_run: string | null };
};
type Sort = 'time' | 'hot';

const snippet = (text: string) => { const line = text.split(/\n\n+/)[0].trim(); return line.length > 110 ? `${line.slice(0, 110)}…` : line; };

const clock = (iso: string, seconds = false) => new Date(iso).toLocaleTimeString('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}),
});

export default function MarketBoard({ api, known, onOpenStock }: {
  api: string; known: Record<string, string>; onOpenStock: (code: string) => void;
}) {
  const [sort, setSort] = useState<Sort>('time');
  const [value, setValue] = useState('');
  const [query, setQuery] = useState({ keyword: '', revision: 0, refresh: false });
  const [source, setSource] = useState('');
  const [shown, setShown] = useState(40);
  const [result, setResult] = useState<{ feed: Feed } | { error: string } | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    async function load(silent: boolean) {
      if (!silent) setResult(null);
      try {
        const params = new URLSearchParams({ q: query.keyword, sort });
        const response = await fetch(`${api}/api/hot?${params}`, {
          method: query.refresh && !silent ? 'POST' : 'GET', signal: controller.signal,
        });
        const body = await response.json() as { data?: Feed; error?: { message?: string } };
        if (!response.ok || !body.data) throw new Error(body.error?.message ?? '暂时无法获取热点资讯');
        if (active) setResult({ feed: body.data });
      } catch (error) {
        if (active && !silent) setResult({ error: error instanceof Error && !['AbortError', 'SyntaxError'].includes(error.name)
          ? error.message : '暂时无法获取热点资讯，请重试' });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load(false);
    // Re-read the stored board every minute so the background poller's new items show up.
    const timer = window.setInterval(() => void load(true), 60000);
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); window.clearInterval(timer); };
  }, [api, sort, query]);

  const feed = result && 'feed' in result ? result.feed : null;
  const items = useMemo(() => feed ? feed.items.filter((item) => !source || item.publisher === source) : [], [feed, source]);

  return <section className="announcement-feed offsite market-board" aria-labelledby="market-heading">
    <header className="announcement-heading">
      <div><h2 id="market-heading">资讯舆情 · 全市场热点</h2>
        <p>不限于自选股：财联社、同花顺、金十、第一财经（经 JuFlow 订阅）与东方财富 7×24 快讯</p></div>
      {feed && <span className={feed.juflow_configured ? 'market-chip on' : 'market-chip'}>
        {feed.juflow_configured ? 'JuFlow 已接入' : 'JuFlow 未配置'}</span>}
    </header>
    <div className="offsite-tabs" aria-label="排序方式">
      {([['time', '按时间'], ['hot', '按热度']] as const).map(([id, label]) => <button key={id} type="button"
        aria-pressed={sort === id} onClick={() => { if (id !== sort) { setResult(null); setSort(id); } }}>{label}</button>)}
    </div>
    <form className="announcement-search" onSubmit={(event) => {
      event.preventDefault();
      setResult(null); setShown(40);
      setQuery((previous) => ({ keyword: value.trim(), revision: previous.revision + 1, refresh: true }));
    }}>
      <label><span className="sr-only">搜索热点资讯</span><input value={value} maxLength={60}
        onChange={(event) => setValue(event.target.value)} placeholder="输入关键词或股票代码筛选，如：降准、宁德时代、600519"/></label>
      <button type="submit">立即抓取</button>
    </form>
    {!result && <p className="announcement-status" role="status">正在读取全市场热点…</p>}
    {result && 'error' in result && <p className="announcement-status" role="alert">{result.error} <button type="button"
      onClick={() => setQuery((previous) => ({ ...previous, revision: previous.revision + 1, refresh: true }))}>重试</button></p>}
    {feed && <>
      <p className="announcement-status" role="status">{feed.status === 'stale' ? '信源暂不可用，显示已保存记录' : feed.status === 'cached' ? '已读取已保存记录' : '同步完成'}
        {' · '}共 {items.length} 条 · {clock(feed.checked_at, true)}</p>
      {feed.stats && <p className="offsite-label">本次处理 {feed.stats.fetched} 条 · 新增 {feed.stats.inserted} 条 · 去重或过滤 {feed.stats.skipped} 条</p>}
      {feed.auto_refresh && feed.auto_refresh.interval_minutes > 0 && <p className="offsite-label">自动抓取：每 {feed.auto_refresh.interval_minutes} 分钟 · 上次自动更新 {feed.auto_refresh.last_run ? clock(feed.auto_refresh.last_run) : '等待首次运行'}</p>}
      {feed.failed_sources.length > 0 && <p className="announcement-status" role="alert">部分信源暂不可用：{feed.failed_sources.join('、')}</p>}
      {!feed.juflow_configured && <p className="announcement-help">尚未配置 JuFlow，当前只显示东方财富 7×24。配置方法见 README「JuFlow 订阅」。</p>}
      <div className="offsite-tabs hot-sources" aria-label="按来源筛选">
        <button type="button" aria-pressed={!source} onClick={() => { setSource(''); setShown(40); }}>全部来源</button>
        {feed.sources.map((entry) => <button key={entry.name} type="button" aria-pressed={source === entry.name}
          onClick={() => { setSource(source === entry.name ? '' : entry.name); setShown(40); }}>{entry.name} · {entry.count}</button>)}
      </div>
      {!items.length && <p className="announcement-help">当前范围没有匹配内容，可以更换关键词或来源。</p>}
      <ul className="announcement-list offsite-list">
        {items.slice(0, shown).map((item) => <li key={item.id}>
          <a className="news-link" href={`#/news/${item.id}`}>
            <strong>{item.title}</strong>
            <small><span className="offsite-badge">{item.publisher}</span>{item.published_at ?? '未提供时间'}
              {sort === 'hot' && ` · 热度 ${item.hot_score}`}{item.engagement > 0 && ` · 互动 ${item.engagement}`}</small>
            <span className="news-snippet">{snippet(item.clean_text)}</span>
          </a>
          {item.mentions.length > 0 && <span className="mention-row">{item.mentions.map((mention) => known[mention.code]
            ? <button key={mention.code} type="button" className="mention-chip" onClick={() => onOpenStock(mention.code)}>{known[mention.code]} {mention.code}</button>
            : <span key={mention.code} className="mention-chip plain">{mention.name || '相关'} {mention.code}</span>)}</span>}
        </li>)}
      </ul>
      {items.length > shown && <button type="button" className="show-more" onClick={() => setShown(shown + 40)}>显示更多（还有 {items.length - shown} 条）</button>}
    </>}
  </section>;
}
