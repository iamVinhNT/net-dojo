import React from 'react';
import type { MockSummary } from '@net-dojo/shared';
import { ConfirmDialog } from '@/components/layout/ConfirmDialog.js';

export interface ExamStartDialogProps {
  mock: MockSummary | null;
  isPending: boolean;
  error: unknown;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export const ExamStartDialog: React.FC<ExamStartDialogProps> = ({
  mock,
  isPending,
  error,
  onOpenChange,
  onConfirm,
}) => (
  <ConfirmDialog
    open={mock !== null}
    onOpenChange={onOpenChange}
    title={mock ? `Start ${mock.title}?` : 'Start this exam?'}
    description={
      mock
        ? `${mock.minutes} minutes, ${mock.incidents.length} live incidents in one sandbox, pass at ${mock.passPercent}%.`
        : undefined
    }
    removed={[
      <>
        Container <code className="font-mono text-foreground">net-dojo-sandbox</code> and the nodes of any lab that is
        running
      </>,
      <>Open terminal sessions</>,
    ]}
    kept={['Your saved lab progress and previous exam results']}
    blocked={['Hint, Solution, Start and Reset lab, and Delete sandbox']}
    confirmLabel="Start exam"
    pendingLabel="Starting exam..."
    isPending={isPending}
    error={error}
    onConfirm={onConfirm}
    testId="exam-start-dialog"
  />
);
