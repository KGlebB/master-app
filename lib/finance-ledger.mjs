// All amounts are signed integer kopecks. The source rows are immutable inputs:
// links, classification and estimates are projections, never postings.
const norm = value => String(value ?? '').trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ')
const key = (...parts) => JSON.stringify(parts)
const amountOK = Number.isSafeInteger
const asDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value
const shift = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0,10)
const stamp = x => Date.parse(x) || 0
// An edit can introduce new fields (e.g. time, merchant or MCC). Those must
// not become part of the original fingerprint on the following import.
const original = row => row.original && row.source !== 'manual'
  ? {accountId:row.accountId,currency:row.currency,date:row.date,amount:row.amount,...row.original}
  : row
const currency = x => norm(x?.currency || 'RUB').toUpperCase()
const portfolio = a => ['broker','iis','investbox'].includes(a.type)
const manual = row => row.source === 'manual'
const external = row => String(row.externalId ?? '').trim()
const title = row => norm(row.merchant || row.description)
const time = row => /^\d\d:\d\d$/.test(row.time) ? row.time + ':00' : (row.time || '')
const purchaseDate = row => asDate(row.purchaseDate) ? row.purchaseDate : row.date
const posting = row => row.postedDate || row.date
const identifiable = row => row.merchant || !/^(операция|покупка|оплата|прочее|доход|расход|перевод|платеж|поступление|списание|неизвестно)$/.test(title(row))
const byTill = x => key(x.accountId,currency(x),purchaseDate(x),time(x),title(x))
const byDetails = x => key(x.accountId,currency(x),purchaseDate(x),x.amount,title(x))
const bucket = (map,k) => {
  if (!map.has(k)) map.set(k,[])
  return map.get(k)
}
function add(a,b) {
  const result = a + b
  if (!amountOK(result)) throw RangeError('Сумма выходит за пределы точного учёта в копейках.')
  return result
}
function signature(row) {
  return key(row.accountId,currency(row),row.date,time(row),row.amount,
    norm(row.description),norm(row.merchant),norm(row.mcc),norm(row.bankCategory))
}
const sameMoney = (a,b) => a.accountId === b.accountId && currency(a) === currency(b)
  && a.date === b.date && a.amount === b.amount
const pairKey = (a,b) => a < b ? key(a,b) : key(b,a)
function decisions(links = []) {
  const byPair = new Map()
  for (const link of links) byPair.set(pairKey(link.a,link.b),link)
  return byPair
}

// Manual purchases are linked only on reciprocal, unambiguous evidence. Weak
// candidates remain visible, including a different amount at the same till/time.
function purchaseMatches(rows, blocked) {
  const money = new Map(), till = new Map(), candidates = new Map()
  const raw = new Map(rows.map(row => [row,original(row)]))
  const byAmount = x => key(x.accountId,currency(x),purchaseDate(x),x.amount)
  for (const row of rows) if (!manual(row)) {
    const x = raw.get(row)
    bucket(money,byAmount(x)).push(row)
    if (x.time && title(x)) bucket(till,byTill(x)).push(row)
  }
  for (const row of rows) if (manual(row)) {
    const x = raw.get(row)
    const possible = new Set([...(money.get(byAmount(x)) || []), ...(till.get(byTill(x)) || [])])
    for (const other of possible) {
      const y = raw.get(other)
      if (blocked(row,other) || (x.time && y.time && time(x) !== time(y)) ||
          (x.merchant && y.merchant && title(x) !== title(y)) || (x.mcc && y.mcc && norm(x.mcc) !== norm(y.mcc))) continue
      bucket(candidates,row).push(other)
      bucket(candidates,other).push(row)
    }
  }
  const certain = new Map()
  for (const [row,others] of candidates) {
    if (manual(row) || others.length !== 1 || candidates.get(others[0]).length !== 1) continue
    const x = raw.get(row), y = raw.get(others[0])
    if (x.amount === y.amount && row.amount === others[0].amount && x.time && y.time &&
        title(x) && title(x) === title(y) && identifiable(x) && identifiable(y)) certain.set(row,others[0])
  }
  return {candidates,certain}
}

