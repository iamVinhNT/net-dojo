---
name: Net Dojo
description: Local practice console for learning networking from zero to DevOps on a real sandbox, styled in the personal brand "Bạch Kim Hoàng Thổ"
colors:
  pearl: "#F4F2ED"
  paper: "#FBFAF7"
  sand: "#E6D9BC"
  silver: "#C9C8C3"
  graphite: "#2A2B2E"
  ink: "#1E1F21"
  fg-dark: "#EDEBE5"
  surface-alt-dark: "#33302A"
  gold: "#C49A45"
  gold-light: "#D9B466"
  bronze: "#86621F"
  earth: "#5C4631"
  muted: "#5E5D59"
  muted-dark: "#A8A69F"
  line: "#D9D7D0"
  line-dark: "#3A3B3F"
  input-light: "#85837C"
  input-dark: "#77766F"
  success: "#3F6B4A"
  success-dark: "#7FB08B"
  warning: "#8A5A12"
  warning-dark: "#E0A84A"
  danger: "#A33A2E"
  danger-dark: "#E07A6C"
typography:
  page-title:
    fontFamily: "Bricolage Grotesque Variable, Be Vietnam Pro, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Be Vietnam Pro, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
  body:
    fontFamily: "Be Vietnam Pro, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "Be Vietnam Pro, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
  mono:
    fontFamily: "JetBrains Mono Variable, ui-monospace, Menlo, DejaVu Sans Mono, monospace"
    fontSize: "0.75rem"
rounded:
  sm: "4px"
  md: "4px"
  lg: "6px"
  xl: "8px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.graphite}"
    textColor: "{colors.pearl}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "32px"
  button-outline:
    backgroundColor: "{colors.pearl}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "32px"
  button-destructive:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.pearl}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
    height: "32px"
  badge-status:
    rounded: "{rounded.full}"
    padding: "2px 8px"
    typography: "{typography.label}"
  card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.lg}"
  nav-item-active:
    backgroundColor: "{colors.sand}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  brand-mark:
    backgroundColor: "{colors.graphite}"
    textColor: "{colors.gold}"
    size: "28px"
---

# Design System: Net Dojo

Version 2 · 2026-12-16 (+07) · Layout, components and the Net Dojo brand mark for stage A (Environment, Labs, lab page, Terminal, Topology, Path), shaped with `impeccable` (plan `docs/plans/2026-12-16-phase4-stage-a.md` Task 10). User decisions 2026-12-16: brand mark of three linked nodes tied with a belt; Topology as a tab beside Terminal on the lab page; lab toolbar buttons carry icon and text. Approved by the user 2026-12-16. Earlier: v1 2026-12-15 (+07) · Copied from Kube Dojo `DESIGN.md` v14 at commit `ce7085b` (D6): tokens, colours, type, elevation, shapes and rules of the brand "Bạch Kim Hoàng Thổ". `apps/web/src/index.css` holds the same tokens.

## Colors

Pearl and graphite carry the page; sand warms active and in-progress states; gold, bronze and light gold are the Thổ accents.

### Theme roles (`apps/web/src/index.css`)
- **Background**: pearl (`#F4F2ED`, light) / ink (`#1E1F21`, dark).
- **Foreground / Card foreground**: graphite (`#2A2B2E`, light) / `#EDEBE5` (dark).
- **Card / Popover**: paper (`#FBFAF7`, light) / graphite (`#2A2B2E`, dark).
- **Primary (buttons) / Primary foreground**: graphite on pearl (light) / `#EDEBE5` on graphite (dark).
- **Accent (hover, active nav, current row, in-progress state) / Accent foreground**: sand (`#E6D9BC`) with graphite (light) / `#33302A` with `#EDEBE5` (dark).
- **Muted / Secondary** (chips, tab lists, code headers): `#D9D7D0` (light) / `#3A3B3F` (dark); muted text `#5E5D59` / `#A8A69F`.
- **Border / Input**: `#D9D7D0` / `#85837C` (light) and `#3A3B3F` / `#77766F` (dark).
- **Ring (focus outline)** and **Link** (`--link`, `text-link`): antique bronze (`#86621F`, light) / light gold (`#D9B466`, dark).
- **Earth Gold** (`--gold`, `#C49A45`): fill/border only (brand mark, selected card border, low-alpha placeholder tint); never body text on a light ground.
- **Destructive / Danger**: `#A33A2E` with pearl foreground (light) / `#E07A6C` with graphite foreground (dark).
- **Semantic tokens**: `success` (`#3F6B4A` / `#7FB08B`), `warning` (`#8A5A12` / `#E0A84A`, with `--warning-foreground` pearl / graphite for solid warning actions), `danger` (`#A33A2E` / `#E07A6C`).

