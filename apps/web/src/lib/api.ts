import type { z } from 'zod';
import { ApiError, HealthResponse } from '@net-dojo/shared';

export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
  }
}

/** GET an API path and parse the body with its schema; API errors become ApiRequestError. */
export async function getJson<T>(path: `/api/${string}`, schema: z.ZodType<T>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { headers: { accept: 'application/json' } });
  } catch {
    throw new ApiRequestError('NETWORK_ERROR', 'Cannot reach the API.', 0);
  }
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const parsed = ApiError.safeParse(body);
    if (parsed.success) throw new ApiRequestError(parsed.data.error.code, parsed.data.error.message, res.status);
    throw new ApiRequestError('HTTP_ERROR', `The API answered ${res.status}.`, res.status);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiRequestError('BAD_RESPONSE', 'The API sent an unexpected response.', res.status);
  return parsed.data;
}

export const getHealth = () => getJson('/api/health', HealthResponse);
