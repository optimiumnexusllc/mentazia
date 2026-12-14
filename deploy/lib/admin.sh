#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Admin rights, maintenance, Stripe, smoke tests.
# Part of deploy/mentazia.sh — sourced, never run directly.

cmd_admin() {
	require_root
	require_repo
	local email="${1:-}"
	[[ "$email" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] || die "Usage : sudo ./deploy/mentazia.sh admin votre@email.com"
	local updated unverified
	# psql substitutes :'email' (safely quoted) only in SQL read from stdin, not in -c.
	# Only a confirmed address: anyone can sign up with someone else's and choose the password.
	updated="$(echo "UPDATE \"user\" SET role = 'admin' WHERE lower(email) = lower(:'email') AND email_verified RETURNING id;" |
		compose exec -T postgres psql -U mentazia -d mentazia -tAq -v email="$email" | grep -c . || true)"
	if ((updated == 0)); then
		unverified="$(echo "SELECT count(*) FROM \"user\" WHERE lower(email) = lower(:'email') AND NOT email_verified;" |
			compose exec -T postgres psql -U mentazia -d mentazia -tAq -v email="$email" || echo 0)"
		[[ "${unverified//[[:space:]]/}" =~ ^[1-9] ]] &&
			die "Le compte $email existe mais son adresse n'a jamais été confirmée : il n'est pas rendu administrateur (quelqu'un d'autre a pu l'ouvrir). Confirmez l'adresse avec le lien reçu par e-mail (ou « Mot de passe oublié » puis connexion), puis relancez."
		die "Aucun compte pour $email. Inscrivez-vous d'abord sur l'application."
	fi
	ok "$email est administrateur (pages /admin : utilisateurs, leads, files de tâches)"
	[[ "$(get_env ADMIN_TWO_FACTOR)" == off ]] ||
		echo "  À sa prochaine visite de /admin, il devra activer la double authentification (application TOTP)."
}

sql() { compose exec -T postgres psql -U mentazia -d mentazia -tAq "$@"; }

# Also available in the app: /admin/maintenance (message in two languages, scheduling).
cmd_maintenance() {
	require_root
	require_repo
	local action="${1:-status}" message="${2:-}"
	case "$action" in
	on)
		echo "INSERT INTO site_maintenance (id, enabled, message_fr, updated_by, updated_at)
			VALUES ('global', true, :'message', 'mentazia.sh', now())
			ON CONFLICT (id) DO UPDATE SET enabled = true,
				message_fr = CASE WHEN :'message' = '' THEN site_maintenance.message_fr ELSE :'message' END,
				updated_by = 'mentazia.sh', updated_at = now();" | sql -v message="$message" >/dev/null
		ok "Maintenance activée (effective sous 5 secondes). Les administrateurs gardent l'accès."
		;;
	off)
		echo "UPDATE site_maintenance SET enabled = false, starts_at = NULL, ends_at = NULL,
			updated_by = 'mentazia.sh', updated_at = now();" | sql >/dev/null
		ok "Maintenance désactivée : la plateforme est ouverte."
		;;
	status)
		local row
		row="$(printf '%s\n' "SELECT enabled, scope, coalesce(nullif(regexp_replace(message_fr, '[|\r\n]+', ' ', 'g'), ''), '(message par défaut)'),
			coalesce(to_char(starts_at, 'YYYY-MM-DD HH24:MI TZ'), '-'), coalesce(to_char(ends_at, 'YYYY-MM-DD HH24:MI TZ'), '-')
			FROM site_maintenance WHERE id = 'global';" | sql -F '|')"
		if [[ -z "$row" ]]; then
			ok "Maintenance : jamais activée"
			return
		fi
		IFS='|' read -r enabled scope msg start end <<<"$row"
		printf '  Activée à la main : %s\n  Portée : %s\n  Message : %s\n  Programmée : %s → %s\n' \
			"$([[ "$enabled" == t ]] && echo oui || echo non)" \
			"$([[ "$scope" == all ]] && echo "toute la plateforme" || echo "application seulement")" "$msg" "$start" "$end"
		;;
	*) die "Usage : sudo ./deploy/mentazia.sh maintenance on [\"message\"] | off | status" ;;
	esac
}

# Prints what would change, then applies it; in live mode it asks to type LIVE (or takes --yes). Audited.
cmd_stripe_setup() {
	require_root
	require_repo
	[[ -n "$(get_env STRIPE_SECRET_KEY)" ]] || die "STRIPE_SECRET_KEY est vide : « sudo ./deploy/mentazia.sh config »."
	local tty=()
	[[ -t 0 && -t 1 ]] || tty=(-T)
	step "Synchronisation des offres Stripe avec le code (aperçu, puis confirmation en mode live)"
	compose --profile tools build tools
	compose --profile tools run --rm --no-deps "${tty[@]}" tools pnpm -C packages/deployment exec tsx scripts/bootstrap-stripe.ts "$@" ||
		die "Catalogue Stripe non synchronisé (voir ci-dessus) ; relancez une fois corrigé : seules les étapes restantes seront faites."
	ok "Catalogue Stripe à jour"
}

