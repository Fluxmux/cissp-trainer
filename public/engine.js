// Pure logic shared by the browser, the server and the tests. No DOM, no I/O.

export const DOMAINS = {
  1: 'Security and Risk Management', 2: 'Asset Security', 3: 'Security Architecture and Engineering',
  4: 'Communication and Network Security', 5: 'Identity and Access Management',
  6: 'Security Assessment and Testing', 7: 'Security Operations', 8: 'Software Development Security',
}
// Average weights from the ISC2 exam outlines.
export const OUTLINES = {
  2024: { 1: 16, 2: 10, 3: 13, 4: 13, 5: 13, 6: 12, 7: 13, 8: 10 },
  2027: { 1: 13.6, 2: 12, 3: 12.8, 4: 12.8, 5: 13.6, 6: 11.2, 7: 12.8, 8: 11.2 },
}
export const OUTLINE_CHANGE = '2027-04-15'
export const outlineFor = (examDate) => (examDate && examDate >= OUTLINE_CHANGE ? 2027 : 2024)

export const EXAM = { min: 100, max: 150, minutes: 180 }
export const DAY = 86_400_000

// ---------- answers ----------

/** Is this answer correct? choice: option id. order / match: array of indexes into items / pairs. */
export function grade(q, answer) {
  if (q.kind === 'choice') return answer === q.answer
  const size = (q.kind === 'order' ? q.items : q.pairs).length
  return Array.isArray(answer) && answer.length === size && answer.every((v, i) => v === i)
}

