// Each file is its own transaction. A preview may live longer than a sync,
// so re-evaluate account binding, totals and duplicate matches at commit time.
import {parseStatement,statementBank} from './finance-import.mjs'
import {amount,applyBatch,fingerprint,get,now,prepareBatch,uid,validateAccountDate} from './finance-model.mjs'

const empty = () => ({accepted:[],review:[],duplicates:[]})
const controls = ['opening','closing','credit','debit']
const boundFields = ['from','to',...controls]
const pendingMessage = 'Отправка на Диск не завершена. Повторите синхронизацию и проверьте файл ещё раз.'
const noAccount = 'Выберите счёт. Для автоматического выбора нужна подтверждённая связь с номером счёта или договора.'
const has = (o,key) => Object.hasOwn(o,key) && o[key] !== undefined
const isPresent = value => value !== null && value !== undefined && value !== ''
const issue = (u,msg) => { if (!u.issues.includes(msg)) u.issues.push(msg) }
function fail(u,msg,status = 'error') {
  issue(u,msg)
  u.canApply = false
  u.status = status
  return u
}
function valuesWithOverrides(parsed,options) {
  const data = {...parsed,errors:[...parsed.errors],warnings:[...parsed.warnings]}
  for (const key of boundFields) {
    if (!has(options,key)) continue
    const input = options[key]
    if (!isPresent(input)) {
      delete data[key]
      continue
    }
    if (key === 'from' || key === 'to') data[key] = input
    else {
      try {
        data[key] = typeof input === 'string' ? amount(input) : input
        if (!Number.isSafeInteger(data[key])) throw Error()
      } catch {
        delete data[key]
        data.errors.push({line:1,reason:'Проверьте введённые суммы. Нужна точность до копейки.'})
      }
    }
  }
  const conflicts = (data.conflictingMeta || []).filter(key=>!has(options,key))
  if (conflicts.length) data.errors.push({line:1,reason:'Сверьте противоречивые даты и итоги документа и введите их вручную.'})
  return data
}
function matchAccount(state,data,explicit) {
  const ids = new Set(data.identityHash ? state.imports.filter(batch =>
    batch.source === 'file' && !batch.cancelled && batch.identityHash === data.identityHash
  ).map(batch=>batch.accountId) : [])
  const bound = ids.size === 1 ? [...ids][0] : ''
  return {accountId:explicit || bound || '',conflict:ids.size > 1 || !!(bound && explicit && bound !== explicit)}
}
function reportTotals(u) {
  const {data} = u
  const ids = new Set()
  let plus = 0, minus = 0
  for (const row of data.rows) {
    if (row.amount > 0) plus += row.amount
    else minus -= row.amount
    if (!row.externalId) continue
    if (ids.has(row.externalId)) {
      fail(u,'Внутри файла повторяется ID операции. Проверьте исходные строки и сопоставление ID.')
      break
    }
    ids.add(row.externalId)
  }
  u.plus = plus
  u.minus = minus
  if (!Number.isSafeInteger(plus) || !Number.isSafeInteger(minus)) return fail(u,'Обороты выходят за пределы точности в копейках.')
  if (data.credit != null && data.credit !== plus || data.debit != null && data.debit !== minus)
    fail(u,'Обороты расходятся с документом. Проверьте суммы зачислений и списаний.')
  if (data.opening != null && data.closing != null &&
      BigInt(data.opening)+BigInt(plus)-BigInt(minus) !== BigInt(data.closing))
    fail(u,'Начальный остаток с учётом операций расходится с конечным. Сверьте период и суммы.')
}
function checkDates(u,a) {
  const {data} = u
  const dated = !!(data.from || data.to || data.opening != null || data.closing != null)
  if (dated) {
    try {
      validateAccountDate(a,data.from)
      validateAccountDate(a,data.to)
      if (data.from > data.to) throw Error()
    } catch { return fail(u,'Укажите обе даты выписки в пределах срока действия счёта.') }
  }
  for (const r of data.rows) {
    const date = r.postedDate || r.date
    try {
      validateAccountDate(a,date)
      validateAccountDate(a,r.date)
      if (dated && (date < data.from || date > data.to)) throw Error()
    } catch { return fail(u,'Строка ' + r.line + '. Дата вне срока действия счёта, периода выписки или в будущем.') }
  }
  if (a.type === 'credit' && (data.opening > 0 || data.closing > 0))
    fail(u,'Долг по кредитной карте указывается со знаком минус. Проверьте остатки и исключите кредитный лимит.')
}

