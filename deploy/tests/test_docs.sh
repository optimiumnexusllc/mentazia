#!/usr/bin/env bash
# The guides only cite mentazia.sh commands that exist: every « mentazia.sh <command> » in LANCEMENT.md
# and docs/ must appear in the script's own usage (its header comment).
# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

test_case "commandes mentazia.sh citées dans la documentation : toutes connues du script"
known="$(grep -oE '^#   sudo \./deploy/mentazia\.sh [a-z][a-z0-9-]*' "$REPO_DIR/deploy/mentazia.sh" | awk '{ print $NF }' | sort -u)"
unknown=""
while IFS=: read -r file command; do
	grep -qx -- "$command" <<<"$known" || unknown+=" ${file#"$REPO_DIR"/}:$command"
done < <(grep -roE 'mentazia\.sh [a-z][a-z0-9-]*' "$REPO_DIR/LANCEMENT.md" "$REPO_DIR/docs" --include='*.md' |
	sed -E 's/mentazia\.sh //' | sort -u)
assert_contains "$known" "go-live" "commandes de l'aide" && assert_eq "${unknown# }" "" "commandes inconnues" && pass

finish
