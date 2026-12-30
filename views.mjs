import {navigation,pageHeader} from './navigation.mjs'
import {dateKey} from './lib/local.mjs'
import {completionKey,dotFilter} from './lib/assignment-notices.mjs'
import {clockTime,pastDue} from './lib/schedule.mjs'
import {placementOf} from './lib/relations.mjs'
import {scopeName} from './lib/planning.mjs'
import {planning,taskRow,workList} from './planning.mjs'
import {rentalStatus} from './clore.mjs'
import {rentalPage,servicePage,serviceIssues,staleReport,statusCards} from './service.mjs'
import {noteTile,notesPage} from './notes.mjs'
import {calendarHome,calendarPage,calendarHeading} from './calendar.mjs'
import {homeTiles,selectionPage,proposalRow} from './home.mjs'
import {plural,tileTitle} from './components.mjs'
import {esc,icon,btn,ib,link,statuses,assignmentStatuses,agents,sections,dateTime,empty,open,ordered,isAttention,dateInZone,today,dueText,tabs,title,badge} from './components.mjs'
export * from './components.mjs'
export {taskRow} from './planning.mjs'
export {staleReport}

export const eventTitle=(e,task)=>agents[task?.owner]&&e.kind==='task'?e.title.replace(/^Задача · /,'Поручение · '):e.title
export function events(items,state,compact=false){
 const day=compact?today(state.settings):null
 return items.map(e=>{
  const task=state.tasks.find(t=>t.id===e.taskId)
  const agent=agents[task?.owner]
  const status=e.changes?.status
  const kind=task?.status==='waiting'?'wait':(status||task?.status)==='done'?'done':'doing'
  const time=compact?new Date(e.at).toLocaleString('ru',{timeZone:state.settings.timeZone||undefined,...(dateInZone(e.at,state.settings)===day?{hour:'2-digit',minute:'2-digit'}:{day:'numeric',month:'short'})}):dateTime(e.at)
  const subject=(e.author==='dot'?'dot':e.author==='chatgpt'?'ChatGPT':'Владелец')+(task&&['event','report'].includes(e.kind)?' · '+task.title:'')
  const label=eventTitle(e,task)
  const [symbol,style]=e.kind==='project'?['FolderOpen','folder']:agent?['Bot','agent']:task?['SquareCheckBig','personal']:['Activity','doing']
  if(compact)return btn('event','<span class="round '+style+'">'+icon(symbol,'sm')+'</span><strong>'+esc(label)+'</strong><small>'+esc(time)+'</small>','event recent',e.id)
  return btn('event','<span class="round '+kind+'">'+icon(({wait:'MessagesSquare',done:'CheckCheck',doing:'Activity'})[kind],'sm')+'</span><span class="eventbody"><strong>'+esc(label)+'</strong><small>'+esc(time)+' · '+esc(subject)+'</small>'+
   (e.notes?'<span class="excerpt">'+esc(e.notes)+'</span>':'')+'</span>','event',e.id)
 }).join('')||empty('Пока нет событий','Activity')
}
const dotRecord=(state,kind,id)=>kind==='task'&&state.tasks.some(t=>t.id===id&&t.owner==='dot')
export const isDotConflict=(state,c)=>dotRecord(state,c.kind,c.recordId)
// The category remains recognisable in history after its original cause ends.
const noticeCategories={
 summary:['Календарь','CalendarDays','violet'],schedule:['Календарь','CalendarDays','violet'],
 calendar:['Календарь','TriangleAlert','amber'],deadline:['Задачи','Clock3','red'],
 error:['Задачи','CircleAlert','red'],link:['Планирование','Link2','amber'],
 conflict:['Планирование','GitBranch','amber'],question:['Поручения dot','MessagesSquare','amber'],
 completion:['Поручения dot','CircleCheck','green'],offer:['Поручения dot','Bot','blue'],
 exchange:['Поручения dot','CircleAlert','red'],funds:['Аренда сервера','Wallet','amber'],
 term:['Аренда сервера','Clock3','red'],monitor:['Аренда сервера','Server','amber'],
 rental:['Аренда сервера','Server','amber'],backup:['Сервис','Database','amber'],
 copies:['Сервис','Database','amber'],push:['Сервис','BellOff','amber'],report:['Сервис','HeartPulse','amber']
}
export function noticeCategory(row){
 const [name,symbol,tone]=Object.hasOwn(noticeCategories,row.group)?noticeCategories[row.group]:['Сервис','CircleAlert','red']
 const today=row.group==='deadline'&&row.kind==='doing'
 return {name,tone:today?'blue':tone,symbol:today?'CalendarDays':symbol}
}
const signal=(group,cause,action,value,title,symbol='TriangleAlert',detail='')=>({
 group,key:JSON.stringify([group,cause]),action,value,title,symbol,detail
})
export function scheduleNotice(change){
 return {...signal('schedule',change.id,'calChanges',change.id,'Изменения расписания ПсковГУ','CalendarDays'),
  get detail(){
   return dateTime(change.at)+' · '+change.items.length+' '+plural(change.items.length,['изменение','изменения','изменений'])
  }}
}
export function taskNotice(t,day,time){
 const [group,kind,reason,symbol]=t.owner==='dot'?
  (t.status==='done'?['completion','done','dot выполнил поручение','CheckCheck']:['question','wait','dot ждёт вашего ответа','MessagesSquare']):
  t.status==='error'?['error','late','Ошибка','CircleAlert']:pastDue(t.due,day,time)?
   ['deadline','late','Срок истёк','Clock3']:['deadline','doing','Срок сегодня','CalendarDays']
 // A title or a project edit never resets a read status. A new deadline,
 // the transition from today to overdue, or a new status version does.
 const version=group==='deadline'?[t.id,t.due,t._versions?.due,kind]:completionKey(t)
 const action=t.owner==='dot'?'editTask':'planDetail'
 return {...signal(group,version,action,action==='editTask'?t.id:'task/'+t.id,t.title,symbol),kind,record:t.id,task:t,
  get detail(){return group==='deadline'&&kind==='late'?reason+' · '+dueText(t.due,day).toLowerCase():reason}}
}
export function attention(state,ui,full=false){
 const day=today(state.settings),time=clockTime(state.settings)
 const notifyDot=dotFilter(state,ui.health?.dotDoneSince||ui.dotDoneSince)
 const items=state.tasks.filter(t=>t.owner==='dot'?notifyDot(t):isAttention(t,day,time))
 const warnings=state.conflicts.filter(c=>!isDotConflict(state,c)).map(c=>
  signal('conflict',c.id,'conflict',c.id,'Выбрать версию поля'))
 const cal=ui.calendar
 let summaries=[]
 if(cal?.unread&&cal.recordsReady!==false){
  const read=new Set(cal.records?.filter(r=>r.kind==='read').map(r=>r.sourceId))
  summaries=(cal.changes||[]).filter(c=>!read.has(c.id)).map(scheduleNotice)
  const changes=summaries.filter(r=>!ui.noticeRead?.has(r.key))
  if(changes.length||!cal.changes)warnings.push({
   ...signal('summary',changes.map(c=>c.value),'calChanges','','Изменения расписания ПсковГУ · '+(changes.length||cal.unread),'CalendarDays'),
   changes
  })
 }
 if(cal?.conflicts?.length)warnings.push(signal('calendar',cal.conflicts.map(c=>[c.id,c.versions]).sort(),
  'calConflicts','','Выбрать версию записи календаря'))
 for(const issue of state.issues||[]){
  if(dotRecord(state,issue.kind,issue.id))continue
  const target=['task','project','milestone'].includes(issue.kind)
  const record=state[issue.kind+'s']?.find(t=>t.id===issue.id)
  // The public journal projection can contain multiple distinct issues for
  // one card and omits their internal issue codes.
  const link=[issue.kind,issue.id,issue.code||issue.message,issue.target,record?.placement,record?.parentId,
   record?.afterIds,record?.projectId,record?.activityId,record?.projectIds,record?.taskId]
  warnings.push(signal('link',link,target?'planDetail':'go',target?issue.kind+'/'+issue.id:'log',(record?.title||'Связи')+' · '+issue.message))
 }
 if(ui.dot?.pending?.length)warnings.push(signal('offer',ui.dot.pending.map(p=>p.key).sort(),'go','log',
  'Личные задачи от dot на подтверждении — '+ui.dot.pending.length,'CircleCheck'))
 if(ui.dot?.failed||ui.dot?.errors?.length)warnings.push(signal('exchange',[!!ui.dot.failed,ui.dot.errors?.map(e=>[e.key,e.message])],
  'go','log','Проверить обмен с dot','CircleAlert'))
 const rental=rentalStatus(ui.health),clore=ui.health?.clore
 if(staleReport(ui.health))warnings.push(signal('report',[ui.health.id,ui.health.lastRunAt||ui.health.registeredAt],
  'go','service','Нет свежего отчёта исполнителя'+(rental?' · данные Clore.ai устарели':''),'Clock3'))
 else if(rental)for(const reason of rental.alerts){
  const group=/^Средств /.test(reason)?'funds':/^(До конца периода|Проверьте продление)/.test(reason)?'term':
   clore.error||!rental.orderId||reason.startsWith('Запас средств неизвестен')?'monitor':'rental'
  warnings.push(signal(group,[ui.health.id,clore.orderId,reason,group==='term'?clore.endAt:null],
   'go','rental','Clore.ai · '+reason))
 }
 const issues=serviceIssues(ui)
 if(ui.failed||issues.worker)warnings.push(signal('service',[ui.failed,ui.health?.id,issues.worker],'go','service','Ошибка сервиса','CircleAlert'))
 if(issues.copies)warnings.push(signal(ui.manualBackupError||ui.backupError||ui.backupWarnings?'copies':'backup',
  [issues.backup,ui.manualBackupError||'',!!ui.backupError,ui.backupWarnings||0],
  'serviceTab','backups','Проверьте резервные копии','CircleAlert'))
 if(ui.pushError)warnings.push(signal('push',ui.pushError,'serviceTab','settings','Проверьте push-уведомления','CircleAlert'))
 const tasks=items.map(t=>taskNotice(t,day,time))
 const unread=row=>!ui.noticeRead?.has(row.key)&&!(row.group==='completion'&&ui.dotRead?.has(completionKey(row.task)))
 const visible=ui.noticeLoading?[]:warnings.filter(unread),pending=ui.noticeLoading?[]:tasks.filter(unread)
 let sorted
 const checking=ui.booting||ui.noticeLoading||cal?.loading&&(!cal.scheduleReady||!cal.recordsReady)
 const partial=ui.noticeError||cal?.recordsError||cal?.scheduleError
 return {n:visible.length+pending.length,rental,checking,partial,all:[...warnings.filter(r=>!r.changes),...summaries,...tasks],
  get rows(){
   if(!sorted){
    const byTask=new Map(pending.map(r=>[r.task,r]))
    sorted=visible.concat(ordered([...byTask.keys()]).map(t=>byTask.get(t)))
   }
   return sorted
  },
  get html(){
   let previous
   const rows=this.rows.slice(0,full?Infinity:2)
   return rows.map((r,i)=>{
    const project=full&&r.task&&placementOf(r.task)?scopeName(state,placementOf(r.task)):''
    const detail=r.detail
    const {name,tone,symbol}=noticeCategory(r)
    const heading=full&&previous!==name?'<h3 class="notice-category">'+name+'</h3>':''
    previous=name
    const content='<span class="round">'+icon(symbol)+'</span><span class="eventbody"><strong title="'+esc(r.title)+'">'+esc(r.title)+'</strong>'+
     (detail?'<small class="notice-detail">'+esc(detail)+'</small>':'')+
     (project?'<small class="notice-project">'+icon('Folder','sm')+'<span>'+esc(project)+'</span></small>':'')+'</span>'
    return heading+'<div class="notice-row notice-'+tone+'">'+btn(r.action,content,'notice notice-open',r.value)+
     ib('noticeRead','CheckCheck','Пометить как прочитанное · '+r.title,String(i),'regular notice-read')+'</div>'
   }).join('')||empty(checking?'Проверяем уведомления…':partial?'Часть данных недоступна':'Нет непрочитанных уведомлений',
    checking?'Clock3':partial?'CircleAlert':'CheckCheck')
  }
 }
}
function home(state,ui,alerts){
 const important=alerts.n?plural(alerts.n,['уведомление','уведомления','уведомлений']):
  alerts.checking?'Проверяем…':alerts.partial?'Неполные данные':'Всё в порядке'
 const headline=alerts.n?'Требует внимания':'Уведомления'
 const recent=state.events.slice(0,5)
 return '<div class="bento"><div class="home-day">'+calendarHome(state,ui)+
  '<div class="home-destinations">'+homeTiles(state,ui)+noteTile(ui)+'</div></div>'+
  '<div class="home-feed">'+
  btn('alerts',icon('Bell')+'<span class="tile-title">'+headline+'</span>'+
   '<span class="figure"><b>'+alerts.n+'</b><span>'+important+'</span></span>'+icon('ChevronRight','sm'),'tile attention'+(alerts.n?' raised':''))+
  '<section class="tile activity">'+title('Последние события',btn('allEvents','Все'+icon('ArrowRight','sm'),'textlink','','Вся история'))+
  (recent.length?events(recent,state,true):empty('Здесь появятся первые изменения','History'))+'</section></div>'+
  statusCards(state,ui,alerts.rental,tileTitle)+'</div>'
}
function exchangePanel(ui){
 if(!ui.live)return ''
 const data=ui.dot||{}
 const info=data.failed?'Обмен не завершён. Повторите синхронизацию.':data.at?'Папка dot проверена в '+dateTime(data.at).slice(-5):'Проверка папки dot…'
 const pending=data.failed?'':(data.pending||[]).map(proposalRow).join('')
 const errors=data.failed?[]:data.errors||[]
 return '<section class="exchange"><div class="exchange-head">'+icon('Cloud','sm')+'Яндекс Диск <span class="'+(data.failed?'late':'')+'">'+esc(info)+'</span>'+
  ib('refresh','RefreshCw','Обновить записи dot')+'</div>'+
  (pending?'<h3>Личные задачи на подтверждении</h3>'+pending:'')+
  (errors.length?'<details><summary>Не приняты записи dot — '+errors.length+'</summary>'+
    errors.map(e=>'<p><b>'+esc(e.key)+'</b> · '+esc(e.message)+'</p>').join('')+'</details>':'')+'</section>'
}
function logPage(state,ui){
 const agentId=ui.agent||'dot',agent=agents[agentId]
 const assignments=state.tasks.filter(t=>t.owner===agentId)
 const byId=new Map(assignments.map(t=>[t.id,t]))
 const fixes=state.conflicts.filter(c=>c.kind==='task'&&byId.has(c.recordId)).map(c=>
  btn('conflict',icon('GitBranch')+'Выбрать версию · '+esc(byId.get(c.recordId).title),'notice',c.id))
 for(const issue of state.issues||[])if(issue.kind==='task'&&byId.has(issue.id)){
  fixes.push(btn('editTask',icon('GitBranch')+esc(byId.get(issue.id).title+' · '+issue.message),'notice',issue.id))
 }
 const active=assignments.filter(open)
 const waiting=active.filter(t=>t.status==='waiting').length
 const journal=ui.log==='journal'
 const toolbar=(control='')=>'<div class="agent-bar">'+tabs('log',{assignments:'Поручения',journal:'Журнал'},journal?'journal':'assignments')+
  control+btn('addAssignment',icon('Plus')+'Новое поручение','outline',agentId)+'</div>'
 let contents
 if(journal){
  const ids=new Set(assignments.map(t=>t.id))
  const items=state.events.filter(e=>e.taskId?ids.has(e.taskId):e.kind==='event'&&!e.projectId&&(e.author===agentId||e.author==='me'))
  const limit=ui.limit||60
  contents=toolbar()+'<div class="agent-journal">'+events(items.slice(0,limit),state)+(items.length>limit?btn('more','Показать ещё','more'):'')+'</div>'
 }else contents=workList(state,ui,toolbar)
 const roster=Object.keys(agents).length>1?'<div class="agent-roster">'+Object.entries(agents).map(([key,profile])=>
  btn('agent',esc(profile.name),key===agentId?'current':'',key)).join('')+'</div>':''
 return roster+'<section class="panel log"><div class="agent-heading"><h2>'+icon('Bot','lg')+esc(agent.name)+'</h2>'+
  '<div class="agent-stats"><span>Открыто поручений <b>'+active.length+'</b></span><span>Ждут ответа <b>'+waiting+'</b></span></div>'+
  btn('agentHelp',icon('CircleHelp')+'Как работает '+esc(agent.name),'textlink',agentId)+'</div>'+
  exchangePanel(ui)+fixes.join('')+contents+'</section>'
}
export function dashboard(state,ui,{mainOnly=false,alerts}={}){
 if(ui.recovery)return '<main class="recovery"><header><h1>Состояние сервиса</h1></header><div class="warning">'+esc(ui.failed)+
 btn('refresh','Повторить','textlink')+btn('connect','Войти заново','textlink')+'</div><article>'+servicePage(state,ui)+'</article></main>'
 alerts??=attention(state,ui)
 const page=ui.page
 const action=({home:['create','Создать'],calendar:['calNew','Добавить дело'],plan:['create','Создать'],notes:['noteNew','Новая заметка'],finance:['financeRefresh','Обновить'],log:['addEvent','Добавить запись']})[page]||['refresh','Обновить']
 const content=ui.homeSelection?selectionPage(state,ui):
  ({home,calendar:calendarPage,plan:planning,notes:notesPage,finance:()=>'<div id="finance"></div>',log:logPage,service:servicePage,rental:rentalPage})[page](state,ui,alerts)
 const body=pageHeader(ui,action,alerts,page==='home'?calendarHeading(state,ui):null)+
 (ui.failed?'<div class="warning">'+esc(ui.failed)+btn('refresh','Повторить','textlink')+(ui.live?btn('connect','Войти заново','textlink'):'')+'</div>':'')+
 '<article>'+content+'</article>'
 return mainOnly?body:navigation(ui)+'<main>'+body+'</main>'
}
