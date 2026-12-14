#!/usr/bin/env bash
# shellcheck shell=bash disable=SC2034
# Database backup and restore.
# Part of deploy/mentazia.sh — sourced, never run directly.

cmd_backup() {
	require_root
	require_repo
	mkdir -p "$BACKUP_DIR"
	chmod 700 "$BACKUP_DIR"
	local file
	file="$BACKUP_DIR/mentazia-$(date +%Y%m%d-%H%M%S).dump"
	compose exec -T postgres pg_dump -U mentazia -d mentazia -Fc >"$file"
	[[ -s "$file" ]] || die "Sauvegarde vide : $file"
	find "$BACKUP_DIR" -name 'mentazia-*.dump' -mtime +"$BACKUP_KEEP_DAYS" -delete
	ok "Sauvegarde : $file ($(du -h "$file" | cut -f1))"
}

cmd_restore() {
	require_root
	require_repo
	local file="${1:-}"
	[[ -n "$file" && -f "$file" ]] || die "Usage : sudo ./deploy/mentazia.sh restore backups/mentazia-AAAAMMJJ-HHMMSS.dump"
	warn "Toutes les données actuelles seront remplacées par $file."
	if [[ "$NONINTERACTIVE" != "1" ]]; then
		local answer
		read -r -p "  Tapez RESTAURER pour confirmer : " answer
		[[ "$answer" == "RESTAURER" ]] || die "Restauration annulée."
	fi
	cmd_backup
	compose stop web worker
	compose exec -T postgres pg_restore -U mentazia -d mentazia --clean --if-exists --no-owner <"$file"
	compose up -d web worker
	wait_healthy
	ok "Base restaurée depuis $file"
}
