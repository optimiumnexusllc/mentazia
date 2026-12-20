#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Go-live assistant: checks every launch step, says what is done, what is left (with the exact command
# or screen) and what blocks, then writes a Markdown report. Read-only apart from the operator test
# e-mail, the external ping and the first IndexNow submission; safe to run again at will.
# Reports go to $MONITOR_PUBLIC_DIR (shown on /admin/instance).
# Part of deploy/mentazia.sh — sourced, never run directly. Uses monitor.sh.

golive_manual_file() { printf '%s/go-live-confirmed' "$MENTAZIA_STATE_DIR"; }
GOLIVE_KEEP_REPORTS="${GOLIVE_KEEP_REPORTS:-30}"
GOLIVE_MANUAL_IDS=(search-console bing-webmaster google-oauth uptime-monitor legal-pages)

GL_IDS=() GL_STATUS=() GL_TITLES=() GL_DETAILS=() GL_ACTIONS=() GL_SECTIONS=()
GL_SECTION=""

# gl_add <id> <ok|todo|blocker> <titre> <détail> [action]
gl_add() {
	GL_IDS+=("$1")
	GL_STATUS+=("$2")
	GL_TITLES+=("$3")
	GL_DETAILS+=("$4")
	GL_ACTIONS+=("${5:-}")
	GL_SECTIONS+=("$GL_SECTION")
}

gl_section() { GL_SECTION="$1"; }

gl_mentazia() { printf 'sudo %s/deploy/mentazia.sh %s' "$APP_DIR" "$*"; }

# First hop of a request: "<code> <redirect url>".
gl_first_hop() { curl -sS -o /dev/null --max-time 15 -w '%{http_code} %{redirect_url}' "$1" 2>/dev/null || echo "000 "; }

gl_headers() { curl -sS -o /dev/null -D - --max-time 15 "$1" 2>/dev/null | tr -d '\r' | tr '[:upper:]' '[:lower:]' || true; }

gl_body() { curl -fsS --max-time 20 "$1" 2>/dev/null || true; }

# ── DNS, TLS, en-têtes, redirections ─────────────────────────────────────────
gl_check_dns() {
	local domain="$1" ip ip6 host resolved aaaa record
	gl_section "DNS et HTTPS"
	ip="$(public_ip)"
	ip6="$(curl -6 -fsS --max-time 5 https://api64.ipify.org 2>/dev/null || true)"
	for host in "$domain" "www.$domain" "app.$domain"; do
		resolved="$(dig +short A "$host" 2>/dev/null | tail -n 1 || true)"
		aaaa="$(dig +short AAAA "$host" 2>/dev/null | tail -n 1 || true)"
		record="${host%".$domain"}"
		[[ "$host" == "$domain" ]] && record="@"
		if [[ -z "$ip" ]]; then
			gl_add "dns.$host" todo "DNS $host" "adresse publique du serveur inconnue (pas d'accès à Internet ?) ; $host → ${resolved:-aucun enregistrement}" \
				"$(gl_mentazia check-dns)"
		elif [[ "$resolved" != "$ip" ]]; then
			gl_add "dns.$host" blocker "DNS $host" "$host → ${resolved:-aucun enregistrement}, attendu $ip" \
				"Chez votre registrar : enregistrement A « $record » → $ip, puis attendre la propagation (quelques minutes à quelques heures)"
		elif [[ -n "$aaaa" && "$aaaa" != "$ip6" ]]; then
			gl_add "dns.$host" blocker "DNS $host" "un enregistrement AAAA ($aaaa) envoie les visiteurs IPv6 ailleurs que sur ce serveur" \
				"Chez votre registrar : supprimez l'enregistrement AAAA de $host (ou faites-le pointer vers l'IPv6 du serveur${ip6:+ : $ip6})"
		else
			gl_add "dns.$host" ok "DNS $host" "$host → $ip"
		fi
	done
}

gl_check_tls() {
	local domain="$1" host end days
	for host in "$domain" "www.$domain" "app.$domain"; do
		end="$(cert_end_epoch "$host")"
		if [[ -z "$end" ]] || ! curl -sS -o /dev/null --max-time 15 "https://$host/" 2>/dev/null; then
			gl_add "tls.$host" blocker "HTTPS $host" "pas de certificat valide servi sur $host" \
				"Vérifiez le DNS ci-dessus, puis : $(gl_mentazia logs caddy) (Let's Encrypt réessaie seul)"
			continue
		fi
		days=$(((end - $(now_epoch)) / 86400))
		if ((days < MONITOR_CERT_FAIL_DAYS)); then
			gl_add "tls.$host" blocker "HTTPS $host" "certificat valable encore $days jours seulement" "$(gl_mentazia logs caddy)"
		elif ((days < MONITOR_CERT_WARN_DAYS)); then
			gl_add "tls.$host" todo "HTTPS $host" "certificat valable encore $days jours : le renouvellement devrait déjà avoir eu lieu" "$(gl_mentazia logs caddy)"
		else
			gl_add "tls.$host" ok "HTTPS $host" "certificat valide encore $days jours"
		fi
	done
}

