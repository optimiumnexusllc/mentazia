#!/usr/bin/env bash
# Rewrites every `uses: owner/repo[/path]@ref` of the workflows that is not yet a
# commit SHA into `owner/repo[/path]@<sha> # <ref>`, resolving the ref with
# git ls-remote (a tag is peeled to its commit). Run it after bumping an action:
#   bash .github/scripts/pin-actions.sh [workflow files…]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
files=("$@")
((${#files[@]})) || mapfile -t files < <(ls .github/workflows/*.y*ml)

resolve() {
	local repo="$1" ref="$2" out sha
	out="$(git ls-remote "https://github.com/$repo" "refs/tags/$ref" "refs/tags/$ref^{}" "refs/heads/$ref")"
	sha="$(awk -v r="refs/tags/$ref^{}" '$2 == r { print $1 }' <<<"$out")"
	[[ -n "$sha" ]] || sha="$(awk -v r="refs/tags/$ref" '$2 == r { print $1 }' <<<"$out")"
	if [[ -z "$sha" ]]; then
		sha="$(awk -v r="refs/heads/$ref" '$2 == r { print $1 }' <<<"$out")"
		[[ -z "$sha" ]] || echo "warning: $repo@$ref is a branch, pinned to its current commit" >&2
	fi
	[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || {
		echo "cannot resolve $repo@$ref" >&2
		return 1
	}
	printf '%s\n' "$sha"
}

declare -A cache
for file in "${files[@]}"; do
	while IFS= read -r spec; do
		action="${spec%@*}"
		ref="${spec##*@}"
		repo="$(cut -d/ -f1-2 <<<"$action")"
		key="$repo@$ref"
		[[ -n "${cache[$key]:-}" ]] || cache[$key]="$(resolve "$repo" "$ref")"
		ACTION="$action" REF="$ref" SHA="${cache[$key]}" perl -i -pe \
			's{(uses:\s*)\Q$ENV{ACTION}\E\@\Q$ENV{REF}\E(\s*#[^\n]*)?$}{$1$ENV{ACTION}\@$ENV{SHA} # $ENV{REF}}' "$file"
		echo "$file: $action@$ref -> ${cache[$key]}"
	done < <(grep -oE 'uses:\s*[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+@[^[:space:]#]+' "$file" | sed -E 's/uses:\s*//' | grep -vE '@[0-9a-f]{40}$' | sort -u)
done
