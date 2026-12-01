# StockLens 股镜｜技术实现文档（TECHNICAL）

> V1.0 MVP · 实施约定 · 尚未构建或部署

## 1. 技术选型与架构

React + Vite + TypeScript；Tailwind CSS（可选 shadcn/ui）；Lucide；ECharts；Python FastAPI + Uvicorn + Pydantic；本地 JSON Mock；LocalStorage 保存自选。GitHub 单仓库，前端 Vercel、后端 Render 为建议部署路径，实际套餐、额度及地区访问以部署时为准。

```mermaid
flowchart LR
 U[浏览器 React] -->|HTTPS GET / JSON| A[FastAPI]
 A --> S[StockService]
 S --> R[MockRepository]
 R --> J[JSON Fixtures]
 S -. 后续 .-> T[授权行情/资讯 Provider]
 A -. 后续 .-> M[模型推理 Service]
```

P0 不依赖数据库、账户体系、实时推送或大模型 API。前端不得从本地 fixture 假装后端通信；后端统一拥有行情数据。

## 2. 目录结构

```text
stocklens/
├── docs/
│   ├── 01_PRD.md
│   ├── 02_DESIGN.md
│   └── 03_TECHNICAL.md
├── frontend/
│   ├── src/
│   │   ├── components/{layout,stock,charts,news}/
│   │   ├── pages/StockWorkspace.tsx
│   │   ├── services/api.ts
│   │   ├── hooks/useStock.ts
│   │   ├── types/stock.ts
│   │   ├── styles/tokens.css
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── .env.example
│   ├── package.json
│   └── vite.config.ts
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── routers/stocks.py
│   │   ├── schemas.py
│   │   ├── services/stock_service.py
│   │   ├── repositories/mock_repository.py
│   │   └── mock/stocks.json
│   ├── tests/test_stocks.py
│   ├── requirements.txt
│   └── .env.example
├── .gitignore
└── README.md
```

目录为建议结构。依赖在实际初始化时选择兼容版本并提交锁文件（npm package-lock.json、Python 固定版本 requirements.txt）。

## 3. API 合约

Base URL：本地 `http://localhost:8000`；线上由环境变量提供。UTF-8 JSON。成功统一 `{ "success": true, "source": "mock", "data": ... }`；失败统一 `{ "success": false, "error": { "code": "STOCK_NOT_FOUND", "message": "未找到该股票" } }`。

| 方法与路径 | 参数 | 返回 data | 优先级 |
|---|---|---|---|
| GET /api/health | 无 | {status: "ok"} | P0 |
| GET /api/stocks/search | q（代码或名称） | StockSummary[] | P1 |
| GET /api/stocks/{code}/quote | 六位代码 | Quote | P0 |
| GET /api/stocks/{code}/history | period=5d/day/week/month/intraday；默认 5d | History | P0: 5d；其余 P1 |
| GET /api/stocks/{code}/profile | code | Profile | P1 |
| GET /api/stocks/{code}/news | type=all/news/announcement/discussion/report | NewsItem[] | P1 |
| GET /api/stocks/{code}/events | code | Event[] | P1 |
| GET /api/stocks/{code}/related | code | StockSummary[] | P1 |
| GET /api/market/indices | — | 未定义 | P2 保留 |
| GET /api/stocks/{code}/analysis | — | 未定义 | P2 保留 |

未实现的端点不要返回假成功；保留设计即可。搜索无匹配返回 200 + []，有效格式但未收录代码返回 404，非法代码/周期返回 400，服务异常返回 500。若使用 FastAPI 参数校验默认 422，可通过异常处理器统一为 400；客户端也应兼容 422。

### 3.1 行情示例

`GET /api/stocks/300059/quote`

```json
{
  "success": true,
  "source": "mock",
  "data": {
    "code": "300059", "name": "东方财富", "exchange": "SZSE",
    "currency": "CNY", "as_of": "2026-11-24T15:00:00+08:00",
    "price": 18.01, "previous_close": 18.62,
    "change": -0.61, "change_percent": -3.28,
    "open": 18.50, "high": 18.84, "low": 17.95,
    "volume": 250300000, "turnover_amount": 4572000000,
    "market_cap": null, "turnover_rate": null, "pe_ttm": null
  }
}
```

全部为演示值。`change_percent` 为百分数（-3.28 表示 -3.28%），金额为元，volume 为股；1 手通常按 100 股显示。缺失字段用 null；禁止把缺失值转换为 0。股票代码始终为字符串，保留前导零。

### 3.2 历史行情示例

`GET /api/stocks/300059/history?period=5d`

