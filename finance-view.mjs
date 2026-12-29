import {esc as e,icon,options,dateTime} from './components.mjs'
import {get,types,sources,kinds,isInvestment,today,newSources} from './lib/finance-model.mjs'
import {mappingFields} from './lib/finance-import.mjs'
const fmt=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:2})
export const money=n=>Number.isSafeInteger(n)?fmt.format(n/100):'Нет данных'
const num=n=>Number.isSafeInteger(n)?(n/100).toFixed(2).replace('.',','):''
const day=d=>d?e(d.split('-').reverse().join('.')):'Без даты'
const period=x=>x.from&&x.to?day(x.from)+' – '+day(x.to):'Период не подтверждён'
const label=a=>a?[a.bank,a.name].filter(Boolean).join(' · '):'Неизвестный счёт'
const accountList=s=>Object.fromEntries(s.accounts.map(a=>[a.id,label(a)+(a.closed?' · закрыт':'')]))
const categoryList=s=>'<datalist id="fin-categories">'+s.categories.map(c=>'<option value="'+e(c.name)+'"></option>').join('')+'</datalist>'
const b=(act,text,id='',cls='outline',symbol='')=>'<button type="button" class="'+cls+'" data-f="'+act+'" data-id="'+e(id)+'">'+(symbol?icon(symbol,17):'')+e(text)+'</button>'
const field=(name,title,val='',type='text',attrs='')=>'<label>'+e(title)+'<input type="'+type+'" name="'+name+'" value="'+e(val)+'" '+attrs+'></label>'
const currency=(name,title,val,required=false)=>field(name,title,num(val),'text','inputmode="decimal" placeholder="0,00" '+(required?'required':''))
const select=(name,title,map,val='')=>'<label>'+e(title)+'<select name="'+name+'">'+options(map,String(val))+'</select></label>'
const check=(name,text,on=false,required=false)=>'<label class="f-check"><input type="checkbox" name="'+name+'" '+(on?'checked ':'')+(required?'required':'')+'>'+e(text)+'</label>'
const date=(name,title,val,required=false)=>field(name,title,val,'date','max="'+today()+'" '+(required?'required':''))
const group=content=>'<div class="f-grid">'+content+'</div>'
const tools=content=>'<div class="f-actions">'+content+'</div>'
const submit=text=>'<button class="primary" type="submit">'+e(text)+'</button>'
const form=(act,content,action,id='',cancel=true)=>'<form data-form="'+act+'" data-id="'+e(id)+'">'+content+tools((action?submit(action):'')+(cancel?b('back','Отмена') :''))+'</form>'
const panel=(title,content,extra='')=>'<section class="f-box"><div class="f-heading"><h2>'+e(title)+'</h2>'+extra+'</div>'+content+'</section>'
const hint=txt=>'<p class="f-hint">'+e(txt)+'</p>'
const alerts=items=>items.length?'<div class="f-warning">'+items.map(x=>'<p>'+e(x)+'</p>').join('')+'</div>':''
const more=(title,body,open=false)=>'<details '+(open?'open':'')+'><summary>'+e(title)+'</summary>'+body+'</details>'
const keyFile=field('file','Зашифрованная копия','','file','accept=".json" required')
const credentials=select('mode','Способ доступа',{password:'Пароль архива',recovery:'Код восстановления'})+field('secret','Пароль или код','','password','autocomplete="current-password" required')
const trust=check('trust','Запомнить этот браузер на личном устройстве',true)
const setPassword=field('password','Новый пароль от 12 символов','','password','required autocomplete="new-password" minlength="12"')+field('confirm','Повторите пароль','','password','required autocomplete="new-password"')

