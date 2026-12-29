import {field,selectField as select,panel as section,segments,esc as e,icon,dateTime} from './components.mjs'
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
const b=(act,text,id='',cls='outline',symbol='',pressed)=>'<button type="button" class="'+cls+'" data-f="'+act+'" data-id="'+e(id)+'"'+(pressed==null?'':' aria-pressed="'+pressed+'"')+'>'+(symbol?icon(symbol):'')+e(text)+'</button>'
const currency=(name,title,val,required=false)=>field(name,title,num(val),'text','inputmode="decimal" placeholder="0,00" '+(required?'required':''))
const check=(name,text,on=false,required=false)=>'<label class="f-check"><input type="checkbox" name="'+name+'" '+(on?'checked ':'')+(required?'required':'')+'>'+e(text)+'</label>'
const date=(name,title,val,required=false)=>field(name,title,val,'date','max="'+today()+'" '+(required?'required':''))
const group=content=>'<div class="f-grid">'+content+'</div>'
const tools=content=>'<div class="f-actions">'+content+'</div>'
const submit=text=>'<button class="primary" type="submit">'+e(text)+'</button>'
const form=(act,content,action,id='',cancel=true)=>'<form data-form="'+act+'" data-id="'+e(id)+'">'+content+tools((action?submit(action):'')+(cancel?b('back','Отмена') :''))+'</form>'
const panel=(title,content,extra='')=>section('<div class="f-heading"><h2>'+e(title)+'</h2>'+extra+'</div>'+content,'f-box')
const hint=txt=>'<p class="f-hint">'+e(txt)+'</p>'
const alerts=items=>items.length?'<div class="f-warning">'+items.map(x=>'<p>'+e(x)+'</p>').join('')+'</div>':''
const more=(title,body,open=false)=>'<details '+(open?'open':'')+'><summary>'+e(title)+'</summary>'+body+'</details>'
const sections={summary:'Сводка',history:'Операции',accounts:'Счета',import:'Выписки',review:'На проверке',settings:'Настройки'}
function stat(title,value,caption,act,id='',cls=''){
 const known=Number.isSafeInteger(value)
 const label=known?'':' aria-label="'+e([title,'Нет данных',caption].filter(Boolean).join('. '))+'"'
 return '<button type="button" class="f-stat '+cls+'" data-f="'+act+'" data-id="'+id+'"'+label+'>'+
  '<span>'+e(title)+icon('ArrowUpRight','sm')+'</span>'+
  (known?'<strong>'+money(value)+'</strong>':'<strong class="f-unknown">—</strong>')+
  (caption?'<small>'+e(caption)+'</small>':'')+'</button>'
}
const filters=u=>form('filter',tools(date('from','С',u.filter.from)+date('to','По',u.filter.to)+
 (u.tab==='history'?select('accountId','Счёт',{'':'Все счета',...accountList(u.s)},u.filter.accountId)+select('kind','Тип',{'':'Все операции',...kinds},u.filter.kind)+field('query','Найти',u.filter.query):'')+
 submit('Применить')+b('clear','За всё время','','textlink')),'','',false)
function rowView(r,s){
 const note=[day(r.date),r.time&&e(r.time),e(label(get(s.accounts,r.accountId))),e(r.category),r.duplicateIds?.length?'Объединено':'',r.pairedId?'Связан':''].filter(Boolean).join(' · ')
 const tone=r.kind==='income'?'green':r.kind==='review'?'amber':r.kind==='expense'?'red':'blue'
 const symbol={income:'ArrowDownLeft',expense:'ArrowUpRight',transfer:'RefreshCw',review:'CircleHelp'}[r.kind]||'ReceiptText'
 return '<button type="button" class="f-line" data-f="entry" data-id="'+e(r.id)+'"><i class="f-icon '+tone+'">'+icon(symbol)+'</i><span><strong>'+e(r.description||r.merchant||r.category||kinds[r.kind])+'</strong><small>'+note+'</small></span><span class="f-amount '+tone+'">'+(r.amount>0?'+':'')+money(r.amount)+'<small>'+e(kinds[r.kind])+'</small></span></button>'
}
const rowsView=(list,s)=>list.length?'<div class="f-ledger">'+list.map(x=>rowView(x,s)).join('')+'</div>':hint('Нет операций за выбранный период.')

