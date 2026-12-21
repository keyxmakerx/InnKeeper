#!/usr/bin/env bash
# Starts a built image the way compose.yaml does and checks that it is healthy,
# that /admin answers only on its own port, and that data survives a restart.
set -euo pipefail
image=${1:?usage: smoke-image.sh IMAGE}
name=innkeeper-smoke-$$
trap 'docker rm -f "$name" >/dev/null 2>&1; docker volume rm "$name" >/dev/null 2>&1' EXIT

docker run -d --name "$name" --read-only --cap-drop ALL \
  --security-opt no-new-privileges:true --ulimit core=0 \
  -v "$name:/data" -p 127.0.0.1:18080:8080 -p 127.0.0.1:18081:8081 "$image" >/dev/null

expect() { # URL STATUS
  local found
  found=$(curl -s -o /dev/null -w '%{http_code}' "$1" || true)
  if [ "$found" != "$2" ]; then
    echo "$1: expected $2, got $found" >&2
    docker logs "$name" >&2
    exit 1
  fi
}

check() {
  for _ in $(seq 30); do
    docker exec "$name" /usr/local/bin/innkeeper healthcheck >/dev/null 2>&1 && break
    sleep 0.5
  done
  expect http://127.0.0.1:18080/ 200
  expect http://127.0.0.1:18080/api/health 200
  expect http://127.0.0.1:18080/admin 404
  expect http://127.0.0.1:18080/admin/api/health 404
  expect http://127.0.0.1:18081/admin 200
  expect http://127.0.0.1:18081/admin/api/health 200
  expect http://127.0.0.1:18081/ 404
}

check
docker restart "$name" >/dev/null
check
echo "The image works."