export function gate(live,exists){
 return '<div class="f-gate"><div class="f-emblem">'+icon('LockKeyhole',26)+'</div><h2>'+(exists?'Открыть финансовый архив':'Счета, операции и инвестиции')+'</h2>'+
 hint(live?'Архив шифруется в браузере и хранится в папке Мастер-аппа на Яндекс Диске.':'Деморежим хранит архив только в этой вкладке. Используйте вымышленные данные.')+
 (exists?form('unlock',credentials+trust,'Открыть архив','',false):
 form('create',setPassword+check('presets','Добавить шаблоны счетов Яндекс Пэй, Т-Банка, Сбера, Т-Инвестиций и наличных без остатков',true)+trust,'Создать архив','',false)+
 more('Восстановить из отдельной копии',form('restore',keyFile+credentials+setPassword+trust,'Восстановить архив','',false)))+'</div>'
}
export const recoveryView=code=>'<div class="f-gate"><div class="f-emblem">'+icon('ShieldCheck',26)+'</div><h2>Сохраните код восстановления</h2>'+
 hint('Код открывает архив без пароля. Сохраните его отдельно от резервной копии. После закрытия этот код больше не показывается.')+
 '<code class="f-code">'+e(code)+'</code>'+form('saved',check('saved','Код сохранён в надёжном месте',false,true),'Перейти к финансам','',false)+'</div>'
const sections={summary:'Сводка',accounts:'Счета',history:'История',import:'Импорт',review:'На проверке',settings:'Настройки'}
const stat=(title,value,caption,act,id='',cls='')=>'<button type="button" class="f-stat '+cls+'" data-f="'+act+'" data-id="'+id+'"><span>'+title+icon('ArrowUpRight',16)+'</span><strong>'+money(value)+'</strong><small>'+caption+'</small></button>'
const filters=u=>form('filter',tools(date('from','С',u.filter.from)+date('to','По',u.filter.to)+
 (u.tab==='history'?select('accountId','Счёт',{'':'Все счета',...accountList(u.s)},u.filter.accountId)+select('kind','Тип',{'':'Все операции',...kinds},u.filter.kind)+field('query','Найти',u.filter.query):'')+
 submit('Применить')+b('clear','За всё время','','textlink')),'','',false)
function rowView(r,s){
 const note=[day(r.date),r.time&&e(r.time),e(label(get(s.accounts,r.accountId))),e(r.category),r.duplicateIds?.length?'Объединено':'',r.pairedId?'Связан':''].filter(Boolean).join(' · ')
 const tone=r.kind==='income'?'green':r.kind==='review'?'amber':r.kind==='expense'?'red':'blue'
 const symbol={income:'ArrowDownLeft',expense:'ArrowUpRight',transfer:'RefreshCw',review:'CircleHelp'}[r.kind]||'ReceiptText'
 return '<button type="button" class="f-line" data-f="entry" data-id="'+e(r.id)+'"><i class="f-icon '+tone+'">'+icon(symbol,18)+'</i><span><strong>'+e(r.description||r.merchant||kinds[r.kind])+'</strong><small>'+note+'</small></span><span class="f-amount '+tone+'">'+money(r.amount)+'<small>'+e(kinds[r.kind])+'</small></span></button>'
}
const rowsView=(list,s)=>list.map(x=>rowView(x,s)).join('')||hint('Нет операций за выбранный период.')