gl_check_security_headers() {
	local url="$1" name="$2" headers missing=() weak=()
	headers="$(gl_headers "$url")"
	if [[ -z "$headers" ]]; then
		gl_add "headers.$name" blocker "En-têtes de sécurité ($name)" "$url ne répond pas" "$(gl_mentazia logs web)"
		return 0
	fi
	grep -q '^strict-transport-security: *max-age=[1-9]' <<<"$headers" || missing+=(Strict-Transport-Security)
	grep -q '^x-content-type-options: *nosniff' <<<"$headers" || missing+=(X-Content-Type-Options)
	grep -q '^content-security-policy:' <<<"$headers" || missing+=(Content-Security-Policy)
	grep -qE "^x-frame-options: *(deny|sameorigin)|^content-security-policy:.*frame-ancestors" <<<"$headers" || weak+=(X-Frame-Options)
	grep -q '^referrer-policy:' <<<"$headers" || weak+=(Referrer-Policy)
	if ((${#missing[@]})); then
		gl_add "headers.$name" blocker "En-têtes de sécurité ($name)" "absents : ${missing[*]} ${weak[*]}" \
			"Un proxy ou CDN devant Caddy les retire-t-il ? Sinon : $(gl_mentazia update)"
	elif ((${#weak[@]})); then
		gl_add "headers.$name" todo "En-têtes de sécurité ($name)" "absents : ${weak[*]}" "$(gl_mentazia update)"
	else
		gl_add "headers.$name" ok "En-têtes de sécurité ($name)" "HSTS, CSP, nosniff, anti-iframe, Referrer-Policy"
	fi
}

# gl_expect_redirect <id> <titre> <url> <cible attendue>
gl_expect_redirect() {
	local id="$1" title="$2" url="$3" expected="$4" code location
	read -r code location <<<"$(gl_first_hop "$url")"
	if [[ "$code" =~ ^30[178]$ && "$location" == "$expected" ]]; then
		gl_add "$id" ok "$title" "$url → $location ($code)"
	elif [[ "$code" =~ ^30[178]$ ]]; then
		gl_add "$id" blocker "$title" "$url → ${location:-?} ($code), attendu $expected" "Vérifiez deploy/Caddyfile, puis $(gl_mentazia restart)"
	else
		gl_add "$id" blocker "$title" "$url répond $code au lieu d'une redirection permanente vers $expected" \
			"Vérifiez le DNS et deploy/Caddyfile, puis $(gl_mentazia restart)"
	fi
}

gl_check_web() {
	local domain="$1"
	gl_check_tls "$domain"
	gl_check_security_headers "https://www.$domain/" "www"
	gl_check_security_headers "https://app.$domain/auth/login" "app"
	gl_expect_redirect redirect.http "Redirection http → https" "http://www.$domain/" "https://www.$domain/"
	gl_expect_redirect redirect.http-app "Redirection http → https (app)" "http://app.$domain/" "https://app.$domain/"
	gl_expect_redirect redirect.apex "Redirection domaine nu → www" "https://$domain/geo?golive=1" "https://www.$domain/geo?golive=1"
}

# ── Application ──────────────────────────────────────────────────────────────
gl_sql() { compose exec -T postgres psql -U mentazia -d mentazia -tAq 2>/dev/null || true; }

gl_check_app() {
	local rows admins maintenance
	gl_section "Application"
	rows="$(gl_sql <<'SQL'
SELECT 'admins|' || count(*) FROM "user" WHERE role = 'admin';
SELECT 'maintenance|' || CASE WHEN enabled OR (starts_at <= now() AND (ends_at IS NULL OR ends_at > now())) THEN 'on' ELSE 'off' END FROM site_maintenance WHERE id = 'global';
SQL
	)"
	admins="$(sql_value "$rows" admins)"
	if [[ -z "$admins" ]]; then
		gl_add admin blocker "Compte administrateur" "base de données injoignable" "$(gl_mentazia doctor)"
	elif ((admins > 0)); then
		gl_add admin ok "Compte administrateur" "$admins administrateur(s)"
	else
		gl_add admin blocker "Compte administrateur" "aucun administrateur" \
			"Inscrivez-vous sur https://app.$(get_env DOMAIN)/auth/register, puis $(gl_mentazia admin vous@exemple.com)"
	fi
	maintenance="$(sql_value "$rows" maintenance)"
	if [[ "$maintenance" == on ]]; then
		gl_add maintenance blocker "Mode maintenance" "activé : les visiteurs voient la page de maintenance" \
			"$(gl_mentazia maintenance off) (ou /admin/maintenance)"
	elif [[ -n "$admins" ]]; then
		gl_add maintenance ok "Mode maintenance" "désactivé"
	fi
}

gl_check_smoke() {
	local code=0
	if ((GOLIVE_QUICK)); then
		gl_add smoke todo "Intégrations (smoke)" "non vérifié (--quick)" "$(gl_mentazia smoke)"
		return 0
	fi
	(cmd_smoke --free --json) >/dev/null 2>&1 || code=$?
	case "$code" in
	0) gl_add smoke ok "Intégrations (smoke)" "aucune intégration configurée en échec (essais gratuits) ; essais IA payants : $(gl_mentazia smoke)" ;;
	1) gl_add smoke blocker "Intégrations (smoke)" "au moins une intégration est en échec" "$(gl_mentazia smoke), puis corrigez le .env ($(gl_mentazia config)) ; historique : /admin/integrations" ;;
	*) gl_add smoke todo "Intégrations (smoke)" "le banc d'essai n'a pas pu tourner (code $code)" "$(gl_mentazia smoke)" ;;
	esac
}

# Without the full check (--quick, or the tools container could not run it), what .env alone shows.
gl_security_unchecked() {
	if open_signup_without_turnstile; then
		gl_add security blocker "Réglages de sécurité" "inscription ouverte à tous (CLOUD_SIGNUP_ALLOWLIST=*) sans Turnstile ; $1" \
			"renseignez Turnstile ou limitez CLOUD_SIGNUP_ALLOWLIST ($(gl_mentazia config)), puis $(gl_mentazia security check)"
	else
		gl_add security todo "Réglages de sécurité" "$1" "$(gl_mentazia security check)"
	fi
}

# packages/lib/scripts/security.ts check: SSO, Turnstile with open signup, admin 2FA, ADMIN_API_KEYS…
gl_check_security() {
	local code=0 out
	if ((GOLIVE_QUICK)); then
		gl_security_unchecked "non vérifié (--quick)"
		return 0
	fi
	out="$(security_tool check 2>&1)" || code=$?
	case "$code" in
	0)
		local warnings detail="aucun réglage bloquant"
		warnings="$(grep -c '^\[warning\]' <<<"$out" || true)"
		((warnings > 0)) && detail+=" ($warnings avertissement(s))"
		gl_add security ok "Réglages de sécurité" "$detail" "$(gl_mentazia security check)"
		;;
	1) gl_add security blocker "Réglages de sécurité" "$(grep '^\[blocking\]' <<<"$out" | sed 's/^\[blocking\] //' | paste -sd ';' - | cut -c1-300)" "$(gl_mentazia config), puis $(gl_mentazia security check)" ;;
	*) gl_security_unchecked "la vérification n'a pas pu tourner (code $code)" ;;
	esac
}

