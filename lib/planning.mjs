import {placementOf,projectOf} from './relations.mjs'
import {clockTime,dueDay,dueLater,pastDue} from './schedule.mjs'

export const byTitle=(a,b)=>a.title.localeCompare(b.title,'ru')
export function scopeName(state,target){
 if(!target)return 'Без привязки'
 const list=target.startsWith('p:')?state.projects:state.activities
 return list?.find(r=>r.id===target.slice(2))?.title||'Связь недоступна'
}
export function scopeOptions(state,selected='',filter=false){
 const result=filter?{'':'Все направления',none:'Без привязки'}:{'':'Без привязки'}
 for(const [prefix,rows,kind] of [['a:',state.activities,'Деятельность'],['p:',state.projects,'Проект']]){
  for(const r of [...(rows||[])].sort(byTitle)){
   if(filter||!r.archived||selected===prefix+r.id)result[prefix+r.id]=kind+' · '+r.title+(r.archived?' (архив)':'')
  }
 }
 return result
}
export function matchesScope(state,placement,selection){
 if(!selection)return true
 if(selection==='none')return !placement
 if(placement===selection)return true
 return selection.startsWith('a:')&&placement.startsWith('p:')&&
  state.projects.some(p=>p.id===placement.slice(2)&&p.activityId===selection.slice(2))
}
export function matchesFilter(r,filter,day,time=clockTime()){
 if(filter==='archived')return !!r.archived
 if(r.archived)return false
 if(filter==='active')return r.status!=='done'
 if(filter==='all')return true
 if(filter==='today')return r.status!=='done'&&dueDay(r.due)===day
 if(filter==='late')return r.status!=='done'&&pastDue(r.due,day,time)
 return r.status===filter
}
const childrenOf=(state,id)=>state.tasks.filter(t=>t.owner==='me'&&t.parentId===id)
export function predecessorList(state,t){
 return state.tasks.filter(r=>r.owner==='me'&&r.status!=='done'&&t.afterIds?.includes(r.id))
}
export function taskWarnings(state,base,patch){
 if((base?.owner||patch.owner)==='dot')return []
 const t={...base,...patch},notes=[]
 const parent=state.tasks.find(x=>x.id===t.parentId&&x.owner==='me')
 const changed=field=>Object.hasOwn(patch,field)&&JSON.stringify(patch[field])!==JSON.stringify(base?.[field])
 if(changed('due')||changed('parentId')){
  if(dueLater(t.due,parent?.due))notes.push('Срок позже срока родительской задачи «'+parent.title+'».')
  if(t.due&&base?.id)for(const child of childrenOf(state,t.id))if(dueLater(child.due,t.due))
   notes.push('Срок подзадачи «'+child.title+'» позже нового срока.')
 }
 if((changed('status')||changed('afterIds'))&&['doing','done'].includes(t.status)){
  const waiting=predecessorList(state,t)
  if(waiting.length)notes.push('Ещё не завершены — '+waiting.map(r=>'«'+r.title+'»').join(', ')+'.')
 }
 return notes
}
export function planRows(state,ui,day){
 const scope=ui.scope||'',filter=ui.filter||'active',time=clockTime(state.settings)
 const tasks=state.tasks.filter(t=>t.owner==='me'&&matchesFilter(t,filter,day,time)&&matchesScope(state,placementOf(t),scope))
 const milestones=(state.milestones||[]).map(m=>({...m,isMilestone:true,status:m.achievedAt?'done':'todo'}))
  .filter(m=>matchesFilter(m,filter,day,time)&&matchesScope(state,'p:'+m.projectId,scope))
 return {tasks,milestones}
}
export const byMilestoneDate=(a,b)=>(a.due||'z').localeCompare(b.due||'z')||byTitle(a,b)||a.id.localeCompare(b.id)
function append(index,key,value){
 if(!index.has(key))index.set(key,[])
 index.get(key).push(value)
}
// Both deadlines are civil dates in the application's zone. A milestone includes
// its entire day. A tie at the first eligible date must never advance to the next.
function firstOnOrAfter(sorted,day){
 let left=0,right=sorted.length
 while(left<right){
  const mid=(left+right)>>>1
  if(sorted[mid].due<day)left=mid+1
  else right=mid
 }
 return sorted[left]
}
// One projection of the full journal per render, independent of list filters,
// parent deadlines, completion status and old taskIds. No journal writes.
export function milestoneLinks(state){
 const projects=new Map(state.projects.map(p=>[p.id,p]))
 const byTask=new Map(),members=new Map(),reasons=new Map(),duplicates=new Set()
 const projectTasks=new Map(),projectMilestones=new Map(),dated=new Map()
 const disputed=new Set(),milestoneFields=new Map(),uncertainDates=new Map()
 for(const c of state.conflicts||[]){
  if(c.kind==='task'&&['placement','projectIds','due'].includes(c.field))disputed.add(c.recordId)
  if(c.kind==='milestone'&&['due','projectId'].includes(c.field)){
   if(!milestoneFields.has(c.recordId))milestoneFields.set(c.recordId,{})
   milestoneFields.get(c.recordId)[c.field]=c.values
  }
 }
 for(const m of state.milestones||[]){
  // A concurrent edit can change the nearest deadline even when the provisional
  // value is in a different project. Block only tasks affected by an alternative.
  const fields=milestoneFields.get(m.id)
  if(!m.archived&&fields)for(const id of fields.projectId||[m.projectId]){
   for(const due of fields.due||[m.due])if(due)append(uncertainDates,id,{due})
  }
  if(m.archived||projects.get(m.projectId)?.archived)continue
  append(projectMilestones,m.projectId,m)
 }
 for(const rows of uncertainDates.values())rows.sort((a,b)=>a.due.localeCompare(b.due))
 for(const [id,rows] of projectMilestones){
  const sorted=rows.sort(byMilestoneDate).filter(m=>m.due)
  dated.set(id,sorted)
  for(let i=1;i<sorted.length;i++)if(sorted[i].due===sorted[i-1].due){
   duplicates.add(sorted[i-1].id)
   duplicates.add(sorted[i].id)
  }
 }
 for(const task of state.tasks){
  if(task.owner!=='me')continue
  const {id}=task,projectId=projectOf(task),project=projects.get(projectId)
  if(!task.archived&&project&&!project.archived)append(projectTasks,projectId,task)
  if(task.archived)reasons.set(id,'Задача в архиве')
  else if(disputed.has(id))reasons.set(id,'Уточните срок или проект в разногласиях')
  else if(!projectId)reasons.set(id,task.placement==null&&task.projectIds?.length>1?'Выберите один проект':'Проект не выбран')
  else if(!project||project.archived)reasons.set(id,project?'Проект в архиве':'Проект недоступен')
  else if(!task.due)reasons.set(id,'Срок задачи не задан')
  else{
   const dates=dated.get(projectId)||[],day=dueDay(task.due)
   const m=firstOnOrAfter(dates,day)
   const pending=firstOnOrAfter(uncertainDates.get(projectId)||[],day)
   if(pending&&(!m||pending.due<=m.due))reasons.set(id,'Уточните срок или проект вехи в разногласиях')
   else if(!m)reasons.set(id,dates.length?'Срок задачи позже последней вехи':'В проекте нет вех с датой')
   else if(duplicates.has(m.id))reasons.set(id,'На '+m.due.split('-').reverse().join('.')+' назначено несколько вех')
   else{
    byTask.set(id,m)
    append(members,m.id,task)
   }
  }
 }
 return {byTask,members,reasons,duplicates,projectTasks,projectMilestones}
}
export function milestoneNotice(m,links){
 const open=links.members.get(m.id)?.filter(t=>t.status!=='done').length
 if(m.achievedAt&&open)return 'Веха достигнута. Открытых задач — '+open+'.'
 if(links.duplicates.has(m.id))return 'На эту дату назначено несколько вех. Задачи останутся без вехи.'
 if(!m.due&&!m.archived)return 'Укажите срок, чтобы распределить задачи.'
 return ''
}
// Resolve the proposed edit against the latest journal, including a change of
// date/project in the very same submission as the achievement checkbox.
export function milestoneWarnings(state,id,patch){
 const current=state.milestones.find(m=>m.id===id)
 if(!patch.achievedAt||current?.achievedAt)return []
 const candidate={...current,...patch,id}
 const milestones=state.milestones.filter(m=>m.id!==id).concat(candidate)
 const links=milestoneLinks({...state,milestones})
 const open=links.members.get(id)?.filter(t=>t.status!=='done')||[]
 return open.length?['В вехе «'+candidate.title+'» остались открытые задачи ('+open.length+'). '+
  open.slice(0,3).map(t=>'«'+t.title+'»').join(', ')+(open.length>3?'…':'.')+' Подтвердить достижение?']:[]
}

export function projectGroups(tasks,milestones,links){
 const groups=new Map(),unassigned=[]
 function group(m){
  if(!groups.has(m.id))groups.set(m.id,{milestone:m,tasks:[]})
  return groups.get(m.id)
 }
 for(const m of milestones)group(m)
 for(const t of tasks){
  const m=links.byTask.get(t.id)
  if(m)group(m).tasks.push(t)
  else unassigned.push(t)
 }
 return {groups:[...groups.values()].sort((a,b)=>byMilestoneDate(a.milestone,b.milestone)),unassigned}
}
export function duration(minutes){
 if(minutes==null||!Number.isFinite(minutes))return 'Нет данных'
 if(minutes>0&&minutes<1)return '< 1 мин'
 const total=Math.round(minutes),rest=total%60
 return [total>=60?Math.floor(total/60)+' ч':'',rest||!total?rest+' мин':''].filter(Boolean).join(' ')
}
export function forecast(report,now=Date.now()){
 if(!report?.eta)return 'Нет данных'
 const remaining=(Date.parse(report.eta)-now)/60000
 if(!Number.isFinite(remaining))return 'Нет данных'
 return remaining>0?'≈ '+duration(Math.ceil(remaining)):'Нужна новая оценка'
}