export function shuffle(list, random = Math.random) {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** The order in which to show the parts of a question. An ordering question never starts solved. */
export function displayOrder(q, random = Math.random) {
  if (q.kind === 'choice') return shuffle(q.options.map((o) => o.id), random)
  const indexes = (q.kind === 'order' ? q.items : q.pairs).map((_, i) => i)
  for (;;) {
    const order = shuffle(indexes, random)
    if (order.some((v, i) => v !== i)) return order
  }
}

// ---------- progress ----------

// After n correct answers in a row, a missed question comes back after this many days. Then it is done.
const REVIEW_DAYS = [0, 1, 3, 7, 14]

/** Attempts, oldest first: {qid, at, ok, guess}. Returns {qid: {n, ok, first, last, lastOk, due}}. */
export function summarize(attempts) {
  const out = {}
  for (const { qid, at, ok, guess } of attempts) {
    const s = (out[qid] ??= { n: 0, ok: 0, first: !!ok && !guess, firstAt: at, last: 0, lastOk: false, step: -1, due: null })
    const known = ok && !guess
    s.n++
    if (ok) s.ok++
    if (!known) s.step = 0
    // Count a correct answer only when the question was due, so that cramming does not finish a review.
    else if (s.step >= 0 && at >= s.due) s.step++
    else if (s.step >= 0) { s.last = at; s.lastOk = true; continue }
    s.last = at
    s.lastOk = !!known
    if (s.step >= REVIEW_DAYS.length) { s.step = -1; s.due = null }
    else if (s.step >= 0) s.due = at + REVIEW_DAYS[s.step] * DAY
  }
  return out
}

export const isDue = (s, now) => !!s && s.due !== null && s.due <= now

/** Score per domain from the most recent first tries. Repeats do not count, because you may remember them. */
export function readiness(bank, progress, outline, window = 40, enough = 15) {
  const weights = OUTLINES[outline]
  const domains = Object.keys(DOMAINS).map((key) => {
    const domain = Number(key)
    const pool = bank.filter((q) => q.domain === domain && (outline === 2027 || !q.only2027))
    const tried = pool.filter((q) => progress[q.id]).map((q) => progress[q.id]).sort((a, b) => b.firstAt - a.firstAt)
    const recent = tried.slice(0, window)
    return {
      domain, weight: weights[domain], total: pool.length, tried: tried.length, sample: recent.length,
      score: recent.length >= enough ? recent.filter((s) => s.first).length / recent.length : null,
    }
  })
  const ready = domains.every((d) => d.score !== null)
  const sum = domains.reduce((n, d) => n + d.weight, 0)
  return { domains, enough, overall: ready ? domains.reduce((n, d) => n + d.weight * d.score, 0) / sum : null }
}

// ---------- practice ----------

/** Pick `count` questions, spread over the chosen domains by exam weight. */
export function pickPractice(pool, count, outline, random = Math.random) {
  const groups = new Map()
  for (const q of shuffle(pool, random)) groups.set(q.domain, [...(groups.get(q.domain) ?? []), q])
  const used = Object.fromEntries([...groups.keys()].map((d) => [d, 0]))
  const picked = []
  while (picked.length < count && groups.size) {
    const domain = mostBehind([...groups.keys()], used, OUTLINES[outline], random)
    picked.push(groups.get(domain).pop())
    used[domain]++
    if (!groups.get(domain).length) groups.delete(domain)
  }
  return shuffle(picked, random)
}

function mostBehind(domains, used, weights, random) {
  const need = (d) => (used[d] + 0.5) / weights[d]
  const lowest = Math.min(...domains.map(need))
  const tied = domains.filter((d) => need(d) - lowest < 1e-9)
  return tied[Math.floor(random() * tied.length)]
}

// ---------- adaptive exam ----------
// A one-parameter (Rasch) model. ISC2 does not publish its item difficulties or its pass point on
// this scale. We assume the difficulties below, and a pass point of 70% correct on medium questions.

const DIFFICULTY = { easy: -1, medium: 0, hard: 1 }
export const PASS_POINT = Math.log(0.7 / 0.3)
const chance = (ability, level) => 1 / (1 + Math.exp(DIFFICULTY[level] - ability))
const GRID = Array.from({ length: 161 }, (_, i) => -4 + i * 0.05)

/** Ability and its standard error, from answers [{level, ok}], with a wide prior around the pass point. */
export function estimate(answers) {
  // Only the number of right and wrong answers per level matters, not their order.
  const counts = {}
  for (const { level, ok } of answers) (counts[level] ??= [0, 0])[ok ? 1 : 0]++
  const logs = GRID.map((t) => Object.entries(counts).reduce(
    (sum, [level, [wrong, right]]) => sum + right * Math.log(chance(t, level)) + wrong * Math.log(1 - chance(t, level)),
    -((t - PASS_POINT) ** 2) / (2 * 1.5 ** 2)))
  const top = Math.max(...logs)
  const weights = logs.map((l) => Math.exp(l - top))
  const total = weights.reduce((a, b) => a + b, 0)
  const ability = GRID.reduce((s, t, i) => s + t * weights[i], 0) / total
  const variance = GRID.reduce((s, t, i) => s + (t - ability) ** 2 * weights[i], 0) / total
  return { ability, error: Math.sqrt(variance) }
}

/** Next exam question: the domain that is furthest behind its weight, then a level that fits the ability. */
export function nextExamQuestion(bank, items, outline, progress = {}, random = Math.random) {
  const used = new Set(items.map((i) => i.id))
  const pool = bank.filter((q) => !used.has(q.id) && (outline === 2027 || !q.only2027))
  if (!pool.length) return null
  const counts = Object.fromEntries(Object.keys(DOMAINS).map((d) => [d, items.filter((i) => i.domain === Number(d)).length]))
  const domain = mostBehind([...new Set(pool.map((q) => q.domain))], counts, OUTLINES[outline], random)
  const { ability } = estimate(items)
  // The real exam starts with an easy item and then aims for a 50% chance of a correct answer.
  const weight = (q) => {
    if (!items.length) return q.level === 'easy' ? 1 : 0
    const p = chance(ability, q.level)
    const information = p * (1 - p)
    return information ** 2 * (progress[q.id] ? 0.15 : 1) // prefer questions that you have not seen
  }
  const options = pool.filter((q) => q.domain === domain)
  const weights = options.map(weight)
  let at = random() * weights.reduce((a, b) => a + b, 0)
  for (let i = 0; i < options.length; i++) if ((at -= weights[i]) < 0) return options[i]
  return options.at(-1)
}

/** null while the exam goes on, or {pass, reason}. The three rules are those that ISC2 publishes. */
export function verdict(items, timeUp = false) {
  const n = items.length
  if (n < EXAM.min) return timeUp ? { pass: false, reason: 'time-too-few' } : null
  const { ability, error } = estimate(items)
  const pass = ability >= PASS_POINT
  if (Math.abs(ability - PASS_POINT) > 1.96 * error) return { pass, reason: 'confident' }
  if (n >= EXAM.max) return { pass, reason: 'maximum' }
  if (timeUp) return { pass, reason: 'time' }
  return null
}