// Import is a multiset comparison. Two identical rows in one statement are
// two purchases unless a stable ID proves otherwise. A second statement can
// consume each previously imported occurrence at most once.
export function planImport(state,accountId,rows) {
  const result = {accepted:[],duplicates:[],review:[]}
  const previous = (state.entries || []).filter(x => x.accountId === accountId)
  const byId = new Map(), byExternal = new Map(), byContent = new Map()
  const byMoment = new Map(), byMerchant = new Map()
  const incoming = rows.map(row => ({...row, accountId, source:row.source || 'file'}))
  const links = decisions(state.links)
  const linked = new Set([...links.values()].filter(x => x.type === 'duplicate').flatMap(x => [x.a,x.b]))
  const blocked = (a,b) => links.get(pairKey(a.id,b.id))?.type === 'separate'
  const consumed = new Set(), status = new Map()
  for (const row of previous) if (!manual(row)) {
    if (row.id) byId.set(row.id,row)
    const signatures = new Set(), identifiers = new Set()
    for (const raw of [original(row),...(row.confirmations || []).map(ref => ref.data)]) {
      const id = external(raw), line = signature(raw)
      if (id && !identifiers.has(id)) bucket(byExternal,id).push(row)
      identifiers.add(id)
      if (signatures.has(line)) continue
      signatures.add(line)
      bucket(byContent,line).push(row)
      if (raw.time && title(raw)) bucket(byMoment,byTill(raw)).push(row)
      if (title(raw)) bucket(byMerchant,byDetails(raw)).push(row)
    }
  }
  // Reserve exact identifiers before matching rows from exports lacking IDs.
  for (const row of incoming) {
    const raw = original(row), id = external(raw)
    const sameId = row.id && byId.get(row.id)
    const found = [...(sameId ? [sameId] : []), ...(id ? byExternal.get(id) || [] : [])]
      .filter(x => !blocked(row,x))
    const exact = found.find(x => sameMoney(original(x),raw))
    if (exact) {
      consumed.add(exact)
      row.duplicateOf = exact.id
      status.set(row,'duplicates')
    } else {
      if (found.length) {
        row.reviewOf = [...new Set(found.map(x => x.id).filter(Boolean))]
        status.set(row,'review')
      }
      if (row.id) byId.set(row.id,row)
      if (id) bucket(byExternal,id).push(row)
    }
  }
  for (const row of incoming) if (!status.has(row)) {
    const raw = original(row)
    const similar = (byContent.get(signature(raw)) || []).filter(x => !consumed.has(x) && !blocked(row,x))
    const exact = similar.find(x => !external(raw) || !external(original(x)))
    if (exact) {
      consumed.add(exact)
      row.duplicateOf = exact.id
      status.set(row,'duplicates')
    }
  }
  for (const row of incoming) if (!status.has(row)) {
    const raw = original(row)
    const similar = (byContent.get(signature(raw)) || []).filter(x => !consumed.has(x) && !blocked(row,x))
    if (similar.length && (row.source === 'api' || similar.some(x => x.source === 'api'))) {
      // A broker operation may have been reissued with a different identifier.
      row.reviewOf = similar.map(x => x.id).filter(Boolean)
      status.set(row,'review')
    } else {
      // Export formats differ in optional MCC, category and time. When the
      // source did not provide stable IDs, a weaker match needs a decision.
      const plausible = new Set([...(byMoment.get(byTill(raw)) || []), ...(byMerchant.get(byDetails(raw)) || [])])
      const possible = [...plausible].filter(x => {
        if (blocked(row,x) || consumed.has(x)) return false
        const other = original(x)
        return !(external(raw) && external(other)) && Math.sign(other.amount) === Math.sign(raw.amount)
          && !(raw.time && other.time && time(other) !== time(raw))
      })
      if (possible.length) {
        row.reviewOf = possible.map(x => x.id).filter(Boolean)
        status.set(row,'review')
      }
    }
  }
  const rowsToCompare = [...previous.filter(x => !linked.has(x.id)), ...incoming.filter(x => !status.has(x))]
  const {candidates,certain} = purchaseMatches(rowsToCompare,blocked)
  for (const row of incoming) {
    if (!status.has(row) && candidates.has(row) && !certain.has(row)) status.set(row,'review')
    result[status.get(row) || (row.kind === 'review' ? 'review' : 'accepted')].push(row)
  }
  return result
}

