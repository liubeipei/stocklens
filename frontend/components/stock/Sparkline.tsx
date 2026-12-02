'use client';

export const UP = '#d64545';
export const DOWN = '#1f9d6b';

/** Tiny Apple-Stocks style trend line with a dashed previous-close baseline. */
export default function Sparkline({ closes, reference, width = 72, height = 30 }: {
  closes: number[]; reference: number; width?: number; height?: number;
}) {
  if (closes.length < 2) return <span style={{ width, height, display: 'inline-block' }} aria-hidden/>;
  const min = Math.min(...closes, reference), max = Math.max(...closes, reference);
  const span = max - min || 1;
  const x = (index: number) => (index / (closes.length - 1)) * width;
  const y = (value: number) => height - 2 - ((value - min) / span) * (height - 4);
  const color = closes[closes.length - 1] >= reference ? UP : DOWN;
  const path = closes.map((value, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
  return <svg className="sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden focusable="false">
    <line x1="0" x2={width} y1={y(reference)} y2={y(reference)} stroke="#b9b9c0" strokeWidth="1" strokeDasharray="1.5 2.5"/>
    <path d={path} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round"/>
  </svg>;
}
