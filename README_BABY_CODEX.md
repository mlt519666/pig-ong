# `baby` 分支 Codex 评审、反馈与合入指南（Handoff Guide）

> **本文档面向组织内负责代码评审与合入的 Codex / 工程同学**。
> 目的：快速说明 `baby` 分支相对 `origin/main`（`817dbc7`）做了哪些改造、哪些模块可以独立/联合合入、合入前后的精准评审重点与上线顺序，方便 Codex 高效给出有针对性的技术反馈并安全合并。

---

## 1. 分支拓扑与总览（TL;DR）

- **基线提交**：`origin/main` = `817dbc7dd344c66d01ed3d481fd7d312fd9ed245`
- **当前分支**：`baby`（与 `origin/main` **0 冲突**，包含 UI 重构、全栈高并发/同步改造、以及宣传片本命全场景 3D 猪猪与 8 套盲盒 3D 装扮升级）
- **严格守住的生产护栏**：
  1. **15 文件静态清单三端锁步同步**：在原 13 个静态文件基础上新增 `dist/models/pig_eggy.glb`（`363.7 KB`）与 `dist/models/pig_accessories.glb`（`641.5 KB`），已同步更新 `server/build.mjs`、`server/local.mjs` 与 `server/activate-ecs-static.py` 的白名单与 `model/gltf-binary` MIME 类型（`node server/build.mjs` 打包后 `dist/server/index.js` 约 `2.73 MB`）。
  2. **严格 CSP 100% 兼容**：`default-src 'self'; style-src 'self' 'unsafe-inline'`，零外链 CDN、零 `url(data:...)`、零 `blob:` URL（GLB 内嵌纹理全部通过原生 `DataView` + `createImageBitmap` 解码，不触发 `img-src blob:` 违例）、零内联 `onclick=`。
  3. **3D 自定义捏臀混合渲染 + 零回归**：保留并增强玩家自定义捏屁股（含 45 点 `螺旋屁股`）的 3D 混合渲染（未捏泥时由 `.glb` 共享 GPU 顶点着色器驱动长宽比例、四蹄奔跑与撞击弹性抖动；自由捏泥/螺旋屁股时无缝收起默认尾部并用 `THREE.ExtrudeGeometry` 8 段枕形大倒角生成立体非凸软胶屁股）。
  4. **教程与 DOM ID 契约 100% 保留**：全部既有 DOM ID 与 16 个 `<dialog>` 元素均保留，`dist/tutorial.js` 的功能跳转与恢复闭环实测通过。

---

## 2. 提交清单（按两大独立改造主线归类）

`baby` 分支包含 **三条逻辑清晰的主线**（主线 A：UI 视觉重构；主线 B：全栈高并发/低延时/同步根治；主线 C：宣传片本命全 3D 猪猪 + 8 套 3D 盲盒装扮 + 捏臀 3D 混合渲染）：

### 主线 A：蛋仔糖果嘉年华 UI 全面重构（纯前端 `dist/*`，共 6 个提交）

| Commit | 摘要 | 修改文件 |
| :--- | :--- | :--- |
| `73b9c60` | **Milestone 1**：梦幻云朵启动屏 (`#splash-screen`)、全屏 `100vw×100dvh` 3D 云朵游乐舞台主大厅、五区悬浮果冻 HUD、零门槛游客直进与按需可关闭登录卡 | `dist/index.html`, `dist/style.css`, `dist/arena3d.js`, `dist/game.js`, `dist/online.js` |
| `4b5263f` | **Milestone 2**：彩色 6 卡模式选择舱（替代原生 `<select>`）、左侧 `100dvh` 毛玻璃好友/邀请抽屉、糖果派对组队房席位卡、顶部非阻塞匹配胶囊 | `dist/index.html`, `dist/style.css`, `dist/game.js`, `dist/online.js` |
| `445b547` | **Milestone 3**：四标签一体化盲盒工坊（`档案 / 盲盒穿搭 / 捏屁股 / 食堂`），消灭所有原生单选框/下拉框/颜色框，支持 3D 衣柜直接拖拽旋转 | `dist/index.html`, `dist/style.css`, `dist/game.js` |
| `7e46035` | **Milestone 4**：局内沉浸式战斗 HUD、右下双拇指弧度技能默认布局、螺旋冲金色充能环 + 冷却扫盘、欢乐击飞/臭屁横幅播报 (`#ko-banner`) + 击杀流 (`#ko-feed`)、彩带领奖结算卡 | `dist/index.html`, `dist/style.css`, `dist/game.js`, `dist/audio.js` |
| `3caba1a` | **Flagship 1:1 Polish**：按选定视觉方案 1:1 精修——顶部小猪耳立体 `猪猪 ONG!` Logo、30 颗珍珠彩虹旋转舞台、聚光灯盲盒粉色转盘、9 套定制内联 SVG 服饰 + 5 顶珠宝皇冠、双翼播报丝带、指南针金环摇杆、破框展翅金猪奖杯与卷边 `VICTORY` 飘带 | `dist/index.html`, `dist/style.css`, `dist/arena3d.js`, `dist/game.js`, `dist/online.js` |
| `65ec640` | **测试反馈热修**：(1) 去除注册时未绑定手机号的 `#unbound-warning` 弹窗拦截（1 步直通注册）；(2) 将擂台与大厅圆台从高饱和亮黄调整为护眼哑光暖奶白/杏仁米菱格 + 浅香槟边框（同步更新 `view.js` 2D 兜底色） | `dist/arena3d.js`, `dist/online.js`, `dist/view.js` |

