import {switcher,btn,esc,icon,ib,ordered,today} from './components.mjs'
import {dueDay,dueTime,pastDue,clockTime,calendarSky} from './lib/schedule.mjs'
export {calendarSky}
import {placementOf,projectOf} from './lib/relations.mjs'
import {zoned,calendarIntervals,calendarStats} from './lib/calendar-time.mjs'
import {lessonDetails} from './lib/pskgu-parser.mjs'
import {nextPskguCheck,pskguServerFresh} from './lib/pskgu.mjs'

// Dates in the view are civil dates. Only the timestamps of actual intervals
// and classes are converted to the service zone. A task's due field is local.
const modes={day:'День',week:'Неделя',month:'Месяц'}
const groups={item:'Дела',task:'Задачи',project:'Проекты',activity:'Деятельность'}
const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
const pad=value=>String(value).padStart(2,'0')
const DAY=86400000
const noon=day=>new Date(day+'T12:00Z')
const valid=day=>/^\d{4}-\d\d-\d\d$/.test(day)&&day>='0001-01-01'&&Number.isFinite(+noon(day))&&noon(day).toISOString().startsWith(day)
const key=date=>date.getUTCFullYear()<1?'0001-01-01':date.getUTCFullYear()>9999?'9999-12-31':date.toISOString().slice(0,10)
const index=day=>(noon(day).getUTCDay()+6)%7
const offset=(day,n)=>key(new Date(+noon(day)+DAY*n))
const monday=day=>offset(day,-index(day))
const first=day=>day.slice(0,8)+'01'
function last(day){
 const date=noon(first(day))
 date.setUTCMonth(date.getUTCMonth()+1,0)
 return key(date)
}
function move(day,mode,n,preferred=Number(day.slice(-2))){
 if(mode!=='month')return offset(day,n*(mode==='week'?7:1))
 const date=noon(first(day))
 date.setUTCMonth(date.getUTCMonth()+n)
 const target=key(date)
 if(first(target)===first(day))return day
 return target.slice(0,8)+pad(Math.min(preferred,Number(last(target).slice(-2))))
}
// Only the fixed combinations of date fields used by this view are cached.
const dateFormats=new Map()
function format(day,options){
 const name=JSON.stringify(options)
 if(!dateFormats.has(name))dateFormats.set(name,new Intl.DateTimeFormat('ru-RU',{...options,timeZone:'UTC'}))
 return dateFormats.get(name).format(noon(day)).replace(/\s*г\.$/,'')
}
const cap=s=>s[0].toUpperCase()+s.slice(1)
const pretty=(day,year=false)=>cap(format(day,{weekday:'long',day:'numeric',month:'long',...(year?{year:'numeric'}:{})}))
const short=day=>format(day,{day:'numeric',month:'short',year:'numeric'})
const selection=(ui,state)=>valid(ui.calendar?.date)?ui.calendar.date:today(state.settings)
const homeDay=(ui,state)=>valid(ui.calendar?.homeDate)?ui.calendar.homeDate:today(state.settings)
export function calendarHeading(state,ui){
 const day=homeDay(ui,state),now=today(state.settings)
 const date=format(day,{day:'numeric',month:'long',...(day.slice(0,4)===now.slice(0,4)?{}:{year:'numeric'})})
 const weekday=cap(format(day,{weekday:'long'}))+(day===now?' · Сегодня':'')
 return {day,date,weekday}
}
function period(day,mode){
 const start=mode==='day'?day:mode==='week'?monday(day):first(day)
 const end=mode==='day'?day:mode==='week'?offset(start,6):last(day)
 const title=mode==='month'?cap(format(day,{month:'long',year:'numeric'})):mode==='day'?pretty(day,true):
  format(start,{day:'numeric',...(start.slice(0,7)!==end.slice(0,7)?{month:'short'}:{}),...(start.slice(0,4)!==end.slice(0,4)?{year:'numeric'}:{})})+' – '+short(end)
 return {start,end,title}
}

export function calendarNavigate(action,value,ui,state){
 const cal=ui.calendar??={}
 switch(action){
  case 'calPick': if(valid(value))cal.homeDate=value;break
  case 'calWeek':
   if(value==='1'||value==='-1')cal.homeDate=offset(homeDay(ui,state),Number(value)*7)
   break
  case 'calMode': if(Object.hasOwn(modes,value)){cal.mode=value;delete cal.preferredDay} break
  case 'calGroup': if(Object.hasOwn(groups,value))cal.group=value; break
  case 'calMiniShift':
  case 'calShift':
   if(value==='1'||value==='-1'){
    const day=selection(ui,state),unit=action==='calMiniShift'?'month':cal.mode||'week'
    if(unit==='month')cal.preferredDay??=Number(day.slice(-2))
    else delete cal.preferredDay
    cal.date=move(day,unit,Number(value),cal.preferredDay)
   }
   break
  case 'calToday': cal.date='';delete cal.preferredDay;break
  case 'calWeekDate':
  case 'calMiniDate':
  case 'calDay':
  case 'calDate':
   if(valid(value)){
    cal.date=value
    delete cal.preferredDay
    if(action!=='calDate')cal.mode='day'
   }
   break
  default:return false
 }
 return true
}

