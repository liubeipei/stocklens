# StockLens 股镜

StockLens 是面向 A 股学习者与研究人员的轻量行情研究工作台。当前版本使用固定演示数据，重点验证“输入股票代码 → HTTP 请求 → 后端查询 Mock 数据 → 返回 JSON → 前端同步更新”的完整链路；不提供实时行情、交易或投资建议。

## 界面预览

![StockLens 股镜界面，展示东方财富的演示报价、走势和成交量](docs/stocklens-screenshot.png)

## 已实现

- 六位代码与中文名称搜索、搜索建议、格式校验、404 与重试反馈
- 五只预置股票的报价、基础指标、近五日/日/周/月历史走势与成交量
- 悬停图表详情、全屏图表、可访问的数据表替代
- 自选添加/移除及 LocalStorage 持久化
- 公司简介、关键事件、相关股票、资讯分类
- 请求超时、快速切换时取消旧请求、移动端自选抽屉
- 独立 FastAPI Mock API 与可部署的同源站点 API

所有行情、事件与资讯均明确标记为演示内容。

## 技术结构

```text
frontend/  React 19 + TypeScript + Vinext/Vite + Lucide
backend/   FastAPI + Uvicorn + 固定 JSON Mock
docs/      PRD、设计与技术文档
```

前端默认调用同源 `/api`，因此可独立预览和部署。若需要按课程要求验证前后端独立通信，请把 `frontend/.env.example` 复制为 `frontend/.env.local`，保留 `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000`。

## 本地运行

需要 Node.js 22+、pnpm，以及 Python 3.11+。

后端：

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

前端：

```bash
cd frontend
pnpm install
cp .env.example .env.local
pnpm dev
```

打开 `http://localhost:3000`。FastAPI 文档位于 `http://localhost:8000/docs`。

## API

- `GET /api/health`
- `GET /api/stocks/search?q=东方财富`
- `GET /api/stocks/{code}/quote`
- `GET /api/stocks/{code}/history?period=5d|day|week|month`
- `GET /api/stocks/{code}/profile`
- `GET /api/stocks/{code}/news?type=all|news|announcement|discussion|report`
- `GET /api/stocks/{code}/events`
- `GET /api/stocks/{code}/related`

成功响应统一为 `{ "success": true, "source": "mock", "data": ... }`，错误响应统一为 `{ "success": false, "error": ... }`。

## 验证

```bash
cd backend && .venv/bin/python -m pytest -q
cd frontend && pnpm exec tsc --noEmit && pnpm build
```

## 合规说明

项目不包含账户、交易、目标价或预测功能。Mock 资讯来源统一显示为“演示资讯”，所有金额、价格与事件均不得解释为真实市场数据。
