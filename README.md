# StockLens 股镜

StockLens 是面向 A 股学习者与研究人员的轻量行情研究工作台。实时行情和自选列表使用腾讯公开行情，数据时点以行情源为准。场外信息来自公开信源，按股票代码或关键词抓取财经新闻、国家政策、股吧讨论和 JuFlow 订阅快讯，经清洗、去重后存入 SQLite 并在前端展示。

**访问入口**：[课程服务器](http://10.122.239.20:21797/) · [GitHub 源码](https://github.com/liubeipei/stocklens)。课程服务器使用学校内网地址，访问者需要位于可连通该地址的网络中。

## 已实现

- 按代码、简称或目录提供的拼音首字母检索沪深京 A 股。五只预置股票用于初始化自选，自选列表可增删并在本地保存。
- 腾讯行情看板支持分时、五日和 11 种 K 线周期，以及前复权、区间统计和全屏。
- ECharts 联动价格、成交量和 MACD，支持空心 K 线、收盘线、布林带、区间高低点和缩放复位。悬浮明细固定在图表右上角。
- 支持个股与大盘、行业或主题指数的走势对比，以及主力资金净流入和分单数据。
- 个股行情下方直接浏览新闻、讨论、公告、政策和 JuFlow 订阅。右栏显示公司资料和订阅号。
- 提供 FastAPI 后端和可直接部署的同源服务。移动端支持自选抽屉和可横向滚动的行情周期栏。

公司简介通过 AKShare 读取巨潮资讯，关键事件和相关个股中的演示内容仍标注为「演示」。实时行情和场外资讯显示各自的信源。

## 技术结构

```text
frontend/  React 19 + TypeScript + Vinext/Vite + ECharts + Lucide
backend/   FastAPI + Uvicorn + AKShare + 腾讯行情 + SQLite
deploy/    单端口服务入口与前端构建产物
docs/      PRD、设计与技术文档
```

前端默认调用同源 `/api`，因此可独立预览和部署。若需要按课程要求验证前后端独立通信，请把 `frontend/.env.example` 复制为 `frontend/.env.local`，保留 `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000`。

## 本地运行

需要 Node.js 22+、pnpm，以及 64 位 Python 3.11.5 或更高版本。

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

## 实时行情

首页和左侧「实时行情」打开真实行情看板，支持输入沪深京 A 股代码。个股资料与订阅号位于右栏，场外信息位于图表下方。自选列表与分时看板共用数据源，涨跌幅按最近分时价与信源昨收计算。支持分时、五日、日／周／月／季／年 K 及 1／5／15／30／60／120 分钟 K。日 K 及以上周期可切换前复权，季 K 和年 K 由信源月 K 汇总。行情每 30 秒尝试更新。各周期支持 MA5/10/20/30/60 和 MACD（12, 26, 9）。日 K 的棕色标记表示成交量达到此前 20 个交易日均量的两倍。

行情接口为 `GET /api/stocks/600519/market?period=day`，前复权加 `adjust=qfq`。`period` 也支持 `minute`、`5day`、`week`、`month`、`quarter`、`year`、`m1`、`m5`、`m15`、`m30`、`m60` 和 `m120`。成交量单位为手，页面显示数据时点和来源。分时成交量和成交额由行情源的累计值差分得到。MA 按完整窗口计算，MACD 在第 34 个数据点后显示柱值。信源暂不可用时仅回显该股票同周期、同复权方式的真实缓存。悬浮明细固定在图表右上角，开启「区间统计」后可在图上选取两个端点。「涨跌归因」提供大幅涨跌标记和同日场外资讯线索。

安装后端依赖后，本地单端口预览可运行 `STOCKLENS_HOST=127.0.0.1 PORT=21804 backend/.venv/bin/python deploy/server.py`，然后打开 `http://127.0.0.1:21804/#/analysis/600519`。如果修改过前端源码，先按下文的 Vite 命令重新构建。行情请求需要访问腾讯公开接口。

行情看板可切换标准 K 线、空心 K 线和收盘线，可开启 20 期、两倍标准差的布林带。区间高低点随滚轮和底部滑块缩放更新，点击「复位缩放」恢复完整显示范围。放量标记显示成交量相对前 20 个交易日均量的倍数。涨跌停标记使用腾讯行情返回的当前交易日限价。

图表下方的「走势对比」按共同交易日计算个股、沪深300及所选行业或主题指数的累计涨跌幅。「资金流向」展示东方财富经 AKShare 提供的日度主力净流入和分单数据。两组数据可通过 `GET /api/stocks/300750/market-research?sector=auto` 读取。

### A 股检索与公司资料

- `GET /api/stocks/search?q=中国平安` 搜索沪深京 A 股代码或简称，每次至多返回 8 条。目录通过 [AKShare](https://github.com/akfamily/akshare) 同步交易所资料，并用巨潮资讯的证券目录补足，部分收录证券可能已退市。
- `GET /api/stocks/601318/profile` 查询公司简介、所属行业、成立日期、上市日期和办公地址。简介优先展示巨潮资讯的主营业务，清除验资、登记和重复句等内容。较长的简介在页面中可展开。
- 目录同步结果缓存在 `data/stock_directory.json`，可用 `STOCKLENS_STOCK_DIRECTORY` 指定缓存路径。首次启动可后台同步，也可预先执行 `PYTHONPATH=backend backend/.venv/bin/python -m app.services.stock_directory`。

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
PORT=21797 backend/.venv/bin/python deploy/server.py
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

场外信息的「订阅」标签通过 `GET /api/v1/articles/` 读取 [JuFlow](https://github.com/rockbenben/juflow) 已抓取的内容。订阅、调度和上游凭证由 JuFlow 管理。

1. 在自己的 JuFlow 实例添加公开订阅并确认已经产生文章。在设置中生成 API Key，并获取将用于展示的订阅源 UUID（文章响应的 `source.id`）。
2. 在 StockLens 后端的进程环境或服务配置注入 `JUFLOW_BASE_URL`、`JUFLOW_API_KEY`、`JUFLOW_SOURCE_IDS`。地址用 HTTPS，服务同机时可用本机 HTTP。订阅源 ID 以逗号分隔，最多 8 个。
3. 重启 StockLens，打开「场外信息 → 订阅」。默认按当前股票代码或已知公司名匹配，输入关键词可筛选允许展示的订阅内容。可以通过 `GET /api/offsite?kind=juflow&code=300059` 读取结果。

只配置可以向 StockLens 访问者展示的公开订阅。API Key 由服务端通过 `X-API-Key` 请求头发送，浏览器不会获得该 Key。配置文件不要提交到 GitHub。

### 历史兼容：上市公司公告

旧版公告接口和详情链接仍可访问，公告独立于场外信息流。

- `GET /api/announcements?code=300059&q=融资券`（`q` 可省略）。
- 点击公告标题进入独立详情页，只展示清洗后的正文。详情接口为 `GET /api/announcements/{code}/{article_id}`。
- 使用东方财富公开公告列表和正文接口，每次最多同步最新 5 条公告的第 1 页。完整文件通过原始 PDF 链接阅读。
- SQLite 同时保留原始文本和清洗后文本。清洗会去除 HTML 标签、空白及排版换行；按公告 ID 和正文指纹去重。
- 同一股票缓存 15 分钟。上游临时失败时显示已有记录或相应错误。
- 独立 FastAPI 支持该接口，课程服务器可使用下方单端口部署方式。服务需能通过 HTTPS 访问东方财富。

构建并启动课程服务器版本（从项目根目录运行）：

```bash
pnpm --dir frontend exec vite build --config vite.standalone.config.ts
PORT=21797 backend/.venv/bin/python deploy/server.py
```

如需上传单端口部署包，从项目根目录执行：

```bash
tar -czf stocklens-offsite.tgz \
  -C "$PWD/deploy" server.py stocks.json site \
  -C "$PWD/backend" requirements.txt app/__init__.py app/services/__init__.py app/services/announcements.py \
  app/services/offsite.py app/services/juflow.py app/services/hotfeed.py app/services/envfile.py \
  app/services/series.py app/services/bloggers.py app/services/market_quotes.py app/services/stock_directory.py app/services/market_research.py \
  -C "$PWD" data/bloggers/roster.json
```

解压并在 Python 虚拟环境中运行 `python -m pip install -r requirements.txt` 后，运行 `PORT=21797 python server.py`。数据库会写入 `data/announcements.sqlite3`，也可通过 `STOCKLENS_ANNOUNCEMENTS_DB` 配置路径。

### Mock 行情与资讯

- `GET /api/health`
- `GET /api/stocks/{code}/quote`
- `GET /api/stocks/{code}/history?period=1d|1w|1m|3m|6m|ytd|1y|2y|5y|10y|all`(兼容旧的 `5d|day|week|month`;1天为分钟级,返回 `granularity`/`reference`;1天以外的长周期为确定性演示序列)
- `GET /api/stocks/sparklines?codes=300059,600519`(侧边栏迷你折线)
- `GET /api/news/{id}`(按编号读取已保存的单条资讯,供资讯详情页使用;返回 `images` 配图和 `related` 相关资讯。配图来源:JuFlow `cover_image` 与正文 `<img>`、股吧/政策正文 `<img>`;东方财富文章在首次打开详情时读取原文页 `ContentBody` 正文区,过滤二维码/广告/追踪像素/过小图片后缓存,页面直接引用原站图片)
- 前端路由：`#analysis` 自选首页，`#/analysis/300059` 个股行情与资料（兼容旧链接 `#/stock/300059`），`#news` 资讯舆情，`#/news/<24位编号>` 资讯详情页。
- `GET /api/stocks/{code}/news?type=all|news|announcement|discussion|report`
- `GET /api/stocks/{code}/events`
- `GET /api/stocks/{code}/related`

成功响应形如 `{ "success": true, "source": "tencent", "data": ... }`。`source` 标识对应接口的来源。错误响应形如 `{ "success": false, "error": ... }`。

## 验证

```bash
(cd backend && .venv/bin/python -m pytest -q)
pnpm --dir frontend exec tsc --noEmit
pnpm --dir frontend exec vite build --config vite.standalone.config.ts
```

## 合规说明

项目不包含账户、交易、目标价或预测功能。Mock 资讯来源统一显示为“演示资讯”，所有金额、价格与事件均不得解释为真实市场数据。
