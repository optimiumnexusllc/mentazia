# Reads GET /repos/{owner}/{repo}/actions/runs and prints one line per workflow whose latest run did not
# succeed, or "no run" when there is none. Used by create-release.yml; tested by deploy/tests/release.test.sh.
.workflow_runs
| if length == 0 then "no workflow run for this commit on main"
  else group_by(.workflow_id) | map(max_by(.run_number)) | .[]
    | select(.status != "completed" or (.conclusion | IN("success", "skipped", "neutral") | not))
    | "\(.name): \(.status) \(.conclusion)"
  end
