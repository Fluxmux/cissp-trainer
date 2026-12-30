import * as E from '/engine.js'

const main = document.getElementById('main')
const syncLine = document.getElementById('sync')
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } },
  set(key, value) { try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or blocked */ } },
}

// ---------- data ----------
let bank = [], byId = new Map(), state = null, clockOffset = 0
const now = () => Date.now() + clockOffset
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
const outline = () => E.outlineFor(state.settings.examDate)
const domainName = (d, o = outline()) => (d === 1 && o === 2027 ? 'Security Governance and Risk Management' : E.DOMAINS[d])

// Every change goes through this queue, so that nothing is lost when the connection drops.
let flushing = null
function send(path, body) {
  const queue = store.get('outbox', [])
  // Only the newest save of an exam matters.
  const rest = path === '/api/exam' ? queue.filter((m, i) => i === 0 || m.path !== path || m.body.id !== body.id) : queue
  store.set('outbox', [...rest, { key: newId(), path, body }])
  return flush()
}
function flush() {
  return (flushing ??= (async () => {
    for (let item; (item = store.get('outbox', [])[0]);) {
      let res
      try {
        res = await fetch(item.path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item.body) })
      } catch { break }
      if (res.status >= 500 || res.status === 403) break
      if (!res.ok) console.error('The server refused', item, await res.text())
      store.set('outbox', store.get('outbox', []).filter((m) => m.key !== item.key))
    }
  })().finally(() => { flushing = null; showSync() }))
}
function showSync() {
  const waiting = store.get('outbox', []).length
  syncLine.hidden = !waiting
  syncLine.textContent = waiting ? `No connection to the server. ${waiting} ${waiting === 1 ? 'change is' : 'changes are'} kept on this device and will be sent later.` : ''
}
addEventListener('online', flush)
setInterval(() => { if (store.get('outbox', []).length) flush() }, 15_000)

async function load() {
  await flush()
  try {
    const res = await fetch('/api/state')
    if (!res.ok) throw new Error(`status ${res.status}`)
    state = await res.json()
    clockOffset = state.now - Date.now()
    store.set('state', state)
  } catch (error) {
    state ??= store.get('state', null)
    if (!state) throw error
  }
  // An exam that is still in the queue is newer than the server's copy.
  for (const { path, body } of store.get('outbox', [])) if (path === '/api/exam') {
    state.exams = [body, ...state.exams.filter((e) => e.id !== body.id)].sort((a, b) => b.startedAt - a.startedAt)
  }
}
const openExam = () => state.exams.find((e) => e.status === 'open')
const inOutline = (q) => outline() === 2027 || !q.only2027
const dueQuestions = () => bank.filter((q) => E.isDue(state.progress[q.id], now()))
const missed = (q) => { const s = state.progress[q.id]; return !!s && !s.lastOk }

function setFlag(q, on) {
  state.flags = on ? [...new Set([...state.flags, q.id])] : state.flags.filter((id) => id !== q.id)
  send('/api/flag', { qid: q.id, on })
}

// ---------- small helpers ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false))
  return el
}
const percent = (v) => `${Math.round(v * 100)}%`
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const dateText = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const localDay = (ms) => { const d = new Date(ms); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }

let cleanup = null
function show(...nodes) { main.replaceChildren(...nodes.flat().filter(Boolean)) }