function summary(u){
 const {s,d}=u
 const live=d.accounts.filter(a=>!a.closed), known=live.filter(a=>a.estimated!==null), inv=live.filter(isInvestment)
 const invKnown=inv.filter(a=>a.estimated!==null)
 const capital=stat('Подтверждённый капитал',d.confirmed.amount,d.confirmed.date?'На '+day(d.confirmed.date):'Нужны остатки на общую дату','tab','accounts','featured')+
 stat('Расчётная оценка',d.estimate,'С остатком · '+known.length+' из '+live.length+' счетов','tab','accounts')+
 stat('Инвестиции',invKnown.length?invKnown.reduce((sum,a)=>sum+a.estimated,0):null,'С оценкой · '+invKnown.length+' из '+inv.length,'tab','accounts')
 const sorted=[...d.breakdown].sort((a,b)=>b.amount-a.amount), max=Math.max(1,...sorted.map(x=>x.amount))
 return '<div class="f-stats">'+capital+'</div>'+
 (!known.length?panel('Начните с одного счёта',hint('Укажите остаток на дату или загрузите выписку. Для закрытых Сейва и вкладов добавьте отдельные счета с датой закрытия.')+
 tools(b('balance','Указать остаток','','primary','Plus')+b('tab','Загрузить выписку','import')+b('account','Добавить счёт'))):'')+
 (d.warnings.length?more('Проверить данные · '+d.warnings.length,alerts(d.warnings)):'')+
 panel('Доходы и расходы',filters(u)+'<div class="f-stats">'+
 stat('Доходы',d.income,'Поступления в бюджет','detail','income','green')+
 stat('Расходы',d.expense,'С учётом возвратов','detail','expense','red')+
 stat('На проверке',d.review,'Вне доходов и расходов','detail','review','amber')+'</div>'+
 (sorted.length?'<div class="f-bars">'+sorted.map((item,index)=>'<button type="button" data-f="breakdown" data-id="'+index+'"><span>'+e(item.category)+' · '+kinds[item.kind]+'</span><b>'+money(item.amount)+'</b><i style="width:'+100*item.amount/max+'%"></i></button>').join('')+'</div>':'') )+
 panel('Последние операции',rowsView(d.rows.slice(0,5),s),b('tab','Вся история','history','textlink'))
}
function history(u){
 const {s,d,filter:f,tab,limit}=u
 const review=tab==='review'
 const list=d.rows.filter(r=>review?r.kind==='review'||r.suggestions.length:
  (!f.accountId||r.accountId===f.accountId)&&(!f.kind||r.kind===f.kind||(r.incomePart&&f.kind==='income')||(f.net&&r.kind==='refund'))&&
  (!f.query||[r.merchant,r.description,r.category,r.comment,r.mcc].join(' ').toLowerCase().includes(f.query.toLowerCase()))&&(!f.category||r.category===f.category))
 return panel((review?'На проверке':'История операций')+' · '+list.length,
 (review?hint('Откройте запись и выберите назначение или подтвердите связь. Здесь показаны все годы.'):filters(u)+(f.category?hint('Категория · '+f.category):''))+
 rowsView(list.slice(0,limit),s)+(limit<list.length?b('more','Показать ещё'):''))
}

