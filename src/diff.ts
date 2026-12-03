type Op = { t: ' ' | '-' | '+'; line: string };

/** Above this many cells the LCS table gets too large; fall back to "all removed, all added". */
const MAX_CELLS = 4_000_000;

function diffLines(a: string[], b: string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const ops: Op[] = a.slice(0, start).map((line) => ({ t: ' ', line }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;

  if (n * m > MAX_CELLS) {
    ops.push(...midA.map((line) => ({ t: '-' as const, line })), ...midB.map((line) => ({ t: '+' as const, line })));
  } else {
    // lcs[i][j] = LCS length of midA[i..] and midB[j..]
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
        ops.push({ t: ' ', line: midA[i++]! });
        j++;
      } else if (lcs[(i + 1) * w + j]! >= lcs[i * w + j + 1]!) {
        ops.push({ t: '-', line: midA[i++]! });
      } else {
        ops.push({ t: '+', line: midB[j++]! });
      }
    }
    while (i < n) ops.push({ t: '-', line: midA[i++]! });
    while (j < m) ops.push({ t: '+', line: midB[j++]! });
  }

  ops.push(...a.slice(endA).map((line) => ({ t: ' ' as const, line })));
  return ops;
}

/** Makes trailing whitespace visible so whitespace-only changes are not invisible in the diff. */
const showTrailing = (line: string) =>
  line.replace(/[ \t]+$/, (ws) => ws.replace(/ /g, '·').replace(/\t/g, '→'));

/** Unified diff (`@@ -a,b +c,d @@` hunks) of two texts, with `context` unchanged lines around each change. */
export function unifiedDiff(before: string, after: string, context = 3): string {
  const ops = diffLines(before.split('\n'), after.split('\n'));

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
    for (const op of slice) out.push(op.t + ' ' + (op.t === ' ' ? op.line : showTrailing(op.line)));
  }
  return out.join('\n');
}