function duplicates(entries,links,warn) {
  const groups = new Map()
  for (const row of entries) groups.set(row.id,[row])
  const blocked = (a,b) => groups.get(a.id).some(x => groups.get(b.id)
    .some(y => links.get(pairKey(x.id,y.id))?.type === 'separate'))
  function join(a,b) {
    const left = groups.get(a), right = groups.get(b)
    if (!left || !right || left === right || blocked(left[0],right[0])) return
    if (left[0].accountId !== right[0].accountId) {
      warn('Нельзя объединить дубли на разных счетах.')
      return
    }
    for (const row of right) groups.set(row.id,left)
    left.push(...right)
  }
  for (const link of links.values()) if (link.type === 'duplicate') join(link.a,link.b)
  // Synchronisation can deliver two copies before either client sees the
  // other's import. A no-ID match needs distinct import batches and an ordinal.
  const stable = new Map(), batches = new Map()
  for (const row of entries) if (!manual(row)) {
    const x = original(row)
    if (external(x)) {
      const k = key(x.accountId,currency(x),external(x),x.date,x.amount)
      if (stable.has(k)) join(stable.get(k),row.id)
      else stable.set(k,row.id)
    } else if (row.importId) {
      const k = signature(x)
      if (!batches.has(k)) batches.set(k,new Map())
      for (const batch of new Set([row.importId,...(row.alsoFrom || [])])) {
        bucket(batches.get(k),batch).push(row)
      }
    }
  }
  // Imports can share already reconciled rows through alsoFrom. Reserve
  // these matches before assigning any unmatched occurrences by position.
  for (const batchesForKey of batches.values()) {
    if (batchesForKey.size < 2) continue
    const [reference,...others] = [...batchesForKey.values()].sort((a,b) => b.length-a.length)
    const known = new Set(reference)
    for (const other of others) {
      const counted = new Set(other)
      const unused = reference.filter(x => !counted.has(x))
      let cursor = 0
      for (const row of other) if (!known.has(row)) join(unused[cursor++].id,row.id)
    }
  }
  const unmatched = [...new Set(groups.values())]
    .filter(group => group.length === 1 || !group.some(manual))
    .map(group => group[0])
  const {candidates,certain} = purchaseMatches(unmatched,blocked)
  for (const [row,other] of certain) join(row.id,other.id)
  const rows = [], owner = new Map(), pending = new Set(), manualCategories = new Set()
  for (const members of new Set(groups.values())) {
    const main = members.find(x => !manual(x) && x.original) || members.find(x => !manual(x)) || members[0]
    const row = {...main, duplicateIds:members.filter(x => x !== main).map(x => x.id), suggestions:[]}
    const written = members.find(manual)
    if (written?.category) manualCategories.add(row)
    if (written && written !== main) {
      for (const field of ['category','comment','targetId','transferId','kind','incomePart']) {
        const changed = main.original && main.original[field] !== main[field] && main[field]
        if (written[field] && written[field] !== 'auto' && !changed) row[field] = written[field]
      }
    }
    if (members.some(x => x.amount !== main.amount)) warn('У объединённых записей разные суммы. Проверьте выбранную сумму.')
    for (const member of members) owner.set(member.id,row)
    rows.push(row)
  }
  for (const [member,others] of candidates) {
    const row = owner.get(member.id)
    if (!manual(row) || row.duplicateIds.length) continue
    for (const candidate of others) {
      const other = owner.get(candidate.id)
      if (other === row || other.duplicateIds.length) continue
      suggest(row,other)
      pending.add(row)
    }
  }
  const byExternal = new Map()
  for (const row of rows) {
    const possible = new Set(row.reviewOf || [])
    // Concurrent imports may introduce two revisions of one source event
    // before either client has seen the other client's statement.
    if (!manual(row) && external(row) && !possible.size) {
      const id = key(row.accountId,external(row))
      if (byExternal.has(id)) possible.add(byExternal.get(id))
      else byExternal.set(id,row.id)
    }
    for (const id of possible) {
      const other = owner.get(id)
      if (other && other !== row && !blocked(row,other)) {
        suggest(row,other)
        pending.add(row)
      }
    }
  }
  if (pending.size) warn('Возможные дубли отложены до проверки и исключены из повторного подсчёта.')
  return {rows,owner,pending,blocked,manualCategories}
}

