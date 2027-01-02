#!/usr/bin/env bash
# Removes the sibling worktrees (`../calendar-<slug>`) whose pull request is
# merged, and their local branches (.agents/skills/ship-pr/SKILL.md, step 1):
#
#   scripts/prune-worktrees.sh            # remove them
#   scripts/prune-worktrees.sh --dry-run  # only say what would go
#
# A worktree goes only when its last commit is part of a merged PR of its
# branch: Nik squash-merges, so git alone cannot tell. It stays, with the
# reason printed, when it has uncommitted or untracked files, a lock, a
# detached HEAD, another worktree or a process in it, or an ignored file
# nobody can build again (bench reports and training runs, credentials the
# main checkout lacks). Every other ignored file goes with it. Worktrees
# elsewhere are left to the tool that made them (T3 Code, Claude, Codex).
set -euo pipefail

DRY_RUN=
case "${1:-}" in
  '') ;;
  --dry-run) DRY_RUN=1 ;;
  *)
    echo "usage: scripts/prune-worktrees.sh [--dry-run]" >&2
    exit 2
    ;;
esac

# The main checkout is the first entry, whichever worktree this runs in.
WORKTREES="$(git worktree list --porcelain)"
MAIN="$(sed -n '1s/^worktree //p' <<< "$WORKTREES")"
SIBLING="$(dirname "$MAIN")/calendar-"
HERE="$(git rev-parse --show-toplevel)"

# Every process's working directory, once: `lsof +D` would walk node_modules.
# lsof may exit 1 and still list what it could read.
CWDS="$(lsof -a -d cwd -Fn 2> /dev/null | sed -n 's/^n//p' || true)"
if [ -z "$CWDS" ]; then
  echo "cannot list the running processes (lsof), so nothing is removed" >&2
  exit 1
fi

in_use() {
  while IFS= read -r cwd; do
    case "$cwd/" in "$1"/*) return 0 ;; esac
  done <<< "$CWDS"
  return 1
}

# Prints the first such file whose content the main checkout lacks.
precious() {
  local found file
  for found in "$1"/output/bench "$1"/google-live.local.json \
    "$1"/google-live.production.local.json \
    "$1"/apps/desktop/google-oauth.json "$1"/apps/desktop/google-oauth.local.json \
    "$1"/.env* "$1"/apps/*/.env*; do
    [ -e "$found" ] || continue
    while IFS= read -r file; do
      file="${file#"$1"/}"
      if ! cmp -s "$1/$file" "$MAIN/$file"; then
        echo "$file"
        return
      fi
    done < <(find "$found" ! -type d)
  done
}

# Prints why the worktree stays, or nothing when it can go.
keep_reason() {
  local tree="$1" branch="$2" locked="$3" status file head merged
  [ "$tree" != "$HERE" ] || { echo "this worktree"; return; }
  [ -d "$tree" ] || { echo "its folder is gone (git worktree prune)"; return; }
  [ -z "$locked" ] || { echo "locked"; return; }
  [ -n "$branch" ] || { echo "detached HEAD"; return; }
  status="$(git -C "$tree" status --porcelain)" || { echo "git status failed"; return; }
  [ -z "$status" ] || { echo "uncommitted changes"; return; }
  ! grep -qF "worktree $tree/" <<< "$WORKTREES" || { echo "holds another worktree"; return; }
  file="$(precious "$tree")"
  [ -z "$file" ] || { echo "holds $file"; return; }
  ! in_use "$tree" || { echo "a process runs in it"; return; }
  head="$(git -C "$tree" rev-parse HEAD)" || { echo "no commit"; return; }
  merged="$(cd "$MAIN" && gh pr list --head "$branch" --state merged \
    --json commits,headRefOid --jq '.[] | .headRefOid, .commits[].oid')" || { echo "GitHub did not answer"; return; }
  grep -qx "$head" <<< "$merged" || echo "its last commit is in no merged PR"
}

prune() {
  local tree="$1" branch="$2" reason
  case "$tree" in
    "$SIBLING"*/*) return 0 ;;
    "$SIBLING"*) ;;
    *) return 0 ;;
  esac
  reason="$(keep_reason "$@")"
  if [ -n "$reason" ]; then
    echo "kept     $tree: $reason"
  elif [ -n "$DRY_RUN" ]; then
    echo "would go $tree ($branch)"
  # Without --force, so git checks for changes once more.
  elif git -C "$MAIN" worktree remove "$tree"; then
    git -C "$MAIN" branch -q -D "$branch"
    echo "removed  $tree ($branch)"
  # A removal that fails partway still makes git forget the worktree.
  elif git -C "$MAIN" worktree list --porcelain | grep -qxF "worktree $tree"; then
    echo "kept     $tree: git could not remove it"
  else
    echo "LEFT OVER $tree: git no longer lists it, delete the folder and the branch $branch by hand" >&2
    FAILED=1
  fi
}

FAILED=0
TREE= BRANCH= LOCKED=
while IFS= read -r line; do
  case "$line" in
    'worktree '*) TREE="${line#worktree }" BRANCH='' LOCKED='' ;;
    'branch refs/heads/'*) BRANCH="${line#branch refs/heads/}" ;;
    locked*) LOCKED=1 ;;
    '') prune "$TREE" "$BRANCH" "$LOCKED" < /dev/null ;;
  esac
done <<< "$WORKTREES
"
exit "$FAILED"
