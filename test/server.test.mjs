import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let child, base
const dir = mkdtempSync(join(tmpdir(), 'cissp-test-'))
const start = () => new Promise((resolve, reject) => {
  child = spawn(process.execPath, ['server.mjs'], { cwd: join(import.meta.dirname, '..'), env: { ...process.env, PORT: '0', HOST: '127.0.0.1', STATE_DIRECTORY: dir } })
  child.stdout.on('data', (d) => { const m = /:(\d+), data/.exec(d); if (m) { base = `http://127.0.0.1:${m[1]}`; resolve() } })
  child.on('exit', (code) => reject(new Error(`server stopped: ${code}`)))
})
const stop = () => new Promise((r) => { child.on('exit', r); child.kill() })
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const state = async () => (await fetch(base + '/api/state')).json()
before(start)
after(async () => { await stop(); rmSync(dir, { recursive: true }) })

const attempt = { id: 't1', qid: 'D1-0001', at: 1.8e12, ok: true, mode: 'practice', answer: 'A' }

test('sets no cookies and asks for no login', async () => {
  const res = await fetch(base + '/')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('set-cookie'), null)
})

test('attempts are stored once, and can be marked as a guess', async () => {
  for (const b of [attempt, attempt]) assert.equal((await post('/api/attempt', b)).status, 200)
  assert.equal((await state()).progress['D1-0001'].n, 1)
  await post('/api/attempt', { ...attempt, guess: true })
  assert.notEqual((await state()).progress['D1-0001'].due, null)
})

test('data survives a restart, and an old exam save does not replace a newer one', async () => {
  const exam = { id: 'e1', startedAt: 1.8e12, items: [], revision: 2, note: 'new' }
  await post('/api/exam', exam)
  await post('/api/exam', { ...exam, revision: 1, note: 'old' })
  await post('/api/setting', { key: 'examDate', value: '2027-03-01' })
  await stop(); await start()
  const s = await state()
  assert.equal(s.exams[0].note, 'new')
  assert.equal(s.settings.examDate, '2027-03-01')
  assert.equal(s.progress['D1-0001'].n, 1)
})

test('refuses bad input and other sites', async () => {
  assert.equal((await post('/api/attempt', { ...attempt, qid: 'nope' })).status, 400)
  assert.equal((await post('/api/attempt', { ...attempt, at: 5 })).status, 400)
  assert.equal((await post('/api/setting', { key: '__proto__', value: 1 })).status, 400)
  assert.equal((await post('/api/flag', { qid: 'D1-0001', on: true }, { Origin: 'https://evil.example' })).status, 403)
  assert.equal((await post('/api/flag', { qid: 'D1-0001', on: true }, { 'Content-Type': 'text/plain' })).status, 400)
  assert.equal((await fetch(base + '/../server.mjs')).status, 404)
  assert.equal((await fetch(base + '/%2e%2e/server.mjs')).status, 404)
  assert.equal((await post('/api/exam', { x: 'a'.repeat(1_100_000) })).status, 413)
})
