import React, { useId } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip.js';

export const EXAM_GATED_TOOLTIP = 'Disabled while an exam is running.';

function extractText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(' ');
  if (React.isValidElement(node)) {
    const props = node.props as { 'aria-label'?: string; children?: React.ReactNode };
    if (props['aria-label']) return props['aria-label'];
    if (props.children !== undefined) return extractText(props.children);
  }
  return '';
}

/**
 * Wraps a disabled lab/environment action while an exam is running so keyboard focus and hover
 * both reveal why the control is disabled. The focusable wrapper names the locked control and
 * keeps the reason in `aria-describedby`, so a screen reader announces both without repeating.
 */
export const ExamGatedControl: React.FC<{
  gated: boolean;
  label?: string;
  reason?: string;
  children: React.ReactElement;
}> = ({ gated, label, reason = EXAM_GATED_TOOLTIP, children }) => {
  const reasonId = useId();
  if (!gated) return children;
  const controlLabel = (label ?? extractText(children)).replace(/\s+/g, ' ').trim();
  const groupName = controlLabel ? `${controlLabel} (locked)` : 'Locked control';
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            role="group"
            aria-label={groupName}
            aria-disabled="true"
            aria-describedby={reasonId}
            className="inline-flex rounded-md"
          >
            {children}
            <span id={reasonId} className="sr-only">
              {reason}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
