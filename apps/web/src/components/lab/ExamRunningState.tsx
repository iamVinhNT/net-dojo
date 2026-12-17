import React from 'react';
import { Link } from 'react-router-dom';
import { PageState } from '@/components/layout/PageState.js';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';

/** Empty state of a lab's Terminal or Topology panel while an exam owns the sandbox (AC10). */
export const ExamRunningState: React.FC<{ testId: string; icon: React.ReactNode; className?: string }> = ({
  testId,
  icon,
  className,
}) => (
  <div className={cn('p-4', className)} data-testid={testId}>
    <PageState
      variant="empty"
      icon={icon}
      title="An exam is running"
      message="The exam uses the sandbox, so lab shells and topology are closed until it ends."
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/exam">Go to the exam</Link>
        </Button>
      }
    />
  </div>
);
