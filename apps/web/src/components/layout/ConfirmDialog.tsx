import React, { useRef } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.js';
import { Button } from '@/components/ui/button.js';
import { tone } from '@/components/lab/tokens.js';
import { describeApiError } from '@/lib/errors.js';
import { cn } from '@/lib/utils.js';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  removed?: React.ReactNode[];
  kept?: React.ReactNode[];
  blocked?: React.ReactNode[];
  confirmLabel: string;
  pendingLabel?: string;
  isPending?: boolean;
  error?: unknown;
  onConfirm: () => void;
  testId?: string;
}

/**
 * Confirmation dialog for destructive actions (Delete sandbox, Reset lab, etc.).
 * Focuses Cancel when opened; Escape or Cancel makes no changes; errors stay inside the dialog.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  removed,
  kept,
  blocked,
  confirmLabel,
  pendingLabel,
  isPending = false,
  error,
  onConfirm,
  testId = 'confirm-dialog',
}) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const errorInfo = error ? describeApiError(error) : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!isPending) onOpenChange(next);
      }}
    >
      <DialogContent
        role="alertdialog"
        className="sm:max-w-md"
        data-testid={testId}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const active = document.activeElement;
          openerRef.current = active instanceof HTMLElement ? active : null;
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const opener = openerRef.current;
          if (opener && opener.isConnected) {
            opener.focus();
          } else {
            document.getElementById('main-content')?.focus();
          }
        }}
      >
        <DialogHeader>
          <div className={cn('flex items-center gap-2', tone('dangerDialogIcon'))}>
            <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
            <DialogTitle>{title}</DialogTitle>
          </div>
          {description && (
            <DialogDescription className="pt-1.5 text-sm text-muted-foreground">
              {description}
            </DialogDescription>
          )}
        </DialogHeader>

        {(removed?.length || kept?.length || blocked?.length) && (
          <div className="space-y-3 py-1 text-sm">
            {removed && removed.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground">Removed</p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                  {removed.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {kept && kept.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground">Kept</p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                  {kept.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {blocked && blocked.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground">Blocked until you submit</p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                  {blocked.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {errorInfo && (
          <div
            role="alert"
            data-testid="confirm-dialog-error"
            className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-foreground"
          >
            <p className={cn('font-semibold', tone('dangerDialogText'))}>{errorInfo.cause}</p>
            <p className="mt-0.5 text-muted-foreground">{errorInfo.nextStep}</p>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <DialogClose asChild>
            <Button
              ref={cancelRef}
              type="button"
              variant="outline"
              disabled={isPending}
              data-testid="confirm-dialog-cancel"
            >
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending}
            onClick={onConfirm}
            data-testid="confirm-dialog-confirm"
            className="gap-1.5"
          >
            {isPending && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            {isPending ? (pendingLabel ?? confirmLabel) : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
