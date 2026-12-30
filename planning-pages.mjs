import {btn,esc,icon,ib,link,badge,dot,options,statuses,today,dueText,empty,ordered,priorityFlag,progressMeter,taskPercent} from './components.mjs'
import {byTitle,byMilestoneDate,duration,matchesFilter,milestoneNotice,projectGroups,scopeName} from './lib/planning.mjs'
import {projectOf,placementOf} from './lib/relations.mjs'
import {calendarStats,zoned} from './lib/calendar-time.mjs'
import {clockTime,dueDay,dueTime} from './lib/schedule.mjs'

const kinds={
 project:{label:'Проект',list:'Проекты',icon:'Folder',edit:'editProject',create:'addProject',new:'Новый проект'},
 milestone:{label:'Веха',list:'Вехи',icon:'Diamond',edit:'editMilestone',create:'addMilestone',new:'Новая веха'},
 task:{label:'Задача',list:'Задачи',icon:'ListChecks',edit:'editTask',create:'addTask',new:'Новая задача'}
}
const fullDate=due=>due?dueDay(due).split('-').reverse().join('.')+(dueTime(due)?' · '+dueTime(due):''):'Без срока'
export const achievedText=(m,settings)=>fullDate(zoned(m.achievedAt,settings.timeZone))
const byId=(rows,id)=>rows.find(row=>row.id===id)
const tool=(action,text,symbol,id='',cls='textlink')=>btn(action,icon(symbol,'sm')+text,cls,id)
const hint=text=>text?'<p class="plan-hint">'+icon('TriangleAlert','sm')+esc(text)+'</p>':''
const quiet=text=>'<p class="quiet">'+esc(text)+'</p>'
const fact=(label,body)=>'<div><dt>'+label+'</dt><dd>'+body+'</dd></div>'
const summary=content=>'<dl class="plan-facts">'+content+'</dl>'
const mark=(glyph,tone='blue')=>'<span aria-hidden="true" class="plan-mark '+tone+'">'+icon(glyph)+'</span>'
const group=(title,body,extra='',glyph='ListChecks',tone='blue')=>'<section class="plan-group"><div class="title"><h3>'+mark(glyph,tone)+title+'</h3>'+extra+'</div>'+body+'</section>'

export function detailLink(kind,id,body,cls='plan-link'){
 const value=esc(kind+'/'+id)
 return '<a href="#plan/'+value+'" data-act="planDetail" data-value="'+value+'" class="'+cls+'">'+body+'</a>'
}
function related(kind,row){
 if(!row)return 'Запись недоступна'
 return detailLink(kind,row.id,(kind==='project'?dot(row):'')+'<span>'+esc(row.title)+(row.archived?' · Архив':'')+'</span>'+icon('ArrowUpRight','sm'))
}
function progress(tasks){
 if(!tasks?.length)return '<span class="plan-progress">Нет задач</span>'
 const done=tasks.filter(t=>t.status==='done').length
 const pct=100*done/tasks.length
 return '<span class="plan-progress'+(done===tasks.length?' complete':'')+'" aria-label="Выполнено '+done+' из '+tasks.length+'">'+
  '<span>'+done+' из '+tasks.length+'<b>'+Math.round(pct)+'%</b></span><i aria-hidden="true" style="--part:'+pct+'%"></i></span>'
}
function projectRow(project,links,day){
 const next=links.projectMilestones.get(project.id)?.find(m=>m.due&&!m.achievedAt)
 return '<div class="plan-line">'+
  detailLink('project',project.id,'<span class="plan-folder">'+mark('FolderOpen')+dot(project)+'</span><span><strong>'+esc(project.title)+'</strong><small>'+
   esc(project.archived?'Архив':project.stage||'Этап не указан')+'</small></span>','plan-name')+
  (project.archived?'':progress(links.projectTasks.get(project.id))+
  (next?detailLink('milestone',next.id,icon('Diamond','sm')+'<span><small>Ближайшая веха · '+dueText(next.due,day)+'</small>'+esc(next.title)+'</span>','plan-next'):
   '<small>Нет предстоящих вех</small>'))+
  ib('editProject','Pencil','Изменить проект — '+project.title,project.id)+'</div>'
}
function milestoneRow(m,links,settings,project){
 const status=m.achievedAt?'Достигнута '+achievedText(m,settings):'В работе'
 const notice=milestoneNotice(m,links)
 return '<div class="plan-line">'+
  detailLink('milestone',m.id,(m.achievedAt?mark('CheckCheck','green'):mark('Diamond','purple'))+'<span><strong>'+esc(m.title)+'</strong>'+
  '<small>'+fullDate(m.due)+' · '+(m.archived?'Архив · ':'')+status+'</small>'+
  (notice?'<small class="plan-alert">'+esc(notice)+'</small>':'')+'</span>','plan-name')+
  progress(links.members.get(m.id))+(project?related('project',project):'')+
  ib('editMilestone','Pencil','Изменить веху — '+m.title,m.id)+'</div>'
}

