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

Version 1 · 2026-12-15 (+07) · Copied from Kube Dojo `DESIGN.md` v14 at commit `ce7085b` (D6): tokens, colours, type, elevation, shapes and rules of the brand "Bạch Kim Hoàng Thổ". Layout, components and the brand mark are not copied: they described Kube Dojo screens. Net Dojo defines them with `impeccable` when its screens land (phase 4). `apps/web/src/index.css` holds the same tokens.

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

## Elevation & Depth

Flat and tonal: surfaces separate by warm tonal steps (pearl, paper, sand in light; ink, graphite, dark sand in dark) and 1 px `border` hairlines. No shadow on UI controls or cards; shadow only on floating overlays (dialogs, mobile drawer, toasts, the skip link, and floating "Scroll to bottom" buttons over dark console logs).

### Named Rules
**The Border-Not-Shadow Rule.** Separate regions with a 1 px hairline border or a tonal step; no resting or hover shadows on cards or inputs.

## Shapes

6 px base radius (`--radius: 0.375rem`): 4 px controls (`rounded-sm`/`rounded-md`: buttons, inputs, tags), 6 px cards, panels and dialogs (`rounded-lg`), 8 px large containers (`rounded-xl`), full pills (`rounded-full`) for badges. Rectangular cut-metal geometry; no blobs, waves or organic shapes.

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
