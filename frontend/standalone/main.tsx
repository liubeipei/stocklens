import React from 'react';
import { createRoot } from 'react-dom/client';
import StockWorkspace from '../components/stock/StockWorkspace';
import AnnouncementDetail from '../components/stock/AnnouncementDetail';
import '../app/globals.css';

const detail = /^\/announcements\/([^/]+)\/([^/]+)\/?$/.exec(window.location.pathname);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {detail ? <AnnouncementDetail code={detail[1]} articleId={detail[2]}/> : <StockWorkspace/>}
  </React.StrictMode>,
);
