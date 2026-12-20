#!/usr/bin/env python3
"""Activate a trusted game-asset tarball on the existing public 8082 gateway."""
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path

base = Path("/opt/pig-ong-arena")
gateway = "pig-ong-arena-gateway-1"
config = base / "ip-full/nginx.conf"
override = base / "ip-full/compose.yml"
static = base / "ip-static"
game = base / "pig-ong"

assets = {
    "index.html", "guide.html", "style.css", "engine.js", "view.js", "arena3d.js",
    "audio.js", "game.js", "online.js", "tutorial.js", "vendor/three.module.min.js",
    "sounds/fight.mp3", "sounds/victory.mp3", "models/pig_eggy.glb", "models/pig_accessories.glb"
}

token = sys.argv[1]
if not re.fullmatch(r"[a-z0-9-]{6,40}", token):
    raise SystemExit("Invalid release identifier")
archive = base / f"web-{token}.tar"
release = static / "releases" / token
with tarfile.open(archive) as tar:
    members = tar.getmembers()
    if {member.name for member in members} != assets or not all(member.isfile() for member in members):
        raise SystemExit("Unexpected asset in static release")
    release.mkdir(parents=True, mode=0o755, exist_ok=False)
    for member in members:
        target = release / member.name
        target.parent.mkdir(parents=True, mode=0o755, exist_ok=True)
        target.write_bytes(tar.extractfile(member).read())
        target.chmod(0o644)

settings = """
        root /srv/ong-static/current;
        gzip on;
        gzip_vary on;
        gzip_types text/css text/javascript application/javascript model/gltf-binary;
        add_header Cache-Control "public, max-age=0, must-revalidate";
        add_header X-Content-Type-Options nosniff always;
        add_header Content-Security-Policy "default-src 'self'; connect-src 'self' wss://8.134.14.88:8082; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" always;
"""
static_locations = r"""
    location = / {
        try_files /index.html @ong_static_fallback;
""" + settings + """
    }
    location ~ ^/(?:index\\.html|guide\\.html|style\\.css|(?:engine|view|arena3d|audio|game|online|tutorial)\\.js|vendor/three\\.module\\.min\\.js|sounds/(?:fight|victory)\\.mp3|models/pig_(?:eggy|accessories)\\.glb)$ {
        try_files $uri @ong_static_fallback;
""" + settings + """
    }
"""
compose = [
    "docker", "compose", "-p", "pig-ong-arena", "-f", "compose.ip.yml", "-f", str(override)
]
old_config, old_override = config.read_text(), override.read_text()
current = static / "current"
previous = os.readlink(current) if current.is_symlink() else None


def activate(target):
    pending = static / ".current-next"
    pending.symlink_to(target, target_is_directory=True)
    pending.replace(current)


def run(*args):
    subprocess.run(args, cwd=game, check=True)


activate(Path("releases") / token)
if "/srv/ong-static/current" not in old_config:
    try:
        upstream = re.search(r"(?ms)^    location / \{\n(.*?)^    \}", old_config).group(1)
        named = "\n    location @ong_static_fallback {\n" + upstream + "    }\n"
        config.write_text(old_config.replace("    location / {\n", static_locations + named + "    location / {\n", 1))
        mount = "      - /opt/pig-ong-arena/ip-full/nginx.conf:/etc/nginx/conf.d/default.conf:ro\n"
        if mount not in old_override:
            raise RuntimeError("Gateway config mount not found")
        override.write_text(old_override.replace(mount, mount + f"      - {static}:/srv/ong-static:ro\n", 1))
        run(*compose, "run", "-T", "--rm", "--no-deps", "gateway", "nginx", "-t")
        run(*compose, "up", "-d", "--no-deps", "gateway")
        run("docker", "exec", gateway, "nginx", "-t")
    except Exception:
        config.write_text(old_config)
        override.write_text(old_override)
        if previous is None:
            current.unlink()
        else:
            activate(previous)
        run(*compose, "up", "-d", "--no-deps", "gateway")
        raise

elif "game|online)" in old_config:
    try:
        config.write_text(old_config.replace("game|online)", "game|online|tutorial)", 1))
        run("docker", "exec", gateway, "nginx", "-t")
        run("docker", "exec", gateway, "nginx", "-s", "reload")
    except Exception:
        config.write_text(old_config)
        if previous is not None:
            activate(previous)
        raise

print("Activated static release", token)
