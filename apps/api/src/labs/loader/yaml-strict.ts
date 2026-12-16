import { isScalar, parseAllDocuments, visit } from 'yaml';

export interface StrictYaml {
  /** Plain JS values of the documents (null for empty ones). Only meaningful when problems is empty. */
  docs: unknown[];
  problems: string[];
}

export interface StrictSingleYaml {
  value?: unknown;
  problems: string[];
}

/**
 * Text that different YAML parsers split into lines differently (U+0085, U+2028, U+2029, lone CR),
 * a BOM after the first character, or YAML directives (%YAML, %TAG).
 */
export function ambiguousTextProblems(text: string): string[] {
  const problems: string[] = [];
  if (/[\u0085\u2028\u2029]/.test(text)) {
    problems.push('contains U+0085, U+2028 or U+2029 (ambiguous line breaks)');
  }
  if (/\r(?!\n)/.test(text)) {
    problems.push('contains a lone CR (ambiguous line break)');
  }
  if (text.indexOf('\uFEFF', 1) !== -1) {
    problems.push('contains a byte order mark after the first character');
  }
  if (/^%/m.test(text)) {
    problems.push('contains a YAML directive (%YAML or %TAG)');
  }
  return problems;
}

/**
 * Parses YAML strictly: rejects syntax errors (including duplicate keys), `<<` merge keys,
 * non-scalar keys, anchors, aliases, and explicit/unknown tags.
 */
export function parseStrictYaml(text: string): StrictYaml {
  const docs: unknown[] = [];
  const problems: string[] = ambiguousTextProblems(text);
  if (problems.length > 0) return { docs, problems };

  parseAllDocuments(text).forEach((doc, i) => {
    const where = `document ${i + 1}`;
    if (doc.errors.length > 0) {
      problems.push(`YAML syntax error in ${where}: ${doc.errors[0]?.message ?? 'unknown error'}`);
      return;
    }
    const found = new Set<string>();
    visit(doc, {
      Alias: () => {
        found.add('alias');
      },
      Pair: (_k, pair) => {
        if (!isScalar(pair.key)) found.add('non-scalar key');
        else if (pair.key.value === '<<' || typeof pair.key.value === 'symbol') found.add('merge key (<<)');
        else if (pair.key.value === '__proto__') found.add('__proto__ key');
      },
      Node: (_k, node) => {
        if ('anchor' in node && node.anchor) found.add('anchor');
        if ('tag' in node && node.tag) found.add(`explicit tag (${node.tag})`);
      },
    });
    if (found.size > 0) {
      problems.push(`${where} uses ${[...found].join(', ')}, which are not allowed`);
      return;
    }
    docs.push(doc.toJS() as unknown);
  });

  return { docs, problems };
}

/** Parses a single-document YAML file strictly. */
export function parseStrictSingleYaml(text: string): StrictSingleYaml {
  const { docs, problems } = parseStrictYaml(text);
  if (problems.length > 0) return { problems };
  if (docs.length === 0) return { problems: ['YAML document is empty'] };
  if (docs.length > 1) return { problems: ['Expected a single YAML document, found multiple'] };
  return { value: docs[0], problems: [] };
}
