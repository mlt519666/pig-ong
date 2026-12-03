# 在 Linux 云服务器部署《猪猪 ONG！》

游戏使用 Node.js 24 和 SQLite。下列配置将游戏端口绑定在服务器回环地址，由云服务器上的 HTTPS 反向代理提供对外访问。游戏数据和哈希密钥需要持久化。Cloudflare D1 与本部署的 SQLite 各自存储账号和战绩。

## 已部署的 IP 入口

当前入口为 `http://8.134.14.88:8082/`。它直接运行静态单机试玩版。服务器项目目录为 `/opt/pig-ong-arena/pig-ong`，使用 `compose.ip.yml` 和服务器本地覆盖文件 `/opt/pig-ong-arena/ip-preview/compose.yml`。Nginx 将宿主机 8082 映射到容器 80，并从 `/opt/pig-ong-arena/ip-preview/www` 提供游戏文件。

在服务器项目目录执行 `docker compose -p pig-ong-arena -f compose.ip.yml -f /opt/pig-ong-arena/ip-preview/compose.yml up -d` 可恢复该入口。旧账号数据库保存在 `.ong-data/play.sqlite`，密钥保存在 `.env.ecs`。请保留并备份这两个位置。统一账号和联机由 Cloudflare HTTPS 主站提供。

如要用 IP 提供统一登录，需要先完成公网证书验证。当前 Let’s Encrypt 测试环境报告连接 443 超时。游戏入口仍可继续使用 8082。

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