const minOf=time=>Number(time.slice(0,2))*60+Number(time.slice(3,5))
const hm=min=>pad(Math.floor(min/60))+':'+pad(min%60)
// Retain seconds for short intervals and distinguish repeated local times
// on the day clocks turn back. Keep positioning on the civil hour grid.
export function intervalLabels(start,end,zone){
 const fromMs=typeof start==='number'?start:Date.parse(start),toMs=typeof end==='number'?end:Date.parse(end)
 const a=zoned(fromMs,zone),b=zoned(toMs,zone)
 const offset=(t,ms)=>Math.round((Date.parse(t+'Z')-Math.floor(ms/60000)*60000)/60000)
 const left=offset(a,fromMs),right=offset(b,toMs)
 const fold=dueDay(a)===dueDay(b)&&left>right
 const precise=a===b||dueTime(b)==='00:00'&&toMs%60000!==0
 const clock=(t,ms,shift)=>{
  const suffix=fold?' UTC'+(shift<0?'−':'+')+hm(Math.abs(shift)):''
  const seconds=precise?new Date(ms).toISOString().slice(16,toMs-fromMs<1000?23:19):''
  return dueTime(t)+seconds+suffix
 }
 return {a,b,from:clock(a,fromMs,left),to:clock(b,toMs,right),fold}
}
const typeName={task:'Задача',lesson:'Занятие',plan:'Дело'}
const actionFor={task:'editTask',lesson:'calLesson',plan:'calEdit'}
const action=e=>e.conflict?'conflict':actionFor[e.kind]
const target=e=>e.conflict||e.record.id
const describeGroups=l=>{
 const {groups,subgroup}=lessonDetails(l)
 return [groups,subgroup?'Подгруппа '+subgroup:''].filter(Boolean).join(' · ')
}
const label=e=>[typeName[e.kind],e.when,...(e.kind==='lesson'?
 [e.record.room,e.record.type,lessonDetails(e.record).title,describeGroups(e.record)]:[e.record.title]),e.flag].filter(Boolean).join(' · ')
const style=e=>'cal-'+e.kind+(e.done&&e.kind!=='plan'?' cal-done':'')+(e.running?' cal-active':'')+
 (e.late?' cal-late':'')+(e.alert?' cal-alert':'')+(e.record.cancelled?' cal-cancelled':'')
const shown=e=>esc(e.record.title)+(e.flag?' <em>'+esc(e.flag)+'</em>':'')

const lessonTitle=e=>(e.record.type?esc(e.record.type)+' · ':'')+esc(lessonDetails(e.record).title)+(e.flag?' <em>'+esc(e.flag)+'</em>':'')
const room=e=>e.record.room?'<span class="cal-room">'+esc(e.record.room)+'</span>':''
const course=e=>'<b class="cal-when">'+esc(e.when)+room(e)+'</b><span><strong>'+lessonTitle(e)+'</strong>'+
 (describeGroups(e.record)?'<small>'+esc(describeGroups(e.record))+'</small>':'')+'</span>'

function availableRecords(cal){
 const disputed=new Set()
 for(const c of cal.conflicts||[]){
  disputed.add(c.id)
  // Excluding a disputed legacy timer must not restore the original plan.
  for(const v of c.values||[])if(v?.sourceType==='plan')disputed.add(v.sourceId)
 }
 return (cal.records||[]).filter(r=>!disputed.has(r.id))
}

// Skip distant history before formatting in a time zone. Allow a whole UTC
// day on either side, then use the actual local dates for the final test.
function nearDates(start,end){
 const from=Date.parse(start+'T00:00Z')-DAY,until=Date.parse(end+'T00:00Z')+2*DAY
 return (a,b)=>a<until&&b>=from
}

