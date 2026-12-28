import icons from './assets/icons.mjs'
import {dateKey} from './lib/local.mjs'
export const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon=(n,size=18)=>'<svg viewBox="0 0 24 24" width="'+size+'" height="'+size+'" stroke="currentColor" stroke-width="1.85" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[n]+'</svg>'
export const btn=(action,content,cls='',value='',hint='')=>'<button type="button" class="'+cls+'" data-act="'+action+'" data-value="'+esc(value)+'"'+(hint?' aria-label="'+esc(hint)+'" title="'+esc(hint)+'"':'')+'>'+content+'</button>'
export const ib=(a,n,h,v='')=>btn(a,icon(n,19),'ib',v,h)
export const link=url=>url?'<a rel="noopener noreferrer" target="_blank" class="textlink" href="'+esc(new URL(url).href)+'">'+icon('ExternalLink',15)+'Открыть ссылку</a>':''
export const statuses={todo:'К выполнению',doing:'В работе',waiting:'Ожидание',done:'Завершена',error:'Ошибка'}
export const assignmentStatuses={...statuses,done:'Завершено'}
export const priorities={normal:'Обычный',high:'Высокий',low:'Низкий'}
// Owners are persisted in the existing journal. ChatGPT is an import source.
export const agents={dot:{name:'dot',image:'assets/orbit.svg'}}
export const owners={me:'Я',...Object.fromEntries(Object.entries(agents).map(([id,a])=>[id,a.name]))}
export const sections={home:['Главная','LayoutGrid'],projects:['Проекты','FolderOpen'],log:['Агенты','Bot'],tasks:['Задачи','SquareCheckBig'],service:['Состояние сервиса','HeartPulse']}
export const options=(obj,val)=>Object.entries(obj).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===val?'selected':'')+'>'+esc(v)+'</option>').join('')
export const dateTime=d=>d&&Number.isFinite(+new Date(d))?new Date(d).toLocaleString('ru',{dateStyle:'medium',timeStyle:'short'}):'Нет данных'
export const empty=(text,n='Inbox')=>'<div class="empty">'+icon(n,26)+esc(text)+'</div>'
export const open=t=>!t.archived&&t.status!=='done'
export const ordered=tasks=>tasks.slice().sort((a,b)=>Number(a.status==='done')-Number(b.status==='done')||(a.due||'z').localeCompare(b.due||'z')||['high','normal','low'].indexOf(a.priority)-['high','normal','low'].indexOf(b.priority)||a.title.localeCompare(b.title,'ru'))
export const isAttention=(t,day)=>open(t)&&((t.due&&t.due<=day)||t.status==='error'||(t.status==='waiting'&&t.owner==='dot'))
const dateInZone=(value,settings)=>new Intl.DateTimeFormat('sv-SE',{timeZone:settings.timeZone||undefined,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value))
export const today=(settings,offset=0)=>dateKey(offset,new Date(dateInZone(Date.now(),settings)+'T12:00:00'))
const colors=['#7b67e8','#18ad91','#4c83f3','#ed9a49','#ea7291','#2698b6']
const color=p=>colors[({research:0,article:1,design:2,personal:3})[p.id]??(p.id.charCodeAt(0)+p.id.charCodeAt(1)||0)%colors.length]
export const dot=p=>'<i class="dot" style="--c:'+color(p)+'"></i>'
const dueText=(due,day)=>!due?'Без срока':due===day?'Сегодня':due===dateKey(1,day+'T12:00')?'Завтра':due===dateKey(-1,day+'T12:00')?'Вчера':new Date(due+'T12:00').toLocaleDateString('ru',{day:'numeric',month:'short',...(due.slice(0,4)!==day.slice(0,4)?{year:'numeric'}:{})})
const tabs=(action,items,selected)=>'<div class="tabs">'+Object.entries(items).map(([k,v])=>btn(action,v,selected===k?'selected':'',k)).join('')+'</div>'
const title=(s,right='')=>'<div class="title"><h2>'+s+'</h2>'+right+'</div>'
const projectName=p=>dot(p)+esc(p.title)
const badge=n=>'<span class="badge">'+n+'</span>'
export function taskRow(t,state,showOwner=false){
 const done=t.status==='done',day=today(state.settings), late=t.due&&t.due<day&&!done
 const agent=agents[t.owner]
 const projects=state.projects.filter(p=>t.projectIds.includes(p.id))
 const info=projects.map(p=>'<span>'+projectName(p)+'</span>').join('')+
 (showOwner?'<span>'+esc(agent?'Поручение · '+agent.name:'Моя задача')+'</span>':'')+(t.status!=='todo'||agent?'<span class="s-'+t.status+'">'+(agent?assignmentStatuses:statuses)[t.status]+'</span>':'')
 return '<div class="task '+(done?'done':'')+'">'+
 btn('toggle',done?icon('Check',14):'','check',t.id,(done?'Открыть повторно — ':'Завершить — ')+t.title)+
 btn('editTask','<strong>'+esc(t.title)+'</strong>'+(info?'<small>'+info+'</small>':''),'itemname',t.id)+
 btn('due',icon('CalendarDays',15)+dueText(t.due,day),'date '+(late?'late':t.due===day&&!done?'now':''),t.id,'Перенести срок — '+t.title)+
 btn('flag',icon('Flag',16),'flag '+t.priority,t.id,'Приоритет — '+priorities[t.priority])+
 ib('editTask','Ellipsis',agent?'Действия с поручением':'Действия с задачей',t.id)+'</div>'
}
const rows=(tasks,state,showOwner)=>tasks.map(t=>taskRow(t,state,showOwner)).join('')||empty('Задач нет','CheckCheck')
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
  const subject=(e.author==='dot'?'dot':e.author==='chatgpt'?'ChatGPT':'Владелец')+(task&&e.kind==='event'?' · '+task.title:'')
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
 const items=ordered(state.tasks.filter(t=>isAttention(t,day)))
 const warnings=state.conflicts.map(c=>btn('conflict',icon('TriangleAlert')+'Выбрать версию поля','notice',c.id))
 if(ui.dot?.pending?.length)warnings.push(btn('go',icon('CircleCheck')+'Личные задачи от dot на подтверждении — '+ui.dot.pending.length,'notice','log'))
 if(ui.dot?.failed||ui.dot?.errors?.length)warnings.push(btn('go',icon('CircleAlert')+'Проверить обмен с dot','notice','log'))
 if(staleReport(ui.health))warnings.push(btn('go',icon('Clock3')+'Нет свежего отчёта исполнителя','notice','service'))
 if(ui.failed||ui.health?.error||ui.manualBackupError||ui.backupError||ui.backupWarnings)warnings.push(btn('go',icon('CircleAlert')+'Ошибка сервиса','notice','service'))
 const lines=items.map(t=>{
  const [kind,reason,symbol]=t.status==='error'?['late','Ошибка','CircleAlert']:t.due&&t.due<day?['late','Срок истёк · '+dueText(t.due,day).toLowerCase(),'Clock3']:t.status==='waiting'&&t.owner==='dot'?['wait','dot ждёт ответа','MessagesSquare']:['doing','Срок сегодня','CalendarDays']
  const projects=full?state.projects.filter(p=>t.projectIds.includes(p.id)).map(p=>esc(p.title)).join(' · '):''
  const prefix=agents[t.owner]&&t.status!=='waiting'?agents[t.owner].name+' · ':''
  return btn('editTask','<span class="round '+kind+'">'+icon(symbol,18)+'</span><span class="eventbody"><strong>'+esc(t.title)+'</strong><small class="'+kind+'">'+esc(prefix+reason)+'</small>'+(projects?'<small>'+projects+'</small>':'')+'</span>'+icon('ChevronRight',16),'notice',t.id)
 })
 const data=warnings.concat(lines)
 return {n:data.length,html:data.slice(0,full?undefined:2).join('')||empty('Всё в порядке','CheckCheck')}
}
const plural=(n,forms)=>forms[n%100>=11&&n%100<=14?2:n%10===1?0:n%10>=2&&n%10<=4?1:2]
function calendar(settings){
 const day=new Date(today(settings)+'T12:00'),weekday=day.toLocaleDateString('ru',{weekday:'long'})
 const date=day.toLocaleDateString('ru',{day:'numeric',month:'long'})
 const index=(day.getDay()+6)%7
 const week=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map((name,i)=>{
  const d=new Date(day)
  d.setDate(day.getDate()+i-index)
  return '<span'+(i===index?' aria-current="date"':'')+'>'+name+'<b>'+d.getDate()+'</b></span>'
 }).join('')
 return '<section class="tile calendar" aria-label="Текущая неделя"><span>'+weekday[0].toUpperCase()+weekday.slice(1)+'</span><h2>'+date+'</h2><div class="week">'+week+'</div></section>'
}
const tileTitle=label=>'<span class="tile-title">'+label+'<span class="jump">'+icon('ArrowUpRight',18)+'</span></span>'
function home(state,ui,alerts){
 const count=(items,f)=>items.filter(f).length
 const projects=count(state.projects,p=>!p.archived)
 const mine=count(state.tasks,t=>t.owner==='me'&&open(t))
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
 return '<div class="bento">'+calendar(state.settings)+
  btn('alerts',tileTitle(headline)+
   '<span class="figure"><b>'+alerts.n+'</b><span>'+important+'</span></span><img src="./assets/bell.svg" alt="">','tile destination attention'+(alerts.n?' raised':''))+
  tile('projects',projects,plural(projects,['активный проект','активных проекта','активных проектов']),'folders')+
  tile('log',team.length,team.map(a=>a.name).join(', '),'orbit')+
  tile('tasks',mine,plural(mine,['открытая задача','открытые задачи','открытых задач']),'checklist')+
  '<section class="tile activity">'+title('Последние события',btn('allEvents','Все'+icon('ArrowRight',15),'textlink','','Вся история'))+
  (recent.length?events(recent,state,true):empty('Здесь появятся первые изменения','History'))+'</section>'+
  btn('go',tileTitle('Состояние сервиса')+'<span class="service-lines">'+
   serviceLine('Хранилище',ui.live?'Яндекс Диск':'Демо-режим',ui.live?'Cloud':'Monitor')+
   serviceLine('Обновлено',ui.failed?'Ошибка':last,'RefreshCw',!!ui.failed)+
   serviceLine('Фоновые операции',ui.live?report:'Недоступны','Activity',!!health.error||staleReport(health))+
  '</span>','tile status-tile','service')+'</div>'
}
const filters={active:'Открытые',all:'Все статусы',today:'На сегодня',late:'Просроченные'}
function workList(state,owner,filter,projectFilter,forAgent=false){
 const day=today(state.settings)
 const choices={...filters,...(forAgent?assignmentStatuses:statuses),archived:'Архив'}
 const tasks=ordered(state.tasks.filter(t=>t.owner===owner&&(filter==='archived'?t.archived:!t.archived)&&
  (filter==='active'?open(t):filter==='today'?open(t)&&t.due===day:filter==='late'?open(t)&&t.due&&t.due<day:filter==='all'||filter==='archived'||t.status===filter)&&
  (!projectFilter||t.projectIds.includes(projectFilter))))
 return '<div class="filters"><select aria-label="Фильтр по статусу" id="'+(forAgent?'agentFilter':'filter')+'">'+options(choices,filter)+
 '</select><select aria-label="Фильтр по проекту" id="'+(forAgent?'agentProject':'projectFilter')+'"><option value="">Все проекты</option>'+state.projects.map(p=>options({[p.id]:p.title},projectFilter)).join('')+'</select>'+badge(tasks.length)+'</div>'+
 (tasks.length?rows(tasks,state):empty(forAgent?'Поручений нет':'Задач нет',forAgent?'Bot':'CheckCheck'))
}
function taskPage(state,ui){
 return '<section class="panel personal-list">'+workList(state,'me',ui.filter||'active',ui.projectFilter)+'</section>'
}
function exchangePanel(ui){
 if(!ui.live)return ''
 const data=ui.dot||{}
 const info=data.failed?'Обмен не завершён. Повторите синхронизацию.':data.at?'Папка dot проверена в '+dateTime(data.at).slice(-5):'Проверка папки dot…'
 const pending=(data.pending||[]).map(row=>'<div class="proposal"><span><strong>'+esc(row.title)+'</strong>'+
  (row.due?'<small>Срок — '+esc(row.due)+'</small>':'')+'</span>'+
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
  const items=state.events.filter(e=>e.taskId?ids.has(e.taskId):e.kind==='event'&&(e.author===agentId||e.author==='me'))
  const limit=ui.limit||60
  contents=events(items.slice(0,limit),state)+(items.length>limit?btn('more','Показать ещё','more'):'')
 }else contents=workList(state,agentId,ui.agentFilter||'all',ui.agentProject,true)
 const roster=Object.keys(agents).length>1?'<div class="agent-roster">'+Object.entries(agents).map(([key,profile])=>
  btn('agent',esc(profile.name),key===agentId?'current':'',key)).join('')+'</div>':''
 return roster+'<section class="panel log"><div class="agent-heading"><img alt="" src="./'+agent.image+'"><div><h2>'+esc(agent.name)+'</h2><span>Открыто поручений — '+active.length+' · Ждут ответа — '+waiting+'</span></div>'+
 btn('agentHelp',icon('CircleHelp',17)+'Как работает '+esc(agent.name),'textlink',agentId)+'</div>'+
 exchangePanel(ui)+
 '<div class="agent-bar">'+tabs('log',{assignments:'Поручения',journal:'Журнал'},journal?'journal':'assignments')+
 btn('addAssignment',icon('Plus',16)+'Новое поручение','outline',agentId)+'</div>'+contents+'</section>'
}
const related=(p,s)=>ordered(s.tasks.filter(t=>!t.archived&&t.projectIds.includes(p.id)))
function projectPage(state,ui){
 const project=state.projects.find(p=>p.id===ui.project)
 if(project){
  const relatedItems=related(project,state)
  const tasks=relatedItems.filter(t=>t.owner==='me')
  const assignments=relatedItems.filter(t=>agents[t.owner])
  return btn('projects',icon('ArrowLeft',16)+'Все проекты','textlink back')+
   '<section class="panel detail">'+title(projectName(project),ib('editProject','Pencil','Изменить проект',project.id))+
   '<p>'+esc(project.stage)+'</p><p class="notes">'+esc(project.notes)+'</p>'+link(project.url)+'</section>'+
   '<section class="panel">'+title('Мои задачи '+badge(tasks.length),ib('addTask','Plus','Добавить задачу сюда'))+rows(tasks,state)+'</section>'+
   (assignments.length?'<section class="panel project-agents">'+title('Поручения агентам '+badge(assignments.length))+rows(assignments,state,true)+'</section>':'')
 }
 return '<section class="panel">'+tabs('prTab',{active:'Мои проекты',archived:'Архив'},ui.prTab)+
 '<div class="grid">'+(state.projects.filter(p=>p.archived===(ui.prTab==='archived')).map(p=>{
  const tasks=related(p,state),done=tasks.filter(t=>!open(t)).length
  return btn('project','<span class="prtitle">'+projectName(p)+'</span><small>'+esc(p.stage||'Этап не указан')+'</small><span class="excerpt">'+esc(p.notes)+'</span><progress max="'+(tasks.length||1)+'" value="'+done+'"></progress><small>Выполнено '+done+' из '+tasks.length+'</small>','project',p.id)
 }).join('')||empty('В этом списке пока нет проектов','FolderOpen'))+'</div></section>'
}
const keyVal=(a,v)=>'<div class="kv"><span>'+a+'</span><b>'+esc(v)+'</b></div>'
function service(state,ui){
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
 return '<div class="grid service"><section class="panel">'+title('Хранилище',ib('refresh','RefreshCw','Синхронизировать'))+
 '<p>'+(disk?'Папка приложения на Яндекс Диске.':'Демонстрационные данные этой вкладки. Здесь нельзя хранить личные записи.')+'</p>'+
 keyVal('Последнее чтение',dateTime(ui.read))+keyVal('Последняя запись в сеансе',dateTime(ui.write))+
 keyVal('Событие от dot',dateTime(last?.recordedAt))+
 keyVal('Часовой пояс',state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone)+
 '<div class="actions">'+(disk?btn('checkDisk','Проверить запись и чтение','outline')+btn('probe','Проверить синхронизацию','outline')+btn('logout','Выйти','outline'):btn('connect','Подключить Диск','primary'))+btn('zone','Часовой пояс','outline')+'</div></section>'+copies+
 '<section class="panel">'+title('Фоновые операции',icon('Activity'))+
 '<p>Копирование и рассылка зависят от доступности настроенного компьютера.</p>'+
 (staleReport(h)?'<p class="late">Нет свежего отчёта. Проверьте, работает ли исполнитель. Данные сайта остаются на Диске.</p>':'')+
 (h.assigned?keyVal('Устройство','MasterApp '+String(h.id||'').slice(0,8)):'')+
 keyVal('Последний отчёт',dateTime(h.lastRunAt))+keyVal('Попытка копирования',dateTime(h.lastBackupAttemptAt))+keyVal('Последнее восстановление',dateTime(h.lastRestoreAt))+
 (disk?'<div class="actions">'+btn('pair','Подключить исполнителя','outline')+'</div>':'')+
 (h.error?'<p class="late">'+esc(h.error)+'</p>':'')+'</section>'+
 '<section class="panel">'+title('Push-уведомления',icon('Bell'))+'<p>Только сроки, вопросы dot и ошибки, требующие внимания. Текст задачи скрыт.</p><p>'+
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
 const action=({home:['create','Создать'],projects:ui.project?['addTask','Новая задача']:['addProject','Новый проект'],log:['addEvent','Добавить запись'],service:['refresh','Обновить'],tasks:['addTask','Новая задача']})[page]
 const content=({home,tasks:taskPage,log:logPage,projects:projectPage,service})[page](state,ui,alerts)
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