```json
{
  "success": true, "source": "mock",
  "data": {
    "code": "300059", "period": "5d", "timezone": "Asia/Shanghai",
    "currency": "CNY", "adjustment": "none",
    "points": [
      {"date":"2026-11-18","open":18.10,"high":18.40,"low":18.00,"close":18.30,"volume":200000000},
      {"date":"2026-11-19","open":18.30,"high":18.60,"low":18.20,"close":18.45,"volume":210000000},
      {"date":"2026-11-20","open":18.45,"high":18.80,"low":18.30,"close":18.70,"volume":220000000},
      {"date":"2026-11-23","open":18.70,"high":18.90,"low":18.50,"close":18.62,"volume":230000000},
      {"date":"2026-11-24","open":18.50,"high":18.84,"low":17.95,"close":18.01,"volume":250300000}
    ]
  }
}
```

日线日期 YYYY-MM-DD；分钟线使用带 +08:00 偏移的 `timestamp`，并使用独立 schema（price、volume、可选 turnover_amount）。时间升序、去重；日线末尾与 quote 一致。周/月聚合：首开、最高 high、最低 low、末收、成交量求和。5d 是近五个交易日日收盘折线。日K建议至少 60 个交易日数据；不足时明确展示实际覆盖范围，不伪造交易日。MA(n) 按 n 个收盘价均值，前 n-1 项为 null。

### 3.3 其他数据模型（P1）

| 模型 | 字段 |
|---|---|
| StockSummary | code, name, exchange, price, change_percent |
| Profile | code, name, industry, description, founded_at（可空）, headquarters（可空） |
| NewsItem | id, stock_code, content_type, title, summary, content（可空）, source_name, published_at, available_at（可空）, image_url（可空）, source_url（可空） |
| Event | id, stock_code, title, summary, published_at, available_at（可空）, event_type |

模拟资讯使用“演示资讯”来源，不伪造真实机构发布。真实数据接入时保留原始来源及可用时间，不以后验信息填充历史特征。

## 4. 后端实现

1. FastAPI 应用注册路由、统一异常处理、CORS；`/api/health` 返回健康状态。
2. Repository 启动时读取固定 JSON；校验代码唯一、OHLC 合法、成交量非负、时间顺序正确；不在每次请求时随机改价。
3. Service 按代码查询，计算涨跌额与涨跌幅；历史按周期切片/聚合；Pydantic 校验响应字段。
4. CORS 仅允许配置中的前端 origin；无认证时不需要 credentials。部署日志不得泄露密钥。

最小实现示意（非完整工程）：

```python
import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

app = FastAPI()
origins = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173").split(",")
app.add_middleware(CORSMiddleware,
    allow_origins=[o.strip() for o in origins if o.strip()],
    allow_credentials=False, allow_methods=["GET"], allow_headers=["*"],
)

@app.get("/api/health")
def health():
    return {"success": True, "source": "mock", "data": {"status": "ok"}}

# QUOTES 由 repository 载入，此处仅作最小示例。
QUOTES = {"300059": {"code": "300059", "name": "东方财富", "price": 18.01}}

@app.get("/api/stocks/{code}/quote")
def quote(code: str):
    if len(code) != 6 or not code.isascii() or not code.isdigit():
        return JSONResponse(status_code=400, content={"success": False,
            "error": {"code": "INVALID_CODE", "message": "请输入六位股票代码"}})
    if code not in QUOTES:
        return JSONResponse(status_code=404, content={"success": False,
            "error": {"code": "STOCK_NOT_FOUND", "message": "未找到该股票"}})
    return {"success": True, "source": "mock", "data": QUOTES[code]}
```

实际实现必须补齐完整 Quote 字段、五只股票及 history 路由。

## 5. 前端实现

`api.ts` 统一 base URL、请求超时、HTTP 状态处理、JSON 校验、AbortSignal；`useStock` 负责 query 状态与请求竞态；AppShell 管理布局；ECharts 使用 ResizeObserver 自适应并在卸载时 dispose。

```ts
const API = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
export async function getQuote(code: string, signal?: AbortSignal) {
  const res = await fetch(`${API}/api/stocks/${encodeURIComponent(code)}/quote`, { signal });
  const body = await res.json();
  if (!res.ok || !body.success) throw new Error(body.error?.message || '行情查询失败');
  return body.data;
}
```

前端流程：校验六位代码 → 取消旧请求 → 设置 loading → 并发拉取 quote 与 history → 校验响应 code → 同步提交状态 → 渲染图表。P1 profile/news/events 可独立加载；切换周期只请求 history。使用 AbortController 和请求序号，确保最后一次请求胜出；错误提示与重试针对当前代码。示例函数仅演示请求，生产实现须补齐超时、类型校验及非 JSON 异常处理。

