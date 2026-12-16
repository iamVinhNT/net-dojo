import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { tone } from '@/components/lab/tokens.js';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';

export const ConnectionLost: React.FC<{ onRetry: () => void }> = ({ onRetry }) => (
  <div
    role="status"
    data-testid="exam-connection-lost"
    className={cn(
      'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 px-3 py-2 text-xs',
      tone('warningPanel')
    )}
  >
    <div className="flex items-center gap-2">
      <AlertTriangle aria-hidden="true" className={cn('size-4 shrink-0', tone('warningPanelIcon'))} />
      <span>Connection lost. The clock keeps running on the server.</span>
    </div>
    <Button type="button" variant="outline" size="sm" onClick={onRetry}>
      Retry now
    </Button>
  </div>
);