// A single pass supplies the same, independently addressable rows to all
// views. Never walk milestone or parent links to find task deadlines.
function agenda(state,cal,start,end){
 const buckets=new Map(),zone=state.settings.timeZone||''
 const day=today(state.settings),time=clockTime(state.settings)
 const tasks=ordered(state.tasks.filter(t=>t.owner==='me'&&!t.archived&&t.due&&dueDay(t.due)>=start&&dueDay(t.due)<=end))
 const conflicts=new Map((state.conflicts||[]).filter(c=>c.kind==='task'&&c.field==='due').map(c=>[c.recordId,c.id]))
 function add(date,row){
  if(!buckets.has(date))buckets.set(date,[])
  buckets.get(date).push(row)
 }
 for(const record of tasks){
  const exact=dueTime(record.due),done=record.status==='done',conflict=conflicts.get(record.id)
  const late=!done&&!conflict&&pastDue(record.due,day,time)
  add(dueDay(record.due),{kind:'task',record,allDay:!exact,at:exact?minOf(exact):-1,
   when:exact?'К '+exact:'До конца дня',done,conflict,late,alert:!!conflict,
   flag:conflict?'Срок спорный':done?'Выполнено':late?'Просрочено':''})
 }
 const records=cal.records||[],ms=Date.now()
 const near=nearDates(start,end)
 const confirmed=new Set(records.filter(r=>r.kind==='work'&&r.sourceType==='lesson'&&r.id==='lesson_'+r.sourceId).map(r=>r.sourceId))
 function interval(record,kind){
  const active=record.kind==='work'&&!record.end
  const startMs=Date.parse(record.start),endMs=active?Math.max(ms,startMs):Date.parse(record.end)
  if(!near(startMs,endMs))return
  const {a,b,from,to,fold}=intervalLabels(startMs,endMs,zone),left=dueDay(a),right=dueDay(b)
  if(right<start||left>end)return
  let d=left<start?start:left
  while(d<=right&&d<=end){
   const at=d===left?minOf(dueTime(a)):0,until=fold?at+(endMs-startMs)/60000:d===right?minOf(dueTime(b)):1440
   // Include a running timer's first minute. Closed intervals end exclusively.
   const running=active&&d===right
   if(until>at||left===right||running||(d===right&&endMs%60000!==0)){
    const done=kind==='lesson'?confirmed.has(record.id):record.kind==='plan'?!!record.done:!active
    const flag=record.cancelled?'Отменено':record.unverified?'Требует проверки':
     running?'Идёт':done?(kind==='lesson'?'Проведено':'Выполнено'):''
    const begin=d===left&&!running?from:hm(at),finish=d===right?to:'24:00'
    add(d,{kind,record,at,until,done,running,begin,finish,clock:running?counter(record,records,ms):'',alert:!!(record.cancelled||record.unverified),flag,
     when:begin+'–'+(running?'сейчас':finish)})
   }
   if(d===end||d===right)break
   d=offset(d,1)
  }
 }
 for(const r of calendarIntervals(records))if(r.sourceType!=='lesson')interval(r,'plan')
 for(const r of cal.lessons||[])interval(r,'lesson')
 for(const rows of buckets.values())rows.sort((a,b)=>a.at-b.at||Number(a.kind==='task')-Number(b.kind==='task'))
 return buckets
}

// Reuse the exact calendar filtering and ordering for the read-only start view.
export function todayRows(state,cal){
 const day=today(state.settings)
 return agenda(state,{...cal,records:availableRecords(cal)},day,day).get(day)||[]
}
function homeRow(e,grouped=false){
 if(e.kind==='lesson')return btn(action(e),course(e),'cal-home-row '+style(e),target(e),label(e))
 const prefix=grouped?icon(e.done?'CircleCheck':'Circle'):'<span>'+e.when+'</span>'
 return btn(action(e),prefix+'<strong>'+shown(e)+'</strong>','cal-home-row '+style(e),target(e),label(e))
}
// Keep the preview limit and row order. A disputed deadline belongs to
// the conflict resolver, not to a group of confirmed deadlines.
function homeAgenda(rows){
 let html=''
 for(let i=0;i<rows.length;){
  const first=rows[i++]
  if(first.kind!=='task'||first.conflict){html+=homeRow(first);continue}
  const group=[first]
  while(rows[i]?.kind==='task'&&!rows[i].conflict&&rows[i].record.due===first.record.due)group.push(rows[i++])
  if(group.length===1){html+=homeRow(first);continue}
  html+='<div class="cal-home-group"><h3>'+first.when+'<small>'+group.length+'</small></h3>'+
   group.map(e=>homeRow(e,true)).join('')+'</div>'
 }
 return html
}
function weekDates(day,now,start,byDate,act){
 return weekdays.map((wd,i)=>{
  const d=offset(start,i)
  if(index(d)!==i)return '<span></span>'
  const count=byDate.get(d)?.length||0
  return '<button type="button" data-act="'+act+'" data-value="'+d+'" aria-pressed="'+(day===d)+'"'+
   (d===now?' aria-current="date"':'')+' aria-label="'+esc(pretty(d,true)+(count?' · записей '+count:''))+'">'+
   wd+'<b>'+Number(d.slice(-2))+'</b>'+(count?'<i></i>':'')+'</button>'
 }).join('')
}
export function calendarHome(state,ui){
 const cal=ui.calendar||{},day=homeDay(ui,state),now=today(state.settings),start=monday(day)
 const byDate=agenda(state,{...cal,records:availableRecords(cal)},start,offset(start,6)),rows=byDate.get(day)||[]
 const week=weekDates(day,now,start,byDate,'calPick')
 const more=rows.length>3?btn('calOpen','Ещё '+(rows.length-3)+icon('ArrowRight','sm'),'textlink cal-more',day,'Все записи за '+short(day)):''
 const empty=cal.loading||ui.booting?'Загрузка календаря…':cal.error?'Календарь недоступен':'Нет записей'
 return '<section class="tile calendar cal-home" aria-label="Календарь на главной"><div class="cal-sky" data-sky="'+calendarSky(state.settings)+'">'+
  '<h2>'+esc(pretty(day,day.slice(0,4)!==now.slice(0,4)))+'</h2>'+
  '<div class="cal-home-week">'+ib('calWeek','ChevronLeft','Предыдущая неделя','-1')+
   '<span aria-live="polite">'+esc(period(day,'week').title)+'</span>'+ib('calWeek','ChevronRight','Следующая неделя','1')+'</div>'+
  '<div class="cal-dates glass" role="group" aria-label="Неделя с '+esc(short(start))+'">'+week+'</div></div>'+
  '<div class="cal-home-agenda" aria-live="polite">'+
  (rows.length?homeAgenda(rows.slice(0,3))+more:'<p>'+empty+'</p>')+'</div></section>'
}

