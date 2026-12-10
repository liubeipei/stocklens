'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Bell, CandlestickChart, ChartNoAxesCombined, Menu, Plus, Search, Settings2, Sparkles, Users, X } from 'lucide-react';
import BloggerBoard, { BloggerSidebar } from './BloggerBoard';
import MarketAnalysis from './MarketAnalysis';
import MarketBoard from './MarketBoard';
import NewsDetail from './NewsDetail';
import OffsiteFeed, { type StockNewsClue } from './OffsiteFeed';
import Sparkline from './Sparkline';

type Profile = {
  code: string; name: string; exchange: string; industry?: string; description?: string; founded_at?: string;
  headquarters?: string; office_address?: string; listed_at?: string; full_name?: string;
  source?: 'akshare' | 'directory' | 'mock';
};
type StockIdentity = { code: string; name: string; exchange: string };
type WatchQuote = {
  name: string; as_of: string; status: 'live' | 'cached' | 'stale'; reference: number | null; closes: number[];
};
type Event = { id: string; title: string; summary: string; published_at: string; event_type: string };
type ApiResult<T> = { success: boolean; data?: T; error?: { message: string } };
type Route = { name: 'market' } | { name: 'bloggers'; person?: string }
  | { name: 'technical'; code: string } | { name: 'news'; id: string };

const DEFAULT_WATCHLIST = ['300059', '300750', '600519', '000001', '002594'];
const WATCHLIST_KEY = 'stocklens.watchlist.v1';
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? '').replace(/\/$/, '');
const EXCHANGES: Record<string, string> = { SSE: '上交所', SZSE: '深交所', BSE: '北交所' };
const INTRO_PREVIEW_LENGTH = 96;

function parseRoute(): Route {
  const hash = window.location.hash;
  const stock = /^#\/stock\/(\d{6})$/.exec(hash);
  if (stock) return { name: 'technical', code: stock[1] };
  const analysis = /^#\/analysis\/(\d{6})$/.exec(hash);
  if (analysis) return { name: 'technical', code: analysis[1] };
  const news = /^#\/news\/([0-9a-f]{24})$/.exec(hash);
  if (news) return { name: 'news', id: news[1] };
  const blogger = /^#bloggers(?:\/([a-z0-9-]{1,40}))?$/.exec(hash);
  if (blogger) return { name: 'bloggers', person: blogger[1] };
  return hash === '#news' ? { name: 'market' } : { name: 'technical', code: DEFAULT_WATCHLIST[0] };
}
const analysisHref = (code: string) => '#/analysis/' + code;

