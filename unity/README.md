# Unity 3D 原型

用 Unity 6.0 和 WebGL Build Support 打开本目录。选择「猪猪 ONG → 打开 Unity 原型」来生成擂台场景，在编辑器按 Play。按方向键或拖动猪猪控制移动，将对手挤出有厚度的圆台。场景使用 Unity 刚体和插值，目标 60 FPS，需在目标设备测量实际帧率。

选择「猪猪 ONG → 构建 WebGL 原型」会输出到 Builds/WebGL。发布完整网页版前，还需迁移现有联机、连杀、体力、重量、技能、养成和捏猪功能。

## 微信小游戏

用支持 Unity 导出的微信小游戏转换 SDK 或团结引擎适配版导出，再导入微信开发者工具。将小游戏 game.json 的 deviceOrientation 设置为 landscape，随后在左右横屏各测试一轮。

在场景的 OngWeChat 组件配置已加入请求白名单的 HTTPS API 源站，并将微信登录按钮绑定到 Login。OngWechatLogin 通过 wx.login 获取一次性凭证，后端与微信交换并签发游戏会话。客户端在内存中保留会话，通过 Authorization Bearer 可以调用与网页相同的联机 API。AppSecret 仅通过 Worker secret ONG_WECHAT_SECRET 配置，AppID 使用 ONG_WECHAT_APP_ID。

当前仓库提供原型和登录桥接源码。尚未构建或提交小游戏，也没有可用于真实短信或微信帐号验收的外部配置。
