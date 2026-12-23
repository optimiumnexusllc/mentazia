#!/usr/bin/env bash
# Checks deploy/Caddyfile with the caddy binary (CADDY_BIN, default "caddy"):
# validation, formatting, and the security headers on a live local server
# in front of a fake app. Skipped (exit 0) when caddy or python3 is missing.
#   bash deploy/tests/caddy.test.sh
# shellcheck disable=SC2317,SC2329 # cleanup runs from the EXIT trap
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

# The bare domain goes straight to https://www in one hop, from http:// as well as https://
# (otherwise http:// first redirects to https:// on the same host, then to www).
bare_http_redirect() {
	"$CADDY" adapt --config "$ROOT/deploy/Caddyfile" --adapter caddyfile 2>/dev/null | python3 -c '
import json, sys
servers = json.load(sys.stdin)["apps"]["http"]["servers"].values()
def redirects(server):
    for route in server.get("routes", []):
        if any("example.com" in m.get("host", []) for m in route.get("match", [])):
            return "https://www.example.com{http.request.uri}" in json.dumps(route)
    return False
sys.exit(0 if any(":80" in s.get("listen", []) and redirects(s) for s in servers) else 1)'
}
verdict "domaine nu en http : redirection directe vers https://www" "domaine nu en http : pas de redirection directe vers www" bare_http_redirect

# Live check of the snippet, in front of an app that sets some headers itself.
port_app=$((20000 + RANDOM % 10000))
port_proxy=$((port_app + 1))
port_bare=$((port_app + 2))
cat >"$WORK/app.py" <<'EOF'
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/auth/reset-password/"):
            # Better Auth answers the e-mailed link with a redirect that repeats the token.
            self.send_response(302)
            self.send_header("Location", "/auth/reset-password?token=" + self.path.rsplit("/", 1)[1].split("?")[0])
            self.end_headers()
            return
        self.send_response(200)
        if self.path.startswith("/auth/reset-password"):
            self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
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
	sed -n '/^(security_headers) {/,/^}/p; /^(private_files) {/,/^}/p' "$ROOT/deploy/Caddyfile"
	printf 'http://127.0.0.1:%s {\n\timport security_headers\n\timport private_files\n\treverse_proxy 127.0.0.1:%s\n' "$port_proxy" "$port_app"
	# The production access log block, written to a file so the masking can be read back.
	sed -n '/^\tlog {/,/^\t}/p' "$ROOT/deploy/Caddyfile" | sed "s#output stdout#output file $WORK/access.log#"
	printf '}\n'
	# The bare-domain site, served here on a local port.
	printf 'http://127.0.0.1:%s {\n' "$port_bare"
	sed -n '/^http:\/\/{.DOMAIN}, https:\/\/{.DOMAIN} {/,/^}/p' "$ROOT/deploy/Caddyfile" | sed '1d'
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

# Source maps hold the original sources (server functions included): never served, whatever the build left.
map_status="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port_proxy/assets/admin-C9fJ.js.map")"
verdict "sourcemaps refusées (404)" "sourcemap servie ($map_status)" test "$map_status" = 404
app_private_files() { sed -n '/^app\./,/^}/p' "$ROOT/deploy/Caddyfile" | grep -q 'import private_files'; }
verdict "sourcemaps refusées sur app et www" "le site app/www n'importe pas private_files" app_private_files

reset="$(curl -sS -D - -o /dev/null "http://127.0.0.1:$port_proxy/auth/reset-password?token=x" | tr -d '\r')"
verdict "page à jeton : Referrer-Policy no-referrer" "le jeton de la page peut partir dans Referer" has "$reset" "Referrer-Policy: no-referrer"
verdict "autres pages : Referrer-Policy inchangée" "Referrer-Policy changée ailleurs" has "$asset" "Referrer-Policy: strict-origin-when-cross-origin"

bare="$(curl -sS -D - -o /dev/null "http://127.0.0.1:$port_bare/geo?x=1" | tr -d '\r')"
verdict "domaine nu : 301 vers https://www, chemin et paramètres gardés" "redirection du domaine nu : $(head -1 <<<"$bare")" \
	has "$bare" "Location: https://www.example.com/geo?x=1"
verdict "domaine nu : redirection permanente" "redirection du domaine nu non permanente" has "$bare" "HTTP/1.1 301"

# Tokens never reach the access log: request URI, Referer (a full URL) and the response's Location.
requests=0
for path in "/partage/s3cr3tShare?tab=1" "/api/mobile-money/webhook/pawapay/s3cr3tHook" "/x/mzw_s3cr3tKey" \
	"/cb?code=s3cr3tCode&state=s3cr3tState&page=2" "/api/auth/reset-password/s3cr3tReset?callbackURL=/a" \
	"/cb?t%6Fken=s3cr3tEncoded&page=3" "/cb?token=s3cr3tA/s3cr3tB&page=4"; do
	curl -sS -o /dev/null -H "Authorization: Bearer s3cr3tBearer" -H "Cookie: s=s3cr3tCookie" "http://127.0.0.1:$port_proxy$path" || true
	requests=$((requests + 1))
done
for referer in "https://app.example.com/auth/reset-password?token=s3cr3tReferer" "https://app.example.com/partage/s3cr3tRefPath" \
	"https://app.example.com/accept-invitation/s3cr3tInvite"; do
	curl -sS -o /dev/null -H "Referer: $referer" "http://127.0.0.1:$port_proxy/asset" || true
	requests=$((requests + 1))
done
for _ in $(seq 1 25); do [[ "$(grep -c . "$WORK/access.log" 2>/dev/null)" -ge "$requests" ]] && break; sleep 0.2; done
if [[ -s "$WORK/access.log" ]] && ! grep -q 's3cr3t' "$WORK/access.log"; then pass "jetons masqués dans le journal d'accès"; else
	fail "jeton présent dans le journal d'accès"
	grep -oE '"(uri|Referer|Location)":[^,]*s3cr3t[^,]*' "$WORK/access.log" 2>/dev/null || true
fi
verdict "page conservée dans le journal" "paramètres ordinaires perdus" grep -q 'page=2' "$WORK/access.log"
verdict "paramètre suivant un jeton conservé" "paramètres après un jeton perdus" grep -q 'page=4' "$WORK/access.log"
verdict "chemin lisible dans le journal" "chemin illisible" grep -q '/partage/\[token\]' "$WORK/access.log"
verdict "Location masquée mais lisible" "Location illisible" grep -q '"Location":\["/auth/reset-password?token=\[token\]"\]' "$WORK/access.log"
verdict "Referer masqué mais lisible" "Referer illisible" grep -q 'https://app.example.com/partage/\[token\]' "$WORK/access.log"
exit "$failed"