### Status, console and terminal colours
- Every status colour pair gets a contrast unit test in both themes (4.5:1 text, 3:1 icons and outlines).
- In-progress states (lab in progress, environment creating) use the sand `accent` surface with `accent-foreground`; completed/ready uses `success`, "with help"/warning uses `warning`, failed/error uses `danger`.
- Console surfaces (command output, logs, command block, job progress) stay dark in both themes via `--console*` tokens: graphite (`#2A2B2E`) in light, ink (`#1E1F21`) in dark; text pearl (`#F4F2ED`) and silver (`#C9C8C3`); semantic highlights use the dark-ground tokens (`#7FB08B`, `#E07A6C`).
- Terminal (`apps/web/src/components/terminal/theme.ts`): paper/graphite/bronze/silver in light mode, ink/`#EDEBE5`/light-gold/earth in dark mode; ANSI red, green and yellow map to the brand `danger`, `success` and `warning` tokens (with lighter dark-mode bright variants). **Recorded exception (ANSI output):** ANSI blue, magenta and cyan retain distinct hues because they represent program output (`ls`, `vim`, diff), not brand surfaces; every ANSI colour still meets 4.5:1 against its terminal background (enforced by `apps/web/test/terminal-theme-contrast.test.ts`).

### Named Rules
**The Ten Percent Gold Rule.** Gold, bronze and light gold together cover at most 10% of any view — limited to the brand mark, focus outline, links and the selected card border.

**The Gold Is Not Ink Rule.** Earth gold `#C49A45` is a fill/border only, never text on a light ground; readable gold text is bronze (`#86621F`) in light mode and light gold (`#D9B466`) in dark mode (`text-link`).

**The No Fire & Warm Neutral Rule.** No red, orange, pink or purple outside `danger` (errors) and the recorded ANSI terminal exception; no `#FFFFFF`, `#000000` or neutral grey.

**The Tested Pair Rule.** Every coloured text or icon ships as a theme token or status pair with a contrast test. No raw Tailwind palette class (`red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone`-N) and no `text-white`, `bg-white`, `bg-black` or `text-black` anywhere in `apps/web/src` outside `components/terminal/theme.ts` (enforced by unit test).

## Typography

**Display Font:** Bricolage Grotesque Variable (`font-display`, fallback Be Vietnam Pro, system-ui) — page titles (`h1`) and the "Net Dojo" wordmark.
**Body Font:** Be Vietnam Pro (`font-sans`, weights 400, 500, 600, 700; fallback system-ui) — UI, labels and Vietnamese lessons.
**Label/Mono Font:** JetBrains Mono Variable (`font-mono`, fallback `ui-monospace`, Menlo, DejaVu Sans Mono; never Courier) — commands, resource names, versions, YAML, logs, xterm terminal.

All three are self-hosted via `@fontsource` 5.3.0 packages with the Vietnamese subset (no external font requests).

**Character:** A grotesk display with crisp ink-trap character on titles, a clean Vietnamese-first body face for dense UI and lessons, and JetBrains Mono for anything typed or copied.

### Hierarchy
App density stays compact (14 px UI, 12 px floor, no uppercase eyebrow labels):
- **Page title** (`font-display`, 600, 1.5rem, `-0.02em`): one per page, in `PageHeader` or the lab title block.
- **Title** (`font-sans`, 600, 1rem): section headings such as Learning Objectives, Terminal.
- **Body** (`font-sans`, 400, 0.875rem, 1.625): lessons, descriptions, dialog copy.
- **Label** (`font-sans`, 500, 0.75rem): table cells, badges, buttons in dense rows, helper text. The floor.
- **Mono** (`font-mono`, 0.75rem): commands, resource names, versions, logs (`tabular-nums` in tables and timers).

