import type { ZodTypeAny } from 'zod';

export interface ValidationSuccess<T> {
  success: true;
  data: T;
}

export interface ValidationFailure {
  success: false;
  fieldName: string;
  errorMessage: string;
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export function validateWithSchema<T = unknown>(
  schema: ZodTypeAny,
  data: unknown,
  fallbackTarget: string,
): ValidationResult<T> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const fieldName =
      issue && issue.path && issue.path.length > 0
        ? issue.path.join('.')
        : fallbackTarget;
    const errorMessage = issue ? issue.message : 'Validation failed';
    return {
      success: false,
      fieldName,
      errorMessage,
    };
  }
  return {
    success: true,
    data: parsed.data as T,
  };
}
