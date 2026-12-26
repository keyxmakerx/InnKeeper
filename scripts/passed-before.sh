#!/usr/bin/env bash
# Says whether the commit that is checked out, the newest on main, holds exactly what
# its pull request was tested with, so that `ci.yml` need not test it again.
# Prints "true" or nothing. Whatever is unclear or fails ends in nothing.
set -euo pipefail

no() { echo "Everything runs: $1" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" >&2; exit 0; }
trap 'no "GitHub could not be asked"' ERR

# What decides what is tested, and how, and what everything is built with. Compared
# with main before the push, because a merge may bring several commits. With `-z` git
# leaves odd names as they are.
deciding='^\.github/|^scripts/|^\.cargo/|^web/scripts/|^web/[^/]+$|^[^/]+\.toml$|^rust-toolchain'
deciding+='|(^|/)(Dockerfile|\.dockerignore|\.gitattributes|\.npmrc|build\.rs|Cargo\.toml|Cargo\.lock)$'
deciding+='|(^|/)(package|package-lock|tsconfig[^/]*)\.json$|\.config\.[^/]+$|^web/e2e/servers\.ts$'
git fetch --quiet --depth=1 origin "$BEFORE"
changed=$(mktemp)
git diff -z --name-only --no-renames "$BEFORE" HEAD > "$changed"
if LC_ALL=C grep -qzE "$deciding" "$changed"; then no "this changes how things are built or tested"; fi

# Only a pull request from this repository, never one from a copy of it.
found=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/pulls" --jq '
  .[] | select(.merged_at != null and .merge_commit_sha == env.GITHUB_SHA
    and .base.ref == "main" and .head.repo.full_name == env.GITHUB_REPOSITORY)
  | "\(.number) \(.head.sha)"')
[[ "$found" =~ ^[0-9]+\ [0-9a-f]{40}$ ]] || no "no single pull request of this repository was merged as this commit"
read -r number head <<< "$found"

# The job "Passed" of `ci.yml` has the tested content in its name, and comes last.
name="Passed $(git rev-parse 'HEAD^{tree}')"
# Checks belong to a commit, so several runs can stand there. One from the time as a
# draft was skipped. Any other result than success says that something is wrong.
results=$(gh api "repos/$GITHUB_REPOSITORY/commits/$head/check-runs?filter=latest&per_page=100" --jq '
  if .total_count > 100 then error("too many") else .check_runs[] end
  | "\(.app.slug) \(.conclusion) \(.name)"')
for each in "$name" "Web" "Rust and dependency audit"; do
  grep -qxF "github-actions success $each" <<< "$results" ||
    no "pull request #$number has no green \"$each\""
  others=$(awk -v name="$each" '{ how = $1 " " $2; sub(/^[^ ]+ [^ ]+ /, "") }
    $0 == name && how != "github-actions success" && how != "github-actions skipped"' <<< "$results")
  [ -z "$others" ] || no "pull request #$number has a \"$each\" that is not green"
done

echo "Tested already in pull request #$number at $head, with exactly this content." |
  tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" >&2
echo true