# ── Paiements ────────────────────────────────────────────────────────────────
gl_check_stripe_prices() {
	local output
	if ((GOLIVE_QUICK)); then
		gl_add stripe.prices todo "Stripe : prix synchronisés" "non vérifié (--quick)" "/admin/billing → Prix"
		gl_add stripe.portal todo "Stripe : portail client" "non vérifié (--quick)" "/admin/billing → Prix"
		return 0
	fi
	output="$( (cmd_stripe_setup --dry-run) 2>/dev/null || true)"
	if grep -q '= every catalog price is already in Stripe' <<<"$output"; then
		gl_add stripe.prices ok "Stripe : prix synchronisés" "chaque prix du catalogue existe dans Stripe"
	else
		gl_add stripe.prices blocker "Stripe : prix synchronisés" "des prix manquent ou diffèrent dans Stripe" \
			"https://app.$(get_env DOMAIN)/admin/billing → Synchroniser (ou $(gl_mentazia stripe-setup))"
	fi
	# Without immediate proration, an upgrade made in the portal grants the higher plan before it is paid.
	if grep -q '= the customer portal invoices plan changes at once' <<<"$output"; then
		gl_add stripe.portal ok "Stripe : portail client" "un changement d'offre est facturé immédiatement"
	else
		gl_add stripe.portal blocker "Stripe : portail client" "portail absent ou changement d'offre non facturé immédiatement" \
			"Tableau de bord Stripe → Paramètres → Facturation → Portail client (enregistrez-le), puis https://app.$(get_env DOMAIN)/admin/billing → Synchroniser"
	fi
}

gl_check_stripe_webhook() {
	local mode="$1" rows url last expected
	expected="https://app.$(get_env DOMAIN)/api/auth/stripe/webhook"
	rows="$(printf "SELECT 'webhook|' || url || '|' || coalesce(last_event_at::text, '') FROM billing_config_webhook WHERE mode = '%s';\n" "$mode" | gl_sql)"
	IFS='|' read -r url last <<<"$(sql_value "$rows" webhook)"
	if [[ -z "$url" ]]; then
		gl_add "stripe.webhook" blocker "Stripe : webhook ($mode)" "aucun webhook créé par la console pour le mode $mode" \
			"https://app.$(get_env DOMAIN)/admin/billing → Créer le webhook"
	elif [[ "$url" != "$expected" ]]; then
		gl_add "stripe.webhook" blocker "Stripe : webhook ($mode)" "pointe vers $url au lieu de $expected" \
			"https://app.$(get_env DOMAIN)/admin/billing → Réparer"
	else
		gl_add "stripe.webhook" ok "Stripe : webhook ($mode)" "créé${last:+, dernier événement reçu le ${last%%.*}}"
	fi
	if [[ -n "$url" && -n "$(get_env STRIPE_WEBHOOK_SECRET)" ]]; then
		gl_add stripe.legacy-secret todo "Stripe : ancien secret du webhook" "STRIPE_WEBHOOK_SECRET est encore défini alors que la console conserve le secret" \
			"Retirez la ligne STRIPE_WEBHOOK_SECRET : $(gl_mentazia config)"
	fi
}