// ---------- question view ----------
/** Draws a question. `view` = {order, answer, reveal}. Calls onchange(answer) after each change. */
function questionView(q, view, onchange) {
  const { order, reveal } = view
  const body = h('div', { class: 'options' })
  const set = (answer) => { view.answer = answer; onchange?.(answer); draw() }
  view.choose = (n) => { if (!reveal && order[n] !== undefined && q.kind !== 'match') body.querySelectorAll('.option')[n]?.click() }

  function draw() {
    const focused = [...body.querySelectorAll('button, select')].indexOf(document.activeElement)
    body.replaceChildren(...({ choice, order: ordering, match })[q.kind]())
    if (focused >= 0) body.querySelectorAll('button, select')[focused]?.focus()
  }
  function choice() {
    return order.map((id, i) => {
      const o = q.options.find((x) => x.id === id)
      const picked = view.answer === id, right = id === q.answer
      return h('button', { type: 'button', class: `option ${reveal && right ? 'right' : reveal && picked ? 'wrong' : ''}`, 'aria-pressed': String(picked), disabled: reveal, onclick: () => set(id) },
        h('span', { class: 'key' }, 'ABCD'[i]),
        h('span', { class: 'body' }, h('span', null, o.text),
          reveal && right && h('span', { class: 'mark' }, picked ? '✓ Your answer, correct' : '✓ Correct answer'),
          reveal && picked && !right && h('span', { class: 'mark' }, '✗ Your answer'),
          reveal && o.why && h('span', { class: 'why' }, o.why)))
    })
  }
  function ordering() {
    if (reveal) return q.items.map((text, i) => {
      const at = (view.answer ?? []).indexOf(i)
      return h('div', { class: `button option ${at === i ? 'right' : 'wrong'}` }, h('span', { class: 'key' }, i + 1),
        h('span', { class: 'body' }, text, h('span', { class: 'mark' }, at === i ? '✓ Correct' : at < 0 ? '✗ You did not place this' : `✗ You put this at ${at + 1}`)))
    })
    const chosen = view.answer ?? []
    return [
      h('p', { class: 'muted' }, 'Tap the items in the right order. Tap an item again to remove it.'),
      ...order.map((index) => {
        const at = chosen.indexOf(index)
        return h('button', { type: 'button', class: 'option', 'aria-pressed': String(at >= 0), onclick: () => set(at >= 0 ? chosen.filter((x) => x !== index) : [...chosen, index]) },
          h('span', { class: 'key' }, at >= 0 ? at + 1 : '–'), h('span', { class: 'body' }, q.items[index]))
      }),
    ]
  }
  function match() {
    const chosen = view.answer ?? q.pairs.map(() => null)
    return [h('div', { class: 'pairs' }, q.pairs.map(([left, right], i) => {
      const ok = chosen[i] === i
      return h('div', { class: `pair ${reveal ? (ok ? 'right' : 'wrong') : ''}` }, h('b', { id: `left-${q.id}-${i}` }, left),
        reveal ? h('span', null, right) : h('select', { 'aria-labelledby': `left-${q.id}-${i}`, onchange: (e) => set(chosen.with(i, e.target.value === '' ? null : Number(e.target.value))) },
          h('option', { value: '' }, 'Choose…'),
          order.map((r) => h('option', { value: String(r), selected: chosen[i] === r }, q.pairs[r][1]))),
        reveal && h('span', { class: 'fix mark' }, ok ? '✓ Correct' : chosen[i] === null || chosen[i] === undefined ? '✗ No answer' : `✗ You chose: ${q.pairs[chosen[i]][1]}`))
    }))]
  }
  draw()
  return h('div', { class: 'question' }, h('p', { class: 'stem' }, q.stem), body, reveal && h('p', { class: 'explain' }, q.explain))
}
const complete = (q, answer) => q.kind === 'choice' ? !!answer : q.kind === 'order' ? answer?.length === q.items.length : !!answer?.length && answer.every((v) => v !== null)

function flagButton(q) {
  const label = () => (state.flags.includes(q.id) ? 'Remove flag' : 'Flag')
  const b = h('button', { type: 'button', class: 'link', onclick: () => { setFlag(q, !state.flags.includes(q.id)); b.textContent = label() } }, label())
  return b
}
const tags = (q) => [`Domain ${q.domain}`, q.topic, q.level, q.only2027 && '2027 outline'].filter(Boolean).join(' · ')

function reviewList(entries) {
  return h('div', null, entries.map(({ q, answer, order }) => {
    const d = h('details', null, h('summary', null, q.stem))
    d.addEventListener('toggle', () => {
      if (d.open && d.children.length === 1) d.append(h('div', { class: 'question' }, questionView(q, { order: order ?? E.displayOrder(q), answer, reveal: true }), h('div', { class: 'actions' }, h('span', { class: 'muted' }, tags(q)), flagButton(q))))
    })
    return d
  }))
}

