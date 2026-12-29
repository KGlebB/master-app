import {agentGroups,planningGroups} from './lib/home-groups.mjs'
import {dotFilter} from './lib/assignment-notices.mjs'
import {badge,btn,empty,esc,fieldName,icon,plural,sections,tileTitle,title} from './components.mjs'
import {assignmentRow,taskRow} from './planning.mjs'

const headings={
 late:'Просрочено',today:'Сегодня',tomorrow:'Завтра',soon:'Следующие 6 дней',later:'Позже',undated:'Без срока',
 problems:'Ошибки и конфликты',waiting:'Ждут ответа',pending:'Задачи на подтверждение',results:'Новые результаты',
 doing:'В работе',todo:'В очереди'
}
const labels={
 late:['просрочена','просрочены','просрочено'],today:'на сегодня',tomorrow:'на завтра',soon:'на следующие 6 дней',
 later:'позже',undated:'без срока',doing:'в работе',todo:'в очереди',pending:'на подтверждение',
 waiting:['ждёт ответа','ждут ответа','ждут ответа'],results:['новый результат','новых результата','новых результатов']
}
function problemLabel(items,state){
 const n=items.length
 if(items.every(t=>t.kind==='exchangeFailed'))return icon('CloudOff',22)+'<span>Сбой обмена</span>'
 if(items.every(t=>t.kind==='exchangeError'))return '<b>'+n+'</b> <span>'+
  plural(n,['запись не принята','записи не приняты','записей не принято'])+'</span>'
 const conflicts=new Set(state.conflicts?.filter(c=>c.kind==='task').map(c=>c.recordId))
 const forms=items.every(t=>t.status==='error')?['ошибка','ошибки','ошибок']:
  items.every(t=>conflicts.has(t.id))?['с конфликтом','с конфликтами','с конфликтами']:['проблема','проблемы','проблем']
 return '<b>'+n+'</b> <span>'+plural(n,forms)+'</span>'
}
function metric({key,items},state){
 const n=items.length,label=labels[key]
 const content=key==='problems'?problemLabel(items,state):
  '<b>'+n+'</b> <span>'+(Array.isArray(label)?plural(n,label):label)+'</span>'
 return '<button type="button" class="home-metric" data-act="homeGroup" data-value="'+key+'" data-count="'+n+'">'+content+'</button>'
}
function more(groups){
 const count=groups.reduce((sum,g)=>sum+g.items.length,0)
 const noun=groups.some(g=>g.key==='pending')?'':' '+plural(count,['поручение','поручения','поручений'])
 return '<button type="button" class="home-more" data-act="homeGroup" data-value="more" data-count="'+count+
  '" data-groups="'+groups.map(g=>g.key).join(',')+'">Ещё '+count+noun+'</button>'
}
function tile(page,image,groups,state){
 const name=sections[page][0]
 return '<section class="tile destination home-summary '+page+'" aria-label="'+name+'">'+
  btn('go',tileTitle(name)+'<img src="./assets/'+image+'.svg" alt="">','home-title',page)+
  '<div class="home-metrics">'+(groups.length?groups.slice(0,2).map(g=>metric(g,state)).join(''):'<p>Нет открытых задач</p>')+
  (page==='log'&&groups.length>2?more(groups.slice(2)):'')+'</div></section>'
}
export function homeTiles(state,ui){
 const plan=planningGroups(state).filter(g=>g.items.length)
 const agents=agentGroups(state,ui)
 const normal=g=>g.key==='doing'||g.key==='todo'
 const attention=agents.filter(g=>!normal(g)&&g.items.length)
 return tile('plan','folders',plan,state)+tile('log','orbit',attention.length?attention:agents.filter(normal),state)
}

export function proposalRow(row){
 return '<div class="proposal"><span><strong>'+esc(row.title)+'</strong>'+
  (row.due?'<small>Срок — '+esc(row.due.replace('T',' '))+'</small>':'')+'</span>'+
  btn('approveDot','Добавить в задачи','primary',row.key)+btn('rejectDot','Отклонить','outline',row.key)+'</div>'
}

// A task can need several decisions. Only the list offers actions so a click
// cannot replace a partially edited form with a conflict dialog.
export function assignmentReasons(t,state,ui,actions=false){
 const lines=[]
 for(const c of state.conflicts||[])if(c.kind==='task'&&c.recordId===t.id){
  const field=esc(fieldName(c.field))
  lines.push(actions?btn('conflict',icon('GitBranch',16)+'Выбрать версию · '+field,'textlink',c.id):
   '<span>Конфликт · '+field+'</span>')
 }
 for(const i of state.issues||[])if(i.kind==='task'&&i.id===t.id)lines.push('<span>'+esc(i.message)+'</span>')
 if(t.status==='waiting')lines.push('<span>Агент ждёт ответа</span>')
 if(t.status==='done'&&dotFilter(state,ui.health?.dotDoneSince||ui.dotDoneSince,ui.dotRead)(t))lines.push('<span>Новый результат</span>')
 return lines.length?'<div class="assignment-reasons">'+lines.join('')+'</div>':''
}
function exchangeWarning(files=[]){
 const failed=!files.length
 return '<div class="home-exchange"><h3>'+
  (failed?'Сбой обмена с dot':'Не приняты записи dot')+'</h3>'+
  (failed?'<p>Не удалось проверить папку dot на Яндекс Диске.</p>':files.map(f=>
   '<p><strong>'+esc(f.key)+'</strong> · '+esc(f.message)+'</p>').join(''))+
  btn('refresh',icon('RefreshCw',16)+'Повторить синхронизацию','outline')+'</div>'
}
function problemList(items,state,ui){
 const tasks=items.filter(t=>t.owner==='dot')
 const files=items.filter(t=>t.kind==='exchangeError')
 const exchange=files.length||items.some(t=>t.kind==='exchangeFailed')?exchangeWarning(files):''
 return exchange+(tasks.length?'<div class="assignments">'+tasks.map(t=>
  assignmentRow(t,state,ui,assignmentReasons(t,state,ui,true))).join('')+'</div>':'')
}
function groupContent({key,items},state,ui){
 if(!items.length)return empty('В этой группе нет записей')
 if(ui.page==='plan')return items.map(t=>taskRow(t,state)).join('')
 if(key==='pending')return items.map(proposalRow).join('')
 if(key==='problems')return problemList(items,state,ui)
 return '<div class="assignments">'+items.map(t=>assignmentRow(t,state,ui)).join('')+'</div>'
}
export function selectionPage(state,ui){
 const groups=ui.page==='plan'?planningGroups(state):agentGroups(state,ui)
 const chosen=groups.filter(g=>ui.homeSelection.keys.includes(g.key))
 return '<div class="home-selection"><div class="selection-nav">'+
  btn('homeBack',icon('ArrowLeft',17)+'На главную','textlink')+
  btn('homeSection','Весь раздел'+icon('ArrowUpRight',16),'outline')+'</div>'+
  chosen.map(g=>{
   const unavailable=g.key==='pending'&&ui.live&&ui.dot?.failed
   return '<section class="panel" data-group="'+g.key+'">'+title(headings[g.key]+(unavailable?'':badge(g.items.length)))+
    (unavailable?exchangeWarning():groupContent(g,state,ui))+'</section>'
  }).join('')+'</div>'
}
