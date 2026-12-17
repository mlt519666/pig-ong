# 猪猪 ONG！开发文档

版本 0.6 · 浏览器与联机服务

## 目录与边界

| 位置 | 职责 |
| --- | --- |
| `dist/index.html`、`dist/style.css` | 响应式擂台、战斗状态、捏猪画框、食堂与榜单 |
| `dist/engine.js` | 独立于 DOM 的对局状态、属性换算、AI、碰撞、出圈与结算 |
| `dist/view.js` | Canvas 2D 绘制，按设备像素比例缩放，造型和战斗画面复用猪猪绘制逻辑 |
| `dist/audio.js` | Web Audio 合成开赛、撞击、臭屁、倒计时节拍和结算音效 |
| `dist/sounds/` 与 `dist/guide.html` | 赛中、获胜的短旋律 MP3 与在线玩家说明书 |
| `dist/game.js` | 键盘与 Pointer Events、固定步长驱动、UI、赛事流程、本机存档 |
| `dist/online.js` | 注册、登录、好友申请、房间和同步输入 |
| `server/api.mjs` | 会话、好友、邀请、房间和服务端权威模拟 |
| `server/local.mjs` 与 `drizzle/` | 本机 Node HTTP、WebSocket 实时房间、SQLite 适配，以及 SQLite / D1 共同使用的表定义与迁移（`0000`–`0010`） |
| `server/build.mjs`、`taptap/build.mjs` 与 `scripts/verify.mjs` | Worker 打包（支持 `ONG_PUBLIC_ORIGIN`）、TapTap H5 配置注入（`ONG_CONFIG` / `ONG_TAPTAP_API_BASE`）与统一校验脚本 |

直接打开 `dist/index.html` 或用静态服务器托管 `dist`。JavaScript 使用延迟加载脚本，依赖顺序为模拟、绘制、音效、UI。脚本可分别用 `node --check` 检查语法。Node 可直接加载模拟文件，通过 `globalThis.OngEngine` 驱动无界面回归验证。

## 对局实现

- `create(profile, bracket, arena)` 取属性及造型快照，`createMatch` 创建多猪和队伍。每局随机挑选新擂台，顶点供绘制、出圈和 AI 避边共用。耐力赛将单局限时设为 `null`，保持耗竭转身和恢复。暂停冻结模拟，结算后由玩家开新局。局数与重量磨损持久化。
- 大赛在进入新局时记录重量损耗，扣除 `min(当前重量 × 0.005, max(0, 当前重量 - 5.5))`。沿用 `wearCents` 字段读写精确值，显示时再保留两位小数，支持旧存档。
- 横屏使用当前画布比例配置本机对局宽度，联机房共享固定宽度比例。绘制和出圈使用相同的场地边线。两枚技能键在画布边界吸附，布局保存在 `pig-ong-skills`。
- `update(game, input, dt)` 每步接收二维移动向量、转圈、冲刺、放屁。浏览器用 120 Hz 固定步长模拟，用 `requestAnimationFrame` 绘制。掉帧时每帧最多补 60 ms 的模拟，切出窗口清空输入。
- 每只猪以头、身体、屁股三个圆表示。对 9 组形状对执行接触判定。位置用按重量分摊的七轮投影分离，加上 5 单位间隙，消去继续相互挤入的法向速度。阻挡和 Ong 击退使用不同判定。
- 局内体力按输入和持续时间消耗，每局开始补满。重量由属性、存档状态和大赛损耗决定。主动 Ong 的击退速度与受击方有效重量成反比。
- 造型缓存 `length, width, curl, color` 和可选的 `clay`。旧存档省略 `clay` 时以原轮廓绘制。捏猪以 32 个径向采样记录局部变形。拖动向量投影到各采样方向，按离抓点的角距离衰减，前侧约束保持轮廓与身体相连。战斗用覆盖变形轮廓和抖动的保守圆形碰撞壳，凹窝处的碰撞间隙可能较宽。
- 臭屁以屁股圆心向后张开扇形，在释放的模拟步测试目标形状圆。命中禁用控制 1 秒，后续位移仍按惯性和碰撞更新。
- 音频上下文由「开打」或音效开关解锁。两段原创短旋律使用有衰减的合成拨弦音色。Worker 内嵌二进制音频，静音偏好用 `pig-ong-audio` 存储。

## 本机数据与云端养成

`localStorage` 键为 `pig-ong-v1`。登录后账号资料、造型、体力/重量等级、饲料库存、磨损与每日领取状态由服务端权威存储（迁移 `0009_cloud_progression.sql` 及 `feed_ledger` 审计流水），客户端本地缓存仅作离线回退与操控布局持久化。

- `POST /api/feed/claim`：按北京时间每日原子领取 2 袋免费饲料。
- `POST /api/feed/restore`：原子扣 1 袋饲料恢复状态与大赛重量磨损。
- `POST /api/feed/upgrade`：原子扣 3 袋饲料提升 `stamina` 或 `mass` 等级（上限 8），并同步权威 `pig_level`（`POST /api/profile/level` 禁止越权伪造等级）。

