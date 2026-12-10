'use client';

import { useEffect, useRef, useState } from 'react';
import { Maximize, Minimize, RefreshCw, Star } from 'lucide-react';
import AnalysisChart, { limitLabel, type LimitEvent, type MarketBar, type PriceStyle } from './AnalysisChart';
import MarketResearch from './MarketResearch';
import type { StockNewsClue } from './OffsiteFeed';

const PERIODS = [['minute', '分时'], ['5day', '五日'], ['day', '日 K'], ['week', '周 K'], ['month', '月 K'], ['quarter', '季 K'], ['year', '年 K'],
  ['m120', '120分'], ['m60', '60分'], ['m30', '30分'], ['m15', '15分'], ['m5', '5分'], ['m1', '1分']] as const;
type Period = typeof PERIODS[number][0];
type Adjustment = 'raw' | 'qfq';
type MarketQuote = {
  name: string; exchange: string; period: Period; adjust?: Adjustment; source: string; source_url: string;
  as_of: string; fetched_at: string; reference: number | null; status: 'live' | 'cached' | 'stale'; points: MarketBar[];
  latest?: { price: number; reference: number | null; as_of: string; limit_events?: LimitEvent[] } | null;
};
const RANGES = [30, 60, 120, 300];
const EXCHANGE: Record<string, string> = { SH: '上交所', SZ: '深交所', BJ: '北交所' };

function localTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
}