function accountCard(a,s){
 const balances=s.balances.filter(x=>x.accountId===a.id).sort((x,y)=>y.date.localeCompare(x.date)||y.at.localeCompare(x.at))
 const credit=a.type==='credit',value=credit&&a.amount!=null?-a.amount:a.estimated
 const intervals=a.periods.map(period), gaps=a.gaps.map(period)
 return '<div class="f-account"><div class="f-line"><i class="f-icon blue">'+icon(isInvestment(a)?'TrendingUp':credit?'WalletCards':'Landmark')+'</i><span><strong>'+e(a.name)+'</strong><small>'+e(a.bank)+' · '+(a.closed?'Закрыт '+day(a.closed):types[a.type])+'</small></span><span class="f-amount">'+money(value)+'<small>'+(credit?'Долг':'Оценка')+'</small></span></div>'+
 hint((credit?'Долг':'Остаток')+' · '+money(credit?value:a.amount)+(a.date?' на '+day(a.date):''))+
 more('История и охват',hint(intervals.length?'Подтверждённые периоды · '+intervals.join(', '):'Нет подтверждённых периодов.')+
 (gaps.length?alerts(['Пробелы · '+gaps.join(', ')]):'')+
 (a.asOf?hint('Последний запрос · '+dateTime(a.asOf)+' · применён '+dateTime(a.appliedAt)):'')+
 alerts(a.warnings||[])+balances.map(x=>'<div class="f-pair"><span>'+day(x.date)+(x.startOfDay?' · начало дня':'')+' · '+sources[x.source]+' · '+money(x.amount)+'</span>'+(x.source==='manual'?b('dropBalance','Удалить',x.id,'textlink'):'')+'</div>').join('')+
 tools(b('account','Изменить счёт',a.id,'textlink')+b('byAccount','Все операции',a.id,'textlink')))+
 tools(b('balance',isInvestment(a)?'Оценить':'Остаток',a.id,'outline','Plus')+b('upload','Выписка',a.id,'textlink','FileDown'))+'</div>'
}
function accounts({d,s}){
 const open=d.accounts.filter(a=>!a.closed)
 const block=(title,list)=>list.length?panel(title,group(list.map(a=>accountCard(a,s)).join(''))):''
 return tools(b('account','Добавить счёт','','primary','Plus')+b('balance','Указать остаток'))+
 block('Карты и сбережения',open.filter(a=>!isInvestment(a)&&a.type!=='credit'))+
 block('Инвестиции',open.filter(isInvestment))+block('Кредитные карты',open.filter(a=>a.type==='credit'))+
 block('Закрытые продукты',d.accounts.filter(a=>a.closed))+
 panel('История закрытых продуктов',hint('Для каждого договора добавьте счёт с датой закрытия. Укажите доступный период при загрузке выписки.')+
 tools(b('account','Сейв Яндекса','save')+b('account','Вклад Т-Банка','tdeposit')+b('account','Вклад Сбера','sdeposit')))
}
function accountForm({s,id}){
 const preset={save:['Яндекс Пэй','Сейв','savings'],tdeposit:['Т-Банк','Вклад','deposit'],sdeposit:['Сбер','Вклад','deposit']}[id]
 const a=get(s.accounts,id)||{},[bank,name,type]=preset||[]
 return panel(a.id?'Изменить счёт':'Новый счёт',form('account',group(
 field('bank','Банк или источник',a.bank||bank,'text','required maxlength="90"')+field('name','Название',a.name||name,'text','required maxlength="120"')+
 select('type','Тип счёта',types,a.type||type)+hint('Валюта · рубли РФ')+
 date('opened','Дата открытия',a.opened)+date('closed','Дата закрытия',a.closed,!!preset))+
 (!a.id?group(currency('balance','Начальный остаток, ₽')+date('date','На начало дня',a.opened)):''),
 'Сохранить',a.id)+(a.id&&!a.apiId?b('dropAccount','Удалить пустой счёт',a.id,'textlink'):''))
}
function balanceForm({s,id}){
 return panel('Остаток на дату',form('balance',
 select('accountId','Счёт',accountList(s),id)+group(currency('amount','Остаток или стоимость, ₽',null,true)+date('date','Дата',get(s.accounts,id)?.closed||today(),true))+
 check('startOfDay','На начало дня, до всех операций')+hint('По кредитной карте указывайте долг со знаком минус. Для портфеля укажите полную стоимость вместе с деньгами.'),
 'Сохранить остаток'))
}

