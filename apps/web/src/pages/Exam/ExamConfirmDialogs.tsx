import React, { useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/layout/ConfirmDialog.js';
import { Button } from '@/components/ui/button.js';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.js';
import { tone } from '@/components/lab/tokens.js';
import { describeApiError } from '@/lib/errors.js';
import { cn } from '@/lib/utils.js';
import { formatCountdown } from './format.js';
import { useRemainingSeconds } from './use-exam-session.js';

export interface SubmitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  incidentCount: number;
  remainingSeconds: number;
  fetchedAt: number;
  isPending: boolean;
  error: unknown;
  onConfirm: () => void;
}

export const SubmitDialog: React.FC<SubmitDialogProps> = ({
  open,
  onOpenChange,
  incidentCount,
  remainingSeconds,
  fetchedAt,
  isPending,
  error,
  onConfirm,
}) => {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const left = useRemainingSeconds(remainingSeconds, fetchedAt, open);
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
        data-testid="exam-submit-dialog"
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
          <DialogTitle>Submit the exam?</DialogTitle>
          <DialogDescription className="pt-1.5 text-sm text-muted-foreground">
            This locks the exam now with {formatCountdown(left)} left and grades all {incidentCount} incidents. You
            cannot change anything after you submit.
          </DialogDescription>
        </DialogHeader>

        {errorInfo && (
          <div
            role="alert"
            data-testid="submit-dialog-error"
            className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-foreground"
          >
            <p className={cn('font-semibold', tone('dangerDialogText'))}>{errorInfo.cause}</p>
            <p className="mt-0.5 text-muted-foreground">{errorInfo.nextStep}</p>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          <DialogClose asChild>
            <Button ref={cancelRef} type="button" variant="outline" disabled={isPending} data-testid="submit-dialog-cancel">
              Cancel
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="default"
            disabled={isPending}
            onClick={onConfirm}
            data-testid="submit-dialog-confirm"
            className="gap-1.5"
          >
            {isPending && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            {isPending ? 'Submitting...' : 'Submit exam'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export interface AbandonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPending: boolean;
  error: unknown;
  onConfirm: () => void;
}

export const AbandonDialog: React.FC<AbandonDialogProps> = ({
  open,
  onOpenChange,
  isPending,
  error,
  onConfirm,
}) => (
  <ConfirmDialog
    open={open}
    onOpenChange={onOpenChange}
    title="Abandon the exam?"
    description="This ends the exam session immediately. Your incident work is discarded and nothing is graded."
    removed={[
      'Your current exam session and any unsaved work in the sandbox',
    ]}
    kept={['Your lab progress and previous exam results']}
    confirmLabel="Abandon exam"
    pendingLabel="Abandoning..."
    isPending={isPending}
    error={error}
    onConfirm={onConfirm}
    testId="exam-abandon-dialog"
  />
);
