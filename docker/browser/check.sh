#!/usr/bin/env bash
# このテストが作成したComposeプロジェクト内だけで、作成・更新・後片付けを行う。
set -euo pipefail
cd "$(dirname "$0")/../.."
node -e 'require.resolve("playwright")'
run_id="$(node -p 'require("node:crypto").randomUUID()')"
export BROWSER_TEST_CODE="test-$run_id"
BROWSER_TEST_PASSWORD="$(node -p 'require("node:crypto").randomUUID()')"
export BROWSER_TEST_PASSWORD
compose=(docker compose --env-file /dev/null -p "ttb-browser-$run_id" -f compose.yaml -f docker/compose.browser.yaml --profile test)

cleanup_browser_project() {
  "${compose[@]}" down --volumes
}
trap cleanup_browser_project EXIT

"${compose[@]}" run --rm -T migrate-test
"${compose[@]}" run --rm -T browser-build
"${compose[@]}" up -d --no-build nginx
curl --retry 15 --retry-all-errors --retry-delay 1 -fsS -o /dev/null http://localhost:3407/login
"${compose[@]}" exec -T -e BROWSER_TEST_CODE -e BROWSER_TEST_PASSWORD platform-api node < docker/browser/seed.cjs
node --test "$@" frontend/test/tickets.browser.mjs
