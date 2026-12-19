#!/usr/bin/env bash
# Net Dojo docs integrity check (adapted from the agent-context-setup template). Run: bash scripts/check-context.sh
set -u
shopt -s nullglob            # empty .agents/skills etc. must not trip the loops
cd "$(dirname "$0")/.."
fail=0
err() { echo "ERROR: $*"; fail=1; }

# Paths documented before they exist (planned work). Remove an entry when its file appears (the script asks you to).
PLANNED=()
for p in ${PLANNED[@]+"${PLANNED[@]}"}; do      # the ${..+..} form keeps an empty array safe under set -u
  [ -e "$p" ] && err "'$p' now exists: remove it from PLANNED in scripts/check-context.sh"
done
is_planned() { local q; for q in ${PLANNED[@]+"${PLANNED[@]}"}; do [ "$q" = "$1" ] && return 0; done; return 1; }
# Backticked words that look like paths but are not files here (owner/repo, git refs, product names like Node.js).
NOT_PATHS=(192.0.2.0/24 198.51.100.0/24 203.0.113.0/24 .data/ .data/bin/ .data/kubeconfig sources/ sources/a-to-z-of-networking/)   # documentation CIDR ranges; runtime files under gitignored .data/; gitignored sources/ (Q1) exists only in the main checkout
not_path() { local q; for q in ${NOT_PATHS[@]+"${NOT_PATHS[@]}"}; do [ "$q" = "$1" ] && return 0; done; return 1; }
# Folders where the docs may name a file by a shorter path; the first match counts.
SEARCH_DIRS=(. context .agents)
EXT='md|json|jsonc|sh|bash|py|ts|tsx|js|jsx|mjs|cjs|yml|yaml|toml|txt|sql|go|rs|java|kt|rb|php|css|scss|html|lock|cfg|ini|env|csv|svg|png|docx|xlsx|pdf'
# The MAP.md heading whose first ```text block is the current structure tree. Translate it together with MAP.md.
MAP_TREE_HEADING='## Current structure'

check_path() {  # check_path <doc> <path>
  local d
  is_planned "$2" || not_path "$2" && return 0
  for d in "${SEARCH_DIRS[@]}"; do [ -e "$d/$2" ] && return 0; done
  err "$1 names '$2' but it does not exist"
}

doc_paths() {  # path-like words inside `backtick spans`, including words inside commands
  grep -oE '`[^`]+`' "$1" | tr -d '`' | tr -s ' \t' '\n' | grep -E "/|\.($EXT)\$" | while IFS= read -r p; do
    case "$p" in /*|-*|http*|~*|*[\<\>\*\$\{\}=:@\(\)\'\"\|]*) continue ;; esac   # routes, flags, URLs, home, placeholders
    echo "$p"
  done | sort -u
}

map_tree_paths() {  # entries of the current-structure tree: names ending in / or with an extension, nested by indent
  sed 's/├──/   /g; s/└──/   /g; s/│/ /g; s/\xc2\xa0/ /g' MAP.md | awk -v head="$MAP_TREE_HEADING" '
    function pathlike(t) { return t ~ /\/$/ || t ~ /\.[A-Za-z0-9]+$/ }
    BEGIN { match(head, /^#+/); level = RLENGTH }
    $0 == head { want = 1; next }
    want && !inblk && match($0, /^#+ /) && RLENGTH - 1 <= level { exit }   # next section, no tree here; sub-headings stay
    want && /^```/ { if (inblk) exit; inblk = 1; next }
    !inblk { next }
    {
      match($0, /^ */); ind = RLENGTH; line = substr($0, ind + 1)
      if (line == "") next
      while (top > 0 && sind[top] >= ind) top--
      prefix = ""; for (i = 1; i <= top; i++) prefix = prefix sname[i]
      n = split(line, f, / +/); first = ""
      for (i = 1; i <= n; i++) {
        t = f[i]
        if (t ~ /[<>*{}$]/) continue           # placeholder or glob
        if (!pathlike(t)) break                # the description starts
        if (first == "") { first = t; print prefix t }
        else if (first ~ /\/$/ && t !~ /\/$/) print prefix first t   # files listed beside their folder
        else print prefix t                    # siblings
      }
      if (first ~ /\/$/) { top++; sind[top] = ind; sname[top] = first }
    }'
}

