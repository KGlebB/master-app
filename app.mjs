import {Store} from './lib/store.mjs'
import {dialogEntry,acceptEntry} from './lib/dialog.mjs'
import {syncDot,decideDot} from './lib/dot.mjs'
import {dotGuide,dotReadme} from './lib/dot-guide.mjs'
import {probeDot} from './lib/dot-probe.mjs'
import {Demo,populate,subfolder} from './lib/local.mjs'
import {isCallback,connect,openDisk,testWrite,redirect} from './connection.mjs'
import {probe} from './lib/probe.mjs'
import {awaitingPair,completePair,parsePair,setupPair,cancelPair} from './lib/pair.mjs'
import {togglePush,pushStatus} from './lib/notifications.mjs'
import {esc,icon,btn,ib,link,statuses,assignmentStatuses,priorities,agents,owners,sections,options,dateTime,empty,taskRow,events,eventTitle,attention,dashboard,today,dot} from './views.mjs'

const $=sel=>document.querySelector(sel),app=$('#app'),modal=$('#modal')
const ui={page:'home',filter:'active',projectFilter:'',project:'',prTab:'active',agent:'dot',log:'assignments',agentFilter:'all',agentProject:'',limit:60,live:false,read:null,write:null,failed:'',health:null,backups:null,backupLimit:5}
let adapter,db,toastTimer,busy=false,formAction
const id=()=>crypto.randomUUID()
const task=v=>db.state.tasks.find(t=>t.id===v)
const project=v=>db.state.projects.find(p=>p.id===v)

function safeReader(){
 const state=db.state
 const text=(name,value)=>value!=null && value!==''?'<p>'+esc(name)+' · '+esc(value)+'</p>':''
 const projectList=[...state.projects,...state.activities,...state.tasks]
 const title=key=>projectList.find(t=>t.id===key)?.title||key
 const group=(name,items)=>'<section class="panel"><h2>'+name+' · '+items.length+'</h2>'+items.map(t=>
 '<details><summary>'+esc(t.title)+'</summary>'+text('ID',t.id)+text('Статус',statuses[t.status])+text('Срок',t.due)+text('Агент',agents[t.owner]?.name)+
 text('Деятельность',title(t.activityId))+text('Проект',title(t.projectId))+text('Привязка',title(t.placement?.slice(2)))+
 text('Родитель',title(t.parentId))+text('Предшественники',t.afterIds?.map(title).join(', '))+text('Задачи',t.taskIds?.map(title).join(', '))+
 text('Поручение',title(t.taskId))+text('Достигнута',t.achievedAt)+text('Готовность, %',t.progress)+
 text('Активно, мин',t.activeMinutes)+text('Прогноз',t.eta)+text('Заметки',t.notes)+link(t.url)+'</details>').join('')+'</section>'
 return '<main class="recovery"><header><h1>Мастер-апп · Просмотр</h1>'+btn('refresh','Обновить','outline')+btn('logout','Выйти','outline')+'</header>'+
 '<p class="warning">Данные нового формата. Для редактирования обновите страницу после выхода полной версии.</p><article class="grid">'+
 group('Деятельность',state.activities)+group('Проекты',state.projects)+group('Задачи',state.tasks.filter(t=>t.owner==='me'))+
 group('Вехи',state.milestones)+group('Поручения',state.tasks.filter(t=>t.owner==='dot'))+group('Отчёты',state.reports)+'</article></main>'
}

