import {esc,icon,btn,today,taskPercent} from './components.mjs'
import {clockTime,combineDue,dueDay,dueTime,priorityColor,priorityValue} from './lib/schedule.mjs'
import {deadlineTone} from './planning.mjs'

export function priorityControl(value){
 const n=priorityValue(value)
 return '<div class="priority-picker" style="--flag:'+priorityColor(n)+'">'+
  '<div class="priority-header"><label for="priority">Приоритет</label>'+
  '<output for="priority">'+icon('Flag','sm')+'<b>'+n+'</b><span>из 10</span></output></div>'+
  '<input id="priority" type="range" name="priority" min="1" max="10" step="1" value="'+n+'">'+
  '<div class="priority-scale" aria-hidden="true">'+Array.from({length:10},(_,i)=>'<span>'+ (i+1)+'</span>').join('')+'</div></div>'
}
export function mountPriority(form){
 const control=form.elements.priority,box=control.closest('.priority-picker')
 const scale=box.querySelector('.priority-scale')
 const draw=()=>{
  const n=control.valueAsNumber
  box.style.setProperty('--flag',priorityColor(n))
  box.querySelector('output b').textContent=n
  for(const tick of scale.children)tick.classList.toggle('current',tick.textContent===control.value)
  control.setAttribute('aria-valuetext',n+' из 10')
 }
 control.oninput=draw
 draw()
}
// Preserve an unedited legacy value. A title edit must not compete with
// another client's priority change or create a migration operation.
export function priorityPatch(value,task){
 const n=Number(value)
 return task.id&&n===priorityValue(task.priority)?task.priority:n
}
export function progressControl(task){
 const n=taskPercent(task)
 return '<div class="progress-picker" style="--part:'+n+'%">'+
  '<label for="task-progress">Выполнено</label>'+
  '<input id="progress-slider" type="range" aria-label="Процент выполнения" min="0" max="100" step="1" value="'+n+'">'+
  '<div class="progress-value"><input id="task-progress" aria-label="Выполнено, %" type="number" inputmode="numeric" name="progress" required min="0" max="100" step="1" value="'+n+'"><span>%</span></div>'+
  '</div>'
}
export function progressPatch(value,task,status=task.status||'todo'){
 const n=Number(value)
 if(value===''||!Number.isInteger(n)||n<0||n>100)throw Error('Укажите целое число от 0 до 100.')
 if(n===100)return {status:'done'}
 if(status==='done'||status==='todo'&&n>0&&n!==taskPercent(task))status=n?'doing':'todo'
 // No progress operation for an untouched legacy task or a title-only edit.
 return n===(task.progress??0)?{status}:{status,progress:n}
}
export function mountProgress(form,task){
 const input=form.elements.progress,slider=form.querySelector('#progress-slider'),status=form.elements.status
 const box=slider.closest('.progress-picker')
 let partial=task.progress===100?0:task.progress??0,previous=status?.value
 function draw(n){
  slider.value=n
  slider.setAttribute('aria-valuetext',n+'%')
  box.style.setProperty('--part',n+'%')
  box.classList.toggle('complete',n===100)
 }
 function edit(){
  if(!input.validity.valid)return
  const n=input.valueAsNumber
  draw(n)
  if(n<100)partial=n
  if(!status)return
  if(n===100&&status.value!=='done')previous=status.value
  const next=progressPatch(input.value,task,status.value==='done'?previous:status.value).status
  if(next!==status.value){
   status.value=next
   status.dispatchEvent(new Event('change'))
  }
 }
 slider.oninput=()=>{input.value=slider.value;edit()}
 input.oninput=edit
 status?.addEventListener('change',()=>{
  if(status.value!=='done')previous=status.value
  const n=status.value==='done'?100:partial
  if(input.valueAsNumber!==n)input.value=n
  draw(n)
 })
 draw(taskPercent(task))
}
export function dateFields(t,label,settings){
 const time=dueTime(t.due)
 let zone=settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone
 if(zone.startsWith('Etc/GMT'))zone=new Intl.DateTimeFormat('en-GB',{timeZone:zone,timeZoneName:'longOffset'})
  .formatToParts(new Date()).find(p=>p.type==='timeZoneName').value.replace('GMT','UTC')
 return '<div class="date-field"><label>'+esc(label)+'<input type="date" name="due" value="'+esc(dueDay(t.due))+'"></label>'+
  '<label>Время<input type="time" lang="ru" name="dueTime" step="60" value="'+esc(time)+'"></label>'+
  '<div class="due-info"><small aria-live="polite"></small><span>'+esc(zone)+'</span>'+
   btn('clearTime','Убрать время','textlink')+'</div></div>'
}
export function mountDateFields(form,t,settings){
 const {due,dueTime:time,status}=form.elements
 const hint=form.querySelector('.due-info small'),clear=form.querySelector('[data-act=clearTime]')
 function draw(){
  due.required=!!time.value
  clear.hidden=!time.value
  const value=due.value?combineDue(due.value,time.value):''
  const {tone,label}=deadlineTone({due:value,status:status?.value||t.status},today(settings),clockTime(settings))
  hint.className='deadline '+tone
  hint.textContent=value?label:time.value?'Выберите дату':''
 }
 due.oninput=()=>{if(!due.value)time.value='';draw()}
 time.oninput=draw
 if(status)status.onchange=draw
 draw()
}
export function updateDue(form,date){
 const {due,dueTime}=form.elements
 if(date!=null)due.value=date
 if(!date)dueTime.value=''
 due.dispatchEvent(new Event('input'))
}
export function taskPatch({due,dueTime,priority,progress,...other},task){
 return {...other,due:combineDue(due,dueTime),priority:priorityPatch(priority,task),
  ...(progress===undefined?{}:progressPatch(progress,task,other.status))}
}