function entryForm({s,id,all,filter}){
 const x=get(s.entries,id)||{},r=get(all.rows,id)||x
 const paired=get(s.entries,r.pairedId)
 const category=x.category||''
 const origin=get(s.imports,x.importId)
 const selected=x.kind||'expense',positive=x.amount>0||x.incomePart
 const evidence=item=>hint([sources[item.source],item.date,item.time,item.description,money(item.amount),item.bankCategory,item.mcc,item.comment,item.externalId].filter(Boolean).join(' · '))
 const links=(r.suggestions||[]).map(otherId=>{
  const other=get(s.entries,otherId)
  const same=x.accountId===other.accountId
  return '<div class="f-account">'+rowView(other,s)+tools(b(same?'duplicate':'transfer',same?'Объединить':'Связать перевод',other.id,'primary')+
  b('separate','Разные операции',other.id))+'</div>'
 }).join('')+(r.duplicateIds||[]).map(otherId=>evidence(get(s.entries,otherId))+b('separate','Отменить объединение',otherId)).join('')+
 (paired?evidence(paired)+(x.transferId?'':b('separate','Разорвать связь',paired.id)):'')
 return panel(x.id?'Операция':'Новая операция',
 (x.id?hint([sources[x.source],origin?.name,x.line?'Строка '+x.line:'',kinds[r.kind],r.category,dateTime(x.createdAt)].filter(Boolean).join(' · ')):'')+
 (x.cancellation?alerts(['В выписке есть операция, которую брокер отменил. Проверьте документ.']):'')+
 (links?more('Связи и совпадения',links,true):'')+
 form('entry',group(select('accountId','Счёт',accountList(s),x.accountId||filter.accountId)+select('kind','Тип операции',kinds,selected)+
 currency('amount','Сумма, ₽',x.id?Math.abs(x.amount):null,true)+
 select('direction','Направление',{out:'Списание',in:'Поступление'},positive?'in':'out')+
 date('date','Дата проведения',x.postedDate||x.date||today(),true)+field('time','Время',x.time,'time','step="1"'))+
 '<div data-transfer '+(selected!=='transfer'?'hidden':'')+'>'+group(select('targetId','Второй свой счёт',{'':'Выберите счёт',...accountList(s)},x.targetId||paired?.accountId)+
 currency('incomePart','Из поступления — проценты, ₽',x.incomePart))+
 (!id?currency('fee','Комиссия за перевод, ₽'):'')+'</div>'+
 field('description','Описание',x.description,'text','maxlength="500"')+
 group(field('category','Категория',category,'text','list="fin-categories" placeholder="Автоматически" maxlength="100"')+field('comment','Комментарий',x.comment,'text','maxlength="1000"'))+
 categoryList(s)+more('Сведения о покупке',group(field('merchant','Продавец',x.merchant)+field('mcc','MCC',x.mcc)+date('purchaseDate','Дата покупки',x.purchaseDate||(x.postedDate?x.date:''))))+
 (x.original?more('Исходные сведения',evidence(x.original)):''),
 'Сохранить',id)+tools((x.previous?b('undoEdit','Отменить правку',id):'')+(id?b('ruleFrom','Создать правило',id,'textlink'):'')+
 (x.source==='manual'?b('dropEntry','Удалить операцию',id,'textlink'):''))
 )
}
const fields={description:'Описание',merchant:'Продавец',mcc:'MCC',bankCategory:'Категория банка'}
function ruleForm({s,id,ruleSeed}){
 const rule=get(s.rules,id)||ruleSeed||{}
 return panel('Правило категоризации',form('rule',group(select('field','Искать в поле',fields,rule.field)+
 field('match','Текст или точный MCC',rule.match,'text','required maxlength="120"')+
 select('kind','Применять к',{'':'Доходам и расходам',expense:'Расходам',income:'Доходам',refund:'Возвратам'},rule.kind)+
 field('category','Категория',rule.category,'text','required list="fin-categories" maxlength="100"'))+categoryList(s)+
 hint('Сначала учитывается ручная категория. Новое правило действует на будущие записи. На следующем шаге можно выбрать прошлые операции.'),'Предпросмотр',id))
}
function rulePreview({matches,draft}){
 return panel('Подходящие операции · '+matches.length,form('saveRule',hint('Новая категория · '+draft.category+'. Отметьте операции для изменения, остальные сохранят текущую категорию.')+
 '<div class="f-scroll">'+matches.map(x=>check('apply',x.date+' · '+x.description+' · '+money(x.amount)+' · '+x.category).replace('name="apply"','name="apply" value="'+e(x.id)+'"')).join('')+'</div>','Сохранить правило'))
}

