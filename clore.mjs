import {esc,icon} from './components.mjs'

const hour=3600000, day=24*hour
const renewals=new Map([
 ['enabled','Включено'],['scheduled','Запланировано'],['disabled','Выключено'],
 ['unknown','Нет данных'],['spot','Недоступно для Spot'],
 ['declined','Отклонено'],['price_above_cap','Отказ · цена выше лимита'],
 ['server_unlisted','Отказ · сервер снят с аренды'],['host_disallowed','Отказ владельца'],
 ['server_reserved','Отказ · сервер зарезервирован'],['insufficient_balance','Отказ · недостаточно средств']
])
const errors=new Map([
 ['config','Проверьте настройку ключа'],['auth','Ключ отклонён'],
 ['rate','Превышен лимит запросов'],['network','Нет ответа API'],['response','Неполные данные API'],
 ['disk','Нет связи с Диском']
])
const timestamp=s=>typeof s==='string'?Date.parse(s):NaN

function remaining(iso,now,estimate=false){
 const ms=timestamp(iso)-now
 if(!Number.isFinite(ms))return null
 const minutes=Math.max(0,Math.floor(ms/60000))
 const text=ms<=0?(estimate?'Запас исчерпан':'Срок наступил'):
   (estimate?'≈ ':'')+(minutes===0?'< 1 мин':Math.floor(minutes/60)+' ч '+String(minutes%60).padStart(2,'0')+' мин')
 return {text,urgent:ms<day}
}

// Wake at a warning boundary even if the next Disk sync is still in flight.
export function nextRentalBoundary(health,now=Date.now()){
 const c=health?.clore
 if(!health?.assigned||!c||c.error)return null
 const stale=Math.min(timestamp(health.lastRunAt),timestamp(c.checkedAt))+hour
 if(!Number.isFinite(stale)||stale<=now)return null
 let next=stale
 for(const end of [timestamp(c.endAt),timestamp(c.fundsUntil)]){
  if(end>now)next=Math.min(next,end)
  if(end-now>=day)next=Math.min(next,end-day+1)
 }
 return next
}

export function rentalStatus(health,now=Date.now()){
 const c=health?.clore
 if(!health?.assigned||!c)return null
 const checked=timestamp(c.checkedAt),run=timestamp(health.lastRunAt)
 const alerts=[]
 const info={alerts,checked,run,status:'Нет данных',tone:'warn'}
 const unavailable=message=>{
  alerts.push(message)
  return info
 }
 if(!Number.isFinite(run)||now-run>=hour||run-now>300000){
  info.status='Данные устарели'
  return unavailable('Нет свежих данных об аренде')
 }
 if(c.error)return unavailable(errors.get(c.error)||'Ошибка проверки')
 if(!Number.isFinite(checked)||now-checked>=hour||checked-now>300000){
  info.status='Данные устарели'
  return unavailable('Нет свежих данных об аренде')
 }
 if(c.state==='empty'){
  info.status='Нет аренды'
  return unavailable('Нет активных заказов')
 }
 if(!['active','paused'].includes(c.state)||!Number.isSafeInteger(c.orderId)||c.orderId<=0)return unavailable('Проверьте данные заказа')
 info.orderId=c.orderId
 const paused=c.state==='paused'
 info.status=paused?'Приостановлен':c.online===true?'В сети':'Нет сигнала'
 if(paused)alerts.push('Аренда приостановлена')
 else if(c.online!==true)alerts.push('Хост не подтвердил подключение')
 else info.tone='ok'
 info.renewal=renewals.get(c.renewal)||'Нет данных'
 info.spot=c.renewal==='spot'
 if(!['enabled','scheduled','disabled','unknown','spot'].includes(c.renewal)&&renewals.has(c.renewal))alerts.push('Автопродление отклонено')
 info.term=remaining(c.endAt,now)
 if(!info.term){
  if(!info.spot)alerts.push('Срок аренды неизвестен')
  info.term={text:info.spot?'Без срока':'Нет данных'}
 }else{
  info.end=timestamp(c.endAt)
  if(info.end<=now){info.tone='warn';info.status='Проверить срок'}
  if(info.term.urgent)alerts.push(info.end<=now?'Проверьте продление аренды':'До конца периода меньше суток')
 }
 info.funds=paused||c.fundsError?null:remaining(c.fundsUntil,now,true)
 if(!info.funds){
  info.funds={text:paused?'Пауза':'Нет оценки'}
  if(!paused)alerts.push('Запас средств неизвестен · '+(errors.get(c.fundsError)||'нет данных'))
 }else if(info.funds.urgent)alerts.push('Средств меньше чем на сутки')
 return info
}

function badge(info){
 return '<span class="rental-status '+info.tone+'">'+icon(info.tone==='ok'?'CircleCheck':'TriangleAlert','sm')+esc(info.status)+'</span>'
}
function amounts(info){
 if(!info.term)return ''
 const row=(title,value)=>'<span class="rental-amount'+(value.urgent?' urgent':'')+'"><span>'+title+'</span><b>'+
   (value.urgent?icon('TriangleAlert','sm'):'')+esc(value.text)+'</b></span>'
 return row('До конца периода',info.term)+row('Запас средств',info.funds)
}
export function rentalTile(info){
 if(!info)return ''
 return '<span class="rental-mini"><span class="rental-label"><strong>Clore.ai'+(info.orderId?' · №'+info.orderId:'')+'</strong>'+
  badge(info)+'</span>'+amounts(info)+'</span>'
}
export function rentalPanel(info,settings){
 if(!info)return ''
 const date=value=>Number.isFinite(value)?new Date(value).toLocaleString('ru-RU',{
  timeZone:settings.timeZone||undefined,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'
 }):'Нет данных'
 const field=(label,text)=>'<div><dt>'+label+'</dt><dd>'+esc(text)+'</dd></div>'
 const warnings=info.alerts.map(message=>'<p class="rental-alert">'+icon('TriangleAlert','sm')+esc(message)+'</p>').join('')
 return '<section class="panel rental-panel" aria-label="Мониторинг Clore.ai">'+
  '<div class="rental-label"><h2>'+icon('Server')+'Clore.ai'+(info.orderId?' · №'+info.orderId:'')+'</h2>'+badge(info)+'</div>'+
  (info.term?'<div class="rental-metrics">'+amounts(info)+'</div>':'')+warnings+
  '<dl>'+field('Отчёт Queue1407',date(info.run))+field('Проверка Clore.ai',date(info.checked))+
  (info.term?field('Конец периода',info.spot?'Без фиксированного срока':date(info.end))+
  field('Автопродление',info.renewal):'')+'</dl>'+
  '<small>Первый активный заказ Clore.ai. Оценка запаса средств учитывает текущие расходы на все аренды из этого кошелька.</small></section>'
}
