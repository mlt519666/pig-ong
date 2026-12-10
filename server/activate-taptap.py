"""Add a cookie-isolated H5 bearer API route to the existing 8082 gateway."""
from pathlib import Path
import subprocess
import sys

config = Path('/opt/pig-ong-arena/ip-full/nginx.conf')
source = Path(sys.argv[1])
previous = config.read_text()
start, end = '    # begin taptap-h5\n', '    # end taptap-h5\n'
marker = '    error_page 497 =308 https://8.134.14.88:8082$request_uri;'
updated = previous
if start in updated:
    before, _, rest = updated.partition(start)
    _, _, after = rest.partition(end)
    updated = before + after
if updated.count(marker) != 1 or 'listen 80 ssl;' not in updated:
    raise SystemExit('Unexpected gateway layout')
updated = updated.replace(marker, marker + '\n\n' + start + source.read_text().rstrip() + '\n' + end)
backup = config.with_name('nginx.conf.before-taptap-h5')
if not backup.exists():
    backup.write_text(previous)
nginx = ['docker', 'exec', 'pig-ong-arena-gateway-1', 'nginx']
try:
    config.write_text(updated)
    subprocess.run(nginx + ['-t'], check=True)
    subprocess.run(nginx + ['-s', 'reload'], check=True)
except BaseException:
    config.write_text(previous)
    subprocess.run(nginx + ['-s', 'reload'], check=False)
    raise
print('TapTap H5 cookie-isolated API route activated')
