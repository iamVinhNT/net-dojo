/**
 * A small, dependency-free evaluator for the kubectl-style JSONPath expression subset.
 * Subset supported:
 *  - Outer braces: {...}
 *  - Dotted fields: .metadata.name, .apiVersion
 *  - Quoted keys with dots: ['kubernetes.io/created-by'] or ["app.kubernetes.io/name"]
 *  - Escaped keys with dots: .metadata.labels.foo\.bar
 *  - Array index: [0], [1]
 *  - Star wildcard: [*]
 *  - Filter with equality: [?(@.field == "value")]
 */

export interface JsonPathValidationResult {
  valid: boolean;
  error?: string;
}

export type JsonPathSegment =
  | { type: 'field'; name: string }
  | { type: 'index'; index: number }
  | { type: 'wildcard' }
  | { type: 'filter'; fieldPath: string[]; expected: string | number | boolean };

/**
 * Validates whether an expression belongs to the supported kubectl JSONPath subset.
 */
export function validateJsonPath(expr: string): JsonPathValidationResult {
  if (typeof expr !== 'string') {
    return { valid: false, error: 'JSONPath expression must be a string' };
  }

  const trimmed = expr.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return {
      valid: false,
      error: `JSONPath expression must be enclosed in braces '{...}': got "${expr}"`,
    };
  }

  const inner = trimmed.slice(1, -1).trim();
  if (inner === '') {
    return { valid: false, error: 'JSONPath expression inside braces is empty' };
  }

  try {
    parseSegments(inner);
    return { valid: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { valid: false, error: msg };
  }
}

/**
 * Parses inner expression (without braces) into AST segments.
 */
