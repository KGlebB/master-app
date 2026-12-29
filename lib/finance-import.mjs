// Untrusted statements stay in memory. No external conversion service, formula
// evaluation or document embedding. Preserve physical lines for reconciliation.
const fields = {
  date: ['Дата операции','Дата и время операции','Дата операции мск','Дата','Дата и время','Дата платежа','Дата проведения','Дата транзакции','Дата исполнения','Дата расчетов','date','transaction date','datetime'],
  time: ['Время','Время операции','Время совершения','time'],
  amount: ['Сумма платежа','Сумма в валюте счета','Сумма в валюте договора','Сумма операции в валюте счета','Сумма операции в валюте договора','Сумма в рублях','Сумма','Сумма операции','Сумма транзакции','amount','payment','sum'],
  debit: ['Расход','Списание','Списания','Списано','Сумма списания','Сумма по дебету','По дебету','Дебет','Выбытие','Расход денежных средств','debit','expense'],
  credit: ['Приход','Зачисление','Зачисления','Зачислено','Сумма зачисления','Сумма по кредиту','По кредиту','Кредит','Поступление','Поступления','Поступление денежных средств','credit','income'],
  description: ['Описание','Описание операции','Наименование операции','Назначение платежа','Содержание операции','Детали операции','Операция','Основание','Комментарий','Описание транзакции','description','details','memo'],
  merchant: ['Магазин','Продавец','Торговая точка','Название магазина','Контрагент','Получатель','Наименование получателя','merchant','payee'],
  bankCategory: ['Категория','Категория операции','Категория банка','Категория покупки','category','bankcategory'],
  mcc: ['MCC','МСС','MCC код','МСС код','код MCC','код МСС'],
  currency: ['Валюта платежа','Валюта счета','Валюта договора','Валюта','Валюта операции','currency'],
  status: ['Статус','Статус операции','Состояние','status'],
  externalId: ['ID операции','Идентификатор операции','Номер операции','Номер транзакции','ID транзакции','externalId','transaction id','id'],
  kind: ['Тип','Направление','Тип операции','Вид операции','kind','type'],
  postedDate: ['Дата платежа','Дата обработки','Дата проведения','Дата проводки','Дата исполнения','Дата списания','posteddate','posted date','posting date'],
}
const labels = ['Дата','Время','Сумма со знаком','Списание','Зачисление','Описание','Продавец','Категория банка','MCC','Валюта','Статус','ID операции','Тип операции','Дата проведения']
export const mappingFields = Object.keys(fields).map((key,i) => ({key,label:labels[i]}))
const MAX_ROWS = 100000, MAX_COLS = 256, MAX_TEXT = 16 * 1024 * 1024
const clean = v => String(v ?? '').replace(/[\s\u200B\uFEFF]+/g,' ').trim()
const norm = v => clean(v).toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\d]+/gu,' ').trim()
const header = v => norm(v).replace(/ (?:руб(?:ли|лях)?|rub|rur)$/,'')
const rub = v => /^(?:rub|rur|643|810|руб(?:\.|ль|ли|лей)?|российск(?:ий рубль|ие рубли)|рубль рф|₽|р\.)$/i.test(clean(v))
const isForeign = v => /(?:^|[^a-z])(?:usd|eur|cny|kzt|hkd|gbp|chf|jpy|byn|try|aed|amd|azn|dollar|евро|доллар\p{L}*)(?:$|[^a-z])|[$€¥£]/iu.test(v)
const summary = /^(?:итого|всего (?:за период|расходных операций|приходных операций|зачислений|списаний|зачислено|списано)|сумма (?:зачислений|списаний)|обороты? по (?:кредиту|дебету)|начальный остаток|конечный остаток|входящий остаток|исходящий остаток|(?:баланс|остаток(?: средств)?) на (?:начало|конец))(?: |$)/
class StatementError extends Error {}
function check(condition,reason) {
  if (!condition) throw new StatementError(reason)
}
function error(out,line,reason) { out.errors.push({line,reason}) }
function warn(out,message) { if (!out.warnings.includes(message)) out.warnings.push(message) }
function requireCheck(out,message) {
  out.needsConfirmation = true
  warn(out,message)
}

function decode(bytes,out) {
  let text
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes)
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes)
  else {
    try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes) }
    catch {
      text = new TextDecoder('windows-1251').decode(bytes)
      warn(out,'Файл прочитан в кодировке Windows-1251. Проверьте текст описаний.')
    }
  }
  check(!text.includes('\0') && !/^\s*<(?:!doctype|html|\?xml)/i.test(text),'Нужна текстовая таблица CSV или TSV.')
  return text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
}

