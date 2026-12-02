# StockLens 股镜

StockLens 是面向 A 股学习者与研究人员的轻量行情研究工作台。当前版本使用固定演示数据，重点验证“输入股票代码 → HTTP 请求 → 后端查询 Mock 数据 → 返回 JSON → 前端同步更新”的完整链路；不提供实时行情、交易或投资建议。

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

### 场外信息

「资讯舆情」展示三类公开信源：

- **财经新闻**：东方财富资讯检索，按股票代码和关键词取带来源链接的媒体摘要。
- **国家政策**：中国政府网政策目录与公开正文，默认筛选财经相关政策主题，可按标题关键词查询。政策背景不代表对当前股票的直接影响。
- **社交讨论**：东方财富股吧的公开帖子与部分可见评论，按股票讨论区采集，关键词在已获取样本中筛选。不收集用户昵称和账号。

访问 `GET /api/offsite?kind=news&code=300059&q=净流出`。类型为 `news`、`policy` 或 `social`，关键词可省略。SQLite 保留原始与清洗后文本，按规范链接及正文指纹去重，同一查询缓存 15 分钟。页面展示信源和覆盖范围，根据规则标注候选指标、证据片段和社区情绪。媒体摘要默认待交叉核验，社区内容始终标为用户观点。数据库写入 `data/offsite.sqlite3`，可通过 `STOCKLENS_OFFSITE_DB` 指定路径。网络环境需能通过 HTTPS 访问公开信源。

「立即抓取」向同一路径发出 `POST` 请求。真实抓取后会显示处理、新增和去重或过滤条数。同一查询 20 秒内复用缓存。展开一条记录可切换查看原始文本；正文按纯文本显示。

### 资讯舆情：全市场热点（独立板块）

左侧导航的「资讯舆情」是独立于个股的板块，不绑定自选股。它合并两路真实来源：

- **JuFlow 订阅**：财联社电报、财联社深度、同花顺快讯、金十数据、第一财经快讯。它们是 JuFlow 里的适配器 `finance_hot_adapter.py`（RSSHub 路由），StockLens 只读 JuFlow 的 `GET /api/v1/articles/`。
- **东方财富 7×24 快讯**：StockLens 直连。它带评论数、转发数和关联证券，用作热度信号。没有配置 JuFlow 时，板块仍然可用。

接口：`GET /api/hot?q=&sort=time|hot`（`POST` 为立即抓取）。`q` 可以是关键词、公司名或六位代码。命中自选股的条目带可点击的股票标签，点击进入该股分析页。所有条目经同一条清洗、正文指纹去重、SQLite 入库的流水线，历史会累积保留（最多 300 条）。每只股票下的「场外信息」保持不变，仍按股票单独存储。

接入 JuFlow：

```bash
# 1. 把 integrations/juflow/finance_hot_adapter.py 放进 JuFlow 的 backend/app/adapters/，
#    并在其 adapters/__init__.py 里注册（见文件末尾 ADAPTERS），重建后端镜像：docker compose build backend && docker compose up -d
# 2. 订阅这五个源，生成 API Key，写入 deploy/stocklens.env（已 gitignore，权限 600）
python3 integrations/juflow/setup_market_feeds.py --base http://127.0.0.1:8680
# 3. 启动 StockLens，服务会自动读取 deploy/stocklens.env
PORT=21797 python3 deploy/server.py
```

`deploy/stocklens.env` 包含 `JUFLOW_BASE_URL`、`JUFLOW_API_KEY`、`JUFLOW_SOURCE_IDS`，不要提交。最多可配置 8 个订阅源。命令行 `python -m app.cli` 仍只用于单只股票。

### 聚合、热度排序与定时抓取

- **全部聚合**：`GET /api/offsite?kind=all&code=600519&sort=hot`。并行读取财经新闻、股吧，以及已配置的 JuFlow 订阅，按各自的规范链接和正文指纹去重后合并。单个信源失败时返回其余结果，并在 `failed_sources` 中列出。
- **排序**：`sort=time`（默认，发布时间倒序）或 `sort=hot`。热度分 = 标题命中关键词/代码/公司名 ×5 + 72 小时线性新鲜度 ×3 + 关键数字候选 ×0.5（最多 3 个）+ 正文充实度（最高 1 分）。热度分随每条记录返回为 `hot_score`，不使用阅读数等未公开指标。
- **定时抓取**：服务启动后后台线程每 `STOCKLENS_AUTO_REFRESH_MINUTES`（默认 5，设为 0 关闭）分钟轮询预置自选股的新闻与股吧，终端打印 `[auto-fetch] 300059 news fetched=12 inserted=0 skipped=12`。接口响应带 `auto_refresh.last_run`，页面显示「上次自动更新」。