function suggest(a,b) {
  if (!a.suggestions.includes(b.id)) a.suggestions.push(b.id)
  if (!b.suggestions.includes(a.id)) b.suggestions.push(a.id)
}
const transferText = x => /перевод|между своими|сбп|пополнен|вывод средств|снятие налич|внесение налич|погашение|закрытие вклада|возврат вклада|transfer|withdrawal|deposit/i
  .test([x.description,x.bankCategory].join(' '))
function classify(row,account) {
  if (row.kind === 'internal' && !portfolio(account)) return 'transfer'
  if (row.kind && row.kind !== 'auto') return row.kind
  if (row.targetId || row.transferId) return 'transfer'
  if (transferText(row) || !row.amount || (!title(row) && !row.mcc && !row.bankCategory) ||
    /^(?:неизвестн|неопознан|прочее$|другое$|unknown$)/.test(title(row))) return 'review'
  if (row.amount > 0 && /возврат|refund/i.test(row.description || '')) return 'refund'
  if (portfolio(account) && /покупка|продажа|сделка|buy|sell/i.test(row.description || '')) return 'internal'
  return row.amount > 0 ? 'income' : 'expense'
}

// A single deposit payout can include accrued interest and returned principal.
// Only principal has a matching negative leg. Cash credited is the full amount.
const principal = row => row.amount - (row.incomePart || 0)
function transfers(projection,links,accounts,warn) {
  const {rows,owner,pending,blocked} = projection
  const eligible = row => row && !row.pairedId && !pending.has(row) && row.amount !== 0
  function bind(a,b) {
    if (!eligible(a) || !eligible(b) || a.accountId === b.accountId || principal(a) !== -principal(b) || blocked(a,b)) return false
    a.pairedId = b.id
    b.pairedId = a.id
    a.kind = b.kind = 'transfer'
    return true
  }
  for (const link of links.values()) if (link.type === 'transfer') {
    if (!bind(owner.get(link.a),owner.get(link.b))) warn('Проверьте связь перевода, счета и суммы сторон.')
  }
  const byId = new Map(), byDay = new Map(), pairs = new Map()
  for (const row of rows) if (eligible(row) && row.transferId) bucket(byId,row.transferId).push(row)
  for (const sides of byId.values()) if (sides.length === 2) bind(...sides)
  for (const row of rows) if (eligible(row) && ['review','transfer'].includes(row.kind)) {
    bucket(byDay,key(principal(row),row.date)).push(row)
  }
  for (const a of rows) {
    if (!eligible(a) || a.amount >= 0 || !['review','transfer'].includes(a.kind)) continue
    for (const day of [a.date,shift(a.date,1),shift(a.date,-1)]) {
      for (const b of byDay.get(key(-a.amount,day)) || []) {
        if (a.accountId === b.accountId || blocked(a,b) ||
            (a.targetId && a.targetId !== b.accountId) || (b.targetId && b.targetId !== a.accountId) ||
            (a.transferId && b.transferId && a.transferId !== b.transferId)) continue
        const targeted = a.targetId === b.accountId || b.targetId === a.accountId
        const sameInstant = a.date === b.date && a.time && time(a) === time(b)
        const bothTransfers = a.kind === 'transfer' && b.kind === 'transfer'
        const reliable = targeted || (bothTransfers && a.date === b.date) ||
          (sameInstant && transferText(a) && transferText(b))
        bucket(pairs,a).push({other:b,reliable})
        bucket(pairs,b).push({other:a,reliable})
      }
    }
  }
  for (const [a,matches] of pairs) {
    if (a.amount >= 0) continue
    const {other:b,reliable} = matches[0]
    if (reliable && matches.length === 1 && pairs.get(b).length === 1 && bind(a,b)) continue
    for (const {other} of matches) suggest(a,other)
  }
  for (const row of rows) {
    if (row.kind !== 'transfer' || row.pairedId) continue
    if (row.accountId === row.targetId || !accounts.has(row.targetId) || row.suggestions.length) row.kind = 'review'
  }
}