gl_check_stripe() {
	local key mode code=0
	gl_section "Paiements"
	key="$(get_env STRIPE_SECRET_KEY)"
	if [[ -z "$key" ]]; then
		gl_add stripe.key blocker "Stripe : clé" "STRIPE_SECRET_KEY est vide" \
			"Créez une clé restreinte (permissions listées sur /admin/billing), puis $(gl_mentazia config)"
		return 0
	fi
	mode="test"
	[[ "$key" == ?k_live_* ]] && mode="live"
	if [[ "$mode" == test ]]; then
		if ((GOLIVE_QUICK)); then
			gl_add stripe.verify todo "Stripe : vérification de bout en bout (test)" "non vérifié (--quick)" "$(gl_mentazia stripe-verify --wait)"
		else
			(cmd_stripe_verify) >/dev/null 2>&1 || code=$?
			if ((code == 0)); then
				gl_add stripe.verify ok "Stripe : vérification de bout en bout (test)" "prix, webhook et secret vérifiés avec la clé de test"
			else
				gl_add stripe.verify blocker "Stripe : vérification de bout en bout (test)" "stripe-verify a échoué" "$(gl_mentazia stripe-verify)"
			fi
		fi
		gl_add stripe.live todo "Stripe : mode live" "l'application tourne avec une clé de test : aucun vrai paiement possible" \
			"Mettez la clé restreinte live dans STRIPE_SECRET_KEY ($(gl_mentazia config)), puis /admin/billing : Créer le webhook et Synchroniser (le live a son propre webhook et ses propres prix)"
	else
		gl_add stripe.live ok "Stripe : mode live" "clé live en service"
	fi
	gl_check_stripe_webhook "$mode"
	gl_check_stripe_prices
}

gl_check_pawapay_row() {
	local mode="$1" enabled="$2" tested="$3" signing="$4" console
	console="https://app.$(get_env DOMAIN)/admin/billing/mobile-money"
	if [[ "$tested" != t ]]; then
		gl_add mobile-money.pawapay todo "pawaPay" "connexion non testée ou en échec" "$console → carte pawaPay → Tester la connexion"
	elif [[ "$mode" != live ]]; then
		gl_add mobile-money.pawapay todo "pawaPay" "en sandbox : aucun client ne peut payer par mobile money" \
			"Après le KYB : jeton production, callback et callbacks signés, clé publique dans le tableau de bord production, paiement d'essai réel, puis Activer (docs/features/paiements-mobile-money.md, étape 8)"
	elif [[ "$signing" != t ]]; then
		gl_add mobile-money.pawapay todo "pawaPay" "clé de signature des requêtes en attente" \
			"$console → Créer une clé, l'ajouter dans pawaPay › API security, puis « Clé ajoutée dans pawaPay »"
	elif [[ "$enabled" != t ]]; then
		gl_add mobile-money.pawapay todo "pawaPay" "en production mais pas activé" "$console → Activer (confirmation LIVE pawapay)"
	else
		gl_add mobile-money.pawapay ok "pawaPay" "production, activé, requêtes signées"
	fi
}

gl_check_mobile_money() {
	local rows line provider mode enabled tested signing seen_pawapay=0
	rows="$(gl_sql <<'SQL'
SELECT 'mm|' || provider || '|' || mode || '|' || enabled::text::char || '|' || test_ok::text::char || '|' || (coalesce(jsonb_typeof(signing_keys -> 'active'), '') = 'object')::text::char FROM mobile_money_providers ORDER BY provider;
SQL
	)"
	while IFS='|' read -r _ provider mode enabled tested signing; do
		case "$provider" in
		pawapay)
			seen_pawapay=1
			gl_check_pawapay_row "$mode" "$enabled" "$tested" "$signing"
			;;
		flutterwave)
			if [[ "$enabled" == t ]]; then
				gl_add mobile-money.flutterwave ok "Flutterwave (réserve)" "activé en mode $mode"
			fi
			;;
		esac
	done < <(grep '^mm|' <<<"$rows" || true)
	((seen_pawapay)) || gl_add mobile-money.pawapay todo "pawaPay (facultatif)" "non configuré : les clients ne paient que par carte" \
		"Si vous visez le mobile money : compte et KYB pawaPay, puis https://app.$(get_env DOMAIN)/admin/billing/mobile-money (docs/features/paiements-mobile-money.md, section 4)"
	return 0
}

# ── E-mails ──────────────────────────────────────────────────────────────────
gl_resend_domain_status() {
	local key="$1" domain="$2" response
	response="$(curl -sS --max-time 15 -w '\n%{http_code}' https://api.resend.com/domains \
		-H @<(printf 'Authorization: Bearer %s\n' "$key") -H 'User-Agent: mentazia-go-live' 2>/dev/null || true)"
	case "${response##*$'\n'}" in
	200) tr '{}' '\n' <<<"${response%$'\n'*}" | grep -F "\"name\":\"$domain\"" | grep -o '"status":"[^"]*"' | head -n 1 | cut -d'"' -f4 || true ;;
	401 | 403) echo restricted ;;
	*) echo unreachable ;;
	esac
}

