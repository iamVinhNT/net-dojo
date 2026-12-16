import React, { useCallback, useState } from 'react';

interface Message {
  text: string;
  n: number;
}

/**
 * One polite live region per page that stays mounted across view transitions, so screen readers
 * announce every status change reliably.
 */
export function useAnnouncer(): { region: React.ReactNode; announce: (text: string) => void } {
  const [message, setMessage] = useState<Message>({ text: '', n: 0 });
  const announce = useCallback((text: string) => setMessage((m) => ({ text, n: m.n + 1 })), []);
  const region = (
    <div role="status" aria-live="polite" className="sr-only" data-testid="exam-live">
      {message.text !== '' && <span key={message.n}>{message.text}</span>}
    </div>
  );
  return { region, announce };
}