// Buttons keep native keyboard handling and expose selection independently
// from today's date. The same control changes a mode or a statistics group.
function tools(day,mode,title,now,preferred,info){
 const target=d=>mode==='day'?weekdays[index(d)]+', '+format(d,{day:'numeric',month:'long'}):period(d,mode).title
 const what=mode==='day'?'день':mode==='week'?'неделя':'месяц'
 const same=period(now,mode).start===period(day,mode).start
 const button=day===now?'Сегодня, '+format(now,{day:'numeric',month:'long'}):
  same||mode==='day'?'Вернуться к '+format(now,{day:'numeric',month:'long'}):
  (mode==='week'?'К текущей неделе · ':'К текущему месяцу · ')+target(now)
 const step=n=>{
  const direction=mode==='week'?(n>0?'Следующая':'Предыдущая'):(n>0?'Следующий':'Предыдущий')
  const destination=target(move(day,mode,n,preferred))
  const copy='<span><small>'+direction+' '+what+'</small><b>'+esc(destination)+'</b></span>'
  return btn('calShift',n<0?icon('ChevronLeft','sm')+copy:copy+icon('ChevronRight','sm'),'cal-jump',String(n))
 }
 return '<div class="cal-tools">'+switcher('calMode',modes,mode,'Вид календаря')+
  btn('calToday',icon('CalendarCheck','sm')+esc(button),'cal-return')+info+
  '<div class="cal-step"><h2 aria-live="polite"><button type="button" data-date-picker id="calDate" value="'+day+
  '" aria-haspopup="dialog" aria-label="'+esc(title)+', выбрать дату">'+icon('CalendarDays')+esc(title)+icon('ChevronDown','sm')+
  '</button></h2>'+step(-1)+step(1)+'</div></div>'
}

// Month navigation shares the main selection. The side calendar needs no
// event data outside the visible period, even on a cold start.
function miniMonth(day,now,preferred){
 const start=first(day),week=monday(day),end=offset(week,6)
 const step=n=>{
  const date=move(day,'month',n,preferred)
  if(date===day)return '<span></span>'
  const name=cap(format(date,{month:'short'}))
  return btn('calMiniShift',n<0?icon('ChevronLeft','sm')+name:name+icon('ChevronRight','sm'),
   'cal-mini-step',String(n),cap(format(date,{month:'long',year:'numeric'})))
 }
 const from=monday(start),until=offset(last(day),6-index(last(day)))
 let dates=weekdays.map(w=>'<span aria-hidden="true">'+w+'</span>').join('')
 for(let i=0;i<42;i++){
  const d=offset(from,i)
  dates+='<button type="button" data-act="calMiniDate" data-value="'+d+'" aria-pressed="'+(d===day)+'"'+
   (d===now?' aria-current="date"':'')+(d>=week&&d<=end?' class="in-week"':'')+
   (first(d)!==start?' data-adjacent':'')+' aria-label="Открыть день · '+esc(pretty(d,true))+'">'+Number(d.slice(-2))+'</button>'
  if(d===until)break
 }
 return '<section class="cal-mini" aria-label="Перейти к дате"><div class="cal-mini-title">'+
  step(-1)+'<h3>'+cap(format(day,{month:'long',year:'numeric'}))+'</h3>'+step(1)+
  '</div><div class="cal-mini-dates">'+dates+'</div></section>'
}

function dateButton(day,now,count,weekly=false){
 const n=Number(day.slice(-2))
 return '<button type="button" class="cal-number" data-act="calDay" data-value="'+day+
  '" aria-label="Открыть день · '+esc(pretty(day,true))+(count?' · записей '+count:'')+'"'+(day===now?' aria-current="date"':'')+'>'+
  (weekly?weekdays[index(day)]:'')+'<b>'+n+'</b></button>'
}
function compact(e){
 if(e.kind==='lesson')return btn(action(e),'<b>'+esc(e.begin)+'<span>–'+esc(e.finish)+'</span></b>'+room(e)+
  '<span class="cal-subject">'+lessonTitle(e)+'</span><small>'+esc(describeGroups(e.record))+'</small>',
  'cal-compact '+style(e),target(e),label(e))
 return btn(action(e),(e.allDay?'':'<b>'+hm(e.at)+'</b>')+'<span>'+shown(e)+'</span>','cal-compact '+style(e),target(e),label(e))
}
function monthGrid(start,end,selected,now,byDate){
 let html=weekdays.map(w=>'<b>'+w+'</b>').join('')
 for(let n=0;n<42;n++){
  const d=offset(start,n),outside=first(d)!==first(selected),rows=byDate.get(d)||[]
  const dots=rows.slice(0,3).map(e=>'<i class="'+style(e)+'"></i>').join('')
  const more=rows.length>3?btn('calDay','Ещё '+(rows.length-3),'cal-overflow',d,'Все записи за '+short(d)):''
  html+='<div class="cal-cell'+(outside?' outside':'')+(d===selected?' chosen':'')+'" data-day="'+d+'">'+
   dateButton(d,now,rows.length)+'<span class="cal-dots" aria-hidden="true">'+dots+'</span>'+
   '<div class="cal-preview">'+rows.slice(0,3).map(compact).join('')+more+'</div></div>'
  if(d===end)break
 }
 return '<section class="cal-month-grid" aria-label="Записи по дням">'+html+'</section>'
}