const render=()=>{if(db)app.innerHTML=db.hasV2?safeReader():dashboard(db.state,ui)}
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
 if(!modal.open){modal.replaceChildren();formAction=undefined}
})
function saved(message){
 ui.failed='';ui.write=ui.read=new Date()
 modal.close()
 render()
 exchangeDot()
 toast(db.state.conflicts.length?'Есть разногласия. Выберите значение в уведомлениях.':message||(ui.live?'Сохранено на Диске':'Сохранено в деморежиме этой вкладки'))
}
function saveForm(kind,key,base,convert=(d)=>d){
 let opId=id(),prev
 return async (data,all)=>{
  const changes=convert(data,all)
  const request=JSON.stringify(changes)
  if(prev&&prev!==request)opId=id()
  prev=request
  await db.save(kind,key,changes,{opId,base})
  saved()
 }
}
const field=(name,label,value='',type='text',extra='')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>'
const select=(name,label,values,value)=>'<label>'+label+'<select name="'+name+'">'+options(values,value)+'</select></label>'
const moreFields=t=>'<label>Описание<textarea rows="2" name="notes" maxlength="8000">'+esc(t.notes)+'</textarea></label>'+field('url','Ссылка на результат',t.url,'url','placeholder="https://"')
const group=(...controls)=>'<div class="pair">'+controls.join('')+'</div>'
const labels=records=>Object.fromEntries([['','Без привязки'],...records.map(p=>[p.id,p.title])])
const archive=(t,kind)=>t.id?btn('archive',icon(t.archived?'ArchiveRestore':'Archive',16)+(t.archived?'Вернуть':'В архив'),'textlink',kind+'/'+t.id):''
function editTask(t={},preset='me'){
 const key=t.id||id(),owner=t.owner||preset,agent=agents[owner]
 const refs=t.projectIds||[ui.project||(ui.page==='tasks'?ui.projectFilter:ui.page==='log'&&agent?ui.agentProject:'')].filter(Boolean)
 const choices=db.state.projects.filter(p=>!p.archived||refs.includes(p.id))
 show(agent?(t.id?'Поручение':'Новое поручение')+' · '+agent.name:t.id?'Задача':'Новая задача',
  field('title','Название',t.title,'text','required maxlength="300" placeholder="Что нужно сделать?"')+
  select('status','Статус',agent?assignmentStatuses:statuses,t.status)+
  (agent?'<p>Поручение передайте в диалоге с '+esc(agent.name)+'. Здесь ведётся учёт работы.</p>':'')+
  group(field('due','Срок',t.due,'date'),select('priority','Приоритет',priorities,t.priority))+
  (choices.length?'<fieldset><legend>Проекты</legend>'+choices.map(p=>'<label class="chip"><input type="checkbox" name="projectIds" value="'+esc(p.id)+'" '+(refs.includes(p.id)?'checked':'')+'>'+dot(p)+esc(p.title)+'</label>').join('')+'</fieldset>':'')+
  moreFields(t)+(t.id?'<div class="boxid">ID '+esc(t.id)+' '+link(t.url)+'</div>'+btn('history',icon('History',16)+'История','textlink',t.id):''),
  saveForm('task',key,t.id?t:undefined,(d,a)=>({...d,...(!t.id?{owner}:{}),projectIds:a.getAll('projectIds')})),t.id?'Сохранить':agent?'Создать поручение':'Создать задачу',archive(t,'task'))
}
function editProject(p={}){
 show(p.id?'Изменить проект':'Новый проект',field('title','Название',p.title,'text','required maxlength="250"')+
 field('stage','Текущий этап',p.stage,'text','maxlength="150"')+moreFields(p),
 saveForm('project',p.id||id(),p.id?p:undefined),p.id?'Сохранить':'Создать проект',archive(p,'project'))
}
function receive(){
 const example='{"type":"task","key":"review_4k6pc32","title":"Проверить план"}'
 show('Запись из диалога','<p>Вставьте одну запись dot или выбранную запись ChatGPT. Для личной задачи укажите только формулировку и срок. Данные писем сюда не копируйте.</p>'+
  '<label>Запись JSON<textarea name="entry" required rows="5" maxlength="4000" placeholder="'+esc(example)+'"></textarea></label>'+
  '<details><summary>Формат</summary><code>'+esc(example)+'</code><p>Для личной задачи укажите тип personal. Для этапа работы укажите тип event и taskId из карточки. Повторяйте один и тот же key только при повторной отправке той же записи.</p></details>'+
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
 group(select('taskId',personal?'Задача':'Поручение '+agents[ui.agent].name,personal?{[taskId]:task(taskId).title}:labels(targets),taskId),select('projectId','Проект',labels(db.state.projects)))+moreFields({})+
 '<p>Автор записи — владелец. Пустое время означает момент сохранения.</p>',
 saveForm('event',id(),undefined,d=>({...d,at:d.at?new Date(d.at).toISOString():''})),'Добавить')
}
function openEvent(e){
 const t=task(e.taskId),p=project(e.projectId)
 show('Запись журнала','<h3>'+esc(eventTitle(e,t))+'</h3><p class="notes">'+esc(e.notes)+'</p><p>Автор — '+authorName(e.author)+'<br>Событие — '+dateTime(e.at)+'<br>Записано — '+dateTime(e.recordedAt)+'</p>'+
 (e.changes?.due!==undefined?'<p>Срок — '+esc(e.changes.due||'без срока')+'</p>':'')+
 (e.changes?.status?'<p>Статус — '+(agents[t?.owner]?assignmentStatuses:statuses)[e.changes.status]+'</p>':'')+
 link(e.url)+(t?btn('editTask',icon('SquareCheckBig')+esc(t.title),'notice',t.id):'')+
 (p?btn('project',icon('Folder')+esc(p.title),'notice',p.id):''))
}
function search(){
 show('Поиск по всем разделам','<input aria-label="Запрос" type="search" placeholder="Проекты, поручения, задачи и события"><div id="found"></div>')
 const input=modal.querySelector('input')
 input.oninput=()=>{
  const q=input.value.trim().toLocaleLowerCase()
  const match=item=>(item.title+' '+item.notes).toLocaleLowerCase().includes(q)
  const results=[...db.state.tasks.filter(match).map(t=>taskRow(t,db.state,true)),...db.state.projects.filter(match).map(p=>btn('project',dot(p)+esc(p.title),'notice',p.id))]
  $('#found').innerHTML=q?(results.slice(0,25).join('')+db.state.events.filter(e=>e.kind==='event'&&match(e)).slice(0,15).map(e=>events([e],db.state)).join('')||empty('Нет совпадений','Search')):''
 }
}
function login(){
 show('Подключить Яндекс Диск','<p>Данные будут храниться в личной папке приложения. Демонстрационные записи останутся в этой вкладке.</p>'+
 '<p>Для синхронизации войдите в тот же аккаунт Яндекса на каждом устройстве.</p>',
 async()=>{await connect()},'Войти через Яндекс ID')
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
 app.innerHTML='<div class="welcome"><section><div class="signin paired"><h1>Ответ для исполнителя</h1>'+
 '<p>Передайте эту зашифрованную строку команде pair-finish на устройстве '+esc(id.slice(0,8))+'. После подтверждения в терминале вернитесь на сайт.</p>'+
 '<label>Зашифрованный ответ<textarea readonly rows="6" spellcheck="false">'+esc(receipt)+'</textarea></label>'+
 btn('signin','Вернуться в Мастер-апп','primary')+'</div></section></div>'
}
function welcome(error=''){
 document.title='Мастер-апп · Вход'
 app.innerHTML='<div class="welcome"><section><div class="vista"></div><div class="signin">'+
 '<div class="brand"><img src="./mark.svg" width="40" height="40" alt="">Мастер-апп</div>'+
 '<h1>Личное пространство</h1><p>Войдите, чтобы открыть проекты, агентов и личные задачи на любом устройстве.</p>'+
 (error?'<p role="alert" class="late">'+esc(error)+'</p>':'')+
 btn('signin','<span class="ya" aria-hidden="true">Я</span>Войти через Яндекс ID','primary')+
 btn('demo','Открыть демоверсию'+icon('ArrowRight',16),'textlink')+
 '<small>'+icon('LockKeyhole',15)+'Доступ только к папке MasterApp на Яндекс Диске</small></div></section></div>'
}
function confirmProbe(){
 show('Проверка синхронизации','<p>В отдельной папке checks на Диске будут созданы два тестовых проекта и одна задача. Два клиента этой вкладки проверят срок, завершение, резервную копию и восстановление.</p><p>Тестовые файлы останутся в папке проверки. Рабочие записи сохранятся без изменений.</p>',
  async()=>{
   const start=performance.now()
   const result=await probe(adapter,label=>{$('#error').textContent=label+'…'})
   toast('')
   show('Проверка пройдена','<p>Одна задача в двух проектах. Сверено событий — '+result.count+'. Копия восстановлена в тестовой папке.</p>'+
    '<div>'+result.measurements.map(m=>'<div class="kv"><span>'+esc(m.label)+'</span><b>'+m.ms+' мс</b></div>').join('')+'</div>'+
    '<strong>Общее время — '+((performance.now()-start)/1000).toFixed(1)+' с</strong><code>app:/'+esc(result.folder)+'</code>')
  },'Начать проверку')
}
async function updateHealth(force=false){
 if(!ui.live||(!force&&Date.now()-(ui.healthChecked||0)<300000))return
 const read=async path=>{try{return JSON.parse(await adapter.read(path))}catch(e){if(e.status===404)return null;throw e}}
 const current=ui.healthRequest=(ui.healthRequest||0)+1
 let next
 try{
  const [worker,health]=await Promise.all([read('service/worker.json'),read('service/health.json')])
  if(worker?.id&&worker.id===health?.id)next={...health,assigned:true}
  else next=worker?.id?{id:worker.id,assigned:true,registeredAt:worker.registeredAt}:null
 }catch{next={error:'Не удалось прочитать отчёт исполнителя.'}}
 if(current!==ui.healthRequest)return
 const changed=JSON.stringify(ui.health)!==JSON.stringify(next)
 ui.health=next
 ui.healthChecked=Date.now()
 if(changed&&ui.page==='home'&&!modal.open)render()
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
  updateHealth(true).then(()=>{if(ui.page==='service')render()}).catch(failure)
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
 try{if(ui.recovery)await db.init();else await db.refresh();ui.recovery=false;ui.read=new Date();ui.failed=''}
 catch(e){ui.failed=e.message;throw e}
 finally{render()}
 await exchangeDot()
 if(ui.page==='service')await serviceInfo()
 else await updateHealth()
}
function go(page,project=''){
 modal.close()
 document.body.classList.remove('menu')
 ui.page=page
 ui.project=project
 document.title=sections[page][0]+' · Мастер-апп'
 render()
 window.scrollTo(0,0)
 if(page==='service')serviceInfo().catch(failure)
 else if(page==='home')updateHealth().catch(failure)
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
 const name=({title:'Название',due:'Срок',owner:'Исполнитель',priority:'Приоритет',notes:'Описание',projectIds:'Проекты',status:'Статус',url:'Ссылка',archived:'Архив',stage:'Этап',timeZone:'Часовой пояс'})[c.field]||c.field
 const value=x=>Array.isArray(x)?x.map(i=>project(i)?.title||i).join(', '):(typeof x==='boolean'?x?'Да':'Нет':({status:statuses,priority:priorities,owner:owners})[c.field]?.[x]||x)
 show('Выберите версию','<h3>'+esc(task(c.recordId)?.title||project(c.recordId)?.title||'Настройки')+'</h3><p>'+esc(name)+'</p>'+
 c.values.map((x,i)=>'<label class="choice"><input required type="radio" name="choice" value="'+i+'">'+esc(value(x)||'Пустое значение')+'</label>').join(''),
 async d=>{await db.resolve(c.id,c.values[d.choice]);saved()})
}
function create(){
 const choice=(action,label,symbol,value='')=>btn(action,icon(symbol,20)+label+icon('ChevronRight',16),'notice',value)
 show('Создать','<div class="create-menu">'+choice('addProject','Проект','FolderOpen')+
  choice('addAssignment','Поручение для '+agents[ui.agent].name,'Bot',ui.agent)+
  choice('addTask','Личная задача','SquareCheckBig')+choice('addEvent','Запись журнала','History')+'</div>')
}
function agentHelp(){
 show('Как работает dot','<p>Давайте поручения в чате. Агент может записывать их прямо на Яндекс Диск, даже когда сайт закрыт и сервер выключен.</p>'+
  '<ol class="guide"><li>Скопируйте инструкцию в диалог с dot. Ему нужен доступ на чтение и запись в «Приложения/MasterApp/dot».</li>'+
  '<li>Для каждого изменения dot сохраняет файл в <b>inbox</b>. При открытии и обновлении сайт проверяет файлы и вносит поручения, этапы и результаты в журнал.</li>'+
  '<li>Личные задачи появятся только после вашего подтверждения в «Агентах».</li></ol>'+
  '<details class="prompt"><summary>Инструкция для чата с dot</summary><p class="notes">'+esc(dotGuide)+'</p></details>'+
  btn('copyGuide',icon('Copy',16)+'Скопировать инструкцию','outline')+'<span role="status" id="copyResult"></span>'+
  '<details><summary>Формат файлов и примеры</summary><p class="notes">'+esc(dotReadme.slice(dotReadme.indexOf('Пути указаны')))+'</p></details>'+
  (ui.live?btn('dotProbe',icon('FileCheck2',16)+'Проверить обмен с Диском','textlink'):'<p>В деморежиме обмен с Диском выключен.</p>'))
}
function confirmDotProbe(){
 show('Проверка обмена с Диском','<p>В отдельной папке checks появятся тестовые файлы. Сайт проверит прямую запись, повторное чтение и защиту от дублей. Рабочие карточки останутся без изменений.</p><p>Проверка использует доступ сайта к Диску. Права чата dot проверяются отдельно.</p>',
  async()=>{
   const path=await probeDot(adapter,label=>{$('#error').textContent=label+'…'})
   toast('')
   show('Обмен проверен','<p>Поручение, этап и завершение прочитаны повторно без дублей. Личная задача осталась на подтверждении.</p><code>app:/'+esc(path)+'</code>')
  },'Начать проверку')
}
let exchange=Promise.resolve()
function exchangeDot(){
 if(!ui.live||ui.recovery||db.hasV2)return Promise.resolve()
 const run=async()=>{
  if(ui.recovery)return
  try{
   const report=await syncDot(db,adapter)
   ui.dot={...report,at:new Date()}
  }catch(e){
   ui.dot={...ui.dot,failed:true}
   console.warn('Не удалось завершить обмен dot.',e.status??'')
  }
  if(!ui.recovery)render()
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
 menu:()=>document.body.classList.toggle('menu'),close:()=>modal.close(),
 go:v=>{
  if(v==='tasks')Object.assign(ui,{filter:'active',projectFilter:''})
  if(v==='log')Object.assign(ui,{log:'assignments',agentFilter:'all',agentProject:'',limit:60})
  if(v==='projects')ui.prTab='active'
  go(v)
 },
 create,agentHelp,copyGuide,dotProbe:confirmDotProbe,allEvents:v=>allEvents(Number(v)||40),
 approveDot:v=>decide(v,true),rejectDot:v=>decide(v,false),
 agent:v=>{ui.agent=v;actions.go('log')},
 log:v=>{ui.log=v;ui.limit=60;render()},more:()=>{ui.limit+=60;render()},
 prTab:v=>{ui.prTab=v;render()},project:v=>go('projects',v),projects:()=>go('projects'),
 addProject:()=>editProject(),editProject:v=>editProject(project(v)),
 addTask:()=>editTask(),addAssignment:v=>editTask({},v),editTask:v=>editTask(task(v)),
 addEvent:v=>newEvent(v),event:v=>openEvent(db.state.events.find(e=>e.id===v)),
 history:v=>show(agents[task(v)?.owner]?'История поручения':'История задачи',btn('addEvent',icon('Plus')+'Добавить запись','outline',v)+events(db.state.events.filter(e=>e.taskId===v),db.state)),
 search,conflict,receive,
 alerts:()=>show('Требует внимания',attention(db.state,ui,true).html),
 connect:()=>login(),probe:confirmProbe,pair,
 signin:()=>guarded(async()=>{cancelPair();await connect()},'Переход к Яндекс ID…'),
 demo:()=>{sessionStorage.setItem('masterapp.mode','demo');sessionStorage.removeItem('masterapp.target');location.replace(redirect)},
 logout:()=>{ui.pushOperation?.abort();sessionStorage.removeItem('masterapp.mode');sessionStorage.removeItem('masterapp.target');location.replace(redirect)},
 toggle:v=>quick('task',task(v),{status:task(v).status==='done'?'todo':'done'}),
 archive:v=>{const [kind,key]=v.split('/'),record=kind==='task'?task(key):project(key);quick(kind,record,{archived:!record.archived})},
 flag:v=>show('Приоритет задачи',select('priority','Приоритет',priorities,task(v).priority),saveForm('task',v,task(v))),
 due:v=>show('Перенести срок',field('due','Дата',task(v).due,'date')+
  '<div class="actions">'+btn('setDate','Сегодня','outline','0')+btn('setDate','Завтра','outline','1')+btn('setDate','Без срока','outline')+'</div>',saveForm('task',v,task(v))),
 setDate:v=>modal.querySelector('input').value=v?today(db.state.settings,Number(v)):'',
 zone:()=>show('Часовой пояс',field('timeZone','Часовой пояс для сроков и напоминаний',db.state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone,'text','required list="zones"')+
  '<datalist id="zones">'+options(Object.fromEntries((Intl.supportedValuesOf?.('timeZone')||['Europe/Moscow','UTC']).map(z=>[z,z])))+'</datalist>',
  saveForm('settings','main',db.state.settings.id?db.state.settings:undefined)),
 refresh:()=>guarded(async()=>{await sync();toast(ui.dot?.failed?'Журнал обновлён. Проверьте обмен в «Агентах».':'Данные обновлены')},'Синхронизация…'),
 older:()=>guarded(async()=>{ui.backupLimit+=10;await serviceInfo()}),
 push:changePush,
 checkDisk:()=>guarded(async()=>{await testWrite(adapter);saved('Запись и повторное чтение совпали')},'Проверяю запись…'),
 backup:()=>guarded(async()=>{
  try{await db.backup();ui.manualBackupError='';saved('Копия создана и прочитана повторно');await serviceInfo()}
  catch(e){ui.manualBackupError='Ошибка резервного копирования. '+e.message;render();throw e}
 },'Создаётся копия…'),
 verify:v=>guarded(async()=>{
  const state=await db.verifyBackup(v)
  toast('')
  const personal=state.tasks.filter(t=>t.owner==='me').length
  show('Копия проверена','<p>Личных задач — '+personal+'<br>Поручений — '+(state.tasks.length-personal)+'<br>Проектов — '+state.projects.length+'<br>Событий — '+state.events.length+'</p><p>Восстановление создаст отдельную папку для сверки. Рабочие записи сохранятся.</p>',
   async()=>{const name='restores/'+id();await adapter.ensureDir(name);await db.restore(v,subfolder(adapter,name));toast('');show('Сверка пройдена','<p>Создана отдельная копия в '+(ui.live?'папке приложения на Диске':'деморежиме')+'.</p><code>'+esc(name)+'</code>')},'Восстановить отдельно')
 },'Проверяю копию…')
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]')
 if(!b||busy||db?.hasV2&&!['close','refresh','logout'].includes(b.dataset.act))return
 if(ui.recovery&&!['close','logout','connect','refresh','older','verify','checkDisk','probe'].includes(b.dataset.act))return
 try{actions[b.dataset.act](b.dataset.value||'')}catch(error){failure(error)}
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')document.body.classList.remove('menu')
 if((e.ctrlKey||e.metaKey)&&e.code==='KeyK'){e.preventDefault();if(db&&!db.hasV2&&!ui.recovery&&!modal.open&&!busy)search()}
})
app.onchange=e=>{if(['filter','projectFilter','agentFilter','agentProject'].includes(e.target.id)){ui[e.target.id]=e.target.value;render()}}
function route(){
 if(db?.hasV2)return
 const key=location.hash.match(/^#task\/([\w-]+)$/)?.[1]
 if(key)sessionStorage.setItem('masterapp.target',key)
 if(key||location.hash==='#home')history.replaceState(null,'',location.pathname)
 const pending=sessionStorage.getItem('masterapp.target')
 if(!pending)return
 if(!ui.live)return login()
 sessionStorage.removeItem('masterapp.target')
 if(task(pending))editTask(task(pending))
 else toast('Задача недоступна')
}
async function start(){
 const mode=sessionStorage.getItem('masterapp.mode')
 if(isCallback()){
  if(awaitingPair()){
   try{return receipt(await completePair(redirect))}
   catch(e){return welcome(e.message)}
  }
  try{
   adapter=await openDisk()
  }catch(e){sessionStorage.removeItem('masterapp.mode');return welcome(e.message)}
  ui.live=true
  sessionStorage.setItem('masterapp.mode','disk')
  db=new Store(adapter,{legacy:true})
  try{await db.init()}
  catch(e){ui.recovery=true;ui.failed='Не удалось открыть рабочий журнал. '+e.message}
 }else if(mode==='disk' && performance.getEntriesByType('navigation')[0]?.type==='reload'){
  cancelPair()
  sessionStorage.removeItem('masterapp.mode')
  return connect().catch(e=>welcome(e.message))
 }else if(mode==='demo'&&!location.hash.startsWith('#task/')){
  adapter=new Demo()
  db=new Store(adapter,{legacy:true})
  await db.init()
  await populate(db)
 }else{
  cancelPair()
  const key=location.hash.match(/^#task\/([\w-]+)$/)?.[1]
  if(key){sessionStorage.setItem('masterapp.target',key);history.replaceState(null,'',location.pathname)}
  return welcome()
 }
 if(!ui.recovery)ui.read=new Date()
 go(ui.recovery?'service':'home')
 if(!ui.recovery)route()
 if(!ui.recovery)exchangeDot()
 window.addEventListener('hashchange',route)
 if(ui.live){
  const check=()=>{if(!document.hidden&&!modal.open&&!busy&&Date.now()-ui.read>30000)sync().catch(failure)}
  document.addEventListener('visibilitychange',check)
  window.addEventListener('online',check)
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
  setInterval(check,60000)
 }
}
start().catch(e=>{app.innerHTML='<div class="splash">Не удалось открыть приложение. '+esc(e.message)+btn('logout','Повторить','outline')+'</div>'})
