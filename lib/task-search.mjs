import {placementOf} from './relations.mjs'
import {scopeName} from './planning.mjs'
import {byDeadline,dueOrder} from './schedule.mjs'

const normalize=text=>text.normalize('NFKC').toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()

function rank({title,context},query,words){
 if(title===query)return 0
 if(title.startsWith(query))return 1
 if(title.includes(' '+query))return 2
 if(words.every(w=>title.startsWith(w)||title.includes(' '+w)))return 3
 if(words.every(w=>title.includes(w)))return 4
 if(words.every(w=>title.includes(w)||context.includes(w)))return 5
 return -1
}

// A calendar entry is not an edge in the task graph. Search all three kinds
// together, keeping their IDs distinct even when two records share an ID.
export function calendarLinkSearch(state){
 const entries=new Map(),counts=new Map(),urgent=[]
 function add(kind,record,scope=''){
  const key=kind+':'+record.id,title=normalize(record.title)
  const parent=entries.get(scope)
  const context=normalize([parent?.record.title,parent?.parentTitle,record.id].filter(Boolean).join(' '))
  const entry={key,kind,record,title,scope,context,parentTitle:parent?.record.title}
  entries.set(key,entry)
  if(record.archived)return
  const name=kind+':'+title
  counts.set(name,(counts.get(name)||0)+1)
  if(kind==='t'&&record.due&&record.status!=='done')urgent.push(entry)
 }
 for(const a of state.activities||[])add('a',a)
 for(const p of state.projects||[])add('p',p,p.activityId?'a:'+p.activityId:'')
 for(const t of state.tasks)if(t.owner==='me')add('t',t,placementOf(t))
 for(const e of entries.values())e.duplicate=counts.get(e.kind+':'+e.title)>1
 const compare=(a,b)=>byDeadline(a.record,b.record)||a.key.localeCompare(b.key)
 urgent.sort(compare)
 function find(text,scopeOnly=false){
  const query=normalize(text)
  if(!text.trim())return scopeOnly?[]:urgent.slice(0,5)
  if(!query)return []
  const matches=[],words=query.split(' ')
  for(const entry of entries.values()){
   if(entry.record.archived||(scopeOnly&&entry.kind==='t'))continue
   const score=rank(entry,query,words)
   if(score>=0)matches.push({score,entry})
  }
  matches.sort((a,b)=>a.score-b.score||compare(a.entry,b.entry))
  return matches.slice(0,5).map(m=>m.entry)
 }
 return {find,get:key=>entries.get(key)}
}

// The editor changes the two edges belonging to the current task. All other
// edges, including links through archived tasks, remain part of the graph.
export function taskSearch(state,key){
 const personal=state.tasks.filter(t=>t.owner==='me'&&t.id!==key)
 const next=new Map(),prev=new Map(),entries=new Map(),counts=new Map()
 function edge(from,to){
  if(!next.has(from))next.set(from,[])
  if(!prev.has(to))prev.set(to,[])
  next.get(from).push(to)
  prev.get(to).push(from)
 }
 for(const task of personal){
  if(task.parentId)edge(task.parentId,task.id)
  for(const id of task.afterIds||[])edge(task.id,id)
  const title=normalize(task.title),scope=scopeName(state,placementOf(task))
  counts.set(title,(counts.get(title)||0)+1)
  entries.set(task.id,{task,title,scope,context:normalize(scope+' '+task.id)})
 }
 for(const entry of entries.values())entry.duplicate=counts.get(entry.title)>1

 function find(field,text,{parentId='',afterIds=[]}={}){
  const query=normalize(text)
  if(!query)return []
  const words=query.split(' '),parent=field==='parentId'
  // Adding a parent is unsafe when it already needs to finish before this
  // task. For a new blocker we must traverse the opposite direction.
  const graph=parent?next:prev
  const omit=new Set([key,...(parent?afterIds:[parentId])])
  for(const id of omit)for(const linked of graph.get(id)||[])omit.add(linked)
  for(const id of parent?[parentId]:afterIds)omit.add(id)
  const matches=[]
  for(const [id,entry] of entries){
   if(entry.task.archived||omit.has(id))continue
   const score=rank(entry,query,words)
   if(score>=0)matches.push({score,entry})
  }
  matches.sort((a,b)=>{
   const x=a.entry.task,y=b.entry.task
   return a.score-b.score||Number(x.status==='done')-Number(y.status==='done')||
    dueOrder(x.due).localeCompare(dueOrder(y.due))||
    x.title.localeCompare(y.title,'ru')||x.id.localeCompare(y.id)
  })
  return matches.slice(0,5).map(m=>m.entry)
 }
 return {find,get:id=>entries.get(id)}
}