function categoryFor(row,rules,kind=row.kind) {
  // The broker adapter ships default categories; a user's explicit choice
  // or edit takes precedence over rules, defaults come last.
  const brokerDefault = row.source === 'api' && !row.updatedAt && row.original?.category === row.category
  if (row.category && !brokerDefault) return row.category
  if (['income','expense','refund'].includes(kind)) {
    for (const rule of rules) {
      if ((rule.from && row.date < rule.from) || (rule.kind && rule.kind !== kind)) continue
      if (rule.afterCreatedAt && !(stamp(row.createdAt) > stamp(rule.afterCreatedAt))) continue
      if (!['description','merchant','mcc','bankCategory'].includes(rule.field)) continue
      const value = norm(row[rule.field]), match = norm(rule.match)
      if (value && match && rule.category && (rule.field === 'mcc' ? value === match : value.includes(match))) return rule.category
    }
  }
  return row.category || row.bankCategory || 'Без категории'
}

// Dates in statements are inclusive. Only an explicitly reported interval
// establishes coverage (including a statement with zero transactions).
function coverage(account,imports,warn) {
  const periods = [], gaps = []
  const spans = imports.filter(x => x.accountId === account.id && asDate(x.from) && asDate(x.to)
    && x.from <= x.to && !x.cancelled && x.complete !== false).sort((a,b) => a.from.localeCompare(b.from))
  for (const {from,to} of spans) {
    const last = periods.at(-1)
    if (!last || from > shift(last.to,1)) periods.push({from,to})
    else if (to > last.to) last.to = to
  }
  let next = account.opened
  for (const period of periods) {
    if (next && period.from > next) gaps.push({from:next,to:shift(period.from,-1)})
    next = shift(period.to,1)
  }
  if (next && account.closed && next <= account.closed) gaps.push({from:next,to:account.closed})
  if (gaps.length) warn(account.name + ' — в истории есть пропуски.')
  return {periods,gaps}
}

const active = (a,date) => (!a.opened || a.opened <= date) && (a.closed ? a.closed > date : !a.archived)
const current = a => !a.closed && !a.archived
const net = (account,n) => account.type === 'credit' ? Math.min(0,n) : n
const after = (row,snapshot) => row.date > snapshot.date || (row.date === snapshot.date &&
  (snapshot.startOfDay || (manual(row) && snapshot.at && stamp(row.createdAt) > stamp(snapshot.at))))

