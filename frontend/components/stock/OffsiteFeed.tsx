'use client';

import { useEffect, useState } from 'react';

const sources = {
  all: { label: '全部聚合', hint: '新闻 + 股吧 + JuFlow 订阅（已配置时）合并去重，可按时间或热度排序' },
  news: { label: '财经新闻', hint: '东方财富资讯检索 · 媒体摘要' },
  policy: { label: '国家政策', hint: '中国政府网 · 按政策标题筛选，默认显示财经相关政策' },
  social: { label: '社交讨论', hint: '东方财富股吧 · 公开帖子与部分可见评论' },
  juflow: { label: 'JuFlow 订阅', hint: '从配置的 JuFlow 订阅读取已抓取的文章' },
};
type Kind = keyof typeof sources;
type Metric = { name: string; value: string; unit: string; evidence: string };
type Item = {
  id: string; kind: Exclude<Kind, 'all'>; hot_score: number; title: string; publisher: string; url: string; published_at: string | null;
  coverage: 'excerpt' | 'body' | 'post' | 'reply'; clean_text: string; raw_text: string; metrics: Metric[];
  verification: 'single_source' | 'official_origin' | 'user_opinion';
  relevance: 'direct' | 'mention' | 'macro' | 'community';
  sentiment: 'positive' | 'negative' | 'uncertain' | 'not_applicable';
  sentiment_evidence: string[];
};
type Feed = {
  items: Item[]; checked_at: string; status: 'live' | 'cached' | 'stale';
  stats: { fetched: number; inserted: number; skipped: number } | null;
  sources: string[]; failed_sources: string[];
  auto_refresh?: { interval_minutes: number; last_run: string | null };
};
type Sort = 'time' | 'hot';
const kindBadge = { news: '新闻', policy: '政策', social: '股吧', juflow: 'JuFlow' };
const verification = { single_source: '单一来源 · 待交叉核验', official_origin: '政府网站原始来源', user_opinion: '用户观点 · 未核验' };
const relevance = { direct: '标题命中个股', mention: '检索相关', macro: '政策背景', community: '个股讨论区' };
const snippet = (text: string) => { const line = text.split(/\n\n+/)[0].trim(); return line.length > 110 ? `${line.slice(0, 110)}…` : line; };
const sentiment = { positive: '正向表达', negative: '负向表达', uncertain: '难判断', not_applicable: '未分析' };

