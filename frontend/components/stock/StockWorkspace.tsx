'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Bell, Bookmark, Check, ChartNoAxesCombined, ChevronRight, Expand, LoaderCircle, Menu, Plus, Search, Settings2, Sparkles, Star, X } from 'lucide-react';

type Quote = { code: string; name: string; exchange: string; currency: string; as_of: string; price: number; previous_close: number; change: number; change_percent: number; open: number; high: number; low: number; volume: number; turnover_amount: number };
type Point = { date: string; open: number; high: number; low: number; close: number; volume: number };
type Profile = { code: string; name: string; industry: string; description: string; founded_at: string | null; headquarters: string | null };
type Summary = { code: string; name: string; exchange: string; price: number; change_percent: number };
type News = { id: string; content_type: string; title: string; summary: string; source_name: string; published_at: string };
type Event = { id: string; title: string; summary: string; published_at: string; event_type: string };
type ApiResult<T> = { success: boolean; data?: T; error?: { message: string } };
type Period = '5d' | 'day' | 'week' | 'month';

const DEFAULT_WATCHLIST = ['300059', '300750', '600519', '000001', '002594'];
const WATCHLIST_KEY = 'stocklens.watchlist.v1';
const API = (process.env.NEXT_PUBLIC_API_BASE_URL ?? '').replace(/\/$/, '');
const periodLabels: Array<[Period, string]> = [['5d', '5日'], ['day', '日K'], ['week', '周K'], ['month', '月K']];
const newsTabs = [['all', '全部'], ['news', '资讯'], ['announcement', '公告'], ['discussion', '讨论'], ['report', '财报']];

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

const formatPrice = (value?: number) => value == null ? '—' : value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatDate = (value: string) => new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' }).format(new Date(`${value}T00:00:00+08:00`));
const compact = (value?: number, unit = '') => value == null ? '—' : `${new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 }).format(value)}${unit}`;

