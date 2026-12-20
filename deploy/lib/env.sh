#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Configuration assistant for the .env file: themed questions, format checks, answers file,
# fully non-interactive mode. Secrets are never printed.
# Part of deploy/mentazia.sh — sourced, never run directly.

# KEY|kind|secret|label — grouped by theme (ENV_THEMES), asked in this order.
ENV_FIELDS_domain=(
	"DOMAIN|domain|0|Domaine principal (sans www ni app, ex. mentazia.com)"
	"ACME_EMAIL|email|0|E-mail pour les certificats HTTPS (Let's Encrypt)"
)
ENV_FIELDS_admin=(
	"ADMIN_EMAIL|email|0|E-mail du compte administrateur de la plateforme"
	"OPERATOR_ALERT_EMAIL|email_list|0|E-mail(s) des alertes d'exploitation (vide = les administrateurs)"
)
ENV_FIELDS_ai=(
	"CLORO_API_KEY|token|1|Clé API cloro (https://cloro.dev)"
	"OPENROUTER_API_KEY|openrouter|1|Clé API OpenRouter (https://openrouter.ai, commence par sk-or-)"
)
ENV_FIELDS_stripe=(
	"STRIPE_SECRET_KEY|stripe|1|Clé Stripe (rk_live_… recommandée, ou sk_live_… ; rk_test_/sk_test_ pour essayer)"
)
ENV_FIELDS_mail=(
	"RESEND_API_KEY|resend|1|Clé API Resend (commence par re_)"
	"RESEND_FROM_EMAIL|sender|0|Expéditeur des e-mails"
)
ENV_FIELDS_google=(
	"GOOGLE_CLIENT_ID|google_client_id|0|Google Client ID (…apps.googleusercontent.com)"
	"GOOGLE_CLIENT_SECRET|token|1|Google Client Secret"
)
ENV_FIELDS_seo=(
	"PAGESPEED_API_KEY|google_api_key|1|Clé API PageSpeed Insights (commence par AIza)"
	"GOOGLE_SERVICE_ACCOUNT_JSON|service_account|1|Compte de service Search Console (JSON en base64 : base64 -w0 cle.json)"
	"DATAFORSEO_LOGIN|email|0|Identifiant DataForSEO (e-mail)"
	"DATAFORSEO_PASSWORD|token|1|Mot de passe API DataForSEO"
)
ENV_FIELDS_turnstile=(
	"TURNSTILE_SECRET_KEY|turnstile|1|Clé secrète Cloudflare Turnstile (0x…)"
	"VITE_TURNSTILE_SITE_KEY|turnstile|0|Clé de site Cloudflare Turnstile (0x…)"
)
ENV_FIELDS_public=(
	"AI_CHECK_DAILY_LIMIT|count|0|Tests IA gratuits du site (/test-ia) par jour, 3 appels IA payants chacun (0 = coupé)"
)
# theme|title|optional(1 = the whole theme can be skipped)
ENV_THEMES=(
	"domain|Domaine et HTTPS|0"
	"admin|Compte administrateur et alertes|0"
	"ai|Données IA (le cœur du produit)|0"
	"stripe|Paiement Stripe|0"
	"mail|E-mails (Resend)|0"
	"google|Connexion avec Google|0"
	"seo|Référencement (facultatif)|1"
	"turnstile|Protection anti-robots Cloudflare Turnstile (indispensable si l'inscription est ouverte à tous)|1"
	"public|Outils gratuits du site public|0"
)
REQUIRED_KEYS=(CLORO_API_KEY OPENROUTER_API_KEY STRIPE_SECRET_KEY RESEND_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET)

declare -gA CONFIG_ANSWERS=()