# End-to-end check of the Stripe setup (prices, webhook, stored secret), with the app's own test key.
cmd_stripe_verify() {
	require_root
	require_repo
	[[ "$(get_env STRIPE_SECRET_KEY)" == ?k_test_* ]] || die "stripe-verify demande une clé de test dans STRIPE_SECRET_KEY (avant le passage en live)."
	local tty=()
	[[ -t 1 ]] || tty=(-T)
	step "Vérification de Stripe : prix, webhook, secret (mode test)"
	compose --profile tools build tools >/dev/null
	compose --profile tools run --rm --no-deps "${tty[@]}" -e "APP_URL=https://app.$(get_env DOMAIN)" tools pnpm --silent -C packages/deployment run stripe:verify "$@"
}

# Read-only probes of every external service with the production keys; history in /admin/integrations.
cmd_smoke() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	local json=0 tty=() code=0
	[[ " $* " == *" --json "* ]] && json=1
	[[ -t 1 ]] || tty=(-T)
	((json)) || step "Banc d'essai des intégrations (lecture seule : aucun e-mail envoyé, aucun paiement)"
	compose --profile tools build tools >/dev/null
	compose --profile tools run --rm --no-deps "${tty[@]}" tools pnpm --silent -C packages/deployment run smoke "$@" || code=$?
	if ((!json)); then
		case "$code" in
		0) ok "Aucune intégration configurée en échec (historique : https://app.$(get_env DOMAIN)/admin/integrations)" ;;
		1) warn "Au moins une intégration est en échec : lisez le message de chaque ligne KO, corrigez le .env (« config »), puis relancez « smoke »." ;;
		esac
	fi
	exit "$code"
}

# ── Sécurité de l'application (docs/features/securite.md) ────────────────────
# Runs packages/lib/scripts/security.ts in the tools container; returns its exit code.
security_tool() {
	local tty=()
	[[ -t 1 ]] || tty=(-T)
	compose --profile tools build tools >/dev/null
	compose --profile tools run --rm --no-deps "${tty[@]}" tools pnpm --silent -C packages/lib run security "$@"
}

# security check | reset-2fa <email> | reseal
cmd_security() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	local action="${1:-check}" code=0
	case "$action" in
	check)
		step "Réglages de sécurité de l'application"
		security_tool check || code=$?
		if ((code == 0)); then
			ok "Aucun réglage bloquant"
		else
			warn "Au moins un réglage bloque la mise en ligne : corrigez le .env (« config »), puis relancez."
		fi
		return "$code"
		;;
	reset-2fa)
		[[ "${2:-}" =~ ^[^@[:space:]]+@[^@[:space:]]+$ ]] || die "Usage : sudo ./deploy/mentazia.sh security reset-2fa admin@exemple.com"
		confirm "Retirer la double authentification de ${2} et fermer toutes ses sessions ?" || die "Abandon."
		security_tool reset-2fa "$2"
		ok "Double authentification retirée : ${2} devra la réactiver à sa prochaine connexion à /admin."
		;;
	reseal) security_tool reseal ;;
	*) die "Usage : sudo ./deploy/mentazia.sh security [check|reset-2fa <email>|reseal]" ;;
	esac
}

# Replaces BETTER_AUTH_SECRET: the old one stays readable as BETTER_AUTH_SECRET_PREVIOUS while every
# stored secret is re-encrypted under the new one, then it is removed. Sessions are signed out.
cmd_rotate_secret() {
	require_root
	require_repo
	[[ -f "$ENV_FILE" ]] || die "Pas de .env : lancez d'abord « install »."
	[[ -z "$(get_env BETTER_AUTH_SECRET_PREVIOUS)" ]] ||
		die "Une rotation est déjà en cours (BETTER_AUTH_SECRET_PREVIOUS présent) : relancez « security reseal », puis retirez la variable avec « config »."
	confirm "Changer la clé maîtresse ? Tous les utilisateurs devront se reconnecter." || die "Abandon."
	local backup_id
	backup_id="$(backup_before pre-rotate-secret)" || die "Sauvegarde impossible : rien n'a été changé."
	ok "Sauvegarde : $backup_id"
	set_env BETTER_AUTH_SECRET_PREVIOUS "$(get_env BETTER_AUTH_SECRET)"
	set_env BETTER_AUTH_SECRET "$(openssl rand -hex 32)"
	step "Redémarrage avec la nouvelle clé (l'ancienne reste lisible)"
	cmd_restart
	step "Rechiffrement des secrets enregistrés"
	if security_tool reseal; then
		set_env BETTER_AUTH_SECRET_PREVIOUS ""
		cmd_restart
		record_history rotate-secret - - ok
		ok "Clé maîtresse changée ; l'ancienne n'est plus acceptée."
	else
		record_history rotate-secret - - failed
		warn "Rechiffrement incomplet : l'ancienne clé reste acceptée (BETTER_AUTH_SECRET_PREVIOUS)."
		die "Lisez l'erreur ci-dessus, puis relancez « sudo ./deploy/mentazia.sh security reseal »."
	fi
}
