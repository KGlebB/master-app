import {btn,esc,icon,statuses} from './components.mjs'
import {taskSearch} from './lib/task-search.mjs'

const labels={parentId:'Родительская задача',afterIds:'Блокирующие задачи'}
const selected=(t,parentId)=>({parentId:parentId??t.parentId??'',afterIds:[...new Set(t.afterIds)]})

function caption(entry,id){
 if(!entry)return '<span class="picker-text">Недоступная задача<small>'+esc(id)+'</small></span>'
 const {task,scope,duplicate}=entry
 const tags=[task.archived?'Архив':'',scope,statuses[task.status],task.due?.replace('T',' '),duplicate?'ID '+task.id:'']
 return '<span class="picker-text"><strong>'+esc(task.title)+'</strong><small>'+
  tags.filter(Boolean).map(esc).join(' · ')+'</small></span>'
}

function selection(search,field,draft){
 const ids=field==='parentId'?[draft.parentId]:draft.afterIds
 return ids.map(id=>{
  const hidden='<input type="hidden" name="'+field+'" value="'+esc(id)+'">'
  if(!id)return hidden
  const entry=search.get(id),task=entry?.task
  const label='Убрать '+(field==='parentId'?'родительскую':'блокирующую')+' задачу — '+
   (task?.title||id)+(entry?.duplicate?' · '+id:'')
  const warning=field==='parentId'&&task?.status==='done'?
   '<div class="advisory">Родительская задача завершена. Чтобы вернуть подзадачу в работу, сначала откройте родительскую.'+
   btn('editTask',icon('CircleCheck','sm')+esc(task.title)+(task.archived?' · Архив':''),'notice',id)+'</div>':''
  return hidden+'<div class="picker-choice">'+caption(entry,id)+
   '<button type="button" class="ib" data-remove="'+esc(id)+'" aria-label="'+esc(label)+'" title="Убрать">'+icon('X','sm')+'</button></div>'+warning
 }).join('')
}

export function taskPickers(state,t,key,parentId){
 const search=taskSearch(state,key),draft=selected(t,parentId)
 return Object.entries(labels).map(([field,label])=>{
  const id='pick-'+field
  return '<div class="task-picker" data-picker="'+field+'"><label for="'+id+'">'+label+'</label>'+
   '<div class="picker-selected">'+selection(search,field,draft)+'</div>'+
   '<div class="picker-search">'+icon('Search','sm')+'<input type="text" id="'+id+'" role="combobox" '+
   'aria-autocomplete="list" aria-expanded="false" aria-controls="'+id+'-list" autocomplete="off" '+
   'placeholder="Поиск по названию задачи"></div>'+
   '<div role="listbox" id="'+id+'-list" aria-label="'+label+'" hidden></div>'+
   '<small role="status"></small></div>'
 }).join('')
}

// Shared by the dependency editor and the calendar. Keep focus on the input
// and derive the active option from the current list after each search.
export function bindPicker(input,list,choose,close,showMatches){
 input.addEventListener('input',showMatches)
 input.addEventListener('focus',showMatches)
 input.addEventListener('click',()=>{if(list.hidden)showMatches()})
 input.addEventListener('keydown',e=>{
  if(e.isComposing)return
  if(e.key==='Escape'&&(input.value||!list.hidden)){
   e.preventDefault()
   input.value=''
   close()
  }else if(e.key==='Enter'){
   e.preventDefault()
   const item=list.querySelector('[aria-selected=true]')||list.firstElementChild
   if(item&&!list.hidden)choose(item.dataset.pick)
  }else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
   if(list.hidden)showMatches()
   if(list.hidden)return
   e.preventDefault()
   const options=Array.from(list.children),down=e.key==='ArrowDown'
   const current=options.findIndex(item=>item.getAttribute('aria-selected')==='true')
   if(current>=0)options[current].setAttribute('aria-selected','false')
   const index=current<0?(down?0:options.length-1):(current+(down?1:-1)+options.length)%options.length
   const active=options[index]
   active.setAttribute('aria-selected','true')
   input.setAttribute('aria-activedescendant',active.id)
   active.scrollIntoView({block:'nearest'})
  }
 })
 list.addEventListener('mousedown',e=>e.preventDefault())
 list.addEventListener('click',e=>{
  const option=e.target.closest('[data-pick]')
  if(option)choose(option.dataset.pick)
 })
}

export function mountTaskPickers(form,state,t,key,parentId){
 const draft=selected(t,parentId)
 let search
 for(const box of form.querySelectorAll('[data-picker]')){
  const field=box.dataset.picker,input=box.querySelector('[role=combobox]'),list=box.querySelector('[role=listbox]')
  const choices=box.querySelector('.picker-selected'),status=box.querySelector('[role=status]')
  function close(){
   list.hidden=true
   list.replaceChildren()
   input.setAttribute('aria-expanded','false')
   input.removeAttribute('aria-activedescendant')
   status.textContent=''
  }
  function showMatches(){
   close()
   if(!input.value.trim())return
   search??=taskSearch(state,key)
   const matches=search.find(field,input.value,draft)
   if(!matches.length){
    status.textContent='Подходящих задач нет'
    return
   }
   list.innerHTML=matches.map((entry,i)=>'<div role="option" aria-selected="false" id="'+list.id+'-'+i+
    '" data-pick="'+esc(entry.task.id)+'">'+caption(entry,entry.task.id)+icon('Plus','sm')+'</div>').join('')
   list.hidden=false
   input.setAttribute('aria-expanded','true')
  }
  function change(id,remove=false){
   search??=taskSearch(state,key)
   if(field==='parentId')draft.parentId=remove?'':id
   else if(remove)draft.afterIds=draft.afterIds.filter(value=>value!==id)
   else if(!draft.afterIds.includes(id))draft.afterIds.push(id)
   input.value=''
   close()
   choices.innerHTML=selection(search,field,draft)
   input.focus()
   const target=choices.querySelector('input')||input
   target.dispatchEvent(new Event('change',{bubbles:true}))
  }
  bindPicker(input,list,change,close,showMatches)
  input.addEventListener('blur',close)
  choices.addEventListener('click',e=>{
   const button=e.target.closest('[data-remove]')
   if(button)change(button.dataset.remove,true)
  })
 }
}