// A quoted field may contain delimiters, escaped quotes and line breaks.
// Bad quoting makes the following record boundaries ambiguous.
function splitRecords(text,sep,limit = MAX_ROWS + 1) {
  const rows = []
  let cells = [], cell = '', quoted = false, afterQuote = false, line = 1, start = 1
  for (let i = 0; i <= text.length; i++) {
    const ch = i === text.length ? '\n' : text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i+1] === '"') { cell += '"'; i++ }
        else { quoted = false; afterQuote = true }
      } else {
        if (ch === '\n') line++
        cell += ch
      }
    } else if (ch === sep || ch === '\n') {
      cells.push(cell.trim())
      check(cells.length <= MAX_COLS,'В таблице больше 256 столбцов. Оставьте только нужные поля.')
      afterQuote = false
      cell = ''
      if (ch === '\n') {
        if (cells.some(Boolean)) rows.push({line:start,cells})
        if (rows.length >= limit) break
        cells = []
        start = ++line
      }
    } else if (afterQuote) {
      check(ch === ' ' || ch === '\t','Лишние символы после кавычек в строке ' + line + '.')
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = '' }
    else cell += ch
    check(cell.length <= 65536,'Слишком длинное поле. Проверьте разделитель таблицы.')
  }
  check(!quoted,'Не закрыты кавычки в строке ' + start + '.')
  return rows
}
function infer(cells) {
  const names = cells.map(header)
  return Object.fromEntries(Object.entries(fields).map(([key,aliases]) => {
    for (const alias of aliases) {
      const index = names.indexOf(alias.toLowerCase())
      if (index !== -1) return [key,index]
    }
    return [key,-1]
  }))
}
function hasAmount(m) { return m.amount >= 0 || m.debit >= 0 || m.credit >= 0 }
function tableText(text) {
  const sepLine = text.match(/^sep=([;,\t|]) *\n/i)
  if (sepLine) return splitRecords('\n' + text.slice(sepLine[0].length),sepLine[1])
  let best = '', score = 0
  for (const sep of [';','\t',',','|']) {
    let sample
    try { sample = splitRecords(text,sep,20) } catch { continue }
    const widths = new Map()
    for (const {cells} of sample) {
      if (cells.length < 2) continue
      widths.set(cells.length,(widths.get(cells.length) || 0) + 1)
      const m = infer(cells)
      const recognized = m.date >= 0 && hasAmount(m)
      const rank = (recognized ? 10000 : 0) + widths.get(cells.length) * 100 + cells.length
      if (rank > score) { best = sep; score = rank }
    }
  }
  check(best,'Проверьте кавычки и разделитель таблицы. Нужны заголовки и разделитель «;», запятая, табуляция или «|».')
  return splitRecords(text,best)
}