export default function OffsiteFeed({ code, api }: { code: string; api: string }) {
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('time');
  const [value, setValue] = useState('');
  const [query, setQuery] = useState({ code, keyword: '', revision: 0, refresh: false });
  const [result, setResult] = useState<{ feed: Feed } | { error: string } | null>(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 22000);
    setResult(null);
    const params = new URLSearchParams({ kind, code: query.code, q: query.keyword, sort });
    async function load() {
      try {
        const response = await fetch(`${api}/api/offsite?${params}`, {
          method: query.refresh ? 'POST' : 'GET', signal: controller.signal,
        });
        const body = await response.json() as { data?: Feed; error?: { message?: string } };
        if (!response.ok || !body.data) throw new Error(body.error?.message ?? '暂时无法获取这类信息');
        if (active) setResult({ feed: body.data });
      } catch (error) {
        if (active) setResult({ error: error instanceof Error && !['AbortError', 'SyntaxError'].includes(error.name)
          ? error.message : '暂时无法获取这类信息，请重试' });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [api, kind, query, sort]);

  const feed = result && 'feed' in result ? result.feed : null;
  const count = (label: Item['sentiment']) => feed?.items.filter((item) => item.kind === 'social' && item.sentiment === label).length ?? 0;
  return <section className="announcement-feed offsite" aria-labelledby="offsite-heading">
    <header className="announcement-heading">
      <div><h2 id="offsite-heading">场外信息</h2><p>{sources[kind].hint}</p></div>
      <span>{kind === 'policy' ? '全国政策' : `股票 ${query.code}`}</span>
    </header>
    <div className="offsite-tabs" aria-label="信源分类">
      {(Object.keys(sources) as Kind[]).map((id) => <button key={id} type="button"
        aria-pressed={kind === id} onClick={() => {
          if (id === kind) return;
          setResult(null);
          setKind(id);
          setQuery((previous) => ({ ...previous, refresh: false }));
        }}>{sources[id].label}</button>)}
    </div>
    <div className="offsite-tabs" aria-label="排序方式">
      {([['time', '按时间'], ['hot', '按热度']] as const).map(([id, label]) => <button key={id} type="button"
        aria-pressed={sort === id} onClick={() => { if (id !== sort) { setResult(null); setSort(id); } }}>{label}</button>)}
    </div>
    <form className="announcement-search" onSubmit={(event) => {
      event.preventDefault();
      const input = value.trim();
      setResult(null);
      setQuery((previous) => /^\d{6}$/.test(input) && kind !== 'policy'
        ? { code: input, keyword: '', revision: previous.revision + 1, refresh: true }
        : { ...previous, keyword: input, revision: previous.revision + 1, refresh: true });
    }}>
      <label><span className="sr-only">搜索场外信息</span><input value={value} maxLength={60}
        onChange={(event) => setValue(event.target.value)} placeholder={kind === 'policy' ? '输入政策标题关键词，如：资本市场' : '输入股票代码或关键词'}/></label>
      <button type="submit">{kind === 'juflow' ? '同步订阅' : '立即抓取'}</button>
    </form>
    {!result && <p className="announcement-status" role="status">正在读取{sources[kind].label}…</p>}
    {result && 'error' in result && <p className="announcement-status" role="alert">{result.error} <button type="button"
      onClick={() => setQuery((previous) => ({ ...previous, revision: previous.revision + 1, refresh: true }))}>重试</button></p>}
    {feed && <>
      <p className="announcement-status" role="status">{feed.status === 'stale' ? '信源暂不可用，显示上次记录' : feed.status === 'cached' ? '已读取缓存' : '同步完成'}
        {' · '}{feed.items.length} 条 · {new Date(feed.checked_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</p>
      {feed.auto_refresh && feed.auto_refresh.interval_minutes > 0 && <p className="offsite-label">自动抓取：每 {feed.auto_refresh.interval_minutes} 分钟轮询自选股 · 上次自动更新 {feed.auto_refresh.last_run
        ? new Date(feed.auto_refresh.last_run).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit' }) : '等待首次运行'}</p>}
      {feed.failed_sources?.length > 0 && <p className="announcement-status" role="alert">部分信源暂不可用：{feed.failed_sources.map((id) => kindBadge[id as keyof typeof kindBadge] ?? id).join('、')}</p>}
      {feed.stats && <p className="offsite-label">本次处理 {feed.stats.fetched} 条 · 新增 {feed.stats.inserted} 条 · 去重或过滤 {feed.stats.skipped} 条</p>}
      {(kind === 'social' || kind === 'all') && feed.items.some((item) => item.kind === 'social') && <p className="offsite-sentiment">股吧样本 {feed.items.filter((item) => item.kind === 'social').length} 条 · 正向 {count('positive')} · 负向 {count('negative')} · 难判断 {count('uncertain')}<br/>规则识别帖子与评论中的表达，仅统计当前结果。</p>}
      {!feed.items.length && <p className="announcement-help">当前范围没有匹配内容，可以更换关键词。</p>}
      <ul className="announcement-list offsite-list">
        {feed.items.map((item) => <li key={item.id}>
          <a className="news-link" href={`#/news/${item.id}`}>
            <strong>{item.title}</strong>
            <small><span className="offsite-badge">{kindBadge[item.kind]}</span>{item.publisher} · {item.published_at ?? '未提供时间'} · {relevance[item.relevance]}{item.kind === 'social' && ` · ${sentiment[item.sentiment]}`}{sort === 'hot' && ` · 热度 ${item.hot_score}`}</small>
            <span className="news-snippet">{snippet(item.clean_text)}</span>
          </a>
        </li>)}
      </ul>
    </>}
  </section>;
}
