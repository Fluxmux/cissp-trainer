// CISSP Trainer: static files plus a small JSON API on one SQLite file. No dependencies.
// There is no login on purpose. Limit who can connect: --local, a firewall or a reverse proxy.
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { extname, join } from 'node:path'
import { summarize } from './public/engine.js'

const PORT = Number(process.env.PORT ?? 8790)
const HOST = process.env.HOST ?? (process.argv.includes('--local') ? '127.0.0.1' : '0.0.0.0')
const DATA = process.env.STATE_DIRECTORY ?? process.env.DATA_DIR ?? join(import.meta.dirname, 'data')
const PUBLIC = join(import.meta.dirname, 'public')
const MAX_BODY = 1_000_000

mkdirSync(DATA, { recursive: true })
const db = new DatabaseSync(join(DATA, 'cissp.db'))
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY, qid TEXT NOT NULL, at INTEGER NOT NULL, ok INTEGER NOT NULL,
    guess INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL, answer TEXT NOT NULL) STRICT;
  CREATE INDEX IF NOT EXISTS attempts_at ON attempts (at);
  CREATE TABLE IF NOT EXISTS flags (qid TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS exams (id TEXT PRIMARY KEY, started INTEGER NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
`)
const sql = {
  attempts: db.prepare('SELECT qid, at, ok, guess FROM attempts ORDER BY at, rowid'),
  addAttempt: db.prepare(`INSERT INTO attempts (id, qid, at, ok, guess, mode, answer) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET guess = excluded.guess`),
  flags: db.prepare('SELECT qid FROM flags'),
  flag: db.prepare('INSERT OR IGNORE INTO flags (qid, at) VALUES (?, ?)'),
  unflag: db.prepare('DELETE FROM flags WHERE qid = ?'),
  exams: db.prepare('SELECT data FROM exams ORDER BY started DESC'),
  // A late or repeated save must never replace a newer one.
  saveExam: db.prepare(`INSERT INTO exams (id, started, revision, data) VALUES (?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, data = excluded.data WHERE excluded.revision > exams.revision`),
  deleteExam: db.prepare('DELETE FROM exams WHERE id = ?'),
  settings: db.prepare('SELECT key, value FROM settings'),
  setting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
  allAttempts: db.prepare('SELECT * FROM attempts ORDER BY at, rowid'),
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
}
const files = new Map(readdirSync(PUBLIC).map((name) => {
  const body = readFileSync(join(PUBLIC, name))
  return ['/' + name, { body, gzip: gzipSync(body), type: TYPES[extname(name)] ?? 'application/octet-stream', etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 20)}"` }]
}))
files.set('/', files.get('/index.html'))
const questionIds = new Set(JSON.parse(files.get('/bank.json').body).map((q) => q.id))

class Bad extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}
const need = (ok, message) => { if (!ok) throw new Bad(message) }
const isId = (v) => typeof v === 'string' && /^[\w:.-]{1,80}$/.test(v)
const isTime = (v) => Number.isSafeInteger(v) && v > 1.6e12 && v < 1e13
const SETTINGS = { examDate: (v) => v === null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) }

const state = () => ({
  progress: summarize(sql.attempts.all()),
  days: db.prepare("SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, count(*) AS n FROM attempts GROUP BY day ORDER BY day DESC LIMIT 400").all(),
  flags: sql.flags.all().map((r) => r.qid),
  exams: sql.exams.all().map((r) => JSON.parse(r.data)),
  settings: Object.fromEntries(sql.settings.all().map((r) => [r.key, JSON.parse(r.value)])),
  now: Date.now(),
})

const routes = {
  'GET /api/state': state,
  'GET /api/health': () => ({ ok: true, questions: questionIds.size }),
  'GET /api/export': () => ({ exportedAt: new Date().toISOString(), attempts: sql.allAttempts.all(), flags: state().flags, exams: state().exams, settings: state().settings }),
  'POST /api/attempt': (b) => {
    need(isId(b.id) && questionIds.has(b.qid) && isTime(b.at) && typeof b.ok === 'boolean', 'invalid attempt')
    need(['practice', 'exam'].includes(b.mode), 'invalid mode')
    const answer = JSON.stringify(b.answer ?? null)
    need(answer.length < 200, 'invalid answer')
    sql.addAttempt.run(b.id, b.qid, b.at, Number(b.ok), Number(!!b.guess), b.mode, answer)
  },
  'POST /api/flag': (b) => {
    need(questionIds.has(b.qid), 'unknown question')
    b.on ? sql.flag.run(b.qid, Date.now()) : sql.unflag.run(b.qid)
  },
  'POST /api/exam': (b) => {
    need(isId(b.id) && isTime(b.startedAt) && Number.isSafeInteger(b.revision) && Array.isArray(b.items), 'invalid exam')
    sql.saveExam.run(b.id, b.startedAt, b.revision, JSON.stringify(b))
  },
  'POST /api/exam/delete': (b) => { need(isId(b.id), 'invalid id'); sql.deleteExam.run(b.id) },
  'POST /api/setting': (b) => {
    need(Object.hasOwn(SETTINGS, b.key) && SETTINGS[b.key](b.value), 'invalid setting')
    sql.setting.run(b.key, JSON.stringify(b.value))
  },
}

async function readJson(req) {
  // Without a login, any web page you visit could try to post here. Browsers cannot send this content
  // type to another site without permission, and we never give that permission.
  need(req.headers['content-type']?.startsWith('application/json'), 'send application/json')
  const { origin, host } = req.headers
  if (origin && URL.parse(origin)?.host !== host) throw new Bad('wrong origin', 403)
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    if ((size += chunk.length) > MAX_BODY) throw new Bad('too large', 413)
    chunks.push(chunk)
  }
  let body
  try { body = JSON.parse(Buffer.concat(chunks)) } catch { throw new Bad('invalid JSON') }
  need(body && typeof body === 'object' && !Array.isArray(body), 'send an object')
  return body
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  const json = (status, value) => {
    const body = gzipSync(JSON.stringify(value))
    res.writeHead(status, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', 'Content-Encoding': 'gzip', 'Content-Length': body.length })
    res.end(body)
  }
  try {
    const path = req.url.split('?')[0]
    if (path.startsWith('/api/')) {
      const route = routes[`${req.method} ${path}`]
      if (!route) throw new Bad('not found', 404)
      const result = route(req.method === 'POST' ? await readJson(req) : undefined)
      return json(200, result ?? { ok: true })
    }
    const file = files.get(path)
    if (!file) throw new Bad('not found', 404)
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Bad('method not allowed', 405)
    res.setHeader('ETag', file.etag)
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Vary', 'Accept-Encoding')
    if (req.headers['if-none-match'] === file.etag) return res.writeHead(304).end()
    const zip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
    const body = zip ? file.gzip : file.body
    res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': body.length, ...(zip && { 'Content-Encoding': 'gzip' }) })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch (error) {
    if (!(error instanceof Bad)) console.error(error)
    if (res.headersSent) return res.destroy()
    json(error instanceof Bad ? error.status : 500, { error: error instanceof Bad ? error.message : 'server error' })
  }
})
server.listen(PORT, HOST, () => console.log(`CISSP Trainer on http://${HOST}:${server.address().port}, data in ${DATA}`))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.close(() => { db.close(); process.exit(0) }); server.closeIdleConnections() })
