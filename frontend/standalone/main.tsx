import React from 'react';
import { createRoot } from 'react-dom/client';
import StockWorkspace from '../components/stock/StockWorkspace';
import '../app/globals.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StockWorkspace />
  </React.StrictMode>,
);
