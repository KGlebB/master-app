import {switcher,esc,icon,btn,ib,options,priorityFlag,agents,statuses,assignmentStatuses,dateTime,ordered,today,dueText,empty,dot,badge} from './components.mjs'
import {dueDay,dueLater,pastDue,clockTime} from './lib/schedule.mjs'
import {assignmentHistory} from './assignment-history.mjs'
import {placementOf,projectOf} from './lib/relations.mjs'
import {duration,forecast,byTitle,scopeName,scopeOptions,planRows,matchesFilter,predecessorList,effectiveMilestoneLinks,automaticMilestone,tasksForMilestone,projectGroups} from './lib/planning.mjs'
import {latestReport} from './lib/dot-entry.mjs'
import {dateKey} from './lib/local.mjs'

const filters={active:'Открытые',all:'Все статусы',today:'На сегодня',late:'Просроченные'}
const byId=(list,id)=>list?.find(r=>r.id===id)
const meta=text=>'<span>'+text+'</span>'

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
export function taskRow(t,state,showOwner=false,tree=false){
 if(agents[t.owner])return assignmentRow(t,state)
 const done=t.status==='done',day=today(state.settings),placement=placementOf(t)
 const project=byId(state.projects,projectOf(t))
 const parent=byId(state.tasks,t.parentId)
 const children=state.tasks.filter(x=>x.owner==='me'&&x.parentId===t.id)
 const waiting=predecessorList(state,t)
 const names=[byId(state.activities,project?.activityId)?.title,scopeName(state,placement)].filter(Boolean)
 const info=[
  !tree&&meta((project?dot(project):'')+esc(names.join(' · '))),
  parent&&(!tree||tree==='root')&&meta(icon('CornerDownRight','sm')+esc(parent.title)),
  t.status!=='todo'&&meta(statuses[t.status]),
  children.length&&meta(icon('ListChecks','sm')+children.filter(x=>x.status==='done').length+' из '+children.length),
  !done&&waiting.length&&meta(icon('GitBranch','sm')+'Блокирующая задача «'+esc(waiting[0].title)+'»'+(waiting.length>1?' +'+(waiting.length-1):'')),
  dueLater(t.due,parent?.due)&&meta(icon('TriangleAlert','sm')+'Позже родительской задачи'),
  automaticMilestone(state,t.id)&&meta(icon('Diamond','sm')+'Авто · '+esc(automaticMilestone(state,t.id).title)),
  showOwner&&meta('Моя задача')
 ].filter(Boolean).join('')
 return '<div class="task '+(done?'done':'')+'">'+
 btn('toggle',done?icon('Check','sm'):'','check',t.id,(done?'Открыть повторно — ':'Завершить — ')+t.title)+
 btn('taskDetail','<strong>'+esc(t.title)+'</strong>'+(info?'<small>'+info+'</small>':''),'itemname',t.id)+
 deadline(t,day,state.settings)+priorityFlag(t)+
 ib('editTask','Ellipsis','Действия с задачей',t.id)+'</div>'
}
export function workList(state,ui,toolbar=control=>control){
 const filter=ui.agentFilter||'all'
 const day=today(state.settings),time=clockTime(state.settings)
 const tasks=ordered(state.tasks.filter(t=>t.owner===(ui.agent||'dot')&&matchesFilter(t,filter,day,time)))
 const control='<div class="filters"><select aria-label="Фильтр по статусу" id="agentFilter">'+options({...filters,...assignmentStatuses,archived:'Архив'},filter)+'</select>'+badge(tasks.length)+'</div>'
 return toolbar(control)+
 (tasks.length?'<div class="assignments">'+tasks.map(t=>assignmentRow(t,state,ui)).join('')+'</div>':empty('Поручений нет','Bot'))
}
function milestoneRow(m,state,tree){
 const tasks=tasksForMilestone(state,m)
 const progress=tasks.length?'Выполнено '+tasks.filter(t=>t.status==='done').length+' из '+tasks.length:'Нет связанных задач'
 const label=tree?'Веха':'Веха · '+(byId(state.projects,m.projectId)?.title||'Проект')
 return '<div class="task milestone'+(m.achievedAt?' achieved':'')+'">'+
 btn('achieve',icon(m.achievedAt?'CheckCheck':'Diamond'),'ib diamond',m.id,(m.achievedAt?'Вернуть веху — ':'Отметить достижение — ')+m.title)+
 btn('milestoneDetail','<strong>'+esc(m.title)+'</strong><small>'+meta(esc(label))+meta(progress)+(m.achievedAt?meta('Достигнута '+dateTime(m.achievedAt)):'')+'</small>','itemname',m.id)+
 deadline(m,today(state.settings),state.settings)+ib('editMilestone','Ellipsis','Изменить веху',m.id)+'</div>'
}
function taskReference(t){
 return btn('taskDetail',icon('Link2','sm')+'<span>'+esc(t.title)+'</span>'+icon('ArrowUpRight','sm'),
  'task-reference',t.id,'Открыть связанную задачу — '+t.title)
}
function milestoneGroup(m,state,content,ui){
 const tree=!!ui,token='milestone/'+m.id
 const folded=!!content&&ui?.collapsed?.has(token)
 const fold=tree&&content?disclosure(ui,token,'задачи вехи — '+m.title,'ib milestone-fold'):''
 const status=m.archived?' · Архив':m.achievedAt?' · Достигнута':''
 // A caption supplies context without a second achievement action or a false deadline.
 const header=m.isMilestone?milestoneRow(m,state,tree):
  btn('milestoneDetail',icon('Diamond','sm')+'<span>'+esc(m.title+status)+'</span>','milestone-caption',m.id,'Веха — '+m.title+status)
 return '<section class="milestone-group" data-milestone="'+esc(m.id)+'"><div class="milestone-heading">'+fold+header+'</div>'+
  (content&&!folded?'<div class="milestone-tasks">'+content+'</div>':'')+'</section>'
}
function dateRows(items,state,links){
 // Within one date period the earliest due item determines the group's position.
 // Only the period containing the milestone itself gets its full editable row.
 const blocks=[],byMilestone=new Map()
 for(const t of items){
  const milestones=t.isMilestone?[t]:links.get(t.id)
  if(!milestones){blocks.push({html:taskRow(t,state)});continue}
  for(const [i,m] of milestones.entries()){
   let block=byMilestone.get(m.id)
   if(!block){
    block={milestone:m,html:''}
    blocks.push(block)
    byMilestone.set(m.id,block)
   }
   if(t.isMilestone)block.milestone=t
   else block.html+=i?taskReference(t):taskRow(t,state)
  }
 }
 return blocks.map(b=>b.milestone?milestoneGroup(b.milestone,state,b.html):b.html).join('')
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
    (kind==='project-tree'?disclosure(ui,token,'— '+name,'ib project-fold')+
      btn('projectDetail',heading,'folder-label project-detail-title',key,'Открыть проект — '+name):
      disclosure(ui,token,'— '+name,'folder-label',heading))+
    tools+'</div>'+(folded?'':'<div class="branch-body">'+body+'</div>')+'</section>'
 }
 const tasksAt=placement=>ordered(rows.tasks.filter(t=>placementOf(t)===placement))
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
   return '<div class="tree-line'+(depth?' nested':'')+'" style="--level:'+Math.min(depth,5)+'">'+fold+taskRow(t,state,false,depth?'child':'root')+'</div>'+(folded?'':subtree)
  }
  return tasks.filter(t=>!ids.has(t.parentId)).map(t=>node(t)).join('')+tasks.map(t=>node(t)).join('')
 }
 const projectBody=p=>{
  const milestones=ordered(rows.milestones.filter(m=>m.projectId===p.id))
  const {groups,unassigned}=projectGroups(tasksAt('p:'+p.id),milestones,links)
  const linked=groups.map(({milestone,tasks,references})=>
   milestoneGroup(milestone,state,taskTree(tasks)+references.map(taskReference).join(''),ui)).join('')
  const remaining=taskTree(unassigned)
  const body=linked+(linked&&remaining?'<section class="unassigned-tasks"><h3>Без вехи</h3>'+remaining+'</section>':remaining)
  if(!body&&(!showEmpty||!!p.archived!==archive))return ''
  const tasks=state.tasks.filter(t=>t.owner==='me'&&!t.archived&&projectOf(t)===p.id)
  const done=tasks.filter(t=>t.status==='done').length
  const helper=p.archived?'Архив':tasks.length?done+' из '+tasks.length:''
  const heading=dot(p)+'<strong>'+esc(p.title)+'</strong>'+(helper?'<small>'+helper+'</small>':'')
  const tools=(p.archived?'':ib('addMilestone','Diamond','Добавить веху — '+p.title,p.id)+ib('addTask','Plus','Добавить задачу — '+p.title,'p:'+p.id))+ib('editProject','Pencil','Изменить проект — '+p.title,p.id)
  const detail=p.stage?'<div class="stage">'+esc(p.stage)+'</div>':''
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
  rows.milestones.filter(m=>!byId(state.projects,m.projectId)).map(m=>milestoneRow(m,state)).join('')
 if(rest)panels.push('<section class="panel"><h2>Проверить связи</h2>'+rest+'</section>')
 return panels.join('')
}
const detailLink=(act,r,symbol)=>btn(act,icon(symbol,'sm')+'<span>'+esc(r.title)+'</span>'+icon('ChevronRight','sm'),'detail-link',r.id)
const simpleProgress=rows=>{
 const n=rows.length,done=rows.filter(t=>t.status==='done').length,percent=n?Math.round(done/n*100):0
 return '<div class="detail-progress"><span><b>'+done+' / '+n+'</b> выполнено</span><span>'+percent+'%</span><progress max="100" value="'+percent+'" aria-label="Прогресс '+percent+'%"></progress></div>'
}
function detailPanel(title,body,tool=''){
 return '<section class="panel detail-panel"><div class="title"><h3>'+title+'</h3>'+tool+'</div>'+body+'</section>'
}
const taskList=(rows,state)=>rows.length?ordered(rows).map(t=>taskRow(t,state)).join(''):'<p class="quiet">Нет задач</p>'
const inlineNotes=r=>r.notes?'<p class="detail-notes">'+esc(r.notes)+'</p>':''
function detailPage(state,ui){
 const {kind,id}=ui.planDetail
 const list=({project:state.projects,milestone:state.milestones,task:state.tasks})[kind]
 const r=byId(list,id)
 if(!r||(kind==='task'&&r.owner!=='me'))return '<div class="panel">'+btn('planList',icon('ArrowLeft')+'Планирование','textlink')+empty('Запись недоступна','CircleAlert')+'</div>'
 const p=kind==='project'?r:byId(state.projects,kind==='milestone'?r.projectId:projectOf(r))
 const area=byId(state.activities,p?.activityId)
 const edit=({project:'editProject',milestone:'editMilestone',task:'editTask'})[kind]
 const captions={project:'Проект',milestone:'Веха',task:'Задача'}
 const breadcrumbs=btn('planList',icon('ArrowLeft','sm')+'Планирование','textlink')+
  (p&&kind!=='project'?'<span>›</span>'+btn('projectDetail',esc(p.title),'textlink',p.id):'')
 const due=r.due?dueText(r.due,today(state.settings)):'Без срока'
 const status=kind==='task'?statuses[r.status]:kind==='milestone'?(r.achievedAt?'Достигнута':'В работе'):r.stage||'В работе'
 const link=r.url?'<a class="textlink" target="_blank" rel="noopener noreferrer" href="'+esc(r.url)+'">'+icon('ExternalLink','sm')+'Ссылка на результат</a>':''
 const hero='<section class="panel detail-hero"><div class="detail-kicker">'+(p?dot(p):'')+captions[kind]+(r.archived?' · Архив':'')+'</div><div class="title"><h2>'+esc(r.title)+'</h2>'+ib(edit,'Pencil','Изменить '+captions[kind].toLowerCase(),r.id)+'</div>'+
  '<div class="detail-chips"><span>'+esc(status)+'</span>'+(kind!=='project'?'<span>'+icon('CalendarDays','sm')+esc(due)+'</span>':'')+(area?'<span>'+esc(area.title)+'</span>':'')+'</div>'+inlineNotes(r)+link+'</section>'
 let content=''
 if(kind==='project'){
  const tasks=state.tasks.filter(t=>t.owner==='me'&&!t.archived&&projectOf(t)===p.id)
  const milestones=ordered(state.milestones.filter(m=>m.projectId===p.id&&!m.archived))
  const links=effectiveMilestoneLinks(state,tasks)
  content=detailPanel('Прогресс',simpleProgress(tasks))+
   detailPanel('Вехи',milestones.map(m=>'<div class="detail-milestone">'+milestoneRow(m,state,true)+simpleProgress(tasksForMilestone(state,m))+'</div>').join('')||'<p class="quiet">Нет вех</p>',btn('addMilestone',icon('Plus','sm')+'Веха','textlink',p.id))+
   detailPanel('Задачи без вехи',taskList(tasks.filter(t=>!links.has(t.id)),state),btn('addTask',icon('Plus','sm')+'Задача','textlink','p:'+p.id))+
   detailPanel('Задачи по вехам',taskList(tasks.filter(t=>links.has(t.id)),state))
 }else if(kind==='milestone'){
  const members=tasksForMilestone(state,r)
  const auto=members.filter(t=>automaticMilestone(state,t.id)?.id===r.id)
  const explicit=members.filter(t=>!auto.some(a=>a.id===t.id))
  content=detailPanel('Прогресс',simpleProgress(members),btn('achieve',icon(r.achievedAt?'Diamond':'Check','sm')+(r.achievedAt?'Вернуть':'Достигнута'),'textlink',r.id))+
   detailPanel('Назначены вручную',taskList(explicit,state),btn('editMilestone',icon('Pencil','sm')+'Связи','textlink',r.id))+
   detailPanel('Назначены автоматически','<p class="quiet">Задачи без ручных связей относятся к ближайшей следующей вехе по сроку. При равных сроках назначение не делается.</p>'+taskList(auto,state))
 }else{
  const milestones=effectiveMilestoneLinks(state,[r]).get(r.id)||[]
  const parent=byId(state.tasks,r.parentId)
  const children=state.tasks.filter(t=>t.owner==='me'&&t.parentId===r.id&&!t.archived)
  const after=state.tasks.filter(t=>t.owner==='me'&&r.afterIds?.includes(t.id))
  content=detailPanel('Выполнение',btn('toggle',icon(r.status==='done'?'CircleCheck':'Circle')+(r.status==='done'?'Вернуть в работу':'Завершить задачу'),'outline',r.id)+simpleProgress(children))+
   detailPanel('Связи',(p?detailLink('projectDetail',p,'Folder'):'')+(parent?detailLink('taskDetail',parent,'CornerDownRight'):'')+
    milestones.map(m=>detailLink('milestoneDetail',m,'Diamond')+(automaticMilestone(state,r.id)?'<small class="quiet">Автоматически по сроку</small>':'')).join('')+
    (after.length?'<h4>Предшествующие задачи</h4>'+after.map(t=>detailLink('taskDetail',t,'GitBranch')).join(''):''),btn('editTask',icon('Pencil','sm')+'Изменить','textlink',r.id))+
   detailPanel('Подзадачи',taskList(children,state),btn('addChild',icon('Plus','sm')+'Подзадача','textlink',r.id))+
   detailPanel('История',btn('history',icon('History')+'Открыть историю','textlink',r.id))
 }
 return '<div class="planning-detail"><nav class="detail-breadcrumbs" aria-label="Навигация по планированию">'+breadcrumbs+'</nav>'+hero+'<div class="detail-grid">'+content+'</div></div>'
}
export function planning(state,ui){
 if(ui.planDetail)return detailPage(state,ui)
 const day=today(state.settings),rows=planRows(state,ui,day),tree=ui.view==='tree'
 const view=switcher('view',{dates:icon('CalendarDays','sm')+'По срокам',tree:icon('ListTree','sm')+'По деятельности'},ui.view||'dates','Группировка задач')
 const controls='<div class="plan-controls">'+view+
  '<div class="filters"><select aria-label="Фильтр по статусу" id="filter">'+options({...filters,...statuses,archived:'Архив'},ui.filter||'active')+'</select>'+
  '<select aria-label="Деятельность или проект" id="scope">'+options(scopeOptions(state,'',true),ui.scope||'')+'</select></div></div>'
 const links=effectiveMilestoneLinks(state,rows.tasks)
 const content=tree?treeView(state,ui,rows,links):listView(state,rows,day,links,ui)
 const add=(act,text,symbol)=>btn(act,icon(symbol,'sm')+text,'textlink')
 const emptyState='<section class="panel plan-empty">'+empty('Нет задач и вех по этому фильтру','CalendarCheck')+add('addTask','Новая задача','Plus')+'</section>'
 const tools='<div class="plan-tools" role="group" aria-label="Создать">'+add('addTask','Задача','Plus')+add('addProject','Проект','FolderPlus')+add('addActivity','Деятельность','Layers')+add('addMilestone','Веха','Diamond')+'</div>'
 return '<div class="planner">'+controls+tools+'<div class="plan-content">'+(content||emptyState)+'</div></div>'
}