### Named Rules
**The Diacritic Room Rule.** Never set Vietnamese display headings with `line-height` below 1.05 or `letter-spacing` tighter than `-0.02em` (`--tracking-tight: -0.02em`), so stacked Vietnamese diacritics (ế, ỗ, ặ) never collide.

**The Typeable Is Mono Rule.** Anything the learner might type or copy is set in JetBrains Mono.

**The 12 px Floor Rule.** No `text-[10px]` or `text-[11px]` in pages or components.

## Layout

The app is an Operate surface: one learner keeps it open beside the work. Structure comes from Kube Dojo `ce7085b` (same shadcn `Sidebar`/`Sheet` shell, `PageHeader`, padding); only what differs is written here.

- **App shell.** From 1024 px no header: a full-height sidebar, 224 px (64 px collapsed, Zustand `sidebarCollapsed`), with the brand row (56 px), navigation and a footer. Below 1024 px a sticky 48 px top bar (menu, brand, environment state) and the `Sheet` drawer (focus on Close when opened, focus trapped, Escape closes and returns focus to the menu button).
- **Sidebar footer: environment state** instead of Kube Dojo's cluster version. One row: a state dot and "Sandbox · Running" (links to `/environment`), then the theme toggle and the collapse toggle. Dot: `success` Running, `warning` Starting, Resetting or Deleting, `danger` Failed or API not answering, `muted-foreground` Not created or Checking. The words always sit next to the dot (collapsed: tooltip, also on keyboard focus); accessible name "Sandbox · Running". The shell reads the environment query every 15 s while the tab is visible.
- **Navigation**, lucide icons: Environment (`Server`), Labs (`FlaskConical`), Terminal (`SquareTerminal`), Topology (`Network`), Path (`Route`), and from stage B Exam (`Timer`). Only built pages are listed. While an exam runs the Exam item reads "Exam · 42:10" (time left in mono, same colour steps as the exam timer; collapsed: tooltip).
- **Content.** Full width beside the sidebar, 16 px side padding, 24 px top and bottom from 640 px, sections 24 px apart, one `PageHeader` (title, one-line description, actions) per page. The window scrolls, except the lab page from 1024 px.
- **Environment** (`/environment`). One column. First the environment checks panel (`GET /api/preflight`): one row per check with an icon and its sentence; failures and warnings open by default, passes folded into "n checks passed". Then one card per environment. Stage A has only the network sandbox card: state pill, image tag (mono), started time, the lab whose topology is loaded, and actions Start, Reset, Delete. Docker-in-Docker and Kubernetes cards appear when stages B and C build them; no placeholder cards before.
- **Labs** (`/labs`). Grouped by module ("Module 1 · Địa chỉ IP và subnet"), modules in order, labs in `order`. Filter chips (`ToggleGroup`): Kind (All, Guided, Drill, Incident) and Status (All, Not started, In progress, Passed). Cards as Kube Dojo: meta line (Lab n of N · Level 2 · Drill · 15 min), the Vietnamese title, the first objective as one muted line, and a status badge once started. The whole card is the link.
- **Lab page** (`/labs/:id`). Below 1024 px one column: title block, toolbar in flow, lesson, then the right-column panel at 75% of the window height. From 1024 px the page is exactly the window height, two columns (equal; from 1280 px the lesson takes 5/12 up to 40rem): the left column (title block, sticky toolbar, lesson, check results, hints, history) scrolls on its own; the right column is one panel with shadcn `Tabs`: **Terminal** (default) and **Topology**. Both tab panels stay mounted (the inactive one is `hidden`), so switching never drops a shell session. The Topology tab reads the live state when it is shown and after Start, Check and Reset.
- **Terminal** (`/terminal`). The same terminal panel as on the lab page, full page, for the lab that is started. No started lab: empty state "Start a lab to get a shell in its nodes" with "Go to Labs".
- **Topology** (`/topology`). The same diagram as the lab tab, full page, for the started lab, with the interface and route tables below it. No started lab: empty state with "Go to Labs".
- **Path** (`/path`). First the "Next lab" card (module, title, one objective, primary "Open lab"). Then an ordered list of the 13 modules: number (mono), title, "2 of 3 labs passed" with a thin bar (`success` fill on `muted` track, 3:1 against the card), and a status word (Not started, In progress, Done). A module with no labs yet says "Labs coming in a later release" in muted text and is not a link. No locked modules: the learner may open any lab.
- **Exam** (`/exam`, stage B, Operate mode; decided with the user 2026-12-16). Uses the existing world and the lab page layout; the timer is the only new emphasis.
  - **No session**: one card per mock ("net-mock-1": 60 min · 8 incidents · pass at 70% · modules 3–10) with a primary Start. Start opens `ConfirmDialog`: **Removed** (`net-dojo-sandbox` and the nodes of the lab that is running), **Kept** (lab progress), **Blocked until you submit** (Hint, Solution, Start and Reset lab, Delete sandbox). Below the cards, past attempts: date, score %, Passed/Not passed, end reason; each row links to `/exam/results/:n` (n counts from the first attempt, so links stay stable).
  - **Starting**: "Building incident 3 of 8" with a progress bar (`aria-live="polite"`). A failed start shows the error panel with "Start again".
  - **In progress**: the lab page layout. Left column: a sticky bar (mock title, timer, Submit as outline with confirm, Abandon as ghost with a confirm that says nothing is graded or kept); the list of 8 incidents as a single-selection list (number in mono, module, title, last check "2 of 3 checks passed" or "Not checked"); then the current incident's text (symptoms only), objectives, Check (primary) and Check results as on the lab page. Right column: Terminal | Topology tabs for the selected incident; the node bar shows only that incident's nodes; switching incidents keeps open shells.
  - **Other states**: 409 `EXAM_BUSY` keeps Check busy with "Another exam action is running, try again in a moment". API lost: a strip "The clock keeps running on the server"; the timer keeps counting, marked as an estimate. Reload restores the time left and the selected incident. 503 `EXAM_STATE_UNREADABLE`: the `PageState` error panel with "Show technical detail".
  - **Elsewhere during an exam**: the lab page shows a strip "An exam is running" with a link back; Hint, Solution, Start and Reset are disabled with a tooltip that says why, and the Terminal and Topology panels say "An exam is running" with a link to the exam instead of "Start the lab first".
