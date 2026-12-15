# Product

Version 1 · 2026-12-15 23:46 (+07)

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Fixed by `docs/ARCHITECTURE.md` (approved 2026-12-15): React, Vite, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query (server state), Zustand (UI state only), xterm.js. Same stack as Kube Dojo; no second UI library.

## Users

One person: the owner, learning alone on their own Linux machine with Docker. They start at zero in networking and want deep networking skill for DevOps work. No other audience: no multi-user, no auth, no hosted mode (design non-goals). Confirmed by the user 2026-12-15.

## Product Purpose

Net Dojo is a local web app that takes that person from zero to understanding the network under Docker and Kubernetes, then hands over to Kube Dojo for CKA/CKAD-level work. It runs labs on real Linux networking (network namespaces, bridges, nftables, WireGuard, Docker-in-Docker, a kind cluster), gives a browser terminal per lab node, a topology view, server-side Check and Reset, and a timed incident exam. Success: every module 0–12 completed in the app and at least 70% on the incident exam (60 minutes, 8 incidents) (PRD outcomes).

## Positioning

The network is real, not simulated, and it runs on the learner's own machine without touching the host network. Every lab is graded by declarative checks (reachability, DNS answer, route path, HTTP result, command output), has a reference solution, and is proven by tests to fail when not done and pass when done. Each topic is taught twice: first build it to understand it, then fix a planted fault.

## Operating Context

- Started with one command, opened at `127.0.0.1:5273`; API on `127.0.0.1:4100` only, so it can run next to Kube Dojo (4000/5173).
- Used on a laptop with one screen, in sessions of 30–60 minutes (user, 2026-12-15). Lesson, terminal and topology must work together within one laptop viewport.
- Typical session: open a lab on the Path, read the lesson, start the sandbox (under 10 s), pick a node, work in its terminal, look at the topology, press Check, take hints when stuck, Reset to retry.
- Incident exam: 8 faults live at once in one sandbox, 60 minutes, server-side timer and lock; hints and solutions are locked during the exam.
- Module 11 uses a Docker-in-Docker container; module 12 uses a kind cluster whose nodes have read-only views, not shells.

## Capabilities and Constraints

- Pages: Environment, Labs, LabDetail, Terminal, Topology, Path, Exam, Result (`docs/ARCHITECTURE.md`).
- The learner changes the lab network only through their own terminal commands; the UI never hides a command behind a button. App actions are limited to environment lifecycle and lab setup, reset, check and solution.
- Learner shells run without `SYS_ADMIN`: a shell cannot hop to another node; the node picker opens a new session instead. Module 2 labs marked `learner.sysAdmin` keep it and the LabDetail page says so.
- Language (user, 2026-12-15): UI labels, buttons and messages in English, matching command terms and output. Lessons in Vietnamese. Incident exam task text in Vietnamese. Commands and output stay as they are.
- Lesson markdown is sanitised; no remote images; the app works offline after the first image pull.
- Desktop first at 1280 px, still usable at 375 px.

## Brand Commitments

- Personal brand "Bạch Kim Hoàng Thổ" (the owner asked to use `/personal-brand`; PRD AC32). Kube Dojo already applies it; Net Dojo follows the same brand. DESIGN.md is not written yet (phase 3).
- Name: "Net Dojo".

## Evidence on Hand

- Design: `docs/specs/2026-12-15-net-dojo-design.md`. Requirements and 35 acceptance criteria: `docs/PRD.md`. Architecture: `docs/ARCHITECTURE.md`.
- Source curriculum (MIT stated in its README, upstream unknown): `sources/a-to-z-of-networking/`; assessment in `context/source-a-to-z.md`.
- Spike results: `livrables/reports/2026-12-15-spikes-s1-s3.md`.
- No labs, lessons, users, pass rates or benchmarks exist yet. Do not invent them.

## Product Principles

1. Never touch the host: every lab lives in the sandbox, and every destructive action names exactly what it removes and asks first.
2. Grading is the truth: a pass means the network really behaves as asked; the UI shows each check's result, never a vague score.
3. See the packet: topology, routes and captures are shown as they are, so the learner reasons from evidence, not from the UI.
4. A beginner can recover alone: every error says what happened and what to do next, and Reset is always reachable.

## Accessibility & Inclusion

WCAG 2.2 AA (PRD AC31): visible focus, labelled controls, AA contrast, `prefers-reduced-motion` respected, empty/loading/error states on every page, terminal usable by keyboard only with a way to leave it, layouts at 1280 px and 375 px.
