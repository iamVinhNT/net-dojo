import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EXAM_GATED_TOOLTIP, ExamGatedControl } from '../src/components/lab/ExamGatedControl.js';

// AC12 of docs/specs/2026-12-17-stage-b-hardening.md: the focusable wrapper of a gated control
// tells a screen reader that the control is disabled and why.
describe('ExamGatedControl', () => {
  it('gives the focusable wrapper a role, a disabled state and the reason', () => {
    render(
      <ExamGatedControl gated>
        <button type="button" disabled>
          Start
        </button>
      </ExamGatedControl>
    );
    const group = screen.getByRole('group', { name: EXAM_GATED_TOOLTIP });
    expect(group).toContainElement(screen.getByRole('button', { name: 'Start' }));
    expect(group).toHaveAttribute('tabindex', '0');
    expect(group).toHaveAttribute('aria-disabled', 'true');
    expect(group).toHaveAccessibleName(EXAM_GATED_TOOLTIP);
    expect(group).toHaveAccessibleDescription(EXAM_GATED_TOOLTIP);
  });

  it('renders the child alone when not gated', () => {
    render(
      <ExamGatedControl gated={false}>
        <button type="button">Start</button>
      </ExamGatedControl>
    );
    expect(screen.queryByRole('group')).toBeNull();
  });
});