# ── Validation ───────────────────────────────────────────────────────────────
# Prints nothing; returns 0 when the value fits the kind. Empty values are handled by the caller.
validate_value() {
	local kind="$1" value="$2" item
	case "$kind" in
	domain)
		[[ "$value" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]] && [[ "$value" != app.* && "$value" != www.* ]]
		;;
	email) [[ "$value" =~ ^[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$ ]] ;;
	email_list)
		local -a items
		IFS=',' read -r -a items <<<"$value"
		for item in "${items[@]}"; do
			item="${item// /}"
			validate_value email "$item" || return 1
		done
		;;
	sender)
		[[ "$value" =~ ^[^\<\>]*\<[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}\>$ ]] || validate_value email "$value"
		;;
	stripe) [[ "$value" =~ ^(sk|rk)_(live|test)_[A-Za-z0-9]{16,}$ ]] ;;
	resend) [[ "$value" =~ ^re_[A-Za-z0-9_]{8,}$ ]] ;;
	openrouter) [[ "$value" =~ ^sk-or-[A-Za-z0-9-]{16,}$ ]] ;;
	google_client_id) [[ "$value" =~ ^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$ ]] ;;
	google_api_key) [[ "$value" =~ ^AIza[0-9A-Za-z_-]{30,}$ ]] ;;
	turnstile) [[ "$value" =~ ^[0-9]x[0-9A-Za-z_-]{10,}$ ]] ;;
	count) [[ "$value" =~ ^[0-9]{1,6}$ ]] ;;
	service_account)
		[[ "$value" =~ ^[A-Za-z0-9+/=]+$ ]] &&
			printf '%s' "$value" | base64 -d 2>/dev/null | grep -q '"type"[[:space:]]*:[[:space:]]*"service_account"'
		;;
	token) [[ "$value" =~ ^[^[:space:]\'\"]{6,}$ ]] ;;
	*) return 0 ;;
	esac
}

format_hint() {
	case "$1" in
	domain) echo "un nom de domaine en minuscules, sans http:// ni www./app. (ex. mentazia.com)" ;;
	email) echo "une adresse e-mail (ex. moi@exemple.com)" ;;
	email_list) echo "une ou plusieurs adresses e-mail séparées par des virgules" ;;
	sender) echo "une adresse, ou « Nom <adresse@domaine> »" ;;
	stripe) echo "une clé qui commence par rk_live_, sk_live_, rk_test_ ou sk_test_" ;;
	resend) echo "une clé qui commence par re_" ;;
	openrouter) echo "une clé qui commence par sk-or-" ;;
	google_client_id) echo "un identifiant qui se termine par .apps.googleusercontent.com" ;;
	google_api_key) echo "une clé Google qui commence par AIza" ;;
	turnstile) echo "une clé Turnstile (ex. 0x4AAAA…)" ;;
	count) echo "un nombre entier (0 pour couper)" ;;
	service_account) echo "le fichier JSON du compte de service encodé en base64 (base64 -w0 cle.json)" ;;
	token) echo "une valeur sans espace ni guillemet (6 caractères au moins)" ;;
	*) echo "une valeur" ;;
	esac
}

# ── Fichier de réponses ──────────────────────────────────────────────────────
# KEY=VALUE lines like a .env; read as data, never sourced. Must not be readable by others.
load_config_file() {
	local file="$1" line key value perms
	[[ -f "$file" ]] || die "Fichier de réponses introuvable : $file"
	perms="$(stat -c '%a' "$file")"
	if [[ "${perms: -1}" != "0" || "${perms: -2:1}" =~ [4567] ]]; then
		die "Le fichier de réponses $file est lisible par d'autres comptes (droits $perms). Faites : chmod 600 $file"
	fi
	while IFS= read -r line || [[ -n "$line" ]]; do
		line="${line%$'\r'}"
		[[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
		[[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Z][A-Z0-9_]*)=(.*)$ ]] ||
			die "Ligne illisible dans $file (attendu : CLÉ=valeur) : ${line%%=*}"
		key="${BASH_REMATCH[2]}"
		value="${BASH_REMATCH[3]}"
		if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then
			value="${BASH_REMATCH[1]}"
		fi
		CONFIG_ANSWERS["$key"]="$value"
	done <"$file"
	ok "Fichier de réponses lu : ${#CONFIG_ANSWERS[@]} valeur(s)"
}

# Explicit answers win: environment variable, then answers file. Prints the value and returns 0 if any.
explicit_answer() {
	local key="$1"
	if [[ -n "${!key:-}" ]]; then
		printf '%s' "${!key}"
		return 0
	fi
	if [[ -n "${CONFIG_ANSWERS[$key]+x}" ]]; then
		printf '%s' "${CONFIG_ANSWERS[$key]}"
		return 0
	fi
	return 1
}

