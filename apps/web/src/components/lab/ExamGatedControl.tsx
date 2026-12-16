import React from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip.js';

export const EXAM_GATED_TOOLTIP = 'Disabled while an exam is running.';

/**
 * Wraps a disabled lab/environment action while an exam is running so keyboard focus and hover
 * both reveal why the control is disabled.
 */
export const ExamGatedControl: React.FC<{ gated: boolean; children: React.ReactElement }> = ({ gated, children }) => {
  if (!gated) return children;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex rounded-md">
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent>{EXAM_GATED_TOOLTIP}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