### 主线 B：高并发、回响延时与联机同步性全链路根治（全栈，1 个提交）

| Commit | 摘要 | 修改文件 |
| :--- | :--- | :--- |
| `a995d13` | **Netcode & Concurrency Overhaul（Phases 1–3 + 自动化压测）**：<br>• **服务端高并发**：`ecs-live.mjs` 启用 `PRAGMA synchronous=NORMAL`、`busy_timeout=2000`、`live_checkpoint_gc` 索引、6s 合批检查点、15s 空房回收与无状态 HMAC 票据；`api.mjs` 统一 `30Hz` 8 槽微批 Tick 轮（替代每房 `setInterval`）、单 socket 异常隔离（杜绝一人断连 `1011` 炸全房）、`lobby()` `UNION ALL` + ETag `304` + 写穿缓存、匹配首领单点建房、`rematch` `WHERE EXISTS` 保护；新增 5 张热路径联合索引 `drizzle/0009_concurrency_indexes.sql`；`ecs-auth-bridge.mjs` 用有界 FIFO 队列替代 `checks >= 4` 硬 `429`；`local.mjs` 补齐本地零依赖 WS `LiveRoom` 与语句缓存。<br>• **回响延时与确定性同步**：引入 `seq`/`ackSeq`/`serverTick`/单次新鲜 `pongAt`（消灭旧 `echo` `+40..120ms` 锯齿）；`dist/engine.js` 新增共享 `1/120` 子步进 `predictPlayerStep` + 整数 `effect.id`；`dist/online.js` 零节流技能边沿直发 + 0-RTT `launch.ticket` 直连 + 紧凑量化帧补全（省流量 51%）+ `document.hidden` 暂停与 `±25%` 抖动退避；`dist/game.js` 真实 `ackSeq` CSP 重放对账 + 纯视觉平滑偏移 + 移除与残影的 `keepApart` 鬼撞墙 + 切屏 `>0.35s` 瞬时对齐。<br>• **压测门禁**：新增 `scripts/bench-netcode.mjs`（11 / 11 门禁实测全绿）。 | `server/api.mjs`, `server/ecs-live.mjs`, `server/ecs-auth-bridge.mjs`, `server/local.mjs`, `drizzle/0009_concurrency_indexes.sql`, `dist/engine.js`, `dist/online.js`, `dist/game.js`, `scripts/bench-netcode.mjs` |

### 主线 C：宣传片本命全 3D 猪猪、8 套 3D 盲盒套装、全 3D 战斗特效与自定义捏臀 3D 化（静态资源 + 前端 3D 引擎 + 三端静态清单，1 个提交）

