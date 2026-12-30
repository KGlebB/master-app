import {navigation,pageHeader} from './navigation.mjs'
import {dateKey} from './lib/local.mjs'
import {dotFilter,attentionKey} from './lib/assignment-notices.mjs'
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
export function attention(state,ui,full=false){
 const day=today(state.settings)
 const time=clockTime(state.settings)
 const notifyDot=dotFilter(state,ui.health?.dotDoneSince||ui.dotDoneSince,ui.dotRead)
 const items=state.tasks.filter(t=>(t.owner==='dot'?notifyDot(t):isAttention(t,day,time))&&!ui.dotRead?.has(attentionKey(t,day)))
 const warnings=state.conflicts.filter(c=>!isDotConflict(state,c)).map(c=>btn('conflict',icon('TriangleAlert')+'Выбрать версию поля','notice',c.id))
 if(ui.calendar?.unread)warnings.push(btn('calChanges',icon('CalendarDays')+'Изменения расписания ПсковГУ · '+ui.calendar.unread,'notice'))
 if(ui.calendar?.conflicts?.length)warnings.push(btn('calConflicts',icon('TriangleAlert')+'Выбрать версию записи календаря','notice'))
 for(const issue of state.issues||[]){
  if(dotRecord(state,issue.kind,issue.id))continue
  const target=({task:'editTask',project:'editProject',milestone:'editMilestone'})[issue.kind]
  const record=[...state.tasks,...state.projects,...state.milestones].find(t=>t.id===issue.id)
  warnings.push(btn(target||'go',icon('TriangleAlert')+esc((record?.title||'Связи')+' · '+issue.message),'notice',target?issue.id:'log'))
 }
 if(ui.dot?.pending?.length)warnings.push(btn('go',icon('CircleCheck')+'Личные задачи от dot на подтверждении — '+ui.dot.pending.length,'notice','log'))
 if(ui.dot?.failed||ui.dot?.errors?.length)warnings.push(btn('go',icon('CircleAlert')+'Проверить обмен с dot','notice','log'))
 const rental=rentalStatus(ui.health)
 if(staleReport(ui.health))warnings.push(btn('go',icon('Clock3')+'Нет свежего отчёта исполнителя'+(rental?' · данные Clore.ai устарели':''),'notice','service'))
 else if(rental)for(const reason of rental.alerts){
  warnings.push(btn('go',icon('TriangleAlert')+'<span>Clore.ai · '+esc(reason)+'</span>','notice rental-alert','rental'))
 }
 const issues=serviceIssues(ui)
 if(ui.failed||issues.worker)warnings.push(btn('go',icon('CircleAlert')+'Ошибка сервиса','notice','service'))
 if(issues.copies)warnings.push(btn('serviceTab',icon('CircleAlert')+'Проверьте резервные копии','notice','backups'))
 if(ui.pushError)warnings.push(btn('serviceTab',icon('CircleAlert')+'Проверьте push-уведомления','notice','settings'))
 function taskNotice(t){
  const [kind,reason,symbol]=t.owner==='dot'?
   (t.status==='done'?['done','dot выполнил поручение','CheckCheck']:['wait','dot ждёт вашего ответа','MessagesSquare']):
   t.status==='error'?['late','Ошибка','CircleAlert']:pastDue(t.due,day,time)?['late','Срок истёк · '+dueText(t.due,day).toLowerCase(),'Clock3']:['doing','Срок сегодня','CalendarDays']
  const projects=full&&placementOf(t)?esc(scopeName(state,placementOf(t))):''
  const notice=btn('editTask','<span class="round '+kind+'">'+icon(symbol)+'</span><span class="eventbody"><strong>'+esc(t.title)+'</strong><small class="'+kind+'">'+esc(reason)+'</small>'+(projects?'<small>'+projects+'</small>':'')+'</span>'+icon('ChevronRight','sm'),'notice',t.id)
  return '<div class="notice-row">'+notice+ib('markRead','Check','Пометить как прочитанное',t.id,'notice-read')+'</div>'
 }
 // The header and Home use the count. Sort and format rows only on demand.
 return {n:warnings.length+items.length,rental,get html(){
  const limit=full?Infinity:2
  const lines=warnings.slice(0,limit)
  const tasks=lines.length<limit?ordered(items).slice(0,limit-lines.length).map(taskNotice):[]
  return lines.concat(tasks).join('')||empty('Всё в порядке','CheckCheck')
 }}
}
function home(state,ui,alerts){
 const important=alerts.n?plural(alerts.n,['уведомление','уведомления','уведомлений']):'Всё в порядке'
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
export function dashboard(state,ui,{mainOnly=false}={}){
 if(ui.recovery)return '<main class="recovery"><header><h1>Состояние сервиса</h1></header><div class="warning">'+esc(ui.failed)+
 btn('refresh','Повторить','textlink')+btn('connect','Войти заново','textlink')+'</div><article>'+servicePage(state,ui)+'</article></main>'
 const alerts=attention(state,ui)
 const page=ui.page
 const action=({home:['create','Создать'],calendar:['calNew','Добавить дело'],plan:['create','Создать'],notes:['noteNew','Новая заметка'],finance:['financeRefresh','Обновить'],log:['addEvent','Добавить запись']})[page]||['refresh','Обновить']
 const content=ui.homeSelection?selectionPage(state,ui):
  ({home,calendar:calendarPage,plan:planning,notes:notesPage,finance:()=>'<div id="finance"></div>',log:logPage,service:servicePage,rental:rentalPage})[page](state,ui,alerts)
 const body=pageHeader(ui,action,alerts,page==='home'?calendarHeading(state,ui):null)+
 (ui.failed?'<div class="warning">'+esc(ui.failed)+btn('refresh','Повторить','textlink')+(ui.live?btn('connect','Войти заново','textlink'):'')+'</div>':'')+
 '<article>'+content+'</article>'
 return mainOnly?body:navigation(ui)+'<main>'+body+'</main>'
}
