import * as React from 'react';
import { Button } from '@/components/ui/button.js';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip.js';
import { cn } from '@/lib/utils.js';

export interface IconButtonProps extends Omit<React.ComponentProps<typeof Button>, 'size'> {
  /** Names the button (aria-label unless one is given) and is shown as its tooltip. */
  label: string;
  /** 32 px (default) or 24 px for dense rows; 44 px below 640 px and on touch screens. */
  size?: 'icon-sm' | 'icon-xs';
}

/**
 * Icon-only button with a tooltip on hover and keyboard focus. The trigger is a wrapping span
 * because a disabled button gets no pointer events and would never show its tooltip.
 */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, size = 'icon-sm', className, children, 'aria-label': ariaLabel, ...props }, ref) => (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <Button ref={ref} size={size} aria-label={ariaLabel ?? label} className={cn('max-sm:size-11 pointer-coarse:size-11', className)} {...props}>
              {children}
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent sideOffset={4}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
);
IconButton.displayName = 'IconButton';
