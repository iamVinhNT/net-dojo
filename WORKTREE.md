# WORKTREE.md

Rules for running several agents in parallel on Net Dojo. Run parallel agents only when the user agrees.

## General rules

- One worktree = one branch = one task = one writing agent.
- Each agent gets a brief: task, acceptance criteria (spec path and AC ids), write scope (paths), verify command.
- No edits outside the write scope. A change needed outside it goes back to the lead.
- The writer never reviews its own code. One lead merges. No push without the user's permission.
- Copy gitignored files a new worktree needs (none yet; `.worktreeinclude` lists them once `.data/` setup exists).

## Shared resources (one owner each)

| Resource | Owner | Rule |
|---|---|---|
| Containers, volumes, networks `net-dojo-*`, kind cluster `net-dojo-k8s` | Lead | Integration tests use their own prefix and a `flock` lock per run, as Kube Dojo does |
| API and web ports | Lead | Each worktree that runs the app uses its own port pair |
| `.data/` | Each worktree its own | Never share a data directory between worktrees |
| `package-lock.json`, root `package.json`, `tsconfig` | Lead | Workers ask; they do not add dependencies |
| `packages/shared` schemas (lab, topology, checks) | Lead | Contract changes merge first, then dependents rebase |
| `AGENTS.md`, `MAP.md`, `CHANGELOG.md`, `docs/` | Lead | Workers propose text in their report |

## Merge order

Shared schemas and sandbox runtime first, then API, then web and labs. Rebase on main before review.

## Conflicts

Stop and report to the lead. Never resolve a conflict by dropping another agent's change.

## Cleanup

After merge: remove the worktree and branch, delete containers and volumes with the worktree's test prefix, release its lock file.