function capital(state,accounts,rows,pending,warn) {
  const history = new Map(), common = new Map(), flows = new Map()
  for (const entry of rows) {
    if (pending.has(entry) || entry.kind === 'internal') continue
    // The purchase date drives the budget. Reconciliation instead uses
    // the bank's posting date whenever the statement provides both.
    const movement = entry.postedDate ? {...entry,date:entry.postedDate} : entry
    bucket(flows,entry.accountId).push(movement)
    if (entry.kind === 'transfer' && !entry.pairedId && !entry.transferId && entry.targetId) {
      bucket(flows,entry.targetId).push({...movement,amount:-principal(entry)})
      warn('Одна сторона перевода ещё не получена. Оценка учитывает движение на втором счёте.')
    }
  }
  for (const b of state.balances || []) {
    const account = accounts.get(b.accountId)
    if (!account || !asDate(b.date) || !amountOK(b.amount)) {
      warn('Есть остаток с неверным счётом, датой или суммой.')
      continue
    }
    if ((account.closed && b.date > account.closed) || (account.opened && b.date < account.opened)) {
      warn(account.name + ' — остаток вне срока действия счёта.')
      continue
    }
    if (currency(account) !== 'RUB' || currency(b) !== 'RUB') {
      warn(account.name + ' — валютный остаток исключён из рублёвого расчёта.')
      continue
    }
    const day = b.startOfDay ? shift(b.date,-1) : b.date
    if (!history.has(account.id)) history.set(account.id,new Map())
    const dates = history.get(account.id), previous = dates.get(day)
    if (previous && !!previous.startOfDay !== !!b.startOfDay && previous.amount !== b.amount) {
      warn(account.name + ' — начальный остаток расходится с конечным за предыдущий день.')
    }
    if (!previous || stamp(previous.at) <= stamp(b.at)) dates.set(day,b)
  }
  let estimate = null
  const dated = new Set()
  const projected = []
  for (const account of accounts.values()) {
    const label = [account.bank,account.name || account.id].filter(Boolean).join(' · ')
    const dates = history.get(account.id) || new Map()
    const days = [...dates.keys()].sort()
    const latest = dates.get(days.at(-1))
    const movements = flows.get(account.id) || []
    for (const day of days) {
      if (!active(account,day)) continue
      if (!common.has(day)) common.set(day,new Map())
      common.get(day).set(account.id,net(account,dates.get(day).amount))
    }
    const amount = latest ? net(account,latest.amount) : null
    let estimated = amount
    if (latest) {
      if (account.type === 'credit' && latest.amount > 0) warn(label + ' — лимит кредитной карты исключён из капитала.')
      let total = amount
      for (const movement of movements) if (after(movement,latest)) total = add(total,movement.amount)
      estimated = net(account,total)
      if (current(account)) {
        estimate = add(estimate || 0,estimated)
        dated.add(days.at(-1))
      }
      // Never treat a market revaluation as unexplained personal income.
      if (!portfolio(account) && days.length > 1) {
        const ordered = movements.slice().sort((a,b) => a.date.localeCompare(b.date) ||
          Number(manual(a))-Number(manual(b)) || stamp(a.createdAt)-stamp(b.createdAt))
        let offset = 0, mismatch = 0
        for (let i=1;i<days.length;i++) {
          const previous = dates.get(days[i-1]), current = dates.get(days[i])
          let balance = net(account,previous.amount)
          while (offset < ordered.length && !after(ordered[offset],current)) {
            const entry = ordered[offset++]
            if (after(entry,previous)) balance = add(balance,entry.amount)
          }
          if (net(account,balance) !== net(account,current.amount)) mismatch++
        }
        if (mismatch) warn(label + ' — остатки расходятся с движениями. Периодов с расхождениями — ' + mismatch + '.')
      }
    } else if (current(account)) warn(label + ' — нет остатка. Текущая оценка неполная.')
    projected.push({...account,amount,date:latest?.date || '',estimated,
      ...coverage(account,state.imports || [],warn)})
  }
  if (dated.size > 1) warn('Для текущей оценки использованы остатки на разные даты.')
  const confirmed = {amount:null,date:''}
  for (const date of [...common.keys()].sort().reverse()) {
    const values = common.get(date)
    if ([...accounts.values()].some(a => active(a,date) && !values.has(a.id))) continue
    confirmed.amount = [...values.values()].reduce(add,0)
    confirmed.date = date
    break
  }
  if (!confirmed.date && accounts.size) warn('Для подтверждения капитала нужны остатки всех действующих счетов на общую дату.')
  const daily = {amount:null,known:0,total:0}
  for (const account of projected) {
    if (!current(account) || !['debit','cash'].includes(account.type)) continue
    daily.total++
    if (account.estimated !== null) {
      daily.known++
      daily.amount = add(daily.amount ?? 0,account.estimated)
    }
  }
  return {accounts:projected,confirmed,estimate,daily}
}

