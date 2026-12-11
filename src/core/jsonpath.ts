// Minimal JSONPath subset: "$", "$.a.b", "$.a[0]", "$.labels[*].name".
// "[*]" maps over arrays and returns an array.

export function getPath(root: unknown, path: string): unknown {
  if (path === '$' || path === '') return root;
  if (!path.startsWith('$')) throw new Error(`JSONPath must start with $: ${path}`);
  const tokens = tokenize(path.slice(1));
  return walk(root, tokens);
}

type Token = { kind: 'key'; key: string } | { kind: 'index'; index: number } | { kind: 'all' };

function tokenize(rest: string): Token[] {
  const tokens: Token[] = [];
  const re = /\.([A-Za-z0-9_$-]+)|\[(\d+)\]|\[\*\]|\["([^"]+)"\]/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(rest))) {
    if (m.index !== consumed) throw new Error(`Bad JSONPath near "${rest.slice(consumed)}"`);
    consumed = re.lastIndex;
    if (m[1] !== undefined) tokens.push({ kind: 'key', key: m[1] });
    else if (m[2] !== undefined) tokens.push({ kind: 'index', index: Number(m[2]) });
    else if (m[3] !== undefined) tokens.push({ kind: 'key', key: m[3] });
    else tokens.push({ kind: 'all' });
  }
  if (consumed !== rest.length) throw new Error(`Bad JSONPath near "${rest.slice(consumed)}"`);
  return tokens;
}

function walk(value: unknown, tokens: Token[]): unknown {
  if (tokens.length === 0) return value;
  const [t, ...rest] = tokens as [Token, ...Token[]];
  if (t.kind === 'all') {
    if (!Array.isArray(value)) return undefined;
    return value.map((v) => walk(v, rest));
  }
  if (value === null || value === undefined) return undefined;
  if (t.kind === 'index') {
    return Array.isArray(value) ? walk(value[t.index], rest) : undefined;
  }
  if (typeof value !== 'object') return undefined;
  return walk((value as Record<string, unknown>)[t.key], rest);
}
