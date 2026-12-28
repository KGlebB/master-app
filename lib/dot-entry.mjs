// Incoming documents carry data only. Neither an author nor a target owner
// may be selected by the sender. Personal suggestions need separate UI approval.
const fields = {
  task: ['title', 'due', 'status', 'projectIds', 'url'],
  personal: ['title', 'due'],
  event: ['title', 'taskId', 'at', 'url'],
  project: ['title', 'stage', 'url'],
  update: ['status', 'due', 'title', 'projectIds', 'url'],
  projectUpdate: ['title', 'stage', 'url']
}
const limit = 16 * 1024
const isId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
const own = (object, key) => Object.hasOwn(object, key)
function requireValue(ok, message) {
  if (!ok) throw Error(message)
}
function dependency(message) {
  throw Object.assign(Error(message), {code:'dependency'})
}
function date(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}
function safeLink(value) {
  if (!/^https?:\/\//i.test(value) || /[\s\\\u0000-\u001f]/u.test(value)) return false
  let url
  try { url = new URL(value) } catch { return false }
  const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()]
  return !url.username && !url.password &&
    !keys.some(name => /^(access_token|refresh_token|token|api_key|client_secret)$/i.test(name))
}

function validate(source, key) {
  requireValue(source && typeof source === 'object' && !Array.isArray(source), 'Ожидается одна запись dot.')
  const {type} = source
  requireValue(typeof type === 'string' && own(fields, type), 'Неизвестный тип записи dot.')
  requireValue(typeof key === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(key) && source.key === key,
    'Неверный ключ или имя файла dot.')
  const target = type === 'update' ? 'taskId' : type === 'projectUpdate' ? 'projectId' : ''
  const allowed = ['type','key', ...fields[type], ...(target ? [target, 'base'] : [])]
  for (const [name, value] of Object.entries(source)) {
    requireValue(allowed.includes(name), 'В записи dot есть запрещённые поля.')
    requireValue(name === 'projectIds' ? Array.isArray(value) && value.every(isId) : typeof value === 'string',
      'Неверный формат поля записи dot.')
  }
  const row = {...source}
  if (target) {
    requireValue(isId(row[target]), 'Укажите идентификатор изменяемой карточки.')
    requireValue(typeof row.base === 'string' && row.base.split(',').every(isId), 'Укажите версию карточки.')
    requireValue(fields[type].some(field => own(row, field)), 'В правке нет изменений.')
  }
  if (!target || own(row, 'title')) {
    requireValue(typeof row.title === 'string' && row.title.trim() && row.title.length <= 300 &&
      !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(row.title), 'Нужно краткое название в одну строку.')
    row.title = row.title.trim()
  }
  if (own(row, 'stage')) {
    requireValue(row.stage.length <= 300 && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(row.stage),
      'Этап должен занимать одну строку.')
    row.stage = row.stage.trim()
  }
  if (type === 'task' || type === 'personal') row.due ??= ''
  if (row.due) requireValue(date(row.due), 'Проверьте срок задачи.')
  if (own(row, 'status')) {
    requireValue(['todo','doing','waiting','done','error'].includes(row.status), 'Неверный статус поручения.')
  }
  if (row.projectIds) row.projectIds = [...new Set(row.projectIds)].sort()
  if (row.url) requireValue(safeLink(row.url), 'Нужна ссылка HTTP или HTTPS без учётных данных.')
  if (type === 'event') {
    requireValue(isId(row.taskId), 'Укажите идентификатор поручения для события.')
    if (row.at) {
      requireValue(date(row.at.slice(0, 10)) &&
        /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(row.at) &&
        Number.isFinite(Date.parse(row.at)), 'Укажите время события с часовым поясом.')
      row.at = new Date(row.at).toISOString()
    }
  }
  return row
}

export function parseDot(text, key) {
  requireValue(typeof text === 'string' && text.length <= limit &&
    new TextEncoder().encode(text).length <= limit, 'Нужен JSON размером до 16 КиБ.')
  let row
  try { row = JSON.parse(text) } catch { throw Error('Проверьте формат JSON записи dot.') }
  // JSON.parse keeps only the last occurrence of repeated fields. The format
  // allows no nested objects, so count all property tokens in the source.
  const parsed = validate(row, key)
  const tokens = text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:)?/g)
  let count = 0
  for (const token of tokens) if (token[1]) count++
  requireValue(count === Object.keys(row).length, 'В записи dot повторяются поля.')
  return parsed
}

export function dotRevision(record) {
  return [...new Set(Object.values(record?._versions ?? {}).flat())].sort().join(',')
}

function related(state, kind, id) {
  const rows = kind === 'task' ? state.tasks : state.projects
  const record = rows?.find(item => item.id === id)
  if (!record) dependency(kind === 'task' ? 'Связанное поручение ещё не найдено.' : 'Связанный проект ещё не найден.')
  requireValue(!record.archived, 'Связанная карточка в архиве.')
  requireValue(!state.conflicts?.some(c => c.kind === kind && c.recordId === id),
    'Сначала разрешите конфликт в связанной карточке.')
  if (kind === 'task') requireValue(record.owner === 'dot', 'Доступны только поручения dot.')
  return record
}

// replay derives the original request for comparison with a known receipt.
// It deliberately supplies no base and must never be used to write a change.
export function dotIntent(source, state, {replay = false} = {}) {
  const row = validate(source, source?.key)
  const {type, key} = row
  const opId = 'dialog-dot-' + key
  const options = {opId, author:'dot'}
  const kind = type === 'event' ? 'event' :
    type === 'project' || type === 'projectUpdate' ? 'project' : 'task'
  const patch = {}
  for (const name of fields[type]) if (own(row, name)) patch[name] = row[name]

  const editing = type === 'update' || type === 'projectUpdate'
  const id = editing ? row.taskId ?? row.projectId : opId
  if (!replay && (editing || type === 'event')) {
    const target = related(state, type === 'event' ? 'task' : kind, editing ? id : row.taskId)
    if (editing) {
      if (dotRevision(target) !== row.base) dependency('Версия карточки изменилась. Нужна актуальная правка.')
      options.base = target
      requireValue(Object.entries(patch).some(([field,value]) =>
        JSON.stringify(target[field]) !== JSON.stringify(value)), 'В правке нет изменений.')
    }
  }
  if (!replay && !editing) {
    requireValue(![state.tasks, state.projects, state.events].some(rows => rows?.some(item => item.id === id)),
      'Этот идентификатор записи уже занят.')
  }
  if (!replay) for (const projectId of row.projectIds ?? []) related(state, 'project', projectId)
  if (type === 'task' || type === 'personal') patch.owner = type === 'task' ? 'dot' : 'me'
  if (type === 'event') {
    patch.at ??= ''
    patch.url ??= ''
  }
  return {kind, id, patch, options}
}
