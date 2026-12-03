# 猪猪 ONG！

这是一个可以用键盘、鼠标和触屏玩的 2D 猪猪对抗原型。

在线入口：[云服务器 IP 联机版](http://8.134.14.88:8082/) · [Cloudflare 联机版](https://pig-ong-arena.pig-ong.workers.dev/) · [Sites 备用联机版](https://pig-ong-arena.inquisitivefjord5.chatgpt.site/)。各入口的账号和战绩独立，好友约局请使用同一入口。

云服务器入口已在 2026 年 12 月 3 日从外网验证注册、登录会话、好友邀请、双客户端 4v4 和排行榜。该入口使用 HTTP，浏览器密码管理器的主动保存功能可能受浏览器限制。服务器持续运行时地址持续提供服务。

## 运行

使用 Node.js 24。在项目目录运行 `node server/local.mjs`，打开终端显示的本机地址。SQLite 默认写入 `.ong-data/`，可用 `ONG_PORT` 更换端口。可在两个独立的浏览器会话中注册账号，使用同一个服务实例测试好友联机。

打开游戏会先弹出说明书。继续后登录或注册，用户名 2–20 个字符，密码至少 6 个字符。登录后先选对战规模，再进入擂台。

## 操作

![立体擂台与猪猪](docs/arena-preview.png)

| 擂台下方提示 | 触发时机 |
| --- | --- |
| **🔥 KILL ×1、×2、×3…** | 对局开场至少有 3 名对手时，显示本局由你击出擂台的累计人数。 |
| **🔥 狂热** | 10 秒内连续击出至少 3 名对手时触发。3 秒内移动不消耗体力，体力条会燃烧。场内重量保持不变，大赛在开局结算重量。 |

- 拖动猪猪屁股，或按 WASD / 方向键，让猪猪屁股朝移动方向顶人。
- 勾选「记住登录信息」会记住用户名，并请求浏览器密码管理器保存密码。注册时填写校验问题和至少 1 个字符的私密答案，已有账号可在「好友联机」补设。忘记密码时先查看问题，答对后设置新密码。
- 每局开场体力自动回满。停在原地会缓慢回体力，耗尽后也可原地转屁股。
- 按 Space 或长按「螺旋冲」。触屏还可以在擂台内快速划圈触发冲刺。转圈时尽量让屁股扫到对手。
- 按 F 或点「臭屁」。每局一次，屁股方向的近距离扇形命中后，对手眩晕 1 秒。放空也会消耗次数。
- 每局随机抽取圆台、方台、六角台或波浪台。右上角显示当前台型。
- 在「捏猪猪」的大画框里拉捏紫色轮廓，局部做出凸起或凹窝。「长宽、尾巴与颜色」里可继续细调。保存后，下局用新造型上场。
- 点击「音效」可切换战斗音效和轻快的登场、胜利旋律。
- 注册即领取猪猪。「喂食 / 升级」可每日领饲料、恢复状态并提高上限。人机养成保存在当前浏览器的账号存档。
- 「对战规模」同时用于练习和 Ong 大赛。可选 1v1、4–10 只猪的个人混战，或 2v2、4v4、2v2v2、3v3v3。陪练猪每局从正向昵称中随机抽取，同局不重名。按猪身颜色和徽记区分队伍，个人混战提前出圈可退出观战。
- 「好友联机」使用用户名和密码注册。发送好友申请，等对方接受后创建房间、邀请并开赛。房主可在组队房间为好友选队，空位由电脑补齐。
- 「Ong 大赛」采用选择的对战规模，没有单局时限。体力耗尽后可以原地转身并恢复。每局开场扣当前重量的 0.5%，最低扣到 5.5 kg。达到 5.5 kg 或更轻时，擂台上方会提示重量告急。
- 横屏擂台沿画布扩大，四周留小边距。点击「调整技能键」，可把螺旋冲和臭屁圆键拖到适合自己的边缘。
- 右上角的「我的猪猪」和「排行榜」点击展开。全站榜按服务器结算的联机出圈数排序，包含所有已注册账号，可翻页查看。

## Cloudflare 部署

游戏使用同一个 Worker 提供页面与游戏 API，并用绑定为 `DB` 的 Cloudflare D1 保存账号、好友、房间和榜单。从 Cloudflare 部署的玩家应使用同一个公开地址。独立的 Cloudflare D1 从新数据库开始，Sites 的既有账号和战绩仍留在 Sites。

1. 运行 `pnpm dlx wrangler login`，在浏览器登录 Cloudflare 并允许 Wrangler 访问。
2. 把 `wrangler.example.jsonc` 复制为 `wrangler.local.jsonc`。运行 `pnpm dlx wrangler d1 create pig-ong --config wrangler.local.jsonc`，把输出的 D1 数据库 ID 填入 `database_id`。
3. 运行 `pnpm dlx wrangler d1 migrations apply pig-ong --remote --config wrangler.local.jsonc`，应用数据库迁移。
4. 运行 `node server/build.mjs`，接着运行 `pnpm dlx wrangler secret put ONG_PASSWORD_PEPPER --config wrangler.local.jsonc`。首次部署输入一个随机生成的长密钥并妥善保存。更新时继续使用现有密钥。
5. 运行 `pnpm dlx wrangler deploy --config wrangler.local.jsonc`，分享命令输出的 HTTPS 地址。首次部署若提示设置 `workers.dev` 子域名，在 Cloudflare 面板完成设置。

## 文档

- [玩家说明书](dist/guide.html)
- [需求文档](docs/PRD.md)
- [开发文档](docs/DEVELOPMENT.md)
- [Linux 云服务器部署](docs/ECS-DEPLOYMENT.md)
