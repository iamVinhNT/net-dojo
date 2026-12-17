import React, { useId } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip.js';

export const EXAM_GATED_TOOLTIP = 'Disabled while an exam is running.';

/**
 * Wraps a disabled lab/environment action while an exam is running so keyboard focus and hover
 * both reveal why the control is disabled. The focusable wrapper is a disabled group described by
 * the reason, so a screen reader announces both (AC12 of the stage B hardening spec).
 */
export const ExamGatedControl: React.FC<{ gated: boolean; children: React.ReactElement }> = ({ gated, children }) => {
  const reasonId = useId();
  if (!gated) return children;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            role="group"
            aria-label={EXAM_GATED_TOOLTIP}
            aria-disabled="true"
            aria-describedby={reasonId}
            className="inline-flex rounded-md"
          >
            {children}
            <span id={reasonId} className="sr-only">
              {EXAM_GATED_TOOLTIP}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipContent>{EXAM_GATED_TOOLTIP}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
