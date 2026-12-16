import type React from 'react';

export interface NetDojoMarkProps {
  className?: string;
}

/**
 * Net Dojo brand mark: three nodes linked in a triangle, tied across the middle with a training belt.
 * Uses `--mark-bg` (nodes/links) and `--mark-fg` (belt/knot) per DESIGN.md.
 */
export const NetDojoMark: React.FC<NetDojoMarkProps> = ({ className = 'size-7' }) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    <polygon
      points="16,6.5 6.5,24.5 25.5,24.5"
      stroke="var(--mark-bg)"
      strokeWidth="2.5"
      strokeLinejoin="round"
    />
    <circle cx="16" cy="6.5" r="4.5" fill="var(--mark-bg)" />
    <circle cx="6.5" cy="24.5" r="4.5" fill="var(--mark-bg)" />
    <circle cx="25.5" cy="24.5" r="4.5" fill="var(--mark-bg)" />
    <rect
      x="9.2"
      y="14.6"
      width="13.6"
      height="4"
      rx="0.6"
      fill="var(--mark-fg)"
      stroke="var(--mark-bg)"
      strokeWidth="1.5"
      style={{ paintOrder: 'stroke' }}
    />
    <rect
      x="14.2"
      y="13.6"
      width="3.6"
      height="6"
      rx="0.6"
      fill="var(--mark-fg)"
      stroke="var(--mark-bg)"
      strokeWidth="1.5"
      style={{ paintOrder: 'stroke' }}
    />
  </svg>
);