gl_check_email() {
	local key from domain status recipients
	gl_section "E-mails"
	key="$(get_env RESEND_API_KEY)"
	from="$(get_env RESEND_FROM_EMAIL)"
	if [[ -z "$key" || -z "$from" ]]; then
		gl_add email.domain blocker "Resend : domaine d'envoi" "RESEND_API_KEY ou RESEND_FROM_EMAIL vide : aucun e-mail (inscription, mot de passe, factures)" "$(gl_mentazia config)"
		return 0
	fi
	from="$(email_address_of "$from")"
	domain="${from##*@}"
	status="$(gl_resend_domain_status "$key" "$domain")"
	case "$status" in
	verified) gl_add email.domain ok "Resend : domaine d'envoi" "$domain vérifié" ;;
	restricted) gl_add email.domain todo "Resend : domaine d'envoi" "la clé ne peut que envoyer : vérification du domaine impossible d'ici" \
		"https://resend.com/domains : $domain doit être « Verified » (SPF, DKIM)" ;;
	unreachable) gl_add email.domain todo "Resend : domaine d'envoi" "API Resend injoignable" "Relancez go-live plus tard" ;;
	"") gl_add email.domain blocker "Resend : domaine d'envoi" "$domain n'est pas déclaré chez Resend" \
		"https://resend.com/domains → Add domain « $domain », puis ajoutez ses enregistrements DNS (SPF, DKIM)" ;;
	*) gl_add email.domain blocker "Resend : domaine d'envoi" "$domain : état « $status » chez Resend" \
		"Ajoutez chez votre registrar les enregistrements DNS affichés sur https://resend.com/domains, puis « Verify »" ;;
	esac
	recipients="$(monitor_operator_emails | paste -sd, -)"
	if ((GOLIVE_NO_EMAIL)); then
		gl_add email.test todo "E-mail de test à l'opérateur" "non envoyé (--no-email)" "$(gl_mentazia monitor test)"
	elif [[ -z "$recipients" ]]; then
		gl_add email.test todo "E-mail de test à l'opérateur" "aucun destinataire : OPERATOR_ALERT_EMAIL vide et aucun administrateur" "$(gl_mentazia monitor install)"
	elif resend_send "[Mentazia] Mise en service : e-mail de test" "Cet e-mail confirme que $domain envoie bien des messages depuis votre serveur Mentazia."; then
		gl_add email.test ok "E-mail de test à l'opérateur" "envoyé à $recipients : vérifiez qu'il est arrivé, et pas dans les indésirables"
	else
		gl_add email.test blocker "E-mail de test à l'opérateur" "Resend a refusé l'envoi" "Vérifiez la clé et le domaine sur https://resend.com, puis relancez go-live"
	fi
}

# ── Sauvegardes et supervision ───────────────────────────────────────────────
gl_backup_remote() {
	local key
	if declare -F backup_remote_configured >/dev/null; then
		backup_remote_configured >/dev/null 2>&1
		return
	fi
	for key in BACKUP_REMOTE BACKUP_REMOTE_URL RCLONE_REMOTE RESTIC_REPOSITORY BACKUP_S3_BUCKET; do
		[[ -n "$(get_env "$key")" ]] && return 0
	done
	return 1
}

gl_check_backup() {
	local code=0
	gl_section "Sauvegardes et supervision"
	if gl_backup_remote; then
		gl_add backup.remote ok "Sauvegarde hors du serveur" "copie distante configurée"
	else
		gl_add backup.remote blocker "Sauvegarde hors du serveur" "les sauvegardes restent sur ce serveur : une panne de disque emporte tout" \
			"Configurez la copie distante (docs/exploitation/sauvegardes.md), puis relancez go-live"
	fi
	if ! declare -F backup_verify >/dev/null; then
		gl_add backup.verify todo "Sauvegarde vérifiée (restauration d'essai)" "commande backup verify absente de cette version" "$(gl_mentazia update)"
	elif ((GOLIVE_QUICK)); then
		gl_add backup.verify todo "Sauvegarde vérifiée (restauration d'essai)" "non vérifié (--quick)" "$(gl_mentazia backup verify)"
	else
		(backup_verify) >/dev/null 2>&1 || code=$?
		if ((code == 0)); then
			gl_add backup.verify ok "Sauvegarde vérifiée (restauration d'essai)" "la dernière sauvegarde se restaure"
		else
			gl_add backup.verify blocker "Sauvegarde vérifiée (restauration d'essai)" "la vérification a échoué" "$(gl_mentazia backup verify)"
		fi
	fi
}