自选数据仅存代码数组（LocalStorage key: `stocklens.watchlist.v1`），默认五只股票；读取时容错和去重，报价仍通过后端获取。

ECharts：P0 使用 line + tooltip；P1 candlestick data 顺序 `[open, close, low, high]`，显式指定上涨/下跌颜色，grid 分区，axisPointer.link 和 dataZoom 同步主副图；技术指标仅绘制真实计算值。

## 6. 本地运行与部署

前置：Git、满足所选 Vite 版本要求的 Node.js、Python 3.11+（依赖兼容性实际验证）。初始化时创建真实 package.json、requirements.txt。

后端：

```bash
cd backend
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

前端：

```bash
cd frontend
npm ci  # 初始化未生成锁文件时先 npm install
# 将 .env.example 复制为 .env.local
npm run dev
```

`frontend/.env.example`：

```dotenv
VITE_API_BASE_URL=http://localhost:8000
```

`backend/.env.example`：

```dotenv
ALLOWED_ORIGINS=http://localhost:5173
```

后端环境变量需由 shell、部署平台或 `uvicorn --env-file .env`（安装对应 dotenv 依赖）加载，不能假定 .env 自动生效。

### 6.1 云端部署建议

| 项 | 前端 Vercel | 后端 Render |
|---|---|---|
| Root Directory | frontend | backend |
| Build | npm ci && npm run build | pip install -r requirements.txt |
| Output / Start | dist | uvicorn app.main:app --host 0.0.0.0 --port $PORT |
| 环境变量 | VITE_API_BASE_URL=实际后端 HTTPS URL | ALLOWED_ORIGINS=实际前端 HTTPS origin |
| 健康检查 | 打开公开页面 | /api/health |

先部署后端并检查健康接口，再配置前端 URL，最后按前端正式域名更新后端 CORS。Vite 环境变量在构建时注入，修改后重新构建。预览域名若需访问 API，应明确加入允许列表。免费实例可能休眠，需在验收前验证冷启动与地区可访问性；不承诺免费服务长期可用。备选可将构建产物与 API 放在同一支持 HTTPS 的服务器，通过反向代理统一域名。

参考：[Vite 环境变量](https://vite.dev/guide/env-and-mode.html)、[FastAPI CORS](https://fastapi.tiangolo.com/tutorial/cors/)、[Render FastAPI 部署](https://render.com/docs/deploy-fastapi)、[Vercel Vite](https://vercel.com/docs/frameworks/frontend/vite)。这些为实施参考，未验证当前账户套餐。

## 7. 测试与工程质量

| 测试层 | 用例 |
|---|---|
| 后端 pytest + TestClient | health 200；合法代码 200；格式错误 400；未知代码 404；前导零保留；OHLC 与 quote 一致；周期聚合；CORS 允许/拒绝 |
| 前端单元测试 | 校验、金额单位、涨跌颜色、缺失字段、错误处理 |
| 前端构建 | npm run build 成功；TypeScript 无错误；无缺失环境配置 |
| 端到端 | 300059→600519；快速切换；断网重试；浏览器刷新；移动端；线上真实 HTTP 请求 |
| 数据完整性 | low <= min(open,close)，high >= max(open,close)，volume >= 0，涨跌幅与昨收对应，时间不重复 |

本地验证命令：

```bash
curl http://localhost:8000/api/health
curl http://localhost:8000/api/stocks/300059/quote
curl 'http://localhost:8000/api/stocks/300059/history?period=5d'
```

使用浏览器 Network 检查实际后端 URL、200 响应、JSON 与页面一致性。演示性能目标：后端已启动时普通查询约 2 秒内完成（目标而非实测）；冷启动需明确反馈和可重试。

## 8. Vibe Coding 实施顺序

1. 生成脚手架、依赖、环境变量和 README；确认两端独立启动。
2. 固定 Mock 数据与 P0 API；先运行 API 测试，再写前端查询。
3. 完成最小搜索—返回—展示链路，确认真实 HTTP 通信。
4. 按 DESIGN 实现布局、价格、折线及状态处理；P0 验收通过后再加 P1。
5. 增加自选、K线及资讯；确保未实现的功能标明占位。
6. 构建、测试、部署、线上验证；最终提供真实仓库链接和公开访问链接。

每阶段要求 AI 编程工具修改实际文件、执行对应测试并报告错误；不接受仅生成静态截图作为实现。不要提交密钥、.env.local、node_modules、.venv。当前文档只定义方案，未生成项目代码仓库或部署链接。
