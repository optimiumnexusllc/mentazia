#!/usr/bin/env bash
# Runs every deploy/tests/test_*.sh; exit 1 if any fails.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1
status=0
for test in test_*.sh; do
	printf '%s\n' "$test"
	bash "$test" || status=1
done
((status == 0)) && echo "Tous les tests des scripts de déploiement passent." || echo "Des tests ont échoué."
exit "$status"