// ---------- today ----------
function domainRows(rows, onpick) {
  return h('div', { class: 'domains' }, rows.map((r) => {
    const meter = h('span', { class: 'meter', 'aria-hidden': 'true' }, r.score !== null && h('i'), h('u'))
    if (r.score !== null) meter.firstChild.style.width = percent(r.score)
    return h(onpick ? 'button' : 'div', { type: onpick && 'button', class: 'domain', title: onpick && `Practice 10 questions from domain ${r.domain}`, onclick: onpick && (() => onpick(r.domain)) },
      h('span', { class: 'name' }, `${r.domain}. ${r.name}`), h('span', { class: 'value' }, r.value), meter, h('span', { class: 'detail' }, r.detail))
  }))
}
function today() {
  const due = dueQuestions(), open = openExam()
  const exam = state.settings.examDate
  const days = exam ? Math.round((Date.parse(exam) - Date.parse(localDay(now()))) / E.DAY) : null
  const ready = E.readiness(bank, state.progress, outline())
  const doneToday = state.days.find((d) => d.day === localDay(now()))?.n ?? 0
  const fresh = bank.filter((q) => inOutline(q) && !state.progress[q.id])

  const date = h('input', { type: 'date', id: 'exam-date', value: exam ?? '', onchange: (e) => {
    state.settings.examDate = e.target.value || null
    send('/api/setting', { key: 'examDate', value: state.settings.examDate }).then(today)
  } })
  const title = days === null ? 'When is your exam?' : days > 0 ? `${plural(days, 'day')} until your exam` : days === 0 ? 'Your exam is today. Good luck!' : 'Your exam date has passed'
  const rows = ready.domains.map((d) => ({
    ...d, name: domainName(d.domain), value: d.score === null ? '–' : percent(d.score),
    detail: `${d.weight}% of the exam · ${d.tried} of ${d.total} tried${d.score === null ? ` · ${ready.enough - d.sample} more for a score` : ''}`,
  }))
  show(
    h('section', null, h('h1', null, title),
      h('div', { class: 'actions' }, h('label', { for: 'exam-date' }, 'Exam date'), date),
      h('p', { class: 'muted' }, outline() === 2027
        ? 'You take the new exam (outline of 15 April 2027). Questions on its new topics are included.'
        : exam ? 'You take the current exam (2024 outline). It changes on 15 April 2027.'
          : 'The exam changes on 15 April 2027. Set your date, and the app uses the right topics and weights. Until then, it uses the current exam.')),
    h('section', null, h('h2', null, 'Study now'),
      h('div', { class: 'actions' },
        open && h('a', { class: 'button primary', href: '#/exam' }, 'Continue your exam'),
        due.length > 0 && h('button', { class: open ? '' : 'primary', onclick: () => startRun(E.shuffle(due).slice(0, 20), true, 'Review') }, `Review ${plural(Math.min(due.length, 20), 'missed question')}`),
        fresh.length > 0 && h('button', { class: open || due.length ? '' : 'primary', onclick: () => startRun(E.pickPractice(fresh, 20, outline()), true, 'New questions') }, `Practice ${Math.min(20, fresh.length)} new questions`),
        store.get('run', null) && h('a', { class: 'button', href: '#/run' }, 'Continue your last practice')),
      h('p', { class: 'facts num' }, h('span', null, h('b', null, doneToday), ' answered today'), h('span', null, h('b', null, streak()), streak() === 1 ? ' day in a row' : ' days in a row'), h('span', null, h('b', null, due.length), ' waiting for review'))),
    h('section', null, h('h2', null, ready.overall === null ? 'Your score per domain' : `${percent(ready.overall)} right on first try, weighted like the exam`),
      h('p', { class: 'muted' }, 'This counts your last 40 first tries in each domain. The line marks 70%. Aim to be clearly above it everywhere. Select a domain to practice it.'),
      domainRows(rows, (domain) => {
        const pool = bank.filter((q) => q.domain === domain && inOutline(q))
        const unseen = pool.filter((q) => !state.progress[q.id])
        startRun(E.shuffle(unseen.length >= 10 ? unseen : pool).slice(0, 10), true, domainName(domain))
      })),
  )
}
function streak() {
  const days = new Set(state.days.map((d) => d.day))
  let t = now(), n = 0
  if (!days.has(localDay(t))) t -= E.DAY
  while (days.has(localDay(t))) { n++; t -= E.DAY }
  return n
}

