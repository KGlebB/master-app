import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {Store} from '../lib/store.mjs'
import {Demo,populate} from '../lib/local.mjs'
import {attention,dashboard} from '../views.mjs'
import {attentionKey} from '../lib/assignment-notices.mjs'
import {automaticMilestoneLinks,effectiveMilestoneLinks,tasksForMilestone} from '../lib/planning.mjs'
import {calendarNavigate,calendarHeading,calendarHome,calendarPage,datePicker,syncInfo} from '../calendar.mjs'
import {lazyFinance} from '../finance-loader.mjs'

const storage=()=>({getItem(k){return this[k]??null},setItem(k,v){this[k]=v}})
const fixture=async()=>{
 const db=new Store(new Demo(storage()))
 await db.init();await populate(db)
 return db.state
}
test('task notices can be read without opening a card; changed status or day renews the key',async()=>{
 const base=await fixture(),day=calendarHeading(base,{page:'home'}).day
 const done={id:'dot-done',owner:'dot',title:'Done',status:'done',updatedAt:new Date().toISOString()}
 const waiting={...done,id:'dot-wait',status:'waiting'}
 const own={...done,id:'own-today',owner:'me',status:'todo',due:day}
 const state={...base,tasks:[done,waiting,own]},ui={dotRead:new Set()}
 for(const t of state.tasks)assert.match(attention(state,ui,true).html,new RegExp('data-act="markRead" data-value="'+t.id+'"'))
 for(const t of state.tasks)ui.dotRead.add(attentionKey(t,day))
 assert.doesNotMatch(attention(state,ui,true).html,/data-act="markRead"/)
 assert.notEqual(attentionKey(own,day),attentionKey(own,'2099-01-01'))
 const changed={...waiting,_versions:{status:['another-operation']}}
 assert.match(attention({...state,tasks:[changed]},ui,true).html,/dot-wait/)
})
test('home date is independent, week arrows and calendar picker preserve civil dates',async()=>{
 const state={...await fixture(),tasks:[]},ui={page:'home',calendar:{date:'2025-01-01'}}
 const today=calendarHeading(state,ui).day
 assert.notEqual(today,ui.calendar.date);assert.match(calendarHome(state,ui),/calHomeShift/)
 calendarNavigate('calHomeShift','1',ui,state)
 assert.notEqual(calendarHeading(state,ui).day,today);assert.equal(ui.calendar.date,'2025-01-01')
 calendarNavigate('calHomeToday','',ui,state);assert.equal(calendarHeading(state,ui).day,today)
 calendarNavigate('calPick','2025-02-02',ui,state);assert.equal(ui.calendar.homeDate,'2025-02-02')
 ui.page='calendar';assert.equal(calendarHeading(state,ui).day,'2025-01-01')
 assert.match(datePicker('2024-02-29','2024-02-29',today),/data-value="2024-02-29"[^>]*aria-pressed="true"/)
 assert.doesNotMatch(calendarPage(state,ui),/type="date"/)
 assert.match(calendarPage(state,ui),/data-act="calStatus"/)
 assert.doesNotMatch(calendarPage(state,ui),/Последняя попытка/)
 assert.match(syncInfo(ui.calendar,'Europe/Moscow',true),/Обновить сейчас/)
})
test('all three detail pages preserve manual milestone assignments and omit ambiguous automatic links',async()=>{
 const base=await fixture(),p={...base.projects[0],id:'project-test',title:'Project'}
 const m=(id,due,taskIds=[])=>({id,title:id,due,projectId:p.id,taskIds})
 const first=m('m1','2030-04-01'),second=m('m2','2030-05-01'),tie=m('m3','2030-05-01')
 const t=(id,due,owner='me',status='todo')=>({id,title:id,placement:'p:'+p.id,due,owner,status,priority:5})
 const auto=t('task-test','2030-03-01T11:00'),done=t('done-test','2030-03-22','me','done'),manual=t('manual-test','2030-03-01'),ambiguous=t('tie-test','2030-04-02'),dot=t('dot-test','2030-03-01','dot')
 second.taskIds=[manual.id]
 const state={...base,projects:[p],milestones:[first,second,tie],tasks:[auto,done,manual,ambiguous,dot],conflicts:[]}
 const links=automaticMilestoneLinks(state)
 assert.equal(links.get(auto.id).id,first.id);assert.equal(links.get(done.id).id,first.id)
 assert.ok(!links.has(manual.id)&&!links.has(ambiguous.id)&&!links.has(dot.id))
 assert.equal(effectiveMilestoneLinks(state).get(manual.id)[0].id,second.id)
 assert.equal(tasksForMilestone(state,first).length,2)
 for(const [kind,id] of [['project',p.id],['milestone',first.id],['task',auto.id]]){
  const html=dashboard(state,{page:'plan',planDetail:{kind,id},filter:'all',limit:60})
  assert.match(html,/planning-detail/);assert.match(html,/detail-breadcrumbs/);assert.doesNotMatch(html,/>undefined<\/svg>/)
 }
 assert.deepEqual(first.taskIds,[]);assert.deepEqual(second.taskIds,[manual.id])
 assert.ok(!automaticMilestoneLinks({...state,conflicts:[{recordId:auto.id,field:'due'}]}).has(auto.id))
})
const diskFixture=()=>{
 const files=new Map(),reads=[]
 const disk={
  ensureDir:async()=>{},
  list:async path=>[...files].filter(([p])=>p.startsWith(path+'/')&&p.split('/').length===path.split('/').length+1).map(([p,text])=>({name:p.split('/').at(-1),type:'file',size:Buffer.byteLength(text),modified:'2026-12-30T00:00:00Z',sha256:createHash('sha256').update(text).digest('hex')})),
  read:async path=>{reads.push(path);if(!files.has(path))throw Object.assign(Error('missing'),{status:404});return files.get(path)},
  write:async (path,text)=>files.set(path,text)
 }
 return {disk,files,reads}
}
test('preview is verified, detached, precedes listing, and fresh journal stays authoritative',async()=>{
 const {disk,reads}=diskFixture(),src=new Store(disk)
 await src.init();await src.save('task','a',{title:'Before',owner:'me'})
 await src.backup()
 await src.save('task','a',{title:'After'})
 const seen=[];const db=new Store(disk,{trace:(phase)=>seen.push(phase)})
 await db.init({onPreview:state=>{
  assert.equal(state.tasks[0].title,'Before');assert.equal(db.state.tasks.length,0)
  assert.ok(!seen.includes('list:start'));state.tasks[0].title='Mutated preview'
 }})
 assert.equal(db.state.tasks[0].title,'After')
 assert.ok(seen.indexOf('backup:end')<seen.indexOf('list:start'))
 const previous=db.state;reads.length=0;await db.refresh()
 assert.equal(db.state,previous);assert.equal(reads.length,0)
 await src.save('task','a',{title:'Latest'})
 await db.refresh();assert.equal(db.state.tasks[0].title,'Latest')
})
test('missing historical operations fail closed after preview; corrupt backup is not shown',async()=>{
 const {disk,files}=diskFixture(),src=new Store(disk)
 await src.init();await src.save('task','a',{title:'Before',owner:'me'});const meta=await src.backup()
 const op=[...files.keys()].find(k=>k.startsWith('ops/')),body=files.get(op)
 files.delete(op);let previews=0
 const db=new Store(disk)
 await assert.rejects(db.init({onPreview:()=>previews++}),/Операция отсутствует/)
 assert.equal(previews,1);assert.equal(db.state.tasks.length,0)
 files.set(op,body);files.set('backups/'+meta.name,'corrupted')
 const fallback=new Store(disk)
 await fallback.init({onPreview:()=>previews++})
 assert.equal(previews,1);assert.equal(fallback.state.tasks[0].title,'Before')
})
test('finance lazy loader does not import for other pages, cancels late mounts and retains cross-tab logout',async()=>{
 let loads=0,mounts=0,logouts=0,posted=[]
 let resolve
 const channel={postMessage:msg=>posted.push(msg)}
 const root=()=>({isConnected:true,innerHTML:'',replaceChildren(){this.innerHTML=''}})
 const loader=lazyFinance(()=>logouts++,{load:()=>{loads++;return new Promise(ok=>resolve=ok)},makeChannel:()=>channel})
 loader.mount(null,{},false);assert.equal(loads,0)
 const r=root();loader.mount(r,{},false);assert.equal(loads,1)
 loader.mount(null,{},false)
 resolve({financeController:()=>({mount(){mounts++},refresh(){},logout(){}})})
 await new Promise(ok=>setImmediate(ok));assert.equal(mounts,0)
 loader.mount(root(),{},false);await new Promise(ok=>setImmediate(ok));assert.equal(mounts,1)
 // In the real controller the channel listener is replaced by financeController.
 // In this fixture the wrapper keeps the listener to test pre-load behavior.
 const early=lazyFinance(()=>logouts++,{load:()=>{throw Error('must not import')},makeChannel:()=>channel})
 channel.onmessage({data:'logout'});assert.equal(logouts,1)
 early.logout();assert.deepEqual(posted,['logout'])
})