const reviews=u=>u.all.rows.filter(x=>x.kind==='review'||x.suggestions.length).length
const pendingFiles=u=>u.results.filter(x=>['review','error'].includes(x.status))
const pick=(id='')=>b('pick','Загрузить выписки',id,'primary f-upload','CloudUpload')
function summary(u){
 const {s,d,all}=u
 const {amount,known,total}=d.daily
 const days=d.accounts.filter(a=>!a.closed&&['debit','cash'].includes(a.type)&&a.date).map(a=>a.date).sort()
 const dates=days.length?(days[0]===days.at(-1)?day(days[0]):day(days[0])+' – '+day(days.at(-1))):''
 const balance='<div class="f-hero">'+
 '<button type="button" data-f="tab" data-id="accounts"><span>На картах и наличными '+icon('ChevronRight','sm')+'</span><strong>'+money(amount)+'</strong></button>'+
 (known?'<small>Оценка · '+known+' из '+total+' · остатки на '+dates+'</small>':'<small>Для расчёта нужен остаток по счёту.</small>')+
 b('balance',known?'Уточнить остаток':'Указать остаток','','textlink f-light','Pencil')+'</div>'
 const quick='<div class="f-quick">'+pick()+'<div class="f-actions glass" role="group" aria-label="Новая операция">'+
  b('quick','Расход','expense','outline','ArrowUpRight')+b('quick','Доход','income','outline','ArrowDownLeft')+
  b('quick','Перевод','transfer','outline','RefreshCw')+'</div></div>'
 const sorted=[...d.breakdown].sort((a,b)=>b.amount-a.amount),max=Math.max(1,...sorted.map(x=>x.amount))
 const month=new Intl.DateTimeFormat('ru',{month:'long',year:'numeric',timeZone:'Europe/Moscow'}).format(new Date())
 const label=u.customDates?(u.filter.from||u.filter.to?[u.filter.from&&day(u.filter.from),u.filter.to&&day(u.filter.to)].filter(Boolean).join(' — '):'За всё время'):month[0].toUpperCase()+month.slice(1)
 const recorded=d.rows.length||d.accounts.some(a=>a.periods.some(p=>(!u.filter.from||p.to>=u.filter.from)&&(!u.filter.to||p.from<=u.filter.to)))
 const open=all.accounts.filter(a=>!a.closed&&!a.archived)
 const capital=stat('Оценка капитала',all.estimate,'С остатком · '+open.filter(a=>a.estimated!=null).length+' из '+open.length+' счетов','tab','accounts','f-capital')
 const totals=panel(label,'<div class="f-budget">'+stat('Доходы',recorded?d.income:null,'','detail','income','green')+stat('Расходы',recorded?d.expense:null,'','detail','expense')+'</div>'+
 (sorted.length?'<div class="f-bars" role="group" aria-label="Суммы по категориям">'+sorted.slice(0,6).map((item,index)=>'<button type="button" data-f="breakdown" data-id="'+index+'"><span>'+e(item.category)+' · '+kinds[item.kind]+'</span><b>'+money(item.amount)+'</b><i aria-hidden="true" class="'+item.kind+'" style="--share:'+100*item.amount/max+'%"></i></button>').join('')+'</div>':'')+
 (sorted.length>6?more('Все категории',sorted.map((item,i)=>b('breakdown',item.category+' · '+kinds[item.kind]+' · '+money(item.amount),String(i),'textlink')).join('')):'')+
 (reviews(u)?b('tab','На проверке · '+reviews(u),'review','f-review','CircleHelp'):'')+
 '<details class="f-period"><summary>'+icon('CalendarDays')+'Выбрать период'+icon('ChevronDown','sm')+'</summary>'+
 filters(u)+b('month','Текущий месяц','','textlink')+'</details>'+capital)
 const recent=panel('Последние операции',all.rows.length?rowsView(all.rows.slice(0,5),s):'<div class="f-empty"><span class="glass">'+icon('ReceiptText','lg')+'</span><strong>Операций пока нет</strong>'+hint('Загрузите выписку или добавьте первую операцию вручную.')+'</div>',b('tab','Все','history','textlink','ArrowUpRight'))
 return '<div class="f-daily">'+balance+quick+'</div><div class="f-home">'+totals+recent+'</div>'
}
function history(u){
 const {s,d,filter:f,tab,limit}=u
 const review=tab==='review'
 const list=d.rows.filter(r=>review?r.kind==='review'||r.suggestions.length:
  (!f.accountId||r.accountId===f.accountId)&&(!f.kind||r.kind===f.kind||(r.incomePart&&f.kind==='income')||(f.net&&r.kind==='refund'))&&
  (!f.query||[r.merchant,r.description,r.category,r.comment,r.mcc].join(' ').toLowerCase().includes(f.query.toLowerCase()))&&(!f.category||r.category===f.category))
 const waiting=pendingFiles(u)
 return (review&&waiting.length?panel('Выписки · '+waiting.length,tools(waiting.map(x=>b('resolveFile',x.name,String(u.results.indexOf(x)))).join(''))):'')+
 panel((review?'На проверке':'История операций')+' · '+list.length,
 (review?hint('Откройте запись и выберите назначение или подтвердите связь. Здесь показаны все годы.'):filters(u)+(f.category?hint('Категория · '+f.category):''))+
 rowsView(list.slice(0,limit),s)+(limit<list.length?b('more','Показать ещё'):''),review?'':b('entry','Операция','','outline','Plus'))
}