- **Exam result** (`/exam/results/:n`). Summary first: score % in the page-title size, a Passed/Not passed badge against 70%, end reason (Submitted / Time ran out), time used and date; no confetti. Then one muted line on how scoring works (only checks that need a fix earn points; breaking something that already worked sets the incident to 0%), then 8 expandable incident rows (number, module, title, weight, score %, and a badge: Passed, Partial in `warning` when the score is above 0, Not fixed in `danger` at 0%, Broke a working part in `danger` when a guard check failed, with one line explaining it inside the open row). Result badges sit on an opaque `card` background with a tinted border, so the row's hover tint never lowers their contrast. Open, a row shows its checks as Check results ("could not run" counts as failed and says so), and a "Review module N" link to `/labs#module-N`, which scrolls to that module. At the end "Back to Exam" and "Start again".
- **Exam below 1024 px**: one column; the timer and Submit stick to the top; the incident list becomes a select ("Incident 3 of 8 · title"); the terminal panel is 75% of the window height as on the lab page.
- Verified at 375 px and 1280 px in both themes; no horizontal scroll of the document or of `<main>`.

## Elevation & Depth

Flat and tonal: surfaces separate by warm tonal steps (pearl, paper, sand in light; ink, graphite, dark sand in dark) and 1 px `border` hairlines. No shadow on UI controls or cards; shadow only on floating overlays (dialogs, mobile drawer, toasts, the skip link, and floating "Scroll to bottom" buttons over dark console logs).

### Named Rules
**The Border-Not-Shadow Rule.** Separate regions with a 1 px hairline border or a tonal step; no resting or hover shadows on cards or inputs.

## Shapes

6 px base radius (`--radius: 0.375rem`): 4 px controls (`rounded-sm`/`rounded-md`: buttons, inputs, tags), 6 px cards, panels and dialogs (`rounded-lg`), 8 px large containers (`rounded-xl`), full pills (`rounded-full`) for badges. Rectangular cut-metal geometry; no blobs, waves or organic shapes.