// ---------- practice ----------
function practiceSetup() {
  const saved = store.get('setup', {})
  const form = h('form', { class: 'question' })
  const radio = (name, value, label, checked) => h('label', { class: 'pill' }, h('input', { type: 'radio', name, value, checked }), label)
  const sets = { new: ['New', (q) => !state.progress[q.id]], missed: ['Missed', missed], flagged: ['Flagged', (q) => state.flags.includes(q.id)], items: ['Ordering and matching', (q) => q.kind !== 'choice'], all: ['All', () => true] }
  const button = h('button', { class: 'primary' })
  form.append(
    h('fieldset', null, h('legend', null, 'Domains'), h('div', { class: 'choices wide' }, Object.keys(E.DOMAINS).map((d) =>
      h('label', { class: 'pill' }, h('input', { type: 'checkbox', name: 'domain', value: d, checked: !saved.domains || saved.domains.includes(Number(d)) }), `${d}. ${domainName(Number(d))}`)))),
    h('fieldset', null, h('legend', null, 'Questions'), h('div', { class: 'choices' }, Object.entries(sets).map(([k, [label]]) => radio('set', k, label, (saved.set ?? 'new') === k)))),
    h('fieldset', null, h('legend', null, 'Difficulty'), h('div', { class: 'choices' }, ['any', 'easy', 'medium', 'hard'].map((k) => radio('level', k, k[0].toUpperCase() + k.slice(1), (saved.level ?? 'any') === k)))),
    h('fieldset', null, h('legend', null, 'How many'), h('div', { class: 'choices' }, ['10', '20', '50', '100'].map((k) => radio('count', k, k, (saved.count ?? '20') === k)))),
    h('fieldset', null, h('legend', null, 'Show the explanation'), h('div', { class: 'choices' }, radio('feedback', 'now', 'After each question', saved.feedback !== 'end'), radio('feedback', 'end', 'At the end', saved.feedback === 'end'))),
    h('div', { class: 'actions dock' }, button))
  const read = () => { const f = new FormData(form); return { domains: f.getAll('domain').map(Number), set: f.get('set'), level: f.get('level'), count: f.get('count'), feedback: f.get('feedback') } }
  const pool = (s) => bank.filter((q) => inOutline(q) && s.domains.includes(q.domain) && (s.level === 'any' || q.level === s.level) && sets[s.set][1](q))
  const update = () => { const n = Math.min(pool(read()).length, Number(read().count)); button.disabled = !n; button.textContent = n ? `Start ${plural(n, 'question')}` : 'No questions match' }
  form.addEventListener('change', update)
  form.addEventListener('submit', (e) => { e.preventDefault(); const s = read(); store.set('setup', s); startRun(E.pickPractice(pool(s), Number(s.count), outline()), s.feedback === 'now', 'Practice') })
  update()
  show(h('h1', null, 'Practice'), form)
}

function startRun(questions, feedback, title) {
  if (!questions.length) return
  store.set('run', { title, feedback, at: 0, items: questions.map((q) => ({ id: q.id, order: E.displayOrder(q), answer: null, done: false })) })
  location.hash === '#/run' ? run() : (location.hash = '#/run')
}

