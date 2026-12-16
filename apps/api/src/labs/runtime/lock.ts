import { LabBusyError } from './errors.js';

let sandboxLocked = false;

/**
 * Acquires the single global sandbox lock. Throws LabBusyError (409) immediately
 * if another sandbox-changing operation is already running (never queues).
 */
export function acquireSandboxLock(): () => void {
  if (sandboxLocked) {
    throw new LabBusyError();
  }
  sandboxLocked = true;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      sandboxLocked = false;
    }
  };
}

export async function withSandboxLock<T>(fn: () => Promise<T>): Promise<T> {
  const release = acquireSandboxLock();
  try {
    return await fn();
  } finally {
    release();
  }
}

export function isSandboxLocked(): boolean {
  return sandboxLocked;
}

export function clearSandboxLock(): void {
  sandboxLocked = false;
}