function FinancialChart({ data }: { data: Array<Point & { label: string }> }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const width = 840, height = 330, left = 54, right = 18, top = 20, priceBottom = 240, volumeTop = 260, bottom = 310;
  const closes = data.map((item) => item.close);
  const min = Math.min(...closes), max = Math.max(...closes), spread = Math.max(max - min, 0.1);
  const maxVolume = Math.max(...data.map((item) => item.volume), 1);
  const x = (index: number) => left + index * ((width - left - right) / Math.max(data.length - 1, 1));
  const y = (value: number) => top + (max + spread * .16 - value) / (spread * 1.32) * (priceBottom - top);
  const line = data.map((item, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(item.close).toFixed(1)}`).join(' ');
  const area = `${line} L${x(data.length - 1)},${priceBottom} L${x(0)},${priceBottom} Z`;
  const active = hovered == null ? null : data[hovered];
  const activeX = hovered == null ? 0 : x(hovered);
  const activeY = active ? y(active.close) : 0;

  return <div className="financial-chart">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="股票历史价格和成交量图表" onPointerLeave={() => setHovered(null)}>
      <defs><linearGradient id="priceGradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3478d4" stopOpacity=".2"/><stop offset="1" stopColor="#3478d4" stopOpacity="0"/></linearGradient></defs>
      {[0, .33, .66, 1].map((ratio) => { const gy = top + ratio * (priceBottom - top); const value = max + spread * .16 - ratio * spread * 1.32; return <g key={ratio}><line x1={left} x2={width-right} y1={gy} y2={gy} stroke="#ececef"/><text x={left-8} y={gy+4} textAnchor="end" className="chart-axis-text">{value.toFixed(2)}</text></g>; })}
      <path d={area} fill="url(#priceGradient)"/><path d={line} fill="none" stroke="#3478d4" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/>
      {data.map((item, index) => { const barWidth = Math.max(5, Math.min(24, (width-left-right)/Math.max(data.length,1)*.55)); const barHeight = item.volume/maxVolume*(bottom-volumeTop); return <g key={item.date}><rect x={x(index)-barWidth/2} y={bottom-barHeight} width={barWidth} height={barHeight} rx="2" fill={index && item.close < data[index-1].close ? '#7ebc9f' : '#e79b9b'}/><text x={x(index)} y={height-4} textAnchor="middle" className="chart-axis-text">{item.label}</text></g>; })}
      {active && <g><line x1={activeX} x2={activeX} y1={top} y2={bottom} stroke="#86a5c9" strokeDasharray="4 4"/><circle cx={activeX} cy={activeY} r="5" fill="#fff" stroke="#3478d4" strokeWidth="2.5"/><g transform={`translate(${Math.min(activeX+10,width-190)},${Math.max(activeY-56,8)})`}><rect width="176" height="54" rx="8" fill="#fff" stroke="#d8d8dc"/><text x="10" y="19" className="chart-tooltip-date">{active.date}</text><text x="10" y="40" className="chart-tooltip-value">收盘 {active.close.toFixed(2)} 元 · {compact(active.volume, '股')}</text></g></g>}
      <rect x={left} y={top} width={width-left-right} height={bottom-top} fill="transparent" onPointerMove={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const px = (event.clientX - rect.left) / rect.width; setHovered(Math.max(0, Math.min(data.length-1, Math.round(px*(data.length-1))))); }}/>
    </svg>
  </div>;
}

export default function StockWorkspace() {
  const [code, setCode] = useState('300059');
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Summary[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [period, setPeriod] = useState<Period>('5d');
  const [newsType, setNewsType] = useState('all');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [news, setNews] = useState<News[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [related, setRelated] = useState<Summary[]>([]);
  const [watchlist, setWatchlist] = useState(DEFAULT_WATCHLIST);
  const [watchQuotes, setWatchQuotes] = useState<Record<string, Summary>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [inputError, setInputError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);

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
  }, [watchlist]);

  const loadStock = useCallback(async (nextCode: string, nextPeriod: Period = period) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true); setError(''); setShowSuggestions(false); setSidebarOpen(false);
    try {
      const [nextQuote, history, nextProfile, nextNews, nextEvents, nextRelated] = await Promise.all([
        request<Quote>(`/api/stocks/${nextCode}/quote`, controller.signal),
        request<{ code: string; points: Point[] }>(`/api/stocks/${nextCode}/history?period=${nextPeriod}`, controller.signal),
        request<Profile>(`/api/stocks/${nextCode}/profile`, controller.signal),
        request<News[]>(`/api/stocks/${nextCode}/news?type=${newsType}`, controller.signal),
        request<Event[]>(`/api/stocks/${nextCode}/events`, controller.signal),
        request<Summary[]>(`/api/stocks/${nextCode}/related`, controller.signal),
      ]);
      if (controller.signal.aborted || nextQuote.code !== nextCode || history.code !== nextCode) return;
      setQuote(nextQuote); setPoints(history.points); setProfile(nextProfile); setNews(nextNews); setEvents(nextEvents); setRelated(nextRelated); setCode(nextCode); setPeriod(nextPeriod);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : '暂时无法连接行情服务');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [newsType, period]);

  useEffect(() => { loadStock('300059', '5d'); return () => requestRef.current?.abort(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!quote) return;
    const controller = new AbortController();
    request<News[]>(`/api/stocks/${code}/news?type=${newsType}`, controller.signal).then(setNews).catch(() => setNews([]));
    return () => controller.abort();
  }, [newsType, code]);

  const selectPeriod = async (nextPeriod: Period) => {
    if (nextPeriod === period) return;
    setPeriod(nextPeriod); setLoading(true); setError('');
    try {
      const history = await request<{ code: string; points: Point[] }>(`/api/stocks/${code}/history?period=${nextPeriod}`);
      if (history.code === code) setPoints(history.points);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '图表加载失败'); }
    finally { setLoading(false); }
  };

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const value = query.trim();
    const directCode = /^\d{6}$/.test(value) ? value : suggestions[0]?.code;
    if (!directCode) { setInputError(value ? '请输入六位股票代码，或从搜索建议中选择' : '请输入股票代码或名称'); return; }
    setInputError(''); setQuery(''); loadStock(directCode, period);
  };

  const toggleWatch = () => {
    const next = watchlist.includes(code) ? watchlist.filter((item) => item !== code) : [...watchlist, code].slice(-10);
    setWatchlist(next); localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
  };

  const isDown = (quote?.change ?? 0) < 0;
  const changeClass = isDown ? 'down' : (quote?.change ?? 0) > 0 ? 'up' : 'neutral';
  const lastPoint = points.at(-1);
  const chartData = useMemo(() => points.map((point) => ({ ...point, label: period === '5d' || period === 'day' ? formatDate(point.date) : point.date.slice(0, 7) })), [points, period]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="mobile-menu" aria-label="打开自选列表" onClick={() => setSidebarOpen(true)}><Menu size={20}/></button>
        <a className="brand" href="#analysis" aria-label="StockLens 股镜首页"><span className="brand-mark"><ChartNoAxesCombined size={18}/></span><b>StockLens</b><span>股镜</span></a>
        <form className="search-form" onSubmit={submitSearch}>
          <label className="search-box"><Search size={18}/><span className="sr-only">搜索股票</span><input value={query} onChange={(event) => { setQuery(event.target.value); setShowSuggestions(true); setInputError(''); }} onFocus={() => setShowSuggestions(true)} placeholder="搜索代码或名称，如：东方财富、300059" aria-describedby="search-error" autoComplete="off"/><button type="submit">查询</button></label>
          {inputError && <p className="search-error" id="search-error" role="alert">{inputError}</p>}
          {showSuggestions && query && <div className="suggestions" role="listbox">{suggestions.length ? suggestions.map((item) => <button key={item.code} type="button" onClick={() => { setQuery(''); loadStock(item.code, period); }}><span><b>{item.name}</b><small>{item.code} · {item.exchange}</small></span><span className={item.change_percent < 0 ? 'down' : 'up'}>{item.price.toFixed(2)}</span></button>) : <p>未找到匹配股票</p>}</div>}
        </form>
        <div className="top-actions"><span className="data-status"><i/>演示数据 · 非实时</span><button className="icon-button" aria-label="通知"><Bell size={19}/></button></div>
      </header>

      {sidebarOpen && <button className="sidebar-scrim" aria-label="关闭自选列表" onClick={() => setSidebarOpen(false)}/>} 
      <aside className={`left-rail ${sidebarOpen ? 'open' : ''}`}>
        <button className="close-sidebar" aria-label="关闭自选列表" onClick={() => setSidebarOpen(false)}><X size={19}/></button>
        <nav aria-label="主导航"><a href="#watch"><Bookmark size={19}/>自选</a><a className="active" href="#analysis"><BarChart3 size={19}/>个股分析</a><a href="#news"><ChartNoAxesCombined size={19}/>资讯舆情</a><a href="#ai"><Sparkles size={19}/>AI 分析 <em>后续</em></a></nav>
        <section id="watch" className="watchlist"><div className="section-label"><b>我的自选 <small>({watchlist.length})</small></b><button aria-label="添加当前股票" onClick={toggleWatch}><Plus size={18}/></button></div>
          {watchlist.length ? watchlist.map((item) => { const data = watchQuotes[item]; return <button key={item} className={`stock-row ${item === code ? 'selected' : ''}`} onClick={() => loadStock(item, period)}><span><b>{data?.name ?? '加载中'}</b><small>{item}</small></span><span className={(data?.change_percent ?? 0) < 0 ? 'down' : 'up'}><b>{data ? formatPrice(data.price) : '—'}</b><small>{data ? `${data.change_percent > 0 ? '+' : ''}${data.change_percent.toFixed(2)}%` : '—'}</small></span></button>; }) : <p className="empty-mini">暂无自选，可在股票标题旁添加</p>}
        </section>
        <button className="settings"><Settings2 size={18}/>设置</button>
      </aside>

      <section className="workspace" id="analysis" aria-busy={loading}>
        {error && <div className="status-banner" role="alert"><span><b>暂时无法加载行情</b><small>{error}</small></span><button onClick={() => loadStock(code, period)}>重试</button></div>}
        <div className={`quote-heading ${loading && !quote ? 'is-loading' : ''}`}>
          <div><div className="title-row"><h1>{quote?.name ?? '正在加载'} <span>{quote?.code ?? code}</span></h1><button className={watchlist.includes(code) ? 'watch-toggle watched' : 'watch-toggle'} onClick={toggleWatch} aria-label={watchlist.includes(code) ? '移出自选' : '加入自选'}><Star size={18} fill={watchlist.includes(code) ? 'currentColor' : 'none'}/>{watchlist.includes(code) ? '已自选' : '自选'}</button></div><p className={`price ${changeClass}`}>{formatPrice(quote?.price)} <small>{quote ? `${quote.change > 0 ? '+' : ''}${quote.change.toFixed(2)}  ${quote.change_percent > 0 ? '+' : ''}${quote.change_percent.toFixed(2)}%` : '—'}</small></p><p className="as-of">收盘价 · {quote ? new Date(quote.as_of).toLocaleString('zh-CN', { hour12: false }) : '—'} · 人民币</p></div>
          <dl className="metrics"><div><dt>今开</dt><dd>{formatPrice(quote?.open)}</dd></div><div><dt>最高</dt><dd>{formatPrice(quote?.high)}</dd></div><div><dt>最低</dt><dd>{formatPrice(quote?.low)}</dd></div><div><dt>昨收</dt><dd>{formatPrice(quote?.previous_close)}</dd></div><div><dt>成交量</dt><dd>{compact(quote?.volume, '股')}</dd></div><div><dt>成交额</dt><dd>{compact(quote?.turnover_amount, '元')}</dd></div></dl>
        </div>

        <div className="chart-card" ref={chartRef}>
          <div className="chart-toolbar"><div>{periodLabels.map(([value, label]) => <button key={value} onClick={() => selectPeriod(value)} className={period === value ? 'selected-period' : ''}>{label}</button>)}</div><div className="chart-actions"><span>演示数据 · 非实时行情</span><button aria-label="全屏查看图表" onClick={() => chartRef.current?.requestFullscreen?.()}><Expand size={17}/></button></div></div>
          <div className="chart-summary"><b>{period === '5d' ? '近 5 个交易日' : period === 'day' ? '日线走势' : period === 'week' ? '周线走势' : '月线走势'}</b><span className={changeClass}>收盘 {formatPrice(lastPoint?.close)} · {quote ? `${quote.change_percent > 0 ? '+' : ''}${quote.change_percent.toFixed(2)}%` : '—'}</span>{loading && <LoaderCircle className="spin" size={16}/>}</div>
          {chartData.length ? <>
            <FinancialChart data={chartData}/>
            <details className="chart-table"><summary>查看图表数据表</summary><div><table><thead><tr><th>日期</th><th>开盘</th><th>最高</th><th>最低</th><th>收盘</th><th>成交量</th></tr></thead><tbody>{points.map((point) => <tr key={point.date}><td>{point.date}</td><td>{point.open}</td><td>{point.high}</td><td>{point.low}</td><td>{point.close}</td><td>{point.volume.toLocaleString()}</td></tr>)}</tbody></table></div></details>
          </> : !loading && <div className="empty-state">暂无历史行情数据</div>}
        </div>

        <section className="news-feed" id="news"><div className="news-tabs" role="tablist" aria-label="资讯分类">{newsTabs.map(([value, label]) => <button role="tab" aria-selected={newsType === value} className={newsType === value ? 'active' : ''} key={value} onClick={() => setNewsType(value)}>{label}</button>)}</div>{news.length ? news.map((item) => <article key={item.id}><div className="news-icon"><ChartNoAxesCombined size={20}/></div><div><h3>{item.title}</h3><p>{item.summary}</p><small>{item.source_name} · {new Date(item.published_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · 演示内容</small></div><ChevronRight size={18}/></article>) : <div className="empty-state">该分类暂无演示资讯</div>}</section>
        <footer>所有行情、资讯与事件均为固定演示数据 · 仅供技术演示，不构成投资建议</footer>
      </section>

      <aside className="right-rail">
        <section><div className="section-title"><h2>公司简介</h2><span className="demo-chip">演示</span></div><p>{profile?.description ?? '暂无公司简介'}</p><dl className="company-meta"><div><dt>所属行业</dt><dd>{profile?.industry ?? '—'}</dd></div><div><dt>交易所</dt><dd>{quote?.exchange ?? '—'}</dd></div><div><dt>成立时间</dt><dd>{profile?.founded_at ?? '—'}</dd></div><div><dt>总部</dt><dd>{profile?.headquarters ?? '—'}</dd></div></dl></section>
        <section><div className="section-title"><h2>关键事件</h2><span className="demo-chip">演示</span></div>{events.length ? <ol className="timeline">{events.map((item) => <li key={item.id}><time>{item.published_at.slice(0, 10)}</time><b>{item.title}</b><p>{item.summary}</p></li>)}</ol> : <div className="empty-mini">暂无关键事件</div>}</section>
        <section><div className="section-title"><h2>相关个股</h2><span className="demo-chip">演示</span></div>{related.length ? <div className="related-list">{related.map((item) => <button key={item.code} onClick={() => loadStock(item.code, period)}><span><b>{item.name}</b><small>{item.code}</small></span><strong>{formatPrice(item.price)}</strong><em className={item.change_percent < 0 ? 'down' : 'up'}>{item.change_percent > 0 ? '+' : ''}{item.change_percent.toFixed(2)}%</em></button>)}</div> : <div className="empty-mini">暂无关联股票</div>}</section>
        <section className="ai-card" id="ai"><Sparkles size={22}/><h2>AI 分析</h2><span>后续开放</span><p>后续将连接多模态舆情与走势研究能力；当前不生成预测、目标价或因果结论。</p><div className="ai-features"><small><Check size={13}/>舆情研判</small><small><Check size={13}/>财报解析</small><small><Check size={13}/>信息贡献</small></div></section>
      </aside>
    </main>
  );
}
