'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, ChevronLeft, Clock, ExternalLink, Flame, ImageIcon, LoaderCircle, MessageSquareQuote, ShieldAlert, X } from 'lucide-react';
import Sparkline from './Sparkline';

type Metric = { name: string; value: string; unit: string; evidence: string };
type Mention = { code: string; name: string };
type Related = { id: string; kind: NewsItem['kind']; title: string; publisher: string; published_at: string | null };
export type NewsItem = {
  id: string; kind: 'news' | 'policy' | 'social' | 'juflow' | 'market' | 'blogger'; title: string; publisher: string; url: string;
  published_at: string | null; coverage: 'excerpt' | 'body' | 'post' | 'reply'; clean_text: string; raw_text: string;
  metrics: Metric[]; verification: 'single_source' | 'official_origin' | 'user_opinion';
  relevance: 'direct' | 'mention' | 'macro' | 'community' | 'market' | 'profile';
  sentiment: 'positive' | 'negative' | 'uncertain' | 'not_applicable'; sentiment_evidence: string[];
  engagement?: number; mentions?: Mention[]; images?: string[]; related?: Related[];
};
type Spark = { code: string; previous_close: number; closes: number[] };

export const kindLabel: Record<NewsItem['kind'], string> = { news: '财经新闻', policy: '国家政策', social: '股吧讨论', juflow: 'JuFlow 订阅', market: '市场快讯', blogger: '订阅号' };
const verification = { single_source: '单一来源 · 待交叉核验', official_origin: '政府网站原始来源', user_opinion: '用户观点 · 未核验' };
const relevance = { direct: '标题命中个股', mention: '检索相关', macro: '政策背景', community: '个股讨论区', market: '全市场快讯', profile: '订阅号主页' };
const sentimentScale = [['positive', '正向'], ['uncertain', '难判断'], ['negative', '负向']] as const;
const bodyTitle = (item: NewsItem) => item.kind === 'social' ? (item.coverage === 'reply' ? '评论正文' : '帖子正文')
  : item.coverage === 'body' ? (item.kind === 'policy' ? '政策正文' : '正文') : item.kind === 'juflow' || item.kind === 'blogger' ? '订阅摘要' : '摘要';

export function goBack() {
  if (window.history.length > 1) window.history.back();
  else window.location.hash = '#news';
}

