#!/usr/bin/env bash
# Run on the gateway with the Hearth virtual host path and container name.
set -euo pipefail
umask 077
site=${1:?supply the Hearth vhost path}
container=${2:?supply the serving OpenResty container}
old='location ~ ^/(?:health$|api/) {'
new='location ~ ^/(?:health$|privacy$|terms$|support$|api/) {'
[[ -f "$site" && ! -L "$site" ]]
grep -Fq 'server_name hearth.aimo.plus;' "$site"
if grep -Fq "$new" "$site"; then echo "Already enabled"; exit 0; fi
[[ $(grep -Fc "$old" "$site") == 1 ]]
docker exec "$container" nginx -t
backup=$(mktemp "${site}.before-notices.XXXXXXXX")
cp -p "$site" "$backup"
echo "Backup $backup"
rollback() {
  trap - ERR
  cp -p "$backup" "$site"
  docker exec "$container" nginx -t && docker exec "$container" nginx -s reload
  exit 1
}
trap rollback ERR
python3 - "$site" "$old" "$new" <<'PY'
import os, pathlib, shutil, sys, tempfile
site=pathlib.Path(sys.argv[1])
old,new=(a.encode() for a in sys.argv[2:])
content=site.read_bytes()
assert content.count(old)==1
with tempfile.NamedTemporaryFile(dir=site.parent, delete=False) as tmp:
    tmp.write(content.replace(old,new))
shutil.copystat(site,tmp.name)
os.replace(tmp.name,site)
PY
docker exec "$container" nginx -t
docker exec "$container" nginx -s reload
trap - ERR
echo 'Hearth notice routes enabled'
