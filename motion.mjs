// Analytic critically damped spring. Time is in seconds, velocity in units/s.
export function springStep(x,v,target,dt,frequency=21){
 const offset=x-target,rate=v+frequency*offset,damping=Math.exp(-frequency*dt)
 return [target+(offset+rate*dt)*damping,(v-frequency*rate*dt)*damping]
}

// The same normalised response drives all travel. End exactly at rest.
const response=Array.from({length:25},(_,i)=>i===24?0:springStep(1,0,0,.4*i/24)[0])
export function animateSpring(node,frame,duration=360){
 if(!node?.isConnected||matchMedia('(prefers-reduced-motion: reduce)').matches)return
 return node.animate(response.map(frame),{duration,id:'shell-motion'})
}

// Native dialogs keep their final layout, focus trap and input state.
// Reveal only the rectangle initially occupied by the opening control.
export function trackDialogs(root,reduce){
 let source,pressedAt
 document.addEventListener('click',e=>{
  pressedAt=performance.now()
  const button=e.target.closest('button')
  source=button?.getBoundingClientRect()
 },true)
 const openings=new MutationObserver(records=>{
  records=records.filter(r=>r.type!=='childList'||[...r.addedNodes,...r.removedNodes].some(n=>!n.classList?.contains('opal-scroll')))
  for(const dialog of new Set(records.map(r=>r.target))){
   if(!dialog.open||reduce.matches)continue
   const inner=records.every(r=>r.target!==dialog||r.type==='childList')
   if(inner&&!dialog.querySelector(':scope > form'))continue
   const from=performance.now()-pressedAt<600?source:null
   source=null
   for(const a of dialog.getAnimations())if(a.id==='shell-motion')a.cancel()
   const box=dialog.getBoundingClientRect()
   if(!inner){
    const page=root.querySelector('article')
    if(page)page.style.transformOrigin='50% '+(innerHeight/2-page.getBoundingClientRect().top)+'px'
   }
   const dx=from?from.left+from.width/2-box.left-box.width/2:0
   const dy=from?from.top+from.height/2-box.top-box.height/2:12
   const cropX=from?Math.max(0,box.width-from.width)/2:0
   const cropY=from?Math.max(0,box.height-from.height)/2:0
   animateSpring(dialog,t=>({
    opacity:Math.min(1,(1-t)*3),
    transform:'translate('+dx*t+'px,'+dy*t+'px)',
    clipPath:'inset('+cropY*t+'px '+cropX*t+'px round var(--r20))'
   }),from?420:280)
  }
 })
 for(const dialog of document.querySelectorAll('dialog')){
  openings.observe(dialog,{attributes:true,attributeFilter:['open'],childList:dialog.id==='modal'})
 }
}

const groups='.segments,.cal-dates'
const selected=group=>group.querySelector(':scope > button:is(.selected,[aria-pressed=true],[aria-selected=true])')
// Fade the longest moves while they pass under unrelated controls.
export function accentTravel(distance,width){
 const ratio=distance/Math.max(1,width)
 return r=>Math.min(1,.22+Math.max(0,.34-r*ratio)*3)
}

const halfway=(box,axis)=>axis==='x'?box.left+box.width/2:box.top+box.height/2
function relative(box,group){
 const parent=group.getBoundingClientRect()
 return {x:halfway(box,'x')-parent.left+group.scrollLeft,y:halfway(box,'y')-parent.top+group.scrollTop,
  width:box.width,height:box.height}
}

// Only move the paint layer. Labels, hit targets and the accessibility tree
// stay put. Snapshot the current lens, even if a second pick interrupts it.
function glideChoice(group,from){
 const next=selected(group)
 if(!next||!next.offsetWidth)return
 const to=relative(next.getBoundingClientRect(),group)
 const dx=from.x-to.x,dy=from.y-to.y
 if(Math.abs(dx)+Math.abs(dy)<1)return
 group.querySelector(':scope > .moving-lens')?.remove()
 const lens=document.createElement('i')
 lens.className='moving-lens'
 lens.setAttribute('aria-hidden','true')
 const material=getComputedStyle(next)
 const coverage=accentTravel(Math.hypot(dx,dy),Math.min(to.width,to.height))
 Object.assign(lens.style,{left:next.offsetLeft+'px',top:next.offsetTop+'px',
  width:next.offsetWidth+'px',height:next.offsetHeight+'px',borderRadius:material.borderRadius,
  background:material.background,boxShadow:material.boxShadow})
 group.append(lens)
 next.classList.add('receiving-lens')
 const motion=animateSpring(lens,r=>{
  const swell=r*(1-r)*.45
  const sx=1+(from.width/to.width-1)*r+(dy?0:swell)
  const sy=1+(from.height/to.height-1)*r+(dy?swell:0)
  return {opacity:.65+.35*coverage(r),transform:'translate('+dx*r+'px,'+dy*r+'px) scale('+sx+','+sy+')'}
 })
 const done=()=>{
  lens.remove()
  next.classList.remove('receiving-lens')
 }
 if(!motion){done();return}
 motion.onfinish=motion.oncancel=done
}

// The shell replaces the article synchronously. Animate just the disclosure that
// changed, never an initial draw, a refresh, or unrelated keyboard navigation.
function disclosure(button){
 const main=button.closest('main')
 if(!main)return
 const {act,value}=button.dataset
 const before=button.getAttribute('aria-expanded')
 requestAnimationFrame(()=>{
  const selector='button[data-act="'+CSS.escape(act)+'"][data-value="'+CSS.escape(value)+'"]'
  const current=main.querySelector(selector)
  if(current&&current.getAttribute('aria-expanded')!==before)current.classList.add('fold-motion')
 })
}

export function trackChoices(root,reduce){
 let pending=0
 function capture(event){
  if(reduce.matches||event.type==='keydown'&&!['Home','End','ArrowLeft','ArrowRight'].includes(event.key))return
  const toggle=event.target.closest('.planner [data-act=fold],.assignment .history-toggle')
  if(toggle&&event.type==='click')return disclosure(toggle)
  const group=event.target.closest(groups)
  if(!group||!event.target.closest('button'))return
  const source=group.querySelector('.moving-lens')||selected(group)
  if(!source)return
  const from=relative(source.getBoundingClientRect(),group)
  const index=[...root.querySelectorAll(groups)].indexOf(group)
  const page=root.dataset.page
  const name=group.getAttribute('aria-label')
  cancelAnimationFrame(pending)
  pending=requestAnimationFrame(()=>{
   if(reduce.matches||root.dataset.page!==page)return
   const next=root.querySelectorAll(groups)[index]
   if(next&&next.getAttribute('aria-label')===name)glideChoice(next,from)
  })
 }
 for(const type of ['click','keydown'])root.addEventListener(type,capture,true)
}

export function moveRows(dialog,redraw){
 const rows=()=>[...dialog.querySelectorAll('.pin-options [data-key]')]
 const before=new Map(rows().map(row=>[row.dataset.key,row.getBoundingClientRect().top]))
 redraw()
 for(const row of rows()){
  const offset=before.get(row.dataset.key)-row.getBoundingClientRect().top
  if(offset)animateSpring(row,r=>({translate:'0 '+offset*r+'px'}),320)
 }
}
