'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Bell, Bookmark, Check, ChartNoAxesCombined, ChevronLeft, ChevronRight, LoaderCircle, Menu, Plus, Search, Settings2, Sparkles, Star, Users, X } from 'lucide-react';
import BloggerBoard from './BloggerBoard';
import MarketBoard from './MarketBoard';
import NewsDetail from './NewsDetail';
import OffsiteFeed from './OffsiteFeed';
import Sparkline from './Sparkline';
import StockChart, { type Period, type Point } from './StockChart';

type Quote = {
  code: string; name: string; exchange: string; currency: string; as_of: string; price: number; previous_close: number;
  change: number; change_percent: number; open: number; high: number; low: number; volume: number; turnover_amount: number;
  week52_high?: number; week52_low?: number; avg_volume?: number;
};
type History = { code: string; period: string; granularity: string; reference: number; points: Point[] };
type Profile = { code: string; name: string; industry: string; description: string; founded_at: string | null; headquarters: string | null };
type Summary = { code: string; name: string; exchange: string; price: number; change_percent: number };
type Spark = { code: string; previous_close: number; closes: number[] };
type Event = { id: string; title: string; summary: string; published_at: string; event_type: string };
type ApiResult<T> = { success: boolean; data?: T; error?: { message: string } };
type Route = { name: 'home' } | { name: 'market' } | { name: 'bloggers' } | { name: 'stock'; code: string } | { name: 'news'; id: string };

const DEFAULT_WATCHLIST = ['300059', '300750', '600519', '000001', '002594'];
const WATCHLIST_KEY = 'stocklens.watchlist.v1';
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? '').replace(/\/$/, '');
const EXCHANGES: Record<string, string> = { SSE: '上交所', SZSE: '深交所', BSE: '北交所' };

function parseRoute(): Route {
  const hash = window.location.hash;
  const stock = /^#\/stock\/(\d{6})$/.exec(hash);
  if (stock) return { name: 'stock', code: stock[1] };
  const news = /^#\/news\/([0-9a-f]{24})$/.exec(hash);
  if (news) return { name: 'news', id: news[1] };
  if (hash === '#bloggers') return { name: 'bloggers' };
  return hash === '#news' ? { name: 'market' } : { name: 'home' };
}
const detailHref = (code: string) => `#/stock/${code}`;

