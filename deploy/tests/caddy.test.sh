#!/usr/bin/env bash
# Checks deploy/Caddyfile with the caddy binary (CADDY_BIN, default "caddy"):
# validation, formatting, and the security headers on a live local server
# in front of a fake app. Skipped (exit 0) when caddy or python3 is missing.
#   bash deploy/tests/caddy.test.sh
# shellcheck disable=SC2329 # cleanup runs from the EXIT trap
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CADDY="${CADDY_BIN:-caddy}"
if ! command -v "$CADDY" >/dev/null || ! command -v python3 >/dev/null; then
	echo "caddy ou python3 absent : test de la configuration Caddy ignoré"
	exit 0
fi
WORK="$(mktemp -d)"
pids=()
cleanup() {
	((${#pids[@]})) && kill "${pids[@]}" 2>/dev/null
	rm -rf "$WORK"
}
trap cleanup EXIT
failed=0
pass() { echo "✔ $*"; }
fail() {
	echo "✖ $*"
	failed=1
}
verdict() {
	local good="$1" bad="$2"
	shift 2
	if "$@"; then pass "$good"; else fail "$bad"; fi
}

export DOMAIN=example.com ACME_EMAIL=ops@example.com
if "$CADDY" validate --config "$ROOT/deploy/Caddyfile" --adapter caddyfile >"$WORK/validate.log" 2>&1; then pass "caddy validate"; else
	fail "caddy validate"
	cat "$WORK/validate.log"
fi
if "$CADDY" fmt "$ROOT/deploy/Caddyfile" | diff -q - "$ROOT/deploy/Caddyfile" >/dev/null; then pass "caddy fmt"; else fail "caddy fmt (lancez : caddy fmt --overwrite deploy/Caddyfile)"; fi
preload_adapt() {
	MENTAZIA_HSTS="max-age=63072000; includeSubDomains; preload" "$CADDY" adapt --config "$ROOT/deploy/Caddyfile" --adapter caddyfile 2>/dev/null |
		grep -q 'includeSubDomains; preload'
}
verdict "HSTS réglable (preload)" "MENTAZIA_HSTS ignoré" preload_adapt

# Live check of the snippet, in front of an app that sets some headers itself.
port_app=$((20000 + RANDOM % 10000))
port_proxy=$((port_app + 1))
cat >"$WORK/app.py" <<'EOF'
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        if self.path == "/page":
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            self.send_header("Content-Security-Policy", "default-src 'self'")
        self.send_header("X-Powered-By", "app")
        self.end_headers()
        self.wfile.write(b"ok")
    def log_message(self, *args):
        pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
EOF
{
	printf '{\n\tadmin off\n\tauto_https off\n}\n'
	sed -n '/^(security_headers) {/,/^}/p' "$ROOT/deploy/Caddyfile"
	printf 'http://127.0.0.1:%s {\n\timport security_headers\n\treverse_proxy 127.0.0.1:%s\n}\n' "$port_proxy" "$port_app"
} >"$WORK/Caddyfile"
python3 "$WORK/app.py" "$port_app" &
pids+=($!)
"$CADDY" run --config "$WORK/Caddyfile" --adapter caddyfile >"$WORK/caddy.log" 2>&1 &
pids+=($!)
for _ in $(seq 1 50); do
	curl -fsS -o /dev/null "http://127.0.0.1:$port_proxy/" 2>/dev/null && break
	sleep 0.2
done
page="$(curl -fsS -D - -o /dev/null "http://127.0.0.1:$port_proxy/page" | tr -d '\r')"
asset="$(curl -fsS -D - -o /dev/null "http://127.0.0.1:$port_proxy/asset" | tr -d '\r')"
has() { grep -qi "^$2" <<<"$1"; }
verdict "en-tête de l'application conservé" "X-Frame-Options de l'application remplacé" has "$page" "X-Frame-Options: SAMEORIGIN"
verdict "CSP de l'application intacte" "CSP modifiée" has "$page" "Content-Security-Policy: default-src 'self'"
verdict "X-Frame-Options ajouté s'il manque" "X-Frame-Options absent" has "$asset" "X-Frame-Options: DENY"
verdict "nosniff" "nosniff absent" has "$asset" "X-Content-Type-Options: nosniff"
verdict "Referrer-Policy" "Referrer-Policy absent" has "$asset" "Referrer-Policy: strict-origin-when-cross-origin"
verdict "Permissions-Policy" "Permissions-Policy absent" has "$asset" "Permissions-Policy: camera=()"
verdict "HSTS sans preload par défaut" "HSTS" has "$asset" "Strict-Transport-Security: max-age=63072000; includeSubDomains"
if has "$asset" "Server:" || has "$asset" "X-Powered-By:"; then fail "Server ou X-Powered-By divulgué"; else pass "ni Server ni X-Powered-By"; fi
exit "$failed"