// Reject ambiguous separators and fractional kopecks rather than rounding.
function money(value) {
  let raw = clean(value).replace(/[–−—]/g,'-').replace(/ *(?:руб(?:\.|лей|ля)?|RUB|RUR|₽|р\.)$/i,'').trim()
  if (/^\(.+\)$/.test(raw)) raw = '-' + raw.slice(1,-1).trim()
  const match = raw.match(/^([+-]?) *((?:\d{1,3}(?: \d{3})+|\d+))(?:[.,](\d{1,2}))?$/)
  check(match,'Проверьте сумму в рублях, знак и число знаков после запятой.')
  const cents = Number(match[2].replaceAll(' ','') + (match[3] || '').padEnd(2,'0'))
  check(Number.isSafeInteger(cents),'Слишком большая сумма.')
  return match[1] === '-' ? -cents : cents
}
function clock(value) {
  if (value instanceof Date) return value.toISOString().slice(11,19)
  const parts = clean(value).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/)
  check(parts && +parts[1] < 24 && +parts[2] < 60 && +(parts[3] || 0) < 60,'Некорректное время операции.')
  return parts[1].padStart(2,'0') + ':' + parts[2] + ':' + (parts[3] || '00')
}
function dateTime(value) {
  if (value instanceof Date) {
    const iso = value.toISOString()
    return {date:iso.slice(0,10), ...(iso.slice(11,19) !== '00:00:00' && {time:clock(value)})}
  }
  const parts = clean(value).match(/^(\d{4}-\d\d-\d\d|\d{1,2}[./-]\d{1,2}[./-]\d{4})(?:[, T]+(?:в )?(\d{1,2}:\d{2}(?::\d{2})?))?$/i)
  check(parts,'Ожидается дата ДД.ММ.ГГГГ или ГГГГ-ММ-ДД и необязательное время.')
  const nums = parts[1].split(/[./-]/)
  if (nums[0].length !== 4) nums.reverse()
  const date = nums.map(x => x.padStart(2,'0')).join('-')
  const ms = Date.parse(date + 'T00:00:00Z')
  check(Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === date,'Несуществующая дата операции.')
  return {date, ...(parts[2] && {time:clock(parts[2])})}
}
// Source identification is deliberately separate from layout selection. Only
// document headers and dedicated columns count. A filename, merchant, card mask
// or an account chosen in the UI must never become a bank-issued identity.
export function statementBank(value) {
  const key = norm(value).replace(/^(?:банк |наименование банка )?(?:(?:пао|ао|оао|ооо) )?/,'')
  if (/^(?:т банк|тбанк|тинькофф(?: банк)?|t bank|tbank|tinkoff(?: bank)?)$/.test(key)) return 'Т-Банк'
  if (/^(?:сбер(?:банк| банк)?(?: россии)?|sber(?:bank)?)$/.test(key)) return 'Сбер'
  if (/^(?:яндекс (?:банк|пэй|пей)|yandex (?:pay|bank))$/.test(key)) return 'Яндекс Пэй'
  if (/^(?:(?:т|тинькофф|т банк) инвестиции|t invest(?:ments)?|tinvest)$/.test(key)) return 'Т-Инвестиции'
  return ''
}
const identifiers = new WeakMap()
function addBank(out,value) {
  const bank = statementBank(value)
  if (!bank) return
  check(!out.bank || out.bank === bank,'В документе указаны разные банки. Подготовьте выписку одного банка.')
  out.bank = bank
}
function addIdentity(out,kind,value) {
  const ref = clean(value).toUpperCase().replace(/^[№#] */,'')
  const account = kind === 'account'
  const code = account ? ref.replaceAll(' ','') : ref
  if (!code || /[*•…]|X{2,}|Х{2,}|^0+$/.test(code)) return
  if (account ? !/^\d{20}$/.test(code) : !/^(?=(?:\D*\d){6})[A-ZА-Я0-9][A-ZА-Я0-9/-]{5,39}$/.test(code)) return
  const ids = identifiers.get(out)
  check(!ids[kind] || ids[kind] === code,'В файле несколько счетов или договоров. Подготовьте выписки отдельно.')
  ids[kind] = code
}
async function finishIdentity(out) {
  const {account,contract} = identifiers.get(out)
  identifiers.delete(out)
  if (!out.bank || !account && !contract) return
  const value = account || contract
  out.identityType = account ? 'account' : 'contract'
  const key = JSON.stringify([out.bank,out.identityType,value])
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
  out.identityHash = [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')
  out.identity = (account ? 'Счёт' : 'Договор') + ' •••• ' + value.slice(-4)
}

function setMeta(out,key,value) {
  if (out[key] != null && out[key] !== value) {
    out.conflictingMeta ||= []
    if (!out.conflictingMeta.includes(key)) out.conflictingMeta.push(key)
    warn(out,'В выписке указаны разные значения одного показателя. Сверьте шапку и итоги.')
  } else out[key] = value
}
const balancePattern = /^(начальный остаток|конечный остаток|входящий остаток|исходящий остаток|остаток(?: средств)? на (?:начало|конец)|баланс на (?:начало|конец))(?: на (?:начало|конец))?(?: (?:расчетного )?периода)?[: ]+(.+)$/
const turnoverPattern = /^(?:(?:итого|всего|сумма) )?(зачислений|списаний|приходных операций|расходных операций|обороты? по кредиту|обороты? по дебету|зачислено|списано|поступления|расходы)(?: за период)?[: ]+(.+)$/
function readMeta(out,text) {
  const line = clean(text).toLowerCase().replaceAll('ё','е')
  addBank(out,line)
  const account = line.match(/^(?:(?:выписка по |номер |№ ?)?(?:(?:банковск|лицев)(?:ой|ий|ого|ому) )?счет(?:а|у)?(?: карты)?) *[:№# ]+([\d ]+)(?: *(?:руб\.?|₽|rub))?$/)
  if (account) addIdentity(out,'account',account[1])
  const contract = line.match(/^(?:(?:выписка по |номер |№ ?)?(?:брокерско(?:го|му) )?договор(?:а|у)?|id договора) *[:№# ]+([a-zа-я0-9/-]+)(?: от .+)?$/)
  if (contract) addIdentity(out,'contract',contract[1])
  const currency = line.match(/^валюта(?: счета| договора)?[: ]+(.+)$/)
  if (currency) {
    const value = currency[1].replace(/ *\((?:rub|rur|643|810|₽|российский рубль)\)$/,'')
    check(rub(value),'Проверьте валюту выписки. Поддерживаются только суммы в рублях.')
    out.currency = 'RUB'
  }
  const period = line.match(/(?:период|выписка|операции|отчет)\s*(?:выписки\s*)?(?:за\s*)?(?:период\s*)?[: ]*(?:[сc] )?(\d{2}\.\d{2}\.\d{4}|\d{4}-\d{2}-\d{2})\s*(?:по|до|[-–—]| )\s*(\d{2}\.\d{2}\.\d{4}|\d{4}-\d{2}-\d{2})/)
  if (period) {
    try {
      const from = dateTime(period[1]).date, to = dateTime(period[2]).date
      setMeta(out,'from',from)
      setMeta(out,'to',to)
    } catch { requireCheck(out,'Не удалось определить даты периода выписки.') }
  }
  const boundary = line.match(/^(начало периода|конец периода|дата начала периода|дата окончания периода|период с|период по)[: ]+(.+)$/)
  if (boundary && !period) {
    try { setMeta(out,/начал| с$/.test(boundary[1]) ? 'from' : 'to',dateTime(boundary[2]).date) }
    catch { requireCheck(out,'Не удалось определить даты периода выписки.') }
  }
  const balance = line.match(balancePattern)
  if (balance) {
    const key = /^началь|^входящ|начало/.test(balance[1]) ? 'opening' : 'closing'
    try { setMeta(out,key,money(balance[2])) }
    catch { requireCheck(out,'Проверьте остатки по выписке вручную.') }
  }
  const turnover = line.match(turnoverPattern)
  if (turnover) {
    const key = /зачислен|приходных|кредиту|поступлен/.test(turnover[1]) ? 'credit' : 'debit'
    try { setMeta(out,key,Math.abs(money(turnover[2]))) }
    catch { requireCheck(out,'Проверьте суммы списаний и зачислений по выписке вручную.') }
  }
}
const kinds = new Map([
  ['auto','auto'],['income','income'],['expense','expense'],['internal','internal'],
  ['transfer','transfer'],['refund','refund'],['review','review'],
  ['доход','income'],['расход','expense'],['возврат','refund'],['возврат покупки','refund'],
  ['перевод','transfer'],['внутренний перевод','transfer'],['между своими счетами','transfer'],
  ['покупка','expense'],['оплата','expense'],['на проверку','review'],
])
function signedAmount(get,m,broker) {
  if (m.amount >= 0) {
    const amount = money(get('amount'))
    const type = norm(get('kind'))
    if (!broker && /^(расход|списание|дебет|debit|expense|оплата|покупка)$/.test(type)) {
      check(!/^\+/.test(clean(get('amount'))),'Тип расхода противоречит положительному знаку.')
      return -Math.abs(amount)
    }
    if (/^(доход|зачисление|приход|кредит|credit|income|refund|возврат)$/.test(type)) {
      check(amount >= 0,'Тип поступления противоречит знаку суммы.')
    }
    return amount
  }
  const column = key => /^[–—-]?$/.test(clean(get(key))) ? 0 : money(get(key))
  const debit = column('debit'), credit = column('credit')
  check(!debit || !credit,'В одной строке заполнены и списание, и зачисление.')
  check(credit >= 0,'У зачисления отрицательная сумма.')
  return credit || -Math.abs(debit)
}
function operation(record,m,broker,out) {
  const get = key => record.cells[m[key]] ?? ''
  const status = norm(get('status'))
  check(!status || /^(ok|success|executed|posted|completed|проведен[ао]?|выполнен[ао]?|успешно|исполнен[ао]?|завершен[ао]?|обработан[ао]?|подтвержден[ао]?|успешная)$/.test(status),
    'Статус не подтверждает проведение операции. Проверьте отмену, ошибку или обработку.')
  check(!clean(get('currency')) || rub(get('currency')),'Поддерживаются только суммы в рублях. Выберите сумму и валюту счёта.')
  const when = dateTime(get('date'))
  if (!/^[–—-]?$/.test(clean(get('postedDate')))) when.postedDate = dateTime(get('postedDate')).date
  if (!/^[–—-]?$/.test(clean(get('time')))) when.time = clock(get('time'))
  const amount = signedAmount(get,m,broker)
  check(amount !== 0,'Нулевая сумма. Проверьте операцию.')
  const merchant = clean(get('merchant'))
  const description = clean(get('description')) || merchant || clean(get('kind')) || clean(get('bankCategory'))
  check(description,'Пустое описание операции. Укажите столбец описания, продавца или категории.')
  const row = {...when,amount,description,currency:'RUB',line:record.line}
  for (const key of ['merchant','bankCategory','externalId']) if (clean(get(key))) row[key] = clean(get(key))
  const mcc = clean(get('mcc'))
  if (/^\d{1,4}$/.test(mcc)) row.mcc = mcc.padStart(4,'0')
  else if (mcc && mcc !== '-') warn(out,'Есть строки с некорректным MCC. Код в этих строках пропущен.')
  const type = norm(get('kind'))
  row.kind = broker ? 'review' : (kinds.get(type) || 'auto')
  if (type && !kinds.has(type)) {
    if (/^(покупка|продажа) ценных бумаг|сделка|расчет по сделке/.test(type)) row.kind = 'review'
    if (!description.includes(clean(get('kind')))) row.description = clean(get('kind')) + ' · ' + description
  }
  return row
}

const cashHeading = /^(?:раздел )?(?:2(?: \d+)? )?(?:движение денежных средств|операции с денежными средствами)(?: |$)/
function parseTable(records,out,{mapping = {},bank = ''}) {
  check(records.length && records.length <= MAX_ROWS,'Нужна непустая таблица, не более 100 000 строк.')
  let index = records.findIndex(r => {
    const active = r.cells.filter(clean)
    if (active.length < 2) return false
    const label = norm(active[0])
    return active.length > 3 || !/^(?:банк|номер счета|номер договора|валюта счета|период|счет|договор)$/.test(label) && !summary.test(label)
  })
  check(index !== -1,'Нет таблицы с заголовками. Нужны дата, сумма и описание.')
  const first = records.slice(0,100)
  const broker = /инвест|invest|брокер|broker|иис|^iis/i.test(bank) ||
    first.some(r => /^(брокерский отчет|отчет брокера)( |$)/.test(norm(r.cells.find(clean))) ||
      statementBank(r.cells.join(' ')) === 'Т-Инвестиции')
  const cash = broker ? records.findIndex(r => cashHeading.test(norm(r.cells.find(v => clean(v))))) : -1
  const start = broker && cash >= 0 ? cash : 0
  if (cash >= 0) index = -1
  for (let i = start; i < Math.min(start + 100,records.length); i++) {
    const m = infer(records[i].cells)
    if (m.date >= 0 && hasAmount(m)) { index = i; break }
  }
  check(index >= 0,'В денежном разделе нет таблицы с датами и суммами. Сохраните рублёвый раздел отдельно.')
  for (let i = 0; i < index; i++) {
    if (i >= 100 && i < start) continue
    const cells = records[i].cells.map(v=>v instanceof Date ? dateTime(v).date : v)
    const text = clean(cells.join(' '))
    if (i >= start && cells.filter(clean).length >= 3 &&
        cells.some(v=>/^(?:\d{4}-\d\d-\d\d|\d{1,2}[./-]\d{1,2}[./-]\d{4})(?:$|[ T])/.test(clean(v))) &&
        !/^(?:период|отчетный период|выписка|операции|отчет|дата (?:начала|окончания)|начало периода|конец периода)/.test(norm(text)) &&
        !summary.test(norm(text)))
      error(out,records[i].line,'Перед заголовком найдена строка с датой. Проверьте, что ни одна операция не пропущена.')
    readMeta(out,text)
  }
  if (broker && out.bank === 'Т-Банк' && cash >= 0) out.bank = 'Т-Инвестиции'
  const head = records[index]
  const headers = head.cells.map(clean)
  out.headers = headers.map((name,i) => name || 'Столбец ' + (i+1))
  const m = out.mapping = infer(headers)
  if (m.date === m.postedDate) m.postedDate = -1
  for (const {key} of mappingFields) {
    if (!Object.hasOwn(mapping,key)) continue
    const n = Number(mapping[key])
    check(Number.isInteger(n) && n >= -1 && n < headers.length,'Не найден выбранный столбец. Проверьте сопоставление.')
    m[key] = n
  }
  const used = Object.values(m).filter(n => n !== -1)
  check(new Set(used).size === used.length,'Один столбец назначен нескольким полям.')
  check(m.date >= 0 && hasAmount(m),'Сопоставьте дату и сумму со знаком либо столбцы списаний и зачислений.')
  check(m.amount < 0 || (m.debit < 0 && m.credit < 0),'Выберите сумму со знаком или раздельные списания и зачисления.')
  check([m.description,m.merchant,m.kind,m.bankCategory].some(n => n >= 0),'Выберите описание, магазин, категорию или тип операции.')
  const names = headers.map(header)
  for (const [key,pos] of Object.entries(m)) if (pos !== -1 && !Object.hasOwn(mapping,key)) {
    check(names.indexOf(names[pos]) === names.lastIndexOf(names[pos]),'Повторяются заголовки. Выберите нужный столбец вручную.')
  }
  for (const i of [m.amount,m.credit,m.debit]) if (i >= 0) check(!isForeign(headers[i]),'Выбран столбец в другой валюте.')
  if (names.some(n => /количество (ценных )?бумаг|номер сделки|цена за (одну )?бумагу|isin/.test(n)) && m.amount >= 0) {
    check(cash >= 0 && start <= index,'Таблица сделок не отражает движение денег. Выберите денежный раздел брокерского отчёта.')
  }
  if (broker) warn(out,'Загружаются только денежные строки. Проверьте операции брокера отдельно от сделок и состава портфеля.')
  if (index > 0) warn(out,'Заголовки найдены в строке ' + head.line + '. Проверьте пропущенную часть документа.')
  if (broker && m.currency < 0) for (let i = start; i < index; i++) {
    const cells = records[i].cells.filter(clean)
    if (cells.length === 1) check(!isForeign(cells[0]),'В отчёте есть другая валюта. Выделите рублёвую таблицу отдельно.')
  }
  const settlement = names.indexOf('дата исполнения'), note = names.indexOf('примечание')
  const account = names.findIndex(n => /^(счет|номер счета|номер банковского счета|account|account number)$/.test(n))
  const contract = names.findIndex(n => /^(договор|номер договора|id договора|contract|contract number)$/.test(n))
  const provider = names.findIndex(n => /^(банк|наименование банка|bank)$/.test(n))
  const relatedBanks = new Set(), contracts = new Set()
  if (!out.bank && names.includes('номер карты') && names.includes('валюта платежа') &&
      names.includes('сумма операции') && names.includes('сумма платежа') &&
      names.includes('дата операции') && names.includes('дата платежа') && names.includes('кэшбэк')) out.bankHint = 'Т-Банк'
  const card = account >= 0 ? account : names.findIndex(n => /^(номер карты|карта)$/.test(n))
  const products = new Set()
  let skipped = 0
  for (let i = index+1; i < records.length; i++) {
    const r = records[i], values = r.cells
    const firstValue = norm(values.find(v => clean(v)))
    if (broker && (/^(?:раздел )?[3-9](?: \d+)? (?:движение|информация|состояние|сведения|открытые позиции|остатки)/.test(firstValue) ||
        m.currency < 0 && values.filter(clean).length === 1 && isForeign(values.join(' ')))) {
      out.sectionStopped = true
      requireCheck(out,'Импорт остановлен перед следующим разделом отчёта в строке ' + r.line + '.')
      break
    }
    if (header(values[m.date]) === names[m.date] && names.every((n,i) => n === header(values[i]))) {
      skipped++
      continue
    }
    if (summary.test(firstValue) && !/\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test(clean(values[m.date])) && !(values[m.date] instanceof Date)) {
      readMeta(out,values.join(' '))
      skipped++
      continue
    }
    try {
      check(values.length === headers.length,'Число столбцов отличается от заголовка. Проверьте кавычки и разделитель.')
      if (card !== -1 && clean(values[card])) products.add(clean(values[card]))
      if (account >= 0) addIdentity(out,'account',values[account])
      if (contract >= 0 && clean(values[contract])) {
        contracts.add(clean(values[contract]))
        addIdentity(out,'contract',values[contract])
      }
      if (provider >= 0 && clean(values[provider])) {
        relatedBanks.add(statementBank(values[provider]) || norm(values[provider]))
        addBank(out,values[provider])
      }
      if (!clean(values[m.currency])) warn(out,'Валюта части строк не указана. Проверьте, что суммы в рублях.')
      if (m.status >= 0 && !clean(values[m.status])) requireCheck(out,'Статус части операций отсутствует. Проверьте их проведение.')
      if (broker && settlement !== -1 && /^[–—-]?$/.test(clean(values[m.date])) && clean(values[settlement])) {
        values[m.date] = values[settlement]
        warn(out,'Для некоторых операций брокер указал только дату исполнения. Эти строки требуют проверки.')
      }
      const row = operation(r,m,broker,out)
      if (broker && note >= 0 && clean(values[note])) row.description += ' · ' + clean(values[note])
      out.rows.push(row)
    } catch (e) {
      error(out,r.line,e instanceof StatementError ? e.message : 'Не удалось прочитать значения строки.')
    }
  }
  check(relatedBanks.size <= 1 && contracts.size <= 1,'В документе несколько банков или договоров. Подготовьте отдельные выписки.')
  if (products.size > 1) {
    check(!/счет|account/.test(names[card]),'Найдено несколько счетов. Подготовьте отдельный файл для каждого счёта.')
    requireCheck(out,'Найдено несколько карт. Проверьте, что они относятся к одному счёту.')
  }
  if (skipped) warn(out,'Пропущены повторные заголовки и итоги, строк — ' + skipped + '.')
  if (m.amount >= 0 && out.rows.length && out.rows.every(r => r.amount > 0)) warn(out,'Все суммы положительные. Проверьте знак списаний.')
}

async function workbook(bytes,out,sheet) {
  const {readWorkbook,unzipSync} = await import('../assets/finance-xlsx.mjs')
  // Empty cells are padded to the widest row. Check actual cell addresses
  // before the spreadsheet reader expands a sparse sheet into a dense array.
  let total = 0, count = 0
  const xml = unzipSync(bytes,{filter(entry) {
    total += entry.originalSize
    check(total <= 48 * 1024 * 1024 && ++count <= 2000,'Слишком большая книга Excel. Разделите её на части.')
    return /^xl\/worksheets\/[^/]+\.xml$/i.test(entry.name)
  }})
  let cells = 0
  for (const name of Object.keys(xml)) {
    const text = new TextDecoder().decode(xml[name])
    delete xml[name]
    let width = 0, height = 0
    for (const [,letters,r] of text.matchAll(/\br\s*=\s*["']([A-Z]+)(\d+)["']/g)) {
      let column = 0
      for (const c of letters) column = 26*column + c.charCodeAt(0)-64
      width = Math.max(width,column)
      height = Math.max(height,Number(r))
    }
    cells += width*height
    check(height <= MAX_ROWS && width <= MAX_COLS && cells <= 2000000,'Слишком большой диапазон Excel. Удалите лишние строки и столбцы.')
    if (/<f(?:\s|>)/.test(text)) requireCheck(out,'В книге есть формулы. Проверьте сохранённые значения, пересчёт при импорте не выполняется.')
  }
  const book = await readWorkbook(bytes,{parseNumber:str => str})
  out.sheets = book.map(x => x.sheet)
  const chosen = sheet == null || sheet === '' ? book[0] :
    typeof sheet === 'number' ? book[sheet] : book.find(x => x.sheet === sheet)
  check(chosen,'Лист не найден. Выберите лист с операциями.')
  out.sheet = chosen.sheet
  if (book.length > 1) warn(out,'Разбирается один выбранный лист. Проверьте остальные листы книги.')
  check(chosen.data.length <= MAX_ROWS && chosen.data.every(row => row.length <= MAX_COLS),'Оставьте до 100 000 строк и 256 столбцов на листе.')
  return chosen.data.map((cells,i) => ({line:i+1,cells})).filter(r => r.cells.some(v => clean(v)))
}

// PDF.js preserves the positions of text fragments, not their reading order.
// Group horizontal runs by baseline and keep large gaps as column boundaries.
function pageLines(items) {
  const runs = items.filter(t => t.str?.trim() && Math.abs(t.transform[1]) < 0.1)
    .map(t => ({x:t.transform[4], y:t.transform[5], w:t.width, h:t.height || 9, s:t.str}))
    .sort((a,b) => b.y-a.y || a.x-b.x)
  const groups = []
  for (const run of runs) {
    let group = groups.at(-1)
    if (!group || group.y-run.y > Math.max(1.5,run.h*0.28)) {
      group = {y:run.y,items:[]}
      groups.push(group)
    }
    group.items.push(run)
  }
  return groups.map(group => {
    let end = null, text = ''
    for (const run of group.items.sort((a,b) => a.x-b.x)) {
      const gap = end === null ? 0 : run.x-end
      text += (gap > run.h*.85 ? '\t' : gap > run.h*.12 ? ' ' : '') + run.s
      end = run.x+run.w
    }
    return text.trim()
  })
}
async function pdfText(bytes,out) {
  const pdf = await import('../assets/finance-pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc = new URL('../assets/finance-pdf-worker.mjs',import.meta.url).href
  const loading = pdf.getDocument({data:bytes, isEvalSupported:false, useWorkerFetch:false,
    useWasm:false, disableFontFace:true, useSystemFonts:false, verbosity:0, stopAtErrors:true})
  const lines = []
  let size = 0
  try {
    const doc = await loading.promise
    check(doc.numPages <= 500,'В PDF больше 500 страниц. Разделите документ по периодам.')
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const rows = pageLines(content.items)
      if (!rows.length) error(out,lines.length+1,'На странице ' + i + ' нет распознаваемого текста. Сканы не поддерживаются.')
      for (const raw of rows) {
        size += raw.length
        check(lines.length < MAX_ROWS && raw.length <= 16384 && size <= MAX_TEXT,'Слишком много текста в PDF. Разделите выписку.')
        lines.push({raw,text:clean(raw),line:lines.length+1,page:i})
      }
      page.cleanup()
    }
  } catch (e) {
    if (e.name === 'PasswordException') throw new StatementError('PDF защищён паролем. Нужна незашифрованная копия.')
    throw e
  } finally { await loading.destroy() }
  check(lines.length,'В PDF отсутствует текстовый слой. Нужна текстовая выписка или CSV.')
  return lines
}
const datePattern = /\d{2}\.\d{2}\.\d{4}/
const sberRow = /^(\d\d\.\d\d\.\d{4}) (\d{1,2}:\d\d(?::\d\d)?) (?:\d{4,8} )?(.+?) ([+\-−–]? *(?:\d{1,3}(?: \d{3})+|\d+)[.,]\d{2}) *(?:₽|руб\.?|RUB)? ([+\-−–]? *(?:\d{1,3}(?: \d{3})+|\d+)[.,]\d{2}) *(?:₽|руб\.?|RUB)?$/i
const yaAmount = /([+\-−–] *(?:\d{1,3}(?: \d{3})+|\d+)[.,]\d{2}) *(?:₽|руб\.?|RUB|р\.)?$/i
function bankPdf(lines,layout,out) {
  const rows = [{line:1,cells:['Дата','Время','Сумма','Описание','Категория','Валюта','Дата проведения']}]
  const sber = layout === 'sber'
  let previous, started = false, page = 0
  for (const {text,line,page:p} of lines) {
    if (page !== p) { page = p; previous = null }
    const name = norm(text)
    if (!started) {
      if (/валюта (счета|договора)/.test(name)) check(!isForeign(text),'Проверьте валюту счёта. Поддерживаются только рубли.')
      readMeta(out,text)
      if (/дата операции|описание операции|сумма в валюте счета|описание дата|дата дата/.test(name)) started = true
      continue
    }
    if (summary.test(name)) { readMeta(out,text); previous = null; continue }
    if (!datePattern.test(text)) {
      if (previous && !sber) {
        const time = text.match(/(?:^| )в (\d{1,2}:\d\d(?::\d\d)?)(?: |$)/i)
        if (time && !previous[1]) {
          previous[1] = time[1]
          const extra = text.slice(0,time.index).trim()
          if (extra) previous[3] = clean(previous[3] + ' ' + extra)
        }
      }
      if (/^[+\-−–] *\d[\d ]*[.,]\d\d/.test(text)) error(out,line,'Сумма без даты. Проверьте переносы строк в PDF.')
      continue
    }
    if (/^(?:период|за период|дат[аы] (?:формирования|выписки|открытия)|выписка по|остаток (?:средств )?на)(?: |$)/.test(name)) continue
    if (sber) {
      const data = text.match(sberRow)
      if (data) {
        const [,date,time,category,amount] = data
        previous = [date,time,/^[+\-−–]/.test(amount) ? amount : '-' + amount,category,category,'RUB','']
        rows.push({line,cells:previous})
        continue
      }
      // Processing date with the merchant description belongs to the preceding
      // purchase. It must never be posted again as a separate transaction.
      const next = text.match(/^\d\d\.\d\d\.\d{4} (?!\d{1,2}:)(.+)$/)
      if (previous && next && !/\d[.,]\d{2} .*\d[.,]\d{2}/.test(next[1])) {
        previous[3] = next[1].replace(/\.? операция по карте .+$/i,'').trim() || previous[3]
        previous[6] = text.slice(0,10)
        previous = null
        continue
      }
    } else {
      // Card statement puts the account-currency amount last. A missing sign
      // or a different currency cannot be resolved from a merchant name.
      const date = text.match(datePattern)
      const last = text.match(yaAmount)
      if (date.index > 0 && last && last.index > date.index) {
        const time = text.slice(date.index,last.index).match(/\d{1,2}:\d\d(?::\d\d)?/)
        const posted = text.slice(date.index+10,last.index).match(datePattern)
        previous = [date[0],time?.[0] || '',last[1],text.slice(0,date.index).trim(),'','RUB',posted?.[0] || '']
        rows.push({line,cells:previous})
        continue
      }
    }
    previous = null
    error(out,line,'Не распознана строка PDF с датой. Сверьте с оригиналом и добавьте пропущенную операцию вручную.')
  }
  check(rows.length > 1,'Нет распознанных операций. Нужна выписка с текстовым слоем или таблица CSV.')
  if (sber) warn(out,'В шаблоне Сбера сумма без знака считается списанием, со знаком «+» — поступлением.')
  else warn(out,'В шаблоне Яндекс Пэй используется последняя сумма со знаком в валюте договора.')
  return rows
}
async function pdfRecords(bytes,out,bank) {
  const lines = await pdfText(bytes,out)
  warn(out,'PDF разобран по расположению текста. Сверьте количество операций, суммы, валюту и остатки по оригиналу. Номера строк относятся к извлечённому тексту.')
  const sample = norm(lines.slice(0,100).map(r => r.text).join(' '))
  const sber = /сбер|sber/.test(norm(bank) + ' ' + sample)
  const yandex = /яндекс|yandex|yapay|ya pay/.test(norm(bank) + ' ' + sample)
  if (sber && /категори/.test(sample) && /остаток/.test(sample) && /дата операции/.test(sample))
    return bankPdf(lines,'sber',out)
  if (yandex && /описание операции/.test(sample) && /валюте договора/.test(sample))
    return bankPdf(lines,'yandex',out)
  // Simple aligned, single-line tables, including broker cash movements.
  const records = lines.map(({raw,line}) => ({line,cells:raw.split(/\t| {3,}/).map(clean)}))
  check(records.slice(0,100).some(r => {
    const m = infer(r.cells)
    return m.date >= 0 && hasAmount(m)
  }),'Неизвестная разметка PDF. Нужна таблица с заголовками или файл CSV, TSV, XLSX.')
  return records
}

export async function parseStatement(file,{bank = '',mapping = {},sheet} = {}) {
  const ext = file?.name?.split('.').pop()?.toLowerCase()
  const out = {format:ext || '',rows:[],errors:[],warnings:[],headers:[],mapping:{}}
  identifiers.set(out,{})
  try {
    check(file && file.size > 0 && file.size <= MAX_TEXT,'Выберите непустой файл размером до 16 МБ.')
    check(['csv','tsv','txt','xlsx','pdf'].includes(ext),'Поддерживаются CSV, TSV, TXT, XLSX и PDF с текстовым слоем. Для XLS сохраните копию в XLSX.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    let records
    if (ext === 'xlsx') records = await workbook(bytes,out,sheet)
    else if (ext === 'pdf') records = await pdfRecords(bytes,out,bank)
    else records = tableText(decode(bytes,out))
    parseTable(records,out,{mapping,bank})
    if (out.opening != null && out.closing != null || out.credit != null || out.debit != null) {
      let plus = 0n, minus = 0n
      for (const r of out.rows) if (r.amount > 0) plus += BigInt(r.amount); else minus -= BigInt(r.amount)
      if (out.opening != null && out.closing != null && BigInt(out.opening) + plus - minus !== BigInt(out.closing))
        warn(out,'Начальный остаток с учётом прочитанных операций расходится с конечным остатком. Проверьте пропуски и знаки.')
      if (out.credit != null && plus !== BigInt(out.credit) || out.debit != null && minus !== BigInt(out.debit))
        warn(out,'Обороты по прочитанным операциям расходятся с итогами документа. Проверьте списания и зачисления отдельно.')
    }
    if (out.rows.length) out.currency = 'RUB'
    else if (!out.errors.length) error(out,1,'В таблице нет операций.')
  } catch (e) {
    out.rows = []
    error(out,1,e instanceof StatementError ? e.message : 'Файл не удалось прочитать. Проверьте формат, защиту и целостность документа.')
  }
  await finishIdentity(out)
  return out
}

