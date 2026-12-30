// Merges the RickPack question bank (CC BY 4.0) with our own questions into public/bank.json.
// Fails on any structural error, so a bad edit never reaches the app.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { matching, ordering, outline2027 } from '../content/extra-mc.mjs'

const root = new URL('..', import.meta.url)
const LETTERS = ['A', 'B', 'C', 'D']
const out = []

const dir = new URL('content/rickpack/batches/', root)
for (const file of readdirSync(dir).sort()) {
  for (const q of JSON.parse(readFileSync(new URL(file, dir), 'utf8'))) {
    out.push({
      id: q.id, kind: 'choice', domain: q.domain, topic: q.subtopic, level: q.difficulty, source: 'rickpack',
      stem: q.stem, options: LETTERS.map((l) => ({ id: l, text: q.options[l], why: q.distractor_rationales[l] ?? null })),
      answer: q.answer, explain: q.explanation,
    })
  }
}

const number = (n) => String(n + 1).padStart(3, '0')
outline2027.forEach(([domain, topic, level, stem, right, wrong, explain], i) => {
  const id = `N-${number(i)}`
  // The correct option is written first in the source. Give it a stable, spread-out position.
  const all = [{ text: right, why: null }, ...wrong.map(([text, why]) => ({ text, why }))]
  const spot = createHash('sha256').update(id).digest()[0] % 4
  all.splice(spot, 0, all.shift())
  out.push({ id, kind: 'choice', domain, topic, level, source: 'own', only2027: true, stem,
    options: all.map((o, k) => ({ id: LETTERS[k], ...o })), answer: LETTERS[spot], explain })
})
ordering.forEach(([domain, topic, level, stem, items, explain], i) =>
  out.push({ id: `O-${number(i)}`, kind: 'order', domain, topic, level, source: 'own', stem, items, explain }))
matching.forEach(([domain, topic, level, stem, pairs, explain, only2027], i) =>
  out.push({ id: `M-${number(i)}`, kind: 'match', domain, topic, level, source: 'own', ...(only2027 && { only2027 }), stem, pairs, explain }))

const errors = []
const ids = new Set()
for (const q of out) {
  const bad = (msg) => errors.push(`${q.id}: ${msg}`)
  if (ids.has(q.id)) bad('duplicate id')
  ids.add(q.id)
  if (!(q.domain >= 1 && q.domain <= 8)) bad('domain')
  if (!['easy', 'medium', 'hard'].includes(q.level)) bad('level')
  if (!q.stem || !q.explain || !q.topic) bad('missing text')
  if (q.kind === 'choice') {
    if (q.options.length !== 4 || new Set(q.options.map((o) => o.text)).size !== 4) bad('needs 4 different options')
    if (q.options.some((o) => !o.text)) bad('empty option')
    if (q.options.some((o) => (o.id === q.answer) !== (o.why === null))) bad('each wrong option needs a reason, the correct one has none')
  }
  if (q.kind === 'order' && new Set(q.items).size !== q.items.length) bad('items must differ')
  if (q.kind === 'match' && (new Set(q.pairs.map((p) => p[0])).size !== q.pairs.length || new Set(q.pairs.map((p) => p[1])).size !== q.pairs.length)) bad('pairs must differ')
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
writeFileSync(new URL('public/bank.json', root), JSON.stringify(out))
const count = (f) => Object.entries(Object.groupBy(out, f)).map(([k, v]) => `${k}: ${v.length}`).join(', ')
console.log(`${out.length} questions | ${count((q) => q.kind)} | domain ${count((q) => q.domain)} | ${count((q) => q.source)}`)
