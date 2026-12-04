# 在 Linux 云服务器部署《猪猪 ONG！》

游戏使用 Node.js 24 和 SQLite。下列配置将游戏端口绑定在服务器回环地址，由云服务器上的 HTTPS 反向代理提供对外访问。游戏数据和哈希密钥需要持久化。Cloudflare D1 与本部署的 SQLite 各自存储账号和战绩。

## 已部署的 IP 入口

当前入口为 `https://8.134.14.88:8082/`。Nginx 在 8082 提供 HTTPS，转发到统一账号服务。旧 HTTP 入口会跳转到同一地址的 HTTPS 页面。服务器项目目录为 `/opt/pig-ong-arena/pig-ong`，使用 `compose.ip.yml` 和本机覆盖文件 `/opt/pig-ong-arena/ip-full/compose.yml`。

在服务器项目目录执行 `docker compose -p pig-ong-arena -f compose.ip.yml -f /opt/pig-ong-arena/ip-full/compose.yml up -d` 可恢复该网关。旧账号数据库和校验密钥分别保存在 `.ong-data/play.sqlite` 和 `.env.ecs`。统一账号与联机使用 Cloudflare D1。首次用旧 8082 账号登录时，ECS 校验密码后向主站提交短期签名证明。

游戏代理使用 HTTP/1.1 转发 WebSocket。在公开的 HTTPS 代理段透传 Upgrade 和 Connection 头，并保留空 Upgrade 请求的上游长连接。配置后用容器内的 **nginx -t** 校验，再平滑重载。对战长连接使用 **/api/rooms/房间号/stream**。

当前 ECS 的中继连接走 IPv4。网关使用 Docker DNS `127.0.0.11` 动态刷新上游地址，在解析器上禁用 IPv6，并为中继的 TCP/TLS 建连预留 5 秒。排查间歇性的 502 或 504 时，先检查网关日志中的握手超时，并从公网连续请求 `/api/me`。双客户端对战时再分别测 WebSocket 往返、收包间隔和渲染帧时长，以定位网络等待或本地掉帧。


IP 证书由 Let’s Encrypt 签发。服务 `pig-ong-ip-renew.timer` 定期检查续签，续签后重新加载 Nginx。保留公网 TCP 443 供证书挑战，并保留 TCP 8082 供玩家访问。

## 广州实时服务

ECS 的 `ong-guangzhou` 容器运行 `server/ecs-live.mjs`。网关把新房的 `input`、`stream`、`pause` 和 `leave` 请求送进 Docker 私网的 8770 端口，原有房间仍可走原链路。帧同步和碰撞计算在广州完成。Cloudflare D1 仍是统一的账号、好友、房间管理和榜单数据库。容器通过 Docker 私网 8977 的中继完成入场校验和结算回写。`ONG_ECS_LIVE_KEY` 是两个服务共享的独立签名密钥，配置在 ECS 的 `realtime/live.env` 和 Worker Secret 中。

`deploy/compose.live.yml`、`deploy/nginx.live-*.inc` 和 `server/activate-ecs-live.py` 对应生产服务。部署目录 `realtime/app` 包含 `server` 的实时模块及锁定的 `ws` 依赖，还有 `dist/engine.js`。保留 `realtime/data/realtime.sqlite` 及 SQLite WAL 文件。实时服务会保存进行中的对局检查点，并在重启后重试未确认的结算。切换前先验证内网健康检查、8082 路由和 `nginx -t`，再启用 Worker 的对战密钥。需要停用新房分配时，设 Worker 变量 `ONG_ECS_LIVE_ENABLED=0`。保留对战密钥和广州服务，等现有对局结算后再撤下路由。

## 同步 8082 静态界面

账号中继由 `server/ecs-account-relay.mjs` 运行，服务名为 `ong-account-relay`，只在 Docker 私网监听 8771。它复用到原 Pages 中继的 HTTP/2 会话，每 25 秒检查连接活性。部署时将原 `ip-full/nginx-relay.inc` 复制为 `realtime/relay.inc`，所有者设为 root、组设为 1000、权限为 0640，作为只读挂载供非 root 服务读取。启动 `deploy/compose.live.yml` 中的账号中继并验证 `/api/me` 后，用 `server/activate-account-relay.py` 验证并平滑切换网关。旧账号密码校验仍经过原校验服务，实时 WebSocket 仍直达广州对战服务。

