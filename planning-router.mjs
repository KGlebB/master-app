// Only record ids and view names leave the tab. Filters, focus and scroll stay
// in the browser's own history entry so a reload preserves the return path.
export const planViews=['dates','tree','projects','milestones','tasks']
export function readPlanRoute(hash){
 const path=hash.match(/^#plan\/(projects|milestones|tasks|dates|tree|(?:project|milestone|task)\/[\w-]{1,128})$/)?.[1]
 if(!path)return null
 const [kind,id]=path.split('/')
 return {path,view:id?kind+'s':kind,detail:id?{kind,id}:null}
}
export function planningRouter({ui,app,go,render,setView}){
 let active=false,navigating=false
 const entry=()=>history.state?.plan
 const url=path=>'#plan/'+path
 const save=(path,push=false,previous=false,position={})=>{
  const plan={path,previous,view:ui.view,scope:ui.scope,filter:ui.filter,filters:ui.planFilters,
   collapsed:[...ui.collapsed],...position}
  history[push?'pushState':'replaceState']({plan},'',url(path))
 }
 function beforeGo(page,selection){
  if(navigating)return
  ui.planDetail=null
  if(page==='plan'&&!selection){
   active=true
   save(ui.view)
  }else if(active){
   active=false
   if(readPlanRoute(location.hash))history.replaceState(null,'',location.pathname+location.search)
  }
 }
 function remember(){
  const current=entry()
  if(!active||!current)return
  const el=document.activeElement
  const focus=app.contains(el)?{id:el.id,act:el.dataset.act,value:el.dataset.value}:null
  save(current.path,false,current.previous,{top:window.scrollY,focus})
 }
 function navigate(path,restore=false){
  const route=readPlanRoute(url(path))
  if(!route)return
  const previous=active&&!!entry()
  if(!restore&&previous&&entry().path===path){
   document.querySelector('#modal[open]')?.close()
   return
  }
  if(!restore)remember()
  const snapshot=restore&&entry()?.path===path?entry():null
  if(snapshot){
   ui.scope=snapshot.scope
   ui.filter=snapshot.filter
   ui.planFilters=snapshot.filters
   ui.collapsed=new Set(snapshot.collapsed)
  }
  if(route.detail)ui.view=snapshot?.view||(!previous||restore?route.view:ui.view)
  else setView(route.view)
  ui.planDetail=route.detail
  if(!snapshot)save(path,!restore&&previous,!restore&&previous)
  navigating=true
  active=true
  try{go('plan')}finally{navigating=false}
  const focus=snapshot?.focus
  const target=focus?.id?document.getElementById(focus.id):focus?.act?
   [...app.querySelectorAll('article [data-act]')].find(el=>el.dataset.act===focus.act&&el.dataset.value===focus.value):null
  const fallback=route.detail?'.plan-detail h2':'.plan-views [aria-pressed=true]'
  ;(target||app.querySelector(fallback))?.focus({preventScroll:true})
  window.scrollTo(0,snapshot?.top||0)
 }
 function back(){
  if(entry()?.previous)history.back()
  else navigate(ui.planDetail.kind+'s',true)
 }
 function change(el){
  const name=el.dataset.planFilter
  if(!name)return false
  ui.planFilters??={}
  ui.planFilters[ui.view]={...ui.planFilters[ui.view],[name]:el.value}
  const start=el.selectionStart,end=el.selectionEnd
  remember()
  render()
  if(start!=null){
   const search=document.getElementById(el.id)
   search?.focus({preventScroll:true})
   search?.setSelectionRange(start,end)
  }
  return true
 }
 app.addEventListener('input',e=>{
  if(e.target.id==='plan-search'&&!e.isComposing)change(e.target)
 })
 app.addEventListener('compositionend',e=>{
  if(e.target.id==='plan-search')change(e.target)
 })
 return {beforeGo,navigate,remember,change,actions:{view:navigate,planDetail:navigate,planBack:back,
  project:id=>navigate('project/'+id)}}
}
