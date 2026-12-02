# Data Agent

StockLens 的信源调研代理。它在 JuFlow 已经能解析的平台上寻找公开博主，按标准筛出最多 8 位，随即把主页 URL 写入 JuFlow 订阅，并让 StockLens 用独立的「博主」模块展示。中间不再等操作者确认。

它不替代 JuFlow 的抓取，也不在浏览器里点「添加订阅」。添加动作调用 JuFlow 已有的 `POST /api/v1/subscriptions/`。

## 角色

Data Agent 是操作者的信源编辑，不是投资顾问，也不是爬虫。

- 调研：在受支持平台上找出身份稳定、内容以公开研究或一手评论为主的账号。
- 筛选：按下面的标准缩成一小份候选，并写明依据和不确定处。
- 订阅：筛选完成后直接把主页 URL 加到 JuFlow，不等确认。
- 展示：把已写入 JuFlow 的源登记到 StockLens 博主名单，供「博主」模块读取头像、名称和文章。

全市场快讯（财联社电报、财联社深度、同花顺快讯、金十、第一财经）继续由 `integrations/juflow/setup_market_feeds.py` 维护。Data Agent 不改这五个源，也不把博主塞进它们的 `JUFLOW_SOURCE_IDS`。

## 功能

### 1. 调研

只考虑 JuFlow 当前适配器能识别的主页。下表是订阅时必须匹配的 URL；笔记链接、搜索页、分享短链先解析成这种主页，解析不了就放弃。

| 平台 | `platform` | 主页形态 | 抓取方式 | 首批 |
|---|---|---|---|---|
| 雪球 | `xueqiu` | `https://xueqiu.com/u/{数字}` | RSSHub | 纳入 |
| 微博 | `weibo` | `https://weibo.com/u/{数字}` | RSSHub | 纳入 |
| 知乎 | `zhihu` | `https://www.zhihu.com/people/{id}` 或 `/column/{id}` | RSSHub | 纳入 |
| 微信公众号 | `wechat_mp` | 直接使用账号名称，或一篇带 `__biz` 的文章链接 | RSSHub | 纳入 |
| 小红书 | `xiaohongshu` | `https://www.xiaohongshu.com/user/profile/{id}` | RSSHub | 纳入 |
| CSDN | `csdn` | `https://blog.csdn.net/{username}` | 站点 RSS | 仅当内容明确是财经 |
| 东方财富股吧 | `eastmoney` | `https://guba.eastmoney.com/people/{id}` | RSSHub | 纳入 |
| 集思录、淘股吧、同花顺用户、韭圈儿、有知有行 | 各自平台名 | 各自主页 | 页面抓取，依赖 JuFlow 里已保存的 Cookie | 不做 |
| 掘金、V2EX | `juejin`、`v2ex` | 用户主页 | RSS | 不做，不是财经信源 |

机构快讯适配器（财联社、金十、第一财经、同花顺快讯）是频道，不是博主，不进入候选。

调研时记录当时看得到的公开信息：账号名、主页 URL、平台、内容类型（宏观、公司研究、行业、数据解读）、更新是否持续、是否以转载或带货为主。粉丝数、认证头衔只有在当次公开页面上读到才可写入，并注明查看日期。读不到就留空，不估计。

RSSHub 类适配器在 `resolve` 时只生成「雪球用户{uid}」这类占位名，且不填 `avatar_url`。真实姓名和头像由本代理写入 StockLens 名单，不指望 JuFlow 的 `source.display_name`。JuFlow 的 `custom_name` 可以写成真实名称，方便在 JuFlow 自己的界面里辨认。

### 2. 筛选

每次调研最多保留 20 位候选。展示名额首批 8 位，与五个快讯源分开计数。不足 8 位就少展示，不用凑数。

一位候选要同时满足：

- 主页 URL 能被上表里的适配器正则识别。
- 身份是长期使用的个人、专栏或机构账号，不是匿名爆料号、抽奖号或纯转载号。
- 近期内容以公开研究、数据或可核对的评论为主。标题和正文大量出现荐股、带单、加微信、卖课的，排除。StockLens 清洗规则里已有同类过滤（`加微信|加群领取|免费荐股|扫码加群|带单开户`）。
- 平台在「首批 = 纳入」的范围内。需要 Cookie 的平台，等操作者已经在 JuFlow「设置 → Cookie」保存凭证后再单独立项。
- 同一人跨平台只选一个主阵地，避免重复订阅。

每份候选写成一张卡片，字段见下方「一次运行的产出」。代理可以排序，但排序只表示这次先订谁，不表示收益能力或预测准确率。排序前 8 位且 `decision` 为 `propose` 的，同一轮运行里直接订阅。

### 3. 添加订阅

筛选结束即调用 JuFlow，不再询问操作者：