export function computeFinance(state,{from='',to=''}={}) {
  const notes = new Set(), warn = message => notes.add(message)
  const accounts = new Map((state.accounts || []).map(a => [a.id,a]))
  const entries = (state.entries || []).filter(row => {
    const account = accounts.get(row.accountId)
    if (!account || !row.id || !amountOK(row.amount) || !asDate(row.date) || !asDate(posting(row))) {
      warn('Есть операция с неверным счётом, датой или суммой.')
      return false
    }
    if (currency(account) !== 'RUB' || currency(row) !== 'RUB') {
      warn(account.name + ' — валютные операции исключены из рублёвого расчёта.')
      return false
    }
    if ((account.closed && account.closed < posting(row)) || (account.opened && account.opened > posting(row))) {
      warn(account.name + ' — проверьте операции за пределами срока действия счёта.')
      return false
    }
    return true
  })
  const links = decisions(state.links)
  const projection = duplicates(entries,links,warn)
  for (const row of projection.rows) {
    row.kind = projection.pending.has(row) ? 'review' : classify(row,accounts.get(row.accountId))
    if (row.incomePart && (row.kind !== 'transfer' || !amountOK(row.incomePart) ||
        row.incomePart < 0 || row.incomePart >= row.amount)) {
      row.kind = 'review'
      delete row.incomePart
      warn('Проверьте сумму процентов в поступлении со вклада.')
    }
    if (!manual(row) && row.original && amountOK(row.original.amount) && row.original.amount !== row.amount) {
      warn(accounts.get(row.accountId).name + ' — исправленная сумма отличается от исходной.')
    }
  }
  transfers(projection,links,accounts,warn)
  const totals = capital(state,accounts,projection.rows,projection.pending,warn)
  const breakdown = new Map(), rows = []
  let income = 0, expense = 0, review = 0
  for (const row of projection.rows) {
    if (row.kind === 'review') warn('Есть операции на проверке. Доходы и расходы могут быть неполными.')
    if ((from && row.date < from) || (to && row.date > to)) continue
    const partial = row.kind === 'transfer' && row.incomePart
    const kind = partial ? 'income' : row.kind
    if (!projection.manualCategories.has(row)) row.category = categoryFor(row,state.rules || [],kind)
    rows.push(row)
    const value = partial || Math.abs(row.amount)
    if (kind === 'review') { review = add(review,value); continue }
    if (kind === 'income') income = add(income,value)
    else if (kind === 'expense') expense = add(expense,value)
    else if (kind === 'refund') expense = add(expense,-value)
    else continue
    const id = key(kind,row.category)
    if (!breakdown.has(id)) breakdown.set(id,{kind,category:row.category,amount:0})
    const item = breakdown.get(id)
    item.amount = add(item.amount,value)
  }
  rows.sort((a,b) => b.date.localeCompare(a.date) || time(b).localeCompare(time(a)) || a.id.localeCompare(b.id))
  return {...totals,rows,income,expense:Math.max(0,expense),review,warnings:[...notes],breakdown:[...breakdown.values()]}
}
