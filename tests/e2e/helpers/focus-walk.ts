import { expect, type Page } from '@playwright/test';

/**
 * Tab through a page and check that every control shows its focus, and that the indicator is not
 * clipped by a scrolling or overflow-hidden ancestor. Used in normal colours and under forced colors.
 */

export const WALK_VARIANTS = [
  { name: '1280 light', forcedColors: false, width: 1280, height: 900, theme: 'light' as const },
  { name: '1280 light, forced colors', forcedColors: true, width: 1280, height: 900, theme: 'light' as const },
  { name: '375 dark', forcedColors: false, width: 375, height: 812, theme: 'dark' as const },
];

export async function seedTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.addInitScript(
    ([t]) => {
      localStorage.setItem(
        'net-dojo-ui-preferences',
        JSON.stringify({ state: { theme: t, sidebarCollapsed: false }, version: 0 })
      );
    },
    [theme] as const
  );
}

export interface FocusStop {
  desc: string;
  problems: string[];
}

export async function walkFocus(
  page: Page,
  { forcedColors, max = 80, startSelector }: { forcedColors: boolean; max?: number; startSelector?: string }
): Promise<FocusStop[]> {
  await page.emulateMedia({ forcedColors: forcedColors ? 'active' : 'none' });
  await page.evaluate((sel) => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    if (sel) (document.querySelector(sel) as HTMLElement | null)?.focus();
  }, startSelector ?? null);

  const stops: FocusStop[] = [];
  const seen = new Set<string>();
  let finished = false;
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body) return null;
      const label = (el: HTMLElement) =>
        `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${
          el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''
        } "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
      const indicator = active.classList.contains('xterm-helper-textarea')
        ? ((active.closest('[role="group"]') as HTMLElement | null) ?? active)
        : active;
      const cs = getComputedStyle(indicator);
      const problems: string[] = [];
      const outlineW = parseFloat(cs.outlineWidth);
      const hasOutline = cs.outlineStyle !== 'none' && outlineW >= 2;
      if (!hasOutline) {
        problems.push(
          `no visible focus outline (outline ${cs.outlineStyle} ${cs.outlineWidth}, shadow ${cs.boxShadow.slice(0, 30)})`
        );
      }

      if (hasOutline) {
        const grow = parseFloat(cs.outlineOffset) + outlineW;
        const r = indicator.getBoundingClientRect();
        const box = { l: r.left - grow, t: r.top - grow, r: r.right + grow, b: r.bottom + grow };
        for (let a = indicator.parentElement; a; a = a.parentElement) {
          const s = getComputedStyle(a);
          const clipX = s.overflowX !== 'visible';
          const clipY = s.overflowY !== 'visible';
          if (!clipX && !clipY) continue;
          const ar = a.getBoundingClientRect();
          const inner = {
            l: ar.left + parseFloat(s.borderLeftWidth),
            t: ar.top + parseFloat(s.borderTopWidth),
            r: ar.right - parseFloat(s.borderRightWidth),
            b: ar.bottom - parseFloat(s.borderBottomWidth),
          };
          const tol = 0.75;
          const wider = r.right - r.left > inner.r - inner.l + tol;
          const horizontal = clipX && !wider && (box.l < inner.l - tol || box.r > inner.r + tol);
          const scrollsY =
            s.overflowY !== 'hidden' && (a as HTMLElement).scrollHeight > (a as HTMLElement).clientHeight + 1;
          const vertical = clipY && !scrollsY && (box.t < inner.t - tol || box.b > inner.b + tol);
          if (horizontal || vertical) {
            problems.push(`outline clipped by ${label(a as HTMLElement)} (${horizontal ? 'sides' : 'top or bottom'})`);
            break;
          }
        }
      }
      return { desc: label(active), key: label(active) + active.getBoundingClientRect().top.toFixed(0), problems };
    });
    if (stop === null || seen.has(stop.key)) {
      finished = true;
      break;
    }
    seen.add(stop.key);
    stops.push({ desc: stop.desc, problems: stop.problems });
  }
  if (!finished) {
    throw new Error(`focus walk reached max (${max}) before the page ended; raise max. Last stop: ${stops.at(-1)?.desc}`);
  }
  return stops;
}

export function expectFocusVisible(stops: FocusStop[], minStops = 3): void {
  expect(
    stops.length,
    `focus walk found too few controls: ${stops.map((x) => x.desc).join(' | ')}`
  ).toBeGreaterThanOrEqual(minStops);
  const bad = stops.filter((s) => s.problems.length > 0).map((s) => `${s.desc}: ${s.problems.join('; ')}`);
  expect(bad).toEqual([]);
}
