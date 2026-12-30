import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as E from '../public/engine.js'

const bank = JSON.parse(readFileSync(new URL('../public/bank.json', import.meta.url)))
const seeded = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const LEVEL = { easy: -1, medium: 0, hard: 1 }

function sit(ability, seed, outline = 2024) {
  const random = seeded(seed)
  const items = []
  for (;;) {
    const q = E.nextExamQuestion(bank, items, outline, {}, random)
    items.push({ id: q.id, domain: q.domain, level: q.level, only2027: q.only2027, ok: random() < 1 / (1 + Math.exp(LEVEL[q.level] - ability)) })
    const end = E.verdict(items)
    if (end) return { ...end, items }
  }
}

test('grading', () => {
  const pick = (kind) => bank.find((q) => q.kind === kind)
  assert.equal(E.grade(pick('choice'), pick('choice').answer), true)
  assert.equal(E.grade(pick('choice'), null), false)
  const o = pick('order')
  assert.equal(E.grade(o, o.items.map((_, i) => i)), true)
  assert.equal(E.grade(o, o.items.map((_, i) => i).reverse()), false)
  assert.equal(E.grade(o, [0]), false)
  assert.equal(E.grade(pick('match'), null), false)
})

test('an ordering question is never shown already solved', () => {
  const o = bank.find((q) => q.kind === 'order')
  for (let s = 0; s < 500; s++) assert.notDeepEqual(E.displayOrder(o, seeded(s)), o.items.map((_, i) => i))
})

test('strong candidates pass and weak ones fail', () => {
  const rate = (ability) => Array.from({ length: 40 }, (_, s) => sit(ability, s)).filter((r) => r.pass).length / 40
  assert.ok(rate(E.PASS_POINT + 1) >= 0.95)
  assert.ok(rate(E.PASS_POINT - 1) <= 0.05)
  const border = rate(E.PASS_POINT)
  assert.ok(border > 0.2 && border < 0.8, `borderline pass rate ${border}`)
})

test('exam length, first item, no repeats and domain weights', () => {
  for (const outline of [2024, 2027]) for (let s = 0; s < 15; s++) {
    const { items } = sit(E.PASS_POINT + (s % 3) * 0.5 - 0.5, s, outline)
    assert.ok(items.length >= 100 && items.length <= 150)
    assert.equal(items[0].level, 'easy')
    assert.equal(new Set(items.map((i) => i.id)).size, items.length)
    if (outline === 2024) assert.ok(items.every((i) => !i.only2027))
    for (const d of Object.keys(E.DOMAINS)) {
      const share = (100 * items.filter((i) => i.domain === Number(d)).length) / items.length
      assert.ok(Math.abs(share - E.OUTLINES[outline][d]) < 1.6, `domain ${d}: ${share}`)
    }
  }
})

test('time-out rules', () => {
  const items = (n, ok) => Array.from({ length: n }, () => ({ level: 'medium', ok }))
  assert.equal(E.verdict(items(99, true)), null)
  assert.deepEqual(E.verdict(items(99, true), true), { pass: false, reason: 'time-too-few' })
  assert.deepEqual(E.verdict(items(100, true)), { pass: true, reason: 'confident' })
  const even = Array.from({ length: 110 }, (_, i) => ({ level: 'medium', ok: i % 10 < 7 }))
  assert.equal(E.verdict(even), null)
  assert.equal(E.verdict(even, true).reason, 'time')
})

test('review schedule: 1, 3, 7 and 14 days, then finished', () => {
  const t0 = 1.8e12
  const tries = [{ qid: 'a', at: t0, ok: 0, guess: 0 }]
  assert.ok(E.isDue(E.summarize(tries).a, t0))
  let at = t0 + 1000
  for (const days of [1, 3, 7, 14]) {
    tries.push({ qid: 'a', at, ok: 1, guess: 0 })
    const s = E.summarize(tries).a
    assert.equal(s.due, at + days * E.DAY)
    tries.push({ qid: 'a', at: at + 5000, ok: 1, guess: 0 }) // cramming does not advance the schedule
    assert.equal(E.summarize(tries).a.due, s.due)
    at = s.due
  }
  tries.push({ qid: 'a', at, ok: 1, guess: 0 })
  assert.equal(E.summarize(tries).a.due, null)
  assert.equal(E.isDue(E.summarize([{ qid: 'b', at: t0, ok: 1, guess: 1 }]).b, t0), true) // a guess comes back
  assert.equal(E.summarize([{ qid: 'c', at: t0, ok: 1, guess: 0 }]).c.due, null)
})

test('readiness needs enough first tries in every domain', () => {
  const progress = {}
  assert.equal(E.readiness(bank, progress, 2024).overall, null)
  for (let d = 1; d <= 8; d++) bank.filter((q) => q.domain === d && !q.only2027).slice(0, 20).forEach((q, i) => { progress[q.id] = { first: i < 15, firstAt: i } })
  assert.ok(Math.abs(E.readiness(bank, progress, 2024).overall - 0.75) < 1e-9)
})

test('practice picks the right number without repeats', () => {
  const picked = E.pickPractice(bank, 50, 2024, seeded(1))
  assert.equal(new Set(picked.map((q) => q.id)).size, 50)
  assert.equal(picked.filter((q) => q.domain === 1).length, 8)
  assert.equal(E.pickPractice(bank.slice(0, 5), 50, 2024).length, 5)
})

test('outline follows the exam date', () => {
  assert.equal(E.outlineFor(null), 2024)
  assert.equal(E.outlineFor('2027-04-14'), 2024)
  assert.equal(E.outlineFor('2027-04-15'), 2027)
})