| Commit | 摘要 | 修改文件 |
| :--- | :--- | :--- |
| `HEAD` (`feat(3d): ...`) | **全场景高精度 3D 盲盒化升级**：<br>• **宣传片本命「豆豆眼大屁屁猪」**：新增 `dist/models/pig_eggy.glb`（`363.7 KB`，10,000 面，+X 朝前归一化，哑光嫩粉软胶 + 豆豆眼 + 巧蹄 + 大桃屁屁），全面接管大厅、衣柜、档案卡 (`#portrait`)、教程擂台与所有对战内玩家/AI 猪猪。<br>• **8 套 3D 盲盒套装 + 4 款 3D 王冠**：合批导出至 `dist/models/pig_accessories.glb`（`641.5 KB`，12 个 PBR 多材质节点，含半透明宇航头盔、金属铬/金增亮、防穿模王冠锚点）。<br>• **GPU 顶点着色器 + 自定义捏屁股 3D 混合渲染**：共享着色器驱动四蹄奔跑、`rumpSpring` 双瓣弹性撞击与长宽拉条；自由捏泥 / 螺旋屁股时自动内收原臀并用 `ExtrudeGeometry` 8 段枕形大倒角生成非凸立体软胶屁股 + 动态 `TubeGeometry` 卷尾，并在捏屁股弹窗内嵌实时可拖拽 3D 预览台 (`#sculpt-3d-stage`)。<br>• **全 3D 战斗特效**：撞击金色冲击波环 + 6 枚 3D 飞溅金星、3D 体积臭屁云团、头顶 3 枚公转 3D 眩晕金星、3D 晶莹汗滴、3D 冲刺扬尘与 3D 糖果脚环。<br>• **三端静态白名单锁步更新**：同步更新 `server/build.mjs`、`server/local.mjs`、`server/activate-ecs-static.py` 支持 15 个静态文件（含 2 个 `.glb`）。 | `dist/models/pig_eggy.glb`, `dist/models/pig_accessories.glb`, `dist/arena3d.js`, `dist/game.js`, `dist/index.html`, `dist/style.css`, `server/build.mjs`, `server/local.mjs`, `server/activate-ecs-static.py` |

---

## 3. 决策矩阵：哪一部分要合、哪一部分可选、哪一部分不要合

| 模块 / 文件 | 建议结论 | 原因与合入前提 |
| :--- | :--- | :--- |
| **主线 A：全套 UI 升级 + 测试热修** (`73b9c60`..`3caba1a` + `65ec640`) | **强烈建议合入** | 纯前端静态改动，0 后端表结构风险，已过 3 分辨率实机无遮挡与严格 CSP 验收，直接解决界面简陋、注册弹窗干扰与亮黄擂台晃眼问题。 |
| **主线 B-1：数据库索引与 ECS 实时/认证加固** (`drizzle/0009_concurrency_indexes.sql`, `server/ecs-live.mjs`, `server/ecs-auth-bridge.mjs`, `server/local.mjs`) | **强烈建议合入** | 根治 50 房同步 `fsync` 事件循环卡顿、`checks >= 4` 登录 `429`、热 SQL 全表扫描；索引脚本全为 `CREATE INDEX IF NOT EXISTS`，完全向后兼容。 |
| **主线 B-2：联机协议与 CSP 预测同步** (`server/api.mjs`, `dist/engine.js`, `dist/online.js`, `dist/game.js`) | **强烈建议合入（需前后端协同发版）** | 实测将 100ms 弱网回响延时从 `~326ms` 降至 `117.2ms (p95)`、技能送达 `100%`、急转回弹 `0` 次、WS 流量降 `51.1%`、300 客户端 DB QPS 从 `>1300` 降至 `11.3/s`。**注意**：虽然服务端向后兼容旧客户端（`seq=0`），但仍建议在 Review 第 5 节的多实例缓存与 HMAC 票据细节后，按第 4 节发布顺序同步升级 Worker + 广州 ECS + 8082 静态包。 |
| **压测脚本** (`scripts/bench-netcode.mjs`) | **建议保留（可选合入）** | 零第三方依赖，不被 `server/build.mjs` 或 `activate-ecs-static.py` 打包进生产产物；强烈建议随分支合入作为 CI/发版前压测基线，若团队主仓库希望不含压测脚本可单独剔除。 |
| **本引导文档** (`README_BABY_CODEX.md`) | **评审期保留，合完可删或移入 `docs/`** | 仅用于组织内 Codex 评审与合并交接，合入 `main` 后可删除或归档。 |
| **主线 C：全场景 3D 猪猪 + 8 套 3D 装扮 + 捏臀 3D 化** (`feat(3d): ...`) | **强烈建议合入（同步更新 15 文件静态包）** | 零数据库/联机协议改动；已过 `1280×720` Chrome WebGL 全流程实机验收（`0` 报错、`0` CSP 违例）。合入上线时需同步发布包含 2 个 `.glb` 的 Worker 与 8082 静态包（`activate-ecs-static.py` 已更新为 15 文件校验）。 |
| **工作区本地未跟踪素材** (`assets_3d/`, `trailer/`, `ip_drama/`, `*.pdf`, `.ong-data/`, `dist/server/`) | **绝对不要合入** | 已确认未在 `baby` 任何提交中追踪，严禁 `git add .` 误提交大体积视频、Blender 工程文件或本地 SQLite 数据库。 |