命令行验收（对应课堂 CP1/CP2）：

```bash
cd backend
.venv/bin/python -m app.cli 600519 --twice --raw   # 打印真实记录，并连跑两次验证去重
```

第二次运行时，已入库的新闻新增条数为 0。股吧是实时流，两次运行之间若有人发新帖，新增会大于 0，这是新内容而不是重复。

### JuFlow 订阅

场外管道采用课程指南的轻量轨道，参考 [JuFlow](https://github.com/rockbenben/juflow) 将抓取、清洗、入库和阅读分开。StockLens 的第四个标签「JuFlow 订阅」对接其 `GET /api/v1/articles/`，只读取 JuFlow 已抓取的内容。订阅、调度和上游凭证仍由 JuFlow 管理。

1. 在自己的 JuFlow 实例添加公开订阅并确认已经产生文章。在设置中生成 API Key，并获取将用于展示的订阅源 UUID（文章响应的 `source.id`）。
2. 在 StockLens 后端的进程环境或服务配置注入 `JUFLOW_BASE_URL`、`JUFLOW_API_KEY`、`JUFLOW_SOURCE_IDS`。地址用 HTTPS，服务同机时可用本机 HTTP。订阅源 ID 以逗号分隔，最多 8 个。
3. 重启 StockLens，打开「场外信息 → JuFlow 订阅」。默认按当前股票代码或已知公司名匹配，输入关键词可筛选允许展示的订阅内容。可以通过 `GET /api/offsite?kind=juflow&code=300059` 读取结果。

只配置可以向 StockLens 访问者展示的公开订阅。API Key 由服务端通过 `X-API-Key` 请求头发送，浏览器不会获得该 Key。配置文件不要提交到 GitHub。

### 历史兼容：上市公司公告

旧版公告接口和详情链接仍可访问，公告独立于场外信息流。

- `GET /api/announcements?code=300059&q=融资券`（`q` 可省略）。
- 点击公告标题进入独立详情页，只展示清洗后的正文。详情接口为 `GET /api/announcements/{code}/{article_id}`。
- 使用东方财富公开公告列表和正文接口，每次最多同步最新 5 条公告的第 1 页。完整文件通过原始 PDF 链接阅读。
- SQLite 同时保留原始文本和清洗后文本。清洗会去除 HTML 标签、空白及排版换行；按公告 ID 和正文指纹去重。
- 同一股票缓存 15 分钟；上游临时失败时显示已有记录或清晰的错误信息。行情和旧版演示资讯仍使用 Mock 数据。
- 独立 FastAPI 支持该接口，课程服务器可使用下方单端口部署方式。服务需能通过 HTTPS 访问东方财富。

构建并启动课程服务器版本（从项目根目录运行）：

```bash
pnpm --dir frontend exec vite build --config vite.standalone.config.ts
PORT=21797 python3 deploy/server.py
```

如需上传单端口部署包，从项目根目录执行：

```bash
tar -czf stocklens-offsite.tgz \
  -C "$PWD/deploy" server.py stocks.json site \
  -C "$PWD/backend" app/__init__.py app/services/__init__.py app/services/announcements.py app/services/offsite.py app/services/juflow.py app/services/hotfeed.py app/services/envfile.py
```

解压后运行 `PORT=21797 python3 server.py`。数据库会写入 `data/announcements.sqlite3`，也可通过 `STOCKLENS_ANNOUNCEMENTS_DB` 配置路径。

### Mock 行情与资讯

- `GET /api/health`
- `GET /api/stocks/search?q=东方财富`
- `GET /api/stocks/{code}/quote`
- `GET /api/stocks/{code}/history?period=1d|1w|1m|3m|6m|ytd|1y|2y|5y|10y|all`(兼容旧的 `5d|day|week|month`;1天为分钟级,返回 `granularity`/`reference`;1天以外的长周期为确定性演示序列)
- `GET /api/stocks/sparklines?codes=300059,600519`(侧边栏迷你折线)
- `GET /api/news/{id}`(按编号读取已保存的单条资讯,供资讯详情页使用;返回 `images` 配图和 `related` 相关资讯。配图来源:JuFlow `cover_image` 与正文 `<img>`、股吧/政策正文 `<img>`;东方财富文章在首次打开详情时读取原文页 `ContentBody` 正文区,过滤二维码/广告/追踪像素/过小图片后缓存,页面直接引用原站图片)
- 前端路由:`#analysis` 自选首页,`#/stock/300059` 个股独立详情页,`#news` 资讯舆情,`#/news/<24位编号>` 资讯详情页(列表里每条资讯点击进入)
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