function run() {
  const r = store.get('run', null)
  if (!r || r.items.some((i) => !byId.has(i.id))) { store.set('run', null); location.hash = '#/practice'; return }
  if (r.at >= r.items.length) return runSummary(r)
  const item = r.items[r.at], q = byId.get(item.id)
  const reveal = item.done && r.feedback
  const view = { order: item.order, answer: item.answer, reveal }
  const attempt = () => ({ id: item.attempt, qid: q.id, at: item.when, ok: item.ok, guess: !!item.guess, mode: 'practice', answer: item.answer })
  const next = () => { r.at++; store.set('run', r); run() }
  const check = () => {
    if (item.done) return next()
    if (!complete(q, view.answer)) return
    Object.assign(item, { answer: view.answer, ok: E.grade(q, view.answer), done: true, attempt: newId(), when: now() })
    send('/api/attempt', attempt())
    if (r.feedback) { store.set('run', r); run() } else next()
  }
  const button = h('button', { class: 'primary', disabled: !item.done && !complete(q, view.answer), onclick: check }, item.done ? (r.at + 1 < r.items.length ? 'Next question' : 'See your result') : r.feedback ? 'Check answer' : 'Save answer')
  const guess = reveal && item.ok && h('button', { type: 'button', class: 'link', onclick: () => {
    item.guess = !item.guess; store.set('run', r); send('/api/attempt', attempt())
    guess.textContent = item.guess ? 'Marked as a guess. Undo' : 'I guessed this'
  } }, item.guess ? 'Marked as a guess. Undo' : 'I guessed this')
  show(h('div', { class: 'runbar' }, h('span', { class: 'num' }, `${r.title}, ${r.at + 1} of ${r.items.length}`), reveal && h('span', null, tags(q))),
    reveal && h('p', { class: `result ${item.ok ? 'ok' : 'no'}`, role: 'status' }, item.ok ? '✓ Correct' : '✗ Not correct. It will come back for review.'),
    questionView(q, view, (a) => { button.disabled = !complete(q, a) }),
    h('div', { class: 'actions dock' }, button, guess, flagButton(q), h('button', { type: 'button', class: 'link', onclick: () => { r.items = r.items.filter((i) => i.done); r.at = r.items.length; store.set('run', r.items.length ? r : null); r.items.length ? run() : (location.hash = '#/') } }, 'Stop')))
  keys((e) => { if (e.key === 'Enter') { e.preventDefault(); if (!button.disabled) check() } else pickKey(e, view) })
  main.focus({ preventScroll: true }); scrollTo(0, 0)
}
function runSummary(r) {
  const entries = r.items.map((i) => ({ ...i, q: byId.get(i.id) }))
  const right = entries.filter((e) => e.ok).length, wrong = entries.filter((e) => !e.ok)
  const byDomain = Object.keys(E.DOMAINS).map(Number).map((d) => ({ d, all: entries.filter((e) => e.q.domain === d) })).filter((x) => x.all.length)
  show(h('section', null, h('h1', null, `${right} of ${entries.length} correct (${percent(right / entries.length)})`),
    h('div', { class: 'actions' }, h('a', { class: 'button primary', href: '#/' }, 'Done'), h('a', { class: 'button', href: '#/practice' }, 'Practice more'))),
  byDomain.length > 1 && h('section', null, h('h2', null, 'By domain'), domainRows(byDomain.map(({ d, all }) => { const ok = all.filter((e) => e.ok).length; return { domain: d, name: domainName(d), score: ok / all.length, value: percent(ok / all.length), detail: `${ok} of ${all.length} correct` } }))),
  h('section', null, h('h2', null, wrong.length ? 'Read these again' : 'No mistakes'), wrong.length > 0 && reviewList(wrong)))
  store.set('run', null)
}