gl_check_monitoring() {
	local code
	if monitor_scheduled; then
		gl_add monitor.cron ok "Supervision toutes les 5 minutes" "programmée"
	else
		gl_add monitor.cron blocker "Supervision toutes les 5 minutes" "non programmée : personne n'est prévenu d'une panne" "$(gl_mentazia monitor install)"
	fi
	if [[ -z "$(get_env MONITOR_PING_URL)" ]]; then
		gl_add monitor.ping todo "Ping externe (serveur entier arrêté)" "MONITOR_PING_URL vide" \
			"Créez un contrôle sur healthchecks.io (ou Better Stack, Uptime Kuma), période 5 min, puis $(gl_mentazia monitor install)"
		return 0
	fi
	code="$(monitor_ping ok "Mise en service Mentazia" || true)"
	if [[ "$code" == 2?? ]]; then
		gl_add monitor.ping ok "Ping externe (serveur entier arrêté)" "ping reçu par le service externe (HTTP $code)"
	else
		gl_add monitor.ping blocker "Ping externe (serveur entier arrêté)" "ping refusé ou impossible (HTTP ${code:-000})" \
			"Vérifiez MONITOR_PING_URL ($(gl_mentazia config)), puis $(gl_mentazia monitor test)"
	fi
}

# ── Référencement ────────────────────────────────────────────────────────────
# Whether a robots.txt shuts every crawler out ("Disallow: /" in the "User-agent: *" group).
robots_blocks_all() {
	awk '
		BEGIN { star = 0; grouping = 0 }
		{ sub(/\r$/, ""); line = tolower($0); sub(/#.*/, "", line); gsub(/[ \t]+/, "", line) }
		line ~ /^user-agent:/ { if (!grouping) star = 0; grouping = 1; if (line == "user-agent:*") star = 1; next }
		line ~ /^(dis)?allow:/ { grouping = 0; if (star && line == "disallow:/") found = 1 }
		END { exit found ? 0 : 1 }
	'
}

gl_check_seo() {
	local domain="$1" site sitemap robots headers page key
	gl_section "Référencement"
	site="https://www.$domain"
	sitemap="$(gl_body "$site/sitemap.xml")"
	if [[ "$sitemap" == *"<urlset"* || "$sitemap" == *"<sitemapindex"* ]]; then
		gl_add seo.sitemap ok "Sitemap" "$site/sitemap.xml ($(grep -o '<loc>' <<<"$sitemap" | wc -l | tr -d ' ') adresses)"
	else
		gl_add seo.sitemap blocker "Sitemap" "$site/sitemap.xml inaccessible ou vide" "Vérifiez PUBLIC_SITE_URL dans le .env, puis $(gl_mentazia restart)"
	fi
	robots="$(gl_body "$site/robots.txt")"
	if [[ -z "$robots" ]]; then
		gl_add seo.robots blocker "robots.txt" "$site/robots.txt inaccessible" "$(gl_mentazia logs web)"
	elif robots_blocks_all <<<"$robots"; then
		gl_add seo.robots blocker "robots.txt" "« Disallow: / » pour tous les robots : le site ne sera pas indexé" "Vérifiez PUBLIC_SITE_URL et DEPLOYMENT_MODE, puis $(gl_mentazia restart)"
	else
		gl_add seo.robots ok "robots.txt" "les robots sont autorisés sur www"
	fi
	headers="$(gl_headers "$site/")"
	page="$(gl_body "$site/")"
	if grep -q '^x-robots-tag:.*noindex' <<<"$headers" || grep -qiE '<meta[^>]+name="robots"[^>]+noindex' <<<"$page"; then
		gl_add seo.noindex blocker "Indexation autorisée" "la page d'accueil porte « noindex »" "Vérifiez PUBLIC_SITE_URL et le proxy devant Caddy, puis $(gl_mentazia restart)"
	elif [[ -z "$page" ]]; then
		gl_add seo.noindex blocker "Indexation autorisée" "$site/ ne répond pas" "$(gl_mentazia logs web)"
	else
		gl_add seo.noindex ok "Indexation autorisée" "pas de noindex sur la page d'accueil"
	fi
	key="$(get_env INDEXNOW_KEY)"
	gl_check_indexnow "$site" "$key"
}

gl_check_indexnow() {
	local site="$1" key="$2" stamp="$MENTAZIA_STATE_DIR/indexnow-sent" output
	if [[ -z "$key" ]]; then
		gl_add seo.indexnow todo "IndexNow (Bing)" "INDEXNOW_KEY vide" "$(gl_mentazia update)"
		return 0
	fi
	if [[ -f "$stamp" ]]; then
		gl_add seo.indexnow ok "IndexNow (Bing)" "pages envoyées le $(cat "$stamp")"
		return 0
	fi
	if [[ "$(gl_body "$site/$key.txt")" != "$key" ]]; then
		gl_add seo.indexnow blocker "IndexNow (Bing)" "le fichier de clé $site/<clé>.txt est inaccessible" "$(gl_mentazia restart), puis relancez go-live"
		return 0
	fi
	output="$(notify_indexnow 2>&1 || true)"
	if [[ "$output" == *"pages du site vitrine envoyées"* ]]; then
		date -u +%Y-%m-%d >"$stamp" 2>/dev/null || true
		gl_add seo.indexnow ok "IndexNow (Bing)" "pages du site vitrine envoyées à l'instant"
	else
		gl_add seo.indexnow todo "IndexNow (Bing)" "envoi refusé ou impossible pour l'instant" "$(gl_mentazia indexnow)"
	fi
}

# ── Étapes manuelles ─────────────────────────────────────────────────────────
gl_manual_title() {
	case "$1" in
	search-console) echo "Google Search Console : propriété et sitemap" ;;
	bing-webmaster) echo "Bing Webmaster Tools : site et sitemap" ;;
	google-oauth) echo "Google OAuth : URI de redirection" ;;
	uptime-monitor) echo "Moniteur externe d'URL (UptimeRobot, Better Stack…)" ;;
	legal-pages) echo "Pages légales relues par un juriste" ;;
	esac
}