// Assign lanes within a connected set of intersections. Endpoints that
// touch can share a lane. A deadline reserves only its on-screen label's
// clearance and contributes no duration to the schedule or to statistics.
function layout(rows){
 const result=[],ends=[]
 let batch=0
 function finish(){
  for(let i=batch;i<result.length;i++)result[i].count=ends.length
  batch=result.length
  ends.length=0
 }
 for(const e of rows){
  if(e.allDay)continue
  if(ends.every(end=>end<=e.at))finish()
  const free=ends.findIndex(end=>end<=e.at),lane=free===-1?ends.length:free
  // At 112px per hour on touch screens, 25 minutes accommodate a 44px
  // target and its separator. The duration still controls the actual fill.
  ends[lane]=Math.max(e.until??e.at,e.at+25)
  result.push({e,lane})
 }
 finish()
 return result
}
function block({e,lane,count}){
 const point=e.kind==='task',duration=point?0:e.until-e.at
 const pos='--at:'+e.at+';--lane:'+lane+';--lanes:'+count+(point?'':';--minutes:'+Math.max(e.running?0:1,duration))
 const title='<span>'+shown(e)+'</span>'
 const text=e.kind==='lesson'?'<b>'+esc(e.begin)+'<span>–'+esc(e.finish)+'</span></b>'+room(e)+
  '<span>'+lessonTitle(e)+'</span><small>'+esc(describeGroups(e.record))+'</small>':e.running?'<b class="cal-count"><span>'+hm(e.at)+'</span>'+e.clock+'</b><span>'+esc(e.record.title)+'</span>':
  point?'<b><span>К </span>'+hm(e.at)+'</b>'+title:
  '<b>'+e.begin+'<span>–'+e.finish+'</span></b>'+title
 return '<div class="cal-place '+(point?'cal-point':'cal-span'+(duration<45?' brief':''))+
  '" data-minute="'+e.at+'" style="'+pos+'">'+
  btn(action(e),text,'cal-block '+style(e),target(e),label(e))+'</div>'
}
const hours=Array.from({length:24},(_,i)=>pad(i)+':00')
function timeline(start,end,selected,now,time,byDate){
 const week=start!==end
 const days=[]
 for(let i=0;i<(week?7:1);i++){
  const date=offset(start,i)
  const rows=byDate.get(date)||[],positions=layout(rows)
  const lanes=positions.reduce((m,p)=>Math.max(m,p.count),1)
  days.push({date,rows,positions,lanes})
  if(date===end)break
 }
 const anytime=days.some(({rows})=>rows.some(e=>e.allDay))
 const heading=(week?'<span class="cal-corner">'+icon('CalendarRange')+'</span>'+days.map(({date,rows})=>
  '<div class="cal-col-label'+(date===selected?' chosen':'')+'">'+dateButton(date,now,rows.length,true)+'</div>').join(''):'')+
  (anytime?'<span class="cal-corner">Без<br>времени</span>'+days.map(({rows})=>
   '<div class="cal-all">'+rows.filter(e=>e.allDay).map(compact).join('')+'</div>').join(''):'')
 const axis='<div class="cal-axis" aria-hidden="true">'+hours.map(t=>'<span>'+t+'</span>').join('')+'</div>'
 const current=minOf(time)
 const earliest=days.reduce((m,d)=>Math.min(m,d.positions[0]?.e.at??1440),1440)
 const startAt=earliest===1440?8*60:earliest
 // Preserve enough label width per day on horizontally scrolling phones.
 const minimums=days.map(({lanes,rows})=>week&&lanes===1&&!rows.some(e=>e.running)?
  'var(--day-column)':lanes*(rows.some(e=>e.running)?104:week?80:64)+'px')
 const widths=minimums.map(min=>'minmax('+min+',1fr)').join(' ')
 const cols=days.map(({date,positions})=>{
  const marker=date===now?'<div class="cal-now" style="--at:'+current+'" title="Сейчас '+time+'"></div>':''
  const dayLabel=esc(short(date))
  const slots=hours.map(t=>'<button type="button" tabindex="-1" data-act="calNew" data-value="'+date+'T'+t+
   '" title="Добавить дело на '+t+'" aria-label="Добавить дело · '+dayLabel+' · '+t+'"></button>').join('')
  return '<div class="cal-column'+(week&&selected===date?' chosen':'')+'" data-day="'+date+'">'+slots+
   positions.map(block).join('')+marker+'</div>'
 }).join('')
 return '<div class="cal-scroll" data-anchor="'+Math.max(0,startAt-65)+'" tabindex="0" role="region" aria-label="Часовая шкала">'+
  '<div class="cal-matrix" style="--widths:'+widths+';--min:'+minimums.join(' + ')+'">'+
  (heading?'<div class="cal-head">'+heading+'</div>':'')+
  '<div class="cal-body">'+axis+cols+'</div></div></div>'
}