function settings({s,inbox,live}){
 const pin=get(s.settings,'queue')?.pin||''
 const last=[...s.packets].sort((a,b)=>b.asOf.localeCompare(a.asOf))[0]
 const categories=s.categories.map(x=>b('category',x.name,x.id,'outline','Pencil')).join('')
 const rules=s.rules.map(x=>'<div class="f-pair"><span>'+e([fields[x.field],x.match,x.category].join(' · '))+'</span>'+tools(b('rule','Изменить',x.id,'textlink')+b('dropRule','Удалить',x.id,'textlink'))+'</div>').join('')
 return panel('Категории',tools(categories),b('category','Добавить','','outline','Plus'))+
 panel('Автоматические правила',rules||hint('Правил пока нет. Укажите описание, продавца, MCC или категорию банка.'),b('rule','Новое правило','','outline','Plus'))+
 panel('Т-Инвестиции · Queue1407',
 hint('Сбор данных по расписанию каждые 8 часов требует настройки сервера. Передайте на Queue1407 только открытый ключ. Отпечаток подписи сверьте в терминале сервера.')+
 (live?'':alerts(['Деморежим. Не подключайте этот ключ к рабочему серверу.']))+
 tools(b('public','Скачать открытый ключ','','outline','Download'))+
 (last?hint('Последний пакет · '+dateTime(last.asOf)+' · применён '+dateTime(last.appliedAt))+alerts(last.warnings||[])+
 (Date.now()-Date.parse(last.asOf)>9*3600000?alerts(['Сведения устарели. Проверьте расписание и доступ.']):''):hint('Подтверждённых обновлений пока нет.'))+
 (inbox.senders.length?hint('Получены пакеты с подписью · '+inbox.senders.join(', ')):'')+
 form('pin',field('pin','Отпечаток подписи сервера',pin,'text','pattern="[A-Za-z0-9_\\-]{43}" placeholder="43 символа"')+hint('Пустое поле отключает применение обновлений в браузере.'),'Сохранить привязку','',false))+
 panel('Защита и восстановление',hint('Храните копию вне папки Мастер-аппа. Сохраните код восстановления отдельно. Копия включает текущие данные и исходные строки импорта.')+
 tools(b('backup','Скачать копию','','outline','Download')+b('forget','Забыть это устройство'))+
 more('Проверить копию отдельно',form('verify',keyFile+credentials,'Открыть копию','',false)))
}
function imports({s,importAccount}){
 return panel('Банковская выписка или отчёт',hint('Обработка выполняется в браузере. Выберите рублёвый счёт и файл CSV, TSV, TXT, XLSX или текстовый PDF.')+
 form('upload',group(select('accountId','Счёт',accountList(s),importAccount)+field('file','Файл выписки','','file','accept=".csv,.tsv,.txt,.xlsx,.pdf" required')),'Проверить файл','',false)+
 tools(b('template','Скачать образец CSV','','textlink','FileDown')+b('emptyPeriod','Подтвердить нулевой оборот','','textlink')))+
 panel('Загрузки',s.imports.length?[...s.imports].reverse().map(x=>more((x.name||sources[x.source])+' · '+label(get(s.accounts,x.accountId)),
 hint(period(x)+' · '+dateTime(x.at)+' · '+(x.errors?.length||x.review?'Требует проверки':x.checked?'Сверено':'Загружено'))+
 (x.plus!=null?hint('Зачислено '+money(x.plus)+' · списано '+money(x.minus)+' · начало '+money(x.opening)+' · конец '+money(x.closing)):'')+
 alerts(x.warnings||[])+
 hint('Принято '+x.accepted+' · повторов '+x.duplicates+' · на проверке '+x.review+' · отклонено '+(x.errors?.length||0))+
 (x.cancellations?hint('Отменено брокером · '+x.cancellations.length):'')+
 (x.errors?.length?alerts(x.errors.map(y=>y.line+' · '+y.reason)):'')+
 (x.source==='file'?b('undoImport','Отменить загрузку',x.id):''))).join(''):hint('Здесь появятся результаты проверки и загрузки файлов.'))
}
function preview({s,upload}){
 const {data:file,result:r,accountId,name,plus,minus}=upload
 const total=file.errors.length+r.accepted.length+r.review.length+r.duplicates.length
 const map=file.headers.length?group(mappingFields.map(({key,label})=>select('col-'+key,label,{'-1':'Пропустить',...file.headers},file.mapping[key]??-1)).join('')):''
 const sheet=file.sheets?.length?select('sheet','Лист книги',Object.fromEntries(file.sheets.map(x=>[x,x])),file.sheet):''
 const rows=[...r.accepted,...r.review,...r.duplicates].sort((a,b)=>a.line-b.line)
 const labels=new Map([...r.accepted.map(x=>[x,'Принята']),...r.review.map(x=>[x,'Проверка']),...r.duplicates.map(x=>[x,'Повтор'])])
 return panel(name,hint(label(get(s.accounts,accountId)))+
 hint('Строк операций · '+total+'   /   принято '+r.accepted.length+'   /   повторы '+r.duplicates.length+'   /   проверка '+r.review.length+'   /   отклонено '+file.errors.length)+
 alerts(file.warnings)+(map||sheet?more('Лист и столбцы',form('remap',sheet+map,'Пересчитать','',false)):'')+
 (file.errors.length?more('Отклонённые строки · '+file.errors.length,alerts(file.errors.map(y=>y.line+' · '+y.reason)),true):'')+
 (rows.length?'<div class="f-scroll">'+rows.slice(0,300).map(x=>'<div class="f-pair"><span>'+x.line+' · '+day(x.date)+' · '+e(x.description)+' · '+labels.get(x)+'</span><b>'+money(x.amount)+'</b></div>').join('')+'</div>'+
 (rows.length>300?hint('Показаны первые 300 строк.'):'')+
 hint('Зачислено '+money(plus)+' · списано '+money(minus)+' · изменение '+money(plus-minus))+
 form('confirmImport',group(date('from','Начало выписки',file.from)+date('to','Конец выписки',file.to)+currency('opening','Остаток на начало, ₽',file.opening)+currency('closing','Остаток на конец, ₽',file.closing)+
 currency('credit','Зачисления по документу, ₽',file.credit)+currency('debit','Списания по документу, ₽',file.debit))+
 hint('Оставьте период пустым, если документ не подтверждает полный интервал. При неполной загрузке период не будет засчитан.')+
 check('confirmed','Счёт, валюта и суммы проверены',false,true),'Загрузить в архив'):b('back','Вернуться')))
}