export function parseSegments(inner: string): JsonPathSegment[] {
  const segments: JsonPathSegment[] = [];
  let pos = 0;
  const len = inner.length;

  if (inner.charAt(0) !== '.' && inner.charAt(0) !== '[') {
    throw new Error(`JSONPath must start with '.' or '[': got "${inner}"`);
  }

  while (pos < len) {
    const ch = inner.charAt(pos);

    if (ch === '.') {
      pos++;
      if (pos >= len) {
        throw new Error('Trailing dot in JSONPath expression');
      }

      if (inner.charAt(pos) === '[') {
        // e.g. .[0]
        continue;
      }

      // Read field name until next '.', '[', or end
      let fieldName = '';
      while (pos < len && inner.charAt(pos) !== '.' && inner.charAt(pos) !== '[') {
        if (inner.charAt(pos) === '\\') {
          pos++;
          if (pos >= len) {
            throw new Error('Incomplete escape sequence in field name');
          }
          fieldName += inner.charAt(pos);
          pos++;
        } else {
          fieldName += inner.charAt(pos);
          pos++;
        }
      }

      if (fieldName === '') {
        throw new Error(`Empty field name at position ${pos} in "${inner}"`);
      }

      segments.push({ type: 'field', name: fieldName });
    } else if (ch === '[') {
      pos++;
      if (pos >= len) {
        throw new Error('Unterminated bracket in JSONPath expression');
      }

      const bracketFirst = inner.charAt(pos);
      if (bracketFirst === '*') {
        pos++;
        if (pos >= len || inner.charAt(pos) !== ']') {
          throw new Error('Expected "]" after "*"');
        }
        pos++;
        segments.push({ type: 'wildcard' });
      } else if (bracketFirst === '?') {
        // Filter: [?(@.field == "value")]
        pos++;
        if (pos >= len || inner.charAt(pos) !== '(') {
          throw new Error('Expected "(" after "[?"');
        }
        pos++;

        // Skip whitespace
        while (pos < len && /\s/.test(inner.charAt(pos))) pos++;

        if (!inner.slice(pos).startsWith('@.')) {
          throw new Error('Filter must start with "@."');
        }
        pos += 2;

        // Read field path
        let filterField = '';
        while (pos < len && inner.charAt(pos) !== '=' && !/\s/.test(inner.charAt(pos))) {
          filterField += inner.charAt(pos);
          pos++;
        }

        if (filterField === '') {
          throw new Error('Empty field in filter expression');
        }

        while (pos < len && /\s/.test(inner.charAt(pos))) pos++;

        if (!inner.slice(pos).startsWith('==')) {
          throw new Error('Filter only supports "==" operator');
        }
        pos += 2;

        while (pos < len && /\s/.test(inner.charAt(pos))) pos++;

        // Read literal: string ("..." or '...'), number, or boolean
        let expected: string | number | boolean;
        const literalQuote = inner.charAt(pos);
        if (literalQuote === '"' || literalQuote === "'") {
          pos++;
          let strVal = '';
          while (pos < len && inner.charAt(pos) !== literalQuote) {
            if (inner.charAt(pos) === '\\') {
              pos++;
              if (pos >= len) throw new Error('Unterminated escape in string literal');
              strVal += inner.charAt(pos);
              pos++;
            } else {
              strVal += inner.charAt(pos);
              pos++;
            }
          }
          if (pos >= len || inner.charAt(pos) !== literalQuote) {
            throw new Error('Unterminated string literal in filter');
          }
          pos++; // skip closing quote
          expected = strVal;
        } else {
          let token = '';
          while (pos < len && inner.charAt(pos) !== ')' && !/\s/.test(inner.charAt(pos))) {
            token += inner.charAt(pos);
            pos++;
          }
          if (token === 'true') {
            expected = true;
          } else if (token === 'false') {
            expected = false;
          } else if (/^-?\d+(\.\d+)?$/.test(token)) {
            expected = Number(token);
          } else {
            throw new Error(`Unsupported literal in filter: "${token}"`);
          }
        }

        while (pos < len && /\s/.test(inner.charAt(pos))) pos++;

        if (pos >= len || inner.charAt(pos) !== ')') {
          throw new Error('Expected ")" to close filter');
        }
        pos++;

        while (pos < len && /\s/.test(inner.charAt(pos))) pos++;

        if (pos >= len || inner.charAt(pos) !== ']') {
          throw new Error('Expected "]" to close bracket expression');
        }
        pos++;

        segments.push({
          type: 'filter',
          fieldPath: filterField.split('.'),
          expected,
        });
      } else if (bracketFirst === '"' || bracketFirst === "'") {
        // Quoted key: ['foo.bar']
        const quote = bracketFirst;
        pos++;
        let key = '';
        while (pos < len && inner.charAt(pos) !== quote) {
          if (inner.charAt(pos) === '\\') {
            pos++;
            if (pos >= len) throw new Error('Unterminated escape in bracket key');
            key += inner.charAt(pos);
            pos++;
          } else {
            key += inner.charAt(pos);
            pos++;
          }
        }
        if (pos >= len || inner.charAt(pos) !== quote) {
          throw new Error('Unterminated quote in bracket key');
        }
        pos++; // skip closing quote

        if (pos >= len || inner.charAt(pos) !== ']') {
          throw new Error('Expected "]" after quoted bracket key');
        }
        pos++;

        segments.push({ type: 'field', name: key });
      } else if (/^\d/.test(bracketFirst)) {
        // Array index: [0]
        let numStr = '';
        while (pos < len && /^\d$/.test(inner.charAt(pos))) {
          numStr += inner.charAt(pos);
          pos++;
        }
        if (pos >= len || inner.charAt(pos) !== ']') {
          throw new Error('Expected "]" after array index');
        }
        pos++;
        segments.push({ type: 'index', index: parseInt(numStr, 10) });
      } else {
        throw new Error(`Unexpected character in bracket at position ${pos}: "${bracketFirst}"`);
      }
    } else {
      throw new Error(`Unexpected character at position ${pos}: "${ch}"`);
    }
  }

  return segments;
}

/**
 * Formats a value according to kubectl jsonpath conventions:
 * - strings as is
 * - numbers and booleans as text
 * - null as "null"
 * - objects as JSON string
 */