field_default() {
	local domain
	domain="$(get_env DOMAIN)"
	case "$1" in
	DOMAIN) echo "mentazia.com" ;;
	ACME_EMAIL) [[ -n "$domain" ]] && echo "contact@$domain" ;;
	ADMIN_EMAIL) get_env ACME_EMAIL ;;
	RESEND_FROM_EMAIL) [[ -n "$domain" ]] && echo "Mentazia <notifications@mail.$domain>" ;;
	# A few euros a day at most until the launch; raise it once the costs are known.
	AI_CHECK_DAILY_LIMIT) echo 20 ;;
	*) echo "" ;;
	esac
}

# Reads one answer from the terminal, re-asking on a bad format; prints the value.
prompt_value() {
	local key="$1" kind="$2" secret="$3" label="$4" default="$5" value tries
	for tries in 1 2 3; do
		if [[ "$secret" == "1" ]]; then
			read -r -s -p "  $label${default:+ [$default]} : " value </dev/tty
			echo >/dev/tty
		else
			read -r -p "  $label${default:+ [$default]} : " value </dev/tty
		fi
		value="${value:-$default}"
		value="${value#"${value%%[![:space:]]*}"}"
		value="${value%"${value##*[![:space:]]}"}"
		if [[ -z "$value" ]] || validate_value "$kind" "$value"; then
			[[ "$secret" == "1" && -n "$value" ]] && printf '  %s(enregistrée, %s caractères)%s\n' "$DIM" "${#value}" "$RESET" >/dev/tty
			printf '%s' "$value"
			return 0
		fi
		printf '  %sFormat inattendu : attendu %s.%s\n' "$YELLOW" "$(format_hint "$kind")" "$RESET" >/dev/tty
		((tries < 3)) || break
	done
	warn "$key laissé tel quel après 3 essais : complétez plus tard avec « sudo $APP_DIR/deploy/mentazia.sh config »."
	return 1
}

# Decides one field. Sets CONFIG_ERRORS on a bad explicit value (non-interactive), never prints a secret.
configure_field() {
	local spec="$1" key kind secret label value current default
	IFS='|' read -r key kind secret label <<<"$spec"
	current="$(get_env "$key")"
	if value="$(explicit_answer "$key")"; then
		if [[ -n "$value" ]] && ! validate_value "$kind" "$value"; then
			CONFIG_ERRORS+=("$key : attendu $(format_hint "$kind")")
			return 0
		fi
		set_env "$key" "$value"
		return 0
	fi
	if [[ -n "$current" ]]; then
		validate_value "$kind" "$current" || warn "$key déjà présent dans .env mais au format inattendu ($(format_hint "$kind"))."
		return 0
	fi
	default="$(field_default "$key")"
	if is_interactive; then
		value="$(prompt_value "$key" "$kind" "$secret" "$label" "$default")" || return 0
	else
		value="$default"
	fi
	set_env "$key" "$value"
}

theme_has_values() {
	local -n _fields="ENV_FIELDS_$1"
	local spec key
	for spec in "${_fields[@]}"; do
		key="${spec%%|*}"
		[[ -n "$(get_env "$key")" ]] && return 0
		explicit_answer "$key" >/dev/null && return 0
	done
	return 1
}

configure_theme() {
	local id="$1" title="$2" optional="$3" spec
	local -n fields="ENV_FIELDS_$id"
	is_interactive && printf '\n  %s%s%s\n' "$BOLD" "$title" "$RESET"
	if [[ "$optional" == "1" ]] && is_interactive && ! theme_has_values "$id"; then
		if ! confirm "Configurer « $title » maintenant ?"; then
			info "Passé : vous pourrez le faire plus tard avec « config »."
			return 0
		fi
	fi
	for spec in "${fields[@]}"; do
		configure_field "$spec"
	done
	[[ "$id" != "domain" ]] || derive_urls
}

derive_urls() {
	local domain
	domain="$(get_env DOMAIN)"
	[[ -n "$domain" ]] || return 0
	set_env APP_URL "https://app.$domain"
	set_env VITE_APP_URL "https://app.$domain"
	set_env PUBLIC_SITE_URL "https://www.$domain"
}

is_wizard_key() {
	local id theme spec
	for theme in "${ENV_THEMES[@]}"; do
		id="${theme%%|*}"
		local -n _keys="ENV_FIELDS_$id"
		for spec in "${_keys[@]}"; do
			[[ "${spec%%|*}" == "$1" ]] && return 0
		done
		unset -n _keys
	done
	return 1
}

# Keys only this script writes: generated secrets, derived URLs, and the records of the verified
# release (version, image digests, base images), which must never come from a file.
is_internal_key() {
	case "$1" in
	POSTGRES_* | BETTER_AUTH_SECRET | BETTER_AUTH_SECRET_PREVIOUS | ELMO_ENCRYPTION_KEY | ELMO_ENCRYPTION_KEY_OLD | \
		MONITOR_HEALTH_TOKEN | INDEXNOW_KEY | APP_URL | VITE_APP_URL | PUBLIC_SITE_URL | \
		MENTAZIA_VERSION | MENTAZIA_PREVIOUS_VERSION | MENTAZIA_*_DIGEST | MENTAZIA_IMAGE_REPO | MENTAZIA_APP_ENV_FILE | \
		MENTAZIA_ALLOW_UNSIGNED | MENTAZIA_STATE_DIR | CADDY_IMAGE) return 0 ;;
	esac
	return 1
}

