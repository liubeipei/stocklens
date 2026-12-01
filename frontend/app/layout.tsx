import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'StockLens 股镜｜A 股研究工作台',
  description: '聚合 A 股演示行情、历史走势、公司信息与资讯的轻量研究工作台。',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
