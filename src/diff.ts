type Edit<T> = { t: ' ' | '-' | '+'; v: T };

/** Longest-common-subsequence diff. Returns `undefined` when the inputs are too large to diff exactly. */
function lcsDiff(a: string[], b: string[], maxCells: number): Edit<string>[] | undefined {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  if (n * m > maxCells) return undefined;

  const edits: Edit<string>[] = a.slice(0, start).map((v) => ({ t: ' ', v }));
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = midA[i] === midB[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      edits.push({ t: ' ', v: midA[i++]! });
      j++;
    } else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) {
      edits.push({ t: '-', v: midA[i++]! });
    } else {
      edits.push({ t: '+', v: midB[j++]! });
    }
  }
  while (i < n) edits.push({ t: '-', v: midA[i++]! });
  while (j < m) edits.push({ t: '+', v: midB[j++]! });
  edits.push(...a.slice(endA).map((v) => ({ t: ' ' as const, v })));
  return edits;
}

function diffLines(a: string[], b: string[]): Edit<string>[] {
  return (
    lcsDiff(a, b, 4_000_000) ?? [
      // Too large for an exact diff: show everything as replaced.
      ...a.map((v) => ({ t: '-' as const, v })),
      ...b.map((v) => ({ t: '+' as const, v })),
    ]
  );
}

/** Makes whitespace visible so whitespace-only changes are not invisible in the diff. */
const visible = (ws: string) => ws.replace(/ /g, '·').replace(/\t/g, '→');
const showTrailing = (line: string) => line.replace(/[ \t]+$/, visible);

/** Lines at least this long get an inline word diff instead of separate `-` and `+` lines. */
const INLINE_MIN_LENGTH = 60;
/** Unchanged text kept on each side of a change in an inline diff. */
const INLINE_CONTEXT = 40;

/** The first ~INLINE_CONTEXT characters, cut at a word boundary when one is near. */
function head(v: string): string {
  const cut = v.lastIndexOf(' ', INLINE_CONTEXT);
  return v.slice(0, cut >= INLINE_CONTEXT / 2 ? cut : INLINE_CONTEXT);
}

/** The last ~INLINE_CONTEXT characters, cut at a word boundary when one is near. */
function tail(v: string): string {
  const from = v.length - INLINE_CONTEXT;
  const cut = v.indexOf(' ', from);
  return v.slice(cut !== -1 && cut <= from + INLINE_CONTEXT / 2 ? cut + 1 : from);
}

const tokenize = (line: string) => line.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

/**
 * Marks the changed words in a pair of similar long lines, e.g. `at most [-three-]{+five+} sentences`.
 * Returns `undefined` when the lines are short or too different for an inline diff to help.
 */
export function inlineDiff(before: string, after: string): string | undefined {
  if (Math.max(before.length, after.length) < INLINE_MIN_LENGTH) return undefined;
  const a = tokenize(before);
  const b = tokenize(after);
  const edits = lcsDiff(a, b, 250_000);
  if (!edits) return undefined;

  const same = edits.filter((e) => e.t === ' ').reduce((n, e) => n + e.v.length, 0);
  if (same / Math.max(before.length, after.length) < 0.5) return undefined;

  // Group consecutive edits of the same kind into segments.
  const segments: Array<{ t: ' ' | '-' | '+'; v: string }> = [];
  for (const e of edits) {
    const last = segments[segments.length - 1];
    if (last && last.t === e.t) last.v += e.v;
    else segments.push({ ...e });
  }

  return segments
    .map((seg, i) => {
      if (seg.t !== ' ') {
        const text = /^\s+$/.test(seg.v) ? visible(seg.v) : seg.v;
        return seg.t === '-' ? `[-${text}-]` : `{+${text}+}`;
      }
      // Shorten long unchanged stretches, keeping some context next to each change.
      const first = i === 0;
      const last = i === segments.length - 1;
      const v = seg.v;
      const slack = 15; // don't shorten when it would only save a few characters
      if (first && last) return v;
      if (first) return v.length > INLINE_CONTEXT + slack ? '…' + tail(v) : v;
      if (last) return v.length > INLINE_CONTEXT + slack ? head(v) + '…' : v;
      return v.length > INLINE_CONTEXT * 2 + slack ? head(v) + ' … ' + tail(v) : v;
    })
    .join('');
}

type Op = { t: ' ' | '-' | '+' | '~'; line: string };

/** Turns runs of removed lines followed by added lines into inline `~` lines where that reads better. */
function withInlineChanges(edits: Edit<string>[]): Op[] {
  const ops: Op[] = [];
  let i = 0;
  while (i < edits.length) {
    if (edits[i]!.t !== '-') {
      ops.push({ t: edits[i]!.t, line: edits[i]!.v });
      i++;
      continue;
    }
    const removed: string[] = [];
    while (i < edits.length && edits[i]!.t === '-') removed.push(edits[i++]!.v);
    const added: string[] = [];
    while (i < edits.length && edits[i]!.t === '+') added.push(edits[i++]!.v);

    const pairs = Math.min(removed.length, added.length);
    const inline = Array.from({ length: pairs }, (_, k) => inlineDiff(removed[k]!, added[k]!));
    if (pairs > 0 && inline.every((x) => x !== undefined)) {
      ops.push(...inline.map((line) => ({ t: '~' as const, line: line! })));
      ops.push(...removed.slice(pairs).map((line) => ({ t: '-' as const, line })));
      ops.push(...added.slice(pairs).map((line) => ({ t: '+' as const, line })));
    } else {
      ops.push(...removed.map((line) => ({ t: '-' as const, line })));
      ops.push(...added.map((line) => ({ t: '+' as const, line })));
    }
  }
  return ops;
}

/**
 * Unified diff (`@@ -a,b +c,d @@` hunks) of two texts, with `context` unchanged lines around each change.
 * Similar long lines are shown once with inline markers: `~ at most [-three-]{+five+} sentences`.
 */
export function unifiedDiff(before: string, after: string, context = 3): string {
  const ops = withInlineChanges(diffLines(before.split('\n'), after.split('\n')));

  // Line numbers in `before`/`after` reached just before each op.
  const posA: number[] = [];
  const posB: number[] = [];
  let a = 0;
  let b = 0;
  for (const op of ops) {
    posA.push(a);
    posB.push(b);
    if (op.t !== '+') a++;
    if (op.t !== '-') b++;
  }

  const ranges: Array<[number, number]> = [];
  ops.forEach((op, i) => {
    if (op.t === ' ') return;
    const from = Math.max(0, i - context);
    const to = Math.min(ops.length, i + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  });

  const out: string[] = [];
  for (const [from, to] of ranges) {
    const slice = ops.slice(from, to);
    const countA = slice.filter((o) => o.t !== '+').length;
    const countB = slice.filter((o) => o.t !== '-').length;
    out.push(`@@ -${posA[from]! + 1},${countA} +${posB[from]! + 1},${countB} @@`);
    for (const op of slice) {
      const line = op.t === '-' || op.t === '+' ? showTrailing(op.line) : op.line;
      out.push(op.t + ' ' + line);
    }
  }
  return out.join('\n');
}
