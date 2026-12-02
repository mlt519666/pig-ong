# 在 Linux 云服务器部署《猪猪 ONG！》

游戏使用 Node.js 24 和 SQLite。下列配置将游戏端口绑定在服务器回环地址，由云服务器上的 HTTPS 反向代理提供对外访问。游戏数据和哈希密钥需要持久化。Cloudflare D1 与本部署的 SQLite 各自存储账号和战绩。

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

## 官方参考

- [阿里云 ECS 安全组入站规则](https://www.alibabacloud.com/help/en/ecs/user-guide/security-group-rules)
- [阿里云 ICP 备案要求](https://www.alibabacloud.com/help/en/icp-filing/basic-icp-service/product-overview/icp-filing-requirements-for-a-regular-website)
- [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)
