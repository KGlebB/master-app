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
 if(base?.id&&changed('placement')&&projectOf(t)!==projectOf(base)){
  for(const m of state.milestones||[])if(m.taskIds.includes(t.id)&&m.projectId!==projectOf(t))
   notes.push('После переноса потребуется проверить связь с вехой «'+m.title+'».')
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
// Resolve links independently of the milestone's own deadline and status.
// A filter can hide the milestone row while some of its tasks still match.
export function milestoneLinks(state,tasks){
 const byId=new Map(tasks.map(t=>[t.id,t]))
 const links=new Map()
 const sorted=[...state.milestones].sort((a,b)=>
  Number(!!a.archived)-Number(!!b.archived)||Number(!!a.achievedAt)-Number(!!b.achievedAt)||
  (a.due||'z').localeCompare(b.due||'z')||byTitle(a,b)||a.id.localeCompare(b.id))
 for(const m of sorted)for(const id of m.taskIds){
  const task=byId.get(id)
  if(!task||task.owner!=='me'||projectOf(task)!==m.projectId)continue
  if(!links.has(id))links.set(id,[])
  links.get(id).push(m)
 }
 return links
}

// Derived assignment: choose the nearest *unique* upcoming milestone in the
// same project. Explicit assignments always take precedence (even if a
// relationship needs repair); no journal operation is created. Archived,
// undated and ambiguous records remain untouched; completed tasks and
// achieved milestones retain their date-derived grouping.
export function automaticMilestoneLinks(state){
 const manual=new Set(state.milestones.flatMap(m=>m.taskIds||[]))
 const conflicting=new Set((state.conflicts||[]).filter(c=>['due','placement','projectId','taskIds','archived'].includes(c.field)).map(c=>c.recordId))
 const candidates=new Map()
 for(const m of state.milestones){
  if(m.archived||conflicting.has(m.id)||!m.due||!state.projects.some(p=>p.id===m.projectId&&!p.archived))continue
  if(!candidates.has(m.projectId))candidates.set(m.projectId,[])
  candidates.get(m.projectId).push(m)
 }
 for(const list of candidates.values())list.sort((a,b)=>a.due.localeCompare(b.due)||a.id.localeCompare(b.id))
 const auto=new Map()
 for(const t of state.tasks){
  if(t.owner!=='me'||t.archived||conflicting.has(t.id)||!t.due||manual.has(t.id))continue
  const list=candidates.get(projectOf(t))||[]
  const i=list.findIndex(m=>m.due>=dueDay(t.due))
  if(i>=0&&list[i+1]?.due!==list[i].due)auto.set(t.id,list[i])
 }
 return auto
}
const derivedCache=new WeakMap()
function derived(state){
 let value=derivedCache.get(state)
 if(!value||value.tasks!==state.tasks||value.milestones!==state.milestones||value.projects!==state.projects||value.conflicts!==state.conflicts){
  value={tasks:state.tasks,milestones:state.milestones,projects:state.projects,conflicts:state.conflicts,auto:automaticMilestoneLinks(state),manual:milestoneLinks(state,state.tasks)}
  derivedCache.set(state,value)
 }
 return value
}
export function effectiveMilestoneLinks(state,tasks=state.tasks){
 const {auto,manual}=derived(state),links=new Map()
 for(const t of tasks){
  if(manual.has(t.id))links.set(t.id,manual.get(t.id))
  else if(auto.has(t.id))links.set(t.id,[auto.get(t.id)])
 }
 return links
}
export const automaticMilestone=(state,taskId)=>derived(state).auto.get(taskId)
export function tasksForMilestone(state,m){
 const links=effectiveMilestoneLinks(state)
 return state.tasks.filter(t=>links.get(t.id)?.some(x=>x.id===m.id))
}

// Keep an unassigned subtask with its visible parent in the project tree.
// This only changes the layout. Progress counts explicit links exclusively.
export function projectGroups(tasks,milestones,links){
 const groups=new Map(),unassigned=[]
 const byId=new Map(tasks.map(t=>[t.id,t]))
 function group(m){
  if(!groups.has(m.id))groups.set(m.id,{milestone:m,tasks:[],references:[]})
  return groups.get(m.id)
 }
 for(const m of milestones)group(m)
 const parentGroup=new Map()
 function inherited(task){
  const path=new Set()
  let current=task
  while(current&&!path.has(current.id)&&!parentGroup.has(current.id)&&!links.has(current.id)){
   path.add(current.id)
   current=byId.get(current.parentId)
  }
  const target=links.get(current?.id)?.[0]||parentGroup.get(current?.id)
  for(const id of path)parentGroup.set(id,target)
  return target
 }
 for(const t of tasks){
  const direct=links.get(t.id)
  const m=direct?.[0]||inherited(t)
  if(!m){unassigned.push(t);continue}
  group(m).tasks.push(t)
  // Only one editable row and completion control per task.
  for(const other of direct?.slice(1)||[])group(other).references.push(t)
 }
 return {groups:[...groups.values()],unassigned}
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