先构建并发布 Worker，再用 tar 打包 dist 下的 index.html、guide.html、style.css、engine.js、view.js、arena3d.js、audio.js、game.js、online.js、tutorial.js、vendor/three.module.min.js 和 sounds 下的 fight.mp3、victory.mp3。归档中的路径以 dist 内部为根。

将归档传到 ECS 的 **/opt/pig-ong-arena/web-版本号.tar**。用 Python 运行 **server/activate-ecs-static.py 版本号**，切换 8082 的静态版本。入口直接从 ECS 提供网页和 3D 资源，并继续通过联机服务处理登录和比赛。上线后核对 8082 的网页、说明书和脚本版本，再确认 GitHub 提交与 README 同步。

## 1. 域名与安全组

将域名的 A 记录指向 `8.134.14.88`。如果机器位于中国大陆，先确认域名已通过所需的 ICP 备案和接入流程。公开端口与端口映射都不能代替备案。

在云服务器的安全组和系统防火墙放行公网 TCP 443。若使用 HTTP 证书验证或 HTTP 跳转，也放行 TCP 80。SSH 端口仅向自己的管理 IP 开放。游戏后端的 8766 无需对公网开放。

## 2. 启动游戏

将部署包解压到独立目录，例如 `/opt/pig-ong`，在该目录运行以下命令。将示例域名替换成自己的实际 HTTPS 域名。服务器需已安装 Docker 和 Compose。

```sh
sudo install -d -m 0750 -o 1000 -g 1000 .ong-data
test ! -e .env.ecs && (umask 077
  printf 'ONG_PUBLIC_ORIGIN=https://play.example.com\n'
  printf 'ONG_PASSWORD_PEPPER=%s\n' "$(openssl rand -hex 32)"
) > .env.ecs
sudo docker compose --env-file .env.ecs -f compose.ecs.yml up -d
curl -fsS http://127.0.0.1:8766/api/me
```

再次部署时继续使用现有 `.env.ecs` 和 `.ong-data`。请备份两者。若本机 8766 已被占用，在 `.env.ecs` 加上 `ONG_BIND_PORT=18766`，并将反向代理和本机检查端口同步调整为 18766。

## 3. 配置反向代理

如果服务器已经有 Caddy，可在现有配置中追加独立的域名站点。保留服务器上已有站点。

```caddyfile
play.example.com {
  reverse_proxy 127.0.0.1:8766 {
    header_up X-Real-IP {remote_host}
  }
}
```

如果使用现有 Nginx，在该域名的 HTTPS `server` 内使用下面的转发段，并沿用域名的有效证书。

```nginx
location / {
    proxy_pass http://127.0.0.1:8766;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
}
```

配置后先校验并重载反向代理，再用实际域名请求 `/api/me`。成功时应看到 `{"available":true,"me":null}`。用两个账号验证注册、添加好友、进入同一场比赛和排行榜。

### 使用 Nginx 备用 HTTPS 端口

如果已经具备公网接入条件，但 443 需要留给其他业务，可以让 Nginx 在 8443 提供游戏服务。后端仍使用回环地址。在安全组和防火墙允许 TCP 8443，将 `ONG_PUBLIC_ORIGIN` 设为 `https://play.example.com:8443` 后重新启动游戏服务。证书可通过域名 DNS 验证申请和续期，或使用已配置自动续期的域名证书。

```nginx
server {
    listen 8443 ssl;
    server_name play.example.com;
    ssl_certificate /etc/letsencrypt/live/play.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/play.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8766;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

通过 `sudo nginx -t` 校验配置，重载后检查 `https://play.example.com:8443/api/me`。广州等中国内地实例的公开网站仍须满足备案和接入要求，直接访问公网 IP 或改用 8443 同样适用。

## 官方参考

- [阿里云 ECS 安全组入站规则](https://www.alibabacloud.com/help/en/ecs/user-guide/security-group-rules)
- [阿里云 ICP 备案要求](https://www.alibabacloud.com/help/en/icp-filing/basic-icp-service/product-overview/icp-filing-requirements-for-a-regular-website)
- [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)
