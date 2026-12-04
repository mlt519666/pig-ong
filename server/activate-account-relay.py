"""Route account HTTP requests through the persistent internal HTTP/2 relay."""
from pathlib import Path
import shutil
import subprocess

config = Path('/opt/pig-ong-arena/ip-full/nginx.conf')
previous = config.read_text()
pool = '''upstream ong_account_pool {
    zone ong_account_pool 64k;
    resolver 127.0.0.11 valid=30s ipv6=off;
    server ong-account-relay:8771 resolve;
    keepalive 16;
}

'''
route = '''    location /api/ {
        proxy_pass http://ong_account_pool;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header X-Ong-Ecs-Proof "";
        proxy_connect_timeout 2s;
        proxy_read_timeout 19s;
    }

'''
marker = '    error_page 497 =308 https://8.134.14.88:8082$request_uri;'
if previous.count(marker) != 1:
    raise SystemExit('Expected the public 8082 gateway')
updated = previous
if 'upstream ong_account_pool {' not in updated:
    updated = pool + updated
if '    location /api/ {' not in updated:
    updated = updated.replace(marker, marker + '\n\n' + route)
public, separator, internal = updated.partition('# This listener is reachable only on the Compose network.')
if not separator:
    raise SystemExit('Expected the private account listener')
internal = internal.replace('proxy_pass https://ong_live_pool;', 'proxy_pass http://ong_account_pool;')
updated = public + separator + internal
backup = config.with_name('nginx.conf.before-account-h2')
if not backup.exists():
    shutil.copy2(config, backup)
nginx = ['docker', 'exec', 'pig-ong-arena-gateway-1', 'nginx']
try:
    config.write_text(updated)
    subprocess.run(nginx + ['-t'], check=True)
    subprocess.run(nginx + ['-s', 'reload'], check=True)
except BaseException:
    config.write_text(previous)
    subprocess.run(nginx + ['-s', 'reload'], check=False)
    raise
