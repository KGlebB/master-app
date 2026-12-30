import {navigation} from './navigation.mjs'
import {todayRows} from './calendar.mjs'
import {esc,today,sections,dateTime,btn,icon} from './components.mjs'
import {readHome,saveHome} from './lib/remembered-session.mjs'

const localZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone
export function homeSnapshot(state,cal,savedAt=Date.now()){
 const timeZone=state.settings.timeZone||''
 const rows=todayRows(state,cal).slice(0,12).map(({kind,when,record,flag,at})=>({
  kind,when,flag,at,title:record.title||'Дело',room:kind==='lesson'?record.room||'':''
 }))
 return {v:1,day:today(state.settings),timeZone,deviceZone:localZone(),savedAt,rows}
}
export function validHome(copy){
 return copy?.v===1&&Number.isFinite(copy.savedAt)&&copy.savedAt<=Date.now()&&
  copy.deviceZone===localZone()&&copy.day===today(copy)&&Array.isArray(copy.rows)
}
function showRows(rows){
 return rows.map(r=>{
  const [kind,mark]=r.kind==='lesson'?['lesson','GraduationCap']:r.kind==='task'?['task','Flag']:['plan','CalendarDays']
  return '<li class="preview-row cal-'+kind+'">'+icon(mark,'sm')+'<b>'+esc(r.when)+'</b><span>'+
   (r.room?'<strong>'+esc(r.room)+'</strong> ':'')+esc(r.title)+(r.flag?' · '+esc(r.flag):'')+'</span></li>'
 }).join('')
}
function status(text,failed=false,detail=''){
 return '<div class="preview-status'+(failed?' failed':'')+'" role="status"><span>'+
  icon(failed?'CloudOff':'RefreshCw')+'</span><div><b>'+text+'</b>'+detail+'</div></div>'
}
export function startup(app,ui){
 let local,backup,previous,active=false
 const enabled=new URLSearchParams(location.search).get('cache')!=='off'
 const latest=()=>[local,backup].filter(validHome).sort((a,b)=>b.savedAt-a.savedAt)[0]
 function contents(){
  if(!ui.live)return status('Проверяем вход в Яндекс Диск…')
  const copy=latest(),cal=ui.calendar
  const ready=active&&!!cal.scheduleReady&&!cal.scheduleError
  const fresh=(ready||cal.recordsReady)?homeSnapshot({tasks:[],settings:copy||{}},cal).rows:[]
  const rows=[...(copy?.rows||[]).filter(r=>r.kind==='task'||(r.kind==='lesson'?!ready:!cal.recordsReady)),...fresh]
   .sort((a,b)=>a.at-b.at)
  const label=copy?('Копия от '+dateTime(new Date(copy.savedAt).toISOString())+' · Только просмотр'):''
  return status(ui.recovery?'Не удалось сверить журнал.':'Сверяем задачи с Диском…',ui.recovery,
   copy?'<small data-preview="'+(copy===local?'local':'backup')+'">'+esc(label)+'</small>':'')+
   (rows.length?'<h2>Сегодня</h2><ul>'+showRows(rows)+'</ul>':'')+
   (cal.error?'<p>'+esc(cal.error)+'</p>':!ready?'<p>Загружаем расписание…</p>':'')+
   (ready&&!cal.lessons.length?'<p>В расписании нет загруженных занятий.</p>':'')+
   (ui.recovery?'':btn('logout',icon('LogOut','sm')+'Выйти','textlink'))
 }
 function draw(){
  if(!ui.booting||ui.ending||ui.independent)return
  const page=ui.nextPage||'home'
  if(app.dataset.preview!==page){
   app.dataset.preview=page
   app.innerHTML=navigation({...ui,page,live:true})+'<main><header><h1>'+esc(sections[page][0])+
    '</h1></header><article><section class="panel startup"></section></article></main>'
   app.querySelector('#sections footer')?.remove()
  }
  app.querySelector('.startup').innerHTML=contents()
 }
 function begin(id,check){
  active=true
  if(enabled&&id)readHome(id).then(async data=>{
   if(validHome(data)&&ui.booting&&await check()&&!ui.ending){local=data;draw()}
  }).catch(()=>{})
  draw()
 }
 function snapshot(state,at){
  if(!ui.booting||!enabled||ui.ending)return
  backup=homeSnapshot(state,{},Date.parse(at))
  draw()
 }
 function save(state){
  if(!ui.sessionId||!enabled||ui.recovery||ui.ending||ui.booting||ui.failed)return
  const cal=ui.calendar
  // A slow or unavailable calendar must not prevent a verified task cache.
  // Never advance the timestamp of an earlier, unverified schedule.
  const records=cal.recordsReady&&!cal.recordsError?cal.records:null
  const lessons=cal.scheduleReady&&!cal.scheduleError?cal.lessons:null
  const key=[state,records,lessons,today(state.settings)]
  if(previous&&key.every((v,i)=>v===previous[i]))return
  previous=key
  const copy=homeSnapshot(state,{records:records||[],lessons:lessons||[],conflicts:cal.conflicts})
  saveHome(ui.sessionId,copy).catch(()=>{previous=null})
 }
 function recover(){
  if(!latest()&&!ui.calendar?.lessons.length)return
  app.querySelector('main.recovery article')?.insertAdjacentHTML('afterbegin','<section class="panel startup">'+contents()+'</section>')
 }
 return {begin,draw,snapshot,save,recover}
}
