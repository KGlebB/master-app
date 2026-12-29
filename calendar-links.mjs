import {dueText,esc,icon,today} from './components.mjs'
import {clockTime,dueDay,pastDue} from './lib/schedule.mjs'
import {calendarLinkSearch} from './lib/task-search.mjs'
import {bindPicker} from './task-picker.mjs'

const kinds={t:['Задача','SquareCheckBig'],p:['Проект','FolderOpen'],a:['Деятельность','Layers']}
const label='Связь с задачей или проектом'
const placeholder='Поиск задачи или проекта'
export const savedScope=r=>r.projectId?'p:'+r.projectId:r.activityId?'a:'+r.activityId:''

export function calendarLinks(r={}){
 const scope=savedScope(r)
 return '<details class="cdlg-bind"'+(scope||r.taskId?' open':'')+'><summary>'+label+'</summary>'+
  '<div class="task-picker">'+
  '<input type="hidden" name="taskId" value="'+esc(r.taskId)+'">'+
  '<input type="hidden" name="scope" value="'+esc(scope)+'">'+
  '<div class="picker-selected"></div>'+
  '<div class="picker-search">'+icon('Search','sm')+'<input type="text" role="combobox" autocomplete="off" '+
  'aria-label="'+label+'" aria-controls="cal-links" aria-autocomplete="list" aria-expanded="false" '+
  'placeholder="'+placeholder+'"></div>'+
  '<small role="status"></small><div id="cal-links" role="listbox" aria-label="'+label+'" hidden></div>'+
  '</div></details>'
}

function caption(entry,day,time,scope=entry.parentTitle){
 const {kind,record,duplicate}=entry
 const [type,glyph]=kinds[kind]
 const meta=[type,scope,record.archived?'Архив':'',duplicate?'ID '+record.id:''].filter(Boolean).join(' · ')
 const done=record.status==='done'
 const tone=done?'done':pastDue(record.due,day,time)?'late':dueDay(record.due)===day?'today':''
 const deadline=kind==='t'&&(record.due||done)?'<span class="cl-date '+tone+'">'+
  (tone==='late'?'<span>Просрочено</span>':'')+(done?'Завершена':esc(dueText(record.due,day)))+'</span>':''
 return '<span class="cl-icon cl-'+kind+'">'+icon(glyph,'sm')+'</span>'+
  '<span class="picker-text"><strong>'+esc(record.title)+'</strong><small>'+esc(meta)+'</small></span>'+deadline
}

export function mountCalendarLinks(form,state){
 const box=form.querySelector('.cdlg-bind'),{taskId,scope,title}=form.elements
 const input=box.querySelector('[role=combobox]'),list=box.querySelector('[role=listbox]')
 const selected=box.querySelector('.picker-selected'),status=box.querySelector('[role=status]')
 const shortcut=form.querySelector('[data-act=editTask]')
 let search,scopeOnly=false,autoTitle=false
 const index=()=>search??=calendarLinkSearch(state)
 const current=()=>taskId.value?'t:'+taskId.value:scope.value
 function close(){
  list.hidden=true
  list.replaceChildren()
  input.setAttribute('aria-expanded','false')
  input.removeAttribute('aria-activedescendant')
  status.textContent=''
 }
 function showMatches(){
  close()
  const text=input.value.trim(),matches=index().find(text,scopeOnly)
  if(!matches.length){
   status.textContent=text?'Нет совпадений':scopeOnly?'Введите название проекта или деятельности':'Нет открытых задач со сроком'
   return
  }
  const day=today(state.settings),time=clockTime(state.settings)
  status.textContent=text?'Показано · '+matches.length:'Ближайшие сроки'
  list.innerHTML=matches.map((entry,i)=>'<div role="option" aria-selected="false" id="cal-link-'+i+
   '" data-pick="'+esc(entry.key)+'">'+caption(entry,day,time)+'</div>').join('')
  list.hidden=false
  input.setAttribute('aria-expanded','true')
 }
 function selection(){
  selected.replaceChildren()
  input.placeholder=scopeOnly?'Проект или деятельность':current()?'Заменить связь':placeholder
  if(shortcut)shortcut.hidden=shortcut.dataset.value!==taskId.value
  if(!current())return
  const entry=index().get(current()),parent=index().get(scope.value)
  const summary=entry?caption(entry,today(state.settings),clockTime(state.settings),
   taskId.value?parent?.record.title:entry.parentTitle):'<span class="picker-text">Прежняя связь</span>'
  selected.innerHTML='<div class="picker-choice">'+summary+
   '<button type="button" data-remove aria-label="Убрать связь" title="Убрать связь">'+icon('X','sm')+'</button></div>'+
   (entry?.kind==='t'?'<button type="button" class="textlink" data-scope>'+
    (scopeOnly?'Отмена выбора проекта':scope.value?'Изменить проект':'Указать проект')+'</button>':'')
 }
 function choose(key){
  const entry=index().get(key)
  if(!entry)return
  if(!scopeOnly){
   taskId.value=entry.kind==='t'?entry.record.id:''
   if(!title.value.trim()||autoTitle){
    title.value=entry.record.title
    autoTitle=true
   }
  }
  scope.value=entry.kind==='t'?entry.scope:key
  scopeOnly=false
  input.value=''
  selection()
  close()
 }
 title.addEventListener('input',()=>{autoTitle=false})
 selected.addEventListener('click',e=>{
  if(e.target.closest('[data-remove]')){
   taskId.value=scope.value=''
   if(autoTitle)title.value=''
   autoTitle=scopeOnly=false
  }else if(e.target.closest('[data-scope]'))scopeOnly=!scopeOnly
  else return
  input.value=''
  selection()
  if(input.matches(':focus'))showMatches()
  else input.focus()
 })
 bindPicker(input,list,choose,close,showMatches)
 box.addEventListener('toggle',()=>{
  if(!box.open)close()
  else if(!current()||input.value||scopeOnly)showMatches()
 })
 selection()
}