function rowsForDay(rows,date,empty){
 return '<section class="panel cal-list"><div class="cal-list-title"><h3>'+esc(pretty(date))+'</h3></div>'+
  (rows.length?rows.map(e=>{
   const buttons=e.kind==='lesson'&&!e.done&&!e.record.cancelled&&!e.record.unverified?
    btn('calConfirm',icon('Check','sm')+'Проведено','cal-confirm',e.record.id,'Проведено · '+e.record.title):
    e.running?ib('calStop','Square','Остановить · '+e.record.title,e.record.id):
    e.kind==='plan'&&e.record.kind==='plan'?ib('calDone',e.done?'CircleCheck':'Circle',
     (e.done?'Отменить выполнение':'Отметить выполненным')+' · '+e.record.title,e.record.id):''
   return '<div class="cal-list-row '+style(e)+'">'+btn(action(e),e.kind==='lesson'?course(e):
    '<b>'+e.when+(e.running?' · '+e.clock:'')+'</b><span><strong>'+shown(e)+'</strong></span>','cal-list-edit',target(e),label(e))+buttons+'</div>'
  }).join(''):'<p>'+empty+'</p>')+'</section>'
}

// The service display zone can differ from the university's schedule.
// Keep both views of the server clock on Moscow dates, including midnight.
export function pskguCheckDetails(status,now=Date.now()){
 if(status?.mode!=='server')return null
 const next=zoned(nextPskguCheck(now),'Europe/Moscow')
 const relative=dueDay(next)===dueDay(zoned(now,'Europe/Moscow'))?'сегодня':'завтра'
 const time=dueTime(next)+' МСК',stale=!pskguServerFresh(status,now)
 return {stale,schedule:'Ежедневно в 07:30 и 18:15 МСК',report:stale?'Отчёт устарел':'Актуален',
  next:short(dueDay(next))+' · '+time,hint:'Следующая проверка '+relative+' в '+time}
}

function syncInfo(cal,zone,demo){
 const s=cal.status||{},now=Date.now()
 const expires=valid(s.to)&&s.to<=dueDay(zoned(now,'Europe/Moscow'))
 const stale=pskguCheckDetails(s,now)?.stale
 const problem=s.error||cal.scheduleError?'Ошибка обновления':stale?'Отчёт устарел':''
 const local=s.successAt?zoned(s.successAt,zone):null
 const time=local?format(dueDay(local),{day:'numeric',month:'short'})+' · '+dueTime(local):
  cal.loading?'Загрузка…':demo?'Деморежим':'Нет успешных проверок'
 const text=problem||(!local||cal.loading&&!cal.scheduleReady?'':!valid(s.to)?'Период неизвестен':expires?'Нет будущих дат':'')
 const status='<span>ПсковГУ · '+esc(time)+(text?'<small>'+esc(text)+'</small>':'')+'</span>'
 return '<div class="cal-info">'+btn('calOptions',icon('GraduationCap')+status+icon('ChevronDown','sm'),'cal-source'+(text?' cal-caution':''))+
  '<div class="cal-sync">'+btn('calChanges',icon('History','sm')+'<span class="cal-changes-title">Изменения</span>'+
  (cal.unread?' <span class="badge">'+esc(cal.unread)+'</span>':''),'textlink','','Изменения расписания')+'</div></div>'
}