# 1. Paths named in the root docs must exist: backticked words, and the MAP.md current-structure tree.
for doc in AGENTS.md MAP.md README.md; do
  [ -f "$doc" ] || { err "missing $doc"; continue; }
  while IFS= read -r p; do check_path "$doc" "$p"; done < <(doc_paths "$doc")
done
if [ -f MAP.md ]; then
  grep -qx -- "$MAP_TREE_HEADING" MAP.md || err "MAP.md has no '$MAP_TREE_HEADING' heading (set MAP_TREE_HEADING)"
  while IFS= read -r p; do
    is_planned "$p" || not_path "$p" || [ -e "$p" ] || err "MAP.md tree lists '$p' but it does not exist"
  done < <(map_tree_paths)
fi

# 2. Adapters import AGENTS.md; .claude entries are symlinks into .agents. Delete lines for tools the project does not use.
grep -qx '@AGENTS.md' CLAUDE.md 2>/dev/null || err "CLAUDE.md must contain the line @AGENTS.md"
[ ! -f GEMINI.md ] || grep -qxE '@(\./)?AGENTS\.md' GEMINI.md || err "GEMINI.md must import AGENTS.md (@./AGENTS.md)"
for d in rules skills agents; do   # no output-styles in this repo
  [ "$(readlink ".claude/$d" 2>/dev/null)" = "../.agents/$d" ] || err ".claude/$d must be a symlink to ../.agents/$d"
  [ -d ".agents/$d" ] || err "missing .agents/$d"
done

# 3. Skills, agents, rules: valid frontmatter; name matches folder or file name; rules carry paths.
for f in .agents/skills/*/SKILL.md; do
  name=$(basename "$(dirname "$f")")
  head -1 "$f" | grep -qx -- '---' || { err "$f has no frontmatter"; continue; }
  grep -qx "name: $name" "$f" || err "$f: name must be '$name'"
  grep -q '^description: ' "$f" || err "$f has no description"
done
for f in .agents/agents/*.md; do
  name=$(basename "$f" .md)
  head -1 "$f" | grep -qx -- '---' || { err "$f has no frontmatter"; continue; }
  grep -qx "name: $name" "$f" || err "$f: name must be '$name'"
  grep -q '^description: ' "$f" || err "$f has no description"
done
for f in .agents/rules/*.md; do
  head -1 "$f" | grep -qx -- '---' || { err "$f has no frontmatter"; continue; }
  grep -q '^paths:' "$f" || err "$f has no paths"
done

# 4. Changelog (only if the project uses it): [Unreleased] exists; detail files named and sectioned per template.
if [ -f CHANGELOG.md ]; then
  grep -q '^## \[Unreleased\]' CHANGELOG.md || err "CHANGELOG.md has no [Unreleased] section"
  for f in change-log/*.md; do
    [ "$(basename "$f")" = "README.md" ] && continue
    [[ "$(basename "$f")" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}-[a-z0-9-]+\.md$ ]] || err "$f: name must be YYYY-MM-DD-HHmm-<slug>.md"
    for h in '^Ngày: ' '^Loại: ' '^## Tóm tắt' '^## File' '^## Tác động' '^## Kiểm chứng'; do   # headings of change-log/README.md
      grep -q "$h" "$f" || err "$f is missing '$h'"
    done
  done
fi

# 5. JSON config parses; approved spec and plan exist (add their paths here once the project has them).
for f in docs/specs/2026-12-15-net-dojo-design.md docs/STATUS.md; do [ -f "$f" ] || err "missing $f"; done
[ ! -f .mcp.json ] || python3 -c 'import json; json.load(open(".mcp.json"))' 2>/dev/null || err ".mcp.json is not valid JSON"

[ "$fail" -eq 0 ] && echo "OK: context scaffolding valid"
exit "$fail"
