import {switcher,esc,icon,btn,ib,options,priorityFlag,progressMeter,agents,statuses,assignmentStatuses,dateTime,ordered,today,dueText,empty,dot,badge} from './components.mjs'
import {dueDay,dueLater,pastDue,clockTime} from './lib/schedule.mjs'
import {assignmentHistory} from './assignment-history.mjs'
import {placementOf,projectOf} from './lib/relations.mjs'
import {duration,forecast,byTitle,scopeName,scopeOptions,planRows,matchesFilter,predecessorList,milestoneLinks,projectGroups,milestoneNotice} from './lib/planning.mjs'
import {planPage,detailLink,achievedText} from './planning-pages.mjs'
import {latestReport} from './lib/dot-entry.mjs'
import {dateKey} from './lib/local.mjs'

const filters={active:'Открытые',all:'Все статусы',today:'На сегодня',late:'Просроченные'}
const byId=(list,id)=>list?.find(r=>r.id===id)
const meta=text=>'<span>'+text+'</span>'

// Search and filter changes redraw many rows at once. Index relationships once
// per draw so each row only visits its own children and prerequisites.
function rowIndex(state){
 const index=(rows=[])=>new Map(rows.map(r=>[r.id,r]))
 const children=new Map()
 for(const t of state.tasks)if(t.owner==='me'&&t.parentId){
  if(!children.has(t.parentId))children.set(t.parentId,[])
  children.get(t.parentId).push(t)
 }
 return {children,tasks:index(state.tasks),projects:index(state.projects),activities:index(state.activities),day:today(state.settings)}
}