// The opening of day D and the close of D−1 refer to the same instant.
const balanceDay = (date,start) => Date.parse(date) - (start ? 86400000 : 0)

// An order-independent digest flags re-exports with a different filename,
// encoding or delimiter. Identical purchases on distinct accounts can be real,
// so only byte-identical files (on the same sheet) are hard duplicates.
async function contentHash(rows) {
  const records = rows.map(r=>JSON.stringify([r.date,r.postedDate || '',r.time || '',r.amount,
    r.description,r.merchant || '',r.externalId || ''])).sort()
  return fingerprint(new Blob([records.join('\n')]))
}

function assess(state,prepared) {
  const {data,requested,hash} = prepared
  const {accountId,conflict} = matchAccount(state,data,requested)
  const u = {...prepared,accountId,issues:[],status:'ready',canApply:true,checked:false,
    plus:0,minus:0,result:{...empty(),review:data.rows},valid:[]}
  const previous = hash && state.imports.find(b=>!b.cancelled && b.source === 'file' && b.hash === hash)
  if (previous) {
    u.importId = previous.id
    u.accountId = previous.accountId
    const msg = accountId && previous.accountId !== accountId ?
      'Этот файл уже загружен на другой счёт. Проверьте прежнюю загрузку.' :
      'Файл уже загружен. Повторная запись не требуется.'
    return fail(u,msg,'duplicate')
  }
  if (data.errors.length || !data.rows.length) fail(u,'Файл не загружен. Исправьте все отклонённые строки или сопоставление столбцов.')
  reportTotals(u)
  if (conflict) return fail(u,'Реквизиты связаны с другим счётом. Проверьте выбор счёта и историю загрузок.')
  const a = get(state.accounts,accountId)
  if (!a) return fail(u,noAccount,u.status === 'error' ? 'error' : 'review')
  if (data.bank && statementBank(a.bank) !== data.bank)
    return fail(u,'Банк в документе отличается от банка выбранного счёта.')
  if ((a.currency || 'RUB') !== 'RUB') return fail(u,'Импорт поддерживает рублёвые счета.')
  if (data.identityType && state.imports.some(b=>b.accountId === accountId &&
      b.source === 'file' && !b.cancelled && b.identityType === data.identityType && b.identityHash !== data.identityHash))
    return fail(u,'У выбранного счёта другой номер счёта или договора. Проверьте реквизиты и предыдущие загрузки.')
  checkDates(u,a)
  if (u.status === 'error') return u
  try { u.result = prepareBatch(state,accountId,data.rows) }
  catch (error) { return fail(u,error.message) }
  u.valid = data.rows
  u.complete = !!(data.from && data.to) && !data.sectionStopped
  u.checked = u.complete && controls.every(k=>Number.isSafeInteger(data[k]))
  if (data.bankHint && statementBank(a.bank) !== data.bankHint)
    issue(u,'Таблица похожа на выгрузку другого банка. Проверьте выбор счёта.')
  if (data.format === 'pdf' && !u.checked)
    issue(u,'Сверьте распознавание PDF с исходным документом. Для автоматической загрузки нужны период, оба остатка и оба оборота.')
  if (data.sheets?.length > 1 && !prepared.sheetChosen)
    issue(u,'В книге несколько листов. Подтвердите лист с операциями.')
  if (data.needsConfirmation)
    issue(u,'Уточните предупреждения по исходному документу.')
  if (u.rowHash && state.imports.some(b=>!b.cancelled && b.accountId !== accountId && b.rowHash === u.rowHash))
    issue(u,'Такой же набор строк ранее загружен на другой счёт. Сравните документы перед подтверждением.')
  for (const [date,value,start] of [[data.from,data.opening,true],[data.to,data.closing,false]]) {
    if (value != null && state.balances.some(b=>b.accountId === accountId &&
        balanceDay(b.date,b.startOfDay) === balanceDay(date,start) && b.amount !== value))
      issue(u,'Для этой даты уже сохранён другой остаток. Проверьте расхождение перед подтверждением.')
  }
  if (u.issues.length) u.status = 'review'
  return u
}

