# AGENTS.md

Net Dojo: a local web app where one person learns networking from zero up to DevOps level. Practice runs on a real sandbox (network namespaces inside a Docker container, Docker-in-Docker, a kind cluster), labs are graded with Check/Reset, and the course ends with a timed incident exam. Single user, local only, no login.

Priorities in order: never touch the host network or any resource the app did not create; grading is correct (passes only when the work is done); lesson content is correct and current; speed.

Status: phase 4 stages A-C built (labs for modules 0-12, mock exam, dind, kind cluster, workstation); stage C is in final review before merging to `main`. Stage D (theory tab and module theory pages) has an approved spec, `docs/specs/2026-12-19-stage-d-theory.md`. Approved design: `docs/specs/2026-12-15-net-dojo-design.md`. Progress and pending approvals: `docs/STATUS.md`. Read `MAP.md` first.

## Commands

- Docs check: `bash scripts/check-context.sh` (run after editing docs, skills, rules, agents).
- Spec shape: `~/.agents/bin/spec-lint --root .` (also part of `scripts/verify.sh fast`).
- Install: `npm ci` (Node.js 24). It also sets `core.hooksPath` to `.githooks`, whose pre-commit hook runs gitleaks on staged changes; gitleaks must be installed.
- Run: `npm run dev` (API 127.0.0.1:4100, web 127.0.0.1:5273). Build: `npm run build`.
- Tests: `npm test` (unit, all workspaces), `npx vitest related --run <files>` (unit tests of some files), `npm run test:int` (after `npm run build`; runs the built API).
  - Filter lab harness by module: `NET_DOJO_HARNESS_MODULE=1 npm run test:int -- labs`.
- e2e: `npm run test:e2e` (Playwright, fake API, no Docker; builds shared and web first). Browser once per machine: `npx playwright install chromium-headless-shell`.
- Typecheck and lint: `npm run typecheck`, `npm run lint`.
- Verify by tier, exactly in this form (other forms do not count as receipts): `~/.agents/bin/verify-receipt run <tier> -- bash scripts/verify.sh <tier>`.
  - `fast`: context check, spec lint, typecheck, lint. Run after edits.
  - `changed`: fast plus unit tests related to files changed since the merge base with `main` (all unit tests when a config file changed).
  - `full`: fast plus all unit tests, build, integration tests and e2e. Required before reporting a unit of work done.

## Invariants

These bind all code written here. Violating one is a safety or correctness bug. Each becomes a test when the code that it governs lands.

- The app never changes routes, firewall rules (nftables/iptables), DNS or interfaces of the host. Only Docker creates bridges and rules, and only for the app's own containers.
- The app creates and deletes only containers, volumes, networks and kind clusters whose names it generated with the `net-dojo-` prefix. Anything else, including `kube-dojo-*`, is never touched.
- The network sandbox never runs with `--network host`, never mounts the Docker socket, mounts no host directory, and runs `--read-only` with `noexec` tmpfs for writable paths (D9). The API calls sandbox binaries by absolute path.
- Kind and the workstation use the Docker network `net-dojo-kind` (`KIND_EXPERIMENTAL_DOCKER_NETWORK`), never the shared `kind` network (D7). `kind create` and `kind delete` use `--kubeconfig .data/kubeconfig`; kubectl runs only inside `net-dojo-workstation` with the read-only mount `/etc/net-dojo/kubeconfig` (C-D7 in `docs/ARCHITECTURE.md`); `~/.kube/config` is never read or written.
- Cleanup inside dind runs only as `docker exec net-dojo-dind docker ...`. The host runner never calls `prune` and deletes only exact `net-dojo-*` names.
- Only `net-dojo-dind` and the kind-created `net-dojo-k8s-*` nodes may run privileged (D8). The network sandbox runs with `--cap-drop ALL` plus exactly the capability list of decision D12 in `docs/ARCHITECTURE.md` (it includes `NET_ADMIN` and `SYS_ADMIN`, D1), `no-new-privileges` and `apparmor=unconfined`.
- Learner shells and node checks enter a node only through `node-shell`: it drops `SYS_ADMIN` and other dangerous capabilities and makes only `/proc/sys/net` writable. No learner shell keeps `SYS_ADMIN`. Never remount all of `/proc/sys` rw.
- Never use `ip netns exec` and never create `/etc/netns`: it binds learner-writable files over `/etc` before caps drop (D11). Enter a node with `nsenter --net=/run/netns/<node>` or `ip -n`. Start lab services, set node sysctls and write files under `/srv/lab/<node>/` only through `node-shell` (`/proc/sys` is read-only in the container). Node names never start with `sw-`.
- Kind nodes get no interactive shell, only fixed read-only views.
- Host processes are started with an argv array, never a shell or a shell string. In app code only `apps/api/src/tools/exec.ts` may start them (`spawn`, env allow-list, `run` timeout); ESLint bans `child_process` and its known back doors elsewhere in `apps/api/src`; that lint is a guardrail against careless code, not a security boundary, so process-execution changes still need a `sandbox-isolation-reviewer` pass. Tests and scripts use `execFile` or `spawn` with argv. Commands from lab files run only inside the sandbox, dind or kind, never on the host.
- Terminal and checks enter containers through `docker exec` called by the API. The learner never gets the Docker socket.
- API and web bind `127.0.0.1` only and check Host and Origin. Lab ids, node names and other request values pass an allow-list regex, otherwise 400.
- Checks are declarative data from a fixed set of types (design 7.4). No script from a request.
- Every lab has a reference solution, and an integration test proves: Check fails before the work, passes after the solution, and Reset restores the start state. An incident lab also proves the fault reproduces at start.
- Labs run offline after the first image pull. No check depends on the real Internet.