// Keep every disclosure on the same fold action, including nested branches.
function disclosure(ui,token,description,cls,content=''){
 const folded=!!ui.collapsed?.has(token)
 const label=esc((folded?'Развернуть':'Свернуть')+' '+description)
 return '<button type="button" class="'+cls+'" data-act="fold" data-value="'+esc(token)+
  '" aria-label="'+label+'" aria-expanded="'+!folded+'"'+(content?'':' title="'+label+'"')+'>'+
  icon('ChevronDown','sm')+content+'</button>'
}
export function deadlineTone(t,day,time=clockTime()){
 const late=t.status!=='done'&&pastDue(t.due,day,time)
 const date=dueDay(t.due)
 const tone=!date?'undated':late?'overdue':t.status==='done'?'finished':date===day?'now':date<=dateKey(7,day+'T12:00')?'soon':''
 return {tone,label:(late?'Просрочено · ':'')+dueText(t.due,day)}
}
function deadline(t,day,settings){
 const {tone,label}=deadlineTone(t,day,clockTime(settings))
 const late=tone==='overdue'
 return btn(t.isMilestone?'editMilestone':'due',icon(late?'Clock3':'CalendarDays','sm')+label,
  'date deadline '+tone,t.id,(t.isMilestone?'Веха — ':'Перенести срок — ')+t.title)
}
export function reportInfo(r,done=false,now=Date.now()){
 const pct=r?.progress??null
 const minutes=r?.activeMinutes
 const active=minutes==null?'Нет данных':(r.estimated?'≈ ':'')+duration(minutes)
 const eta=done?'Завершено':forecast(r,now)
 const ringLabel=pct==null?'Нет оценки':pct+'% готовности'
 const metric=(label,value)=>'<span><small>'+label+'</small><b>'+esc(value)+'</b></span>'
 return '<div class="report"><div class="meter" aria-label="'+ringLabel+'" title="'+ringLabel+'" role="img">'+
  '<svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="30"/>'+(pct?'<circle cx="36" cy="36" r="30" pathLength="100" stroke-dasharray="'+pct+' 100"/>':'')+'</svg>'+
  '<b>'+(pct==null?'—':pct+'%')+'</b></div><div class="numbers">'+metric('Активно',active)+metric('До результата',eta)+'</div></div>'
}
export function assignmentRow(t,state,ui,details=''){
 const r=latestReport(state,t.id),done=t.status==='done'
 const reportStatus=r?'Отчёт · '+dateTime(r.at):'Нет оценки'
 const day=today(state.settings)
 return '<section class="assignment'+(done?' completed':'')+'"><div class="assignment-head">'+
 btn('toggle',done?icon('Check','sm'):'','check',t.id,(done?'Открыть повторно — ':'Завершить — ')+t.title)+
 btn('editTask','<strong>'+esc(t.title)+'</strong>','itemname',t.id)+
 '<span class="tag s-'+t.status+'">'+assignmentStatuses[t.status]+'</span>'+ib('editTask','Ellipsis','Действия с поручением',t.id)+'</div>'+
 details+'<div class="assignment-body"><div class="last-report"><p>'+esc(r?.title||'Пока нет отчёта')+'</p><small>'+reportStatus+'</small></div>'+
 reportInfo(r,done)+'</div><div class="assignment-foot"><small>dot · Добавлено <span>'+dateTime(t.createdAt)+'</span></small>'+
 (t.due?deadline(t,day,state.settings):'')+priorityFlag(t)+
 (ui?'':btn('history',icon('History','sm')+'История','textlink',t.id))+'</div>'+
 (ui?assignmentHistory(t,state,ui):'')+'</section>'
}
export function taskRow(t,state,showOwner=false,tree=false,links,details=false){
 if(agents[t.owner])return assignmentRow(t,state)
 const index=links?.index,done=t.status==='done',day=index?.day||today(state.settings),placement=placementOf(t)
 const project=index?index.projects.get(projectOf(t)):byId(state.projects,projectOf(t))
 const parent=index?index.tasks.get(t.parentId):byId(state.tasks,t.parentId)
 const children=index?index.children.get(t.id)||[]:state.tasks.filter(x=>x.owner==='me'&&x.parentId===t.id)
 const waiting=index?(t.afterIds||[]).map(id=>index.tasks.get(id)).filter(x=>x?.owner==='me'&&x.status!=='done'):predecessorList(state,t)
 const area=index?index.activities.get(project?.activityId):byId(state.activities,project?.activityId)
 const name=project?.title||(placement.startsWith('a:')&&index?.activities.get(placement.slice(2))?.title)||scopeName(state,placement)
 const names=[area?.title,name].filter(Boolean)
 const info=[
  (t.progress!=null||done)&&progressMeter(t),
  !tree&&meta((project?dot(project):'')+esc(names.join(' · '))),
  parent&&(!tree||tree==='root')&&meta(icon('CornerDownRight','sm')+esc(parent.title)),
  t.status!=='todo'&&meta(statuses[t.status]),
  children.length&&meta(icon('ListChecks','sm')+children.filter(x=>x.status==='done').length+' из '+children.length),
  !done&&waiting.length&&meta(icon('GitBranch','sm')+'Блокирующая задача «'+esc(waiting[0].title)+'»'+(waiting.length>1?' +'+(waiting.length-1):'')),
  dueLater(t.due,parent?.due)&&meta(icon('TriangleAlert','sm')+'Позже родительской задачи'),
  links?.reasons.has(t.id)&&project&&meta(esc(links.reasons.get(t.id))),
  details&&!tree&&links.byTask.has(t.id)&&meta(icon('Diamond','sm')+esc(links.byTask.get(t.id).title)),
  showOwner&&meta('Моя задача')
 ].filter(Boolean).join('')
 const body='<strong>'+esc(t.title)+'</strong>'+(info?'<small>'+info+'</small>':'')
 return '<div class="task '+(done?'done':'')+'">'+
 btn('toggle',done?icon('Check','sm'):'','check',t.id,(done?'Открыть повторно — ':'Завершить — ')+t.title)+
 (details?detailLink('task',t.id,body,'itemname'):btn('editTask',body,'itemname',t.id))+
 deadline(t,day,state.settings)+priorityFlag(t)+
 (links&&!details?ib('planDetail','ArrowUpRight','Страница задачи — '+t.title,'task/'+t.id):
  ib('editTask','Ellipsis','Действия с задачей',t.id))+'</div>'
}
export function workList(state,ui,toolbar=control=>control){
 const filter=ui.agentFilter||'all'
 const day=today(state.settings),time=clockTime(state.settings)
 const tasks=ordered(state.tasks.filter(t=>t.owner===(ui.agent||'dot')&&matchesFilter(t,filter,day,time)))
 const control='<div class="filters"><select aria-label="Фильтр по статусу" id="agentFilter">'+options({...filters,...assignmentStatuses,archived:'Архив'},filter)+'</select>'+badge(tasks.length)+'</div>'
 return toolbar(control)+
 (tasks.length?'<div class="assignments">'+tasks.map(t=>assignmentRow(t,state,ui)).join('')+'</div>':empty('Поручений нет','Bot'))
}
function milestoneRow(m,state,tree,links){
 const tasks=links.members.get(m.id)||[],notice=milestoneNotice(m,links)
 const progress=tasks.length?'Выполнено '+tasks.filter(t=>t.status==='done').length+' из '+tasks.length:'Нет связанных задач'
 const label=tree?'Веха':'Веха · '+(byId(state.projects,m.projectId)?.title||'Проект')
 return '<div class="task milestone'+(m.achievedAt?' achieved':'')+'">'+
 btn('achieve',icon(m.achievedAt?'CheckCheck':'Diamond'),'ib diamond',m.id,(m.achievedAt?'Вернуть веху — ':'Отметить достижение — ')+m.title)+
 btn('editMilestone','<strong>'+esc(m.title)+'</strong><small>'+meta(esc(label))+meta(progress)+(m.achievedAt?meta('Достигнута '+achievedText(m,state.settings)):'')+
 (notice?meta(icon('TriangleAlert','sm')+esc(notice)):'')+'</small>','itemname',m.id)+
 deadline(m,today(state.settings),state.settings)+ib('planDetail','ArrowUpRight','Страница вехи — '+m.title,'milestone/'+m.id)+'</div>'
}
function milestoneGroup(m,state,content,links,ui){
 const tree=!!ui,token='milestone/'+m.id
 const folded=!!content&&ui?.collapsed?.has(token)
 const fold=tree&&content?disclosure(ui,token,'задачи вехи — '+m.title,'ib milestone-fold'):''
 const status=m.archived?' · Архив':m.achievedAt?' · Достигнута':''
 // A caption supplies context without a second achievement action or a false deadline.
 const header=m.isMilestone?milestoneRow(m,state,tree,links):
  detailLink('milestone',m.id,icon('Diamond','sm')+'<span>'+esc(m.title+status)+'</span>','milestone-caption')
 return '<section class="milestone-group" data-milestone="'+esc(m.id)+'"><div class="milestone-heading">'+fold+header+'</div>'+
  (content&&!folded?'<div class="milestone-tasks">'+content+'</div>':'')+'</section>'
}
function dateRows(items,state,links){
 // Within one date period the earliest due item determines the group's position.
 // Only the period containing the milestone itself gets its full editable row.
 const blocks=[],byMilestone=new Map()
 for(const t of items){
  const m=t.isMilestone?t:links.byTask.get(t.id)
  if(!m){blocks.push({html:taskRow(t,state,false,false,links)});continue}
  let block=byMilestone.get(m.id)
  if(!block){
   block={milestone:m,html:''}
   blocks.push(block)
   byMilestone.set(m.id,block)
  }
  if(t.isMilestone)block.milestone=t
  else block.html+=taskRow(t,state,false,false,links)
 }
 return blocks.map(b=>b.milestone?milestoneGroup(b.milestone,state,b.html,links):b.html).join('')
}
function listView(state,rows,day,links,ui){
 const groups=new Map(),time=clockTime(state.settings),soon=today(state.settings,7)
 for(const t of ordered([...rows.tasks,...rows.milestones])){
  const date=dueDay(t.due)
  const title=t.status==='done'?'Завершённые':!date?'Без срока':pastDue(t.due,day,time)?'Просрочено':date===day?'Сегодня':date<=soon?'Ближайшие 7 дней':'Позже'
  if(!groups.has(title))groups.set(title,[])
  groups.get(title).push(t)
 }
 return [...groups].map(([label,items])=>{
  const token='dates/'+label
  const tone=label==='Просрочено'?'overdue':label==='Сегодня'?'today':''
  return '<section class="panel day-group" data-tone="'+tone+'"><h2>'+
   disclosure(ui,token,'группу «'+label+'»','day-toggle',label+badge(items.length))+'</h2>'+
   (ui.collapsed?.has(token)?'':dateRows(items,state,links))+'</section>'
 }).join('')
}
function treeView(state,ui,rows,links){
 const scope=ui.scope||'',archive=ui.filter==='archived'
 const showEmpty=['active','all','archived'].includes(ui.filter||'active')
 const seen=new Set(),panels=[]
 function branch(kind,key,name,heading,body,tools='',extra=''){
  const token=kind+'/'+key,folded=ui.collapsed?.has(token)
  return '<section class="branch '+kind+' '+extra+'"><div class="branch-head">'+
    disclosure(ui,token,'— '+name,'folder-label',heading)+
    tools+'</div>'+(folded?'':'<div class="branch-body">'+body+'</div>')+'</section>'
 }
 const placements=new Map()
 for(const t of rows.tasks){
  const place=placementOf(t)
  if(!placements.has(place))placements.set(place,[])
  placements.get(place).push(t)
 }
 const tasksAt=placement=>ordered(placements.get(placement)||[])
 function taskTree(tasks){
  const ids=new Set(tasks.map(t=>t.id)),children=new Map()
  for(const t of tasks){
   if(!children.has(t.parentId))children.set(t.parentId,[])
   children.get(t.parentId).push(t)
  }
  function node(t,depth=0){
   if(seen.has(t.id))return ''
   seen.add(t.id)
   const kids=children.get(t.id)||[],token='task/'+t.id,folded=ui.collapsed?.has(token)
   const fold=kids.length?disclosure(ui,token,'подзадачи — '+t.title,'ib'):''
   const subtree=kids.map(k=>node(k,depth+1)).join('')
   return '<div class="tree-line'+(depth?' nested':'')+'" style="--level:'+Math.min(depth,5)+'">'+fold+taskRow(t,state,false,depth?'child':'root',links)+'</div>'+(folded?'':subtree)
  }
  return tasks.filter(t=>!ids.has(t.parentId)).map(t=>node(t)).join('')+tasks.map(t=>node(t)).join('')
 }
 const projectBody=p=>{
  const milestones=ordered(rows.milestones.filter(m=>m.projectId===p.id))
  const {groups,unassigned}=projectGroups(tasksAt('p:'+p.id),milestones,links)
  const linked=groups.map(({milestone,tasks})=>milestoneGroup(milestone,state,taskTree(tasks),links,ui)).join('')
  const remaining=taskTree(unassigned)
  const body=linked+(remaining?'<section class="unassigned-tasks"><h3>Без вехи</h3>'+remaining+'</section>':'')
  if(!body&&(!showEmpty||!!p.archived!==archive))return ''
  const tasks=links.projectTasks.get(p.id)||[]
  const done=tasks.filter(t=>t.status==='done').length
  const helper=p.archived?'Архив':tasks.length?done+' из '+tasks.length:''
  const heading=dot(p)+'<strong>'+esc(p.title)+'</strong>'+(helper?'<small>'+helper+'</small>':'')
  const tools=(p.archived?'':ib('addMilestone','Diamond','Добавить веху — '+p.title,p.id)+ib('addTask','Plus','Добавить задачу — '+p.title,'p:'+p.id))+ib('editProject','Pencil','Изменить проект — '+p.title,p.id)
  const detail='<div class="stage">'+detailLink('project',p.id,esc(p.stage||'Открыть проект')+icon('ArrowUpRight','sm'))+'</div>'
  return branch('project-tree',p.id,p.title,heading,detail+(body||'<p class="quiet">Нет записей по выбранному фильтру</p>'),tools)
 }
 const allProjects=[...state.projects].sort(byTitle)
 const groupProjects=a=>allProjects.filter(p=>(p.activityId||'')===a&&(!scope||scope==='a:'+a||scope==='p:'+p.id)).map(projectBody).join('')
 for(const a of [...state.activities].sort(byTitle)){
  if(scope&&scope!=='a:'+a.id&&!(scope.startsWith('p:')&&byId(state.projects,scope.slice(2))?.activityId===a.id))continue
  const body=groupProjects(a.id)+taskTree(tasksAt('a:'+a.id))
  if(!body&&(!showEmpty||!!a.archived!==archive))continue
  const tools=(a.archived?'':ib('addProject','FolderPlus','Добавить проект — '+a.title,a.id)+ib('addTask','Plus','Добавить задачу — '+a.title,'a:'+a.id))+ib('editActivity','Pencil','Изменить деятельность — '+a.title,a.id)
  panels.push(branch('area',a.id,a.title,icon('Layers')+'<strong>'+esc(a.title)+'</strong>'+(a.archived?'<small>Архив</small>':''),body||'<p class="quiet">Нет записей по выбранному фильтру</p>',tools,'panel'))
 }
 const projects=groupProjects('')
 if(projects)panels.push('<section class="panel free-projects">'+projects+'</section>')
 const free=taskTree(tasksAt(''))
 if(free)panels.push(branch('area','unbound/','Без привязки',icon('Inbox')+'<strong>Без привязки</strong>',free,'','panel'))
 // Keep records with broken references accessible for repair.
 const rest=rows.tasks.filter(t=>!seen.has(t.id)).map(t=>taskRow(t,state)).join('')+
  rows.milestones.filter(m=>!byId(state.projects,m.projectId)).map(m=>milestoneRow(m,state,false,links)).join('')
 if(rest)panels.push('<section class="panel"><h2>Проверить связи</h2>'+rest+'</section>')
 return panels.join('')
}
export function planning(state,ui){
 const links={...milestoneLinks(state),index:rowIndex(state)}
 const view=switcher('view',{dates:icon('CalendarDays','sm')+'По срокам',tree:icon('ListTree','sm')+'По деятельности',
  projects:icon('Folder','sm')+'Проекты',milestones:icon('Diamond','sm')+'Вехи',tasks:icon('ListChecks','sm')+'Задачи'},
  ui.planDetail?ui.planDetail.kind+'s':ui.view||'dates','Планирование','switcher plan-views')
 if(ui.planDetail||['projects','milestones','tasks'].includes(ui.view)){
  const grouped=ui.planDetail&&ui.planDetail.kind!=='task'
  const row=(t,nested)=>taskRow(t,state,false,nested===true?'child':grouped?'root':false,links,true)
  return '<div class="planner">'+view+planPage(state,ui,links,row,filters)+'</div>'
 }
 const day=today(state.settings),rows=planRows(state,ui,day),tree=ui.view==='tree'
 const controls=view+'<div class="plan-controls">'+
  '<div class="filters"><select aria-label="Фильтр по статусу" id="filter">'+options({...filters,...statuses,archived:'Архив'},ui.filter||'active')+'</select>'+
  '<select aria-label="Деятельность или проект" id="scope">'+options(scopeOptions(state,'',true),ui.scope||'')+'</select></div></div>'
 const content=tree?treeView(state,ui,rows,links):listView(state,rows,day,links,ui)
 const add=(act,text,symbol)=>btn(act,icon(symbol,'sm')+text,'textlink')
 const emptyState='<section class="panel plan-empty">'+empty('Нет задач и вех по этому фильтру','CalendarCheck')+add('addTask','Новая задача','Plus')+'</section>'
 const tools='<div class="plan-tools" role="group" aria-label="Создать">'+add('addTask','Задача','Plus')+add('addProject','Проект','FolderPlus')+add('addActivity','Деятельность','Layers')+add('addMilestone','Веха','Diamond')+'</div>'
 return '<div class="planner">'+controls+tools+'<div class="plan-content">'+(content||emptyState)+'</div></div>'
}