## 当前联机架构

本机运行 `node server/local.mjs`（或在根目录执行 `node scripts/verify.mjs` 进行语法、全量回归测试与 Worker/TapTap 构建验证）。联机存档默认在 `.ong-data/play.sqlite`。当 `server/node_modules/ws` 已安装且未设置 `ONG_ECS_LIVE_KEY` 时，`local.mjs` 自动开启进程内 `LiveRoom` 与 `/api/rooms/:id/stream` WebSocket 实时链路；未安装 `ws` 时优雅降级为 HTTP 同步。生产环境由广州 ECS `server/ecs-live.mjs` 承载 WebSocket 实时房间，并配合 `drizzle/0010_concurrency_indexes.sql` 并发索引与已完成房间的 15 秒内存回收机制保持高并发稳定。

Sites 部署先运行 `node server/build.mjs`，Worker 使用 `DB`、密码秘密值及可选 `ONG_PUBLIC_ORIGIN`。TapTap H5 构建运行 `node taptap/build.mjs`（支持 `ONG_TAPTAP_API_BASE`），通过生成 `config.js` 注入 `globalThis.ONG_CONFIG` 启用内存 Bearer 会话与隐私勾选，无需字符串替换源码。数据库和秘密值不在源码中。

好友房等候阶段支持房主调整成员队伍（`POST /api/rooms/:id/team`）、移出成员（`POST /api/rooms/:id/kick`）以及成员/房主离开房间（`POST /api/rooms/:id/exit`，避开生产 Nginx 实时路由，房主离开时自动移交房主或解散空房）。历史迁移 `0008_room_rematch.sql` 的 `room_rematches` 表为向后兼容保留，当前同房号再来一把采用归档重用方案。

`GET /api/leaderboard?page=N&mode=...` 只对登录用户开放，每页返回 20 条名次、显示名、联机出圈数及本人标记，同时返回 `self` 字段展示当前登录玩家在所选模式下的精确排名与累计出圈数。出圈数来自大赛与好友房结算，通过 `payouts` 主键和触发器防止重复发放。

退出在线个人混战的观战后，客户端暂时在后台轮询结算，保留该局击退战绩。退出登录时停止后台轮询。

## 后续联机架构

客户端提交移动向量与技能边沿事件；房间进程权威计算碰撞、技能次数、眩晕、出圈和结算。账户、猪猪、经济与排行榜由持久化服务维护。推荐先把当前模拟抽成共享模块，再实现房间与存储。

| 模块 | 接口或存储 | 一致性要求 |
| --- | --- | --- |
| 身份与领猪 | 登录回调、`GET /me`、`users`、`pigs` | 使用稳定身份 ID，`pigs.owner_id` 唯一，在事务内首次发猪 |
| 造型 | `PUT /me/pig/shape` | 服务端验证范围、颜色和版本。开局冻结碰撞参数和属性快照 |
| 饲料 | `POST /me/feed/claim`、`/restore`、`/upgrade`、饲料流水 | 服务器以北京时间计算领奖日。用户与领奖日设唯一键。恢复和升级原子扣库存 |
| 房间 | 匹配接口，WebSocket 输入与状态快照 | 客户端发送输入序号，房间限流并校验顺序。重连带最后确认帧。技能、体力与时间由房间裁定 |
| 对局 | `matches`、`match_players`、赛事轮次 | `match_id` 唯一结算。对局结果、状态损耗、榜单计数和冠军领奖一起提交 |
| 榜单 | `GET /leaderboard?season=…&cursor=…` | 按出圈计数、冠军数及稳定 ID 排序。有效真人局计分，支持分页和本人名次 |

正式匹配可再加客户端预测、主动推送、掉线宽限时间和重放。碰撞、技能和结算继续以服务器为准。

## 迭代顺序

1. 原型阶段验证首次操作、碰撞手感、造型尺度和手机触控。
2. 接真实身份、猪猪与饲料账本，验证跨设备同步和重复请求。
3. 实现双人房间与断线重连，做延迟、丢包与快速转向回归。
4. 加入有效对局统计、全服榜与赛季大赛。为冲榜数据提供异常查询和运营复核。

## 回归清单

- 键盘持续输入、触屏拖动、划圈及多指技能，切换焦点时释放按键。
- 屁股击退、头身阻挡、最小与最大造型碰撞、重量变化和同时出圈。
- 臭屁朝向、距离、空放、双边眩晕、1 秒后恢复输入。
- 四种场地边界与画布留边。自由捏形出框、撤销、保存、刷新的行为。胜负音效、末段加速和全局静音。
- 昵称切换、刷新、重新进局、造型默认值、每日领取、恢复和升级。
- 耐力赛暂停与继续、体力归零后恢复且继续、出圈结算、每局 0.5% 损耗、5.5 kg 保护及三连胜奖励。
