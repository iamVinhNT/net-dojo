# MAP.md

Net Dojo map. Rules for agents are in `AGENTS.md`; this file only says what is where.

## Current structure

```text
AGENTS.md  CLAUDE.md  GEMINI.md   Rules for every agent; CLAUDE.md and GEMINI.md only import AGENTS.md
MAP.md                    This file
README.md                 For humans (Vietnamese)
PRODUCT.md                Product context for UI work (impeccable); source of truth for users, purpose, language
CHANGELOG.md              Summary of changes ([Unreleased])
change-log/               Detail per change: YYYY-MM-DD-HHmm-<slug>.md; README.md holds the template
WORKTREE.md               Rules for parallel agents
.gitignore
sources/                  Raw material, read-only
  a-to-z-of-networking/   Source course, 11 modules (copied 2026-12-15 from ~/Downloads)
context/                  Distilled knowledge, does not repeat the design
  source-a-to-z.md        What the source covers, its errors, what to reuse
  kube-dojo-reuse.md      What to copy from Kube Dojo, from where, what to drop
  open-decisions.md       Undecided and unverified items
docs/
  STATUS.md               Roadmap phase, evidence, pending approvals
  PRD.md                  Requirements, acceptance criteria AC1-AC35
  ARCHITECTURE.md         Components, sandbox config, data, API contracts, decisions D1-D6
  specs/                  2026-12-15-net-dojo-design.md (approved design)
  plans/                  Empty until phase 4
livrables/                Agent drafts and reviews awaiting approval
  README.md  reviews/  reports/
.agents/
  agents/                 sandbox-isolation-reviewer.md  lab-content-reviewer.md
  workflows/              feature.md  bugfix.md
  agent-memory/           README.md  lessons.md
  rules/  skills/         Empty until code lands
.claude/                  Symlinks to .agents/{rules,skills,agents}
scripts/                  check-context.sh  verify.sh
```

## Not yet (per roadmap in docs/STATUS.md)

Does not exist; do not assume. Names come from the design and may change in the architecture phase.

```text
package.json              Phase 3: npm workspaces skeleton copied from Kube Dojo
apps/api/  apps/web/      Phase 3-4: API (Fastify) and web (React, Vite)
packages/shared/          Phase 3-4: zod schemas (lab, topology, checks, API)
images/sandbox/           Phase 4: pinned sandbox image (iproute2, nftables, tcpdump, ...)
labs/                     Phase 4: labs per module (lab.yaml, lesson.md, solution)
curriculum/net-devops.yaml  Phase 4: modules and competency ids
DESIGN.md                 Phase 2-3: brand design system copied from Kube Dojo
.data/                    Runtime data, gitignored
```

## Work X -> open Y

| Job | Open |
|---|---|
| Understand the goal, scope, sandbox and curriculum | `docs/specs/2026-12-15-net-dojo-design.md` |
| Know the current phase and what waits for approval | `docs/STATUS.md` |
| Know what must be true when done (AC ids) | `docs/PRD.md` |
| Know how it is built: sandbox config, lab schema, routes, error codes | `docs/ARCHITECTURE.md` |
| Reuse or check text from the source course | `context/source-a-to-z.md` |
| Copy code or patterns from Kube Dojo | `context/kube-dojo-reuse.md` |
| Unsure how, or two sources conflict | `context/open-decisions.md` |
| Review sandbox, exec, terminal or container lifecycle | agent `sandbox-isolation-reviewer` |
| Review a lesson or lab | agent `lab-content-reviewer` |
| Do a feature or fix a bug | `.agents/workflows/feature.md`, `.agents/workflows/bugfix.md` |
| Design or change UI | `PRODUCT.md`, then the `impeccable` skill |
| Run several agents at once | `WORKTREE.md` |
| Save a draft or review report | `livrables/README.md` |
| Record a change | `change-log/README.md` |
| Propose a lesson | `.agents/agent-memory/README.md` |
