import {configurePins,dock} from './navigation.mjs'

import {springStep,animateSpring,trackChoices,accentTravel,trackDialogs} from './motion.mjs'
export {springStep}

export function appShell(root,ui,notify){
 const reduce=matchMedia('(prefers-reduced-motion: reduce)')
 const narrow=matchMedia('(max-width: 760px)')
 const inRoot=selector=>root.querySelector(selector)
 let x=0,v=0,target=0,frame=0,last=0
 const scrollPoints=new WeakMap()
 trackChoices(root,reduce)
 const paint=()=>root.style.setProperty('--fold',String(Math.min(1,Math.max(0,x))))
 const settle=()=>{
  cancelAnimationFrame(frame)
  frame=0;x=target;v=0;paint()
 }
 function advance(now){
  const dt=Math.max(0,(now-last)/1000)
  last=now
  ;[x,v]=springStep(x,v,target,dt)
  if(reduce.matches||Math.abs(x-target)+Math.abs(v)<.002){settle();return}
  paint()
  frame=requestAnimationFrame(advance)
 }
 function fold(t){
  target=t
  if(reduce.matches){settle();return}
  if(!frame&&x!==target){last=performance.now();frame=requestAnimationFrame(advance)}
 }
 reduce.addEventListener('change',()=>{
  settle()
  if(reduce.matches)for(const animation of document.getAnimations()){
   if(animation.id==='shell-motion')animation.cancel()
  }
 })
 function onScroll(event){
  const source=event.target
  if(source===inRoot('.pin-strip')){edges(source);return}
  const outer=source===document
  if(!outer&&!source.matches?.('.cal-scroll,[data-page-scroll]'))return
  if(document.querySelector('dialog[open]')||document.body.classList.contains('menu'))return
  const y=outer?window.scrollY:source.scrollTop
  if(outer)root.classList.toggle('scrolled',y>1)
  // The calendar mounts at the current hour or restores its previous scroll.
  // Sample that position before treating further movement as user input.
  if(!outer&&!scrollPoints.has(source)){scrollPoints.set(source,y);return}
  const point=scrollPoints.get(source)??0
  if(!outer&&y===point)return
  root.style.setProperty('--reserve',outer||window.scrollY>0?'1':'0')
  if(y<=2||y<point-24)fold(0)
  else if(y>48&&y>point+32)fold(1)
  scrollPoints.set(source,target?Math.max(point,y):Math.min(point,y))
 }
 function edges(strip){
  const remaining=strip.scrollWidth-strip.clientWidth
  strip.classList.toggle('overflow',remaining>1)
  strip.style.setProperty('--start',strip.scrollLeft>1?'var(--s16)':'0px')
  strip.style.setProperty('--end',remaining-strip.scrollLeft>1?'var(--s16)':'0px')
  strip.parentElement.style.setProperty('--progress',String(remaining>0?strip.scrollLeft/remaining:0))
 }
 function reveal(){
  const strip=inRoot('.pin-strip')
  if(!strip||!narrow.matches)return
  const current=strip.querySelector('[aria-current]')
  if(current){
   const parent=strip.getBoundingClientRect(),box=current.getBoundingClientRect()
   if(box.left<parent.left||box.right>parent.right)strip.scrollLeft+=box.left-parent.left-(parent.width-box.width)/2
  }
  edges(strip)
 }
 document.addEventListener('scroll',onScroll,{passive:true,capture:true})
 root.addEventListener('wheel',event=>{
  const strip=event.target.closest('.pin-strip')
  if(!strip||Math.abs(event.deltaX)>=Math.abs(event.deltaY)||event.ctrlKey)return
  const before=strip.scrollLeft
  strip.scrollLeft+=event.deltaY
  if(strip.scrollLeft!==before)event.preventDefault()
 },{passive:false})
 window.addEventListener('resize',()=>{reveal();light()})
 const toggle=(open=!document.body.classList.contains('menu'),restore=true)=>{
  const aside=inRoot('#sections'),button=inRoot('.dock [data-act=menu]')
  if(!aside||!button)return
  open=!!open&&narrow.matches
  if(!open&&!document.body.classList.contains('menu'))return
  document.body.classList.toggle('menu',open)
  inRoot('main').inert=open
  inRoot('.dock').inert=open
  button.setAttribute('aria-expanded',String(open))
  if(open){
   aside.setAttribute('role','dialog')
   aside.setAttribute('aria-modal','true')
   aside.querySelector('nav .current,nav [aria-current]')?.focus({preventScroll:true})
   const trigger=button.getBoundingClientRect(),panel=aside.getBoundingClientRect()
   // Reveal the sheet from the menu control without scaling its labels.
   const right=Math.max(0,panel.right-trigger.right),left=Math.max(0,trigger.left-panel.left)
   const top=Math.max(0,panel.height-trigger.height)
   animateSpring(aside,r=>({
    clipPath:'inset('+top*r+'px '+right*r+'px 0 '+left*r+'px round var(--r20))',
    opacity:Math.min(1,(1-r)*3),translate:'0 '+12*r+'px'
   }),420)
  }else{
   aside.removeAttribute('role')
   aside.removeAttribute('aria-modal')
   for(const a of aside.getAnimations())if(a.id==='shell-motion')a.cancel()
   if(restore){
    button.focus({preventScroll:true})
    animateSpring(button.querySelector('.glyph'),r=>({scale:String(1-.16*r)}),300)
   }
  }
 }
 narrow.addEventListener('change',()=>toggle(false,false))
 document.addEventListener('keydown',e=>{
  if(!document.body.classList.contains('menu')||document.querySelector('dialog[open]'))return
  if(e.key==='Escape'){e.preventDefault();toggle(false)}
  if(e.key==='Tab'){
   const links=[...inRoot('#sections').querySelectorAll('button:enabled')]
   if(e.shiftKey&&document.activeElement===links[0]){e.preventDefault();links.at(-1).focus()}
   else if(!e.shiftKey&&document.activeElement===links.at(-1)){e.preventDefault();links[0].focus()}
  }
 })
 function configure(){
  toggle(false)
  configurePins(ui,notify,()=>{
   inRoot('.dock').outerHTML=dock(ui)
   reveal()
   inRoot('.dock [data-act=menu]')?.focus({preventScroll:true})
  })
 }
 // Only a user action starts a transition. Background refreshes keep navigation,
 // filters and the finance controller's editable subtree mounted.
 const measureWarning=()=>root.style.setProperty('--warning-h',(inRoot('main > .warning')?.offsetHeight??0)+'px')
 const warningSize=new ResizeObserver(measureWarning)
 function updateWarning(){
  warningSize.disconnect()
  const node=inRoot('main > .warning')
  if(node)warningSize.observe(node)
  measureWarning()
 }
 function selection(){
  return inRoot(narrow.matches?'.dock .nav-selection':'#sections .nav-selection')
 }
 function glide(from){
  const marker=selection()
  if(!marker||!from||reduce.matches)return
  for(const a of marker.getAnimations())a.cancel()
  const dest=marker.getBoundingClientRect()
  const dx=from.left-dest.left,dy=from.top-dest.top
  if(!dx&&!dy)return
  const coverage=accentTravel(Math.hypot(dx,dy),dest.width)
  animateSpring(marker,r=>{
   const stretch=1+.6*r*(1-r)
   return {opacity:coverage(r),translate:dx*r+'px '+dy*r+'px',scale:narrow.matches?stretch+' 1':'1 '+stretch}
  })

 }
 // Cache only the current view, never detached pages or their input state.
 let lastMarkup=null
 function updateBell(count){
  const bell=inRoot('.page-head .bell')
  if(!bell)return
  const status='Непрочитанных уведомлений — '+count
  if(bell.getAttribute('aria-description')!==status){
   bell.setAttribute('aria-description',status)
   bell.title=status
  }
  const dot=bell.querySelector('i')
  if(!!dot===!!count)return
  if(dot)dot.remove()
  else bell.append(document.createElement('i'))
  lastMarkup=null
 }
 function render(markup,{current,changing,keepFinance,background}){
  if(!current){
   lastMarkup=null
   root.dataset.page=ui.page
   root.innerHTML=markup
   updateWarning()
   reveal()
   return
  }
  if(background&&!changing&&markup===lastMarkup)return false
  lastMarkup=markup
  const main=current.parentElement
  if(changing){
   const from=reduce.matches?null:selection()?.getBoundingClientRect()
   root.dataset.page=ui.page
   const keys=[...inRoot('#sections nav').querySelectorAll('button')].map(b=>b.dataset.value)
   const direction=Math.sign(keys.indexOf(ui.page)-keys.indexOf(inRoot('#sections nav .current')?.dataset.value))
   // Preserve the same navigation buttons, their focus and scroll positions.
   for(const query of ['#sections nav','.dock']){
    const bar=inRoot(query),old=bar.querySelector('button.current')
    const next=bar.querySelector('[data-value="'+ui.page+'"]')||bar.querySelector('[data-act=menu]')
    if(!next||old===next)continue
    const marker=old.querySelector('.nav-selection')
    old.classList.remove('current')
    old.removeAttribute('aria-current')
    next.classList.add('current')
    if(next.dataset.act==='go')next.setAttribute('aria-current','page')
    next.prepend(marker)
   }
   main.innerHTML=markup
   updateWarning()
   reveal()
   glide(from)
   animateSpring(inRoot('.page-head h1'),r=>({opacity:1-.5*r,translate:'0 '+direction*8*r+'px'}),300)
   animateSpring(inRoot('article'),r=>({opacity:1-.45*r,translate:(narrow.matches?direction*12*r+'px 0':'0 '+direction*12*r+'px')}),320)
   return
  }
  const template=document.createElement('template')
  template.innerHTML=markup
  const incoming=template.content
  const head=incoming.firstElementChild
  const bell=current.querySelector('.bell'),next=head.querySelector('.bell')
  if(!!bell.querySelector('i')!==!!next.querySelector('i'))bell.replaceChildren(...next.childNodes)
  const date=current.querySelector('.cal-home-open'),incomingDate=head.querySelector('.cal-home-open')
  if(date&&incomingDate&&date.outerHTML!==incomingDate.outerHTML){
   date.innerHTML=incomingDate.innerHTML
   for(const attribute of ['data-value','title','aria-label'])date.setAttribute(attribute,incomingDate.getAttribute(attribute))
   animateSpring(date,r=>({opacity:1-.3*r,translate:'0 '+4*r+'px'}),280)
  }
  main.querySelector(':scope > .warning')?.remove()
  const warning=head.nextElementSibling?.matches('.warning')?head.nextElementSibling:null
  if(warning)current.after(warning)
  updateWarning()
  if(!keepFinance)main.querySelector('article').replaceWith(incoming.lastElementChild)
 }
 function reset(){
  toggle(false,false)
  root.classList.remove('scrolled')
  root.style.removeProperty('--reserve')
  target=0;settle()
  scrollPoints.set(document,0)
  hideHint()
 }
 let hintTimer
 const hideHint=()=>{clearTimeout(hintTimer);tip.remove()}
 const tip=document.createElement('span')
 tip.className='rail-hint'
 tip.setAttribute('aria-hidden','true')
 function label(e){
  const button=e.target.closest('#sections button[aria-label]')
  if(!button||narrow.matches||e.type==='focusin'&&!button.matches(':focus-visible'))return
  hideHint()
  const rect=button.getBoundingClientRect()
  tip.textContent=button.getAttribute('aria-label')
  tip.style.left=rect.right+16+'px'
  tip.style.top=rect.top+rect.height/2+'px'
  hintTimer=setTimeout(()=>{if(button.isConnected)document.body.append(tip)},e.type==='focusin'?0:440)
 }
 for(const name of ['pointerover','focusin'])root.addEventListener(name,label)
 for(const name of ['pointerout','focusout','pointerdown'])root.addEventListener(name,hideHint)
 root.addEventListener('scroll',hideHint,true)
 trackDialogs(root,reduce)
 const sky=document.querySelector('.atmosphere')
 function light(){
  const pick=inRoot('.cal-dates [aria-pressed=true]')
  const index=pick?[...pick.parentElement.children].indexOf(pick):3
  const box=pick?.getBoundingClientRect()
  sky.style.setProperty('--sun',box?(box.left+box.width/2)+'px':'60%')
  sky.style.setProperty('--shift',(index-3)*1.3+'%')
 }
 function anchor(){
  light()
  const pane=inRoot('.cal-scroll')
  if(pane)scrollPoints.set(pane,pane.scrollTop)
 }
 return {toggle,configure,render,reset,reveal,anchor,updateBell}
}