// ---------- exam ----------
const REASONS = {
  confident: 'The exam stopped because the result was clear with 95% confidence.', maximum: 'You reached the maximum of 150 questions, so your final estimate decided.',
  time: 'The time ran out, so your final estimate decided.', 'time-too-few': 'The time ran out before 100 answers. The real exam also counts this as a fail.', stopped: 'You stopped this exam early, so it has no result.',
}
const saveExam = (exam) => { exam.revision++; state.exams = [exam, ...state.exams.filter((e) => e.id !== exam.id)].sort((a, b) => b.startedAt - a.startedAt); return send('/api/exam', exam) }
function examHome() {
  const open = openExam()
  if (open) return examRun(open)
  const unseen = bank.filter((q) => inOutline(q) && !state.progress[q.id]).length
  show(h('section', null, h('h1', null, 'Exam simulation'), h('div', { class: 'prose' },
    h('p', null, 'This works like the real adaptive exam: 100 to 150 questions in 3 hours. The questions get harder when you do well.'),
    h('ul', null, h('li', null, 'You cannot go back or change an answer.'), h('li', null, 'You see no results until the end.'), h('li', null, 'The clock keeps running, even when you close the page.'),
      h('li', null, 'The exam stops after 100 questions or more, as soon as the result is clear.')),
    h('p', { class: 'muted' }, `It uses the ${outline()} outline and prefers questions that you have not seen (${unseen} left). Each exam uses at least 100, so save some for the last weeks.`)),
  h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => {
    const t = now()
    const exam = { id: newId(), revision: 0, status: 'open', outline: outline(), startedAt: t, endsAt: t + E.EXAM.minutes * 60_000, items: [] }
    draw(exam); saveExam(exam); examRun(exam)
  } }, 'Start the 3-hour exam'))),
  state.exams.length > 0 && h('section', null, h('h2', null, 'Earlier exams'), h('ul', { class: 'plain rows' }, state.exams.map((e) => h('li', null, h('div', { class: 'line' },
    h('a', { href: `#/exam/${e.id}` }, dateText(e.startedAt)), h('b', null, e.reason === 'stopped' ? 'Stopped' : e.pass ? '✓ Pass' : '✗ Fail')),
  h('span', { class: 'muted num' }, `${e.items.length} questions, ${e.items.filter((i) => i.ok).length} correct`))))))
}
function draw(exam) {
  const q = E.nextExamQuestion(bank, exam.items, exam.outline, state.progress)
  exam.current = { id: q.id, order: E.displayOrder(q) }
}
function endExam(exam, result) {
  Object.assign(exam, { status: 'done', endedAt: Math.min(now(), exam.endsAt), current: null, ...result })
  saveExam(exam)
  location.hash = `#/exam/${exam.id}`
}
function examRun(exam) {
  const clock = h('span', { class: 'clock', role: 'timer' })
  let timer
  const tick = () => {
    const left = exam.endsAt - now()
    if (left <= 0) { clearInterval(timer); endExam(exam, E.verdict(exam.items, true)); return false }
    const s = Math.ceil(left / 1000)
    clock.textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')} left`
    return true
  }
  if (!tick()) return
  const q = byId.get(exam.current.id)
  const view = { order: exam.current.order, answer: null, reveal: false }
  const confirmAnswer = () => {
    if (!complete(q, view.answer) || exam.status !== 'open' || !tick()) return
    const item = { id: q.id, domain: q.domain, level: q.level, order: view.order, answer: view.answer, ok: E.grade(q, view.answer), at: now() }
    exam.items.push(item)
    send('/api/attempt', { id: `${exam.id}:${exam.items.length}`, qid: q.id, at: item.at, ok: item.ok, mode: 'exam', answer: item.answer })
    const end = E.verdict(exam.items)
    if (end) return endExam(exam, end)
    draw(exam); saveExam(exam); route()
  }
  const button = h('button', { class: 'primary', disabled: true, onclick: confirmAnswer }, 'Confirm and continue')
  show(h('div', { class: 'runbar' }, h('span', { class: 'num' }, `Question ${exam.items.length + 1}`), clock),
    questionView(q, view, (a) => { button.disabled = !complete(q, a) }),
    h('div', { class: 'actions dock' }, button, h('button', { type: 'button', class: 'link', onclick: () => { if (confirm('Stop this exam? You cannot continue it, and it gets no result. Your answers still count for your scores per domain.')) endExam(exam, { pass: false, reason: 'stopped' }) } }, 'Stop the exam')))
  timer = setInterval(tick, 1000)
  keys((e) => { if (e.key === 'Enter') { e.preventDefault(); confirmAnswer() } else pickKey(e, view) }, () => clearInterval(timer))
  main.focus({ preventScroll: true }); scrollTo(0, 0)
}
function examResult(id) {
  const exam = state.exams.find((e) => e.id === id)
  if (!exam || exam.status === 'open') { location.hash = '#/exam'; return }
  const minutes = Math.round((exam.endedAt - exam.startedAt) / 60_000)
  const right = exam.items.filter((i) => i.ok).length
  const wrong = exam.items.filter((i) => !i.ok && byId.has(i.id)).map((i) => ({ q: byId.get(i.id), answer: i.answer, order: i.order }))
  // Compare each domain with what a candidate exactly at the pass point would score on the same questions.
  const level = { easy: -1, medium: 0, hard: 1 }
  const rows = Object.keys(E.DOMAINS).map(Number).map((d) => {
    const items = exam.items.filter((i) => i.domain === d), ok = items.filter((i) => i.ok).length
    const expected = items.reduce((s, i) => s + 1 / (1 + Math.exp(level[i.level] - E.PASS_POINT)), 0) / items.length
    const gap = ok / items.length - expected
    return { d, items, ok, word: !items.length ? 'No questions' : gap > 0.1 ? 'Above the pass level' : gap < -0.1 ? 'Below the pass level' : 'Near the pass level' }
  })
  show(h('section', null, h('h1', null, exam.reason === 'stopped' ? 'Exam stopped' : exam.pass ? 'Pass' : 'Fail'), h('p', null, REASONS[exam.reason]),
    h('p', { class: 'muted num' }, `${dateText(exam.startedAt)} · ${exam.items.length} questions · ${right} correct · ${plural(minutes, 'minute')}`),
    exam.reason !== 'stopped' && h('p', { class: 'muted' }, 'This is an estimate. ISC2 does not publish the difficulty of its questions or its exact pass point, so use it to find weak areas and not to predict your result. The raw percentage means little here, because the questions adapt to you.'),
    h('div', { class: 'actions' }, h('a', { class: 'button primary', href: '#/exam' }, 'All exams'), h('button', { type: 'button', class: 'link', onclick: () => {
      if (!confirm('Delete this exam from your history? Your answers still count for your scores per domain.')) return
      state.exams = state.exams.filter((e) => e.id !== exam.id); send('/api/exam/delete', { id: exam.id }).then(() => { location.hash = '#/exam' })
    } }, 'Delete'))),
  exam.items.length > 0 && h('section', null, h('h2', null, 'By domain'), h('ul', { class: 'plain rows' }, rows.map((r) => h('li', null, h('div', { class: 'line' }, h('span', null, `${r.d}. ${domainName(r.d, exam.outline)}`), h('b', null, r.word)), h('span', { class: 'muted num' }, `${r.ok} of ${r.items.length} correct`))))),
  exam.items.length > 0 && h('section', null, h('h2', null, wrong.length ? `Your ${plural(wrong.length, 'mistake')}` : 'No mistakes'), wrong.length > 0 && reviewList(wrong)))
}