## Components

### Brand mark
- `NetDojoMark` (`apps/web/src/components/brand/NetDojoMark.tsx`, `apps/web/public/favicon.svg`): the smallest network with a router, three nodes linked in a triangle, tied across the middle with a training belt (a cousin of Kube Dojo's belted heptagon, not a copy). Geometry on a 32-unit grid: nodes are circles of radius 4.5 at (16, 6.5), (6.5, 24.5) and (25.5, 24.5); links are 2.5-unit strokes between them; the belt is a band from (9.2, 14.6) to (22.8, 18.6), corner radius 0.6, crossing both side links, with a knot of 3.6 × 6 units at the centre (x 14.2, y 13.6); no tails (they vanish on the dark ground at small sizes). Draft rendered and checked at 16, 28, 64 and 128 px in both themes on 2026-12-16. Colours via `--mark-bg` and `--mark-fg`: graphite nodes and links with an earth gold belt in light mode; gold nodes and links with a graphite belt in dark mode. A 1.5-unit `--mark-bg` outline over the belt ends keeps the shape whole on any ground.
- The one signature mark per view. 28 px beside the Bricolage Grotesque bold "Net Dojo" wordmark at the top of the sidebar (mark alone when collapsed, 28 px in the mobile top bar). Decorative (`aria-hidden`); the link carries the name. `favicon.svg` is the light version with fixed brand colours. It must stay readable at 16 px: check the favicon at that size before shipping.

### Buttons
- As Kube Dojo (heights, primary graphite, outline and ghost hovering to sand, destructive `danger` behind a confirm dialog, the global 2 px `--ring` outline, 44 px below 640 px and on coarse pointers), with one change (user decision 2026-12-16): **the lab toolbar keeps icon and text**, because a beginner does not know the icons yet: Start lab (`Play`), Check (`CheckCircle`, primary), Hint (`Lightbulb`, reveals the next level, "Hint 2 of 3"), Reset (`Undo2`), Solution (`KeyRound`). Below 640 px the toolbar wraps to two rows rather than dropping the text. Elsewhere (Refresh, Copy, Reconnect, Enlarge terminal, sidebar collapse) buttons are icon-only `IconButton`s with the label as accessible name and tooltip (also on keyboard focus and on a disabled button).
- Text buttons always in dialogs, as calls to action in empty and error states, and as filter chips.

### Confirm dialog for destructive actions
- `ConfirmDialog` on shadcn `AlertDialog`, used by Reset lab, Reset sandbox and Delete sandbox (and later Delete cluster). Title is the question ("Delete the sandbox?"). The body has two short lists: **Removed** (exact names in mono: container `net-dojo-sandbox`, network `net-dojo-net`, every node of the current lab and its files under `/srv/lab`) and **Kept** (lab progress, hints and history). Reset lab names the nodes it rebuilds ("client, router and server go back to the start of the lab"). Buttons: Cancel (gets focus when the dialog opens) and a destructive button that repeats the action ("Delete sandbox"). Escape and Cancel change nothing. While the action runs the dialog stays open with the button busy; an error stays inside the dialog.

### Page states (AC29)
- Every page and every panel that loads (environment checks, lab list, lesson, terminal, topology, path) has three states, built from one `PageState` component:
  - **Loading**: static blocks in the shape of the content (no pulse under `prefers-reduced-motion`), and `aria-busy` on the region. A spinner only inside a busy button.
  - **Empty**: one muted sentence that says why it is empty and one call to action ("The sandbox is not created yet." + "Start sandbox").
  - **Error**: a bordered panel with the `danger` icon, a title that says what failed ("Could not load the labs"), one sentence of cause from the API error code, one sentence of what to do next, and a Retry button. API not answering: "The Net Dojo API is not answering. Start it with `npm run dev`, then retry." Technical detail (status code, request id) sits behind "Show technical detail".

### Check results
- One row per check, in the lab's order: status icon (`success` passed, `danger` failed, `warning` could not run), the check's description in the lab's words, and for a failed check its `failMessage`. A check that could not run (sandbox gone, timeout of the runner) is never shown as the learner's failure: "Could not run this check: the sandbox is not answering." with Retry. No total score on a lab (principle 2); the summary line says "3 of 4 checks passed".

### Exam timer
- Mono "42:10 left", counted from the server's `deadlineAt` corrected for clock skew. Foreground colour steps: normal, `warning` from 10 minutes left, `danger` from 2 minutes; the words always carry the meaning ("2:00 left"). `role="timer"`; a polite live region announces only the 10-minute and 2-minute marks and time up, never each second. No popup, no sound. At time up the page moves to the result once the server has locked the session.

### Terminal panel
- Two short rows above the shell: the node bar, then the connection state with Reconnect and the keyboard hint beside "Leave terminal". The node bar is a single-selection `ToggleGroup` of the lab's node names in mono ("client", "router", "server"), arrow keys move between nodes. Picking a node opens or returns to that node's shell; at most 4 sessions (`MAX_TERMINAL_SESSIONS`), the oldest idle one closes first and the bar says so. The prompt shows the node name.
- Keyboard: the shell takes all keys while focused; the hint row names the exit key, and "Leave terminal" moves focus out (behaviour copied from Kube Dojo's terminal in Task 8). The terminal group takes the focus outline while the shell has focus. Terminal colours: `components/terminal/theme.ts` (Task 8).

### Topology diagram
- One SVG drawn from the declared topology plus the live state (`GET /api/labs/:id/topology`); read-only. Layout is deterministic: columns by hops from the first node in the lab's `nodes` list, so the same lab always looks the same.
- **Node**: a 6 px-radius box on `card`, 1 px `input`-colour border (3:1 against the page), name in mono 12 px semibold, then each interface with its addresses in mono 12 px.
- **Link**: a veth is a straight line in `muted-foreground` with the interface names at each end; a bridge is a short horizontal bar with its name, and a line from it to each member.
- **Live state against declared**: an interface that is down draws its line dashed and says "down" in `danger` text; a declared address that is missing shows as "expected 10.10.1.10/24, not set" in `warning` text; addresses the learner added show normally. Colour is never the only signal (dash and words).
- **Below the diagram**, always visible, two tables carry the same facts for screen readers and for reading closely: Interfaces (node, interface, state, addresses) and Routes (node, destination, via, device). The SVG has `role="img"` and a one-sentence `aria-label` ("3 nodes, 2 links; details in the tables below"). A "Read at 14:02:31" line and an icon Refresh button sit in the panel header. No animation.

### Cards, badges, form controls
- As Kube Dojo: 6 px cards on `card` with a hairline border and no shadow; status badges as tested pairs (`accent` in progress, `success` passed, `warning` with help, `danger` failed, `muted` not started); "Completed with help" wording; shadcn `Input`, `ToggleGroup`, `Collapsible`, `Tabs`, `Sheet`, `Sidebar` adapted to the global focus outline. Status words are sentence case.
- Code blocks in lessons wrap long lines and never scroll sideways; commands in lessons get a Copy `IconButton`.

## Do's and Don'ts

### Do:
- **Do** use theme tokens (`bg-card`, `text-muted-foreground`, `border-border`, `text-link`, `border-gold`) or tokens from `tokens.ts`.
- **Do** keep the gold family under 10% of a view and use `text-link` (bronze / light gold) rather than raw `#C49A45` for gold-coloured text.
- **Do** run `brand_check.py scan` and the contrast tests after any colour change.
- **Do** use `PageHeader` for a new top-level page.
- **Do** keep every interactive element keyboard reachable with the visible focus outline.
- **Do** give every page and section an empty, a loading and an error state.
- **Do** check new layouts at 375 px and 1280 px in both themes, with real lab content.

### Don't:
- **Don't** add decorative gradients, glow or glass/blur surfaces.
- **Don't** add noisy gamification: confetti, mascots, flashing scores, badge collections.
- **Don't** use red, orange, pink or purple outside the `danger` token and the recorded ANSI terminal exception.
- **Don't** use pure white, pure black, neutral mid-grey or raw Tailwind palette classes (`*-N`) in `apps/web/src` outside `components/terminal/theme.ts`.
- **Don't** put eyebrow or uppercase kicker labels above headings, or add a second signature mark alongside the brand mark.