function accountCard(a,s){
 const balances=s.balances.filter(x=>x.accountId===a.id).sort((x,y)=>y.date.localeCompare(x.date)||y.at.localeCompare(x.at))
 const credit=a.type==='credit',value=credit&&a.amount!=null?-a.amount:a.estimated
 const intervals=a.periods.map(period), gaps=a.gaps.map(period)
 return '<div class="f-account"><div class="f-line"><i class="f-icon blue">'+icon(isInvestment(a)?'TrendingUp':credit?'WalletCards':'Landmark')+'</i><span><strong>'+e(a.name)+'</strong><small>'+e(a.bank)+' · '+(a.closed||a.archived?'Закрыт '+day(a.closed):types[a.type])+'</small></span><span class="f-amount">'+money(value)+'<small>'+(credit?'Долг':'Оценка')+'</small></span></div>'+
 hint((credit?'Долг':'Остаток')+' · '+money(credit?value:a.amount)+(a.date?' на '+day(a.date):''))+
 more('История и охват',hint(intervals.length?'Подтверждённые периоды · '+intervals.join(', '):'Нет подтверждённых периодов.')+
 (gaps.length?alerts(['Пробелы · '+gaps.join(', ')]):'')+
 (a.asOf?hint('Последний запрос · '+dateTime(a.asOf)+' · применён '+dateTime(a.appliedAt)):'')+
 alerts(a.warnings||[])+(a.positions?.length?more('Позиции · '+a.positions.length,a.positions.map(p=>'<div class="f-pair"><b>'+e(p.name||p.symbol)+'</b><span>'+e(p.quantity)+(Number.isSafeInteger(p.price)?' × '+num(p.price)+' '+e(p.currency):'')+'</span></div>').join('')):'')+balances.map(x=>'<div class="f-pair"><span>'+day(x.date)+(x.startOfDay?' · начало дня':'')+' · '+sources[x.source]+' · '+money(x.amount)+'</span>'+(x.source==='manual'?tools(b('editBalance','Изменить',x.id,'textlink')+b('dropBalance','Удалить',x.id,'textlink')):'')+'</div>').join('')+
 tools(b('account','Изменить счёт',a.id,'textlink')+b('byAccount','Все операции',a.id,'textlink')))+
 tools(b('balance',isInvestment(a)?'Оценить':'Остаток',a.id,'outline','Plus')+b('pick','Выписка',a.id,'textlink','FileDown'))+'</div>'
}
function accounts({d,s}){
 const open=d.accounts.filter(a=>!a.closed&&!a.archived)
 const block=(title,list)=>list.length?panel(title,group(list.map(a=>accountCard(a,s)).join(''))):''
 const inv=open.filter(a=>isInvestment(a)&&a.estimated!=null)
 const capital=stat('Расчётная оценка',d.estimate,'С остатком · '+open.filter(a=>a.estimated!=null).length+' из '+open.length+' счетов','tab','accounts','featured')+
 stat('Подтверждённый капитал',d.confirmed.amount,d.confirmed.date?'На '+day(d.confirmed.date):'Нужны остатки на общую дату','tab','accounts')+
 stat('Инвестиции',inv.length?inv.reduce((v,a)=>v+a.estimated,0):null,'С оценкой · '+inv.length,'tab','accounts')
 return '<div class="f-stats">'+capital+'</div>'+(d.warnings.length?more('Проверить данные · '+d.warnings.length,alerts(d.warnings)):'')+tools(b('account','Добавить счёт','','primary','Plus')+b('balance','Указать остаток'))+
 block('Карты и сбережения',open.filter(a=>!isInvestment(a)&&a.type!=='credit'))+
 block('Инвестиции',open.filter(isInvestment))+block('Кредитные карты',open.filter(a=>a.type==='credit'))+
 block('Закрытые продукты',d.accounts.filter(a=>a.closed||a.archived))+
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
function balanceForm({s,id,balanceId}){
 const old=get(s.balances,balanceId)
 return panel(old?'Исправить остаток':'Остаток на дату',form('balance',
 select('accountId','Счёт',accountList(s),id)+group(currency('amount','Остаток или стоимость, ₽',old?.amount,true)+date('date','Дата',old?.date||get(s.accounts,id)?.closed||today(),true))+
 check('startOfDay','На начало дня, до всех операций',old?.startOfDay)+hint('По кредитной карте указывайте долг со знаком минус. Для портфеля укажите полную стоимость вместе с деньгами.'),
 'Сохранить остаток',balanceId))
}
function entryForm({s,id,all,filter,kind}){
 const x=get(s.entries,id)||{},r=get(all.rows,id)||x
 const paired=get(s.entries,r.pairedId)
 const category=x.category||''
 const origin=get(s.imports,x.importId)
 const selected=x.kind||kind||'expense',positive=x.amount>0||x.incomePart||(!x.id&&selected==='income')
 const evidence=item=>hint([sources[item.source],item.date,item.time,item.description,money(item.amount),item.bankCategory,item.mcc,item.comment,item.externalId].filter(Boolean).join(' · '))
 const links=(r.suggestions||[]).map(otherId=>{
  const other=get(s.entries,otherId)
  const same=x.accountId===other.accountId
  return '<div class="f-account">'+rowView(other,s)+tools(b(same?'duplicate':'transfer',same?'Объединить':'Связать перевод',other.id,'primary')+
  b('separate','Разные операции',other.id))+'</div>'
 }).join('')+(r.duplicateIds||[]).map(otherId=>evidence(get(s.entries,otherId))+b('separate','Отменить объединение',otherId)).join('')+
 (paired?evidence(paired)+(x.transferId?'':b('separate','Разорвать связь',paired.id)):'')
 return panel(x.id?'Операция':(kinds[selected]||'Новая операция'),
 (x.id?hint([sources[x.source],origin?.name,x.line?'Строка '+x.line:'',kinds[r.kind],r.category,dateTime(x.createdAt)].filter(Boolean).join(' · ')):'')+
 (x.cancellation?alerts(['В выписке есть операция, которую брокер отменил. Проверьте документ.']):'')+
 (links?more('Связи и совпадения',links,true):'')+
 form('entry',group(select('accountId','Счёт',accountList(s),x.accountId||filter.accountId||(!x.id&&selected==='expense'?'cash':'tcard'))+select('kind','Тип операции',kinds,selected)+
 currency('amount','Сумма, ₽',x.id?Math.abs(x.amount):null,true)+
 '<div data-direction '+(['income','expense','refund'].includes(selected)?'hidden':'')+'>'+select('direction','Направление',{out:'Списание',in:'Поступление'},positive?'in':'out')+'</div>'+
 date('date','Дата',x.postedDate||x.date||today(),true))+
 '<div data-transfer '+(selected!=='transfer'?'hidden':'')+'>'+group(select('targetId','Второй свой счёт',{'':'Выберите счёт',...accountList(s)},x.targetId||paired?.accountId)+
 currency('incomePart','Из поступления — проценты, ₽',x.incomePart))+
 (!id?currency('fee','Комиссия за перевод, ₽'):'')+'</div>'+
 field('description','Описание',x.description,'text','maxlength="500"')+
 group(field('category','Категория',category,'text','list="fin-categories" placeholder="Автоматически" maxlength="100"')+field('comment','Комментарий',x.comment,'text','maxlength="1000"'))+
 categoryList(s)+more('Сведения о покупке',group(field('time','Время',x.time,'time','step="1"')+field('merchant','Продавец',x.merchant)+field('mcc','MCC',x.mcc)+date('purchaseDate','Дата покупки',x.purchaseDate||(x.postedDate?x.date:''))))+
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

function settings({s,live,status,vault}){
 const last=[...s.packets].sort((a,b)=>b.asOf.localeCompare(a.asOf))[0]
 const linked=s.accounts.filter(a=>a.apiId)
 const connection=!live?hint('Подключение доступно после входа через Яндекс ID. В демоверсии используйте вымышленные данные.'):
 hint(status?.message||'Проверяем связь с Queue1407…')+
 (status?.connected?hint('Обновление каждые 8 часов · последнее успешное '+dateTime(status.lastSuccess)+(status.next?' · следующее '+dateTime(status.next):'')):'')+
 linked.map(a=>more(label(a),hint('Данные на '+dateTime(a.asOf))+alerts(a.warnings||[]))).join('')+
 (last?hint('В архиве · '+dateTime(last.appliedAt))+alerts(last.warnings||[]):'')+
 (status?.ready?more(status.connected?'Заменить токен':'Подключить Т-Инвестиции',
 '<p class="f-hint">Вставьте <a class="textlink" href="https://developer.tbank.ru/invest/intro/intro/token" target="_blank" rel="noreferrer">токен только для чтения</a> всех счетов. Он сохранится на Queue1407. Администратор сервера может его прочитать. Для отзыва токена откройте кабинет брокера.</p>'+
 form('connect',field('token','Токен Т-Инвестиций','','password','autocomplete="off" spellcheck="false" autocapitalize="none" required maxlength="4096"'),status.connected?'Заменить токен':'Подключить','',false),!status.connected):'')+
 tools(b('connectStatus','Проверить связь','','textlink','RefreshCw')+(status?.connected&&status.ready?b('disconnect','Отключить обновления','','textlink'):''))
 const file=field('file','Копия архива','','file','accept=".json" required')
 const categories=s.categories.map(x=>b('category',x.name,x.id,'outline','Pencil')).join('')
 const rules=s.rules.map(x=>'<div class="f-pair"><span>'+e([fields[x.field],x.match,x.category].join(' · '))+'</span>'+tools(b('rule','Изменить',x.id,'textlink')+b('dropRule','Удалить',x.id,'textlink'))+'</div>').join('')
 return panel('Т-Инвестиции',connection)+
 panel('Автоматические правила',rules||hint('Назначайте категории по продавцу, описанию операции, MCC или категории банка.'),b('rule','Новое правило','','outline','Plus'))+
 panel('Категории',tools(categories),b('category','Добавить','','outline','Plus'))+
 panel('Архив и копии',hint((live?'Данные синхронизируются через Яндекс Диск. ':'Демоверсия хранит записи в этой вкладке. ')+'Финансовые записи и скачанная копия доступны без отдельного пароля. Храните копию в личной папке.')+
 tools(b('backup','Скачать копию','','outline','Download'))+
 more('Проверить копию отдельно',form('verify',file,'Проверить','',false))+
 (vault.canRestore?more('Восстановить в пустой архив',form('restore',file,'Восстановить','',false)):hint('Для восстановления нужна пустая история.')))
}
const resultNames={applied:'Загружено',duplicate:'Уже загружено',review:'На проверке',error:'Не загружено',ready:'Можно загрузить'}
function receipts(u){
 const waiting=pendingFiles(u)
 return panel('Результат загрузки · '+u.results.length,u.results.map((x,i)=>{
  const done=x.status==='applied',duplicate=x.status==='duplicate'
  const a=get(u.s.accounts,x.accountId),batch=get(u.s.imports,x.importId)
  return '<div class="f-result"><div class="f-pair"><strong>'+e(x.name)+'</strong><b class="'+(done?'green':duplicate?'blue':'amber')+'">'+(done&&batch?.checked?'Сверено':resultNames[x.status])+'</b></div>'+
  hint([a?label(a):x.bank,x.identity,period(batch||x.data)].filter(Boolean).join(' · '))+
  (done&&batch?hint('Новых · '+batch.accepted+'　Повторов · '+batch.duplicates+'　На проверке · '+batch.review)+tools((batch.review?b('tab','Проверить операции','review','textlink'):'')+b('undoImport','Отменить загрузку',batch.id,'textlink')):'')+
  (duplicate?hint('Повторов · '+(x.data?.rows?.length||0))+alerts(x.issues.filter(msg=>msg.includes('другой счёт'))):done?alerts(batch?.warnings||[]):alerts(x.issues)+tools(b('resolveFile','Разобрать',String(i),'outline')+b('skipFile','Убрать из списка',String(i),'textlink')))+'</div>'
 }).join('')+(waiting.length>1?tools(b('retryFiles','Проверить оставшиеся','','outline','RefreshCw')):''))
}
function imports(u){
 const {s,importAccount}=u
 return (u.results.length?receipts(u):'')+
 panel('Выберите одну или несколько выписок',group(select('destination','Счёт',{'':'Определить автоматически',...accountList(s)},importAccount)+pick())+
 hint('CSV, TSV, TXT, XLSX или PDF с текстом. Подходящие файлы загрузятся сразу. Выберите счёт заранее, если все файлы относятся к нему.')+
 tools(b('template','Образец CSV','','textlink','FileDown')+b('emptyPeriod','Период без операций','','textlink')))+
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
 const {data:file,accountId,name,plus,minus,issues,identity}=upload
 const map=file.headers?.length?group(mappingFields.map(({key,label})=>select('col-'+key,label,{'-1':'Пропустить',...file.headers},file.mapping[key]??-1)).join('')):''
 const sheet=file.sheets?.length?select('sheet','Лист книги',Object.fromEntries(file.sheets.map(x=>[x,x])),file.sheet):''
 const rows=file.rows||[]
 const errors=(file.errors||[]).map(x=>(x.line?'Строка '+x.line+' · ':'')+x.reason)
 const control=group(date('from','Начало выписки',file.from)+date('to','Конец выписки',file.to)+currency('opening','Остаток на начало, ₽',file.opening)+currency('closing','Остаток на конец, ₽',file.closing)+currency('credit','Зачисления, ₽',file.credit)+currency('debit','Списания, ₽',file.debit))
 return panel(name,alerts(issues)+alerts(errors.slice(0,12))+alerts(file.warnings||[])+
 (identity?hint(identity):'')+(rows.length?hint('Операций · '+rows.length+'　Зачислено '+money(plus)+'　Списано '+money(minus)):'')+
 form('reviewFile',select('accountId','Счёт',{'':'Выберите счёт',...accountList(s)},accountId)+
 (map||sheet?more('Лист и столбцы',sheet+map):'')+
 more('Период и контрольные суммы',hint('Заполните, если в выписке есть такие сведения.')+control)+
 (rows.length?more('Распознанные операции','<div class="f-scroll">'+rows.slice(0,300).map(x=>'<div class="f-pair"><span>'+day(x.date)+' · '+e(x.description)+'</span><b>'+money(x.amount)+'</b></div>').join('')+'</div>'+(rows.length>300?hint('Показаны первые 300 строк.') :'')):'')+
 tools(submit('Загрузить')+'<button class="outline" type="submit" value="recheck">Пересчитать</button>'+b('back','К выпискам','','textlink')),'','',false))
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
 const count=reviews(u)+pendingFiles(u).length
 const nav=segments('Финансы',Object.entries(sections).map(([key,name])=>b('tab',name+(key==='review'&&count?' · '+count:''),key,key===u.tab?'active':'','',key===u.tab)).join(''),'f-tabs')
 const conflicts=u.vault.conflicts.map(x=>panel('Одновременное изменение · '+dateTime(x.at),
 x.changes.slice(0,20).map(c=>'<pre>'+e(JSON.stringify({сейчас:get(u.s[c.table],c.id)||null,предложено:c.value},null,2))+'</pre>').join('')+
 tools(b('keep','Оставить текущую версию',x.id)+(x.restore||x.changes.some(c=>c.table==='imports'&&c.value?.hash&&u.s.imports.some(m=>m.hash===c.value.hash&&m.id!==c.id))?'':b('replace','Принять другую версию',x.id))))).join('')
 return '<input data-statements type="file" accept=".csv,.tsv,.txt,.xlsx,.pdf" aria-label="Выбрать выписки" multiple hidden>'+nav+conflicts+(u.panel?'':inboxView(u))+pages[u.panel||u.tab](u)
}
