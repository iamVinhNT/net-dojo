# MAP.md

Net Dojo map. Rules for agents are in `AGENTS.md`; this file only says what is where.

## Current structure

```text
AGENTS.md  CLAUDE.md  GEMINI.md   Rules for every agent; CLAUDE.md and GEMINI.md only import AGENTS.md
MAP.md                    This file
README.md                 For humans (Vietnamese)
PRODUCT.md                Product context for UI work (impeccable); source of truth for users, purpose, language
DESIGN.md                 Brand tokens and rules (Bạch Kim Hoàng Thổ), layout, components and the Net Dojo brand mark
package.json  package-lock.json  npm workspaces; scripts dev, build, typecheck, lint, test, test:int
tsconfig.base.json  vitest.config.ts  eslint.config.mjs  Shared TS settings, unit test projects, lint (bans shell execution)
.env.example              Optional variables only; no secrets
.githooks/                pre-commit: gitleaks on staged changes (core.hooksPath set by npm prepare)
packages/
  shared/                 zod schemas shared by API and web: ids.ts (allow-lists), api.ts (errors, health), lab.ts (lab, topology, steps, 5 check types), labs-api.ts, progress-api.ts, terminal-api.ts, curriculum.ts
apps/
  api/                    Fastify API, 127.0.0.1:4100: src/server/ (guards, errors), src/routes/ (registry, health, preflight, env, jobs, labs, topology, terminal, progress, mocks, exam),
                          src/main.ts, src/tools/ (exec.ts — the only process starter; installer, resolver, schema for kind/kubectl/ttyd),
                          src/docker/ (runner, exact-name guard), src/env/ (sandbox, sandbox-image, egress-filter, ttyd, dind, k8s, workstation, gateway),
                          src/jobs/ (background jobs + SSE), src/labs/ (loader, evaluator, jsonpath, runtime, topology),
                          src/terminal/, src/progress/, src/exam/, src/curriculum/, src/preflight/, src/config/paths.ts (.data),
                          src/cli/ (sandbox-build, labs-validate, curriculum-coverage)
  web/                    React + Vite on 127.0.0.1:5273, Tailwind brand tokens in src/index.css, TanStack Query;
                          pages: Environment (with JobProgressPanel), Labs, LabDetail, Path, Exam, Result;
                          components: terminal/ (NodeTerminalPanel, KindNodeViewPanel), topology/, lab/, layout/, ui/
tests/
  unit/                   Repo-level unit tests (ESLint shell ban & process call args, pre-commit hook)
  int/                    Integration tests against the built API and real Docker/dind/kind (helpers/sandbox.ts; NET_DOJO_SKIP_DOCKER_TESTS=1 skips Docker)
  e2e/                    Playwright e2e tests against fake API
images/
  sandbox/                Sandbox image: Dockerfile (pinned digest), node-shell + node-shell-stage2, ttyd.sha256
  workstation/            Workstation image (non-root kubectl + Envoy Gateway install manifest pinned by sha256)
labs/                     38 labs across m00-m12 (lab.yaml, lesson.md, solution.yaml) + mock/ (net-mock-1)
curriculum/               net-devops.yaml (13 modules, competency ids)
versions/
  tools.lock.json         kind, kubectl, ttyd pinned by sha256 (C-D4)
  images.lock.json        Images pinned by digest for dind, kind nodes and labs of modules 11-12; Envoy Gateway install.yaml sha256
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
  specs/                  2026-12-15-net-dojo-design.md, 2026-12-17-phase4-stage-c.md (approved)
  plans/                  2026-12-15-phase3-skeleton.md (done), 2026-12-16-phase4-stage-a.md, 2026-12-16-phase4-stage-b.md, 2026-12-17-phase4-stage-c.md (T17 in review)
livrables/                Agent drafts and reviews awaiting approval
  README.md  reviews/  reports/
.agents/
  agents/                 sandbox-isolation-reviewer.md  lab-content-reviewer.md
  workflows/              feature.md  bugfix.md
  agent-memory/           README.md  lessons.md
  rules/  skills/         Empty until code lands
.claude/                  Symlinks to .agents/{rules,skills,agents}
scripts/                  check-context.sh  verify.sh (fast, changed, full)
```

## Not yet (per roadmap in docs/STATUS.md)

`.data/` is created at runtime (gitignored: kubeconfig, installed binaries in `.data/bin/`, progress). No remaining planned top-level directories for phase 4.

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
