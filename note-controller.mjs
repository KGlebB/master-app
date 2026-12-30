import {NoteStore} from './lib/note-store.mjs'
import {NoteDrafts} from './lib/note-drafts.mjs'
import {subfolder} from './lib/local.mjs'
import {noteTitle,noteExcerpt,noteGrid,noteMessage,editorShell} from './notes.mjs'
import {esc,btn,icon,dateTime} from './components.mjs'

const uuid=()=>crypto.randomUUID()
const blank=(title='')=>({id:uuid(),title,text:'',archived:false,links:[],heads:[],variants:[]})
const sameHeads=(a,b)=>a.length===b.length&&a.every(key=>b.includes(key))

// The editor lives outside #app. Dashboard refreshes must never rebuild the
// editable DOM, replace a selection, or commit text on behalf of another tab.
export function noteController({ui,dialog,modal,show,toast,guarded,render}){
 const book=ui.notebook={archive:false,query:''}
 const find=id=>book.notes?.find(note=>note.id===id)
 let disk,store,session,loading,editorModule,createEditor,editor,active,opening=0
 const stack=[]
 function updateList(){
  if(ui.page!=='notes')return
  const grid=document.getElementById('note-grid')
  if(!grid)return
  document.getElementById('note-message').innerHTML=noteMessage(book)
  if(book.notes&&!dialog.open){
   const selected=grid.contains(document.activeElement)?document.activeElement.dataset.value:null
   const html=noteGrid(book)
   if(html!==grid.innerHTML){
    grid.innerHTML=html
    if(selected)[...grid.children].find(b=>b.dataset.value===selected)?.focus({preventScroll:true})
   }
  }
 }
 function updateStatus(){
  if(!active||!editor)return
  const node=dialog.querySelector('#note-save')
  const status=session.status(active.id)
  const current=find(active.id)
  let message=status.message,action='',symbol=status.pending?'CloudUpload':ui.live?'CloudCheck':'Monitor'
  if(status.localError||status.error){
   symbol='CircleAlert'
   if(status.error)action=btn('noteRefresh','Повторить','textlink')
  }else if(current?.variants?.length>1){
   symbol='GitBranch'
   message='Есть разные версии'
   action=btn('noteChoose','Выбрать','textlink')
  }else if(!current){
   message=ui.live?'Автосохранение на Диск':'Демо · Только в этой вкладке'
  }else if(!sameHeads(current.heads,active.heads)){
   message='Есть новая версия'
   action=btn('noteReload','Открыть','textlink')
  }
  const html=icon(symbol,'sm')+'<span>'+esc(message)+'</span>'+action
  if(node.dataset.status!==html){
   node.dataset.status=html
   node.innerHTML=html
  }
  node.classList.toggle('late',status.state==='error')
  dialog.querySelector('[data-act=noteArchive]').disabled=!current
 }
 function onChange(){
  book.notes=session.notes
  book.status=session.status()
  // Let the input handler receive its new local heads before showing status.
  queueMicrotask(()=>{updateList();updateStatus()})
 }
 async function initialize(){
  await store.init({onEmpty(){
   // Show the confirmed empty journal while the owner file is being created
   // only if there cannot be a pending local draft. Editing still waits.
   try{
    if(!ui.live||ui.ending||Object.keys(localStorage).some(k=>k.startsWith('masterapp.notes.v1/disk/')))return
    book.notes=[]
    updateList()
   }catch{}
  }})
  if(ui.ending)return
  session=new NoteDrafts(store,{demo:!ui.live,onChange})
  book.error=''
  onChange()
 }
 function ready(){
  if(session)return Promise.resolve()
  if(!loading)loading=initialize().catch(error=>{
   delete book.notes
   book.error=error.message||'Не удалось открыть заметки'
   updateList()
   throw error
  }).finally(()=>{loading=null})
  return loading
 }
 function start(adapter){
  if(store)return ready()
  disk=adapter
  store=new NoteStore(adapter)
  return ready()
 }
 function loadEditor(){
  // Keep CodeMirror out of the application's initial dependency graph.
  editorModule??=import('./note-editor.mjs').then(m=>{createEditor=m.createNoteEditor})
   .catch(error=>{editorModule=null;throw error})
  return editorModule
 }
 function flush(id){
  if(!session?.status(id).pending)return
  session.flush(id).catch(error=>{
   if(!dialog.open&&ui.page!=='notes')toast('Не удалось отправить заметку. '+error.message)
  })
 }
 async function refresh(force=false){
  if(!store)return
  if(!session)return ready()
  if(force)await session.flush()
  await session.refresh()
  editor?.refresh()
 }
 function save(patch){
  active={...active,...patch}
  if(!active.heads.length&&!active.title.trim()&&!active.text.trim())return
  if(!active.heads.length&&ui.page==='notes'&&(book.archive||book.query)){
   // A new entry must be visible when returning from an old search or archive.
   book.archive=false
   book.query=''
   render()
  }
  active.heads=session.update(active,active.heads)
 }
 function finish(){
  if(active)flush(active.id)
  editor?.destroy()
  active=editor=null
 }
 function close(){
  ++opening
  finish()
  stack.length=0
  dialog.close()
  dialog.replaceChildren()
  updateList()
 }
 function setHeight(){
  const viewport=window.visualViewport
  if(!viewport||!dialog.open)return
  dialog.style.setProperty('--note-height',viewport.height+'px')
  dialog.style.setProperty('--note-top',viewport.offsetTop+'px')
  // A software keyboard can shrink the visual viewport without changing media queries.
  dialog.toggleAttribute('data-short',viewport.height<380)
 }
 function getNotes(){
  return book.notes.filter(n=>n.id!==active?.id).map(n=>({id:n.id,title:noteTitle(n),text:n.text,archived:n.archived}))
 }
 function mount(note,selection){
  finish()
  // Dismissing the version picker must not implicitly merge all versions.
  // Only the explicit choice in choose() can supersede more than one branch.
  const branch=note.variants.find(v=>v.title===note.title&&v.text===note.text&&
   v.archived===note.archived&&JSON.stringify(v.links)===JSON.stringify(note.links))
  active=branch?{...note,heads:[branch.opId]}:{...note}
  dialog.innerHTML=editorShell(note,stack.at(-1)?.note)
  if(!dialog.open)dialog.showModal()
  setHeight()
  const title=dialog.querySelector('.note-title')
  title.oninput=()=>save({title:title.value})
  title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();editor.focus()}}
  editor=createEditor(dialog.querySelector('.note-writing'),{
   text:note.text,links:note.links,getNotes,onChange:save,onLink:follow,selection
  })
  updateStatus()
  editor.focus()
 }
 async function open(id){
  if(dialog.open)return
  const token=++opening
  dialog.innerHTML='<div class="note-loading" role="status">Открываем заметку…'+btn('noteClose','Закрыть','outline')+'</div>'
  dialog.showModal()
  try{
   if(!session||!createEditor)await Promise.all([loadEditor(),ready()])
   if(!dialog.open||token!==opening)return
   const note=id?find(id):blank()
   if(!note)throw Error('Заметка недоступна. Обновите список.')
   mount(note)
   if(note.variants.length>1)choose()
  }catch(error){
   if(token!==opening)return
   close()
   toast('Не удалось открыть заметку. '+error.message)
  }
 }
 function navigate(link,target){
  if(target.id===active.id)return
  if(!active.links.some(l=>l.from===link.from&&l.id===target.id)){
   if(!editor.bindLink({...link,id:target.id}))return
  }
  stack.push({note:active,selection:editor.getSelection()})
  mount(target)
  if(target.variants.length>1)choose()
 }
 function follow(link){
  if(!active||modal.open)return
  if(link.id){
   const target=find(link.id)
   if(target)return navigate(link,target)
   show('Заметка недоступна','<p>Обновите список заметок. Если ссылка устарела, измените её в исходной записи.</p>')
   return
  }
  const matches=book.notes.filter(n=>n.id!==active.id&&!n.archived&&noteTitle(n)===link.title)
  if(matches.length>1){
   show('Выберите заметку',matches.map(n=>btn('noteTarget',
    '<span><b>'+esc(noteTitle(n))+'</b><small>'+esc(noteExcerpt(n).slice(0,95)||'Без текста')+' · '+esc(dateTime(n.updatedAt))+'</small></span>',
    'notice note-target',n.id)).join(''))
   modal.querySelectorAll('[data-act="noteTarget"]').forEach(button=>button.onclick=()=>{
    modal.close()
    navigate(link,matches.find(n=>n.id===button.dataset.value))
   })
   return
  }
  let target=matches[0]
  if(!target){
   // Store the target before binding the source, so a retry can still find it.
   target=blank(link.title)
   target.heads=session.update(target,[])
  }
  navigate(link,target)
 }
 function back(){
  const from=stack.pop()
  if(from)mount(find(from.note.id)||from.note,from.selection)
  else close()
 }
 function choose(){
  const note=find(active.id)
  if(!note?.variants?.length)return
  show('Версии заметки','<p>Выберите нужную версию. Текст любой версии можно скопировать перед выбором.</p>'+
   note.variants.map((v,i)=>'<section class="note-variant"><strong>'+esc(noteTitle(v))+'</strong>'+
    '<pre>'+esc(v.text)+'</pre><small>'+esc(dateTime(v.updatedAt))+(v.archived?' · В архиве':'')+'</small>'+
    btn('notePick','Сохранить эту версию','outline',i)+'</section>').join(''))
  modal.querySelectorAll('[data-act=notePick]').forEach(button=>button.onclick=()=>{
   const chosen=note.variants[Number(button.dataset.value)]
   modal.close()
   session.update(chosen,note.heads)
   mount(find(note.id))
  })
 }
 function archive(){
  if(find(active.id)?.variants?.length>1)return choose()
  const archived=!active.archived
  save({archived})
  close()
  toast(archived?'Заметка в архиве':'Заметка возвращена из архива')
 }
 function syncNow(){
  refresh(true).then(()=>toast('Заметки обновлены')).catch(e=>toast(e.message))
 }
 function showCopies(limit=10){
  return guarded(async()=>{
   const copies=await store.listBackups(limit+1)
   toast('')
   const warning=store.backupWarnings.length?'<p class="late">Пропущены повреждённые отметки копий — '+store.backupWarnings.length+'.</p>':''
   show('Копии заметок',warning+(copies.length?copies.slice(0,limit).map(b=>btn('noteVerify',icon('FileCheck2')+esc(dateTime(b.createdAt))+
    icon('ChevronRight','sm'),'backupline',b.name)).join('')+(copies.length>limit?btn('noteBackups','Показать ещё','more',limit+10):''):
    '<p>Подтверждённых копий пока нет.</p>'))
  },'Проверяю список копий…')
 }
 function verifyCopy(name){
  return guarded(async()=>{
   const notes=await store.verifyBackup(name)
   toast('')
   show('Копия заметок проверена','<p>Заметок в копии — '+notes.length+'. Для проверки записи будут восстановлены в отдельную папку. Рабочие заметки сохранятся.</p>',
    async()=>{
     const path='restores/'+uuid()
     await disk.ensureDir(path)
     const restored=await store.restore(name,subfolder(disk,path))
     toast('')
     show('Заметки восстановлены отдельно','<p>Проверено заметок — '+restored.length+'.</p><code>'+esc(path)+'/notes</code>')
    },'Восстановить отдельно')
  },'Проверяю копию…')
 }
 const actions={
  noteNew:()=>open(),noteOpen:open,noteBack:back,noteClose:close,noteArchive:archive,noteChoose:choose,
  noteReload:()=>mount(find(active.id),editor.getSelection()),
  noteRefresh:syncNow,
  noteTab:value=>{
   book.archive=value==='archive'
   render()
   document.querySelector('.note-tabs [aria-pressed=true]')?.focus({preventScroll:true})
  },
  noteBackup:()=>guarded(async()=>{
   await ready()
   await session.flush()
   await store.backup()
   onChange()
   toast('Копия заметок создана и проверена')
  },'Создаётся копия заметок…'),
  noteBackups:v=>showCopies(Number(v)||10),noteVerify:verifyCopy
 }
 document.addEventListener('input',e=>{
  if(e.target.id!=='note-query')return
  book.query=e.target.value
  updateList()
 })
 dialog.addEventListener('mousedown',e=>{if(e.target.closest('[data-format]'))e.preventDefault()})
 dialog.addEventListener('click',e=>{
  const button=e.target.closest('[data-format]')
  if(button)editor.format(button.dataset.format)
 })
 dialog.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.code==='KeyS'){
   e.preventDefault()
   if(active)flush(active.id)
  }
 })
 dialog.addEventListener('cancel',e=>{e.preventDefault();back()})
 window.visualViewport?.addEventListener('resize',setHeight)
 window.visualViewport?.addEventListener('scroll',setHeight)
 window.addEventListener('beforeunload',e=>{
  const s=session?.status()
  if(s?.pending&&s.localError){e.preventDefault();e.returnValue=true}
 })
 document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()})
 window.addEventListener('pagehide',e=>{if(!e.persisted)session?.dispose()})
 return {
  start,actions,refresh,
  get open(){return dialog.open},
  enter(){
   // go() draws the list once, after these filters are reset.
   book.archive=false
   book.query=''
   loadEditor().catch(()=>{})
   refresh().catch(()=>{})
  },
  leave(){if(dialog.open)close()}
 }
}
