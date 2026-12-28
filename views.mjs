import {dateKey} from './lib/local.mjs'
import {clockTime,pastDue} from './lib/schedule.mjs'
import {placementOf} from './lib/relations.mjs'
import {scopeName} from './lib/planning.mjs'
import {planning,taskRow,workList} from './planning.mjs'
import {rentalStatus,rentalTile,rentalPanel} from './clore.mjs'
import {resourceStatus,resourceTile,resourcePanel} from './resources.mjs'
import {calendarHome,calendarPage} from './calendar.mjs'
import {esc,icon,btn,ib,link,statuses,assignmentStatuses,agents,sections,dateTime,empty,open,ordered,isAttention,dateInZone,today,dueText,tabs,title,badge} from './components.mjs'
export * from './components.mjs'
export {taskRow} from './planning.mjs'

export const eventTitle=(e,task)=>agents[task?.owner]&&e.kind==='task'?e.title.replace(/^Задача · /,'Поручение · '):e.title
export function events(items,state,compact=false){
 const day=today(state.settings)
 return items.map(e=>{
  const task=state.tasks.find(t=>t.id===e.taskId)
  const agent=agents[task?.owner]
  const status=e.changes?.status
  const kind=task?.status==='waiting'?'wait':(status||task?.status)==='done'?'done':'doing'
  const when=dateTime(e.at)
  const time=compact?new Date(e.at).toLocaleString('ru',{timeZone:state.settings.timeZone||undefined,...(dateInZone(e.at,state.settings)===day?{hour:'2-digit',minute:'2-digit'}:{day:'numeric',month:'short'})}):when
  const subject=(e.author==='dot'?'dot':e.author==='chatgpt'?'ChatGPT':'Владелец')+(task&&['event','report'].includes(e.kind)?' · '+task.title:'')
  const label=eventTitle(e,task)
  const [symbol,style]=e.kind==='project'?['FolderOpen','folder']:agent?['Bot','agent']:task?['SquareCheckBig','personal']:['Activity','doing']
  if(compact)return btn('event','<span class="round '+style+'">'+icon(symbol,16)+'</span><strong>'+esc(label)+'</strong><small>'+esc(time)+'</small>','event recent',e.id)
  return btn('event','<span class="round '+kind+'">'+icon(({wait:'MessagesSquare',done:'CheckCheck',doing:'Activity'})[kind],16)+'</span><span class="eventbody"><strong>'+esc(label)+'</strong><small>'+esc(time)+' · '+esc(subject)+'</small>'+
   (e.notes?'<span class="excerpt">'+esc(e.notes)+'</span>':'')+'</span>','event',e.id)
 }).join('')||empty('Пока нет событий','Activity')
}
export function staleReport(health,now=Date.now()){
 if(!health?.assigned)return false
 const last=Date.parse(health.lastRunAt||health.registeredAt)
 return !Number.isFinite(last)||now-last>=3600000
}
export function attention(state,ui,full=false){
 const day=today(state.settings)
 const time=clockTime(state.settings)
 const items=ordered(state.tasks.filter(t=>isAttention(t,day,time)))
 const warnings=state.conflicts.map(c=>btn('conflict',icon('TriangleAlert')+'Выбрать версию поля','notice',c.id))
 if(ui.calendar?.unread)warnings.push(btn('calChanges',icon('CalendarDays')+'Изменения расписания ПсковГУ · '+ui.calendar.unread,'notice'))
 if(ui.calendar?.conflicts?.length)warnings.push(btn('calConflicts',icon('TriangleAlert')+'Выбрать версию записи календаря','notice'))
 for(const issue of state.issues||[]){
  const target=({task:'editTask',project:'editProject',milestone:'editMilestone'})[issue.kind]
  const record=[...state.tasks,...state.projects,...state.milestones].find(t=>t.id===issue.id)
  warnings.push(btn(target||'go',icon('TriangleAlert')+esc((record?.title||'Связи')+' · '+issue.message),'notice',target?issue.id:'log'))
 }
 if(ui.dot?.pending?.length)warnings.push(btn('go',icon('CircleCheck')+'Личные задачи от dot на подтверждении — '+ui.dot.pending.length,'notice','log'))
 if(ui.dot?.failed||ui.dot?.errors?.length)warnings.push(btn('go',icon('CircleAlert')+'Проверить обмен с dot','notice','log'))
 const rental=rentalStatus(ui.health)
 if(staleReport(ui.health))warnings.push(btn('go',icon('Clock3')+'Нет свежего отчёта исполнителя'+(rental?' · данные Clore.ai устарели':''),'notice','service'))
 else if(rental)for(const reason of rental.alerts){
  warnings.push(btn('go',icon('TriangleAlert')+'<span>Clore.ai · '+esc(reason)+'</span>','notice rental-alert','service'))
 }
 if(ui.failed||ui.health?.error||ui.manualBackupError||ui.backupError||ui.backupWarnings)warnings.push(btn('go',icon('CircleAlert')+'Ошибка сервиса','notice','service'))
 const lines=items.map(t=>{
  const [kind,reason,symbol]=t.status==='error'?['late','Ошибка','CircleAlert']:pastDue(t.due,day,time)?['late','Срок истёк · '+dueText(t.due,day).toLowerCase(),'Clock3']:t.status==='waiting'&&t.owner==='dot'?['wait','dot ждёт ответа','MessagesSquare']:['doing','Срок сегодня','CalendarDays']
  const projects=full&&placementOf(t)?esc(scopeName(state,placementOf(t))):''
  const prefix=agents[t.owner]&&t.status!=='waiting'?agents[t.owner].name+' · ':''
  return btn('editTask','<span class="round '+kind+'">'+icon(symbol,18)+'</span><span class="eventbody"><strong>'+esc(t.title)+'</strong><small class="'+kind+'">'+esc(prefix+reason)+'</small>'+(projects?'<small>'+projects+'</small>':'')+'</span>'+icon('ChevronRight',16),'notice',t.id)
 })
 const data=warnings.concat(lines)
 return {n:data.length,rental,html:data.slice(0,full?undefined:2).join('')||empty('Всё в порядке','CheckCheck')}
}
const plural=(n,forms)=>forms[n%100>=11&&n%100<=14?2:n%10===1?0:n%10>=2&&n%10<=4?1:2]
const tileTitle=label=>'<span class="tile-title">'+label+'<span class="jump">'+icon('ArrowUpRight',18)+'</span></span>'
function home(state,ui,alerts){
 const count=(items,f)=>items.filter(f).length
 const projects=count(state.projects,p=>!p.archived)
 const areas=count(state.activities||[],a=>!a.archived)
 const team=Object.values(agents)
 const tile=(key,n,caption,image)=>btn('go',tileTitle(sections[key][0])+
  '<span class="figure"><b>'+n+'</b><span>'+esc(caption)+'</span></span><img src="./assets/'+image+'.svg" alt="">','tile destination '+key,key)
 const health=ui.health||{}
 const report=health.error||staleReport(health)?'Проверить':health.lastRunAt?'Отчёт в '+dateTime(health.lastRunAt).slice(-5):health.assigned?'Ожидается':'Нет отчёта'
 const last=ui.read?dateTime(ui.read).slice(-5):'Нет данных'
 const serviceLine=(label,value,symbol,warn=false)=>'<span class="status-line'+(warn?' caution':'')+'">'+icon(symbol,16)+label+'<b>'+esc(value)+'</b></span>'
 const important=alerts.n?plural(alerts.n,['уведомление','уведомления','уведомлений']):'Всё в порядке'
 const headline=alerts.n?'Требует внимания':'Уведомления'
 const recent=state.events.slice(0,3)
 return '<div class="bento">'+calendarHome(state,ui)+
  btn('alerts',tileTitle(headline)+
   '<span class="figure"><b>'+alerts.n+'</b><span>'+important+'</span></span><img src="./assets/bell.svg" alt="">','tile destination attention'+(alerts.n?' raised':''))+
  tile('plan',projects,plural(projects,['активный проект','активных проекта','активных проектов'])+' · '+areas+' '+plural(areas,['направление','направления','направлений']),'folders')+
  tile('log',team.length,team.map(a=>a.name).join(', '),'orbit')+
  '<section class="tile activity">'+title('Последние события',btn('allEvents','Все'+icon('ArrowRight',15),'textlink','','Вся история'))+
  (recent.length?events(recent,state,true):empty('Здесь появятся первые изменения','History'))+'</section>'+
  btn('go',tileTitle('Состояние сервиса')+'<span class="service-lines">'+
   serviceLine('Хранилище',ui.live?'Яндекс Диск':'Демо-режим',ui.live?'Cloud':'Monitor')+
   serviceLine('Обновлено',ui.failed?'Ошибка':last,'RefreshCw',!!ui.failed)+
   serviceLine(alerts.rental?'Queue1407':'Фоновые операции',ui.live?report:'Недоступны','Activity',!!health.error||staleReport(health))+
  '</span>'+rentalTile(alerts.rental)+resourceTile(resourceStatus(health,state.settings)),'tile status-tile','service')+'</div>'
}
function exchangePanel(ui){
 if(!ui.live)return ''
 const data=ui.dot||{}
 const info=data.failed?'Обмен не завершён. Повторите синхронизацию.':data.at?'Папка dot проверена в '+dateTime(data.at).slice(-5):'Проверка папки dot…'
 const pending=(data.pending||[]).map(row=>'<div class="proposal"><span><strong>'+esc(row.title)+'</strong>'+
  (row.due?'<small>Срок — '+esc(row.due.replace('T',' '))+'</small>':'')+'</span>'+
  btn('approveDot','Добавить в задачи','primary',row.key)+btn('rejectDot','Отклонить','outline',row.key)+'</div>').join('')
 const errors=data.errors||[]
 return '<section class="exchange"><div class="exchange-head">'+icon('Cloud',17)+'Яндекс Диск <span class="'+(data.failed?'late':'')+'">'+esc(info)+'</span>'+
  ib('refresh','RefreshCw','Обновить записи dot')+'</div>'+
  (pending?'<h3>Личные задачи на подтверждении</h3>'+pending:'')+
  (errors.length?'<details><summary>Не приняты записи dot — '+errors.length+'</summary>'+
    errors.map(e=>'<p><b>'+esc(e.key)+'</b> · '+esc(e.message)+'</p>').join('')+'</details>':'')+'</section>'
}
function logPage(state,ui){
 const agentId=ui.agent||'dot',agent=agents[agentId]
 const assignments=state.tasks.filter(t=>t.owner===agentId)
 const active=assignments.filter(open)
 const waiting=active.filter(t=>t.status==='waiting').length
 const journal=ui.log==='journal'
 let contents
 if(journal){
  const ids=new Set(assignments.map(t=>t.id))
  const items=state.events.filter(e=>e.taskId?ids.has(e.taskId):e.kind==='event'&&!e.projectId&&(e.author===agentId||e.author==='me'))
  const limit=ui.limit||60
  contents=events(items.slice(0,limit),state)+(items.length>limit?btn('more','Показать ещё','more'):'')
 }else contents=workList(state,ui)
 const roster=Object.keys(agents).length>1?'<div class="agent-roster">'+Object.entries(agents).map(([key,profile])=>
  btn('agent',esc(profile.name),key===agentId?'current':'',key)).join('')+'</div>':''
 return roster+'<section class="panel log"><div class="agent-heading"><img alt="" src="./'+agent.image+'"><div><h2>'+esc(agent.name)+'</h2><span>Открыто поручений — '+active.length+' · Ждут ответа — '+waiting+'</span></div>'+
 btn('agentHelp',icon('CircleHelp',17)+'Как работает '+esc(agent.name),'textlink',agentId)+'</div>'+
 exchangePanel(ui)+
 '<div class="agent-bar">'+tabs('log',{assignments:'Поручения',journal:'Журнал'},journal?'journal':'assignments')+
 btn('addAssignment',icon('Plus',16)+'Новое поручение','outline',agentId)+'</div>'+contents+'</section>'
}
const keyVal=(a,v)=>'<div class="kv"><span>'+a+'</span><b>'+esc(v)+'</b></div>'
function service(state,ui,alerts){
 const h=ui.health||{},p=ui.push||{}
 const last=state.events.find(e=>e.author==='dot')
 const disk=ui.live
 const copies='<section class="panel">'+title('Резервные копии',icon('Database'))+
 '<p>'+(ui.backupError?'Список копий недоступен':ui.backups===null?'Проверка списка…':ui.backups.length?'Последняя копия от '+dateTime(ui.backups[0].createdAt):'Подтверждённых копий пока нет')+'</p>'+
 (ui.backupWarnings?'<p class="late">Пропущены повреждённые отметки копий — '+ui.backupWarnings+'.</p>':'')+
 (ui.manualBackupError?'<p class="late">'+esc(ui.manualBackupError)+'</p>':'')+
 (ui.recovery?'':btn('backup',icon('CloudUpload')+'Создать копию','outline'))+
 (ui.backups||[]).map(b=>btn('verify',icon('FileCheck2')+dateTime(b.createdAt)+icon('ChevronRight',15),'backupline',b.name,'Проверить копию от '+dateTime(b.createdAt))).join('')+
 ((ui.backups?.length===ui.backupLimit)?btn('older','Показать ещё','more'):'')+'</section>'
 if(ui.recovery)return '<div class="grid service"><section class="panel">'+title('Восстановление')+
 '<p>Запись в рабочий журнал приостановлена. Повторите чтение или выберите копию для проверки и восстановления в отдельную папку.</p>'+
 btn('logout','Выйти','outline')+'</section>'+copies+'</div>'
 return '<div class="grid service">'+rentalPanel(alerts.rental,state.settings)+resourcePanel(resourceStatus(h,state.settings))+
 '<section class="panel">'+title('Хранилище',ib('refresh','RefreshCw','Синхронизировать'))+
 '<p>'+(disk?'Папка приложения на Яндекс Диске.':'Демонстрационные данные этой вкладки. Здесь нельзя хранить личные записи.')+'</p>'+
 keyVal('Последнее чтение',dateTime(ui.read))+keyVal('Последняя запись в сеансе',dateTime(ui.write))+
 keyVal('Событие от dot',dateTime(last?.recordedAt))+
 keyVal('Часовой пояс',state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone)+
 '<div class="actions">'+(disk?btn('checkDisk','Проверить запись и чтение','outline')+btn('probe','Проверить синхронизацию','outline')+btn('logout','Выйти','outline'):btn('connect','Подключить Диск','primary'))+btn('zone','Часовой пояс','outline')+'</div>'+
 (disk?'<p>Быстрый вход сразу открывает Яндекс ID при новом запуске. Используйте на личном устройстве. Токен остаётся в памяти страницы. Кнопка «Выйти» отключает быстрый вход.</p>'+
 btn('quickLogin',ui.quickLogin?'Отключить быстрый вход':'Включить быстрый вход','outline'):'')+'</section>'+copies+
 (ui.recovery?'':'<section class="panel">'+title('Календарь',icon('CalendarDays'))+
 '<p>Расписание ПсковГУ, изменения и отдельные резервные копии календаря.</p>'+
 (h.calendarBackupAt?keyVal('Фоновая копия',dateTime(h.calendarBackupAt)):'')+'<div class="actions">'+
 btn('calOptions','Расписание','outline')+btn('calBackups','Копии календаря','outline')+'</div></section>')+
 '<section class="panel">'+title('Фоновые операции',icon('Activity'))+
 '<p>Копирование и рассылка выполняются на подключённом сервере.</p>'+
 (staleReport(h)?'<p class="late">Нет свежего отчёта. Проверьте, работает ли исполнитель. Данные сайта остаются на Диске.</p>':'')+
 (h.assigned?keyVal('Устройство','MasterApp '+String(h.id||'').slice(0,8)):'')+
 keyVal('Последний отчёт',dateTime(h.lastRunAt))+keyVal('Попытка копирования',dateTime(h.lastBackupAttemptAt))+keyVal('Последнее восстановление',dateTime(h.lastRestoreAt))+
 (disk?'<div class="actions">'+btn('pair','Подключить исполнителя','outline')+'</div>':'')+
 (h.error?'<p class="late">'+esc(h.error)+'</p>':'')+'</section>'+
 '<section class="panel">'+title('Push-уведомления',icon('Bell'))+'<p>Изменения расписания, сроки, вопросы dot и ошибки. Подробности доступны после входа.</p><p>'+
 (!disk?'Доступно после подключения Диска.':esc(p.reason||(p.supported?(p.enabled?'Включены на этом устройстве':'Выключены на этом устройстве'):'Проверка доступности…')))+'</p>'+
 (ui.pushError?'<p role="alert" class="late">'+esc(ui.pushError)+'</p>':'')+
 (ui.pushPending?'<p role="status">Ожидаем ответ браузера. Можно продолжить работу с задачами.</p>':
 disk&&p.supported?btn('push',p.enabled?'Отключить':'Включить','outline'):'')+'</section></div>'
}
export function dashboard(state,ui){
 if(ui.recovery)return '<main class="recovery"><header><h1>Состояние сервиса</h1></header><div class="warning">'+esc(ui.failed)+
 btn('refresh','Повторить','textlink')+btn('connect','Войти заново','textlink')+'</div><article>'+service(state,ui)+'</article></main>'
 const alerts=attention(state,ui)
 const page=ui.page
 const action=({home:['create','Создать'],calendar:['calNew','Добавить дело'],plan:['create','Создать'],log:['addEvent','Добавить запись'],service:['refresh','Обновить']})[page]
 const content=({home,calendar:calendarPage,plan:planning,log:logPage,service})[page](state,ui,alerts)
 return '<aside><div class="brand"><img src="./mark.svg" width="35" height="35" alt="">Мастер-апп</div><nav>'+
 Object.entries(sections).map(([k,[name,n]])=>btn('go',icon(n,19)+name,k===page?'current':'',k)).join('')+
 '</nav><footer>'+btn('go',icon(ui.live?'CloudCheck':'Monitor',18)+(ui.live?'Яндекс Диск':'Демо-режим'),'mode','service')+
 (ui.live?btn('refresh',icon('RefreshCw',16)+'Обновить','outline'):btn('connect',icon('Cloud',18)+'Подключить Диск','outline'))+'</footer></aside>'+
 '<div class="overlay" data-act="menu"></div><main><header>'+ib('menu','Menu','Меню')+'<h1>'+sections[page][0]+(ui.live?'':btn('connect','Демо · Подключить Диск','mobilemode'))+'</h1>'+
 btn('search',icon('Search',18)+'<span>Поиск</span><kbd>Ctrl K</kbd>','search','','Поиск')+
 btn('alerts',icon('Bell',21)+(alerts.n?'<i></i>':''),'ib bell','','Уведомления')+
 btn(action[0],icon(page==='service'?'RefreshCw':'Plus',19)+'<span>'+action[1]+'</span>','primary','',''+action[1])+'</header>'+
 (ui.failed?'<div class="warning">'+esc(ui.failed)+btn('refresh','Повторить','textlink')+(ui.live?btn('connect','Войти заново','textlink'):'')+'</div>':'')+
 '<article>'+content+'</article></main>'
}
