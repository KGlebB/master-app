import {placementOf,projectOf} from './relations.mjs'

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
export function matchesFilter(r,filter,day){
 if(filter==='archived')return !!r.archived
 if(r.archived)return false
 if(filter==='active')return r.status!=='done'
 if(filter==='all')return true
 if(filter==='today')return r.status!=='done'&&r.due===day
 if(filter==='late')return r.status!=='done'&&!!r.due&&r.due<day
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
  if(parent?.due&&t.due>parent.due)notes.push('Срок позже срока родительской задачи «'+parent.title+'».')
  if(t.due&&base?.id)for(const child of childrenOf(state,t.id))if(child.due>t.due)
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
 const scope=ui.scope||'',filter=ui.filter||'active'
 const tasks=state.tasks.filter(t=>t.owner==='me'&&matchesFilter(t,filter,day)&&matchesScope(state,placementOf(t),scope))
 const milestones=(state.milestones||[]).map(m=>({...m,isMilestone:true,status:m.achievedAt?'done':'todo'}))
  .filter(m=>matchesFilter(m,filter,day)&&matchesScope(state,'p:'+m.projectId,scope))
 return {tasks,milestones}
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
