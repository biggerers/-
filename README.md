# 同窗进阶 · 三人共学学习闭环系统

基于 `Requirement` 目录中的产品规划需求书、商业计划书与期末目标承诺书实现的可运行 MVP。系统以“个人目标差距”为主线，覆盖学生端、小组管理端和完整学习闭环，不包含公开排名、陌生人社交或积分商城。

## 技术栈

- 前端：React 19、Vite 6、Lucide 图标、响应式 CSS
- 服务端：Node.js 22+、Express、Multer 2、bcryptjs
- PDF：PDFKit，自动寻找中文系统字体，可通过 `PDF_FONT` 指定
- 数据：单进程 JSON 原子持久化，适合三人封闭演示/试点；事务串行化保证同进程并发组卷不重复
- 测试：Node.js 内置测试运行器，包含领域规则与真实 HTTP 集成测试

## 快速启动

环境要求：Node.js 22 或更高版本、npm。

```powershell
cd tongchuang-credit-system
npm install
npm --prefix frontend install
npm run dev
```

- 前端开发地址：`http://localhost:5173`
- API 地址：`http://localhost:3000/api/health`

生产模式（前端构建后由后端统一提供服务）：

```powershell
npm run build
npm start
```

访问 `http://localhost:3000`。首次启动自动创建演示账号、四科结构、成绩目标和 48 道原创演示题。

## 演示账号

| 角色 | 账号 | 密码 |
|---|---|---|
| 小组管理员 | `admin` | `Admin@2026` |
| 学生 · 王声与 | `wangsy` | `Study@2026` |
| 学生 · 张轩翊 | `zhangxy` | `Study@2026` |
| 学生 · 朱墨 | `zhumo` | `Study@2026` |

登录页可一键填充。以上仅用于本地演示，实际部署必须修改密码。网页端仅管理员可登录，学生账号请通过微信小程序登录。

## 已实现功能

### 学生端

- 个人总览：期中基准、当前有效总分、期末目标、达成率、剩余差距、周差距变化和分科卡片。
- 成绩与目标：成绩来源/发生时间/版本说明、学生改分申请、撤回待审申请、历史状态。
- 同伴进步：同科同口径校验、不同满分标准化、不可比原因、非排名顺序、关闭绝对分后服务端不返回相关字段。
- 练习中心：科目/分项/难度筛选、实时可用题量、题量缺口提示、A4 PDF、导出历史与下载次数。
- 用户级去重：排除当前用户全部历史导出；串行事务与唯一占用记录防止并发重复；PDF 失败释放占用。
- 试卷上传：JPG/PNG/PDF、10 MB/12 页限制、多页排序/删除、MIME 与文件头校验、OCR 确认、AI 状态跟踪。
- 错题与互助：错因归因、掌握确认、结构化求助、自愿接受/忽略。
- 线下活动：本周活动/即将开始/往期回忆分组浏览；往期回忆按月份分组并分批加载，活动简介超长时按行折叠可展开，卡片图片超过 9 张时以九宫格入口进入完整大图/相册，图片按可见区域懒加载并限制并发；活动照片附件与每条回忆图片各最多 300 张（分批上传，单张不超过 10MB），回忆支持文字与 1 个视频（MP4 / WebM / MOV，不超过 50MB），上传中断后保留剩余内容可继续上传；小程序端同步提供按月分组、折叠简介、九宫格相册和分批下载；test 账号仅可查看活动内容，回忆模块对其隐藏；管理员发布活动或成员给活动点赞、分享活动回忆时，会向其他成员发送站内提醒并尝试发送微信订阅消息。
- 个人设置：修改密码、会话失效、同伴绝对分偏好、隐私说明。

### 管理端

- 三人进度总览、待办聚合和私密异常提示。
- 用户创建、角色/状态管理、停用保留历史、一次性初始密码、重置后旧会话失效。
- 科目与分项满分配置、合计平衡校验、结构版本与调整原因。
- 成绩直接录入、学生申请通过/驳回、目标版本化与历史保留。
- AI 审核台：原卷/识别文本对照、逐题改分、低置信提示、改分理由、原子入账、驳回补图。
- 题库：单题录入、JSON 批量导入草稿、分类筛选、内容哈希查重、答案/版权上架门槛、校对与停用。
- 审计日志：账号、成绩、目标、审核、题库、导出和偏好操作留痕，不记录密码。
- 活动发布：发布/编辑/删除线下活动，填写日期（时间默认 14:00）、地点/地址（直接填写定位或详细地址）、活动介绍，上传海报和最多 300 张活动照片（每次请求最多 9 张，自动分批上传）；管理员与学生均可补充、删除文字、图片或视频回忆记录。

## 核心规则

```text
科目达成率 = (当前有效分 C - 期中基准 M) / (目标分 T - 期中基准 M) × 100%
目标差距 G = max(目标分 T - 当前有效分 C, 0)
周差距缩小率 = (上周差距 G0 - 当前差距 G1) / G0 × 100%
```

- 缺失成绩或基准显示空状态，不按 0 分计算。
- 保持目标不计算提升达成率；超额进度条封顶 100%；退步和周差距扩大保留负值。
- 学生申请通过前不改变正式成绩；审核与 AI 入账均有状态并发检查，重复请求返回 409。
- 原始试卷只对本人和管理员开放，学生之间不可见。

## 测试与验证

```powershell
npm test
npm run build
```

测试覆盖：

1. 正常、超额、负进步、缺失基准、保持目标和周差距边界。
2. 学生越权拦截、成绩申请前后快照、审核通过与重复审核拦截。
3. 连续及并发 PDF 组卷不重复、题量耗尽不偷补、跨用户去重历史独立。
4. 关闭同伴绝对分后接口字段隐藏。
5. 真实文件上传、模拟 OCR 确认、AI 建议、管理员复核入账及重复入账拦截。