gl_manual_action() {
	local domain="$1"
	case "$2" in
	search-console) echo "https://search.google.com/search-console : propriété de domaine $domain (TXT DNS), envoyer https://www.$domain/sitemap.xml (docs/lancement-seo.md, jour J)" ;;
	bing-webmaster) echo "https://www.bing.com/webmasters : importer depuis Search Console, envoyer le même sitemap" ;;
	google-oauth) echo "Google Cloud › Identifiants › client OAuth : URI de redirection https://app.$domain/api/auth/callback/google" ;;
	uptime-monitor) echo "Surveillez https://app.$domain/api/health et https://www.$domain/ toutes les 1 à 5 min (docs/exploitation/supervision.md)" ;;
	legal-pages) echo "Faire relire apps/web/src/lib/legal-content.ts (LANCEMENT.md, section 11)" ;;
	esac
}

gl_check_manual() {
	local domain="$1" id date file
	gl_section "Étapes manuelles (à confirmer)"
	file="$(golive_manual_file)"
	for id in "${GOLIVE_MANUAL_IDS[@]}"; do
		date="$(awk -v id="$id" '$1 == id { print $2 }' "$file" 2>/dev/null | tail -n 1 || true)"
		if [[ -n "$date" ]]; then
			gl_add "manual.$id" ok "$(gl_manual_title "$id")" "confirmé le $date"
		else
			gl_add "manual.$id" todo "$(gl_manual_title "$id")" "à faire, puis à confirmer" \
				"$(gl_manual_action "$domain" "$id") ; une fois fait : $(gl_mentazia go-live --done "$id")"
		fi
	done
}

golive_mark_done() {
	local id="$1" undo="${2:-0}" file known=0 candidate
	for candidate in "${GOLIVE_MANUAL_IDS[@]}"; do [[ "$candidate" == "$id" ]] && known=1; done
	((known)) || die "Étape inconnue : $id (au choix : ${GOLIVE_MANUAL_IDS[*]})"
	mkdir -p "$MENTAZIA_STATE_DIR"
	file="$(golive_manual_file)"
	touch "$file"
	awk -v id="$id" '$1 != id' "$file" >"$file.tmp" && mv -f "$file.tmp" "$file"
	if ((undo)); then
		ok "Étape « $(gl_manual_title "$id") » remise à faire"
	else
		printf '%s %s\n' "$id" "$(date -u +%Y-%m-%d)" >>"$file"
		ok "Étape « $(gl_manual_title "$id") » confirmée"
	fi
	chmod 644 "$file"
}

# ── Rapport ──────────────────────────────────────────────────────────────────
gl_count() {
	local wanted="$1" status n=0
	for status in "${GL_STATUS[@]}"; do [[ "$status" == "$wanted" ]] && n=$((n + 1)); done
	printf '%s' "$n"
}

gl_mark_md() {
	case "$1" in
	ok) printf '✅ OK' ;;
	todo) printf '☐ À faire' ;;
	blocker) printf '⛔ Bloquant' ;;
	esac
}

gl_md_cell() { printf '%s' "$1" | tr '\n' ' ' | sed 's/|/\\|/g'; }

golive_markdown() {
	local generated="$1" i section=""
	printf '# Mise en service de Mentazia\n\n'
	printf -- '- Domaine : %s\n- Rapport : %s\n- Version : %s\n' "$(get_env DOMAIN)" "$generated" "${HC_FACTS_VERSION:-inconnue}"
	printf -- '- Résultat : %s OK, %s à faire, %s bloquant(s)\n' "$(gl_count ok)" "$(gl_count todo)" "$(gl_count blocker)"
	for i in "${!GL_IDS[@]}"; do
		if [[ "${GL_SECTIONS[$i]}" != "$section" ]]; then
			section="${GL_SECTIONS[$i]}"
			printf '\n## %s\n\n| État | Point | Détail | Que faire |\n|---|---|---|---|\n' "$section"
		fi
		printf '| %s | %s | %s | %s |\n' "$(gl_mark_md "${GL_STATUS[$i]}")" "$(gl_md_cell "${GL_TITLES[$i]}")" \
			"$(gl_md_cell "${GL_DETAILS[$i]}")" "$(gl_md_cell "${GL_ACTIONS[$i]:-}")"
	done
	printf '\nRelancez à volonté : %s\n' "$(gl_mentazia go-live)"
}

