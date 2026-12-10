'use client';

import { useEffect, useRef } from 'react';
import { init, use, type EChartsCoreOption, type ECharts } from 'echarts/core';
import { BarChart, CandlestickChart, LineChart, ScatterChart } from 'echarts/charts';
import { DataZoomComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

use([BarChart, CandlestickChart, LineChart, ScatterChart, DataZoomComponent, GridComponent, LegendComponent,
  MarkAreaComponent, MarkLineComponent, MarkPointComponent, TooltipComponent, CanvasRenderer]);

export default function FinanceCanvas({ option, className, label, panes = 1, onHover, onChoose, onKeyDown, onZoom, zoomReset = 0 }: {
  option: EChartsCoreOption; className: string; label: string; panes?: number;
  onHover?: (index: number | null) => void; onChoose?: (index: number) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  onZoom?: (first: number, last: number) => void; zoomReset?: number;
}) {
  const root = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const latest = useRef({ panes, onHover, onChoose, onZoom });
  latest.current = { panes, onHover, onChoose, onZoom };

  useEffect(() => {
    if (!root.current) return;
    const element = root.current;
    const instance = init(element, undefined, { renderer: 'canvas' });
    chart.current = instance;
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(element);
    const zr = instance.getZr();

    function point(x: number, y: number) {
      for (let pane = 0; pane < latest.current.panes; pane++) {
        if (instance.containPixel({ gridIndex: pane }, [x, y])) {
          const index = instance.convertFromPixel({ xAxisIndex: pane }, x);
          return typeof index === 'number' && Number.isFinite(index) ? Math.round(index) : null;
        }
      }
      return null;
    }

    zr.on('mousemove', (event) => latest.current.onHover?.(point(event.offsetX, event.offsetY)));
    zr.on('globalout', () => latest.current.onHover?.(null));
    zr.on('click', (event) => {
      const index = point(event.offsetX, event.offsetY);
      if (index != null) latest.current.onChoose?.(index);
    });
    instance.on('datazoom', () => {
      const notifyZoom = latest.current.onZoom;
      if (!notifyZoom) return;
      const ranges = instance.getOption().dataZoom;
      if (!Array.isArray(ranges)) return;
      const { startValue, endValue } = ranges[0] ?? {};
      if (Number.isInteger(startValue) && Number.isInteger(endValue)) {
        notifyZoom(startValue, endValue);
      }
    });
    return () => { resize.disconnect(); instance.dispose(); chart.current = null; };
  }, []);

  useEffect(() => {
    chart.current?.setOption(option, { replaceMerge: ['series', 'xAxis', 'yAxis', 'grid'], silent: true });
  }, [option]);

  useEffect(() => {
    if (zoomReset) chart.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
  }, [zoomReset]);

  return <div ref={root} className={className} role="group" aria-label={label}
    tabIndex={onKeyDown ? 0 : undefined} onKeyDown={onKeyDown} onBlur={() => onHover?.(null)}/>;
}