# Keys of the answers file that the assistant does not ask about still land in .env as given;
# internal keys are generated or recorded here and never taken from a file.
apply_extra_answers() {
	local key refused=()
	for key in "${!CONFIG_ANSWERS[@]}"; do
		is_wizard_key "$key" && continue
		if is_internal_key "$key"; then
			refused+=("$key")
			continue
		fi
		set_env "$key" "${CONFIG_ANSWERS[$key]}"
	done
	((${#refused[@]} == 0)) || warn "Ignoré dans le fichier de réponses (valeurs gérées par le script) : ${refused[*]}"
}

configure_env() {
	step "Configuration (.env)"
	if [[ ! -f "$ENV_FILE" ]]; then
		(
			umask 077
			cp "$ENV_TEMPLATE" "$ENV_FILE"
		)
		# The template's example values are proposed as defaults rather than silently kept.
		local key
		for key in DOMAIN ACME_EMAIL RESEND_FROM_EMAIL APP_URL VITE_APP_URL PUBLIC_SITE_URL AI_CHECK_DAILY_LIMIT; do
			set_env "$key" ""
		done
		ok "Fichier .env créé à partir du modèle"
	else
		ok "Fichier .env existant conservé (seules les valeurs manquantes sont demandées)"
	fi
	chmod 600 "$ENV_FILE"
	[[ -z "$CONFIG_FILE" ]] || load_config_file "$CONFIG_FILE"

	is_interactive && info "Laissez vide ce que vous n'avez pas encore : vous compléterez plus tard avec « sudo $APP_DIR/deploy/mentazia.sh config »."
	CONFIG_ERRORS=()
	local theme id title optional
	for theme in "${ENV_THEMES[@]}"; do
		IFS='|' read -r id title optional <<<"$theme"
		configure_theme "$id" "$title" "$optional"
	done
	apply_extra_answers
	# Set by get.sh: where the signed releases come from (deploy/lib/release.sh).
	if [[ "${MENTAZIA_RELEASE_REPO:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
		set_env MENTAZIA_RELEASE_REPO "$MENTAZIA_RELEASE_REPO"
	fi
	set_env DEPLOYMENT_MODE "$(get_env DEPLOYMENT_MODE | grep . || echo cloud)"

	if ((${#CONFIG_ERRORS[@]})); then
		local error
		for error in "${CONFIG_ERRORS[@]}"; do warn "$error"; done
		die "Valeurs au format inattendu (rien d'autre n'a été modifié pour ces clés). Corrigez-les puis relancez."
	fi
	validate_value domain "$(get_env DOMAIN)" || die "DOMAIN manquant ou invalide : $(format_hint domain)."
	validate_value email "$(get_env ACME_EMAIL)" || die "ACME_EMAIL manquant ou invalide : $(format_hint email)."

	ensure_secret POSTGRES_PASSWORD hex
	ensure_secret POSTGRES_APP_PASSWORD hex
	ensure_secret MONITOR_HEALTH_TOKEN hex
	ensure_secret BETTER_AUTH_SECRET hex
	ensure_secret ELMO_ENCRYPTION_KEY base64
	ensure_secret INDEXNOW_KEY hex
	ok "Secrets internes prêts (base de données, sessions, chiffrement, clé IndexNow)"
	chmod 600 "$ENV_FILE"
	stripe_key_advice
	signup_advice
	print_config_summary
	report_missing_keys
}

# Cloud mode, CLOUD_SIGNUP_ALLOWLIST holding "*", and no Turnstile pair: the same rule as
# packages/lib/src/security/posture.ts (turnstile-missing, blocking), read from .env alone.
open_signup_without_turnstile() {
	[[ "$(get_env DEPLOYMENT_MODE | grep . || echo cloud)" == cloud ]] || return 1
	[[ -n "$(get_env TURNSTILE_SECRET_KEY)" && -n "$(get_env VITE_TURNSTILE_SITE_KEY)" ]] && return 1
	tr ',' '\n' <<<"$(get_env CLOUD_SIGNUP_ALLOWLIST)" | grep -qx '[[:space:]]*\*[[:space:]]*'
}

signup_advice() {
	open_signup_without_turnstile || return 0
	warn "Inscription ouverte à tous (CLOUD_SIGNUP_ALLOWLIST=*) sans Turnstile : les robots peuvent créer des comptes dès que le HTTPS répond. Renseignez Turnstile (« config »), ou limitez CLOUD_SIGNUP_ALLOWLIST à vos adresses jusqu'à l'ouverture ; « go-live » le signale comme bloquant."
}

stripe_key_advice() {
	case "$(get_env STRIPE_SECRET_KEY)" in
	sk_live_*) warn "Clé Stripe secrète complète (sk_live_) : une clé restreinte rk_live_ limite les dégâts en cas de fuite (permissions sur /admin/billing)." ;;
	?k_test_*) warn "Clé Stripe de TEST : aucun paiement réel ne sera encaissé tant qu'elle n'est pas remplacée par une clé live." ;;
	esac
}

# Recap without any secret: non-secret values in clear, secrets as « renseignée » / « vide ».
print_config_summary() {
	local theme id title optional spec key kind secret label value
	step "Récapitulatif de la configuration (aucun secret affiché)"
	for theme in "${ENV_THEMES[@]}"; do
		IFS='|' read -r id title optional <<<"$theme"
		local -n _summary_fields="ENV_FIELDS_$id"
		printf '  %s%s%s\n' "$BOLD" "$title" "$RESET"
		for spec in "${_summary_fields[@]}"; do
			IFS='|' read -r key kind secret label <<<"$spec"
			value="$(get_env "$key")"
			if [[ -z "$value" ]]; then
				printf '    %-28s %s\n' "$key" "— vide"
			elif [[ "$secret" == "1" ]]; then
				printf '    %-28s %s\n' "$key" "renseignée"
			else
				printf '    %-28s %s\n' "$key" "$value"
			fi
		done
		unset -n _summary_fields
	done
	printf '  %s%s%s\n' "$BOLD" "Adresses" "$RESET"
	printf '    %-28s %s\n' APP_URL "$(get_env APP_URL)" PUBLIC_SITE_URL "$(get_env PUBLIC_SITE_URL)"
}

report_missing_keys() {
	local missing=() key
	for key in "${REQUIRED_KEYS[@]}"; do
		[[ -n "$(get_env "$key")" ]] || missing+=("$key")
	done
	if ((${#missing[@]})); then
		warn "Clés encore vides : ${missing[*]}"
		warn "L'application affichera une page « configuration manquante » tant qu'elles ne sont pas renseignées."
	else
		ok "Toutes les clés obligatoires sont renseignées"
	fi
}

# Kept for other modules: asks one free-form value unless already known (env, answers file, .env).
ask() {
	local key="$1" prompt="$2" default="${3:-}" secret="${4:-0}" value
	if value="$(explicit_answer "$key")"; then
		set_env "$key" "$value"
		return
	fi
	[[ -n "$(get_env "$key")" ]] && return
	if is_interactive; then
		value="$(prompt_value "$key" any "$secret" "$prompt" "$default")" || return 0
	else
		value="$default"
	fi
	set_env "$key" "$value"
}