function duration(mins){
 const n=Math.round(mins)
 if(mins>0&&mins<1)return '&lt; 1 мин'
 return [n>=60?Math.floor(n/60)+' ч':'',n%60||!n?n%60+' мин':''].filter(Boolean).join(' ')
}
function elapsed(r,records,ms){
 const list=r.groupId?records.filter(x=>x.kind==='work'&&x.groupId===r.groupId).sort((a,b)=>a.start.localeCompare(b.start)):[r]
 // Manual edits can make two segments of one timer overlap.
 let limit=-Infinity,total=0
 for(const x of list){
  const end=x.end?Date.parse(x.end):ms
  total+=Math.max(0,end-Math.max(limit,Date.parse(x.start)))
  limit=Math.max(limit,end)
 }
 const s=Math.floor(total/1000)
 return pad(Math.floor(s/3600))+':'+pad(Math.floor(s/60)%60)+':'+pad(s%60)
}
function counter(r,records,ms){
 return '<time data-timer="'+esc(r.id)+'">'+elapsed(r,records,ms)+'</time>'
}
function timers(records){
 return records.filter(r=>r.kind==='work'&&!r.end).map(r=>'<div class="cal-running">'+
  icon('Timer')+btn('calEdit',esc(r.title),'cal-run-name',r.id,'Открыть дело · '+r.title)+
  counter(r,records,Date.now())+ib('calStop','Square','Остановить · '+r.title,r.id)+'</div>').join('')
}
export function updateCalendarClocks(app,ui){
 const nodes=app.querySelectorAll('[data-timer]')
 if(!nodes.length)return
 const records=ui.calendar?.records||[],ms=Date.now(),clocks=new Map()
 for(const r of records)if(r.kind==='work'&&!r.end)clocks.set(r.id,elapsed(r,records,ms))
 for(const node of nodes){
  const value=clocks.get(node.dataset.timer)
  if(value&&node.textContent!==value)node.textContent=value
 }
}
function breakdown(items,group,state){
 const tasks=new Map(state.tasks.filter(t=>t.owner==='me').map(t=>[t.id,t]))
 const projects=new Map((state.projects||[]).map(p=>[p.id,p]))
 const activities=new Map((state.activities||[]).map(a=>[a.id,a]))
 const totals=new Map()
 for(const {record:r,minutes} of items){
  const task=tasks.get(r.taskId),projectId=r.projectId||projectOf(task),project=projects.get(projectId)
  const place=placementOf(task)
  const activityId=r.activityId||project?.activityId||(place.startsWith('a:')?place.slice(2):'')
  const [id,title]=group==='task'?[task?.id,task?.title]:group==='project'?[projectId,project?.title]:
   group==='activity'?[activityId,activities.get(activityId)?.title]:[r.id,r.title]
  if(!totals.has(id||''))totals.set(id||'',{id,title:title||(id?'Связь недоступна':'Без привязки'),minutes:0})
  totals.get(id||'').minutes+=minutes
 }
 return [...totals.values()].sort((a,b)=>b.minutes-a.minutes)
}
function statistics(records,state,cal,start,end,zone){
 const {busy,total,items}=calendarStats(records,start,end,zone)
 const group=Object.hasOwn(groups,cal.group)?cal.group:'item'
 const bars=breakdown(items,group,state).map(s=>{
  const body='<span>'+esc(s.title)+'</span><b>'+duration(s.minutes)+'</b>'+
   '<i style="--part:'+Math.min(100,s.minutes/total*100)+'%"></i>'
  return group==='item'?btn('calEdit',body,'cal-bar',s.id,'Изменить время · '+s.title):
   '<div class="cal-bar">'+body+'</div>'
 }).join('')
 const now=Date.now(),near=nearDates(start,end)
 const intervals=calendarIntervals(records).filter(r=>{
  const a=Date.parse(r.start),b=r.end?Date.parse(r.end)-1:now
  return near(a,b)&&dueDay(zoned(a,zone))<=end&&dueDay(zoned(b,zone))>=start
 }).sort((a,b)=>b.start.localeCompare(a.start))
 const history=intervals.length?'<details class="cal-history" data-preserve="intervals"><summary>Интервалы · '+intervals.length+
  icon('ChevronDown','sm')+'</summary>'+intervals.map(r=>{
   const {a,b,from,to}=intervalLabels(r.start,r.end||now,zone)
   const until=r.end?(dueDay(a)===dueDay(b)?'':short(dueDay(b))+' · ')+to:'сейчас'
   const when=short(dueDay(a))+' · '+(r.end?from:dueTime(a))+' – '+until
   return btn('calEdit','<span>'+esc(r.title)+'<small>'+esc(when)+'</small></span>'+icon('Pencil','sm'),'cal-work-row',r.id)
  }).join('')+'</details>':''
 return '<section class="panel cal-stats"><div class="cal-list-title"><h3>Учёт времени</h3></div>'+
  '<div class="cal-scope">Включая запланированные дела</div>'+
  '<div class="cal-total"><span>Занятость<b>'+duration(busy)+'</b></span>'+
  '<span>Сумма по делам<b>'+duration(total)+'</b></span></div>'+
  (bars?switcher('calGroup',groups,group,'Группировка времени')+'<div class="cal-bars">'+bars+'</div>':
   '<p>За этот период нет записей времени.</p>')+history+'</section>'
}
export function calendarPage(state,ui){
 const cal=ui.calendar||{},mode=Object.hasOwn(modes,cal.mode)?cal.mode:'week'
 const date=selection(ui,state),now=today(state.settings),time=clockTime(state.settings)
 const zone=state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone
 const {start,end,title}=period(date,mode)
 const firstDay=mode==='month'?monday(start):start,lastDay=mode==='month'?offset(end,6-index(end)):end
 const conflicts=new Set((cal.conflicts||[]).map(c=>c.id))
 const records=availableRecords(cal)
 const byDate=agenda(state,{...cal,records},firstDay,lastDay)
 const content=mode==='month'?monthGrid(firstDay,lastDay,date,now,byDate):
  timeline(start,end,date,now,time,byDate)
 const legend=['lesson','plan','task'].map(k=>'<span class="cal-'+k+'"><i></i>'+(k==='task'?'Срок':typeName[k])+'</span>').join('')
 const running=timers(records)
 return '<div class="cal-page cal-'+mode+'" data-period="'+mode+'-'+start+'">'+
  (running?'<section class="cal-live" aria-label="Запущенные таймеры">'+running+'</section>':'')+
  tools(date,mode,title,now,cal.preferredDay,syncInfo(cal,zone,ui.live===false))+
  (cal.error?'<div class="warning" role="alert">'+esc(cal.error)+'</div>':'')+
  (conflicts.size?btn('calConflicts',icon('TriangleAlert')+'Конфликты календаря · '+conflicts.size+' · Выбрать версии','cal-warning'):'')+
  (mode==='week'?'<div class="cal-dates cal-week-strip" role="group" aria-label="Открыть день недели">'+
   weekDates(date,now,start,byDate,'calWeekDate')+'</div>':'')+
  '<div class="cal-layout"><section class="cal-board"><div class="cal-key">'+legend+'<span>'+esc(zone)+'</span></div>'+
  content+'</section><div class="cal-side">'+
  (mode==='month'?'':miniMonth(date,now,cal.preferredDay))+
  rowsForDay(byDate.get(date)||[],date,ui.booting||cal.loading?'Загрузка календаря…':cal.error?'Календарь недоступен':'Нет записей')+statistics(records,state,cal,start,end,zone)+
  '</div></div></div>'
}

