/**
 * Minimal line diff (LCS) for comparing two Caddy JSON configs.
 */

/** Pretty JSON with object keys sorted, so key order does not show as a change. */
export function canonicalPretty(value) {
  const sort = (v) => {
    if (Array.isArray(v)) return v.map(sort)
    if (v && typeof v === 'object') {
      return Object.keys(v).sort().reduce((o, k) => { o[k] = sort(v[k]); return o }, {})
    }
    return v
  }
  return JSON.stringify(sort(value ?? null), null, 2)
}

/**
 * @param {string} a old text
 * @param {string} b new text
 * @param {number} context unchanged lines kept around each change
 * @returns {{lines: Array<{type: ' '|'-'|'+'|'…', text: string}>, added: number, removed: number}}
 */
export function lineDiff(a, b, context = 3) {
  const x = a.split('\n')
  const y = b.split('\n')

  // trim common prefix/suffix to keep the LCS table small
  let pre = 0
  while (pre < x.length && pre < y.length && x[pre] === y[pre]) pre++
  let suf = 0
  while (suf < x.length - pre && suf < y.length - pre && x[x.length - 1 - suf] === y[y.length - 1 - suf]) suf++
  const xs = x.slice(pre, x.length - suf)
  const ys = y.slice(pre, y.length - suf)

  const n = xs.length
  const m = ys.length
  const ops = []
  if (n * m > 4_000_000) {
    // too big for a table: show as replaced
    xs.forEach(t => ops.push({ type: '-', text: t }))
    ys.forEach(t => ops.push({ type: '+', text: t }))
  } else {
    const w = m + 1
    const t = new Uint32Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        t[i * w + j] = xs[i] === ys[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (xs[i] === ys[j]) { ops.push({ type: ' ', text: xs[i] }); i++; j++ }
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) { ops.push({ type: '-', text: xs[i++] }) }
      else { ops.push({ type: '+', text: ys[j++] }) }
    }
    while (i < n) ops.push({ type: '-', text: xs[i++] })
    while (j < m) ops.push({ type: '+', text: ys[j++] })
  }

  const all = [
    ...x.slice(0, pre).map(text => ({ type: ' ', text })),
    ...ops,
    ...x.slice(x.length - suf).map(text => ({ type: ' ', text }))
  ]

  // keep only `context` unchanged lines around changes
  const keep = new Array(all.length).fill(false)
  all.forEach((l, k) => {
    if (l.type !== ' ') {
      for (let d = Math.max(0, k - context); d <= Math.min(all.length - 1, k + context); d++) keep[d] = true
    }
  })
  const lines = []
  let skipped = 0
  all.forEach((l, k) => {
    if (keep[k]) {
      if (skipped) lines.push({ type: '…', text: `… ${skipped} unchanged line${skipped > 1 ? 's' : ''}` })
      skipped = 0
      lines.push(l)
    } else {
      skipped++
    }
  })
  if (skipped && lines.length) lines.push({ type: '…', text: `… ${skipped} unchanged line${skipped > 1 ? 's' : ''}` })

  return {
    lines,
    added: ops.filter(o => o.type === '+').length,
    removed: ops.filter(o => o.type === '-').length
  }
}
