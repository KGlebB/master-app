import {placementOf} from './lib/relations.mjs'
import {scopeOptions,scopeName,byTitle,taskWarnings,milestoneLinks,milestoneWarnings} from './lib/planning.mjs'
import {planningRouter,readPlanRoute,planViews} from './planning-router.mjs'
import {reportInfo} from './planning.mjs'
import {assignmentReasons} from './home.mjs'
import {taskPickers,mountTaskPickers} from './task-picker.mjs'
import {historyActions} from './assignment-history.mjs'
import {noticeController} from './notice-controller.mjs'
import {priorityControl,mountPriority,priorityPatch,dateFields,mountDateFields,updateDue,taskPatch,
 progressControl,mountProgress,progressPatch} from './task-fields.mjs'
import {combineDue,priorityValue} from './lib/schedule.mjs'
import {utc,zoned} from './lib/calendar-time.mjs'
import {latestReport} from './lib/dot-entry.mjs'
import {Store} from './lib/store.mjs'
import {dialogEntry,acceptEntry} from './lib/dialog.mjs'
import {syncDot,decideDot} from './lib/dot.mjs'
import {dotGuide,dotReadme} from './lib/dot-guide.mjs'
import {probeDot} from './lib/dot-probe.mjs'
import {Demo,populate,subfolder} from './lib/local.mjs'
import {isCallback,connect,openDisk,restoreDisk,forgetDisk,isCurrentSession,testWrite,redirect} from './connection.mjs'
import {probe} from './lib/probe.mjs'
import {awaitingPair,completePair,parsePair,setupPair,cancelPair} from './lib/pair.mjs'
import {togglePush,pushStatus} from './lib/notifications.mjs'
import {nextRentalBoundary} from './clore.mjs'
import {resourceMaxAge} from './resources.mjs'
import {beforeCalendarRender,afterCalendarRender,calendarNavigate,updateCalendarClocks} from './calendar.mjs'
import {noteController} from './note-controller.mjs'
import {sessionUI} from './session-ui.mjs'
import {startup} from './startup.mjs'
import {installCalendarPicker} from './calendar-picker.mjs'
import {installScrollbars} from './scrollbars.mjs'
import {noteTitle} from './notes.mjs'
import {readPins} from './navigation.mjs'
import {themes} from './appearance.mjs'
import {appShell} from './shell.mjs'
import {calendarController} from './calendar-controller.mjs'
import {field,selectField as select,fieldName,esc,icon,btn,ib,link,statuses,assignmentStatuses,priorities,agents,owners,sections,options,dateTime,empty,taskRow,events,eventTitle,attention,isDotConflict,dashboard,today,dot} from './views.mjs'

const $=sel=>document.querySelector(sel),app=$('#app'),modal=$('#modal')
const ui={page:'home',filter:'active',scope:'',view:getView(),collapsed:new Set(),agent:'dot',log:'assignments',agentFilter:'all',limit:60,live:false,read:null,write:null,failed:'',health:null,backups:null,backupLimit:5}
const quickLoginKey='masterapp.quick-login.v1'
ui.pins=readPins()
const shell=appShell(app,ui,toast)
try{ui.quickLogin=localStorage.getItem(quickLoginKey)==='yes'}catch{}
let adapter,db,toastTimer,busy=false,formAction
const preview=startup(app,ui)
installCalendarPicker(()=>today(db?.state?.settings||{}))
installScrollbars()
const independent=page=>page==='notes'||page==='finance'
const id=()=>crypto.randomUUID()
const task=v=>db.state.tasks.find(t=>t.id===v)
const project=v=>db.state.projects.find(p=>p.id===v)
const planner=planningRouter({ui,app,go,render,setView})
function render(options){
 if(!db||ui.ending)return
 if(ui.booting&&!ui.independent)return preview.draw()
 if(!ui.booting)preview.save(db.state)
 const changing=app.dataset.page!==ui.page
 const current=ui.recovery?null:app.querySelector('.page-head')
 const alerts=ui.recovery?null:attention(db.state,ui)
 if(alerts)inbox.observe(alerts)
 if(options?.alertsOnly&&current&&!changing){
  shell.updateBell(alerts.n)
  return
 }
 const keepFinance=ui.page==='finance'&&!ui.recovery&&!!$('#finance')
 const hasCalendar=ui.page==='calendar'||ui.page==='home'
 const position=hasCalendar?beforeCalendarRender(app):null
 const query=document.activeElement?.id==='note-query'?document.activeElement:null
 const preserve=!changing&&!keepFinance
 const active=preserve&&app.contains(document.activeElement)?document.activeElement:null
 const top=preserve?window.scrollY:0
 ui.theme=themes.sync(db.state.settings)
 const markup=dashboard(db.state,ui,{mainOnly:!!current,alerts})
 const rendered=shell.render(markup,{current,changing,keepFinance,background:options?.background})
 if(alerts)shell.updateBell(alerts.n)
 if(rendered===false)return
 if(ui.recovery)preview.recover()
 if(!keepFinance)finance.mount($('#finance'),adapter,ui.live)
 if(hasCalendar)afterCalendarRender(app,position,options?.revealCalendarId)
 shell.anchor()
 if(query&&$('#note-query')&&!notebook.open&&!modal.open){
  $('#note-query').focus({preventScroll:true})
  $('#note-query').setSelectionRange(query.selectionStart,query.selectionEnd)
 }
 if(preserve){
  if(active&&!active.isConnected&&active.id&&!modal.open){
   document.getElementById(active.id)?.focus({preventScroll:true})
  }else if(active?.dataset.act&&!active.isConnected&&!modal.open){
   const scope=app.querySelector(active.closest('article')?'article':active.closest('aside')?'aside':'header')
   const matches=scope?[...scope.querySelectorAll('button[data-act]')].filter(b=>
    b.dataset.act===active.dataset.act&&b.dataset.value===active.dataset.value):[]
   const target=matches.find(b=>b.className===active.className)||matches[0]
   const tile=active.closest('.home-summary')?.querySelector('[data-act=go]')
   const fallback=tile?$('.home-summary [data-act=go][data-value="'+tile.dataset.value+'"]'):$('.home-selection [data-act=homeBack]')
   const next=target||fallback
   next?.focus({preventScroll:true})
  }
  if(window.scrollY!==top)window.scrollTo(0,top)
 }
}
const notebook=noteController({ui,dialog:$('#note-dialog'),modal,show,toast,guarded,render})
const finance=sessionUI(()=>{
 if(ui.live||ui.retrying||ui.booting)leaveSession()
},async()=>{
 if(ui.sessionId&&!await isCurrentSession(ui.sessionId))leaveSession()
})
function leaveSession(){
 ui.ending=true
 document.body.hidden=true
 ui.pushOperation?.abort()
 sessionStorage.removeItem('masterapp.mode')
 sessionStorage.removeItem('masterapp.target')
 location.replace(redirect)
}
async function logout(revoked=false){
 if(ui.ending)return
 ui.ending=true
 document.body.hidden=true
 try{localStorage.removeItem(quickLoginKey)}catch{}
 // Delete credentials before another window can restart in response to logout.
 const cleared=await forgetDisk(revoked?ui.sessionId:undefined)
 if(!revoked||cleared)finance.logout()
 leaveSession()
}
function revoked(){
 if(ui.live&&ui.sessionId)void logout(true)
}
const calendar=calendarController({ui,modal,show,render,guarded,toast,go,state:()=>db.state})
const inbox=noticeController({ui,modal,show,render,guarded,toast,calendar,state:()=>db.state,adapter:()=>adapter})
function toast(msg,permanent=false){
 clearTimeout(toastTimer)
 $('#toasts').textContent=msg
 if(!permanent)toastTimer=setTimeout(()=>$('#toasts').textContent='',3500)
}
function show(title,body,action,submit='Сохранить',extra=''){
 formAction=action
 modal.innerHTML='<form><div class="title"><h2 id="heading">'+esc(title)+'</h2>'+ib('close','X','Закрыть')+'</div>'+
 body+'<div role="alert" id="error"></div>'+(action?'<div class="actions">'+extra+btn('close','Отмена','outline cancel')+'<button type="submit" class="primary">'+submit+'</button></div>':'')+'</form>'
 modal.setAttribute('aria-labelledby','heading')
 if(!modal.open)modal.showModal()
 modal.scrollTop=0
 modal.querySelector('input:not([type=checkbox]),textarea')?.focus()
}
function failure(e){
 const msg=e.message||'Не удалось выполнить операцию.'
 if(modal.open)$('#error').textContent=msg
 else toast(msg)
 if(db&&(e.retryable||e.status===0||e.status===401)){ui.failed='Синхронизация не подтверждена. '+msg;render()}
}
async function guarded(action,label=''){
 if(busy)return
 busy=true
 if(label)toast(label,true)
 if(modal.open)$('#error').textContent=label
 document.body.classList.add('busy')
 try{await action()}catch(e){if(label)toast('');failure(e)}
 finally{busy=false;document.body.classList.remove('busy')}
}
modal.onsubmit=e=>{
 e.preventDefault()
 if(!formAction)return
 const data=new FormData(e.target)
 guarded(async()=>{await formAction(Object.fromEntries(data),data)},'Сохраняется…')
}
modal.addEventListener('cancel',e=>{if(busy)e.preventDefault()})
modal.addEventListener('close',()=>{
 if(modal.open)return
 modal.replaceChildren()
 formAction=undefined
 // Opening an unread result removes its row. The dialog then has no
 // original focus target to restore when it closes.
 if(ui.homeSelection&&document.activeElement===document.body){
  $('.home-selection [data-act=homeBack]')?.focus()
 }
})
function saved(message){
 ui.failed='';ui.write=ui.read=new Date()
 modal.close()
 render()
 exchangeDot()
 toast(db.state.conflicts.some(c=>!isDotConflict(db.state,c))?'Есть разногласия. Выберите значение в уведомлениях.':message||(ui.live?'Сохранено на Диске':'Сохранено в деморежиме этой вкладки'))
}
function prepareWarning(notes){
 return new Promise(resolve=>{
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','Проверить изменения')
  dialog.className='confirmation'
  dialog.innerHTML='<form method="dialog"><h2>Проверить изменения</h2>'+
   notes.map(s=>'<p>'+esc(s)+'</p>').join('')+
   '<div class="actions"><button value="cancel" class="outline cancel" autofocus>Отмена</button><button class="primary" value="yes">Продолжить</button></div></form>'
  dialog.onclose=()=>{const ok=dialog.returnValue==='yes';dialog.remove();resolve(ok)}
  document.body.append(dialog)
  dialog.showModal()
 })
}
function saveForm(kind,key,base,convert=(d)=>d){
 let opId,prev,changes
 return async (data,all)=>{
  // Retrying after a lost acknowledgement must preserve generated timestamps too.
  const request=JSON.stringify(all?[...all.entries()]:data)
  if(!opId||prev!==request){
   changes=convert(data,all)
   opId=id()
   prev=request
  }
  const confirmed=new Set()
  for(;;){
   try{
    await db.save(kind,key,changes,{opId,base,validateCurrent:state=>{
     if(kind!=='task'&&kind!=='milestone')return
     const patch=base?Object.fromEntries(Object.entries(changes).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(base[k]))):changes
     const notes=kind==='milestone'?milestoneWarnings(state,key,patch):
      taskWarnings(state,state.tasks.find(x=>x.id===key)||base,patch)
     const warnings=notes.filter(s=>!confirmed.has(s))
     if(warnings.length)throw Object.assign(Error('Подтвердите действие'),{warnings})
    }})
    break
   }catch(error){
    if(!error.warnings)throw error
    toast('')
    if(modal.open)$('#error').textContent=''
    if(!await prepareWarning(error.warnings))return
    for(const s of error.warnings)confirmed.add(s)
   }
  }
  if(!ui.homeSelection&&!base&&ui.page==='plan'&&(ui.planDetail||['projects','tasks','milestones'].includes(ui.view))){
   if(kind==='project')planner.navigate('project/'+key)
  }else if(!ui.homeSelection&&!base&&['activity','project'].includes(kind)){
   ui.scope=''
   ui.filter='active'
   setView('tree')
   go('plan')
  }else if(!ui.homeSelection&&!base&&kind==='milestone'&&ui.page==='plan'){
   ui.scope='p:'+changes.projectId
   ui.filter='all'
  }
  saved()
 }
}
function getView(){
 try{
  const value=localStorage.getItem('masterapp.plan.view')
  return planViews.includes(value)?value:'dates'
 }catch{return 'dates'}
}
function setView(value){
 ui.view=value
 try{localStorage.setItem('masterapp.plan.view',value)}catch{}
}

