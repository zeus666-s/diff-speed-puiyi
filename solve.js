// makefun-diff/1 compatible drop-in, optimised.
// Exact same answer as makefun-diff 1.0.0 (see vendor LICENSE/NOTICE in the kit): the greedy
// line Myers with make.fun's tie-break (deletion wins ties), full diagonals, snake extension,
// common prefix/suffix and the same hunk rules. The search keeps typed arrays per depth instead
// of allocating a linked list of path objects for every candidate, which is the baseline's cost.
const KEEP = '=', DELETE = '-', INSERT = '+';
const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

export function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(`${parts[i]}\n`);
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** Runs of the edit script oldTokens -> newTokens, identical to the reference's editRuns. */
function editRuns(oldTokens, newTokens) {
  const oldLen = oldTokens.length;
  const newLen = newTokens.length;
  const maxEdit = oldLen + newLen;
  const offset = maxEdit + 1;
  // V[k+offset] = furthest old position on diagonal k, -2 unreachable.
  const V = new Int32Array(2 * maxEdit + 3).fill(-2);
  V[offset] = -1;
  // Per-depth choice and snake length; index = k + d + 1.
  const choiceTrace = [];
  const snakeTrace = [];

  let x = -1, y = -1, snake = 0;
  while (x + 1 < oldLen && y + 1 < newLen && oldTokens[x + 1] === newTokens[y + 1]) { x++; y++; snake++; }
  V[offset] = x;
  choiceTrace.push(new Int8Array(1));
  snakeTrace.push(new Int32Array(1));
  snakeTrace[0][0] = snake;
  if (x + 1 >= oldLen && y + 1 >= newLen) return reconstruct(0, 0, choiceTrace, snakeTrace);

  for (let d = 1; d <= maxEdit; d++) {
    const ch = new Int8Array(2 * d + 3);
    const sn = new Int32Array(2 * d + 3);
    choiceTrace.push(ch); snakeTrace.push(sn);
    let foundK = 0, found = false;
    for (let k = -d; k <= d; k += 2) {
      const rm = V[offset + k - 1];
      const ap = V[offset + k + 1];
      const canRemove = rm !== -2 && rm + 1 < oldLen;
      const canAdd = ap !== -2 && ap - k < newLen;
      if (!canRemove && !canAdd) { V[offset + k] = -2; continue; }
      // make.fun tie-break: candidate further into the old text; deletion on a tie.
      const byDeletion = canRemove ? rm + 1 : -2;
      const byInsertion = canAdd ? ap : -2;
      let cx, c;
      if (byDeletion >= byInsertion) { cx = rm + 1; c = 1; } // 1 = deletion (parent k-1)
      else { cx = ap; c = -1; }                              // -1 = insertion (parent k+1)
      x = cx; y = x - k; snake = 0;
      while (x + 1 < oldLen && y + 1 < newLen && oldTokens[x + 1] === newTokens[y + 1]) { x++; y++; snake++; }
      const idx = k + d + 1;
      ch[idx] = c; sn[idx] = snake;
      V[offset + k] = x;
      if (x + 1 >= oldLen && y + 1 >= newLen) { foundK = k; found = true; break; }
    }
    if (found) return reconstruct(d, foundK, choiceTrace, snakeTrace);
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

function reconstruct(d0, k0, choiceTrace, snakeTrace) {
  const runs = [];
  let d = d0, k = k0;
  while (d > 0) {
    const idx = k + d + 1;
    const s = snakeTrace[d][idx];
    if (s > 0) runs.push({ kind: KEEP, count: s });
    const c = choiceTrace[d][idx];
    runs.push({ kind: c === 1 ? DELETE : INSERT, count: 1 });
    k += c === 1 ? -1 : 1;
    d--;
  }
  const s0 = snakeTrace[0][0];
  if (s0 > 0) runs.push({ kind: KEEP, count: s0 });
  runs.reverse();
  // Coalesce adjacent equal kinds exactly as addToPath does (no answer change, fewer runs).
  const merged = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else merged.push({ kind: r.kind, count: r.count });
  }
  return merged;
}

function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  if (prefix === n && prefix === m) return `${FORMAT} old=${n} new=${m} hunks=0 deleted=0 inserted=0\n`;
  const mid = editRuns(a.slice(prefix, n - suffix), b.slice(prefix, m - suffix));
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 }; changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0], last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}

export function run(input) { return diffPatch(input); }