---

## 4. 怎么合并这个分支（3 种可执行策略）

### 策略一（推荐）：完整合入 `main`（UI + 联机性能一次上线）

适合团队计划一并升级 **Cloudflare Worker + D1 + 广州 `ong-guangzhou` + 8082 静态资源** 时使用：

```bash
git checkout main
git pull origin main
git merge --no-ff origin/baby -m "merge(baby): Eggy-Party flagship UI overhaul and netcode concurrency fixes"
```

**生产发版推荐顺序（零中断）**：
1. **先执行 D1 索引迁移**：将 `drizzle/0009_concurrency_indexes.sql` 应用到 Cloudflare D1（纯 `IF NOT EXISTS` 索引，旧版 Worker 完全无感）。
2. **升级广州 ECS 服务**：同步 `server/api.mjs`、`server/ecs-live.mjs`、`server/ecs-auth-bridge.mjs` 与 `dist/engine.js` 到广州 `realtime/app` 与认证桥容器，验证 `/health` 返回 `200`（旧客户端发 `seq=0` 仍完全兼容）。
3. **构建并发布 Cloudflare Worker**：运行 `node server/build.mjs`，核验产物并发布 Worker。
4. **打包同步 8082 静态界面**：按 `docs/ECS-DEPLOYMENT.md` 将 `dist/` 下 **15 个静态文件**（含 `dist/models/pig_eggy.glb` 与 `dist/models/pig_accessories.glb`）打 tar 包上传，执行更新后的 `server/activate-ecs-static.py <版本号>` 切换。

---

### 策略二（稳妥灰度）：先只合入纯前端 UI（跳过 `a995d13`），联机内核单独评审后再合

如果测试/运营想立刻上线新版蛋仔界面与浅色擂台，但后端同学想先把 `a995d13` 在压测环境多跑几天：

```bash
git checkout -b release/ui-only origin/main
# 1. 先合入前 5 个纯 UI 提交（零冲突）
git cherry-pick 73b9c60 4b5263f 445b547 7e46035 3caba1a
# 2. 再合入测试热修 65ec640（dist/arena3d.js & dist/view.js 无冲突；
#    dist/online.js 仅因跳过 a995d13 的上下文行会有 1 处小冲突，只需保留去掉 unboundWarning.showModal()、直接设 fields.acceptUnbound = true 即可）
git cherry-pick 65ec640
```

> 合入策略二后，前端完全兼容**现网旧版 Worker / 广州 ECS / D1**，只需发布 Worker + 8082 静态包即可上线；等联机方案评审通过后再单独 `cherry-pick a995d13`（或整合并 `baby`）。

---

### 策略三（保守拆解）：暂不改 UI，只合入服务端高并发与索引修复

如果只希望先止血线上高并发问题（不改变玩家当前 UI）：

```bash
git checkout -b fix/server-concurrency-only origin/main
git checkout origin/baby -- drizzle/0009_concurrency_indexes.sql server/ecs-live.mjs server/ecs-auth-bridge.mjs server/local.mjs
```

> ⚠️ 注意：若连同 `server/api.mjs` 一起取用，请同步取用 `dist/engine.js`（因 `api.mjs` 使用了 `effect.id`，不过 `api.mjs` 对无 `effect.id` 已有量化兜底，且服务端对旧前端无 `seq` 包保持兼容）。

---

## 5. 给组织 Codex 的重点 Review 清单（请优先针对这 6 点给反馈）

请组织内的 Codex 在评审 `git diff origin/main..origin/baby` 时，重点把关以下最容易影响线上生产环境的细节：

1. **Cloudflare Worker 多 Isolate 下的内存缓存一致性 (`server/api.mjs`)**：
   - `a995d13` 引入了有界写穿缓存 `sessionCache`、`lobbyCache`、`roomMetaCache`（在单进程 `local.mjs` 与同 Isolate 下把 300 并发 DB QPS 压到 `11.3/s`）。
   - **请重点评估**：在 Cloudflare Workers 多边缘节点/多 Isolate 场景下，A 节点发生加好友/建房/改密码后，B 节点的短 TTL `lobbyCache` / `sessionCache` 窗口是否符合业务实时性容忍度，是否需要按 `env` 区分更短 TTL（如 Workers 下设为 `1–2s` 或禁用跨节点写穿，仅保留单节点 D1 索引 + ETag）。