const moreFields=t=>'<label>Описание<textarea rows="2" name="notes" maxlength="8000">'+esc(t.notes)+'</textarea></label>'+field('url','Ссылка на результат',t.url,'url','placeholder="https://"')
const group=(...controls)=>'<div class="pair">'+controls.join('')+'</div>'
const labels=records=>Object.fromEntries([['','Без привязки'],...records.map(p=>[p.id,p.title])])
const archive=(t,kind)=>t.id?btn('archive',icon(t.archived?'ArchiveRestore':'Archive','sm')+(t.archived?'Вернуть':'В архив'),'textlink',kind+'/'+t.id):''
const rowsFor=kind=>({task:db.state.tasks,project:db.state.projects,activity:db.state.activities,milestone:db.state.milestones,report:db.state.reports})[kind]||[]
const record=(kind,key)=>rowsFor(kind).find(r=>r.id===key)
const notesField=r=>'<label>Описание<textarea name="notes" rows="2" maxlength="8000">'+esc(r.notes)+'</textarea></label>'
const optional=(list,selected)=>labels(list.filter(r=>!r.archived||r.id===selected))
const taskLink=t=>btn('editTask',icon(t.status==='done'?'CircleCheck':'Circle','sm')+esc(t.title)+(t.archived?' · Архив':''),'notice',t.id)
function selectedScope(){
 if(ui.page!=='plan'||ui.homeSelection)return ''
 if(ui.planDetail){
  const {id,kind}=ui.planDetail
  const place=kind==='task'?placementOf(task(id)):'p:'+(kind==='project'?id:record(kind,id)?.projectId)
  const current=place.startsWith('p:')&&project(place.slice(2))
  return current&&!current.archived?place:''
 }
 const scope=['dates','tree'].includes(ui.view)?ui.scope:ui.planFilters?.[ui.view]?.scope
 return scope&&scope!=='none'?scope:''
}
function relationships(t,key,placement,parentId){
 const personal=db.state.tasks.filter(x=>x.owner==='me'&&x.id!==key)
 const children=personal.filter(x=>x.parentId===key)
 const milestone=t.id&&milestoneLinks(db.state).byTask.get(key)
 return select('placement','Деятельность или проект',scopeOptions(db.state,placement),placement)+
  taskPickers(db.state,t,key,parentId)+
  (t.id?'<div class="sublist"><div class="title"><b>Подзадачи · '+children.length+'</b>'+btn('addChild',icon('Plus','sm')+'Подзадача','textlink',key)+'</div>'+
   children.map(taskLink).join('')+(milestone?btn('planDetail',icon('Diamond','sm')+esc(milestone.title),'notice','milestone/'+milestone.id):'')+
   btn('planDetail',icon('ArrowUpRight','sm')+'Страница задачи','textlink','task/'+key)+'</div>':'')
}
function editTask(t={},preset='me',scope=selectedScope(),parentId=''){
 const key=t.id||id(),owner=t.owner||preset,agent=agents[owner]
 const placement=t.id?placementOf(t):scope
 const r=agent&&t.id?latestReport(db.state,key):null
 show(agent?(t.id?'Поручение':'Новое поручение')+' · '+agent.name:t.id?'Задача':parentId?'Новая подзадача':'Новая задача',
  field('title','Название',t.title,'text','required maxlength="300" placeholder="Что нужно сделать?"')+
  (agent&&t.id?assignmentReasons(t,db.state,ui):'')+
  (agent?(t.id?'<div class="report-detail"><small>Добавлено '+dateTime(t.createdAt)+' · '+esc(agent.name)+'</small>'+
    reportInfo(r,t.status==='done')+(r?'<p class="notes">'+esc(r.title)+'</p><small>Отчёт · '+dateTime(r.at)+'</small>':'<p>Пока нет отчёта</p>')+
    btn('addReport',icon('Plus','sm')+'Добавить отчёт','textlink',key)+'</div>':'<p>Передайте поручение в диалоге с '+esc(agent.name)+'. Здесь ведётся учёт работы.</p>'):'')+
  '<div class="task-schedule">'+select('status','Статус',agent?assignmentStatuses:statuses,t.status)+
  dateFields(t,agent?'Срок (необязательно)':'Срок',db.state.settings)+'</div>'+
  (agent?'':progressControl(t))+priorityControl(t.priority)+
  (agent?'':relationships(t,key,placement,t.id?t.parentId:parentId))+
  moreFields(t)+(t.id?'<div class="boxid">ID '+esc(t.id)+' '+link(t.url)+'</div>'+btn('history',icon('History','sm')+'История','textlink',t.id):''),
  saveForm('task',key,t.id?t:undefined,(d,a)=>({...taskPatch(d,t),...(!t.id?{owner}:{}),...(agent?{}:{afterIds:a.getAll('afterIds').sort()})})),
  t.id?'Сохранить':agent?'Создать поручение':parentId?'Создать подзадачу':'Создать задачу',archive(t,'task'))
 inbox.openedDot(t)
 const form=modal.querySelector('form')
 mountDateFields(form,t,db.state.settings)
 mountPriority(form)
 if(!agent){
  mountProgress(form,t)
  mountTaskPickers(form,db.state,t,key,t.id?t.parentId:parentId)
 }
}
function editProject(p={},area=''){
 const activityId=p.id?p.activityId:area||(selectedScope().startsWith('a:')?selectedScope().slice(2):'')
 show(p.id?'Изменить проект':'Новый проект',field('title','Название',p.title,'text','required maxlength="250"')+
 select('activityId','Деятельность',optional(db.state.activities,activityId),activityId)+
 field('stage','Текущий этап',p.stage,'text','maxlength="150"')+moreFields(p)+link(p.url)+
 (p.id?btn('project',icon('FolderOpen','sm')+'Страница проекта','textlink',p.id):''),
 saveForm('project',p.id||id(),p.id?p:undefined),p.id?'Сохранить':'Создать проект',archive(p,'project'))
}
function editActivity(a={}){
 show(a.id?'Изменить деятельность':'Новая деятельность',field('title','Название',a.title,'text','required maxlength="250" placeholder="Например, Университет"')+
 notesField(a),saveForm('activity',a.id||id(),a.id?a:undefined),a.id?'Сохранить':'Создать деятельность',archive(a,'activity'))
}
function editMilestone(m={},preset=''){
 const projects=db.state.projects.filter(p=>!p.archived||p.id===m.projectId).sort(byTitle)
 if(!projects.length)return show('Новая веха','<p>Для вехи нужен проект. Сначала создайте его или верните из архива.</p>'+btn('addProject','Создать проект','primary'))
 const chosen=m.projectId||preset||(selectedScope().startsWith('p:')?selectedScope().slice(2):'')
 const initial=projects.find(p=>p.id===chosen)?.id||projects[0].id
 const zone=db.state.settings.timeZone
 const original=m.achievedAt?zoned(m.achievedAt,zone):''
 show(m.id?'Изменить веху':'Новая веха',field('title','Название',m.title,'text','required maxlength="250"')+
 select('projectId','Проект',Object.fromEntries(projects.map(p=>[p.id,p.title])),initial)+field('due','Плановая дата',m.due,'date')+
 '<small>Задача попадает в первую веху с датой в день её срока или позже. Если таких вех на одну дату несколько, задача остаётся без вехи.</small>'+notesField(m)+
 '<label class="choice"><input name="achieved" type="checkbox" '+(m.achievedAt?'checked':'')+'>Веха достигнута</label>'+
 '<div class="cdlg-dates">'+field('achievedAt','Дата и время достижения',original,'datetime-local','required')+'</div>'+
 (m.id?btn('planDetail',icon('ArrowUpRight','sm')+'Страница вехи','textlink','milestone/'+m.id):''),
 saveForm('milestone',m.id||id(),m.id?m:undefined,({achieved,achievedAt,...d})=>({...d,
  achievedAt:!achieved?'':achievedAt===original?m.achievedAt:utc(achievedAt,zone)})),
 m.id?'Сохранить':'Создать веху',archive(m,'milestone'))
 const {achieved,achievedAt}=modal.querySelector('form').elements
 function updateAchievement(){
  achievedAt.disabled=!achieved.checked
  achievedAt.closest('.cdlg-dates').hidden=!achieved.checked
  if(achieved.checked&&!achievedAt.value)achievedAt.value=zoned(Date.now(),zone)
 }
 achieved.onchange=updateAchievement
 updateAchievement()
}
function addReport(taskId){
 const t=task(taskId)
 if(t?.owner!=='dot')throw Error('Выберите поручение dot.')
 const r=latestReport(db.state,taskId)
 const local=d=>new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
 show('Отчёт по поручению dot','<p>'+esc(t.title)+'</p>'+
 field('title','Комментарий агента','','text','maxlength="300" required')+
 group(field('progress','Готовность, %',r?.progress??'','number','min="0" max="100"'),field('activeMinutes','Всего активно, мин',r?.activeMinutes??'','number','min="0" step="any"'))+
 '<label class="choice"><input name="estimated" type="checkbox" '+(r?.estimated?'checked':'')+'>Активное время приблизительное</label>'+
 field('eta','Ожидаемое время результата',r?.eta?local(new Date(r.eta)):'','datetime-local')+
 '<p>Укажите местное время устройства. Неизвестные значения оставьте пустыми. Запись будет отмечена как внесённая вручную.</p>',
 saveForm('report',id(),undefined,d=>({taskId,title:d.title,at:new Date().toISOString(),progress:d.progress===''?null:+d.progress,
  activeMinutes:d.activeMinutes===''?null:+d.activeMinutes,estimated:d.activeMinutes!==''&&!!d.estimated,eta:d.eta?new Date(d.eta).toISOString():''})),'Записать отчёт')
}
function receive(){
 const example='{"type":"task","key":"review_4k6pc32","title":"Проверить план"}'
 show('Запись из диалога','<p>Вставьте одну запись dot или выбранную запись ChatGPT. Для личной задачи укажите только формулировку и срок. Данные писем сюда не копируйте.</p>'+
  '<label>Запись JSON<textarea name="entry" required rows="5" maxlength="4000" placeholder="'+esc(example)+'"></textarea></label>'+
  '<details><summary>Формат</summary><code>'+esc(example)+'</code><p>Для личной задачи укажите тип personal. Для этапа работы укажите тип event и taskId поручения. Для отчёта dot используйте report по образцу в справке. Повторяйте один и тот же key только при повторной отправке той же записи.</p></details>'+
  '<label class="choice"><input type="checkbox" name="confirmed" required>Владелец подтвердил добавление</label>',
  async data=>{
   const entry=dialogEntry(data.entry,db.state)
   const key=await acceptEntry(db,entry,data.confirmed==='on')
   saved()
   show('Запись подтверждена','<p>'+esc(entry.patch.title)+'</p><code>'+esc(key)+'</code>'+
    (entry.kind==='task'?btn('editTask',agents[entry.patch.owner]?'Открыть поручение':'Открыть задачу','outline',key):''))
  },'Записать')
}
const authorName=a=>a==='dot'?'dot':a==='chatgpt'?'ChatGPT':'владелец'
function newEvent(taskId=''){
 const personal=task(taskId)?.owner==='me'
 const targets=db.state.tasks.filter(t=>personal?t.id===taskId:t.owner===ui.agent)
 show('Добавить запись',btn('receive',icon('MessagesSquare')+'Из диалога','textlink')+field('title','Событие','','text','required maxlength="300"')+
 field('at','Когда это произошло (время устройства)','','datetime-local')+
 select('taskId',personal?'Задача':'Поручение '+agents[ui.agent].name,personal?{[taskId]:task(taskId).title}:labels(targets),taskId)+moreFields({})+
 '<p>Автор записи — владелец. Пустое время означает момент сохранения.</p>',
 saveForm('event',id(),undefined,d=>({...d,at:d.at?new Date(d.at).toISOString():''})),'Добавить')
}
function openEvent(e){
 const t=task(e.taskId),p=t?.owner==='dot'?null:project(e.projectId)
 show('Запись журнала','<h3>'+esc(eventTitle(e,t))+'</h3><p class="notes">'+esc(e.notes)+'</p><p>Автор — '+authorName(e.author)+'<br>Событие — '+dateTime(e.at)+'<br>Записано — '+dateTime(e.recordedAt)+'</p>'+
 (e.changes?.due!==undefined?'<p>Срок — '+esc(e.changes.due?.replace('T',' ')||'без срока')+'</p>':'')+
 (e.changes?.priority!==undefined?'<p>Приоритет — '+priorityValue(e.changes.priority)+' из 10</p>':'')+
 (e.changes?.progress!==undefined?'<p>Выполнено — '+e.changes.progress+'%</p>':'')+
 (e.changes?.status?'<p>Статус — '+(agents[t?.owner]?assignmentStatuses:statuses)[e.changes.status]+'</p>':'')+
 (e.kind==='report'?reportInfo(e,false,Date.parse(e.at)):'')+
 (e.kind==='milestone'?btn('editMilestone',icon('Diamond')+'Открыть веху','textlink',e.recordId):'')+
 (e.kind==='activity'?btn('editActivity',icon('Layers')+'Открыть деятельность','textlink',e.recordId):'')+
 link(e.url)+(t?btn('editTask',icon('SquareCheckBig')+esc(t.title),'notice',t.id):'')+
 (p?btn('project',icon('Folder')+esc(p.title),'notice',p.id):''))
}
function search(){
 notebook.start(adapter).catch(()=>{}).then(()=>{if(modal.open&&input.isConnected&&input.value.trim())update()})
 show('Поиск по всем разделам','<label class="global-query">'+icon('Search')+
  '<input aria-label="Запрос" type="search" autocomplete="off" placeholder="Найти…"></label>'+
  '<div id="found" aria-live="polite"></div>')
 const input=modal.querySelector('input'),found=$('#found')
 const destinations=Object.entries(sections)
 function update(){
  const q=input.value.trim().toLocaleLowerCase()
  const links=destinations.filter(([, [name]])=>name.toLocaleLowerCase().includes(q))
   .map(([key,[name,glyph]])=>btn('go',icon(glyph)+esc(name),'jump-section',key))
  const shortcuts=links.length?'<nav class="jump-list" aria-label="Переход к разделу">'+links.join('')+'</nav>':''
  if(!q){found.innerHTML=shortcuts;return}
  const match=item=>(item.title+' '+(item.notes||'')).toLocaleLowerCase().includes(q)
  const results=[...db.state.tasks.filter(match).slice(0,25).map(t=>taskRow(t,db.state,true)),
   ...db.state.activities.filter(match).map(a=>btn('editActivity',icon('Layers')+esc(a.title),'notice',a.id)),
   ...db.state.milestones.filter(match).map(m=>btn('editMilestone',icon('Diamond')+esc(m.title),'notice',m.id)),
   ...db.state.projects.filter(match).map(p=>btn('project',dot(p)+esc(p.title),'notice',p.id))]
  const journal=db.state.events.filter(e=>['event','report'].includes(e.kind)&&match(e)).slice(0,15)
  const notes=ui.notebook.notes?.filter(n=>!n.archived&&(n.title+' '+n.text).toLocaleLowerCase().includes(q))
   .slice(0,10).map(n=>btn('openFoundNote',icon('NotebookText')+esc(noteTitle(n)),'notice',n.id)).join('')
  const status=notes===undefined?'<p role="status">'+(ui.notebook.error?'Заметки недоступны':'Ищем в заметках…')+'</p>':notes
  found.innerHTML=shortcuts+results.slice(0,25).join('')+status+(journal.length?events(journal,db.state):'')||empty('Нет совпадений','Search')
  found.scrollTop=0
 }
 input.oninput=update
 // Step between destinations only. Secondary actions remain accessible with Tab.
 input.form.onkeydown=e=>{
  if(e.isComposing||!['ArrowDown','ArrowUp'].includes(e.key))return
  const choices=[input,...found.querySelectorAll('button:is(.jump-section,.itemname,.notice,.event)')]
  const i=choices.indexOf(e.target)
  if(i<0||choices.length===1)return
  e.preventDefault()
  choices[(i+choices.length+(e.key==='ArrowDown'?1:-1))%choices.length].focus()
 }
 update()
}
function rememberChoice(){
 return '<div class="remember-device"><label class="choice"><input type="checkbox" name="rememberDevice" id="remember-device" autocomplete="off" aria-describedby="remember-hint">Запомнить на этом устройстве</label>'+
 '<small id="remember-hint">Только для личного устройства. Браузер сохранит зашифрованный токен доступа к папке MasterApp. Другие страницы на этом домене могут им воспользоваться.</small></div>'
}
function login(){
 show('Подключить Яндекс Диск','<p>Данные будут храниться в личной папке приложения. Демонстрационные записи останутся в этой вкладке.</p>'+
 '<p>Для синхронизации войдите в тот же аккаунт Яндекса на каждом устройстве.</p>'+rememberChoice(),
 async data=>connect(data.rememberDevice==='on'),'Войти через Яндекс ID')
}
function pair(){
 show('Подключить исполнителя','<p>Создайте запрос командой pair-start на своём сервере. Токен откроет этому устройству всю папку MasterApp, включая копии. Не принимайте запросы от других людей.</p>'+
  '<label>Запрос исполнителя<textarea rows="3" name="request" required autocomplete="off" spellcheck="false" maxlength="2200"></textarea></label>',
  async data=>{
   const text=data.request.trim()
   const {id}=parsePair(text)
   toast('')
   show('Проверьте устройство','<p>Сверьте номер устройства в терминале. Яндекс запросит отдельное разрешение для фоновых операций.</p><code>'+esc(id)+'</code>'+
    '<p>Устройство сможет читать и изменять все файлы в папке приложения. Используйте тот же аккаунт Яндекса, что на сайте.</p>',
    async()=>setupPair(text,redirect),'Перейти в Яндекс ID')
  },'Сверить номер')
}
function receipt({id,receipt}){
 endPreview()
 app.innerHTML='<div class="welcome"><section><div class="signin paired"><h1>Ответ для исполнителя</h1>'+
 '<p>Передайте эту зашифрованную строку команде pair-finish на устройстве '+esc(id.slice(0,8))+'. После подтверждения в терминале вернитесь на сайт.</p>'+
 '<label>Зашифрованный ответ<textarea readonly rows="6" spellcheck="false">'+esc(receipt)+'</textarea></label>'+
 btn('returnToApp','Вернуться в Мастер-апп','primary')+'</div></section></div>'
}
function welcome(error=''){
 endPreview()
 document.title='Мастер-апп · Вход'
 app.innerHTML='<div class="welcome"><div class="vista" aria-hidden="true"></div><section class="glass"><div class="signin">'+
 '<div class="brand"><img src="./mark.svg" alt="">Мастер-апп</div>'+
 '<h1>Личное пространство</h1><p>Задачи, расписание и заметки на всех ваших устройствах.</p>'+
 (error?'<p role="alert" class="late">'+esc(error)+'</p>':'')+rememberChoice()+
 btn('signin','<span class="ya" aria-hidden="true">Я</span>Войти через Яндекс ID','primary')+
 btn('demo','Открыть демоверсию'+icon('ArrowRight','sm'),'textlink glass')+
 '<small>'+icon('LockKeyhole','sm')+'Доступ только к папке MasterApp на Яндекс Диске</small></div></section></div>'
}
function confirmProbe(){
 show('Проверка синхронизации','<p>В отдельной папке checks на Диске будут созданы тестовые задачи, проект, деятельность, веха и отчёт агента. Два клиента этой вкладки проверят срок, завершение, резервную копию и восстановление.</p><p>Тестовые файлы останутся в папке проверки. Рабочие записи сохранятся без изменений.</p>',
  async()=>{
   const start=performance.now()
   const result=await probe(adapter,label=>{$('#error').textContent=label+'…'})
   toast('')
   show('Проверка пройдена','<p>Связи и записи dot совпадают. Сверено событий — '+result.count+'. Обе копии восстановлены в отдельных тестовых папках.</p>'+
    '<div>'+result.measurements.map(m=>'<div class="kv"><span>'+esc(m.label)+'</span><b>'+m.ms+' мс</b></div>').join('')+'</div>'+
    '<strong>Общее время — '+((performance.now()-start)/1000).toFixed(1)+' с</strong><code>app:/'+esc(result.folder)+'</code>')
  },'Начать проверку')
}
let rentalTimer
const showsResources=()=>ui.page==='home'||ui.page==='rental'
function scheduleRentalAlert(){
 clearTimeout(rentalTimer)
 const now=Date.now(),sample=ui.health?.resources?.at
 const expiry=Number.isSafeInteger(sample)&&sample<=now+60000?sample+resourceMaxAge:0
 const at=Math.min(nextRentalBoundary(ui.health,now)??Infinity,expiry>now?expiry:Infinity)
 if(!Number.isFinite(at))return
 rentalTimer=setTimeout(()=>{
  if(!document.hidden&&Date.now()>=at)render()
  scheduleRentalAlert()
 },Math.max(250,at-now))
}
async function updateHealth(force=false){
 if(!ui.live||(!force&&Date.now()-(ui.healthChecked||0)<(showsResources()?45000:300000)))return
 const read=async path=>{try{return JSON.parse(await adapter.read(path))}catch(e){if(e.status===404)return null;throw e}}
 const current=ui.healthRequest=(ui.healthRequest||0)+1
 let next
 try{
  const [worker,health,resources]=await Promise.all([
   read('service/worker.json'),read('service/health.json'),
   read('service/resources.json').catch(()=>({error:true}))
  ])
  if(worker?.id&&worker.id===health?.id)next={...health,assigned:true}
  else next=worker?.id?{id:worker.id,assigned:true,registeredAt:worker.registeredAt}:null
  if(worker?.id&&resources?.id===worker.id)next.resources=resources
  else if(next&&(resources?.error||ui.health?.resources?.id===worker.id))next.resources={error:true,id:worker.id}
 }catch{
  next={error:'Не удалось прочитать отчёт исполнителя.'}
  if(ui.health?.clore){
   next.assigned=true
   next.lastRunAt=ui.health.lastRunAt
   next.clore={error:'disk',checkedAt:ui.health.clore.checkedAt}
  }
  if(ui.health?.resources)next.resources={error:true,at:ui.health.resources.at}
 }
 if(current!==ui.healthRequest)return
 const changed=!ui.healthChecked||JSON.stringify(ui.health)!==JSON.stringify(next)
 ui.health=next
 ui.healthChecked=Date.now()
 if(changed){
  scheduleRentalAlert()
  render({background:true,alertsOnly:!showsResources()&&ui.page!=='service'&&!ui.homeSelection})
 }
}
async function readPush(){
 if(ui.pushPending)return
 const request=ui.pushRequest=(ui.pushRequest||0)+1
 const push=await pushStatus(adapter)
 if(request!==ui.pushRequest)return
 ui.push=push
 if(ui.page==='service')render()
}
async function serviceInfo(){
 if(ui.live){
  readPush().catch(failure)
  updateHealth(true).catch(failure)
 }
 try{ui.backups=await db.backups(ui.backupLimit);ui.backupWarnings=db.backupWarnings.length;ui.backupError=false}
 catch{ui.backupError=true;ui.backups=null}
 if(ui.page==='service')render()
}
async function changePush(){
 if(ui.pushPending||!ui.live||!ui.push?.supported)return
 ui.pushRequest=(ui.pushRequest||0)+1
 ui.pushPending=true
 const operation=ui.pushOperation=new AbortController()
 ui.pushError=''
 const enable=!ui.push.enabled
 render()
 try{
  const on=await togglePush(adapter,enable,30000,operation.signal)
  if(operation.signal.aborted)return
  ui.push={supported:true,enabled:on}
  toast(on?'Уведомления включены':'Уведомления отключены')
 }catch(e){
  if(operation.signal.aborted)return
  ui.pushError=e instanceof DOMException?'Браузер не зарегистрировал подписку. Проверьте разрешение и доступ к службе уведомлений.':e.message
  if(!enable)ui.push=await pushStatus(adapter)
 }finally{
  ui.pushOperation=null
  ui.pushPending=false
  if(ui.page==='service')render()
 }
}
async function sync(){
 const retry=ui.recovery
 try{if(retry)await db.init();else await db.refresh();ui.recovery=false;ui.read=new Date();ui.failed=''}
 catch(e){ui.failed=e.message;throw e}
 finally{render({background:true})}
 if(retry)inbox.start()
 else inbox.refresh()
 await Promise.all([exchangeDot(),calendar.refresh(adapter),notebook.refresh().catch(()=>{})])
 if(ui.page==='service')await serviceInfo()
 else await updateHealth()
}
function go(page,tab='overview',selection=null){
 if(page==='home')ui.calendar.homeDate=''
 planner.beforeGo(page,selection)
 notebook.leave()
 modal.close()
 shell.reset()
 const samePage=app.dataset.page===page
 ui.page=page
 ui.homeSelection=selection
 if(page==='service')ui.serviceTab=tab
 if(page==='notes'){notebook.start(adapter).catch(()=>{});notebook.enter()}
 document.title=sections[page][0]+' · Мастер-апп'
 render()
 window.scrollTo(0,0)
 if(samePage)shell.reveal()
 if(page==='service')serviceInfo().catch(failure)
 else if(showsResources())updateHealth(page==='rental').catch(failure)
}
function openHomeGroup(button){
 const {value:key,groups}=button.dataset
 const page=button.closest('.home-summary').querySelector('[data-act=go]').dataset.value
 go(page,'overview',{key,keys:groups?groups.split(','):[key],top:window.scrollY})
 $('.home-selection [data-act=homeBack]').focus({preventScroll:true})
}
function homeBack(){
 const {key,top}=ui.homeSelection,page=ui.page
 go('home')
 window.scrollTo(0,top)
 const target=$('.bento [data-act=homeGroup][data-value="'+key+'"]')||$('.bento [data-act=go][data-value="'+page+'"]')
 target.focus({preventScroll:true})
}
function selectServiceTab(tab){
 if(ui.page!=='service'||modal.open)go('service',tab)
 else if(ui.serviceTab!==tab){
  ui.serviceTab=tab
  render()
 }
 app.querySelector('.service-tabs .selected')?.focus({preventScroll:true})
}
function quick(kind,t,patch){
 const save=saveForm(kind,t.id,t)
 return guarded(async()=>{
  try{await save(patch)}
  catch(e){
   if(e.retryable){
    show('Сохранение не подтверждено','<p>'+esc(t.title)+'</p><p>При повторе приложение проверит, была ли принята эта операция.</p>',()=>save(patch),'Повторить')
   }
   throw e
  }
 },'Сохраняется…')
}
function conflict(v){
 const c=db.state.conflicts.find(item=>item.id===v)
 if(!c)throw Error('Конфликт уже разрешён.')
 const name=fieldName(c.field)
 const value=x=>c.field==='progress'?x+'%':Array.isArray(x)?x.map(i=>c.field==='projectIds'?project(i)?.title||i:task(i)?.title||i).join(', '):
  c.field==='due'?x.replace('T',' '):c.field==='placement'?scopeName(db.state,x):c.field==='activityId'?record('activity',x)?.title:c.field==='projectId'?project(x)?.title:c.field==='parentId'?task(x)?.title:(typeof x==='boolean'?x?'Да':'Нет':({status:statuses,priority:priorities,owner:owners})[c.field]?.[x]||x)
 show('Выберите версию','<h3>'+esc(record(c.kind,c.recordId)?.title||'Настройки')+'</h3><p>'+esc(name)+'</p>'+
 c.values.map((x,i)=>'<label class="choice"><input required type="radio" name="choice" value="'+i+'">'+esc(value(x)||'Пустое значение')+'</label>').join(''),
 async d=>{await db.resolve(c.id,c.values[d.choice]);saved()})
}
function create(){
 const choice=(action,label,symbol,value='')=>btn(action,icon(symbol)+label+icon('ChevronRight','sm'),'notice',value)
 show('Создать','<div class="create-menu">'+choice('addTask','Личная задача','SquareCheckBig')+choice('addProject','Проект','FolderOpen')+
  choice('addActivity','Деятельность','Layers')+choice('addMilestone','Веха','Diamond')+
  (ui.page==='plan'?'':choice('addAssignment','Поручение для '+agents[ui.agent].name,'Bot',ui.agent)+choice('addEvent','Запись журнала','History'))+'</div>')
}
function agentHelp(){
 show('Как работает dot','<p>Давайте поручения в чате. Агент может записывать их прямо на Яндекс Диск, даже когда сайт закрыт и сервер выключен.</p>'+
  '<ol class="guide"><li>Скопируйте инструкцию в диалог с dot. Ему нужен доступ на чтение и запись в «Приложения/MasterApp/dot».</li>'+
  '<li>Для каждого изменения dot сохраняет файл в <b>inbox</b>. При открытии и обновлении сайт проверяет файлы и вносит поручения, отчёты и результаты в журнал.</li>'+
  '<li>В отчёте dot указывает текущий этап, готовность, активное время и прогноз до результата.</li><li>Личные задачи появятся только после вашего подтверждения в «Агентах».</li></ol>'+
  '<details class="prompt"><summary>Инструкция для чата с dot</summary><p class="notes">'+esc(dotGuide)+'</p></details>'+
  btn('copyGuide',icon('Copy','sm')+'Скопировать инструкцию','outline')+'<span role="status" id="copyResult"></span>'+
  '<details><summary>Формат файлов и примеры</summary><p class="notes">'+esc(dotReadme.slice(dotReadme.indexOf('Пути указаны')))+'</p></details>'+
  (ui.live?btn('dotProbe',icon('FileCheck2','sm')+'Проверить обмен с Диском','textlink'):'<p>В деморежиме обмен с Диском выключен.</p>'))
}
function confirmDotProbe(){
 show('Проверка обмена с Диском','<p>В отдельной папке checks появятся тестовые файлы. Сайт проверит прямую запись, повторное чтение и защиту от дублей. Рабочие карточки останутся без изменений.</p><p>Проверка использует доступ сайта к Диску. Права чата dot проверяются отдельно.</p>',
  async()=>{
   const path=await probeDot(adapter,label=>{$('#error').textContent=label+'…'})
   toast('')
   show('Обмен проверен','<p>Поручение, отчёт и завершение прочитаны повторно без дублей. Личная задача осталась на подтверждении.</p><code>app:/'+esc(path)+'</code>')
  },'Начать проверку')
}
let exchange=Promise.resolve()
function exchangeDot(){
 if(!ui.live||ui.recovery)return Promise.resolve()
 const run=async()=>{
  if(ui.recovery)return
  const before=db.state
  try{
   const report=await syncDot(db,adapter)
   ui.dot={...report,at:new Date()}
  }catch(e){
   ui.dot={...ui.dot,failed:true}
   console.warn('Не удалось завершить обмен dot.',e.status??'')
  }
  if(!ui.recovery)render({background:true,alertsOnly:before===db.state&&ui.page!=='home'&&ui.page!=='log'&&!ui.homeSelection})
 }
 exchange=exchange.then(run,run)
 return exchange
}
function decide(key,approve){
 return guarded(async()=>{
  const row=ui.dot?.pending?.find(r=>r.key===key)
  if(!row)throw Error('Обновите предложения dot.')
  await decideDot(db,adapter,row,approve)
  ui.dot.pending=ui.dot.pending.filter(r=>r.key!==key)
  await exchangeDot()
  toast(approve?'Добавлено в личные задачи':'Предложение отклонено')
 },'Сохраняется решение…')
}
async function copyGuide(){
 const feedback=$('#copyResult')
 try{
  await navigator.clipboard.writeText(dotGuide)
  feedback.textContent='Инструкция скопирована'
 }catch{
  if(!feedback.isConnected)return
  modal.querySelector('.prompt').open=true
  feedback.textContent='Скопируйте текст инструкции вручную.'
 }
}
function allEvents(limit=40){
 show('Вся история',events(db.state.events.slice(0,limit),db.state)+
  (db.state.events.length>limit?btn('allEvents','Показать ещё','more',String(limit+40)):''))
}
const actions={
 ...historyActions(ui,render),
 ...calendar.actions,
 ...notebook.actions,
 noteNew:()=>{notebook.start(adapter).catch(()=>{});notebook.actions.noteNew()},
 openFoundNote:id=>{modal.close();go('notes');notebook.actions.noteOpen(id)},
 financeRefresh:()=>finance.refresh(),
 menu:()=>shell.toggle(),configurePins:shell.configure,close:()=>modal.close(),
 serviceTab:selectServiceTab,
 homeBack,homeSection:()=>go(ui.page),
 go:v=>go(v),
 ...planner.actions,
 fold:v=>{if(ui.collapsed.has(v))ui.collapsed.delete(v);else ui.collapsed.add(v);render()},
 create,agentHelp,copyGuide,dotProbe:confirmDotProbe,allEvents:v=>allEvents(Number(v)||40),
 approveDot:v=>decide(v,true),rejectDot:v=>decide(v,false),
 agent:v=>{Object.assign(ui,{agent:v,log:'assignments',agentFilter:'all',limit:60});go('log')},
 log:v=>{ui.log=v;ui.limit=60;render()},more:()=>{ui.limit+=60;render()},
 addActivity:()=>editActivity(),editActivity:v=>editActivity(record('activity',v)),
 addProject:v=>editProject({},v),editProject:v=>editProject(project(v)),
 addMilestone:v=>editMilestone({},v),editMilestone:v=>editMilestone(record('milestone',v)),
 achieve:v=>{
  const m=record('milestone',v)
  const undo=!!m.achievedAt
  show(undo?'Вернуть веху в работу':'Подтвердить достижение','<p>'+esc(m.title)+'</p>',
   saveForm('milestone',v,m,()=>({achievedAt:undo?'':new Date().toISOString()})),undo?'Вернуть':'Веха достигнута')
 },
 addTask:v=>editTask({},'me',v||selectedScope()),addAssignment:v=>editTask({},v),editTask:v=>editTask(task(v)),
 addChild:v=>editTask({},'me',placementOf(task(v)),v),addReport,

 addEvent:v=>newEvent(v),event:v=>openEvent(db.state.events.find(e=>e.id===v)),
 history:v=>show(agents[task(v)?.owner]?'История поручения':'История задачи',btn('addEvent',icon('Plus')+'Добавить запись','outline',v)+events(db.state.events.filter(e=>e.taskId===v),db.state)),
 search,conflict,receive,
 ...inbox.actions,
 connect:()=>login(),probe:confirmProbe,pair,
 signin:()=>guarded(async()=>{cancelPair();await connect($('#remember-device')?.checked===true)},'Переход к Яндекс ID…'),
 retrySession:()=>location.reload(),
 returnToApp:()=>location.replace(redirect),
 demo:()=>{sessionStorage.setItem('masterapp.mode','demo');sessionStorage.removeItem('masterapp.target');location.replace(redirect)},
 logout:()=>guarded(()=>logout()),
 quickLogin:()=>{
  if(!ui.live)return
  if(ui.quickLogin)localStorage.removeItem(quickLoginKey)
  else localStorage.setItem(quickLoginKey,'yes')
  ui.quickLogin=!ui.quickLogin
  render()
  toast(ui.quickLogin?'Быстрый вход включён на этом устройстве':'Быстрый вход выключен')
 },
 toggle:v=>{
  const t=task(v)
  const reopen=t.owner==='me'&&t.progress===100?{status:'todo',progress:0}:
   {status:t.owner==='me'&&t.progress?'doing':'todo'}
  return quick('task',t,t.status==='done'?reopen:{status:'done'})
 },
 taskProgress:v=>{
  const t=task(v)
  if(t?.owner!=='me')return
  show('Выполнение задачи','<p class="notes">'+esc(t.title)+'</p>'+progressControl(t)+
   '<small>При 100% задача будет завершена.</small>',saveForm('task',v,t,d=>progressPatch(d.progress,t)))
  mountProgress(modal.querySelector('form'),t)
 },
 archive:v=>{const [kind,key]=v.split('/'),item=record(kind,key);quick(kind,item,{archived:!item.archived})},
 flag:v=>{
  const t=task(v)
  show(t.owner==='dot'?'Приоритет поручения':'Приоритет задачи',priorityControl(t.priority),
   saveForm('task',v,t,d=>({priority:priorityPatch(d.priority,t)})))
  mountPriority(modal.querySelector('form'))
 },
 due:v=>{
  const t=task(v)
  show('Перенести срок',dateFields(t,'Дата',db.state.settings)+
   '<div class="actions">'+btn('setDate','Сегодня','outline','0')+btn('setDate','Завтра','outline','1')+btn('setDate','Без срока','outline')+'</div>',
   saveForm('task',v,t,d=>({due:combineDue(d.due,d.dueTime)})))
  mountDateFields(modal.querySelector('form'),t,db.state.settings)
 },
 setDate:v=>updateDue(modal.querySelector('form'),v?today(db.state.settings,Number(v)):''),
 clearTime:()=>updateDue(modal.querySelector('form')),
 zone:()=>show('Часовой пояс',field('timeZone','Часовой пояс для сроков и напоминаний',db.state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone,'text','required list="zones"')+
  '<datalist id="zones">'+options(Object.fromEntries((Intl.supportedValuesOf?.('timeZone')||['Europe/Moscow','UTC']).map(z=>[z,z])))+'</datalist>',
  saveForm('settings','main',db.state.settings.id?db.state.settings:undefined)),
 refresh:()=>guarded(async()=>{ui.healthChecked=0;await sync();toast(ui.dot?.failed?'Журнал обновлён. Проверьте обмен в «Агентах».':'Данные обновлены')},'Синхронизация…'),
 older:()=>guarded(async()=>{ui.backupLimit+=10;await serviceInfo()}),
 push:changePush,
 checkDisk:()=>guarded(async()=>{await testWrite(adapter);saved('Запись и повторное чтение совпали')},'Проверяю запись…'),
 backup:()=>guarded(async()=>{
  try{await db.backup();await calendar.backup();ui.manualBackupError='';saved('Копии задач и календаря проверены');await serviceInfo()}
  catch(e){ui.manualBackupError='Ошибка резервного копирования. '+e.message;render();throw e}
 },'Создаётся копия…'),
 verify:v=>guarded(async()=>{
  const state=await db.verifyBackup(v)
  toast('')
  const personal=state.tasks.filter(t=>t.owner==='me').length
  show('Копия проверена','<p>Личных задач — '+personal+'<br>Поручений — '+(state.tasks.length-personal)+'<br>Проектов — '+state.projects.length+'<br>Деятельностей — '+state.activities.length+'<br>Вех — '+state.milestones.length+'<br>Отчётов — '+state.reports.length+'<br>Событий — '+state.events.length+'</p><p>Восстановление создаст отдельную папку для сверки. Рабочие записи сохранятся.</p>',
   async()=>{const name='restores/'+id();await adapter.ensureDir(name);await db.restore(v,subfolder(adapter,name));toast('');show('Сверка пройдена','<p>Создана отдельная копия в '+(ui.live?'папке приложения на Диске':'деморежиме')+'.</p><code>'+esc(name)+'</code>')},'Восстановить отдельно')
 },'Проверяю копию…')
}
app.addEventListener('change',e=>{
 if(e.target.id!=='appearance-mode')return
 if(!themes.set(e.target.value))toast('Оформление сохранится до перезагрузки страницы')
 ui.theme=themes.mode
})
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]')
 if(b?.matches('a[data-act=planDetail]')){
  if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return
  e.preventDefault()
 }
 if(!b||busy||ui.ending)return
 if(ui.booting){
  const {act,value}=b.dataset
  if(act==='go')return openEarly(value)
  if(act==='menu')return shell.toggle()
  if(act==='logout')return logout()
  if(!ui.independent||!(/^(note|finance)/.test(act)||act==='close'))return
 }
 if(ui.recovery&&!['close','logout','connect','refresh','older','verify','checkDisk','probe'].includes(b.dataset.act))return
 try{
  const {act,value=''}=b.dataset
  if(b.closest('#sections')&&act!=='menu')shell.toggle(false)
  if(act==='homeGroup')openHomeGroup(b)
  else if(Object.hasOwn(actions,act))actions[act](value)
  else if(calendarNavigate(act,value,ui,db.state))render()
 }catch(error){failure(error)}
})
document.addEventListener('keydown',e=>{
 if(e.target.matches?.('.service-tabs [role=tab]')&&!busy&&!e.altKey&&!e.metaKey&&!e.ctrlKey){
  const choices=[...e.target.parentElement.querySelectorAll('[role=tab]')],i=choices.indexOf(e.target),n=choices.length
  const index=({ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1})[e.key]
  if(Number.isInteger(index)){e.preventDefault();selectServiceTab(choices[index].dataset.value);return}
 }
 if(!notebook.open&&(e.ctrlKey||e.metaKey)&&e.code==='KeyK'){
  e.preventDefault()
  if(db&&!ui.booting&&!ui.recovery&&!document.querySelector('dialog[open]')&&!busy){shell.toggle(false,false);search()}
 }
})
app.onchange=e=>{
 if(e.target.id!=='plan-search'&&planner.change(e.target))return
 if(e.target.id==='calDate'&&calendarNavigate('calDate',e.target.value,ui,db.state))render()
 if(['filter','scope','agentFilter'].includes(e.target.id)){ui[e.target.id]=e.target.value;ui.collapsed.clear();planner.remember();render()}
}
function rememberRoute(){
 const lazy=location.hash.match(/^#(notes|finance|note\/[\w-]{1,200})$/)
 if(lazy){
  sessionStorage.setItem('masterapp.target',lazy[1])
  history.replaceState(null,'',location.pathname)
  return
 }
 const plan=readPlanRoute(location.hash)
 if(plan)sessionStorage.setItem('masterapp.target','plan/'+plan.path)
 const target=location.hash.match(/^#(?:task\/([\w-]{1,128})|calendar\/changes\/([\w-]{1,128}))$/)
 if(target)sessionStorage.setItem('masterapp.target',target[1]?'task/'+target[1]:'calendar/'+target[2])
 if(target||location.hash==='#home')history.replaceState(null,'',location.pathname)
}
function route(){
 rememberRoute()
 const pending=sessionStorage.getItem('masterapp.target')
 if(!pending)return
 if(independent(pending)||pending.startsWith('note/')){
  sessionStorage.removeItem('masterapp.target')
  const page=pending==='finance'?'finance':'notes'
  if(ui.page!==page)go(page)
  if(pending.startsWith('note/'))notebook.actions.noteOpen(pending.slice(5))
  return
 }
 if(pending.startsWith('plan/')){
  sessionStorage.removeItem('masterapp.target')
  const path=pending.slice(5)
  if(path.startsWith('task/')&&task(path.slice(5))?.owner==='dot'){
   history.replaceState(null,'',location.pathname)
   go('log')
   return editTask(task(path.slice(5)))
  }
  return planner.navigate(path,true)
 }
 if(!ui.live)return login()
 sessionStorage.removeItem('masterapp.target')
 if(pending.startsWith('calendar/')){
  go('calendar')
  return guarded(async()=>{await calendar.refresh(adapter);calendar.actions.calChanges(pending.slice(9))})
 }
 const key=pending.startsWith('task/')?pending.slice(5):pending
 if(task(key)?.owner==='dot'){go('log');editTask(task(key))}
 else planner.navigate('task/'+key,true)
}
function endPreview(){
 ui.booting=false
 delete app.dataset.preview
 document.body.classList.remove('menu')
}
function openEarly(page){
 if(!Object.hasOwn(sections,page))return
 shell.reset()
 ui.nextPage=page
 ui.independent=!!(ui.live&&db&&independent(page))
 if(ui.independent){
  delete app.dataset.preview
  ui.dotRead??=new Set()
  go(page)
 }else{
  if(ui.page==='finance')finance.mount(null)
  preview.draw()
 }
}
async function start(){
 const mode=sessionStorage.getItem('masterapp.mode')
 const isNewLogin=isCallback()
 ui.booting=true
 preview.draw()
 let access
 if(isNewLogin){
  if(awaitingPair()){
   try{return receipt(await completePair(redirect))}
   catch(e){return welcome(e.message)}
  }
  try{
   access=await openDisk(revoked)
  }catch(e){sessionStorage.removeItem('masterapp.mode');return welcome(e.message)}
 }else if(mode==='demo'&&!/^#(?:task|calendar)\//.test(location.hash)){
  adapter=new Demo()
  db=new Store(adapter)
  await db.init()
  await populate(db)
 }else{
  cancelPair()
  rememberRoute()
  try{access=await restoreDisk(revoked)}
  catch(e){
   sessionStorage.removeItem('masterapp.mode')
   if(!e.retry)return welcome(e.message)
   ui.retrying=true
   endPreview()
   app.innerHTML='<div class="welcome"><section class="glass"><div class="signin">'+
    '<h1>Мастер-апп</h1><p role="alert">'+esc(e.message)+'</p>'+
    btn('retrySession','Повторить','primary')+btn('logout','Выйти','textlink')+'</div></section></div>'
   window.addEventListener('online',()=>{if(!ui.ending)location.reload()},{once:true})
   return
  }
  if(!access){
   const type=performance.getEntriesByType('navigation')[0]?.type
   sessionStorage.removeItem('masterapp.mode')
   if((mode==='disk'&&type==='reload')||(ui.quickLogin&&type!=='back_forward')){
    return connect().catch(e=>welcome(e.message))
   }
   return welcome()
  }
 }
 if(access){
  if(ui.ending)return
  adapter=access.disk
  ui.sessionId=access.id
  ui.owner=access.owner
  if(isNewLogin)finance.changed()
  ui.live=true
  if(access.id){
   ui.quickLogin=false
   try{localStorage.removeItem(quickLoginKey)}catch{}
  }
  sessionStorage.setItem('masterapp.mode',access.id?'remembered':'disk')
  db=new Store(adapter)
  const current=async()=>!access.id||(access.expiresAt>Date.now()&&await isCurrentSession(access.id))
  if(!await current()||ui.ending)return leaveSession()
  if(access.id){
   const checkExpiry=()=>{
    if(ui.ending)return
    const left=access.expiresAt-Date.now()
    if(left<=0)return void logout(true)
    setTimeout(checkExpiry,Math.min(left,2147483647))
   }
   checkExpiry()
  }
  calendar.refresh(adapter,true)
  preview.begin(access.id,current)
  const pending=sessionStorage.getItem('masterapp.target')
  if(independent(pending))ui.nextPage=pending
  if(pending?.startsWith('note/'))ui.nextPage='notes'
  if(independent(ui.nextPage))openEarly(ui.nextPage)
  try{await db.init({onPreview:preview.snapshot})}
  catch(e){ui.recovery=true;ui.failed='Не удалось открыть рабочий журнал. '+e.message}
  if(ui.ending)return
  if(!await current())return leaveSession()
 }
 ui.dotRead=new Set()
 ui.dotDoneSince=new Date().toISOString()
 endPreview()
 if(!ui.live)calendar.refresh(adapter,true)
 if(!ui.recovery){
  ui.read=new Date()
  preview.save(db.state)
  inbox.start()
 }
 if(ui.independent&&!ui.recovery)render({background:true})
 else go(ui.recovery?'service':ui.nextPage||'home')
 if(access?.notice)toast(access.notice)
 if(!ui.recovery)route()
 if(!ui.recovery)exchangeDot()
 window.addEventListener('hashchange',route)
 document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&!ui.recovery)calendar.onMinute()
 })
 setInterval(()=>{
  if(document.hidden||ui.recovery)return
  if(ui.page==='calendar'||ui.page==='home')updateCalendarClocks(app,ui)
  calendar.onMinute()
 },1000)
 if(ui.live){
  navigator.serviceWorker?.addEventListener?.('message',event=>{
   const {type,hash,until}=event.data||{}
   const port=event.ports?.[0]
   if(!port||type!=='masterapp-open'||event.source?.scriptURL!==redirect+'sw.js')return
   if(!Number.isFinite(until)||until<Date.now()||busy||modal.open||notebook.open||ui.recovery||
      typeof hash!=='string'||!/^#(?:home|(?:task|calendar\/changes)\/[\w-]{1,128})$/.test(hash)){
    port.postMessage(false)
    return
   }
   if(hash==='#home')go('home')
   else{
    history.replaceState(null,'',hash)
    route()
   }
   port.postMessage(true)
  })
  // Refresh an existing notification handler without requesting push permission.
  navigator.serviceWorker?.getRegistration?.(redirect).then(reg=>{
   if(reg?.scope===redirect)return reg.update()
  }).catch(()=>{})
  const check=()=>{
   if(document.hidden||modal.open||busy)return
   if(Date.now()-ui.read>30000)sync().catch(failure)
   else if(showsResources())updateHealth().catch(failure)
  }
  document.addEventListener('visibilitychange',()=>{
   // Re-evaluate elapsed deadlines even when a dialog defers network requests.
   if(!document.hidden&&(ui.health?.clore||ui.health?.resources)){
    ui.healthChecked=0
    render()
    if(!modal.open&&!busy&&!showsResources()&&Date.now()-ui.read<=30000)updateHealth(true).catch(failure)
   }
   check()
  })
  window.addEventListener('online',check)
  // Revalidate a frozen page before it can show the previous account again.
  window.addEventListener('pagehide',e=>{
   if(e.persisted){
    document.body.hidden=true
    sessionStorage.removeItem('masterapp.mode')
   }
  })
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
  setInterval(check,60000)
 }
}
start().catch(e=>{endPreview();app.innerHTML='<div class="splash">Не удалось открыть приложение. '+esc(e.message)+btn('retrySession','Повторить','outline')+'</div>'})
