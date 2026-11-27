/**
 * Writes tuning values back into the `defaults` object in src/tuning.ts, so tweaks made in the debug
 * panel can be made permanent. Only literal values are replaced; comments, ordering, types and
 * formatting stay exactly as they are. Used by the dev server (vite.config.ts), never in the game build.
 */

type Values = Record<string, Record<string, unknown>>;

function literal(v: unknown): string | null {
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number' && Number.isFinite(v)) return String(Number(v.toPrecision(6)));
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  return null;
}

/** Returns the new source and the list of `section.key` paths whose value changed. */
export function writeTuning(src: string, values: Values): { src: string; changed: string[] } {
  const lines = src.split('\n');
  const start = lines.findIndex((l) => /^const defaults = \{/.test(l));
  if (start < 0) throw new Error('defaults object not found in tuning.ts');
  const changed: string[] = [];
  let section: string | null = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\};/.test(line)) break;
    const open = /^ {2}(\w+): \{/.exec(line);
    if (open) {
      section = open[1];
      continue;
    }
    if (/^ {2}\},?/.test(line)) {
      section = null;
      continue;
    }
    if (!section) continue;
    // `    key: value,  // comment`  (a string value may carry an `as 'a' | 'b'` type)
    const m = /^( {4})(\w+): ('(?:[^'\\]|\\.)*'(?: as [^,]+)?|[^,]+),(.*)$/.exec(line);
    if (!m) continue;
    const [, indent, key, expr, rest] = m;
    const want = values[section]?.[key];
    if (want === undefined) continue;
    const lit = literal(want);
    if (lit === null) continue;
    let next: string;
    if (expr.startsWith("'")) {
      const q = /^'(?:[^'\\]|\\.)*'/.exec(expr)![0];
      if (typeof want !== 'string' || q === lit) continue;
      next = lit + expr.slice(q.length);
    } else {
      if (typeof want === 'string') continue;
      const old = expr.trim();
      if (old === lit || (typeof want === 'number' && Number(old) === want)) continue;
      next = lit;
    }
    lines[i] = `${indent}${key}: ${next},${rest}`;
    changed.push(`${section}.${key}`);
  }
  return { src: lines.join('\n'), changed };
}