function ago(stamp: string | null) {
  if (!stamp || !/\d{2}:\d{2}/.test(stamp)) return '';
  const minutes = Math.round((Date.now() - new Date(`${stamp.replace(' ', 'T')}+08:00`).getTime()) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return '';
  if (minutes < 60) return `${Math.max(minutes, 1)} 分钟前`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)} 小时前` : `${Math.floor(minutes / 1440)} 天前`;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default function NewsDetail({ id, api, known, onOpenStock }: {
  id: string; api: string; known: Record<string, string>; onOpenStock: (code: string) => void;
}) {
  const [state, setState] = useState<{ item: NewsItem } | { error: string } | null>(null);
  const [sparks, setSparks] = useState<Record<string, Spark>>({});
  const [broken, setBroken] = useState<string[]>([]);
  const [zoom, setZoom] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState(null); setBroken([]); setZoom(null); setSparks({});
    fetch(`${api}/api/news/${id}`, { signal: controller.signal, headers: { Accept: 'application/json' } })
      .then(async (response) => {
        const body = await response.json().catch(() => null) as { data?: NewsItem; error?: { message?: string } } | null;
        if (!response.ok || !body?.data) throw new Error(body?.error?.message ?? '暂时无法读取这条资讯');
        setState({ item: body.data });
        document.title = `${body.data.title}｜StockLens 股镜`;
      })
      .catch((cause) => { if (!controller.signal.aborted) setState({ error: cause instanceof Error ? cause.message : '暂时无法读取这条资讯' }); });
    return () => { controller.abort(); document.title = 'StockLens 股镜｜A 股研究工作台'; };
  }, [api, id]);

  // Mini charts for the related stocks we have quotes for (waits until the watchlist names are known).
  const codes = (state && 'item' in state ? state.item.mentions ?? [] : []).map((mention) => mention.code).filter((code) => known[code]).join(',');
  useEffect(() => {
    if (!codes) return;
    const controller = new AbortController();
    fetch(`${api}/api/stocks/sparklines?codes=${codes}`, { signal: controller.signal })
      .then((response) => response.json() as Promise<{ data?: Spark[] }>)
      .then((payload) => setSparks(Object.fromEntries((payload.data ?? []).map((spark) => [spark.code, spark]))))
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, codes]);

  useEffect(() => {
    if (!zoom) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [zoom]);

  const item = state && 'item' in state ? state.item : null;
  const images = (item?.images ?? []).filter((src) => !broken.includes(src));
  const highlight = useMemo(() => {
    const terms = (item?.metrics ?? []).map((metric) => `${escape(metric.value)}\\s*${escape(metric.unit)}`);
    return terms.length ? new RegExp(`(${terms.join('|')})`, 'g') : null;
  }, [item]);
  const minutes = item ? Math.max(1, Math.round(item.clean_text.length / 400)) : 0;
  const hurt = (src: string) => setBroken((previous) => previous.includes(src) ? previous : [...previous, src]);

  return <article className="news-detail" aria-labelledby="news-title">
    <button type="button" className="back-link" onClick={goBack}><ChevronLeft size={18}/>返回</button>
    {!state && <p className="announcement-status" role="status"><LoaderCircle className="spin" size={16}/> 正在读取资讯…</p>}
    {state && 'error' in state && <p className="announcement-status" role="alert">{state.error} <a href="#news">回到资讯舆情</a></p>}
    {item && <>
      <header className="news-hero" data-kind={item.kind}>
        <p className="news-meta"><span className="kind-pill">{kindLabel[item.kind]}</span><b>{item.publisher}</b>
          <span><Clock size={14}/>{item.published_at ?? '未提供时间'}{ago(item.published_at) && ` · ${ago(item.published_at)}`}</span>
          <span>约 {minutes} 分钟读完</span></p>
        <h1 id="news-title">{item.title}</h1>
        <div className="signal-row">
          <span className={`signal ${item.verification}`}>{item.verification === 'official_origin' ? <BadgeCheck size={15}/> : <ShieldAlert size={15}/>}{verification[item.verification]}</span>
          <span className="signal neutral">{relevance[item.relevance]}</span>
          {!!item.engagement && <span className="signal hot"><Flame size={15}/>互动 {item.engagement}</span>}
          {images.length > 0 && <span className="signal neutral"><ImageIcon size={15}/>{images.length} 张配图</span>}
        </div>
        {item.kind === 'social' && <div className="sentiment-scale" aria-label={`情绪判断：${sentimentScale.find(([key]) => key === item.sentiment)?.[1] ?? '未分析'}`}>
          <MessageSquareQuote size={16}/>
          {sentimentScale.map(([key, label]) => <span key={key} className={item.sentiment === key ? `on ${key}` : ''}>{label}</span>)}
          {item.sentiment_evidence.length > 0 && <small>线索：{item.sentiment_evidence.join('、')}</small>}
        </div>}
      </header>

      {images.length > 0 && <section className="news-gallery" aria-label="资讯配图">
        <figure className="news-cover"><button type="button" onClick={() => setZoom(images[0])} aria-label="放大查看配图">
          <img src={images[0]} alt={`${item.title} 配图`} referrerPolicy="no-referrer" loading="lazy" onError={() => hurt(images[0])}/></button>
          <figcaption>配图来自原文 · 点击放大</figcaption></figure>
        {images.length > 1 && <div className="gallery-grid">{images.slice(1).map((src) => <button key={src} type="button" onClick={() => setZoom(src)} aria-label="放大查看配图">
          <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => hurt(src)}/></button>)}</div>}
      </section>}

      {item.metrics.length > 0 && <section className="news-section"><h2>关键数字</h2>
        <div className="metric-cards">{item.metrics.map((metric) => <div className="metric-card" key={`${metric.name}-${metric.value}-${metric.unit}`}>
          <span>{metric.name}</span><strong>{metric.value}<small>{metric.unit}</small></strong><p>{metric.evidence}</p></div>)}</div>
      </section>}

      <section className="news-section"><h2>{bodyTitle(item)}</h2>
        <div className="news-body">{item.clean_text.split(/\n\n+/).map((paragraph, index) => <p key={index}>
          {highlight ? paragraph.split(highlight).map((part, partIndex) => partIndex % 2 ? <mark key={partIndex}>{part}</mark> : <Fragment key={partIndex}>{part}</Fragment>) : paragraph}</p>)}</div>
        <details className="offsite-raw"><summary>查看原始文本（清洗前）</summary><pre>{item.raw_text}</pre></details>
      </section>

      {item.mentions && item.mentions.length > 0 && <section className="news-section"><h2>相关个股</h2>
        <div className="stock-cards">{item.mentions.map((mention) => {
          const spark = sparks[mention.code];
          const last = spark?.closes[spark.closes.length - 1];
          const change = spark && last != null ? (last / spark.previous_close - 1) * 100 : null;
          return known[mention.code]
            ? <button key={mention.code} type="button" className="stock-card" onClick={() => onOpenStock(mention.code)}>
                <span><b>{known[mention.code]}</b><small>{mention.code}</small></span>
                {spark ? <Sparkline closes={spark.closes} reference={spark.previous_close}/> : <span className="spark-placeholder"/>}
                {change != null && <em className={`pill solid ${change < 0 ? 'down' : 'up'}`}>{change > 0 ? '+' : ''}{change.toFixed(2)}%</em>}
              </button>
            : <div key={mention.code} className="stock-card plain"><span><b>{mention.name || '相关个股'}</b><small>{mention.code}</small></span><small>暂无行情</small></div>;
        })}</div>
      </section>}

      <a className="detail-button source-button" href={item.url} target="_blank" rel="noreferrer">
        {item.coverage === 'reply' ? '打开评论所在帖子' : '查看来源原文'}<ExternalLink size={16}/></a>

      {item.related && item.related.length > 0 && <section className="news-section"><h2>相关资讯</h2>
        <ul className="related-news">{item.related.map((related) => <li key={related.id}><a href={`#/news/${related.id}`}>
          <strong>{related.title}</strong><small><span className="offsite-badge">{kindLabel[related.kind]}</span>{related.publisher} · {related.published_at ?? '未提供时间'}</small></a></li>)}</ul>
      </section>}
      <p className="panel-hint">内容来自公开信源，经清洗与去重后保存；配图直接引用原网站，仅供研究参考，不构成投资建议。</p>
    </>}
    {zoom && <div className="lightbox" role="dialog" aria-label="配图预览" onClick={() => setZoom(null)}>
      <button type="button" aria-label="关闭预览" onClick={() => setZoom(null)}><X size={22}/></button>
      <img src={zoom} alt="配图预览" referrerPolicy="no-referrer"/></div>}
  </article>;
}
