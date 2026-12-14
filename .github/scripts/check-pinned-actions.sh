#!/usr/bin/env bash
# Fails when a workflow uses an action by tag or branch instead of a full commit
# SHA (a tag can be moved to malicious code; a SHA cannot). Local actions
# (./…) and docker:// images pinned by digest are accepted.
#   bash .github/scripts/check-pinned-actions.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
bad=0
while IFS= read -r line; do
	file="${line%%:*}"
	rest="${line#*:}"
	number="${rest%%:*}"
	spec="$(sed -E 's/.*uses:[[:space:]]*["'\'']?([^"'\''[:space:]#]+).*/\1/' <<<"$rest")"
	case "$spec" in
	./*) continue ;;
	docker://*@sha256:*) continue ;;
	docker://*) ;;
	*@*) [[ "${spec##*@}" =~ ^[0-9a-f]{40}$ ]] && continue ;;
	esac
	echo "::error file=$file,line=$number::$spec is not pinned to a commit SHA (run .github/scripts/pin-actions.sh)"
	bad=1
done < <(grep -nE '^[[:space:]-]*uses:' .github/workflows/*.y*ml /dev/null || true)
((bad == 0)) && echo "Every action is pinned to a commit SHA."
exit "$bad"