// ---------- sources ----------
const SOURCES = [
  ['Official', [
    ['https://www.isc2.org/certifications/cissp/cissp-certification-exam-outline', 'ISC2 exam outline', 'The list of everything that can be on the exam. Read it first, and again in the last week.'],
    ['https://www.isc2.org/insights/2026/11/cissp-exam-outline-update', 'What changes on 15 April 2027', 'New weights, and more on AI, post-quantum cryptography, OT and secure development.'],
    ['https://www.isc2.org/certifications/computerized-adaptive-testing', 'How the adaptive exam works', 'The rules that the exam simulation in this app follows.'],
    ['https://www.isc2.org/ethics', 'ISC2 Code of Ethics', 'Learn the four canons and their order.'],
  ]],
  ['More practice questions', [
    ['https://destcert.com/cissp-practice-questions-guide/', 'Destination Certification', '20 free questions with an explanation for every option.'],
    ['https://surenderdhonapati.github.io/cissp-practice-exams/', 'Four adaptive exams by Surender Dhonapati', '600 questions, free, in the browser. The license does not allow a copy in this app.'],
    ['https://cissp-practice-app.vercel.app/', 'Wammiri practice app', '1,000 questions in 10 weighted tests, free for personal study.'],
    ['https://cissp.world/', 'cissp.world', 'Another free adaptive exam, with its own questions.'],
    ['https://learnzapp.com/apps/isc2/', 'LearnZapp', 'Phone app with the official Wiley/Sybex questions. Paid. Often recommended by people who passed.'],
    ['https://quantumexams.com/', 'Quantum Exams', 'Paid. Often described as the closest to the feel of the real exam. Best in the last weeks.'],
  ]],
  ['Learn the material', [
    ['https://www.youtube.com/@insidecloudandsecurity', 'Pete Zerger, CISSP Exam Cram', 'Free video course on YouTube.'],
    ['https://github.com/jefferywmoore/CISSP-Study-Resources', 'CISSP Study Resources by Jeffery Moore', 'Free notes for all domains.'],
    ['https://csrc.nist.gov/glossary', 'NIST glossary', 'Exact definitions when two terms look the same.'],
    ['https://www.reddit.com/r/cissp/', 'r/cissp', 'Recent experiences from people who took the exam.'],
  ]],
]
function sources() {
  const count = (s) => bank.filter((q) => q.source === s).length
  show(h('h1', null, 'Sources'), SOURCES.map(([title, links]) => h('section', null, h('h2', null, title), h('ul', { class: 'plain rows' }, links.map(([href, name, text]) => h('li', null, h('a', { href, target: '_blank', rel: 'noreferrer' }, name), h('span', { class: 'muted' }, text)))))),
    h('section', null, h('h2', null, 'Where the questions in this app come from'), h('div', { class: 'prose' },
      h('p', null, `${count('rickpack').toLocaleString('en')} questions are from `, h('a', { href: 'https://github.com/RickPack/cissp-practice-quiz', target: '_blank', rel: 'noreferrer' }, 'CISSP Practice Diagnostic'), ' by Rick Pack, used under ', h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noreferrer' }, 'CC BY 4.0'), '. Only the format was changed.'),
      h('p', null, `${count('own')} questions were written by AI (Claude) for this app. They cover the topics that are new in 2027, and the ordering and matching question types.`),
      h('p', null, 'None of them are real exam questions. Sites that sell "real" or "dump" questions break the ISC2 agreement, and using them can cost you your certification. This app is not connected to ISC2.'),
      h('p', null, h('a', { href: '/api/export', download: 'cissp-progress.json' }, 'Download all your progress'), ' as a file.'))))
}

// ---------- keyboard and routes ----------
function keys(handler, onleave) {
  const listener = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.target.closest?.('select, input, a')) return
    if (e.key === 'Enter' && e.target.closest?.('button:not(.option)')) return // the button handles it
    handler(e)
  }
  cleanup?.()
  document.addEventListener('keydown', listener)
  cleanup = () => { document.removeEventListener('keydown', listener); onleave?.(); cleanup = null }
}
function pickKey(e, view) {
  const n = '1234567'.indexOf(e.key) >= 0 ? Number(e.key) - 1 : 'abcd'.indexOf(e.key.toLowerCase())
  if (n >= 0 && e.key.length === 1) view.choose(n)
}
const TITLES = { '': 'Today', practice: 'Practice', run: 'Practice', exam: 'Exam', sources: 'Sources' }
function route() {
  cleanup?.()
  const [page, id] = location.hash.replace(/^#\/?/, '').split('/')
  const views = { '': today, practice: practiceSetup, run, exam: () => (id ? examResult(id) : examHome()), sources }
  document.title = `${TITLES[page] ?? 'Today'} · CISSP Trainer`
  for (const a of document.querySelectorAll('.top nav a')) a.getAttribute('href') === `#/${page === 'run' ? 'practice' : page}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')
  ;(views[page] ?? today)()
}
addEventListener('hashchange', async () => {
  cleanup?.()
  const page = location.hash
  if (page !== '#/run') await load().catch(() => {})
  if (location.hash !== page) return // the user moved on while this loaded
  route(); scrollTo(0, 0); main.focus({ preventScroll: true })
})
// Coming back to an open tab: pick up progress from other devices, but never disturb a question.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !['', '#/', '#/exam'].includes(location.hash)) return
  const before = state && openExam()?.revision
  await load().catch(() => {})
  if (['', '#/'].includes(location.hash) || openExam()?.revision !== before) route()
})

try {
  ;[bank] = await Promise.all([fetch('/bank.json').then((r) => { if (!r.ok) throw new Error('bank'); return r.json() }), load()])
  byId = new Map(bank.map((q) => [q.id, q]))
  route()
} catch (error) {
  console.error(error)
  show(h('section', null, h('h1', null, 'Could not load the app'), h('p', null, 'Check that this device is connected to Tailscale or your home network, then try again.'), h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again'))))
}