async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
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
const compact = (value?: number | null, unit = '') => value == null ? '—' : `${new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 }).format(value)}${unit}`;
const signed = (value: number, digits = 2) => `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;

/** Apple-Stocks style panel: headline price (follows the chart cursor), chart and key figures. */
function QuotePanel({ quote, history, period, loading, hover, onHover, onPeriod, children }: {
  quote: Quote; history: History | null; period: Period; loading: boolean;
  hover: { point: Point; } | null; onHover: (point: Point | null) => void; onPeriod: (period: Period) => void; children?: React.ReactNode;
}) {
  const points = history?.points ?? [];
  const reference = history?.reference ?? quote.previous_close;
  const current = hover?.point.close ?? points[points.length - 1]?.close ?? quote.price;
  const change = current - reference;
  const percent = reference ? (change / reference) * 100 : 0;
  const tone = change < 0 ? 'down' : change > 0 ? 'up' : 'neutral';
  const caption = hover ? hover.point.date : period === '1d' ? `收盘 · ${new Date(quote.as_of).toLocaleString('zh-CN', { hour12: false })}` : '所选区间涨跌';
  return <>
    <div className="panel-price">
      <p className={`price ${tone}`}>{formatPrice(current)}</p>
      <p className={`panel-change ${tone}`}>{signed(change)} <span className={`pill ${tone}`}>{signed(percent)}%</span></p>
      <p className="as-of">{caption}</p>
    </div>
    {children}
    <div className="chart-card">
      <StockChart points={points} reference={reference} granularity={history?.granularity ?? 'day'} period={period} loading={loading}
        onPeriod={onPeriod} onHover={(point) => onHover(point)}/>
      {loading && <LoaderCircle className="spin chart-spinner" size={18}/>}
    </div>
    <dl className="stats-grid">
      <div><dt>今日开盘价</dt><dd>{formatPrice(quote.open)}</dd></div><div><dt>52周最高价</dt><dd>{formatPrice(quote.week52_high)}</dd></div>
      <div><dt>今日最高价</dt><dd>{formatPrice(quote.high)}</dd></div><div><dt>52周最低价</dt><dd>{formatPrice(quote.week52_low)}</dd></div>
      <div><dt>今日最低价</dt><dd>{formatPrice(quote.low)}</dd></div><div><dt>昨收</dt><dd>{formatPrice(quote.previous_close)}</dd></div>
      <div><dt>成交量</dt><dd>{compact(quote.volume, '股')}</dd></div><div><dt>平均成交量</dt><dd>{compact(quote.avg_volume, '股')}</dd></div>
      <div><dt>成交额</dt><dd>{compact(quote.turnover_amount, '元')}</dd></div><div><dt>市盈率</dt><dd>—</dd></div>
      <div><dt>换手率</dt><dd>—</dd></div><div><dt>市值</dt><dd>—</dd></div>
    </dl>
  </>;
}

export default function StockWorkspace() {
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [code, setCode] = useState('300059');
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Summary[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [period, setPeriod] = useState<Period>('1d');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [hover, setHover] = useState<{ point: Point } | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [related, setRelated] = useState<Summary[]>([]);
  const [watchlist, setWatchlist] = useState(DEFAULT_WATCHLIST);
  const [watchQuotes, setWatchQuotes] = useState<Record<string, Summary>>({});
  const [sparks, setSparks] = useState<Record<string, Spark>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [inputError, setInputError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const requestRef = useRef<AbortController | null>(null);

  const go = (hash: string) => { window.location.hash = hash; setSidebarOpen(false); };

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(WATCHLIST_KEY) ?? 'null');
      if (Array.isArray(saved)) setWatchlist([...new Set(saved.filter((item): item is string => typeof item === 'string' && /^\d{6}$/.test(item)))].slice(0, 10));
    } catch { /* use defaults */ }
  }, []);

  useEffect(() => {
    if (!query.trim()) { setSuggestions([]); return; }
    const timer = window.setTimeout(() => {
      request<Summary[]>(`/api/stocks/search?q=${encodeURIComponent(query.trim())}`).then(setSuggestions).catch(() => setSuggestions([]));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    Promise.all(watchlist.map((item) => request<Quote>(`/api/stocks/${item}/quote`).then((q) => [item, { code: q.code, name: q.name, exchange: q.exchange, price: q.price, change_percent: q.change_percent }] as const).catch(() => null)))
      .then((items) => setWatchQuotes(Object.fromEntries(items.filter((item): item is NonNullable<typeof item> => item !== null))));
    if (watchlist.length) {
      request<Spark[]>(`/api/stocks/sparklines?codes=${watchlist.join(',')}`)
        .then((items) => setSparks(Object.fromEntries(items.map((item) => [item.code, item]))))
        .catch(() => setSparks({}));
    }
  }, [watchlist]);

  const loadStock = useCallback(async (nextCode: string, nextPeriod: Period) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true); setError(''); setShowSuggestions(false); setSidebarOpen(false);
    try {
      const [nextQuote, nextHistory, nextProfile, nextEvents, nextRelated] = await Promise.all([
        request<Quote>(`/api/stocks/${nextCode}/quote`, controller.signal),
        request<History>(`/api/stocks/${nextCode}/history?period=${nextPeriod}`, controller.signal),
        request<Profile>(`/api/stocks/${nextCode}/profile`, controller.signal),
        request<Event[]>(`/api/stocks/${nextCode}/events`, controller.signal),
        request<Summary[]>(`/api/stocks/${nextCode}/related`, controller.signal),
      ]);
      if (controller.signal.aborted || nextQuote.code !== nextCode || nextHistory.code !== nextCode) return;
      setQuote(nextQuote); setHistory(nextHistory); setProfile(nextProfile); setEvents(nextEvents); setRelated(nextRelated);
      setCode(nextCode); setPeriod(nextPeriod); setHover(null);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : '暂时无法连接行情服务');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  // Hash routing: #analysis (home) · #/stock/300059 (detail page) · #news (market board)
  useEffect(() => {
    const sync = () => setRoute(parseRoute());
    sync();
    window.addEventListener('hashchange', sync);
    return () => { window.removeEventListener('hashchange', sync); requestRef.current?.abort(); };
  }, []);

  const routeCode = route.name === 'stock' ? route.code : null;
  useEffect(() => {
    setHover(null);
    const first = routeCode ?? code;
    if (routeCode ? routeCode !== quote?.code : !quote) void loadStock(first, routeCode ? '1d' : period);
    if (routeCode) window.scrollTo(0, 0);
  }, [routeCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectPeriod = async (nextPeriod: Period) => {
    if (nextPeriod === period) return;
    setPeriod(nextPeriod); setLoading(true); setError(''); setHover(null);
    try {
      const next = await request<History>(`/api/stocks/${code}/history?period=${nextPeriod}`);
      if (next.code === code) setHistory(next);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '图表加载失败'); }
    finally { setLoading(false); }
  };

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const value = query.trim();
    const directCode = /^\d{6}$/.test(value) ? value : suggestions[0]?.code;
    if (!directCode) { setInputError(value ? '请输入六位股票代码，或从搜索建议中选择' : '请输入股票代码或名称'); return; }
    setInputError(''); setQuery(''); setShowSuggestions(false); go(detailHref(directCode));
  };

  const toggleWatch = () => {
    const next = watchlist.includes(code) ? watchlist.filter((item) => item !== code) : [...watchlist, code].slice(-10);
    setWatchlist(next); localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
  };

  const view = route.name === 'stock' ? 'detail' : route.name === 'market' ? 'market' : route.name === 'news' ? 'news' : route.name === 'bloggers' ? 'bloggers' : 'home';
  const ready = quote != null && (route.name !== 'stock' || quote.code === route.code);
  const watched = watchlist.includes(code);
  const subtitle = quote ? `${EXCHANGES[quote.exchange] ?? quote.exchange} · ${quote.currency === 'CNY' ? '人民币' : quote.currency} · 演示数据` : '';
  const known = useMemo(() => Object.fromEntries(Object.entries(watchQuotes).map(([item, data]) => [item, data.name])), [watchQuotes]);

  const watchRows = watchlist.length ? watchlist.map((item) => {
    const data = watchQuotes[item], spark = sparks[item];
    const tone = (data?.change_percent ?? 0) < 0 ? 'down' : 'up';
    return <button key={item} className={`watch-row ${view === 'home' && item === code ? 'selected' : ''}`}
      title="单击预览，双击打开详情页"
      onClick={() => { if (view !== 'home') go('#analysis'); void loadStock(item, '1d'); }}
      onDoubleClick={() => go(detailHref(item))}>
      <span className="watch-id"><b>{data?.name ?? '加载中'}</b><small>{item}</small></span>
      {spark ? <Sparkline closes={spark.closes} reference={spark.previous_close}/> : <span className="spark-placeholder"/>}
      <span className="watch-price"><b>{data ? formatPrice(data.price) : '—'}</b>
        <em className={`pill solid ${tone}`}>{data ? `${signed(data.change_percent)}%` : '—'}</em></span>
    </button>;
  }) : <p className="empty-mini">暂无自选，可在详情页添加</p>;

  const topbar = <header className="topbar">
    <button className="mobile-menu" aria-label="打开自选列表" onClick={() => setSidebarOpen(true)}><Menu size={20}/></button>
    <a className="brand" href="#analysis" aria-label="StockLens 股镜首页"><span className="brand-mark"><ChartNoAxesCombined size={18}/></span><b>StockLens</b><span>股镜</span></a>
    <form className="search-form" onSubmit={submitSearch}>
      <label className="search-box"><Search size={18}/><span className="sr-only">搜索股票</span><input value={query} onChange={(event) => { setQuery(event.target.value); setShowSuggestions(true); setInputError(''); }} onFocus={() => setShowSuggestions(true)} placeholder="搜索代码或名称，如：东方财富、300059" aria-describedby="search-error" autoComplete="off"/><button type="submit">查询</button></label>
      {inputError && <p className="search-error" id="search-error" role="alert">{inputError}</p>}
      {showSuggestions && query && <div className="suggestions" role="listbox">{suggestions.length ? suggestions.map((item) => <button key={item.code} type="button" onClick={() => { setQuery(''); setShowSuggestions(false); go(detailHref(item.code)); }}><span><b>{item.name}</b><small>{item.code} · {item.exchange}</small></span><span className={item.change_percent < 0 ? 'down' : 'up'}>{item.price.toFixed(2)}</span></button>) : <p>未找到匹配股票</p>}</div>}
    </form>
    <div className="top-actions"><span className="data-status"><i/>演示行情 · 非实时</span><button className="icon-button" aria-label="通知"><Bell size={19}/></button></div>
  </header>;

  return (
    <main className={`app-shell ${view}-view`}>
      {topbar}
      {sidebarOpen && <button className="sidebar-scrim" aria-label="关闭自选列表" onClick={() => setSidebarOpen(false)}/>}
      <aside className={`left-rail ${sidebarOpen ? 'open' : ''}`}>
        <button className="close-sidebar" aria-label="关闭自选列表" onClick={() => setSidebarOpen(false)}><X size={19}/></button>
        <nav aria-label="主导航"><a className={view === 'home' || view === 'detail' ? 'active' : ''} href="#analysis"><BarChart3 size={19}/>自选行情</a><a className={view === 'market' || view === 'news' ? 'active' : ''} href="#news"><ChartNoAxesCombined size={19}/>资讯舆情</a><a className={view === 'bloggers' ? 'active' : ''} href="#bloggers"><Users size={19}/>订阅号</a><a href="#ai" onClick={(event) => event.preventDefault()}><Sparkles size={19}/>AI 分析 <em>后续</em></a></nav>
        <section id="watch" className="watchlist"><div className="section-label"><b>我的自选 <small>({watchlist.length})</small></b><button aria-label="添加当前股票" onClick={toggleWatch}><Plus size={18}/></button></div>
          {watchRows}
        </section>
        <button className="settings"><Settings2 size={18}/>设置</button>
      </aside>

      {view === 'bloggers' && <section className="workspace" id="bloggers" aria-label="订阅号">
        <BloggerBoard api={API}/>
        <footer>订阅号内容来自公开账号，仅供研究参考，不构成投资建议。</footer>
      </section>}

      {view === 'market' && <section className="workspace" id="news" aria-label="资讯舆情">
        <MarketBoard api={API} known={known} onOpenStock={(next) => go(detailHref(next))}/>
        <footer>场外信息来自公开信源与 JuFlow 订阅，仅供研究参考，不构成投资建议。</footer>
      </section>}

      {view === 'news' && route.name === 'news' && <section className="workspace" aria-label="资讯详情">
        <NewsDetail key={route.id} id={route.id} api={API} known={known} onOpenStock={(next) => go(detailHref(next))}/>
      </section>}

      {view === 'home' && <section className="workspace" id="analysis" aria-busy={loading}>
        {error && <div className="status-banner" role="alert"><span><b>暂时无法加载行情</b><small>{error}</small></span><button onClick={() => loadStock(code, period)}>重试</button></div>}
        {quote ? <div className="home-panel">
          <div className="panel-title">
            <div><h1>{quote.name} <span>{quote.code}</span></h1><p className="subtitle">{subtitle}</p></div>
            <a className="detail-button" href={detailHref(quote.code)}>查看详情<ChevronRight size={17}/></a>
          </div>
          <QuotePanel quote={quote} history={history} period={period} loading={loading} hover={hover}
            onHover={(point) => setHover(point ? { point } : null)} onPeriod={selectPeriod}/>
          <p className="panel-hint">单击左侧股票预览走势；点击「查看详情」或双击股票，打开该股的独立详情页（公司简介、关键事件、场外信息）。</p>
        </div> : !error && <div className="empty-state"><LoaderCircle className="spin" size={20}/> 正在加载行情…</div>}
        <footer>行情使用演示数据，非实时行情。1天以外的周期为演示序列；场外信息来自公开信源，仅供研究参考。</footer>
      </section>}

      {view === 'detail' && <>
        <section className="workspace" id="analysis" aria-busy={loading}>
          <a className="back-link" href="#analysis"><ChevronLeft size={18}/>返回自选行情</a>
          {error && <div className="status-banner" role="alert"><span><b>暂时无法加载行情</b><small>{error}</small></span><button onClick={() => route.name === 'stock' && loadStock(route.code, '1d')}>重试</button></div>}
          {ready && quote ? <>
            <div className="panel-title"><div>
              <div className="title-row"><h1>{quote.name} <span>{quote.code}</span></h1>
                <button className={watched ? 'watch-toggle watched' : 'watch-toggle'} onClick={toggleWatch} aria-label={watched ? '移出自选' : '加入自选'}><Star size={18} fill={watched ? 'currentColor' : 'none'}/>{watched ? '已自选' : '自选'}</button></div>
              <p className="subtitle">{subtitle}{profile?.industry ? ` · ${profile.industry}` : ''}</p>
            </div></div>
            <QuotePanel quote={quote} history={history} period={period} loading={loading} hover={hover}
              onHover={(point) => setHover(point ? { point } : null)} onPeriod={selectPeriod}/>
            <div id="stock-offsite"><OffsiteFeed key={quote.code} code={quote.code} api={API}/></div>
          </> : !error && <div className="empty-state"><LoaderCircle className="spin" size={20}/> 正在加载 {route.name === 'stock' ? route.code : ''}…</div>}
          <footer>行情和侧栏事件使用演示数据。场外信息来自公开信源，仅供研究参考。</footer>
        </section>
        <aside className="right-rail">
          <section><div className="section-title"><h2>公司简介</h2><span className="demo-chip">演示</span></div><p>{ready ? profile?.description ?? '暂无公司简介' : '加载中…'}</p><dl className="company-meta"><div><dt>所属行业</dt><dd>{ready ? profile?.industry ?? '—' : '—'}</dd></div><div><dt>交易所</dt><dd>{ready ? EXCHANGES[quote?.exchange ?? ''] ?? quote?.exchange ?? '—' : '—'}</dd></div><div><dt>成立时间</dt><dd>{ready ? profile?.founded_at ?? '—' : '—'}</dd></div><div><dt>总部</dt><dd>{ready ? profile?.headquarters ?? '—' : '—'}</dd></div></dl></section>
          <section><div className="section-title"><h2>关键事件</h2><span className="demo-chip">演示</span></div>{ready && events.length ? <ol className="timeline">{events.map((item) => <li key={item.id}><time>{item.published_at.slice(0, 10)}</time><b>{item.title}</b><p>{item.summary}</p></li>)}</ol> : <div className="empty-mini">暂无关键事件</div>}</section>
          <section><div className="section-title"><h2>相关个股</h2><span className="demo-chip">演示</span></div>{ready && related.length ? <div className="related-list">{related.map((item) => <a key={item.code} href={detailHref(item.code)}><span><b>{item.name}</b><small>{item.code}</small></span><strong>{formatPrice(item.price)}</strong><em className={item.change_percent < 0 ? 'down' : 'up'}>{signed(item.change_percent)}%</em></a>)}</div> : <div className="empty-mini">暂无关联股票</div>}</section>
          <section className="ai-card" id="ai"><Sparkles size={22}/><h2>AI 分析</h2><span>后续开放</span><p>后续将连接多模态舆情与走势研究能力；当前不生成预测、目标价或因果结论。</p><div className="ai-features"><small><Check size={13}/>舆情研判</small><small><Check size={13}/>财报解析</small><small><Check size={13}/>信息贡献</small></div></section>
        </aside>
      </>}
    </main>
  );
}
