#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Interactive / non-interactive configuration of the .env file.
# Part of deploy/mentazia.sh — sourced, never run directly.

configure_env() {
	step "Configuration (.env)"
	if [[ ! -f "$ENV_FILE" ]]; then
		cp "$ENV_TEMPLATE" "$ENV_FILE"
		ok "Fichier .env créé à partir du modèle"
	else
		ok "Fichier .env existant conservé (seules les valeurs manquantes sont demandées)"
	fi
	chmod 600 "$ENV_FILE"

	echo "  Laissez vide ce que vous n'avez pas encore : vous pourrez compléter plus tard"
	echo "  avec « sudo ./deploy/mentazia.sh config »."
	ask DOMAIN "Domaine principal" "mentazia.com"
	local domain
	domain="$(get_env DOMAIN)"
	ask ACME_EMAIL "E-mail pour les certificats HTTPS" "contact@$domain"
	set_env DEPLOYMENT_MODE "$(get_env DEPLOYMENT_MODE | grep . || echo cloud)"
	set_env APP_URL "https://app.$domain"
	set_env VITE_APP_URL "https://app.$domain"
	set_env PUBLIC_SITE_URL "https://www.$domain"

	ensure_secret POSTGRES_PASSWORD hex
	ensure_secret BETTER_AUTH_SECRET hex
	ensure_secret ELMO_ENCRYPTION_KEY base64
	ensure_secret INDEXNOW_KEY hex
	ok "Secrets générés (base de données, sessions, chiffrement, clé IndexNow)"

	echo
	echo "  ${BOLD}Données IA${RESET}"
	ask CLORO_API_KEY "Clé API cloro (https://cloro.dev)" "" 1
	ask OPENROUTER_API_KEY "Clé API OpenRouter (https://openrouter.ai)" "" 1
	echo "  ${BOLD}Paiement Stripe${RESET}"
	ask STRIPE_SECRET_KEY "Clé restreinte Stripe (rk_live_… ; permissions listées sur /admin/billing)" "" 1
	echo "  Le webhook se crée ensuite en un clic sur https://app.$domain/admin/billing."
	echo "  ${BOLD}E-mails (Resend)${RESET}"
	ask RESEND_API_KEY "Clé API Resend" "" 1
	ask RESEND_FROM_EMAIL "Expéditeur des e-mails" "Mentazia <notifications@mail.$domain>"
	echo "  ${BOLD}Connexion Google${RESET}"
	ask GOOGLE_CLIENT_ID "Google Client ID" ""
	ask GOOGLE_CLIENT_SECRET "Google Client Secret" "" 1
	echo "  ${BOLD}Référencement (facultatif)${RESET}"
	ask PAGESPEED_API_KEY "Clé API PageSpeed Insights (vitesse dans l'audit)" "" 1
	echo "  Compte de service Google pour Search Console : collez le fichier JSON encodé"
	echo "  en base64 (commande : base64 -w0 cle.json), ou laissez vide."
	ask GOOGLE_SERVICE_ACCOUNT_JSON "Compte de service (base64)" "" 1
	echo "  DataForSEO (positions sur mots-clés, AI Overviews, liens entrants) : laissez vide pour plus tard."
	ask DATAFORSEO_LOGIN "Identifiant DataForSEO (e-mail)" ""
	ask DATAFORSEO_PASSWORD "Mot de passe API DataForSEO" "" 1
	chmod 600 "$ENV_FILE"
	report_missing_keys
}

report_missing_keys() {
	local missing=() key
	for key in CLORO_API_KEY OPENROUTER_API_KEY STRIPE_SECRET_KEY RESEND_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do
		[[ -n "$(get_env "$key")" ]] || missing+=("$key")
	done
	if ((${#missing[@]})); then
		warn "Clés encore vides : ${missing[*]}"
		warn "L'application affichera une page « configuration manquante » tant qu'elles ne sont pas renseignées."
	else
		ok "Toutes les clés obligatoires sont renseignées"
	fi
}