function catalogue(state,ui,links,task,filters){
 const kind=ui.view.slice(0,-1),spec=kinds[kind],day=today(state.settings),time=clockTime(state.settings)
 const {filter='all',scope='',query=''}=ui.planFilters?.[ui.view]||{}
 const choices={
  project:{all:'Действующие',archived:'Архив'},
  milestone:{all:'Все статусы',active:'В работе',done:'Достигнутые',late:'Просроченные',archived:'Архив'},
  task:{...filters,...statuses,archived:'Архив'}
 }
 const search=query.trim().toLocaleLowerCase('ru')
 const projectIndex=links.index.projects
 const rows=state[ui.view].filter(r=>{
  if(kind==='task'&&r.owner!=='me')return false
  const item=kind==='milestone'?{...r,status:r.achievedAt?'done':'todo'}:r
  if(!matchesFilter(item,filter,day,time))return false
  if(scope&&kind!=='project'){
   const pid=kind==='milestone'?r.projectId:projectOf(r)
   if(scope==='none'?pid:'p:'+pid!==scope)return false
  }
  return !search||[r.title,r.notes,r.stage].some(s=>s?.toLocaleLowerCase('ru').includes(search))
 })
 const select=(key,label,items,value)=>'<select id="plan-'+key+'" data-plan-filter="'+key+'" aria-label="'+label+'">'+options(items,value)+'</select>'
 const projects=Object.fromEntries([...state.projects].sort(byTitle).map(p=>['p:'+p.id,p.title+(p.archived?' · Архив':'')]))
 const controls='<div class="plan-catalogue-tools">'+
  '<div class="plan-search">'+icon('Search','sm')+'<input type="search" id="plan-search" data-plan-filter="query" aria-label="Поиск по названию и описанию" placeholder="Название или описание" value="'+esc(query)+'"></div>'+
  select('filter','Фильтр по статусу',choices[kind],filter)+
  (kind==='project'?'':select('scope','Фильтр по проекту',{'':'Все проекты',...(kind==='task'?{none:'Без проекта'}:{}),...projects},scope))+
  '</div>'
 const list=kind==='project'?rows.sort(byTitle).map(p=>projectRow(p,links,day)):
  kind==='milestone'?rows.sort(byMilestoneDate).map(m=>milestoneRow(m,links,state.settings,projectIndex.get(m.projectId))):
  ordered(rows).map(task)
 const head='<div class="title"><h2>'+spec.list+badge(rows.length)+'</h2>'+tool(spec.create,spec.new,'Plus','','plan-add')+'</div>'
 const columns=kind==='task'||kind==='project'&&filter==='archived'?'':'<div class="plan-columns" aria-hidden="true">'+
  '<span>'+(kind==='project'?'Проект и этап':'Веха и срок')+'</span><span>Выполнено</span><span>'+(kind==='project'?'Следующая веха':'Проект')+'</span></div>'
 return '<section class="plan-catalogue panel">'+head+controls+
  (list.length?columns+list.join(''):empty('Нет записей по выбранным условиям',spec.icon))+'</section>'
}

