'use client';

import { useId, useMemo, useState } from 'react';
import { DOWN, UP } from './Sparkline';

export type Point = { date: string; open: number; high: number; low: number; close: number; volume: number };
export type Period = '1d' | '1w' | '1m' | '3m' | '6m' | 'ytd' | '1y' | '2y' | '5y' | '10y' | 'all';
export const PERIODS: Array<[Period, string]> = [
  ['1d', '1天'], ['1w', '1周'], ['1m', '1个月'], ['3m', '3个月'], ['6m', '6个月'],
  ['ytd', '年初至今'], ['1y', '1年'], ['2y', '2年'], ['5y', '5年'], ['10y', '10年'], ['all', '全部'],
];

const W = 920, H = 400, LEFT = 8, RIGHT = 62, TOP = 14, PRICE_BOTTOM = 312, VOL_TOP = 326, VOL_BOTTOM = 366;
const MAX_POINTS = 480;
const price = (value: number) => value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function niceTicks(min: number, max: number, count = 5) {
  const step0 = (max - min) / (count - 1);
  const pow = 10 ** Math.floor(Math.log10(step0 || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((candidate) => candidate >= step0) ?? step0;
  const first = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let value = first; value <= max + 1e-9; value += step) ticks.push(value);
  return ticks;
}

function downsample(points: Point[]) {
  if (points.length <= MAX_POINTS) return points;
  const size = Math.ceil(points.length / MAX_POINTS);
  const out: Point[] = [];
  for (let start = 0; start < points.length; start += size) {
    const group = points.slice(start, start + size);
    out.push({ date: group[group.length - 1].date, open: group[0].open, high: Math.max(...group.map((p) => p.high)),
      low: Math.min(...group.map((p) => p.low)), close: group[group.length - 1].close, volume: group.reduce((sum, p) => sum + p.volume, 0) });
  }
  return out;
}

function axisLabels(points: Point[], granularity: string): Array<[number, string]> {
  const last = points.length - 1;
  if (granularity === 'minute') {
    return [0, 60, 121, 180, 240].filter((i) => i <= last).map((i) => [i, points[i].date.slice(11)]);
  }
  const labels: Array<[number, string]> = [];
  const long = granularity === 'week';
  for (let k = 0; k < 5; k++) {
    const index = Math.round((last * k) / 4);
    const date = points[index].date;
    labels.push([index, long ? `${date.slice(0, 4)}/${Number(date.slice(5, 7))}` : `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`]);
  }
  return labels;
}

export default function StockChart({ points: raw, reference, granularity, period, onPeriod, loading, onHover }: {
  points: Point[]; reference: number; granularity: string; period: Period; loading: boolean;
  onPeriod: (period: Period) => void; onHover: (point: Point | null, change: number | null) => void;
}) {
  const gradientId = useId().replace(/:/g, '');
  const [hovered, setHovered] = useState<number | null>(null);
  const points = useMemo(() => downsample(raw), [raw]);
  const geometry = useMemo(() => {
    if (points.length < 2) return null;
    const closes = points.map((p) => p.close);
    const intraday = granularity === 'minute';
    let min = Math.min(...closes), max = Math.max(...closes);
    if (intraday || period === '1w') { min = Math.min(min, reference); max = Math.max(max, reference); }
    const pad = (max - min || max * 0.02) * 0.12;
    min -= pad; max += pad;
    const x = (i: number) => LEFT + (i / (points.length - 1)) * (W - LEFT - RIGHT);
    const y = (v: number) => TOP + ((max - v) / (max - min)) * (PRICE_BOTTOM - TOP);
    const maxVolume = Math.max(...points.map((p) => p.volume), 1);
    return { min, max, x, y, maxVolume, ticks: niceTicks(min, max) };
  }, [points, reference, granularity, period]);

  if (!geometry) return <div className="empty-state">暂无行情数据</div>;
  const { x, y, ticks, maxVolume } = geometry;
  const last = points[points.length - 1];
  const color = last.close >= reference ? UP : DOWN;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${PRICE_BOTTOM} L${x(0).toFixed(1)},${PRICE_BOTTOM} Z`;
  const showReference = granularity === 'minute' || period === '1w';
  const refY = y(reference);
  const active = hovered == null ? null : points[hovered];
  const barWidth = Math.max(1.2, ((W - LEFT - RIGHT) / points.length) * 0.62);

  const move = (event: React.PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const index = Math.round(ratio * (points.length - 1));
    setHovered(index);
    onHover(points[index], points[index].close - reference);
  };
  const leave = () => { setHovered(null); onHover(null, null); };

  return <div className="apple-chart">
    <div className="period-tabs" role="tablist" aria-label="图表周期">
      {PERIODS.map(([value, label]) => <button key={value} role="tab" aria-selected={period === value}
        className={period === value ? 'selected-period' : ''} onClick={() => onPeriod(value)}>{label}</button>)}
    </div>
    <div className={`apple-chart-canvas ${loading ? 'is-loading' : ''}`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`价格走势图，共 ${points.length} 个数据点`} onPointerLeave={leave}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".34"/><stop offset="1" stopColor={color} stopOpacity="0"/>
          </linearGradient>
        </defs>
        {ticks.map((tick) => <g key={tick}>
          <line x1={LEFT} x2={W - RIGHT} y1={y(tick)} y2={y(tick)} className="grid-line"/>
          <text x={W - RIGHT + 8} y={y(tick) + 4} className="chart-axis-text">{price(tick)}</text>
        </g>)}
        {axisLabels(points, granularity).map(([index, label]) => <g key={index}>
          <line x1={x(index)} x2={x(index)} y1={PRICE_BOTTOM} y2={VOL_BOTTOM + 4} className="grid-line vertical"/>
          <text x={Math.min(Math.max(x(index), LEFT + 14), W - RIGHT - 14)} y={H - 8} textAnchor="middle" className="chart-axis-text">{label}</text>
        </g>)}
        <path d={area} fill={`url(#${gradientId})`}/>
        {showReference && <g>
          <line x1={LEFT} x2={W - RIGHT} y1={refY} y2={refY} className="reference-line"/>
          <rect x={W - RIGHT + 2} y={refY - 9} width="58" height="18" rx="4" className="reference-tag"/>
          <text x={W - RIGHT + 31} y={refY + 4} textAnchor="middle" className="reference-text">{price(reference)}</text>
        </g>}
        {points.map((p, i) => <rect key={i} x={x(i) - barWidth / 2} y={VOL_BOTTOM - (p.volume / maxVolume) * (VOL_BOTTOM - VOL_TOP)}
          width={barWidth} height={(p.volume / maxVolume) * (VOL_BOTTOM - VOL_TOP)} fill={p.close >= (i ? points[i - 1].close : p.open) ? UP : DOWN} opacity=".38"/>)}
        <path d={line} fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"/>
        <circle cx={x(points.length - 1)} cy={y(last.close)} r="3.4" fill={color}/>
        {active && <g pointerEvents="none">
          <line x1={x(hovered!)} x2={x(hovered!)} y1={TOP} y2={VOL_BOTTOM} className="crosshair"/>
          <circle cx={x(hovered!)} cy={y(active.close)} r="5" fill="#fff" stroke={color} strokeWidth="2.4"/>
          <g transform={`translate(${Math.min(Math.max(x(hovered!) - 62, LEFT), W - RIGHT - 126)},${Math.max(y(active.close) - 62, 4)})`}>
            <rect width="124" height="48" rx="9" className="tooltip-box"/>
            <text x="10" y="19" className="chart-tooltip-date">{granularity === 'minute' ? active.date.slice(5) : active.date}</text>
            <text x="10" y="39" className="chart-tooltip-value">{price(active.close)}</text>
          </g>
        </g>}
        <rect x={LEFT} y={TOP} width={W - LEFT - RIGHT} height={VOL_BOTTOM - TOP} fill="transparent" onPointerMove={move} onPointerDown={move}/>
      </svg>
    </div>
    <details className="chart-table"><summary>查看图表数据表（最近 {Math.min(raw.length, 60)} 条）</summary><div>
      <table><thead><tr><th>时间</th><th>开盘</th><th>最高</th><th>最低</th><th>收盘</th><th>成交量</th></tr></thead>
        <tbody>{raw.slice(-60).map((p) => <tr key={p.date}><td>{p.date}</td><td>{p.open}</td><td>{p.high}</td><td>{p.low}</td><td>{p.close}</td><td>{p.volume.toLocaleString()}</td></tr>)}</tbody></table>
    </div></details>
  </div>;
}
