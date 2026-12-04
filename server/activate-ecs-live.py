"""Install validated live routes in the existing 8082 gateway."""
from pathlib import Path
import shutil
import subprocess
import sys

gateway = Path('/opt/pig-ong-arena/ip-full/nginx.conf')
snippets = Path(sys.argv[1])
previous = gateway.read_text()
public_marker = '    error_page 497 =308 https://8.134.14.88:8082$request_uri;'
control_marker = '    listen 8977;'


def insert(config, marker, name):
    start, end = f'    # begin {name}\n', f'    # end {name}\n'
    if start in config:
        before, _, rest = config.partition(start)
        _, _, after = rest.partition(end)
        config = before + after
    if config.count(marker) != 1:
        raise ValueError(f'Expected exactly one marker for {name}')
    block = start + (snippets / f'nginx.{name}.inc').read_text().rstrip() + '\n' + end
    return config.replace(marker, marker + '\n\n' + block)


updated = insert(insert(previous, public_marker, 'live-public'), control_marker, 'live-control')
backup = gateway.with_name('nginx.conf.before-ecs-live')
if not backup.exists():
    shutil.copy2(gateway, backup)
nginx = ['docker', 'exec', 'pig-ong-arena-gateway-1', 'nginx']
try:
    gateway.write_text(updated)
    subprocess.run(nginx + ['-t'], check=True)
    subprocess.run(nginx + ['-s', 'reload'], check=True)
except BaseException:
    gateway.write_text(previous)
    subprocess.run(nginx + ['-s', 'reload'], check=False)
    raise