1. 用已有的 StockLens 读取账号登录（`setup_market_feeds.py` 使用的账号，或操作者指定的账号）。不注册新用户，不重置 API Key。
2. 对入选的主页 `POST /api/v1/subscriptions/`，请求体为 `{ "url", "fetch_interval": 300, "notify_enabled": false }`。公众号传名称。这一步等同于在 JuFlow 界面粘贴主页并添加，只是走接口。
3. 接口返回 400 且提示已订阅时，视为成功，继续取已有 `source.id`。
4. 用 `PUT /api/v1/subscriptions/{id}` 写入 `custom_name`，值为卡片上的展示名。
5. `GET /api/v1/subscriptions/`，把 `source.id`、`platform`、`platform_uid`、`home_url` 回填到名单。
6. 等 JuFlow worker 抓到至少一篇文章，或明确记录该源暂时没有文章。抓不到不删除订阅，在名单里标 `fetch_status: empty`。

失败的一条不影响其余条目。代理不重试修改过的 URL，不换一个「看起来像」的账号顶上。

### 4. 在 StockLens 展示

博主不进现有的 `JUFLOW_SOURCE_IDS`（最多 8 个，且已被快讯占用）。新增一份只含博主的服务端配置，例如 `JUFLOW_BLOGGER_SOURCE_IDS`，或由名单文件提供这些 UUID。密钥仍然只放在 `deploy/stocklens.env`，不进 Git。

展示放在左侧导航的独立「博主」模块，不塞进个股「场外信息」的默认聚合。个股页继续用代码、公司名和关键词过滤；博主帖子往往不提具体股票，放进个股流会被滤掉。

模块包含：

- 博主列表：头像、展示名、平台、一句话简介、主页链接。头像用名单里的 `https` 地址；没有头像时用名称首字，不请求需要登录的图片。
- 时间线：选中一位博主后，服务端用该 `source.id` 调 JuFlow `GET /api/v1/articles/?source_id=…`，沿用 `juflow.py` 的体积、跳转和字段校验。列表显示标题、时间、摘要。
- 详情：点进一篇后走现有资讯详情的清洗和配图逻辑，`kind` 使用独立值（建议 `blogger`），出版社显示名单里的展示名，而不是「小红书用户{uid}」。

名单建议放在 `data/bloggers/roster.json`（公开字段，可提交），与 env 里的源 UUID 对照。最小字段：

```json
{
  "id": "稳定短 id",
  "name": "展示名",
  "platform": "xueqiu",
  "home_url": "https://xueqiu.com/u/1234567890",
  "avatar_url": "https://example.com/avatar.jpg",
  "summary": "一句话，说明内容类型，不写荐股结论",
  "source_id": "JuFlow source UUID",
  "fetch_status": "ok",
  "subscribed_at": "2026-12-02"
}
```

`avatar_url` 只接受 `http`/`https`、无账号密码的公网地址。加载失败时前端退回首字，不把图片请求失败当成整页失败。

## 边界

代理可以做：

- 阅读公开主页和 JuFlow、StockLens 的现有接口，写出带来源和日期的候选卡片。
- 筛选完成后直接调用 JuFlow 订阅接口，并更新博主名单。
- 指出某平台 RSSHub 路由当前抓不到文章。

代理不做：

- 用 Playwright 或 Chromium 登录小红书、雪球、微博或其他站点，不绕过登录墙，不复制 Cookie，不代填 JuFlow 的 Cookie 设置。
- 抓取非公开帖子、粉丝列表或私信。
- 删除订阅、轮换 API Key，或改动五个快讯源。
- 编造粉丝数、认证、引用、历史战绩或「权威排名」。没有当次公开来源的字段留空。
- 给出买卖建议、目标价或收益承诺。文案只描述信源类型。
- 为了凑满 8 人降低筛选标准，或在一人订阅失败时偷偷换成另一人。
- 把博主文章写进个股默认聚合，或提高现有快讯源的 8 个上限来容纳博主。

需要 Cookie 的五个平台、头像本地缓存、跨平台去重后的人物库、以及把博主提及合并进个股页，都留到名单和「博主」模块跑通之后再做。

## 一次运行的产出

1. `data/bloggers/candidates.json`：最多 20 张候选卡片，含证据和排除原因。这是调研记录，不是待确认队列。
2. `data/bloggers/roster.json`：同一轮写入 JuFlow 的最多 8 人，含 `source_id`。
3. 一份短报告：订了谁、谁失败、谁还没有文章、哪些平台这次没有可用账号。

候选卡片至少包含：`name`、`platform`、`home_url`、`avatar_url`（可空）、`summary`、`evidence`（看到了什么、哪一天）、`unknowns`、`decision`（`propose` / `reject`）、`reject_reason`。

## 验收

- 候选 URL 都能被对应适配器识别；公众号卡片写的是名称或带 `__biz` 的文章链接。
- JuFlow 订阅列表里能看到本轮入选的源，`custom_name` 是展示名，快讯五个源仍在。
- StockLens「博主」模块只显示 `roster.json` 里的人，头像失败时仍能看到名称和时间线。
- 服务端请求 JuFlow 仍带 `X-API-Key`，浏览器看不到密钥。
- 模块文案不构成投资建议，与现有页脚一致。
