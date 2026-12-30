#!/usr/bin/env bash
# Starts a built image the way compose.yaml does and checks that it is healthy,
# that /admin leaves the app's port if it has an address of its own, that data
# survives a new container, that nightly backups have a place to go, that a
# backup can be made and brought back, and that much can be deleted at once.
set -euo pipefail
image=${1:?usage: smoke-image.sh IMAGE}
name=innkeeper-smoke-$$
saved=$(mktemp -d)
trap 'docker rm -f "$name" >/dev/null 2>&1; docker volume rm "$name" "$name-secret" "$name-backups" >/dev/null 2>&1; rm -r "$saved"' EXIT
options=(--read-only --cap-drop ALL --security-opt no-new-privileges:true --ulimit core=0
  --memory 1536m --memory-swap 1536m
  -v "$name:/data" -v "$name-secret:/secret" -v "$name-backups:/backups")

start() { # MORE OPTIONS
  docker run -d --name "$name" "${options[@]}" "$@" \
    -p 127.0.0.1:18080:8080 -p 127.0.0.1:18081:8081 "$image" >/dev/null
}
start

expect() { # URL STATUS
  local found
  found=$(curl -s -o /dev/null -w '%{http_code}' "$1" || true)
  if [ "$found" != "$2" ]; then
    echo "$1: expected $2, got $found" >&2
    docker logs "$name" >&2
    exit 1
  fi
}

wait_for_it() {
  for _ in $(seq 30); do
    docker exec "$name" /usr/local/bin/innkeeper healthcheck >/dev/null 2>&1 && break
    sleep 0.5
  done
  # Nobody has set it up, so every page leads to the setup.
  expect http://127.0.0.1:18080/ 307
  expect http://127.0.0.1:18080/api/health 200
}

check() {
  wait_for_it
  expect http://127.0.0.1:18080/admin 200
  expect http://127.0.0.1:18080/admin/api/setup 200
}

check
# Two copies of the pages lie in the image, and browsers get the smaller one.
script=$(curl -s http://127.0.0.1:18080/admin | grep -o '/admin/assets/[^"]*\.js' | head -1)
curl -s -o /dev/null -D - -H 'Accept-Encoding: gzip' "http://127.0.0.1:18080$script" \
  | grep -qi '^content-encoding: gzip' || { echo "$script is not compressed" >&2; exit 1; }
docker rm -f "$name" >/dev/null
start -e INNKEEPER_ORIGIN=https://inn.example \
  -e INNKEEPER_ADMIN_ORIGIN=https://desk.example
wait_for_it
expect http://127.0.0.1:18080/admin 404
expect http://127.0.0.1:18080/admin/api/setup 404
expect http://127.0.0.1:18081/admin 200
expect http://127.0.0.1:18081/admin/api/setup 200
expect http://127.0.0.1:18081/ 404
# The image has no shell. A copy into the folder shows who may write there.
owner=$(docker cp "$name:/backups" - | tar -tvn | awk 'NR == 1 { print $2 }')
[ "$owner" = 65532/65532 ] || { echo "/backups belongs to $owner" >&2; exit 1; }

docker exec "$name" innkeeper backup - > "$saved/backup.db"
docker cp -q "$name:/secret/server.secret" "$saved/server.secret"
docker cp -q "$name:/usr/share/doc/innkeeper/licences.txt" "$saved/licences.txt"
grep -q '^axum ' "$saved/licences.txt"
docker cp -q "$name:/usr/share/doc/innkeeper/LICENSE" "$saved/LICENSE"
cmp LICENSE "$saved/LICENSE"
docker rm -f "$name" >/dev/null
docker volume rm "$name" "$name-secret" >/dev/null
docker run --rm -i "${options[@]}" "$image" restore-secret - < "$saved/server.secret"
docker run --rm -i "${options[@]}" "$image" restore - < "$saved/backup.db"
start
check
docker rm -f "$name" >/dev/null
code="seven brass kettles"
start -e INNKEEPER_ORIGIN=https://inn.example -e INNKEEPER_SETUP_CODE="$code"
wait_for_it
python3 "$(dirname "$0")/smoke-delete.py" http://127.0.0.1:18080 https://inn.example "$code"
echo "The image works."
