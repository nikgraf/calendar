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
# detached HEAD or a process running in it. Ignored files (build output,
# node_modules) go with it. Worktrees elsewhere are left to the tool that
# made them (T3 Code, Claude, Codex).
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
MAIN="$(git worktree list --porcelain | sed -n '1s/^worktree //p')"
HERE="$(git rev-parse --show-toplevel)"

# Every process's working directory, once: `lsof +D` would walk node_modules.
# lsof exits 1 when it could not read some process, which is always.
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

# Prints why the worktree stays, or nothing when it can go.
keep_reason() {
  local tree="$1" branch="$2" locked="$3" status head merged
  [ "$tree" != "$HERE" ] || { echo "this worktree"; return; }
  [ -d "$tree" ] || { echo "its folder is gone (git worktree prune)"; return; }
  [ -z "$locked" ] || { echo "locked"; return; }
  [ -n "$branch" ] || { echo "detached HEAD"; return; }
  status="$(git -C "$tree" status --porcelain)" || { echo "git status failed"; return; }
  [ -z "$status" ] || { echo "uncommitted changes"; return; }
  ! in_use "$tree" || { echo "a process runs in it"; return; }
  head="$(git -C "$tree" rev-parse HEAD)" || { echo "no commit"; return; }
  merged="$(cd "$MAIN" && gh pr list --head "$branch" --state merged --json commits \
    --jq '.[].commits[].oid')" || { echo "GitHub did not answer"; return; }
  grep -qx "$head" <<< "$merged" || echo "its last commit is in no merged PR"
}

prune() {
  local tree="$1" branch="$2" reason
  case "$tree" in "$MAIN"-*) ;; *) return 0 ;; esac
  reason="$(keep_reason "$@")"
  if [ -n "$reason" ]; then
    echo "kept     $tree: $reason"
  elif [ -n "$DRY_RUN" ]; then
    echo "would go $tree ($branch)"
  # Without --force, so git checks for changes once more.
  elif git -C "$MAIN" worktree remove "$tree"; then
    git -C "$MAIN" branch -q -D "$branch"
    echo "removed  $tree ($branch)"
  else
    echo "kept     $tree: git could not remove it"
  fi
}

TREE= BRANCH= LOCKED=
while IFS= read -r line; do
  case "$line" in
    'worktree '*) TREE="${line#worktree }" BRANCH='' LOCKED='' ;;
    'branch refs/heads/'*) BRANCH="${line#branch refs/heads/}" ;;
    locked*) LOCKED=1 ;;
    '') prune "$TREE" "$BRANCH" "$LOCKED" < /dev/null ;;
  esac
done <<< "$(git worktree list --porcelain)
"
