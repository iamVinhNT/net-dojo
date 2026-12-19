/**
 * Colour tokens for Net Dojo UI (Bạch Kim Hoàng Thổ theme).
 * Every coloured text or icon takes its classes from this file, so contrast tests
 * check exactly what is rendered in both light and dark modes.
 */

export type ContrastKind = 'text' | 'icon';

export interface ColorToken {
  className: string;
  kind: ContrastKind;
  on: readonly string[];
}

const CARD = 'bg-card';
const POPOVER = 'bg-popover';
const WARNING_TINT = 'bg-warning/10';
const SUCCESS_TINT = 'bg-success/10';
const DANGER_TINT = 'bg-danger/10';

function token(className: string, kind: ContrastKind, on: readonly string[]): ColorToken {
  return { className, kind, on };
}

export const labColors = {
  badgeNotStarted: token('bg-muted text-muted-foreground', 'text', [CARD]),
  badgeInProgress: token('border border-input bg-accent text-accent-foreground', 'text', [CARD]),
  badgeCompleted: token('bg-success/10 text-success', 'text', [CARD]),
  badgeAssisted: token('bg-warning/10 text-warning', 'text', [CARD]),
  badgeWarning: token('border border-warning/40 bg-card text-warning', 'text', [CARD]),
  // Result badges sit in rows that tint on hover: an opaque card background keeps them >= 4.5:1 (AC8).
  resultBadgePassed: token('border border-success/40 bg-card text-success', 'text', []),
  resultBadgePartial: token('border border-warning/40 bg-card text-warning', 'text', []),
  resultBadgeFailed: token('border border-danger/40 bg-card text-danger', 'text', []),

  warningPanel: token(`${WARNING_TINT} text-foreground`, 'text', [CARD]),
  warningPanelMuted: token('text-warning', 'text', [CARD, WARNING_TINT]),
  warningPanelIcon: token('text-warning', 'icon', [CARD, WARNING_TINT]),

  successPanel: token(`${SUCCESS_TINT} text-foreground`, 'text', [CARD]),
  successPanelMuted: token('text-success', 'text', [CARD, SUCCESS_TINT]),
  successPanelIcon: token('text-success', 'icon', [CARD, SUCCESS_TINT]),

  dangerText: token('text-danger', 'text', [CARD]),
  dangerDialogText: token('text-danger', 'text', [POPOVER]),
  dangerDialogIcon: token('text-danger', 'icon', [POPOVER]),
  dangerPageText: token('text-danger', 'text', []),
  warningPageText: token('text-warning', 'text', []),
  dangerCardPanel: token(`${DANGER_TINT} text-foreground`, 'text', [CARD]),
  dangerCardPanelIcon: token('text-danger', 'icon', [CARD, DANGER_TINT]),

  statusSuccessText: token('text-success', 'text', [CARD]),
  statusWarningText: token('text-warning', 'text', [CARD]),
  statusDangerText: token('text-danger', 'text', [CARD]),
  statusSuccessIcon: token('text-success', 'icon', [CARD]),
  statusWarningIcon: token('text-warning', 'icon', [CARD]),
  statusDangerIcon: token('text-danger', 'icon', [CARD]),

  envDotReady: token('text-success', 'icon', [CARD, 'bg-muted']),
  envDotBusy: token('text-warning', 'icon', [CARD, 'bg-muted']),
  envDotFailed: token('text-danger', 'icon', [CARD, 'bg-muted']),
  envDotIdle: token('text-muted-foreground', 'icon', [CARD, 'bg-muted']),
} as const satisfies Record<string, ColorToken>;

export type LabColorName = keyof typeof labColors;

/** Class string of a token, for use in `className`. */
export function tone(name: LabColorName): string {
  return labColors[name].className;
}