export function formatKubectlScalar(val: unknown): string {
  if (typeof val === 'string') {
    return val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (val === null) {
    return 'null';
  }
  if (typeof val === 'object') {
    return JSON.stringify(val);
  }
  return String(val);
}

/**
 * Evaluates a kubectl JSONPath expression against a JSON target object.
 * Returns a list of rendered string values. If nothing matches, returns [].
 */
export function evaluate(expr: string, json: unknown): string[] {
  if (json === null || json === undefined) {
    return [];
  }

  const validation = validateJsonPath(expr);
  if (!validation.valid) {
    return [];
  }

  const inner = expr.trim().slice(1, -1).trim();
  const segments = parseSegments(inner);

  let current: unknown[] = [json];

  for (const segment of segments) {
    const next: unknown[] = [];

    for (const item of current) {
      if (item === null || item === undefined) {
        continue;
      }

      if (segment.type === 'field') {
        if (typeof item === 'object' && !Array.isArray(item) && Object.hasOwn(item, segment.name)) {
          next.push((item as Record<string, unknown>)[segment.name]);
        }
      } else if (segment.type === 'index') {
        if (Array.isArray(item)) {
          if (segment.index >= 0 && segment.index < item.length) {
            next.push(item[segment.index]);
          }
        }
      } else if (segment.type === 'wildcard') {
        if (Array.isArray(item)) {
          next.push(...item);
        } else if (typeof item === 'object') {
          next.push(...Object.values(item as Record<string, unknown>));
        }
      } else if (segment.type === 'filter') {
        if (Array.isArray(item)) {
          for (const elem of item) {
            if (elem && typeof elem === 'object') {
              let val: unknown = elem;
              for (const f of segment.fieldPath) {
                if (val && typeof val === 'object' && !Array.isArray(val) && Object.hasOwn(val, f)) {
                  val = (val as Record<string, unknown>)[f];
                } else {
                  val = undefined;
                  break;
                }
              }

              if (val !== undefined && String(val) === String(segment.expected)) {
                next.push(elem);
              }
            }
          }
        }
      }
    }

    current = next;
    if (current.length === 0) {
      break;
    }
  }

  return current
    .filter((v) => v !== undefined)
    .map(formatKubectlScalar);
}

export type StrictEvaluation =
  | { ok: true; values: unknown[]; missing: number }
  | { ok: false; error: string };

/**
 * Strict evaluation for per-item checks. Unlike evaluate(), it returns the raw typed values
 * (not their rendered text) and never hides a gap: every node that lacks the next step
 * (absent field, index out of range, wildcard over a scalar, null) adds one to `missing`,
 * so a wildcard cannot skip an element that has no value. A wildcard over an empty list
 * yields no value and no missing leaf; the caller treats "no values" as a failure.
 * Filter expressions are rejected because they can pre-select passing values.
 */
export function evaluateStrict(expr: string, json: unknown): StrictEvaluation {
  const validation = validateJsonPath(expr);
  if (!validation.valid) {
    return { ok: false, error: validation.error ?? 'invalid JSONPath expression' };
  }
  const segments = parseSegments(expr.trim().slice(1, -1).trim());
  if (segments.some((seg) => seg.type === 'filter')) {
    return {
      ok: false,
      error: 'filter expressions are not allowed in per-item checks (they can hide failing values)',
    };
  }

  let current: unknown[] = [json];
  let missing = 0;
  for (const segment of segments) {
    const next: unknown[] = [];
    for (const node of current) {
      if (node === null || node === undefined || typeof node !== 'object') {
        missing++;
      } else if (segment.type === 'field') {
        if (!Array.isArray(node) && Object.hasOwn(node, segment.name)) {
          next.push((node as Record<string, unknown>)[segment.name]);
        } else {
          missing++;
        }
      } else if (segment.type === 'index') {
        if (Array.isArray(node) && segment.index >= 0 && segment.index < node.length) {
          next.push(node[segment.index]);
        } else {
          missing++;
        }
      } else if (segment.type === 'wildcard') {
        next.push(...(Array.isArray(node) ? node : Object.values(node)));
      }
    }
    current = next;
  }
  return { ok: true, values: current, missing };
}
