'use client';

import { useEffect, useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import FinanceCanvas from './FinanceCanvas';
import { DOWN, UP } from './Sparkline';

type ClosePoint = { date: string; close: number };
type Status = 'live' | 'stale' | 'unavailable';
type Benchmark = { name?: string; source?: string; status: Status; points: ClosePoint[]; adjust?: 'raw' | 'qfq' };
type FlowPoint = { date: string; main: number; main_percent: number | null; extra_large: number | null;
  large: number | null; medium: number | null; small: number | null };
type Research = {
  stock: Benchmark; market: Benchmark; sector: Benchmark | null; selected_sector: string | null;
  sectors: { symbol: string; name: string }[];
  flow: { source?: string; status: Status; points: FlowPoint[] };
};

const BLUE = '#2469c9';
const GOLD = '#b07722';
const TEAL = '#117d85';
const chartAxis = { axisLabel: { color: '#596779', hideOverlap: true }, axisLine: { lineStyle: { color: '#e5e9ef' } }, axisTick: { show: false } };
const signed = (n: number, digits = 2) => (n > 0 ? '+' : '') + n.toFixed(digits);
const money = (n: number | null | undefined) => n == null ? '—' : signed(n / 1e8) + ' 亿';
const color = (value: number | null | undefined) => value == null || value === 0 ? 'neutral' : value > 0 ? 'up' : 'down';
const fields = [['extra_large', '超大单'], ['large', '大单'], ['medium', '中单'], ['small', '小单']] as const;

function comparison(data: Research, days: number): { dates: string[]; subjects: { name: string; values: number[]; color: string }[] } {
  const candidates = [data.stock, data.market, data.sector];
  const usable = candidates.flatMap((item, index) => item?.points.length ? [{
    name: item.name ?? '个股', colors: [BLUE, GOLD, TEAL][index],
    prices: new Map(item.points.map((point) => [point.date, point.close])),
  }] : []);
  const dates = data.stock.points.map((point) => point.date)
    .filter((date) => usable.every(({ prices }) => prices.has(date))).slice(-days);
  const subjects = dates.length ? usable.map(({ name, prices, colors }) => {
    const base = prices.get(dates[0])!;
    return { name, color: colors, values: dates.map((date) => (prices.get(date)! / base - 1) * 100) };
  }) : [];
  return { dates, subjects };
}

export default function MarketResearch({ code, api }: { code: string; api: string }) {
  const [tab, setTab] = useState<'compare' | 'flow'>('compare');
  const [sector, setSector] = useState('auto');
  const [days, setDays] = useState(60);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<Research | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort('timeout'), 18000);
    setBusy(true);
    setError('');
    fetch(`${api}/api/stocks/${code}/market-research?sector=${encodeURIComponent(sector)}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as { data?: Research };
        if (!response.ok || !body.data) throw new Error('研究数据暂不可用');
        if (!controller.signal.aborted) setData(body.data);
      })
      .catch(() => {
        if (!controller.signal.aborted || controller.signal.reason === 'timeout') setError('研究数据暂不可用');
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (!controller.signal.aborted || controller.signal.reason === 'timeout') setBusy(false);
      });
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [api, code, sector, version]);

  const performance = useMemo(() => data ? comparison(data, days) : null, [data, days]);
  const performanceOption = useMemo<EChartsCoreOption>(() => ({
    grid: { left: 57, right: 22, top: 38, bottom: 44 },
    animation: false,
    legend: { top: 4, type: 'scroll', textStyle: { color: '#596779' } },
    tooltip: { trigger: 'axis', valueFormatter: (value: number) => signed(value) + '%' },
    xAxis: { ...chartAxis, type: 'category', data: performance?.dates, axisLabel: { ...chartAxis.axisLabel, formatter: (day: string) => day.slice(5) } },
    yAxis: { ...chartAxis, type: 'value', splitNumber: 4, axisLabel: { ...chartAxis.axisLabel, formatter: '{value}%' } },
    series: performance?.subjects.map(({ name, values, color }) => ({ type: 'line', name, data: values, showSymbol: false,
      lineStyle: { color, width: 2 }, itemStyle: { color } })),
  }), [performance]);

  const flow = data?.flow;
  const lastFlow = flow?.points.at(-1);
  const lastFive = flow && flow.points.length >= 5 ? flow.points.slice(-5).reduce((total, point) => total + point.main, 0) : null;
  const flowOption = useMemo<EChartsCoreOption>(() => {
    const points = flow?.points.slice(-30) ?? [];
    return {
      animation: false,
      grid: { left: 59, right: 20, top: 12, bottom: 45 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' },
        valueFormatter: (value: number) => signed(value) + ' 亿元' },
      xAxis: { ...chartAxis, type: 'category', data: points.map((point) => point.date),
        axisLabel: { ...chartAxis.axisLabel, formatter: (day: string) => day.slice(5) } },
      yAxis: { ...chartAxis, type: 'value', axisLabel: { ...chartAxis.axisLabel, formatter: '{value} 亿' } },
      series: [{ type: 'bar', name: '主力净流入', barMaxWidth: 19,
        data: points.map((point) => ({ value: point.main / 1e8, itemStyle: { color: point.main >= 0 ? UP : DOWN, borderRadius: 2 } })) }],
    };
  }, [flow]);

  return <section className="market-research" aria-label="行情研究" aria-busy={busy}>
    <header className="market-research-header">
      <div className="market-research-tabs" role="group" aria-label="研究内容">
        <button type="button" aria-pressed={tab === 'compare'} onClick={() => setTab('compare')}>走势对比</button>
        <button type="button" aria-pressed={tab === 'flow'} onClick={() => setTab('flow')}>资金流向</button>
      </div>
      <button type="button" className="market-research-refresh" disabled={busy} onClick={() => setVersion((n) => n + 1)}>刷新数据</button>
    </header>
    {busy && !data && <p className="market-research-message" role="status">正在读取研究数据…</p>}
    {error && <p className="market-research-message" role="status">{error}{data ? '，显示上次数据。' : '，请稍后刷新。'}</p>}
    {data && tab === 'compare' && <>
      <div className="market-research-controls">
        <label>对比区间<select value={days} onChange={(event) => setDays(Number(event.target.value))}>
          {[20, 60, 120].map((n) => <option key={n} value={n}>近 {n} 个交易日</option>)}
        </select></label>
        <label>板块基准<select value={sector} onChange={(event) => setSector(event.target.value)}>
          <option value="auto">自动选择{sector === 'auto' && data.sector ? ' · ' + data.sector.name : ''}</option>
          {data.sectors.map(({ symbol, name }) => <option key={symbol} value={symbol}>{name}</option>)}
          <option value="none">仅大盘</option>
        </select></label>
      </div>
      {!!performance?.dates.length ? <>
        <dl className="market-research-metrics">{performance.subjects.map(({ name, values }) => <div key={name}>
          <dt>{name}</dt><dd className={color(values.at(-1))}>{signed(values.at(-1)!)}%</dd>
        </div>)}</dl>
        <FinanceCanvas option={performanceOption} className="market-research-plot" label="个股与沪深300、板块累计涨跌幅对比"/>
        <p className="market-research-note">同一交易日起点为 0%，按共同交易日的收盘价计算。腾讯行情{data.stock.adjust === 'qfq' ? ' · 个股前复权' : ' · 个股不复权'}。</p>
      </> : <p className="market-research-message">共同交易日数据暂不可用。</p>}
      {(data.market.status === 'unavailable' || data.sector?.status === 'unavailable') &&
        <p className="market-research-note">部分指数暂不可用，图表仅展示可取得的序列。</p>}
      {sector === 'auto' && !data.selected_sector && <p className="market-research-note">暂无自动匹配的板块基准，可手动选择。</p>}
      {[data.stock, data.market, data.sector].some((item) => item?.status === 'stale') && <p className="market-research-note">部分序列正在显示缓存。</p>}
    </>}
    {data && tab === 'flow' && (lastFlow ? <>
      <dl className="market-research-metrics">
        <div><dt>主力净流入</dt><dd className={color(lastFlow.main)}>{money(lastFlow.main)}</dd></div>
        <div><dt>近 5 日累计</dt><dd className={color(lastFive)}>{money(lastFive)}</dd></div>
        <div><dt>主力净占比</dt><dd className={color(lastFlow.main_percent)}>{lastFlow.main_percent == null ? '—' : signed(lastFlow.main_percent) + '%'}</dd></div>
        <div><dt>数据日期</dt><dd>{lastFlow.date}</dd></div>
      </dl>
      <FinanceCanvas option={flowOption} className="market-research-plot" label="近三十个交易日主力净流入"/>
      <dl className="market-research-metrics flow-order-sizes">{fields.map(([key, title]) => <div key={key}>
        <dt>{title}</dt><dd className={color(lastFlow[key])}>{money(lastFlow[key])}</dd>
      </div>)}</dl>
      <p className="market-research-note">{flow?.source} · 按成交单大小统计的日度净额。{flow?.status === 'stale' ? ' 当前显示缓存。' : ''}</p>
    </> : <p className="market-research-message">东方财富暂未返回这只股票的资金流数据。</p>)}
  </section>;
}