2. **广州 `ecs-live.mjs` 无状态 HMAC WS 票据与重启恢复**：
   - 核对 `server/api.mjs` 签发 `launch.ticket` 与 `server/ecs-live.mjs` 校验无状态 HMAC 票据的密钥 (`ONG_ECS_LIVE_KEY`)、字段顺序与过期窗口（`roomLife`），确认在 Cloudflare Worker ↔ 广州 Docker 容器跨环境部署时签名完全一致。
3. **Cloudflare Workers Runtime API 兼容性 (`node server/build.mjs`)**：
   - `server/api.mjs` 既被 `server/local.mjs` / `server/ecs-live.mjs`（Node 24）引用，也被 `server/build.mjs` 打包进 Cloudflare Worker。请重点检查 `a995d13` 中 `runUnifiedTick` 的 `setImmediate` fallback（Workers 无 `setImmediate`，请确认是否有 `typeof setImmediate === 'function'` 兜底回退到 `setTimeout`！）以及无 Node 专属模块泄漏。
4. **客户端紧缩帧 (`full: false`) 断线重连与观战切换边界 (`dist/online.js`, `dist/game.js`)**：
   - 检查玩家中途重连、新玩家/补位机器人加入、或房间 `rematch` 切入新一局时，静态元数据缓存是否一定会收到 `full: true` 首帧并彻底清空上一局缓存。
5. **游客直进与账号切换状态机 (`dist/online.js`, `dist/game.js`)**：
   - 核对 `游客 -> 点击好友/联机触发按需登录 -> 登录成功自动续接打开目标弹窗 -> 退出登录回退游客态` 的完整闭环，确认不会出现串档或残留旧账号轮询。
6. **生产 8082 静态打包、GLB 体积与 CSP 验证**：
   - 核对 `dist/` 文件集合严格等于 `server/activate-ecs-static.py` 中的 **15 个文件**（13 基础静态文件 + `models/pig_eggy.glb` + `models/pig_accessories.glb`），确认 Cloudflare Worker 打包体积（`dist/server/index.js` ~2.73 MB）在付费/免费配额内，且 `createImageBitmap` 纹理路径不触发 `Content-Security-Policy` 违规。

---

## 6. 一键本地验证命令（供 Codex 直接运行）

```bash
# 1. 全量语法检查
node --check dist/engine.js dist/view.js dist/arena3d.js dist/audio.js dist/game.js dist/online.js dist/tutorial.js
node --check server/api.mjs server/ecs-live.mjs server/ecs-auth-bridge.mjs server/local.mjs server/build.mjs scripts/bench-netcode.mjs

# 2. Cloudflare Worker 产物构建与语法检查（测完可删 dist/server）
node server/build.mjs && node --check dist/server/index.js

# 3. 无头 200 WS 机器人 + 300 HTTP 客户端 + 100ms 弱网混沌压测（11 项量化门禁）
node scripts/bench-netcode.mjs

# 4. 本地拉起完整前后端服务实测（内置 WS LiveRoom + 0009 迁移）
node server/local.mjs
# 访问 http://127.0.0.1:8766/
```

### 已验证压测基线摘要（`a995d13` 实测）
- **50 个活跃 `2v2` 房（200 WS 机器人）+ 300 HTTP 客户端**：事件循环 `p50 = 0.30ms` / `p99 = 8.64ms` / `max = 9.00ms`；稳态 DB QPS `11.3/s`；单人断连隔离 `0` 次全房 `1011`；20 人并发匹配 `5/5` 房 + `20/20` 0-RTT WS 票据、`0` 错误；WS 紧缩帧省流量 `51.1%`；认证桥并发登录 `14/14` 全 `200`（`0` 次 `429`）。
- **`100ms ± 35ms` 弱网 + `3%` 丢包 + `120ms` 突发卡顿混沌压测**：技能（螺旋冲/臭屁）送达执行率 `100.0%`；输入到首帧确认延时 `p50 = 101.5ms` / `p95 = 117.2ms`（`0` 过期 `echo` 重复）；CSP 对账误差 `p50 = 0.30u` / `p95 = 1.71u`，`180°` 急转回弹 `0` 次。
