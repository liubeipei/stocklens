'use client';

import { useMemo, useState } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import FinanceCanvas from './FinanceCanvas';
import { DOWN, UP } from './Sparkline';
import type { StockNewsClue } from './OffsiteFeed';

export type MarketBar = {
  time: string; open: number | null; high: number | null; low: number | null; close: number; volume: number;
  average?: number | null; amount?: number | null; turnover_rate?: number | null; reference?: number | null;
  ma5: number | null; ma10: number | null; ma20: number | null; ma30?: number | null; ma60?: number | null;
  dif: number | null; dea: number | null; macd: number | null; volume_spike: boolean; volume_ratio: number | null;
};

export type LimitEvent = { direction: 'up' | 'down'; at_limit: boolean; price: number };
export function limitLabel(event: LimitEvent) {
  return (event.at_limit ? '' : '触及') + (event.direction === 'up' ? '涨停' : '跌停');
}
const CLOSE = '#2469c9', AVG = '#aa751b', NEUTRAL = '#7890a6';
const BOLL = '#6254a5';
const BOLL_WINDOW = 20;
const PRICE_STYLES = [['candle', 'K 线'], ['hollow', '空心 K'], ['close', '收盘线']] as const;
export type PriceStyle = (typeof PRICE_STYLES)[number][0];
const MA = [['ma5', '#a35e0d'], ['ma10', '#7454cb'], ['ma20', '#177d9a'], ['ma30', '#ba4933'], ['ma60', '#24734f']] as const;
const VOLUME_MA = [[5, AVG], [10, CLOSE]] as const;
const format = (n?: number | null, decimals = 2) => n == null ? '—' : n.toLocaleString('zh-CN', {
  minimumFractionDigits: decimals, maximumFractionDigits: decimals,
});
const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const volumeValue = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 });
const tone = (change: number) => change > 0 ? UP : change < 0 ? DOWN : NEUTRAL;
const signed = (value: number | null, suffix = '') => value == null ? '—' : `${value > 0 ? '+' : ''}${format(value)}${suffix}`;
const changeClass = (value: number | null) => value == null || value === 0 ? '' : value > 0 ? 'up' : 'down';