// Build the hierarchy before grouping its roots by milestone. A date changes
// membership, never parentage. A parent outside the selection leaves a root.
function taskBranches(rows,render,ancestor){
 const branches=new Map(),children=ancestor?.children||new Map()
 const seen=new Set(ancestor?[ancestor.id]:[])
 function kidsOf(id){
  const kids=children.get(id)?.filter(t=>!seen.has(t.id))||[]
  return ancestor&&kids.length>1?ordered(kids):kids
 }
 function branch(root){
  if(seen.has(root.id))return
  const html=[],stack=[{row:root,depth:0}]
  while(stack.length){
   const {row,depth}=stack.pop()
   if(!row){html.push('</ul></li>');continue}
   if(seen.has(row.id))continue
   seen.add(row.id)
   html.push('<li class="plan-node" data-task-id="'+esc(row.id)+'" data-depth="'+depth+'">',render(row,depth>0))
   const kids=kidsOf(row.id)
   if(!kids.length){html.push('</li>');continue}
   html.push('<ul class="plan-children" role="list">')
   stack.push({})
   for(let i=kids.length-1;i>=0;i--)stack.push({row:kids[i],depth:depth+1})
  }
  branches.set(root,html.join(''))
 }
 if(ancestor){
  for(const t of rows)branch(t)
 }else{
  const byId=new Map(rows.map(t=>[t.id,t]))
  for(const t of byId.values()){
   if(!children.has(t.parentId))children.set(t.parentId,[])
   children.get(t.parentId).push(t)
  }
  for(const t of byId.values())if(!byId.has(t.parentId))branch(t)
  // A bad merge can leave a cycle with no root. Break a single edge in it.
  for(let t of byId.values())if(!seen.has(t.id)){
   const path=new Set()
   while(!path.has(t.id)){path.add(t.id);t=byId.get(t.parentId)}
   branch(t)
  }
 }
 return branches
}
function taskTree(branches,roots=[...branches.keys()]){
 return roots.length?'<ul class="plan-task-tree" role="list">'+roots.map(t=>branches.get(t)).join('')+'</ul>':''
}
function projectPage(p,{state,links,task}){
 const activity=byId(state.activities,p.activityId)
 const members=links.projectTasks.get(p.id)||[]
 const branches=taskBranches(ordered(members),(t,nested)=>{
  const m=links.byTask.get(t.id)
  if(!nested||m===links.byTask.get(t.parentId))return task(t,nested)
  const stage=m?detailLink('milestone',m.id,icon('Diamond','sm')+'Веха · '+esc(m.title),'plan-node-stage'):
   '<span class="plan-node-stage">'+icon('Inbox','sm')+'Без вехи</span>'
  return task(t,nested)+stage
 })
 const {groups,unassigned}=projectGroups([...branches.keys()],links.projectMilestones.get(p.id)||[],links)
 const count=members.filter(t=>!links.byTask.has(t.id)).length
 const facts=summary(fact('Деятельность',activity?esc(activity.title):p.activityId?'Связь недоступна':'Без привязки')+
  fact('Этап',esc(p.stage||'Не указан'))+(p.archived?'':fact('Выполнено',progress(members))))
 const archiveTasks=ordered(state.tasks.filter(t=>projectOf(t)===p.id&&(p.archived||t.archived)))
 const archiveMilestones=state.milestones.filter(m=>m.projectId===p.id&&(p.archived||m.archived)).sort(byMilestoneDate)
 const archive=archiveTasks.length||archiveMilestones.length?group(p.archived?'Связанные записи':'Архив',
  archiveMilestones.map(m=>related('milestone',m)).join('')+taskTree(taskBranches(archiveTasks,t=>related('task',t)))):''
 if(p.archived)return {facts,body:archive||group('Архив',quiet('Нет связанных записей.'),'','Archive')}
 const nestedOnly=quiet('Подзадачи показаны у родительских задач.')
 const body=groups.map(({milestone:m,tasks})=>'<div class="plan-stage">'+milestoneRow(m,links,state.settings)+
  (taskTree(branches,tasks)||(links.members.has(m.id)?nestedOnly:''))+'</div>').join('')
 return {facts,actions:tool('addTask','Новая задача','Plus','p:'+p.id,'outline'),
  body:group('Вехи проекта',body||quiet('У проекта пока нет вех.'),tool('addMilestone','Веха','Plus',p.id),'Diamond','purple')+
   group('Без вехи',taskTree(branches,unassigned)||(count?nestedOnly:quiet('Нет задач без вехи.')),badge(count),'Inbox')+archive}
}

function milestonePage(m,{state,links,task}){
 const tasks=ordered(links.members.get(m.id)||[])
 const project=byId(state.projects,m.projectId)
 const facts=summary(fact('Проект',related('project',project))+fact('Плановая дата',fullDate(m.due))+
  fact('Достижение',m.achievedAt?achievedText(m,state.settings):'В работе')+fact('Выполнено',progress(tasks)))
 const actions=m.archived||project?.archived?'':tool('achieve',m.achievedAt?'Вернуть в работу':'Отметить достижение',m.achievedAt?'Undo2':'CheckCheck',m.id,'outline')
 const note=project?.archived?'Проект в архиве. Распределение задач приостановлено.':milestoneNotice(m,links)
 return {facts,actions,body:group('Задачи вехи',hint(note)+(taskTree(taskBranches(tasks,task))||quiet('Нет задач с подходящим сроком.')),badge(tasks.length))}
}

function tracking(t,calendar,zone){
 const entries=(calendar?.records||[]).filter(r=>r.taskId===t.id&&['work','plan'].includes(r.kind)).sort((a,b)=>b.start.localeCompare(a.start))
 if(!entries.length)return group('Учёт времени',quiet(calendar?.loading?'Загрузка календаря…':calendar?.error?'Данные календаря недоступны.':'Нет записей времени.'),'','Clock3','green')
 const work=entries.filter(r=>r.kind==='work')
 let total=''
 if(work.length){
  const days=work.flatMap(r=>[r.start,r.end||new Date().toISOString()]).map(iso=>zoned(iso,zone).slice(0,10)).sort()
  const {busy}=calendarStats(work,days[0],days.at(-1),zone)
  total='<strong>'+esc(duration(busy))+'</strong>'
 }
 return group('Учёт времени',entries.map(r=>{
  const label=r.kind==='plan'?'План':r.end?'Учтено':'Таймер идёт'
  const from=zoned(r.start,zone),until=r.end?zoned(r.end,zone):''
  const span=fullDate(from)+(until?' — '+(dueDay(from)===dueDay(until)?dueTime(until):fullDate(until)):'')
  return btn('calEdit',icon('Clock3','sm')+'<span>'+esc(label+' · '+r.title)+'<small>'+span+'</small></span>','plan-name',r.id)
 }).join(''),total,'Clock3','green')
}