// Monetary overrides are integer kopecks, or form strings in rubles.
// Null/empty clears a field. An omitted field keeps its statement value.
export async function prepareUpload(state,file,options = {}) {
  const requested = options.accountId || ''
  const parsed = await parseStatement(file,{
    bank:get(state.accounts,requested)?.bank || '',mapping:options.mapping || {},sheet:options.sheet,
  })
  const data = valuesWithOverrides(parsed,options)
  const hash = file?.size && file.size <= 16*1024*1024 ? await fingerprint(file,data.sheet) : ''
  const rowHash = data.rows.length && !data.errors.length ? await contentHash(data.rows) : ''
  return assess(state,{
    file,name:file?.name || '',data,requested,hash,rowHash,sheetChosen:isPresent(options.sheet),
    bank:data.bank || data.bankHint || '',identity:data.identity || '',
  })
}

export function applyUpload(state,upload,{confirmed = false} = {}) {
  if (!upload.canApply) throw Error(upload.issues[0] || 'Загрузка пока недоступна.')
  const current = assess(state,upload)
  if (!current.canApply || (current.status !== 'ready' && !confirmed))
    throw Error(current.issues[0] || 'Проверьте файл перед загрузкой.')
  if (current.accountId !== upload.accountId ||
      ['accepted','duplicates','review'].some(k=>current.result[k].length !== upload.result[k].length))
    throw Error('История счёта изменилась. Пересчитайте предварительный просмотр.')
  const {accountId,name,hash,rowHash,plus,minus,complete,checked,result,data} = current
  const {opening,closing,credit,debit,from,to,identityHash,identityType,sheet} = data
  const batch = {id:uid(),accountId,source:'file',at:now(),name,hash,rowHash,identityHash,identityType,
    sheet,from,to,opening,closing,credit,debit,plus,minus,checked,complete,errors:[],warnings:data.warnings}
  applyBatch(state,batch,result)
  return batch.id
}


function blocked(file,accountId,message,status) {
  const data = {rows:[],headers:[],errors:[],mapping:{},warnings:[],format:''}
  const u = {file,name:file?.name || '',accountId,data,hash:'',identity:'',bank:'',plus:0,minus:0,valid:[],result:empty(),issues:[]}
  return fail(u,message,status)
}

// Serial processing lets later files see earlier duplicates, bindings and
// balances. A write in doubt must be synchronised before another attempt.
export async function uploadFiles(vault,files,{accountId = ''} = {}) {
  const results = []
  for (const file of files) {
    if (vault.pending) {
      results.push(blocked(file,accountId,pendingMessage,'review'))
      continue
    }
    let u
    try {
      u = await prepareUpload(vault.state,file,{accountId})
      if (vault.pending) fail(u,pendingMessage,'review')
      else if (u.status === 'ready') {
        let id
        await vault.change(s=>{ id = applyUpload(s,u) })
        if (vault.pending) fail(u,pendingMessage,'review')
        else if (get(vault.state.imports,id)) Object.assign(u,{importId:id,status:'applied',canApply:false})
        else {
          const fresh = assess(vault.state,u)
          if (fresh.status === 'duplicate') u = fresh
          else fail(u,'Изменения не подтверждены. Проверьте одновременные изменения и обновите архив.','review')
        }
      }
    } catch {
      const msg = vault.pending ? pendingMessage : u ?
        'Не удалось записать файл. Обновите архив и повторите проверку.' :
        'Не удалось прочитать документ. Проверьте формат и доступ к файлу.'
      const status = vault.pending ? 'review' : 'error'
      if (u) fail(u,msg,status)
      else u = blocked(file,accountId,msg,status)
    }
    results.push(u)
  }
  return results
}
