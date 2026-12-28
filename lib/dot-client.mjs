// The caller supplies an already authorized adapter rooted at MasterApp.
import {parseDot, validDue, validReport, reportIndex} from './dot-entry.mjs'
import {Store} from './store.mjs'
import {syncDot} from './dot.mjs'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const string = value => typeof value === 'string'
const strings = values => Array.isArray(values) && values.every(string)
const rows = (values, fields) => Array.isArray(values) &&
  values.every(row => object(row) && fields.every(field => string(row[field])))

// The inbox format is flat. Compare original fields without applying defaults
// or changing the order of arrays.
function canonical(text) {
  const row = JSON.parse(text)
  return JSON.stringify(row, Object.keys(row).sort())
}

async function submit(adapter, key, text) {
  const path = 'dot/inbox/' + key + '.json'
  await adapter.ensureDir('dot/inbox')
  let failure
  try { await adapter.write(path, text, {overwrite:false}) }
  catch (error) { failure = error }

  // A lost response and a duplicate upload are both resolved by reading the
  // immutable file. Never run the synchronizer on an unconfirmed request.
  let stored
  try { stored = await adapter.read(path) }
  catch (error) {
    throw Object.assign(Error('Запись dot не подтверждена. Повторите её с тем же ключом.'),
      {status:failure?.status ?? error.status, retryable:true})
  }
  if (stored === text) return
  try { parseDot(stored, key) }
  catch {
    throw Object.assign(Error('Повреждён файл входящей записи dot.'), {status:409})
  }
  if (canonical(stored) !== canonical(text)) {
    throw Object.assign(Error('Ключ dot уже занят другой записью.'), {status:409})
  }
}

export async function sendDot(adapter, entry) {
  const key = entry?.key
  const text = JSON.stringify(entry)
  parseDot(text, key)
  await submit(adapter, key, text)
  const db = new Store(adapter)
  await db.init()
  const report = await syncDot(db, adapter)
  const id = Object.hasOwn(report.applied, key) ? report.applied[key] : null
  const status = id ? 'applied' : report.rejected.includes(key) ? 'rejected'
    : report.pending.some(row => row.key === key) ? 'pending' : 'error'
  return {key, id:id || null, status}
}

// The snapshot is untrusted data. Reading it never triggers synchronization.
export async function readDot(adapter) {
  const text = await adapter.read('dot/state.json')
  let state
  try { state = JSON.parse(text) } catch { /* Do not expose file contents. */ }
  if (!object(state) || state.v !== 1 || !string(state.updatedAt) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(state.updatedAt) || !Number.isFinite(Date.parse(state.updatedAt)) ||
    !rows(state.assignments, ['id','base','title','status','due','url']) ||
    !state.assignments.every(row => validDue(row.due) && (row.projectIds === undefined || strings(row.projectIds))) ||
    !rows(state.projects, ['id','base','title','stage','url']) ||
    !rows(state.events, ['id','taskId','title','at','url']) ||
    !object(state.applied) || !Object.values(state.applied).every(string) ||
    !strings(state.pending) || !strings(state.rejected) || !rows(state.errors, ['key','message'])) {
    throw Error('Повреждена или несовместима сводка dot/state.json.')
  }
  // Older snapshots have no reports and may include legacy project links.
  // Rebuild the latest value from observation times, never from delivery order
  // or the cached pointer next to the assignment.
  const assignments = new Set(state.assignments.map(row => row.id))
  const reports = state.reports === undefined ? [] : state.reports
  if (!Array.isArray(reports) ||
    !reports.every(row => validReport(row) && assignments.has(row.taskId)) ||
    new Set(reports.map(row => row.id)).size !== reports.length) {
    throw Error('Повреждены отчёты в сводке dot/state.json.')
  }
  const latest = reportIndex(reports)
  for (const row of state.assignments) {
    row.projectIds = []
    row.latestReport = latest.get(row.id) ?? null
  }
  return state
}