const pages={summary,history,accounts,review:history,settings,import:imports,account:accountForm,entry:entryForm,balance:balanceForm,rule:ruleForm,rulePreview,preview,
 category:({s,id})=>panel('Категория',form('category',field('name','Название',get(s.categories,id)?.name,'text','maxlength="100" required'),'Сохранить',id)+(id?b('dropCategory','Убрать из справочника',id,'textlink'):'')),
 emptyPeriod:({s,importAccount})=>panel('Период без движения денег',form('zero',select('accountId','Счёт',accountList(s),importAccount)+group(date('from','Начало','',true)+date('to','Конец','',true))+currency('balance','Остаток на начало и конец, ₽')+check('verified','По выписке поступления и списания равны нулю',false,true),'Подтвердить период'))
}
function inboxView({inbox,s}){
 const incoming=newSources(s,inbox.pending)
 return alerts(inbox.errors)+(incoming.length?panel('Привязка счетов Queue1407',form('bind',hint('Проверьте соответствия один раз. Последующие подписанные пакеты будут применяться автоматически.')+
 incoming.map(a=>select('api-'+a.id,label(a)+' · '+a.id.slice(-6),{'':'Выберите счёт',...accountList({accounts:s.accounts.filter(x=>!x.apiId&&x.bank===a.bank&&x.type===a.type)}),new:'Добавить как новый'})).join(''),'Применить обновления','',false)):'')
}
export function financeView(u){
 const count=u.all.rows.filter(x=>x.kind==='review'||x.suggestions.length).length
 const nav='<div class="f-top"><div class="f-tabs">'+Object.entries(sections).map(([key,name])=>b('tab',name+(key==='review'&&count?' · '+count:''),key,key===u.tab?'active':'')).join('')+'</div>'+
 tools(b('lock','Закрыть','','textlink','LockKeyhole')+b('entry','Операция','','primary','Plus'))+'</div>'
 const conflicts=u.vault.conflicts.map(x=>panel('Одновременное изменение · '+dateTime(x.at),
 x.changes.map(c=>'<pre>'+e(JSON.stringify({сейчас:get(u.s[c.table],c.id)||null,предложено:c.value},null,2))+'</pre>').join('')+
 tools(b('keep','Оставить текущую версию',x.id)+b('replace','Принять другую версию',x.id)))).join('')
 return nav+conflicts+inboxView(u)+pages[u.panel||u.tab](u)
}
