'use client';

import { useMemo, useState, type MouseEvent } from 'react';
import { DOWN, UP } from './Sparkline';
import type { StockNewsClue } from './OffsiteFeed';

export type MarketBar = {
  time: string; open: number | null; high: number | null; low: number | null; close: number; volume: number;
  average?: number | null; amount?: number | null; turnover_rate?: number | null; reference?: number | null;
  ma5: number | null; ma10: number | null; ma20: number | null; ma30?: number | null; ma60?: number | null;
  dif: number | null; dea: number | null; macd: number | null; volume_spike: boolean; volume_ratio: number | null;
};

const W = 960, LEFT = 20, RIGHT = 875, TOP = 20, PRICE = 265, VOL_TOP = 294, VOL = 352, MACD_TOP = 379, MACD = 477;
const CLOSE = '#2469c9', AVG = '#aa751b', NEUTRAL = '#7890a6';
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

function path(values: (number | null | undefined)[], x: (i: number) => number, y: (v: number) => number) {
  let open = false;
  return values.map((value, i) => {
    if (value == null) { open = false; return ''; }
    const command = open ? 'L' : 'M';
    open = true;
    return command + x(i).toFixed(1) + ',' + y(value).toFixed(1);
  }).join(' ');
}

export default function AnalysisChart({ history, visibleCount, periodLabel, line, intraday, daily, reference, movingAverages, oscillator, selectRange, showClues, newsClues }: {
  history: MarketBar[]; visibleCount: number; periodLabel: string; line: boolean; intraday: boolean; daily: boolean;
  reference: number | null; movingAverages: boolean; oscillator: boolean;
  selectRange: boolean; showClues: boolean; newsClues?: StockNewsClue[];
}) {
  const [cursor, setCursor] = useState<number | null>(null);
  const [pinnedTime, setPinned] = useState<string | null>(null);
  const [startTime, setStart] = useState<string | null>(null);
  const [endTime, setEnd] = useState<string | null>(null);
  const bars = history.slice(-visibleCount);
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
  const pinned = indexAt(pinnedTime);
  const start = indexAt(startTime);
  const end = indexAt(endTime);
  const last = bars.length - 1;
  const selected = Math.min(cursor ?? pinned ?? last, last);
  const active = bars[selected];
  const bottom = oscillator ? MACD : VOL;
  const height = bottom + 28;
  const x = (i: number) => LEFT + (i + 0.5) * (RIGHT - LEFT) / bars.length;
  const prices = bars.flatMap((bar) => {
    const range = line ? [bar.close, bar.average] : [bar.low, bar.high];
    return [...range, ...(movingAverages ? MA.map(([key]) => bar[key]) : [])].filter((value): value is number => value != null);
  });
  if (line && reference != null) prices.push(reference);
  const low = Math.min(...prices), high = Math.max(...prices);
  const pad = Math.max((high - low) * .08, high * .0005, .01);
  const y = (value: number) => TOP + (high + pad - value) * (PRICE - TOP) / (high - low + 2 * pad);
  const maxVolume = Math.max(1, ...bars.map((bar) => bar.volume), ...volumeAverages.flatMap(({ values }) => values.map((value) => value ?? 0)));
  const volumeY = (value: number) => VOL - value / maxVolume * (VOL - VOL_TOP);
  const maxOsc = Math.max(.001, ...bars.flatMap((bar) => [bar.dif, bar.dea, bar.macd].map((value) => Math.abs(value ?? 0))));
  const oscillatorY = (value: number) => (MACD + MACD_TOP) / 2 - value * (MACD - MACD_TOP - 12) / (2 * maxOsc);
  const width = Math.max(1.2, Math.min(14, (RIGHT - LEFT) / bars.length * .67));
  const priceTicks = Array.from({ length: 5 }, (_, i) => low + (high - low) * i / 4);
  const sessions = intraday ? bars.flatMap((bar, i) => i === 0 || bar.time.slice(0, 10) !== bars[i - 1].time.slice(0, 10) ? [i] : []) : [];
  const multiDay = sessions.length > 1;
  const timeTicks = line && multiDay ? sessions : [...new Set(Array.from({ length: 5 }, (_, i) => Math.round(i * last / 4)))];
  const showMacd = bars.some((bar) => bar.macd != null);
  const axisTime = (value: string) => intraday ? multiDay ? value.slice(5, line ? 10 : 16) : value.slice(11, 16)
    : daily ? value.slice(5) : periodLabel === '年 K' ? value.slice(0, 4) : value.slice(0, 10);
  const pricePanelName = periodLabel + (line ? '走势' : '线图');
  const barColor = (bar: MarketBar, index: number) => tone(bar.close - ((line ? bars[index - 1]?.close : bar.open) ?? bar.close));
  const showAverage = bars.some((bar) => bar.average != null);
  const previousClose = (i: number) => line ? bars[i].reference ?? reference : bars[i - 1]?.close ?? reference;
  const closeChange = (i: number) => {
    const base = previousClose(i);
    return base ? (bars[i].close - base) / base * 100 : null;
  };
  const change = closeChange(selected);
  const base = previousClose(selected);
  const clueIndex = Math.min(pinned ?? selected, last);
  const clueBar = bars[clueIndex];
  const clues = showClues ? newsClues?.filter((item) => item.date === clueBar.time).slice(0, 3) : undefined;
  const rangeEnd = end ?? cursor ?? start ?? last;
  const leftEdge = Math.min(start ?? rangeEnd, rangeEnd, last);
  const rightEdge = Math.min(Math.max(start ?? rangeEnd, rangeEnd), last);
  const selection = start != null && end != null ? bars.slice(leftEdge, rightEdge + 1) : [];
  const first = selection[0];
  const final = selection.at(-1);

  function pointAt(event: MouseEvent<SVGRectElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(last, Math.floor((event.clientX - left) / width * bars.length)));
  }

  function choose(index: number) {
    const time = bars[index].time;
    if (!selectRange) { setPinned(index === pinned ? null : time); return; }
    if (start == null || end != null) { setStart(time); setEnd(null); }
    else setEnd(time);
  }

  const details = [
    ['时间', active.time],
    ...(!line ? [['开盘价', format(active.open)], ['最高价', format(active.high)], ['最低价', format(active.low)]] : []),
    [line ? '分时价' : '收盘价', format(active.close)],
    ['涨跌额', signed(base ? active.close - base : null), changeClass(change)],
    ['涨跌幅', signed(change, '%'), changeClass(change)],
    ['成交量', `${compact.format(active.volume)}手`],
    ['成交额', active.amount == null ? '—' : `${compact.format(active.amount)}元`],
    ...(!line ? [['换手率', active.turnover_rate == null ? '—' : `${format(active.turnover_rate)}%`]] : []),
  ];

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
    {movingAverages && <div className="analysis-readout" aria-label="价格均线">
      {MA.map(([key, color]) => <span key={key} style={{ color }}>{key.toUpperCase().replace('MA', 'MA ')} <b>{format(active[key])}</b></span>)}
    </div>}
    <div className="analysis-stage">
    <div className="analysis-canvas">
      <svg viewBox={'0 0 ' + W + ' ' + height} role="group" aria-label={pricePanelName + '、成交量' + (oscillator ? '和 MACD' : '')}>
        {[...new Set(priceTicks)].map((value) => <g key={value}>
          <line x1={LEFT} x2={RIGHT} y1={y(value)} y2={y(value)} className="analysis-gridline"/>
          <text x={RIGHT + 9} y={y(value) + 4}>{format(value)}</text>
        </g>)}
        {timeTicks.map((i) => <g key={i}>
          <line x1={x(i)} x2={x(i)} y1={TOP} y2={bottom} className="analysis-gridline"/>
          <text x={Math.max(LEFT + 21, Math.min(x(i), RIGHT - 21))} y={height - 8} textAnchor="middle">{axisTime(bars[i].time)}</text>
        </g>)}
        {start != null && <rect className="analysis-range-band" x={x(leftEdge) - (RIGHT - LEFT) / bars.length / 2}
          y={TOP} width={(rightEdge - leftEdge + 1) * (RIGHT - LEFT) / bars.length} height={bottom - TOP}/>}
        {line ? <>
          {reference != null && <g>
            <line x1={LEFT} x2={RIGHT} y1={y(reference)} y2={y(reference)} className="analysis-reference"/>
            <text x={LEFT + 4} y={y(reference) - 4}>昨收 {format(reference)}</text>
          </g>}
          <path d={path(bars.map((b) => b.close), x, y)} className="analysis-line" stroke={CLOSE}/>
          <path d={path(bars.map((b) => b.average), x, y)} className="analysis-line" stroke={AVG} strokeDasharray="4 3"/>
        </> : bars.map((bar, i) => {
          if (bar.open == null || bar.high == null || bar.low == null) return null;
          const color = barColor(bar, i);
          return <g key={bar.time} className="analysis-candle">
            <line x1={x(i)} x2={x(i)} y1={y(bar.high)} y2={y(bar.low)} stroke={color}/>
            <rect x={x(i) - width / 2} y={Math.min(y(bar.open), y(bar.close))}
              width={width} height={Math.max(1, Math.abs(y(bar.open) - y(bar.close)))} fill={color}/>
          </g>;
        })}
        {movingAverages && MA.map(([key, color]) =>
          <path key={key} d={path(bars.map((bar) => bar[key]), x, y)} className="analysis-line" stroke={color}/>)}
        {showClues && bars.map((bar, index) => {
          const percent = closeChange(index);
          if (percent == null || Math.abs(percent) < 3) return null;
          return <circle key={bar.time} cx={x(index)} cy={y(bar.close)} r="3.5" fill={tone(percent)} stroke="white"/>;
        })}
        {[maxVolume, maxVolume / 2, 0].map((value) => <g key={value}>
          <line x1={LEFT} x2={RIGHT} y1={volumeY(value)} y2={volumeY(value)} className="analysis-gridline"/>
          <text x={RIGHT + 9} y={value === 0 ? VOL - 2 : volumeY(value) + 4}>{compact.format(value)}</text>
        </g>)}
        {bars.map((bar, i) => {
          const top = volumeY(bar.volume);
          return <g key={bar.time} className="analysis-volume-bar">
            <rect x={x(i) - width / 2} y={top} width={width} height={VOL - top} fill={barColor(bar, i)} opacity=".76"/>
            {bar.volume_spike && <circle cx={x(i)} cy={top - 3} r="2.4" fill={AVG}/>}
          </g>;
        })}
        {volumeAverages.map(({ window, color, values }) =>
          <path key={window} d={path(values, x, volumeY)} className="analysis-line" stroke={color}/>)}
        {oscillator && <g className="analysis-macd-panel">
          {showMacd ? <>
            <line x1={LEFT} x2={RIGHT} y1={oscillatorY(0)} y2={oscillatorY(0)} className="analysis-gridline"/>
            <text x={RIGHT + 9} y={oscillatorY(maxOsc) + 4}>{format(maxOsc, 3)}</text>
            <text x={RIGHT + 9} y={oscillatorY(0) + 4}>0</text>
            <text x={RIGHT + 9} y={oscillatorY(-maxOsc) + 4}>{format(-maxOsc, 3)}</text>
            {bars.map((bar, i) => bar.macd == null ? null :
              <rect key={bar.time} x={x(i) - width / 2} y={Math.min(oscillatorY(0), oscillatorY(bar.macd))}
                width={width} height={Math.abs(oscillatorY(bar.macd) - oscillatorY(0))} fill={tone(bar.macd)} opacity=".65"/>)}
            <path d={path(bars.map((b) => b.dif), x, oscillatorY)} className="analysis-line" stroke={CLOSE}/>
            <path d={path(bars.map((b) => b.dea), x, oscillatorY)} className="analysis-line" stroke={AVG}/>
          </> : <text x={(LEFT + RIGHT) / 2} y={(MACD + MACD_TOP) / 2} textAnchor="middle">数据点不足，累计 34 个后显示</text>}
        </g>}
        {(cursor != null || pinned != null) && <g className="analysis-crosshair" pointerEvents="none">
          <line x1={x(selected)} x2={x(selected)} y1={TOP} y2={bottom}/>
          <line x1={LEFT} x2={RIGHT} y1={y(active.close)} y2={y(active.close)}/>
          <circle cx={x(selected)} cy={y(active.close)} r="4" fill={CLOSE}/>
        </g>}
        <g role="group" aria-label="成交量指标" className="analysis-subchart-heading">
          <rect x={0} y={PRICE + 4} width={W} height={VOL_TOP - PRICE - 8}/>
          <text x={LEFT} y={VOL_TOP - 10}>
            <tspan>成交量 {volumeValue.format(active.volume)}手</tspan>
            {volumeAverages.map(({ window, color, values }) => <tspan key={window} dx={14} fill={color}>
              MA{window} {values[selected] == null ? '—' : `${volumeValue.format(values[selected])}手`}
            </tspan>)}
          </text>
        </g>
        {oscillator && <g role="group" aria-label="MACD 指标" className="analysis-subchart-heading">
          <rect x={0} y={VOL + 3} width={W} height={MACD_TOP - VOL - 7}/>
          <text x={LEFT} y={MACD_TOP - 9}>
            <tspan>MACD（12, 26, 9）</tspan>
            <tspan dx={14} fill={CLOSE}>DIF {format(active.dif, 4)}</tspan>
            <tspan dx={14} fill={AVG}>DEA {format(active.dea, 4)}</tspan>
            <tspan dx={14} fill={tone(active.macd ?? 0)}>MACD {format(active.macd, 4)}</tspan>
          </text>
        </g>}
        <rect x={LEFT} y={TOP} width={RIGHT - LEFT} height={bottom - TOP} fill="transparent" tabIndex={0}
          className="analysis-hit-target" aria-label="使用左右方向键逐条查看行情，按 Enter 选择"
          onPointerMove={(event) => { if (event.pointerType !== 'touch') setCursor(pointAt(event)); }}
          onPointerLeave={() => setCursor(null)}
          onClick={(event) => { const index = pointAt(event); setCursor(index); choose(index); }}
          onBlur={() => setCursor(null)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { setCursor(null); setPinned(null); return; }
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(selected); return; }
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            setCursor(event.key === 'Home' ? 0 : event.key === 'End' ? last :
              Math.max(0, Math.min(last, selected + (event.key === 'ArrowLeft' ? -1 : 1))));
          }}/>
      </svg>
    </div>
    {(cursor != null || pinned != null) && <div className="analysis-tooltip" aria-label="行情明细">
      <dl>{details.map(([label, value, color]) => <div key={label}><dt>{label}</dt><dd className={color}>{value}</dd></div>)}</dl>
    </div>}
    </div>
    {showClues && <section className="analysis-range analysis-clues" aria-label="涨跌线索">
      <div><b>涨跌线索</b><span>{clueBar.time} · {signed(closeChange(clueIndex), '%')}</span></div>
      <p>圆点标记涨跌幅达到 3% 的交易日。点击 K 线固定日期，同日资讯仅供对照。</p>
      {clues?.length ? <ul>{clues.map((item) => <li key={item.id}><a href={`#/news/${item.id}`}>{item.title}</a> <small>{item.publisher}</small></li>)}</ul>
        : <p>{newsClues ? '当前资讯中没有同日线索。' : '场外资讯尚未加载。'}</p>}
    </section>}
    <p className="analysis-chart-note">{line ? '蓝线为分时价，午休区间压缩。' + (showAverage ? ' 棕色虚线为均价。' : '') :
      ('红涨绿跌。' + (daily ? ' 成交量上方的棕色圆点标记相对前 20 日均量达到 2 倍的交易日。' : ''))}
      {oscillator ? ' MACD 副图蓝线为 DIF，棕线为 DEA。' : ''}</p>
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