function taskPage(t,{state,ui,links,task}){
 const all=state.tasks.filter(s=>s.owner==='me'),parent=byId(all,t.parentId)
 const project=byId(state.projects,projectOf(t)),m=links.byTask.get(t.id)
 const direct=ordered(links.index.children.get(t.id)||[])
 const children=taskTree(taskBranches(direct,(row,nested)=>{
  // Preserve the standard project and milestone labels across scope changes.
  const sameScope=placementOf(row)===placementOf(links.index.tasks.get(row.parentId))
  return task(row,nested&&sameScope&&links.byTask.get(row.id)===links.byTask.get(row.parentId))
 },{id:t.id,children:links.index.children}))
 const blockers=ordered(all.filter(s=>t.afterIds?.includes(s.id)))
 const successors=ordered(all.filter(s=>s.afterIds?.includes(t.id)))
 const facts=summary(fact('Статус','<span class="plan-status s-'+t.status+'">'+statuses[t.status]+'</span>')+fact('Срок',tool('due',fullDate(t.due),'CalendarDays',t.id))+
  fact('Выполнено',btn('taskProgress',progressMeter(t)+icon('Pencil','sm'),'progress-edit',t.id,'Изменить процент выполнения · '+taskPercent(t)+'%'))+
  fact('Приоритет',priorityFlag(t))+fact(project?'Проект':'Привязка',project?related('project',project):esc(scopeName(state,placementOf(t))))+
  fact('Веха',m?related('milestone',m):esc(links.reasons.get(t.id)))+
  (t.parentId?fact('Родительская задача',related('task',parent)):''))
 const deps=blockers.map(task).join('')+(successors.length?'<h4>Зависят от этой задачи</h4>'+successors.map(task).join(''):'')
 const actions=tool('toggle',t.status==='done'?'Открыть повторно':'Завершить',t.status==='done'?'Undo2':'Check',t.id,'outline')+
  tool('history','История','History',t.id)
 return {facts,actions,body:group('Подзадачи',children||quiet('Нет подзадач.'),t.archived?'':tool('addChild','Подзадача','Plus',t.id))+
  group('Предшественники',deps||quiet('Нет зависимостей.'),'','GitBranch','purple')+tracking(t,ui.calendar,state.settings.timeZone)}
}

function detail({kind,id},context){
 const {state}=context,spec=kinds[kind],row=byId(state[kind+'s'],id)
 const controls=tool('planBack','Назад','ArrowLeft')
 if(!row||kind==='task'&&row.owner!=='me')return '<section class="panel plan-intro">'+controls+
  '<h2 tabindex="-1">Запись недоступна</h2>'+quiet('Проверьте адрес и состояние синхронизации.')+'</section>'
 const conflicts=(state.conflicts||[]).filter(c=>c.kind===kind&&c.recordId===id)
 const issues=(state.issues||[]).filter(i=>i.kind===kind&&i.id===id)
 const warning=conflicts.map(c=>tool('conflict','Разрешить разногласие','TriangleAlert',c.id)).join('')+issues.map(i=>hint(i.message)).join('')
 const archive=ib('archive',row.archived?'ArchiveRestore':'Archive',row.archived?'Вернуть из архива':'В архив',kind+'/'+id)
 const head='<section class="panel plan-intro"><div class="title">'+controls+
  tool(spec.edit,'Изменить','Pencil',id)+archive+'</div><div class="plan-identity">'+
  mark(spec.icon,kind==='milestone'?'purple':kind==='project'?'green':'blue')+
  '<div><small>'+spec.label+(row.archived?' · Архив':'')+'</small><h2 tabindex="-1">'+esc(row.title)+'</h2></div></div>'+
  (row.notes?'<p class="plan-description">'+esc(row.notes)+'</p>':'')+link(row.url)+warning
 const {facts,actions,body}=({task:taskPage,milestone:milestonePage,project:projectPage})[kind](row,context)
 return head+facts+(actions?'<div class="plan-actions">'+actions+'</div>':'')+'</section><div class="panel plan-records">'+body+'</div>'
}

export function planPage(state,ui,links,task,filters){
 if(!ui.planDetail)return catalogue(state,ui,links,task,filters)
 return '<div class="plan-detail">'+detail(ui.planDetail,{state,ui,links,task})+'</div>'
}