## 数据与配置

默认运行数据位于 `data/`：

- `data/db.json`：结构化业务数据，临时文件写入后原子替换。
- `data/uploads/`：私有原卷文件。
- `data/exports/`：生成的 PDF 与哈希对应文件。

以上运行数据均被 Git 忽略。可通过 `DATA_DIR` 修改目录。停止服务后删除 `data/db.json` 可在下次启动重新生成演示数据。

复制 `.env.example` 中的配置到进程环境即可调整 `PORT`、`DATA_DIR` 和 `PDF_FONT`。项目不依赖第三方字体 CDN；界面使用系统中文字体栈，避免外部字体请求阻塞首屏渲染。

## Docker

```powershell
docker compose up --build
```

Docker 部署在线上仅对外开放 3000 端口，通过 `https://quna.online:3000` 访问，业务数据挂载到本机 `data/`；本地直接运行 `npm start` 时访问 `http://localhost:3000`。远端部署可使用 `scripts/remote_deploy.py`，SSH 密码优先读 `DEPLOY_PASSWORD` 环境变量，未设置时自动读取项目根 `.env`；`.env` 已由 `.gitignore` 忽略，不会提交到仓库。

网页端仅面向管理员登录；学生账号无法从网页登录，统一通过微信小程序使用。

## 微信小程序（学生端）

仓库内的 `miniprogram/` 是原生微信小程序工程，复刻学生端全部功能（学习总览、成绩与目标、任务、体育、阅读、项目、活动、专题、个人设置），管理端仍使用网页。

### 配置

1. `miniprogram/utils/config.js`：
   - 当前线上配置：`baseUrl: 'https://quna.online:3000'`，`wechatMock: false`。微信公众平台「开发管理 → 开发设置 → 服务器域名」的 request、uploadFile、downloadFile 合法域名均需配置为 `https://quna.online:3000`。
   - 本地预览：可临时改回 `baseUrl: 'http://localhost:3000'`、`wechatMock: true` 使用本机后端模拟登录。
2. 服务端 HTTPS：根目录 `Caddyfile` 由 `docker-compose.yml` 中的 `caddy` 服务加载，将 `https://quna.online:3000` 反向代理到应用容器；仅开放 3000 端口，80 端口已关闭。当前证书由 Caddy 自动申请，后续续期需临时开放 80 端口或改用 DNS 验证。
3. 服务端环境变量：
   - `WECHAT_MINI_APPID`（或 `WECHAT_APPID`）
   - `WECHAT_MINI_SECRET`（或 `WECHAT_SECRET`）
   - `WECHAT_SUBSCRIBE_TEMPLATE_INTERACTION` / `WECHAT_SUBSCRIBE_TEMPLATE_SCORE` / `WECHAT_SUBSCRIBE_TEMPLATE_TASK`：微信订阅消息模板 ID；未配置时仅站内提醒生效，配置后小程序「消息与互动 → 开启微信服务提醒」可按用户授权额度发送微信服务通知。
   - 未配置且 `NODE_ENV=production` 时，`/api/auth/wechat/login` 会返回 `WECHAT_NOT_CONFIGURED`；本地/测试环境仅接受 `dev:<标识>` 形式的模拟 code。

### 微信登录与绑定流程

- `POST /api/auth/wechat/login` `{ code }`：用 code 换取 openid；已绑定则直接返回会话 token，未绑定返回 10 分钟有效的 `bindTicket`。
- `POST /api/auth/wechat/bind` `{ ticket, account, password }`：校验学号账号密码后把 openid 绑定到该学生账号并登录；一个微信仅能绑定一个学生账号，管理端账号不能绑定。
- `POST /api/me/wechat/bind` `{ code }` / `DELETE /api/me/wechat`：已登录学生在个人设置中绑定或解绑微信。
- 用户资料接口只返回 `wechatBound` 布尔值，不暴露 openid/unionid。
- 小程序内仍保留“账号密码登录”入口作为降级；管理员登录会被拒绝并提示使用网页端。

### 上传说明

小程序端使用 `wx.uploadFile`（只能单文件 POST），保持与网页端一致的多图能力补充了以下接口：

- `POST /api/tasks/:id/files`：为个人任务追加图片（最多 4 张）
- `POST /api/projects/:id/updates/:updateId/images`：为过程更新追加图片（最多 6 张）
- `POST /api/books/:id/cover`：单独更新书籍封面
- `POST /api/activities/:id/images`：管理员为活动分批追加照片（字段 `images`，每次最多 9 张，活动附件总计最多 300 张）
- `POST /api/activities/:id/posts/:postId/images`：为回忆记录追加图片（兼容单张字段 `image`，或批量字段 `images` 每次最多 9 张，每条回忆总计最多 300 张）
- `POST /api/activities/:id/posts/:postId/videos`：为活动回忆记录追加 1 个视频（MP4 / WebM / MOV，不超过 50MB）

## AI 与生产部署边界

当前 OCR/LLM 为**明确标识的本地模拟适配器**，不会上传试卷到外部服务，也不伪装成真实模型。所有 AI 建议均必须人工复核。手工成绩、题库和 PDF 组卷不依赖 AI。

正式处理未成年人数据前，应完成监护人知情、隐私政策、第三方模型数据条款与题库版权评审；并将当前演示存储替换为关系数据库、私有对象存储、持久会话/队列和备份监控，启用 HTTPS、安全扫描与真实 OCR/LLM 适配器。本项目不构成提分或升学承诺。
