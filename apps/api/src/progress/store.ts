import { ERROR_CODES, LabId, type LabProgress, type ProgressFile } from '@net-dojo/shared';
import {
  PROGRESS_FILE_VERSION,
  moveAsideCorrupt,
  readProgressFile,
  removeStaleTempFiles,
  writeProgressFileAtomic,
} from './file.js';

export const PROGRESS_STATE_UNREADABLE = ERROR_CODES.PROGRESS_STATE_UNREADABLE;

export class ProgressUnreadableError extends Error {
  public readonly code = PROGRESS_STATE_UNREADABLE;
  public readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'ProgressUnreadableError';
  }
}

export interface ProgressLogger {
  error: (obj: unknown, msg: string) => void;
}

export interface ProgressStoreOptions {
  now?: () => Date;
  logger?: ProgressLogger;
}

export interface CheckProgressOutcome {
  passed: boolean;
  assisted: boolean;
}

type StoreBlockState =
  | { kind: 'corrupt'; reason: string }
  | { kind: 'unreadable'; reason: string; newerVersion: boolean };

/**
 * Durable lab progress in `.data/progress.json`.
 * Corrupt files are moved aside and reported; unreadable or newer-version files are kept untouched.
 * Neither is ever overwritten.
 */
export class ProgressStore {
  private data: ProgressFile | undefined;
  private block: StoreBlockState | undefined;
  private readonly now: () => Date;
  private readonly logger: ProgressLogger;

  constructor(
    private readonly file: string,
    options?: ProgressStoreOptions,
  ) {
    this.now = options?.now ?? (() => new Date());
    this.logger = options?.logger ?? {
      error: (obj, msg) => console.error(msg, obj),
    };
  }

  private ensureLoaded(): void {
    if (this.data !== undefined && this.block === undefined) return;
    if (this.block?.kind === 'corrupt') return;

    removeStaleTempFiles(this.file);
    const loaded = readProgressFile(this.file);
    switch (loaded.kind) {
      case 'ok':
        this.data = loaded.data;
        this.block = undefined;
        return;
      case 'absent':
        this.data = { version: PROGRESS_FILE_VERSION, labs: {} };
        this.block = undefined;
        return;
      case 'corrupt': {
        let movedTo: string | undefined;
        try {
          movedTo = moveAsideCorrupt(this.file, this.now());
        } catch (err) {
          this.logger.error({ err, file: this.file }, 'Failed to move aside corrupt progress file');
        }
        this.logger.error(
          { file: this.file, movedTo, reason: loaded.reason },
          'Progress file is corrupt and will not be overwritten',
        );
        this.block = { kind: 'corrupt', reason: loaded.reason };
        this.data = undefined;
        return;
      }
      case 'unreadable':
        this.logger.error(
          { file: this.file, reason: loaded.reason, newerVersion: loaded.newerVersion },
          'Progress file is unreadable and will not be overwritten',
        );
        this.block = {
          kind: 'unreadable',
          reason: loaded.reason,
          newerVersion: loaded.newerVersion,
        };
        this.data = undefined;
    }
  }

  getAll(): ProgressFile {
    this.ensureLoaded();
    if (this.block) {
      const message =
        this.block.kind === 'corrupt'
          ? 'Progress file is corrupt and could not be read'
          : this.block.newerVersion
            ? 'Progress file was written by a newer version of Net Dojo'
            : 'Progress file is unreadable';
      throw new ProgressUnreadableError(message);
    }
    return structuredClone(this.data!);
  }

  getLab(labId: string): LabProgress | undefined {
    LabId.parse(labId);
    this.ensureLoaded();
    if (this.block || !this.data) return undefined;
    return Object.hasOwn(this.data.labs, labId) ? structuredClone(this.data.labs[labId]) : undefined;
  }

  /**
   * Records a Check attempt. Returns true if persisted to disk, false if skipped because the
   * progress file is corrupt/unreadable or writing failed. Never throws on I/O errors.
   */
  recordCheck(labId: string, outcome: CheckProgressOutcome): boolean {
    LabId.parse(labId);
    this.ensureLoaded();
    if (this.block || !this.data) {
      this.logger.error(
        { labId, block: this.block },
        'Skipping progress write because progress file is unreadable or corrupt',
      );
      return false;
    }

    const nowIso = this.now().toISOString();
    const existing = Object.hasOwn(this.data.labs, labId) ? this.data.labs[labId] : undefined;
    const alreadyPassed = existing?.passedAt !== undefined;

    const updated: LabProgress = {
      attempts: (existing?.attempts ?? 0) + 1,
      assisted: alreadyPassed ? existing!.assisted : (outcome.passed ? outcome.assisted : false),
      lastCheckAt: nowIso,
      ...(alreadyPassed
        ? { passedAt: existing!.passedAt }
        : outcome.passed
          ? { passedAt: nowIso }
          : {}),
    };

    const nextData: ProgressFile = {
      version: PROGRESS_FILE_VERSION,
      labs: {
        ...this.data.labs,
        [labId]: updated,
      },
    };

    try {
      writeProgressFileAtomic(this.file, nextData);
      this.data = nextData;
      return true;
    } catch (err) {
      this.logger.error({ err, file: this.file, labId }, 'Failed to write progress file');
      return false;
    }
  }
}