golive_json() {
	local generated="$1" report="$2" i sep=""
	printf '{"schema":1,"generatedAt":%s,"report":%s,"counts":{"ok":%s,"todo":%s,"blocker":%s},"items":[' \
		"$(json_str "$generated")" "$(json_str "$report")" "$(gl_count ok)" "$(gl_count todo)" "$(gl_count blocker)"
	for i in "${!GL_IDS[@]}"; do
		printf '%s{"id":%s,"section":%s,"status":%s,"title":%s,"detail":%s,"action":%s}' "$sep" "$(json_str "${GL_IDS[$i]}")" \
			"$(json_str "${GL_SECTIONS[$i]}")" "$(json_str "${GL_STATUS[$i]}")" "$(json_str "${GL_TITLES[$i]}")" \
			"$(json_str "${GL_DETAILS[$i]}")" "$(json_str "${GL_ACTIONS[$i]:-}")"
		sep=","
	done
	printf ']}\n'
}

golive_print() {
	local i mark section=""
	for i in "${!GL_IDS[@]}"; do
		if [[ "${GL_SECTIONS[$i]}" != "$section" ]]; then
			section="${GL_SECTIONS[$i]}"
			printf '\n  %s%s%s\n' "$BOLD" "$section" "$RESET"
		fi
		case "${GL_STATUS[$i]}" in
		ok) mark="$GREEN✔$RESET" ;;
		todo) mark="$YELLOW☐$RESET" ;;
		*) mark="$RED✖$RESET" ;;
		esac
		printf '  %s %s : %s\n' "$mark" "${GL_TITLES[$i]}" "${GL_DETAILS[$i]}"
		[[ "${GL_STATUS[$i]}" == ok || -z "${GL_ACTIONS[$i]}" ]] || printf '      → %s\n' "${GL_ACTIONS[$i]}"
	done
}

golive_write_report() {
	local generated stamp report
	generated="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
	stamp="$(date -u +%Y-%m-%d-%H%M%S)"
	monitor_public_dir || die "Impossible d'écrire dans $MONITOR_PUBLIC_DIR"
	report="$MONITOR_PUBLIC_DIR/go-live-$stamp.md"
	golive_markdown "$generated" >"$report"
	golive_json "$generated" "$(basename "$report")" >"$MONITOR_PUBLIC_DIR/.go-live-latest.json"
	mv -f "$MONITOR_PUBLIC_DIR/.go-live-latest.json" "$MONITOR_PUBLIC_DIR/go-live-latest.json"
	chmod 644 "$report" "$MONITOR_PUBLIC_DIR/go-live-latest.json"
	find "$MONITOR_PUBLIC_DIR" -maxdepth 1 -name 'go-live-*.md' -printf '%T@ %p\n' | sort -rn |
		tail -n +"$((GOLIVE_KEEP_REPORTS + 1))" | cut -d' ' -f2- | xargs -r rm -f
	printf '%s' "$report"
}

golive_reset() {
	GL_IDS=() GL_STATUS=() GL_TITLES=() GL_DETAILS=() GL_ACTIONS=() GL_SECTIONS=()
	GL_SECTION=""
}

golive_run() {
	local domain report
	domain="$(get_env DOMAIN)"
	[[ -n "$domain" ]] || die "DOMAIN absent du .env : lancez d'abord « install »."
	golive_reset
	step "Mise en service de $domain (lecture seule, relançable à volonté)"
	gl_check_dns "$domain"
	gl_check_web "$domain"
	gl_check_app
	gl_check_smoke
	has_fn security_tool && gl_check_security
	gl_check_stripe
	gl_check_mobile_money
	gl_check_email
	gl_check_backup
	gl_check_monitoring
	gl_check_seo "$domain"
	gl_check_manual "$domain"
	hc_version
	report="$(golive_write_report)"
	golive_print
	echo
	printf '  %s%s OK · %s à faire · %s bloquant(s)%s\n' "$BOLD" "$(gl_count ok)" "$(gl_count todo)" "$(gl_count blocker)" "$RESET"
	echo "  Rapport : $report (aussi sur https://app.$domain/admin/instance)"
	if (($(gl_count blocker) > 0)); then
		warn "Mise en service pas encore prête : traitez les points bloquants (✖), puis relancez."
		return 1
	fi
	if (($(gl_count todo) > 0)); then
		ok "Aucun point bloquant. Il reste des points à faire (☐) : traitez-les quand vous le pouvez."
	else
		ok "Tout est prêt : Mentazia est en service."
	fi
}

cmd_go_live() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	GOLIVE_QUICK=0 GOLIVE_NO_EMAIL=0
	while (($#)); do
		case "$1" in
		--quick) GOLIVE_QUICK=1 ;;
		--no-email) GOLIVE_NO_EMAIL=1 ;;
		--done | --undo)
			[[ -n "${2:-}" ]] || die "Usage : go-live $1 <étape> (au choix : ${GOLIVE_MANUAL_IDS[*]})"
			golive_mark_done "$2" "$([[ "$1" == --undo ]] && echo 1 || echo 0)"
			return 0
			;;
		*) die "Usage : sudo ./deploy/mentazia.sh go-live [--quick] [--no-email] | --done <étape> | --undo <étape>" ;;
		esac
		shift
	done
	local code=0
	golive_run || code=$?
	exit "$code"
}