export default function AnalysisChart({ history, visibleCount, periodLabel, line, intraday, daily, reference, priceStyle, onPriceStyle,
  showBoll, onToggleBoll, movingAverages, oscillator, selectRange, showClues, newsClues, limitDate, limitEvents }: {
  history: MarketBar[]; visibleCount: number; periodLabel: string; line: boolean; intraday: boolean; daily: boolean;
  reference: number | null; movingAverages: boolean; oscillator: boolean;
  priceStyle: PriceStyle; onPriceStyle: (style: PriceStyle) => void; showBoll: boolean; onToggleBoll: () => void;
  selectRange: boolean; showClues: boolean; newsClues?: StockNewsClue[]; limitDate?: string; limitEvents?: LimitEvent[];
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [pinnedTime, setPinned] = useState<string | null>(null);
  const [startTime, setStart] = useState<string | null>(null);
  const [endTime, setEnd] = useState<string | null>(null);
  const [zoomWindow, setZoomWindow] = useState<[number, number] | null>(null);
  const [zoomReset, setZoomReset] = useState(0);
  const bars = useMemo(() => history.slice(-visibleCount), [history, visibleCount]);
  const plotLine = line || priceStyle === 'close';
  const canShowBoll = !line && history.length >= BOLL_WINDOW;
  const bands = useMemo(() => {
    if (!showBoll || !canShowBoll) return null;
    let sum = 0;
    let squares = 0;
    return history.map((bar, index) => {
      sum += bar.close;
      squares += bar.close ** 2;
      if (index >= BOLL_WINDOW) {
        const oldest = history[index - BOLL_WINDOW].close;
        sum -= oldest;
        squares -= oldest ** 2;
      }
      if (index + 1 < BOLL_WINDOW) return null;
      const middle = sum / BOLL_WINDOW;
      const width = 2 * Math.sqrt(Math.max(0, squares / BOLL_WINDOW - middle ** 2));
      return { upper: middle + width, middle, lower: middle - width };
    }).slice(-visibleCount);
  }, [history, visibleCount, showBoll, canShowBoll]);
  const volumeAverages = useMemo(() => VOLUME_MA.map(([window, color]) => {
    let total = 0;
    const values = history.map((bar, index) => {
      total += bar.volume;
      if (index >= window) total -= history[index - window].volume;
      return index + 1 >= window ? total / window : null;
    });
    return { window, color, values: values.slice(-visibleCount) };
  }), [history, visibleCount]);
  const indexAt = (time: string | null) => {
    const index = time == null ? -1 : bars.findIndex((bar) => bar.time === time);
    return index < 0 ? null : index;
  };
  const last = bars.length - 1;
  const viewLast = Math.min(zoomWindow?.[1] ?? last, last);
  const viewFirst = Math.min(zoomWindow?.[0] ?? 0, viewLast);
  const extremes = useMemo(() => {
    let high = { index: viewFirst, price: -Infinity };
    let low = { index: viewFirst, price: Infinity };
    for (let index = viewFirst; index <= viewLast; index++) {
      const bar = bars[index];
      const top = plotLine ? bar.close : bar.high ?? bar.close;
      const bottom = plotLine ? bar.close : bar.low ?? bar.close;
      if (top > high.price) high = { index, price: top };
      if (bottom < low.price) low = { index, price: bottom };
    }
    return { high, low };
  }, [bars, plotLine, viewFirst, viewLast]);
  const pinned = indexAt(pinnedTime);
  const visiblePinned = pinned != null && pinned >= viewFirst && pinned <= viewLast ? pinned : null;
  const start = indexAt(startTime);
  const end = indexAt(endTime);
  const selected = Math.max(viewFirst, Math.min(cursor ?? visiblePinned ?? viewLast, viewLast));
  const active = bars[selected];
  const hasMacd = bars.some((bar) => bar.macd != null);
  const showAverage = bars.some((bar) => bar.average != null);
  const paneCount = oscillator ? 3 : 2;
  const volumeHeader = oscillator ? 47 : 65;
  const previousClose = (i: number) => line ? bars[i].reference ?? reference : bars[i - 1]?.close ?? reference;
  const closeChange = (i: number) => {
    const base = previousClose(i);
    return base ? (bars[i].close - base) / base * 100 : null;
  };
  const change = closeChange(selected);
  const base = previousClose(selected);
  const clueIndex = visiblePinned ?? selected;
  const clueBar = bars[clueIndex];
  const clues = showClues ? newsClues?.filter((item) => item.date === clueBar.time).slice(0, 3) : undefined;
  const rangeEnd = end ?? cursor ?? start ?? last;
  const leftEdge = Math.min(start ?? rangeEnd, rangeEnd, last);
  const rightEdge = Math.min(Math.max(start ?? rangeEnd, rangeEnd), last);
  const selection = start != null && end != null ? bars.slice(leftEdge, rightEdge + 1) : [];
  const first = selection[0];
  const final = selection.at(-1);

  function choose(index: number) {
    const time = bars[index]?.time;
    if (!time) return;
    if (!selectRange) { setPinned(index === pinned ? null : time); return; }
    if (start == null || end != null) { setStart(time); setEnd(null); }
    else setEnd(time);
  }

  const rangeFrom = start == null ? null : bars[leftEdge].time;
  const rangeTo = start == null ? null : bars[rightEdge].time;
  const option = useMemo<EChartsCoreOption>(() => {
    const dates = bars.map((bar) => bar.time);
    const multiDay = intraday && dates[0].slice(0, 10) !== dates.at(-1)?.slice(0, 10);
    const axisLabel = (time: string) => intraday ? multiDay ? time.slice(5, line ? 10 : 16) : time.slice(11, 16)
      : daily ? time.slice(5) : periodLabel === '年 K' ? time.slice(0, 4) : time;
    const seriesLine = (name: string, data: (number | null | undefined)[], color: string, axis = 0, dashed = false) => ({
      type: 'line', name, data, xAxisIndex: axis, yAxisIndex: axis, showSymbol: false,
      lineStyle: { width: 1.5, color, type: dashed ? 'dashed' : 'solid' }, itemStyle: { color },
    });
    const price = plotLine ? {
      ...seriesLine(line ? '分时价' : '收盘价', bars.map((bar) => bar.close), CLOSE),
      lineStyle: { width: 2, color: CLOSE },
      areaStyle: { color: 'rgba(36,105,201,.08)', origin: 'start' },
    } : {
      type: 'candlestick', name: '股价',
      data: bars.map((bar) => [bar.open, bar.close, bar.low, bar.high]),
      itemStyle: { color: priceStyle === 'hollow' ? 'transparent' : UP, color0: DOWN, borderColor: UP, borderColor0: DOWN },
      barMaxWidth: 12,
    };
    const limitBar = daily && limitDate ? bars.find((bar) => bar.time === limitDate) : null;
    const events = limitBar ? (limitEvents ?? []).map((event) => ({
      name: limitLabel(event),
      coord: [limitBar.time, plotLine ? limitBar.close : event.direction === 'up' ? limitBar.high : limitBar.low],
      itemStyle: { color: event.direction === 'up' ? UP : DOWN },
      label: { position: event.direction === 'up' ? 'top' : 'bottom' },
    })) : [];
    const priceExtremes = ([
      { name: '高', point: extremes.high, position: 'top' },
      { name: '低', point: extremes.low, position: 'bottom' },
    ] as const).flatMap(({ name, point, position }) => {
      const time = bars[point.index].time;
      if (events.some((event) => event.coord[0] === time && event.label.position === position)) return [];
      const offset = (point.index - viewFirst) / Math.max(1, viewLast - viewFirst);
      return [{
        name: `${name} ${format(point.price)}`,
        coord: [time, point.price],
        symbolSize: 5,
        itemStyle: { color: '#526b92' },
        label: {
          position, align: offset < .16 ? 'left' : offset > .84 ? 'right' : 'center',
          color: '#3b5070', backgroundColor: '#edf3fc', padding: [2, 4], borderRadius: 3,
        },
      }];
    });
    const latest = bars.at(-1);
    const priceSeries = {
      ...price,
      markPoint: { silent: true, symbol: 'circle', symbolSize: 9,
        label: { formatter: '{b}', color: '#29384b', fontSize: 11 }, data: [...events, ...priceExtremes] },
      markLine: {
        silent: true, symbol: 'none', lineStyle: { color: '#6a82a4', opacity: .65, type: 'dashed' },
        label: { show: false },
        data: !line && latest && viewLast === bars.length - 1 ? [{ yAxis: latest.close }] : [],
      },
      markArea: {
        silent: true, itemStyle: { color: 'rgba(36,105,201,.12)' },
        data: rangeFrom && rangeTo ? [[{ xAxis: rangeFrom }, { xAxis: rangeTo }]] : [],
      },
    };
    const barColor = (bar: MarketBar, index: number) =>
      tone(bar.close - ((line ? bars[index - 1]?.close : bar.open) ?? bar.close));
    const volume = {
      type: 'bar', name: '成交量', xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 12,
      data: bars.map((bar, index) => ({ value: bar.volume, itemStyle: { color: barColor(bar, index), opacity: .78 } })),
      markPoint: {
        symbol: 'circle', symbolSize: 6,
        label: { formatter: '{b}', position: 'top', fontSize: 10, color: AVG },
        data: bars.filter((bar) => bar.volume_spike && bar.volume_ratio != null).map((bar) => ({
          name: format(bar.volume_ratio, 1) + '×', coord: [bar.time, bar.volume], itemStyle: { color: AVG },
        })),
      },
    };
    const clues = showClues ? bars.flatMap((bar, index) => {
      const prior = bars[index - 1]?.close ?? reference;
      return prior && Math.abs((bar.close - prior) / prior) >= .03
        ? [{ value: [bar.time, bar.close], itemStyle: { color: tone(bar.close - prior) } }] : [];
    }) : [];
    const chartSeries = [
      priceSeries,
      ...(line && showAverage ? [seriesLine('均价', bars.map((bar) => bar.average), AVG, 0, true)] : []),
      ...(line && reference != null ? [seriesLine('昨收', bars.map(() => reference), NEUTRAL, 0, true)] : []),
      ...(movingAverages ? MA.map(([key, color]) => seriesLine(key, bars.map((bar) => bar[key]), color)) : []),
      ...(bands ? (['upper', ...(!movingAverages ? ['middle'] as const : []), 'lower'] as const).map((key) =>
        seriesLine('BOLL ' + key, bands.map((band) => band?.[key]), BOLL, 0, true)) : []),
      ...(clues.length ? [{ type: 'scatter', name: '涨跌线索', data: clues, symbolSize: 7, z: 6 }] : []),
      volume,
      ...volumeAverages.map(({ window, color, values }) => seriesLine('成交量 MA' + window, values, color, 1)),
      ...(oscillator ? [
        { type: 'bar', name: 'MACD', xAxisIndex: 2, yAxisIndex: 2, barMaxWidth: 9,
          data: bars.map((bar) => ({ value: bar.macd, itemStyle: { color: tone(bar.macd ?? 0), opacity: .75 } })) },
        seriesLine('DIF', bars.map((bar) => bar.dif), CLOSE, 2),
        seriesLine('DEA', bars.map((bar) => bar.dea), AVG, 2),
      ] : []),
    ];
    const panes = Array.from({ length: paneCount }, (_, index) => index);
    return {
      animation: false,
      grid: [
        { left: 14, right: 61, top: '5%', height: oscillator ? '40%' : '58%' },
        { left: 14, right: 61, top: oscillator ? '54%' : '72%', height: oscillator ? '13%' : '13%' },
        ...(oscillator ? [{ left: 14, right: 61, top: '74%', height: '12%' }] : []),
      ],
      xAxis: panes.map((index) => ({
        type: 'category', data: dates, gridIndex: index,
        axisLabel: { show: index === paneCount - 1, formatter: axisLabel, hideOverlap: true, color: '#596779', fontSize: 10 },
        axisPointer: { label: { show: index === paneCount - 1, backgroundColor: '#2d496b', fontSize: 11, padding: [4, 6] } },
        axisLine: { lineStyle: { color: '#e5e9ef' } }, axisTick: { show: false }, splitLine: { show: false },
      })),
      yAxis: panes.map((index) => ({
        type: 'value', gridIndex: index, position: 'right', scale: index !== 1,
        splitNumber: index === 0 ? 4 : 2, splitLine: { lineStyle: { color: '#e8edf3' } },
        axisLabel: { color: '#596779', fontSize: 10, formatter: (value: number) => index === 1 ? compact.format(value) : format(value) },
        ...(index === 0 ? {
          min: (extent: { min: number; max: number }) => extent.min - Math.max(.01, (extent.max - extent.min) * .12),
          max: (extent: { min: number; max: number }) => extent.max + Math.max(.01, (extent.max - extent.min) * .14),
        } : {}),
      })),
      axisPointer: { link: [{ xAxisIndex: 'all' }], label: { show: false } },
      tooltip: { trigger: 'axis', showContent: false, axisPointer: { type: 'cross', label: { show: false },
        crossStyle: { color: '#8090a6' }, lineStyle: { color: '#8090a6', type: 'dashed' } } },
      dataZoom: [
        { type: 'inside', xAxisIndex: panes, minValueSpan: Math.min(7, Math.max(0, dates.length - 1)), zoomOnMouseWheel: true, moveOnMouseMove: !selectRange },
        { type: 'slider', xAxisIndex: panes, minValueSpan: Math.min(7, Math.max(0, dates.length - 1)),
          height: 16, bottom: 9, borderColor: '#e5e9ef', fillerColor: '#dceaff', brushSelect: false, showDetail: false, showDataShadow: false },
      ],
      series: chartSeries,
    };
  }, [bars, volumeAverages, oscillator, paneCount, line, plotLine, priceStyle, bands, extremes, viewFirst, viewLast,
    daily, intraday, reference, periodLabel, showAverage, movingAverages, showClues, limitDate, limitEvents, rangeFrom, rangeTo, selectRange]);

  const details = [
    ['时间', active.time],
    ...(!line ? [['开盘价', format(active.open)], ['最高价', format(active.high)], ['最低价', format(active.low)]] : []),
    [line ? '分时价' : '收盘价', format(active.close)],
    ['涨跌额', signed(base ? active.close - base : null), changeClass(change)],
    ['涨跌幅', signed(change, '%'), changeClass(change)],
    ['成交量', `${compact.format(active.volume)}手`],
    ...(active.volume_spike ? [['异常放量', `前 20 日均量的 ${format(active.volume_ratio, 1)} 倍`]] : []),
    ...(limitDate && active.time === limitDate ? (limitEvents ?? []).map((event) =>
      [limitLabel(event), format(event.price), event.direction]) : []),
    ['成交额', active.amount == null ? '—' : `${compact.format(active.amount)}元`],
    ...(!line ? [['换手率', active.turnover_rate == null ? '—' : `${format(active.turnover_rate)}%`]] : []),
  ];
  const activeBand = bands?.[selected];
  const extremaLabel = !line && plotLine ? '收盘' : '区间';

  return <>
    {selectRange && <div className="analysis-range" aria-live="polite">
      <div><b>区间统计</b><span>{first && final ? `${first.time} 至 ${final.time}` : start == null ? '选择起点（点击图表或按 Enter）' : '选择终点'}</span>
        {start != null && <button type="button" onClick={() => { setStart(null); setEnd(null); }}>清除区间</button>}</div>
      {first && final && <dl>
        <div><dt>区间涨跌幅</dt><dd className={changeClass(final.close - first.close)}>{signed((final.close / first.close - 1) * 100, '%')}</dd></div>
        <div><dt>最高{line ? '分时价' : '价'}</dt><dd>{format(Math.max(...selection.map((bar) => bar.high ?? bar.close)))}</dd></div>
        <div><dt>最低{line ? '分时价' : '价'}</dt><dd>{format(Math.min(...selection.map((bar) => bar.low ?? bar.close)))}</dd></div>
        <div><dt>累计成交量</dt><dd>{compact.format(selection.reduce((sum, bar) => sum + bar.volume, 0))}手</dd></div>
      </dl>}
    </div>}
    <div className="analysis-stage finance-stage">
      <div className="finance-chart-header">
        <div className="finance-chart-tools">
          {!line && <div className="finance-style-options" role="group" aria-label="图形样式">
            {PRICE_STYLES.map(([style, label]) => <button type="button" key={style}
              aria-pressed={priceStyle === style} onClick={() => onPriceStyle(style)}>{label}</button>)}
          </div>}
          {!line && <button type="button" className="finance-indicator-toggle" aria-pressed={Boolean(bands)}
            disabled={!canShowBoll} title={canShowBoll ? '20 期均线，上下各两倍标准差' : '布林带需要至少 20 个数据点'}
            onClick={onToggleBoll}>布林带</button>}
        </div>
        <div className="finance-chart-window" aria-label="当前显示区间">
          <span>{extremaLabel}高 <b>{format(extremes.high.price)}</b></span>
          <span>{extremaLabel}低 <b>{format(extremes.low.price)}</b></span>
          <button type="button" disabled={viewFirst === 0 && viewLast === last}
            onClick={() => setZoomReset((previous) => previous + 1)}>复位缩放</button>
        </div>
        {(movingAverages || bands) && <div className="analysis-readout" aria-label="价格指标">
          {movingAverages && MA.map(([key, color]) => <span key={key} style={{ color }}><i/>{key.toUpperCase()} <b>{format(active[key])}</b></span>)}
          {bands && <span className="finance-boll-readout" style={{ color: BOLL }} aria-label="布林带读数">
            <i/> BOLL (20, 2) <span>上轨 <b>{format(activeBand?.upper)}</b></span>
            <span>中轨 <b>{format(activeBand?.middle)}</b></span>
            <span>下轨 <b>{format(activeBand?.lower)}</b></span>
          </span>}
        </div>}
      </div>
      <div className="finance-chart-panes">
        <FinanceCanvas option={option} panes={paneCount} className="finance-main-chart"
          label={periodLabel + '行情图，左右方向键浏览，Enter 选择'}
          zoomReset={zoomReset}
          onZoom={(first, end) => setZoomWindow((previous) => {
            if (first === 0 && end === last) return null;
            return previous?.[0] === first && previous[1] === end ? previous : [first, end];
          })}
          onHover={(index) => setCursor(index == null ? null : Math.max(0, Math.min(index, last)))}
          onChoose={(index) => { if (bars[index]) { setCursor(index); choose(index); } }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { setCursor(null); setPinned(null); return; }
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(selected); return; }
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            setCursor(event.key === 'Home' ? viewFirst : event.key === 'End' ? viewLast :
              Math.max(viewFirst, Math.min(viewLast, selected + (event.key === 'ArrowLeft' ? -1 : 1))));
          }}/>
        <div role="group" aria-label="成交量指标" className="finance-subchart-heading" style={{ top: volumeHeader + '%' }}>
          <span>成交量 {volumeValue.format(active.volume)}手</span>
          {volumeAverages.map(({ window, color, values }) => <span key={window} style={{ color }}>
            MA{window} {values[selected] == null ? '—' : `${volumeValue.format(values[selected])}手`}
          </span>)}
        </div>
        {oscillator && <div role="group" aria-label="MACD 指标" className="finance-subchart-heading" style={{ top: '68%' }}>
          <span>MACD（12, 26, 9）</span>
          <span style={{ color: CLOSE }}>DIF {format(active.dif, 4)}</span>
          <span style={{ color: AVG }}>DEA {format(active.dea, 4)}</span>
          <span style={{ color: tone(active.macd ?? 0) }}>MACD {format(active.macd, 4)}</span>
          {!hasMacd && <span>数据点不足</span>}
        </div>}
        {(cursor != null || visiblePinned != null) && <div className="analysis-tooltip" aria-label="行情明细">
          <dl>{details.map(([label, value, color]) => <div key={label}><dt>{label}</dt><dd className={color}>{value}</dd></div>)}</dl>
        </div>}
      </div>
    </div>
    {showClues && <section className="analysis-range analysis-clues" aria-label="涨跌线索">
      <div><b>涨跌线索</b><span>{clueBar.time} · {signed(closeChange(clueIndex), '%')}</span></div>
      <p>圆点标记涨跌幅达到 3% 的交易日。点击 K 线固定日期，同日资讯仅供对照。</p>
      {clues?.length ? <ul>{clues.map((item) => <li key={item.id}><a href={`#/news/${item.id}`}>{item.title}</a> <small>{item.publisher}</small></li>)}</ul>
        : <p>{newsClues ? '当前资讯中没有同日线索。' : '场外资讯尚未加载。'}</p>}
    </section>}
    <p className="analysis-chart-note">{line ? '蓝线为分时价，午休区间压缩。' + (showAverage ? ' 棕色虚线为均价。' : '') :
      ((plotLine ? '' : '红涨绿跌。') + (viewLast === last ? ' 横向虚线为图中最新收盘价。' : '')
        + (daily ? ' 成交量上方标记相对前 20 日均量达到 2 倍的交易日。涨跌停标记使用当前交易日行情源限价。' : ''))}
      {oscillator ? ' MACD 副图蓝线为 DIF，棕线为 DEA。' : ''} 滚轮缩放，拖动底部滑块调整范围。</p>
    <details className="chart-table"><summary>查看图表数据表（最近 {Math.min(bars.length, 60)} 条）</summary><div>
      <table><thead><tr>{['时间', ...(line ? ['分时价'] : ['开盘', '最高', '最低', '收盘']), '成交量（手）', ...MA.map(([key]) => key.toUpperCase()), 'DIF', 'DEA', 'MACD'].map((label) => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{bars.slice(-60).reverse().map((bar) => <tr key={bar.time}><td>{bar.time}</td>
          {!line && <><td>{format(bar.open)}</td><td>{format(bar.high)}</td><td>{format(bar.low)}</td></>}
          <td>{format(bar.close)}</td><td>{format(bar.volume, 0)}</td>
          {[...MA.map(([key]) => bar[key]), bar.dif, bar.dea, bar.macd].map((v, i) =>
            <td key={i}>{format(v, i >= MA.length ? 4 : 2)}</td>)}</tr>)}</tbody></table>
    </div></details>
  </>;
}