export default function MarketAnalysis({ code, api, name, watched, onToggleWatch, newsClues }: {
  code: string; api: string; name?: string; watched: boolean; onToggleWatch: () => void; newsClues?: StockNewsClue[];
}) {
  const [period, setPeriod] = useState<Period>('day');
  const [adjustment, setAdjustment] = useState<Adjustment>('raw');
  const [range, setRange] = useState(60);
  const [priceStyle, setPriceStyle] = useState<PriceStyle>('candle');
  const [showBoll, setShowBoll] = useState(false);
  const [showMA, setShowMA] = useState(true);
  const [showMACD, setShowMACD] = useState(true);
  const [showClues, setShowClues] = useState(false);
  const [selectRange, setSelectRange] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [quote, setQuote] = useState<MarketQuote | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const line = period === 'minute' || period === '5day';
  const intraday = line || (period.startsWith('m') && period !== 'month');
  const adjust = intraday ? 'raw' : adjustment;
  const periodLabel = PERIODS.find(([value]) => value === period)?.[1];

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === panel.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const exit = (event: KeyboardEvent) => { if (event.key === 'Escape') setExpanded(false); };
    window.addEventListener('keydown', exit);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', exit);
    };
  }, [expanded]);

  async function toggleFullscreen() {
    if (expanded) { setExpanded(false); return; }
    if (fullscreen) { await document.exitFullscreen(); return; }
    try {
      if (!panel.current?.requestFullscreen) throw new Error('Fullscreen unavailable');
      await panel.current.requestFullscreen();
    } catch {
      if (panel.current) setExpanded(true);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    let next: number | undefined;
    async function load(silent: boolean) {
      const request = new AbortController();
      const cancel = () => request.abort();
      const timeout = window.setTimeout(cancel, 18000);
      controller.signal.addEventListener('abort', cancel, { once: true });
      if (!silent) { setLoading(true); setError(''); }
      try {
        const refresh = !silent && revision > 0 ? '&refresh=1' : '';
        const response = await fetch(`${api}/api/stocks/${code}/market?period=${period}&adjust=${adjust}${refresh}`, { signal: request.signal });
        const body = await response.json() as { data?: MarketQuote; error?: { message?: string } };
        if (!response.ok || !body.data?.points?.length) throw new Error(body.error?.message ?? '暂时没有有效行情');
        if (body.data.period !== period || (body.data.adjust ?? 'raw') !== adjust) throw new Error('行情服务暂未提供所选周期或复权方式');
        if (!controller.signal.aborted) { setQuote(body.data); setError(''); }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error && cause.name !== 'AbortError' ? cause.message : '请求行情超时，请重试');
      } finally {
        window.clearTimeout(timeout);
        controller.signal.removeEventListener('abort', cancel);
        if (!controller.signal.aborted) {
          setLoading(false);
          next = window.setTimeout(() => void load(true), 30000);
        }
      }
    }
    void load(false);
    return () => { controller.abort(); window.clearTimeout(next); };
  }, [api, code, period, adjust, revision]);

  const data = quote?.period === period && (quote.adjust ?? 'raw') === adjust ? quote : null;
  const exchange = quote?.exchange;
  const points = data?.points;
  const visibleCount = points ? line ? points.length : Math.min(range, points.length) : 0;
  const previous = line ? data?.reference : points?.[points.length - visibleCount - 1]?.close;
  const latest = quote?.latest;
  const price = latest?.price ?? data?.points.at(-1)?.close;
  const previousClose = latest?.reference ?? (period === 'minute' ? data?.reference : period === 'day' ? data?.points.at(-2)?.close : null);
  const percent = price != null && previousClose ? 100 * (price - previousClose) / previousClose : null;
  const isFullscreen = fullscreen || expanded;

  return <section ref={panel} className={`analysis-panel${expanded ? ' analysis-expanded' : ''}`} aria-labelledby="market-analysis-heading">
    <header className="analysis-heading">
      <div className="analysis-identity">
        <div><h1 id="market-analysis-heading">{data?.name ?? quote?.name ?? name ?? code}</h1>
          <p>{code}{exchange && ` · ${EXCHANGE[exchange] ?? exchange}`}</p></div>
        {price != null && <div className={`analysis-quote ${percent == null || percent === 0 ? 'neutral' : percent > 0 ? 'up' : 'down'}`}>
          <b className="analysis-price">{price.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
          {percent != null && <span>{percent > 0 ? '+' : ''}{percent.toFixed(2)}%</span>}
          {latest?.limit_events?.map((event) => <span className={`analysis-limit-chip ${event.direction}`} key={event.direction}
            title={`行情源限价 ${event.price.toFixed(2)} 元`}>{limitLabel(event)}</span>)}
        </div>}
      </div>
      <div className="analysis-heading-details">
        {quote && price != null && <dl>
          <dt>行情时间</dt><dd>{latest?.as_of ?? data?.as_of}（北京时间）{quote.status === 'stale' && ' · 缓存'}</dd>
          <dt>来源</dt><dd><a href={quote.source_url} target="_blank" rel="noreferrer">{quote.source}</a>{data && ` · ${line ? '' : adjust === 'qfq' ? '前复权' : '不复权'}${periodLabel}`}</dd>
        </dl>}
        <button type="button" className={watched ? 'watch-toggle watched' : 'watch-toggle'} aria-pressed={watched} onClick={onToggleWatch}>
          <Star size={16} fill={watched ? 'currentColor' : 'none'}/>{watched ? '已自选' : '加自选'}
        </button>
      </div>
    </header>
    <div className="analysis-toolbar">
      <div className="market-period-tabs" role="group" aria-label="行情周期">
        {PERIODS.map(([value, label]) => <button key={value} type="button"
          aria-pressed={period === value} onClick={() => {
            if (value !== period) { setPeriod(value); setRevision(0); setError(''); }
          }}>{label}</button>)}
      </div>
      <div className="analysis-controls" role="group" aria-label="图表设置">
        {!line && <label>显示范围
          <select value={range} onChange={(event) => setRange(Number(event.target.value))}>
            {RANGES.map((value) => <option value={value} key={value}>{value === 300 ? '全部' : `近 ${value} ${period === 'day' ? '日' : '根'}`}</option>)}
          </select>
        </label>}
        <label><input type="checkbox" checked={showMA} onChange={(event) => setShowMA(event.target.checked)}/> 均线</label>
        <label><input type="checkbox" checked={showMACD} onChange={(event) => setShowMACD(event.target.checked)}/> MACD</label>
        {period === 'day' && <label><input type="checkbox" checked={showClues} onChange={(event) => setShowClues(event.target.checked)}/> 涨跌归因</label>}
        {!intraday &&
          <select aria-label="复权方式" value={adjustment} onChange={(event) => {
            setAdjustment(event.target.value as Adjustment); setRevision(0); setError('');
          }}>
            <option value="raw">不复权</option><option value="qfq">前复权</option>
          </select>
        }
        <button type="button" onClick={() => setRevision((count) => count + 1)} disabled={loading}><RefreshCw size={14}/>刷新行情</button>
        <div className="analysis-actions">
          <button type="button" aria-pressed={selectRange} disabled={!visibleCount} onClick={() => setSelectRange((value) => !value)}>区间统计</button>
          <button type="button" onClick={() => void toggleFullscreen()}>
            {isFullscreen ? <Minimize size={15}/> : <Maximize size={15}/>}{isFullscreen ? '退出全屏' : '全屏显示'}
          </button>
        </div>
      </div>
    </div>
    <div className="analysis-body" aria-busy={loading}>
      {loading && <p role="status" className="analysis-message">{data ? '正在刷新行情…' : '正在读取真实行情…'}</p>}
      {error && <p role="alert" className="analysis-error">{error}{data ? ' · 保留上次行情' : ''}
        {!data && <button type="button" onClick={() => setRevision((count) => count + 1)}>重试</button>}</p>}
      {data?.status === 'stale' && <p role="status" className="analysis-message">信源暂不可用，正在显示上次成功取得的行情。获取于 {localTime(data.fetched_at)}</p>}
      {points && visibleCount > 0 && <AnalysisChart key={`${period}:${adjust}:${range}:${selectRange}:${line ? points[0].time.slice(0, 10) : ''}`}
        history={points} visibleCount={visibleCount}
        limitDate={latest?.as_of.slice(0, 10)} limitEvents={latest?.limit_events}
        periodLabel={periodLabel ?? ''} line={line} intraday={intraday} daily={period === 'day'} reference={previous ?? null}
        priceStyle={priceStyle} onPriceStyle={setPriceStyle} showBoll={showBoll} onToggleBoll={() => setShowBoll((show) => !show)}
        movingAverages={showMA} oscillator={showMACD} selectRange={selectRange} showClues={period === 'day' && showClues} newsClues={newsClues}/>}
    </div>
    {data && <footer className="analysis-foot">价格单位人民币元，均线按当前周期计算。行情每 30 秒尝试更新。</footer>}
    <MarketResearch code={code} api={api}/>
  </section>;
}
