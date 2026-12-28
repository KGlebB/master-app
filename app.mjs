import {Store} from './lib/store.mjs'
import {dialogEntry,acceptEntry} from './lib/dialog.mjs'
import {Demo,populate,subfolder} from './lib/local.mjs'
import {isCallback,connect,getClient,openDisk,testWrite,redirect} from './connection.mjs'
import {togglePush,pushStatus} from './lib/notifications.mjs'
import {esc,icon,btn,ib,link,statuses,priorities,owners,sections,options,dateTime,empty,taskRow,events,attention,dashboard,today,dot} from './views.mjs'

const $=sel=>document.querySelector(sel),app=$('#app'),modal=$('#modal')
const ui={page:'home',home:'all',owner:'me',filter:'active',projectFilter:'',project:'',prTab:'active',log:'dot',limit:60,live:false,read:null,write:null,failed:'',health:null,backups:null,backupLimit:5}
let adapter,db,toastTimer,busy=false,formAction
const id=()=>crypto.randomUUID()
const task=v=>db.state.tasks.find(t=>t.id===v)
const project=v=>db.state.projects.find(p=>p.id===v)
const render=()=>{app.innerHTML=dashboard(db.state,ui)}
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
 if(e.retryable||e.status===0||e.status===401){ui.failed='Синхронизация не подтверждена. '+msg;render()}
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
function editTask(t={},preset=''){
 const key=t.id||id(),initial=t.owner||preset||(ui.page==='tasks'&&ui.owner==='dot'?'dot':'me')
 const refs=t.projectIds||[ui.project||(ui.page==='tasks'?ui.projectFilter:'')].filter(Boolean)
 const choices=db.state.projects.filter(p=>!p.archived||refs.includes(p.id))
 show(t.id?'Задача':'Новая задача',
  field('title','Название',t.title,'text','required maxlength="300" placeholder="Что нужно сделать?"')+
  group(select('owner','Исполнитель',{me:'Я',dot:'dot'},initial),select('status','Статус',statuses,t.status))+
  '<p id="dotHelp" '+(initial==='dot'?'':'hidden')+'>Запись учитывает работу dot. Поручения передавайте в диалоге.</p>'+
  group(field('due','Срок',t.due,'date'),select('priority','Приоритет',priorities,t.priority))+
  (choices.length?'<fieldset><legend>Проекты</legend>'+choices.map(p=>'<label class="chip"><input type="checkbox" name="projectIds" value="'+esc(p.id)+'" '+(refs.includes(p.id)?'checked':'')+'>'+dot(p)+esc(p.title)+'</label>').join('')+'</fieldset>':'')+
  moreFields(t)+(t.id?'<div class="boxid">ID '+esc(t.id)+' '+link(t.url)+'</div>'+btn('history',icon('History',16)+'История','textlink',t.id):''),
  saveForm('task',key,t.id?t:undefined,(d,a)=>({...d,projectIds:a.getAll('projectIds')})),t.id?'Сохранить':'Создать задачу',archive(t,'task'))
 modal.querySelector('[name=owner]').onchange=e=>$('#dotHelp').hidden=e.target.value!=='dot'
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
    (entry.kind==='task'?btn('editTask','Открыть задачу','outline',key):''))
  },'Записать')
}
const authorName=a=>a==='dot'?'dot':a==='chatgpt'?'ChatGPT':'владелец'
function newEvent(taskId=''){
 show('Добавить запись',btn('receive',icon('MessagesSquare')+'Из диалога','textlink')+field('title','Событие','','text','required maxlength="300"')+
 field('at','Когда это произошло (время устройства)','','datetime-local')+
 group(select('taskId','Задача',labels(db.state.tasks),taskId),select('projectId','Проект',labels(db.state.projects)))+moreFields({})+
 '<p>Автор записи — владелец. Пустое время означает момент сохранения.</p>',
 saveForm('event',id(),undefined,d=>({...d,at:d.at?new Date(d.at).toISOString():''})),'Добавить')
}
function openEvent(e){
 const t=task(e.taskId),p=project(e.projectId)
 show('Запись журнала','<h3>'+esc(e.title)+'</h3><p class="notes">'+esc(e.notes)+'</p><p>Автор — '+authorName(e.author)+'<br>Событие — '+dateTime(e.at)+'<br>Записано — '+dateTime(e.recordedAt)+'</p>'+
 (e.changes?.due!==undefined?'<p>Срок — '+esc(e.changes.due||'без срока')+'</p>':'')+
 (e.changes?.status?'<p>Статус — '+statuses[e.changes.status]+'</p>':'')+
 link(e.url)+(t?btn('editTask',icon('SquareCheckBig')+esc(t.title),'notice',t.id):'')+
 (p?btn('project',icon('Folder')+esc(p.title),'notice',p.id):''))
}
function search(){
 show('Поиск','<input aria-label="Запрос" type="search" placeholder="Задачи, проекты и события"><div id="found"></div>')
 const input=modal.querySelector('input')
 input.oninput=()=>{
  const q=input.value.trim().toLocaleLowerCase()
  const match=item=>(item.title+' '+item.notes).toLocaleLowerCase().includes(q)
  const results=[...db.state.tasks.filter(match).map(t=>taskRow(t,db.state,true)),...db.state.projects.filter(match).map(p=>btn('project',dot(p)+esc(p.title),'notice',p.id))]
  $('#found').innerHTML=q?(results.slice(0,25).join('')+db.state.events.filter(e=>e.kind==='event'&&match(e)).slice(0,15).map(e=>events([e],db.state)).join('')||empty('Нет совпадений','Search')):''
 }
}
function login(error=''){
 show('Подключить Яндекс Диск','<p>Данные будут храниться в личной папке приложения. Демонстрационные записи останутся в этой вкладке.</p>'+
 (error?'<p class="late">'+esc(error)+'</p>':'')+
 field('client','Client ID приложения Яндекса',getClient(),'text','required autocomplete="off" placeholder="Открытый идентификатор приложения"')+
 '<details '+(!getClient()?'open':'')+'><summary>Как получить Client ID</summary><ol><li><a class="textlink" rel="noopener noreferrer" target="_blank" href="https://oauth.yandex.ru/client/new/">Создать приложение Яндекса '+icon('ExternalLink',14)+'</a> для авторизации пользователей.</li><li>Выбрать «Веб-сервисы» и указать Redirect URI <code>'+esc(redirect)+'</code></li><li>Разрешить доступ только к папке приложения <code>cloud_api:disk.app_folder</code></li><li>Скопировать сюда открытый Client ID. Пароль, секрет и токен вводить сюда нельзя.</li></ol></details>'+
 '<p>После перезагрузки потребуется повторный вход через Яндекс ID.</p>',
 async d=>{await connect(d.client.trim())},'Войти через Яндекс ID')
}
async function serviceInfo(){
 const read=async path=>{try{return JSON.parse(await adapter.read(path))}catch(e){if(e.status===404)return null;throw e}}
 try{ui.backups=await db.backups(ui.backupLimit);ui.backupError=false}
 catch{ui.backupError=true;ui.backups=null}
 if(ui.live){
  try{
   const [worker,health]=await Promise.all([read('service/worker.json'),read('service/health.json')])
   ui.health=worker?.id&&worker.id===health?.id?health:null
  }catch{ui.health={error:'Не удалось прочитать отчёт исполнителя.'}}
  ui.push=await pushStatus(adapter)
 }
 if(ui.page==='service')render()
}
async function sync(){
 try{await db.refresh();ui.read=new Date();ui.failed=''}
 catch(e){ui.failed=e.message;throw e}
 finally{render()}
 if(ui.page==='service')await serviceInfo()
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
const actions={
 menu:()=>document.body.classList.toggle('menu'),close:()=>modal.close(),
 go:v=>{if(v==='tasks')Object.assign(ui,{filter:'active',projectFilter:''});go(v)},
 home:v=>{ui.home=v;render()},owner:v=>{ui.owner=v;render()},
 log:v=>{ui.log=v;ui.limit=60;render()},more:()=>{ui.limit+=60;render()},
 mine:()=>{Object.assign(ui,{owner:'me',filter:'all',projectFilter:''});go('tasks')},
 metric:v=>{Object.assign(ui,{owner:'all',filter:v,projectFilter:''});go('tasks')},
 prTab:v=>{ui.prTab=v;render()},project:v=>go('projects',v),projects:()=>go('projects'),
 addProject:()=>editProject(),editProject:v=>editProject(project(v)),
 addTask:v=>editTask({},v),editTask:v=>editTask(task(v)),
 addEvent:v=>newEvent(v),event:v=>openEvent(db.state.events.find(e=>e.id===v)),
 history:v=>show('История задачи',btn('addEvent',icon('Plus')+'Добавить запись','outline',v)+events(db.state.events.filter(e=>e.taskId===v),db.state)),
 search,conflict,receive,
 alerts:()=>show('Требует внимания',attention(db.state,ui,true).html),
 connect:()=>login(),
 logout:()=>location.replace(redirect),
 toggle:v=>quick('task',task(v),{status:task(v).status==='done'?'todo':'done'}),
 archive:v=>{const [kind,key]=v.split('/'),record=kind==='task'?task(key):project(key);quick(kind,record,{archived:!record.archived})},
 flag:v=>show('Приоритет задачи',select('priority','Приоритет',priorities,task(v).priority),saveForm('task',v,task(v))),
 due:v=>show('Перенести срок',field('due','Дата',task(v).due,'date')+
  '<div class="actions">'+btn('setDate','Сегодня','outline','0')+btn('setDate','Завтра','outline','1')+btn('setDate','Без срока','outline')+'</div>',saveForm('task',v,task(v))),
 setDate:v=>modal.querySelector('input').value=v?today(db.state.settings,Number(v)):'',
 zone:()=>show('Часовой пояс',field('timeZone','Часовой пояс для сроков и напоминаний',db.state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone,'text','required list="zones"')+
  '<datalist id="zones">'+options(Object.fromEntries((Intl.supportedValuesOf?.('timeZone')||['Europe/Moscow','UTC']).map(z=>[z,z])))+'</datalist>',
  saveForm('settings','main',db.state.settings.id?db.state.settings:undefined)),
 refresh:()=>guarded(async()=>{await sync();toast('Данные обновлены')},'Синхронизация…'),
 older:()=>guarded(async()=>{ui.backupLimit+=10;await serviceInfo()}),
 push:()=>guarded(async()=>{try{const on=await togglePush(adapter,!ui.push.enabled);toast(on?'Уведомления включены':'Уведомления отключены')}finally{await serviceInfo()}}),
 checkDisk:()=>guarded(async()=>{await testWrite(adapter);saved('Запись и повторное чтение совпали')},'Проверяю запись…'),
 backup:()=>guarded(async()=>{
  try{await db.backup();ui.manualBackupError='';saved('Копия создана и прочитана повторно');await serviceInfo()}
  catch(e){ui.manualBackupError='Ошибка резервного копирования. '+e.message;render();throw e}
 },'Создаётся копия…'),
 verify:v=>guarded(async()=>{
  const state=await db.verifyBackup(v)
  toast('')
  show('Копия проверена','<p>Задач — '+state.tasks.length+'<br>Проектов — '+state.projects.length+'<br>Событий — '+state.events.length+'</p><p>Восстановление создаст отдельную папку для сверки. Рабочие записи сохранятся.</p>',
   async()=>{const name='restores/'+id();await adapter.ensureDir(name);await db.restore(v,subfolder(adapter,name));toast('');show('Сверка пройдена','<p>Создана отдельная копия в '+(ui.live?'папке приложения на Диске':'деморежиме')+'.</p><code>'+esc(name)+'</code>')},'Восстановить отдельно')
 },'Проверяю копию…')
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]')
 if(!b||busy)return
 try{actions[b.dataset.act](b.dataset.value||'')}catch(error){failure(error)}
})
document.addEventListener('keydown',e=>{
 if(e.key==='Escape')document.body.classList.remove('menu')
 if((e.ctrlKey||e.metaKey)&&e.code==='KeyK'){e.preventDefault();if(!modal.open&&!busy)search()}
})
app.onchange=e=>{if(['filter','projectFilter'].includes(e.target.id)){ui[e.target.id]=e.target.value;render()}}
function route(){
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
 let error
 if(isCallback()){
  try{
   adapter=await openDisk()
   db=new Store(adapter)
   await db.init()
   ui.live=true
  }catch(e){error=e.message}
 }
 if(!ui.live){
  adapter=new Demo()
  db=new Store(adapter)
  await db.init()
  await populate(db)
 }
 ui.read=new Date()
 go('home')
 if(error)login(error)
 else route()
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