// The host replaces the app tree when service health or Disk data changes.
// Restore only context within this page, leaving focus in open dialogs alone.
export function beforeCalendarRender(app){
 const page=app.querySelector('.cal-page,.cal-home')
 if(!page)return null
 const pane=page.querySelector('.cal-scroll')
 const active=page.contains(document.activeElement)?document.activeElement:null
 return {mode:page.dataset.period,top:pane?.scrollTop,left:pane?.scrollLeft,
  sky:page.querySelector('.cal-sky')?.dataset.sky,
  timers:page.querySelector('.cal-live')?.scrollTop,
  date:page.querySelector('.cal-dates [aria-pressed=true]')?.dataset.value,
  dateOffset:page.querySelector('.cal-dates')?.scrollLeft,
  bars:page.querySelector('.cal-bars')?.scrollTop,
  allDay:[...page.querySelectorAll('.cal-all')].map(el=>el.scrollTop),
  opened:[...page.querySelectorAll('details[open]')].map(d=>d.dataset.preserve),
  focus:active&&{action:active.dataset.act,value:active.dataset.value,id:active.id,
   inPane:!!pane?.contains(active),inTimers:!!active.closest('.cal-live'),
   summary:active.matches('summary')?active.parentElement.dataset.preserve:null}}
}
export function afterCalendarRender(app,previous,revealId){
 const page=app.querySelector('.cal-page,.cal-home')
 if(!page)return
 const live=page.querySelector('.cal-live')
 if(live&&previous?.timers)live.scrollTop=previous.timers
 const sky=page.querySelector('.cal-sky')
 if(sky&&previous?.sky&&sky.dataset.sky!==previous.sky)sky.dataset.previous=previous.sky
 const days=page.querySelector('.cal-dates')
 if(days&&previous?.dateOffset)days.scrollLeft=previous.dateOffset
 if(days&&previous?.focus?.action==='calPick'){
  const next=days.querySelector('[aria-pressed=true]')
  if(next&&next.dataset.value!==previous.date)page.classList.add('cal-picked')
 }
 if(previous&&previous.mode===page.dataset.period){
  const bars=page.querySelector('.cal-bars')
  if(bars&&previous.bars)bars.scrollTop=previous.bars
  page.querySelectorAll('.cal-all').forEach((el,i)=>{el.scrollTop=previous.allDay[i]??0})
 }
 const pane=page.querySelector('.cal-scroll')
 if(pane){
  const same=previous?.mode===page.dataset.period
  const current=page.querySelector('.cal-column.chosen')
  pane.scrollTop=same?previous.top:page.querySelector('.cal-body').offsetHeight*Number(pane.dataset.anchor)/1440
  const gutter=page.querySelector('.cal-axis').offsetWidth
  if(same)pane.scrollLeft=previous.left
  else if(current){
   // Open the week at a full day boundary. Neighbouring days can have
   // different widths when several events overlap in one column.
   const available=pane.clientWidth-gutter
   const center=Math.min(current.offsetLeft-Math.max(0,(available-current.offsetWidth)/2),pane.scrollWidth-available)
   let first=current
   for(const column of page.querySelectorAll('.cal-column')){
    if(current.offsetLeft+current.offsetWidth-column.offsetLeft<=available&&
     Math.abs(column.offsetLeft-center)<Math.abs(first.offsetLeft-center))first=column
   }
   pane.scrollLeft=first.offsetLeft-gutter
  }
  // A new entry may be hours away from the viewport. Reveal its start
  // once without scrolling the surrounding page or following every tick.
  const entry=revealId&&[...pane.querySelectorAll('.cal-block[data-act=calEdit]')].find(el=>el.dataset.value===revealId)
  if(entry){
   const rect=entry.getBoundingClientRect(),view=pane.getBoundingClientRect()
   const head=pane.querySelector('.cal-head')?.offsetHeight||0
   const y=rect.top-view.top,x=rect.left-view.left
   if(y<head||y+Math.min(44,rect.height)>pane.clientHeight)pane.scrollTop+=y-head-60
   if(x<gutter||x+rect.width>pane.clientWidth)pane.scrollLeft+=x-gutter-Math.max(0,(pane.clientWidth-gutter-rect.width)/2)
  }
 }
 if(!previous)return
 for(const d of page.querySelectorAll('details'))if(previous.opened.includes(d.dataset.preserve))d.open=true
 const focus=previous.focus
 if(focus){
  const target=[...page.querySelectorAll('button,input,summary')].find(el=>focus.id?el.id===focus.id:
   focus.summary?el.matches('summary')&&el.parentElement.dataset.preserve===focus.summary:
    !!pane?.contains(el)===focus.inPane&&!!el.closest('.cal-live')===focus.inTimers&&
    el.dataset.act===focus.action&&el.dataset.value===focus.value)
  if(target)target.focus({preventScroll:true})
  else if(focus.action==='calDay'||focus.action==='calWeekDate')page.querySelector('[data-act=calMode][aria-pressed=true]')?.focus()
 }
}