## Traps

- The source course `sources/a-to-z-of-networking/` contains errors and outdated advice (TCP sending one packet per ACK, iptables mode called "stateless", Weave, ingress-nginx as "most popular"). Never copy text from it without checking against an official source. See `context/source-a-to-z.md`.
- That source states MIT only in its README. There is no LICENSE file and the upstream URL and author are unknown. Attribution is an open decision; do not publish reused text until it is settled.
- Copy from Kube Dojo commit `ce7085b` only (D6), not from its working tree. See `context/kube-dojo-reuse.md`.
- Kube Dojo may run on the same machine: it uses ports 4000/5173 and names `kube-dojo-*`. Net Dojo uses 4100/5273 (D4) and only `net-dojo-*` names.
- Spike S1 (`livrables/reports/2026-12-15-spikes-s1-s3.md`): `ip netns add` in a container needs `SYS_ADMIN` and AppArmor unconfined. A writable `/proc/sys` lets root write host-global sysctls without any capability.
- On this kernel a new network namespace starts with `ip_forward=1`. A lab that teaches forwarding must set it to 0 at setup.
- The first WireGuard interface makes the host kernel load the `wireguard` module.
- Lab setup and solutions make the host kernel load modules on first use (spike S4). Only `wireguard` is accepted (decision D-B1, stage B plan). Labs never use `tc ... netem` (`sch_netem`) or nft `log` (`nft_log`, `nf_log_syslog`, `nfnetlink_log`): make timeouts with an nft `drop` rule and observe packets with `counter` or `nft monitor trace`. nft `log` output from a child netns is not visible anyway (`nf_log_all_netns=0`).
- Host interface lists change when other containers on the machine start or stop. Compare host state only after filtering interfaces of other containers.
- Docker 29 uses the containerd image store, so `kind load docker-image` can fail. Kube Dojo falls back to pulling images directly.
- Addresses in topologies use 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 and 2001:db8::/32 for the fake Internet, and a private 10.x range for internal networks, so they never clash with the host LAN or VPN.

## Where to look

- `MAP.md`: map and "work X -> open Y".
- `context/`: distilled knowledge; open one file when needed. Unsettled items: `context/open-decisions.md`.
- `docs/specs/`, `docs/plans/`: binding only when `Status: approved`. `livrables/`: drafts and review reports.
- `.agents/`: rules, skills, reviewer agents, workflows, `agent-memory/`. `.claude/` holds only symlinks; edit in `.agents/`.
- `WORKTREE.md`: read before running several agents in parallel.
- `sources/`: raw material, read-only. Never edit it.

## Process

Coding style, workflow, verification and review follow the user's global rules (`~/.agents/AGENTS.md`). This repo adds:

- Lessons and lab content: each lesson cites the official pages it used (iproute2 man pages, nftables wiki, WireGuard docs, kubernetes.io, RFCs) and gets a `lab-content-reviewer` pass before merge.
- Changes to the sandbox, process execution, terminal or container lifecycle get a `sandbox-isolation-reviewer` pass.
- Changelog: meaningful changes (feature, lab schema, check types, invariant, agent configuration) add `change-log/YYYY-MM-DD-HHmm-<slug>.md` and one line under `[Unreleased]` in `CHANGELOG.md`. Template: `change-log/README.md`.
- Language: documents for people and lessons in Vietnamese; UI labels in English; commands, identifiers and agent instruction files in English.
- The human decides specs, acceptance criteria and every external action (push, merge, publishing reused content).