async function request<T>(path: string, signal?: AbortSignal, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetch(`${API}${path}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
    const body = await response.json().catch(() => null) as ApiResult<T> | null;
    if (!response.ok || !body?.success || body.data === undefined) throw new Error(body?.error?.message ?? '行情服务返回异常');
    return body.data;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}

const formatPrice = (value?: number | null) => value == null ? '—' : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;

function CompanyIntro({ profile, loading }: { profile: Profile | null; loading: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const descriptionId = useId();
  const description = profile?.description || profile?.full_name || (loading ? '读取中…' : '暂无公司简介');
  const characters = Array.from(description);
  const canExpand = characters.length > INTRO_PREVIEW_LENGTH;
  const metadata = [
    { label: '所属行业', value: profile?.industry },
    { label: '交易所', value: profile?.exchange && (EXCHANGES[profile.exchange] ?? profile.exchange) },
    { label: '成立时间', value: profile?.founded_at },
    { label: '上市日期', value: profile?.listed_at },
    { label: '办公地址', value: profile?.office_address, wide: true },
    { label: '总部', value: profile?.headquarters, wide: true },
  ].filter(({ value }) => value);

  return <section>
    <div className="section-title"><h2>公司简介</h2>{profile && <span className="demo-chip">
      {profile.source === 'akshare' ? '巨潮资讯 · AKShare' : profile.source === 'directory' ? '证券目录' : '演示'}
    </span>}</div>
    <p id={descriptionId} className="company-description">{canExpand && !expanded ? `${characters.slice(0, INTRO_PREVIEW_LENGTH).join('').trimEnd()}…` : description}</p>
    {canExpand && <button type="button" className="company-description-toggle" aria-expanded={expanded} aria-controls={descriptionId}
      onClick={() => setExpanded((value) => !value)}>{expanded ? '收起简介' : '展开简介'}</button>}
    {metadata.length > 0 && <dl className="company-meta">
      {metadata.map(({ label, value, wide }) => <div className={wide ? 'company-meta-wide' : undefined} key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
  </section>;
}

export default function StockWorkspace() {
  const [route, setRoute] = useState<Route>({ name: 'technical', code: DEFAULT_WATCHLIST[0] });
  const [query, setQuery] = useState('');
  const [searchResult, setSearchResult] = useState<{ term: string; items: StockIdentity[]; error?: string } | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [stockContext, setStockContext] = useState<{
    code: string; profile: Profile | null; events: Event[]; related: StockIdentity[];
  } | null>(null);
  const [newsClues, setNewsClues] = useState<{ code: string; items: StockNewsClue[] } | null>(null);
  const [watchlist, setWatchlist] = useState(DEFAULT_WATCHLIST);
  const [watchQuotes, setWatchQuotes] = useState<Partial<Record<string, WatchQuote>>>({});
  const [watchLoading, setWatchLoading] = useState(true);
  const [inputError, setInputError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const searchTerm = query.normalize('NFKC').trim();
  const search = searchResult?.term === searchTerm ? searchResult : null;
  const suggestions = search?.items ?? [];

  const go = (hash: string) => { window.location.hash = hash; setSidebarOpen(false); };

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(WATCHLIST_KEY) ?? 'null');
      if (Array.isArray(saved)) setWatchlist([...new Set(saved.filter((item): item is string => typeof item === 'string' && /^\d{6}$/.test(item)))].slice(0, 10));
    } catch { /* use defaults */ }
  }, []);

  useEffect(() => {
    if (!searchTerm) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request<StockIdentity[]>(`/api/stocks/search?q=${encodeURIComponent(searchTerm)}`, controller.signal)
        .then((items) => { if (!controller.signal.aborted) setSearchResult({ term: searchTerm, items }); })
        .catch(() => { if (!controller.signal.aborted) setSearchResult({ term: searchTerm, items: [], error: '搜索暂不可用，请重试' }); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [searchTerm]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      const results = await Promise.all(watchlist.map(async (code) => {
        try {
          const data = await request<Omit<WatchQuote, 'closes'> & { points: { close: number }[] }>(
            '/api/stocks/' + code + '/market?period=minute', controller.signal, 18000);
          const step = Math.max(1, Math.floor(data.points.length / 48));
          const closes = data.points.filter((_, index) => index % step === 0 || index === data.points.length - 1)
            .map((point) => point.close);
          return [code, { name: data.name, as_of: data.as_of, status: data.status, reference: data.reference, closes }] as const;
        } catch { return [code, null] as const; }
      }));
      if (controller.signal.aborted) return;
      setWatchQuotes((previous) => {
        const next: Partial<Record<string, WatchQuote>> = {};
        for (const [code, data] of results) {
          const old = previous[code];
          if (data?.closes.length) next[code] = data;
          else if (old) next[code] = { ...old, status: 'stale' };
        }
        return next;
      });
      setWatchLoading(false);
      if (watchlist.length) timer = window.setTimeout(() => void refresh(), 30000);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [watchlist]);

  useEffect(() => {
    const sync = () => setRoute(parseRoute());
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const detailCode = route.name === 'technical' ? route.code : null;
  const saveNewsClues = useCallback((items: StockNewsClue[]) => {
    if (detailCode) setNewsClues({ code: detailCode, items });
  }, [detailCode]);
  useEffect(() => { window.scrollTo(0, 0); }, [route]);

  useEffect(() => {
    if (!detailCode) return;
    const controller = new AbortController();
    const path = '/api/stocks/' + detailCode;
    Promise.all([
      request<Profile>(path + '/profile', controller.signal).catch(() => null),
      request<Event[]>(path + '/events', controller.signal).catch(() => []),
      request<StockIdentity[]>(path + '/related', controller.signal).catch(() => []),
    ]).then(([profile, events, related]) => {
      if (!controller.signal.aborted) setStockContext({ code: detailCode, profile, events, related });
    });
    return () => controller.abort();
  }, [detailCode]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const value = searchTerm;
    const directCode = /^\d{6}$/.test(value) ? value : suggestions[0]?.code;
    if (!directCode) { setInputError(value ? '请输入六位股票代码，或从搜索建议中选择' : '请输入股票代码或名称'); return; }
    setInputError(''); setQuery(''); setShowSuggestions(false); go(analysisHref(directCode));
  };

  const activeCode = detailCode ?? DEFAULT_WATCHLIST[0];
  const toggleWatch = () => {
    const next = watchlist.includes(activeCode) ? watchlist.filter((item) => item !== activeCode) : [...watchlist, activeCode].slice(-10);
    setWatchlist(next); localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
  };

  const view = route.name;
  const context = stockContext?.code === detailCode ? stockContext : null;
  const watched = watchlist.includes(activeCode);
  const known = useMemo(() => Object.fromEntries(Object.entries(watchQuotes).flatMap(([item, data]) => data ? [[item, data.name] as const] : [])), [watchQuotes]);

  const watchRows = watchlist.length ? watchlist.map((item) => {
    const data = watchQuotes[item];
    const price = data?.closes.at(-1);
    const percent = price != null && data?.reference ? (price - data.reference) / data.reference * 100 : null;
    const tone = percent == null || !percent ? 'neutral' : percent < 0 ? 'down' : 'up';
    return <button key={item} className={`watch-row ${route.name === 'technical' && route.code === item ? 'selected' : ''}`}
      title={data ? '腾讯行情 · ' + data.as_of + (data.status === 'stale' ? ' · 上次行情' : '') : '打开实时行情'}
      onClick={() => go(analysisHref(item))}>
      <span className="watch-id"><b>{data?.name ?? item}</b><small>{data ? item + ' · ' + data.as_of.slice(5) + (data.status === 'stale' ? ' · 旧' : '') : watchLoading ? '加载行情中' : '行情暂不可用'}</small></span>
      {data?.reference ? <Sparkline closes={data.closes} reference={data.reference}/> : <span className="spark-placeholder"/>}
      <span className="watch-price"><b>{formatPrice(price)}</b>
        <em className={`pill solid ${tone}`}>{percent == null ? '—' : `${signed(percent)}%`}</em></span>
    </button>;
  }) : <p className="empty-mini">暂无自选，可用上方按钮添加</p>;

  const topbar = <header className="topbar">
    <button className="mobile-menu" aria-label="打开自选列表" onClick={() => setSidebarOpen(true)}><Menu size={20}/></button>
    <a className="brand" href={analysisHref(activeCode)} aria-label="StockLens 股镜首页"><span className="brand-mark"><ChartNoAxesCombined size={18}/></span><b>StockLens</b><span>股镜</span></a>
    <form className="search-form" onSubmit={submitSearch}>
      <label className="search-box"><Search size={18}/><span className="sr-only">搜索股票</span><input value={query} maxLength={30} onChange={(event) => { setQuery(event.target.value); setShowSuggestions(true); setInputError(''); }} onFocus={() => setShowSuggestions(true)} placeholder="搜索沪深京 A 股代码或简称" aria-describedby="search-error" autoComplete="off"/><button type="submit">查询</button></label>
      {inputError && <p className="search-error" id="search-error" role="alert">{inputError}</p>}
      {showSuggestions && searchTerm && <div className="suggestions" aria-label="股票搜索结果">{suggestions.length ? suggestions.map((item) => <button key={item.code} type="button" onClick={() => { setQuery(''); setShowSuggestions(false); go(analysisHref(item.code)); }}><span><b>{item.name}</b><small>{item.code} · {EXCHANGES[item.exchange] ?? item.exchange}</small></span></button>) : <p role="status">{search?.error ?? (search ? '未找到匹配股票' : '正在搜索…')}</p>}</div>}
    </form>
    <div className="top-actions"><span className="data-status"><i/>行情来源 · 腾讯行情</span><button className="icon-button" aria-label="通知"><Bell size={19}/></button></div>
  </header>;

  return (
    <main className={'app-shell ' + (route.name === 'technical' ? 'market-view analysis-view' : view + '-view')}>
      {topbar}
      {sidebarOpen && <button className="sidebar-scrim" aria-label="关闭自选列表" onClick={() => setSidebarOpen(false)}/>}
      <aside className={`left-rail ${sidebarOpen ? 'open' : ''}`}>
        <button className="close-sidebar" aria-label="关闭自选列表" onClick={() => setSidebarOpen(false)}><X size={19}/></button>
        <nav aria-label="主导航">
          <a className={view === 'technical' ? 'active' : ''} href={analysisHref(activeCode)}><CandlestickChart size={19}/>实时行情</a>
          <a className={view === 'market' || view === 'news' ? 'active' : ''} href="#news"><ChartNoAxesCombined size={19}/>资讯舆情</a>
          <a className={view === 'bloggers' ? 'active' : ''} href="#bloggers"><Users size={19}/>订阅号</a>
          <a href="#ai" onClick={(event) => event.preventDefault()}><Sparkles size={19}/>AI 分析 <em>后续</em></a>
        </nav>
        <section id="watch" className="watchlist"><div className="section-label"><b>我的自选 <small>({watchlist.length})</small></b><button aria-label={watched ? '移出当前股票' : '添加当前股票'} onClick={toggleWatch}><Plus size={18}/></button></div>
          {watchRows}
        </section>
        <button className="settings"><Settings2 size={18}/>设置</button>
      </aside>

      {route.name === 'bloggers' && <section className="workspace" id="bloggers" aria-label="订阅号">
        <BloggerBoard key={route.person ?? 'all'} api={API} initialPerson={route.person}/>
        <footer>订阅号内容来自公开账号，仅供研究参考，不构成投资建议。</footer>
      </section>}

      {view === 'market' && <section className="workspace" id="news" aria-label="资讯舆情">
        <MarketBoard api={API} known={known} onOpenStock={(next) => go(analysisHref(next))}/>
        <footer>场外信息来自公开信源与 JuFlow 订阅，仅供研究参考，不构成投资建议。</footer>
      </section>}

      {view === 'news' && route.name === 'news' && <section className="workspace" aria-label="资讯详情">
        <NewsDetail key={route.id} id={route.id} api={API} known={known} onOpenStock={(next) => go(analysisHref(next))}/>
      </section>}

      {route.name === 'technical' && <>
        <section className="workspace stock-workspace" aria-label="实时行情工作区">
          <MarketAnalysis key={route.code} code={route.code} api={API} name={context?.profile?.name ?? known[route.code]}
            watched={watched} onToggleWatch={toggleWatch} newsClues={newsClues?.code === route.code ? newsClues.items : undefined}/>
        </section>
        <div className="workspace stock-offsite">
          <OffsiteFeed key={route.code} code={route.code} api={API} onStockNews={saveNewsClues}/>
          <footer>场外信息来自公开信源。个股资料中的演示内容已标注。</footer>
        </div>
        <aside className="right-rail" aria-label="个股资料与订阅号">
          <CompanyIntro key={route.code} profile={context?.profile ?? null} loading={!context}/>
          <BloggerSidebar api={API}/>
          <section>
            <div className="section-title"><h2>关键事件</h2><span className="demo-chip">演示</span></div>
            {context?.events.length ? <ol className="timeline">{context.events.map((item) => <li key={item.id}>
              <time>{item.published_at.slice(0, 10)}</time><b>{item.title}</b><p>{item.summary}</p>
            </li>)}</ol> : <div className="empty-mini">暂无关键事件</div>}
          </section>
          <section>
            <div className="section-title"><h2>相关个股</h2><span className="demo-chip">演示</span></div>
            {context?.related.length ? <div className="related-list">{context.related.map((item) => <a key={item.code} href={analysisHref(item.code)}>
              <span><b>{item.name}</b><small>{item.code}</small></span>
            </a>)}</div> : <div className="empty-mini">暂无关联股票</div>}
          </section>
        </aside>
      </>}
    </main>
  );
}
