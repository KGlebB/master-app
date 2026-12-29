import {dotFilter} from './assignment-notices.mjs'
import {zoned} from './calendar-time.mjs'
import {byDeadline,dueDay,dueTime,pastDue} from './schedule.mjs'

// Both the tile and its drill-down use these lists. Keep empty groups so
// an open list can stay on its original category after the last edit.
function partition(tasks,owner,groups,category){
 const seen=new Set()
 for(const task of tasks){
  if(task.owner!==owner||seen.has(task.id))continue
  const key=category(task)
  if(!key)continue
  seen.add(task.id)
  groups[key].push(task)
 }
 for(const items of Object.values(groups))items.sort(byDeadline)
 return Object.entries(groups).map(([key,items])=>({key,items}))
}

export function planningGroups(state,now=Date.now()){
 const local=zoned(now,state.settings?.timeZone)
 const day=dueDay(local),time=dueTime(local)
 // Offset the civil date, not the instant. A local day may be 23 or 25 hours.
 const offset=n=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10)
 const tomorrow=offset(1),last=offset(7)
 const groups={late:[],today:[],tomorrow:[],soon:[],later:[],undated:[]}
 return partition(state.tasks,'me',groups,task=>{
  if(task.archived||task.status==='done')return
  const date=dueDay(task.due)
  if(!date)return 'undated'
  if(pastDue(task.due,day,time))return 'late'
  if(date===day)return 'today'
  if(date===tomorrow)return 'tomorrow'
  return date<=last?'soon':'later'
 })
}

export function agentGroups(state,ui={}){
 const notice=dotFilter(state,ui.health?.dotDoneSince||ui.dotDoneSince,ui.dotRead)
 const repair=new Set()
 for(const c of state.conflicts||[])if(c.kind==='task')repair.add(c.recordId)
 for(const i of state.issues||[])if(i.kind==='task')repair.add(i.id)
 const groups={problems:[],waiting:[],pending:[],results:[],doing:[],todo:[]}
 const list=partition(state.tasks,'dot',groups,task=>{
  // Even a disputed archive flag must leave a way to reach the conflict.
  if(repair.has(task.id))return 'problems'
  if(task.archived)return
  if(task.status==='error')return 'problems'
  if(notice(task))return task.status==='waiting'?'waiting':'results'
  if(task.status==='doing'||task.status==='todo')return task.status
 })
 const dot=ui.live&&ui.dot
 if(dot?.failed){
  // An interrupted sync keeps the old inbox snapshot on ui.dot.
  groups.problems.push({kind:'exchangeFailed'})
 }else if(dot){
  for(const {key,message} of dot.errors||[])groups.problems.push({kind:'exchangeError',key,message})
  groups.pending.push(...(dot.pending||[]))
 }
 return list
}
