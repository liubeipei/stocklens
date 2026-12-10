'use client';

import { useEffect, useState } from 'react';

type Blogger = {
  id: string; name: string; platform: string; platform_label: string; home_url: string;
  avatar_url: string | null; summary: string; fetch_status: string;
};
type Item = { id: string; title: string; publisher: string; published_at: string | null; clean_text: string };
type ApiResult<T> = { data?: T; error?: { message?: string } };
type Detail = {
  blogger: Blogger; items: Item[]; status: 'live' | 'cached' | 'stale' | 'empty';
  checked_at: string | null; stats: { fetched: number; inserted: number; skipped: number } | null;
  window_days: number; hint: string;
};

const snippet = (text: string) => { const line = text.split(/\n\n+/)[0].trim(); return line.length > 110 ? `${line.slice(0, 110)}…` : line; };
const statusText = { live: '同步完成', cached: '已读取已保存记录', stale: '信源暂不可用，显示已保存记录', empty: '已订阅，暂时没有新文章' };

function Avatar({ person }: { person: Blogger }) {
  const [failed, setFailed] = useState(false);
  if (!person.avatar_url || failed) return <span className="blogger-avatar" aria-hidden="true">{person.name.slice(0, 1)}</span>;
  return <img className="blogger-avatar" src={person.avatar_url} alt="" onError={() => setFailed(true)}/>;
}

function useBloggers(api: string) {
  const [people, setPeople] = useState<Blogger[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${api}/api/bloggers`, { signal: controller.signal })
      .then((response) => response.json() as Promise<ApiResult<{ bloggers: Blogger[] }>>)
      .then((body) => {
        if (!body.data) throw new Error(body.error?.message ?? '暂时无法读取订阅号名单');
        setPeople(body.data.bloggers);
      })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法读取订阅号名单'); });
    return () => controller.abort();
  }, [api]);
  return { people, error };
}

export function BloggerSidebar({ api }: { api: string }) {
  const { people, error } = useBloggers(api);
  return <section aria-labelledby="stock-bloggers-heading">
    <div className="section-title"><h2 id="stock-bloggers-heading">订阅号</h2><a href="#bloggers">查看全部</a></div>
    {!people?.length && <p className="empty-mini" role="status">{error || (people ? '暂无订阅号' : '正在读取订阅号…')}</p>}
    {!!people?.length && <ul className="stock-bloggers">
      {people.slice(0, 5).map((person) => <li key={person.id}>
        <a href={`#bloggers/${person.id}`}>
          <Avatar person={person}/><span><b>{person.name}</b><small>{person.platform_label}</small></span>
        </a>
      </li>)}
    </ul>}
  </section>;
}

export default function BloggerBoard({ api, initialPerson }: { api: string; initialPerson?: string }) {
  const { people, error } = useBloggers(api);
  const [selection, setSelected] = useState(initialPerson);
  const selected = people?.find((person) => person.id === selection)?.id ?? people?.[0]?.id;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setDetail(null);
    setDetailError('');
    fetch(`${api}/api/bloggers/${selected}`, { method: refresh ? 'POST' : 'GET', signal: controller.signal })
      .then((response) => response.json() as Promise<ApiResult<Detail>>)
      .then((body) => {
        if (!body.data) throw new Error(body.error?.message ?? '暂时无法读取这个订阅号');
        setDetail(body.data);
      })
      .catch((cause) => { if (!controller.signal.aborted) setDetailError(cause instanceof Error ? cause.message : '暂时无法读取这个订阅号'); });
    return () => controller.abort();
  }, [api, selected, refresh]);

  return <section className="announcement-feed offsite blogger-board" aria-labelledby="blogger-heading">
    <header className="announcement-heading">
      <div><h2 id="blogger-heading">订阅号</h2><p>JuFlow 已订阅的公开账号。头像和名称来自调研名单，文章来自 JuFlow 已抓取的内容。</p></div>
    </header>
    {error && <p className="announcement-status" role="alert">{error}</p>}
    {!people && !error && <p className="announcement-status" role="status">正在读取订阅号名单…</p>}
    {people && !people.length && <p className="announcement-help">还没有订阅号。</p>}
    {people && people.length > 0 && <div className="blogger-layout">
      <div className="blogger-people" role="listbox" aria-label="订阅号">
        {people.map((person) => <button key={person.id} type="button" role="option" aria-selected={selected === person.id}
          className="blogger-card" title={person.name} onClick={() => { setRefresh(0); setSelected(person.id); }}>
          <Avatar person={person}/>
          <b>{person.name}</b>
        </button>)}
      </div>
      <div className="blogger-timeline">
        {detail && <>
          <div className="blogger-profile">
            <Avatar person={detail.blogger}/>
            <div>
              <h3>{detail.blogger.name}</h3>
              <p>{detail.blogger.summary}</p>
              <p className="offsite-label">{detail.blogger.platform_label}
                {detail.blogger.home_url.startsWith('http') && detail.blogger.platform !== 'wechat_mp' && <> · <a href={detail.blogger.home_url} target="_blank" rel="noreferrer">主页</a></>}
              </p>
            </div>
            <button type="button" onClick={() => setRefresh((value) => value + 1)}>同步这位</button>
          </div>
          <p className="announcement-status" role="status">{statusText[detail.status]} · 近 {detail.window_days} 天{detail.items.length ? ` · ${detail.items.length} 条` : ''}</p>
          {detail.stats && <p className="offsite-label">本次处理 {detail.stats.fetched} 条 · 新增 {detail.stats.inserted} 条 · 去重或过滤 {detail.stats.skipped} 条</p>}
          {!detail.items.length && <p className="announcement-help">{detail.hint}</p>}
          <ul className="announcement-list offsite-list">
            {detail.items.map((item) => <li key={item.id}>
              <a className="news-link" href={`#/news/${item.id}`}>
                <strong>{item.title}</strong>
                <small>{item.publisher} · {item.published_at ?? '未提供时间'}</small>
                <span className="news-snippet">{snippet(item.clean_text)}</span>
              </a>
            </li>)}
          </ul>
        </>}
        {!detail && !detailError && selected && <p className="announcement-status" role="status">正在读取文章…</p>}
        {detailError && <p className="announcement-status" role="alert">{detailError} <button type="button" onClick={() => setRefresh((value) => value + 1)}>重试</button></p>}
      </div>
    </div>}
  </section>;
}
