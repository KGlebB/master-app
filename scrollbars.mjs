// The native viewport keeps touch inertia, wheel, keyboard and text selection.
// Only the track and draggable thumb are custom. Do not wrap editable subtrees.
const regions=['dialog[open]','textarea','[data-page-scroll]','.cal-scroll','.cal-all','.cal-dates',
 '.cal-live','.cal-bars','#found','.cm-scroller','.notice-feed','.note-tools','#note-save>span',
 '.note-variant pre','.task-picker [role=listbox]','.checklist>div','.checklist fieldset>div',
 '.f-scroll','#finance pre','.pin-strip','#sections','#sections nav','.tabs','.segments'].join(',')
function track(node,axis,host){
 const vertical=axis==='y',prop=vertical?'scrollTop':'scrollLeft',coord=vertical?'clientY':'clientX'
 const bar=document.createElement('div'),thumb=document.createElement('div')
 bar.className='opal-scroll '+axis
 bar.setAttribute('aria-hidden','true')
 bar.append(thumb)
 // A modal animates with a transform. Its fixed descendants would enlarge
 // the modal's own scroll area. Use the top layer for viewport coordinates.
 if(host!==document.body&&bar.showPopover)bar.popover='manual'
 host.append(bar)
 if(bar.popover)bar.showPopover()
 let travel,range,start
 const move=e=>{if(start)node[prop]=start.value+(e[coord]-start.at)*range/travel}
 bar.onpointerdown=e=>{
  if(e.button!==0||!travel)return
  e.preventDefault()
  bar.setPointerCapture(e.pointerId)
  if(e.target!==thumb){
   const r=bar.getBoundingClientRect(),length=vertical?thumb.offsetHeight:thumb.offsetWidth
   node[prop]=(e[coord]-(vertical?r.top:r.left)-length/2)*range/travel
  }
  start={at:e[coord],value:node[prop]}
  bar.classList.add('drag')
 }
 bar.onpointermove=move
 bar.onlostpointercapture=()=>{start=null;bar.classList.remove('drag')}
 bar.addEventListener('wheel',e=>{
  if(e.ctrlKey)return
  const old=node[prop]
  node[prop]+=((vertical?e.deltaY:e.deltaX||e.deltaY)*(e.deltaMode?16:1))
  if(node[prop]!==old)e.preventDefault()
 },{passive:false})
 return {bar,show(x,y,length,view,extent){
  const size=Math.min(length,Math.max(24,length*view/extent))
  travel=length-size
  range=extent-view
  const pos=Math.min(travel,Math.max(0,node[prop]*travel/range))
  bar.style.transform='translate('+x+'px,'+y+'px)'
  bar.style[vertical?'height':'width']=length+'px'
  thumb.style[vertical?'height':'width']=size+'px'
  thumb.style.transform=vertical?'translateY('+pos+'px)':'translateX('+pos+'px)'
 }}
}
export function installScrollbars(){
 const root=document.scrollingElement,contrast=matchMedia('(forced-colors:active)')
 const entries=new Map()
 let frame=0,dirty=true
 function queue(){
  if(!frame)frame=requestAnimationFrame(draw)
 }
 function collect(){dirty=true;queue()}
 const resize=new ResizeObserver(queue)
 resize.observe(document.body)
 function draw(){
  frame=0
  if(dirty){
   dirty=false
   const nodes=new Set(contrast.matches?[]:[root,...document.querySelectorAll(regions)])
   for(const [node,bars] of entries)if(!nodes.has(node)){
    bars.x?.bar.remove();bars.y?.bar.remove()
    node.removeAttribute('data-opal-scroll')
    resize.unobserve(node)
    entries.delete(node)
   }
   for(const node of nodes)if(!entries.has(node)){
    node.setAttribute('data-opal-scroll','')
    entries.set(node,{})
    resize.observe(node)
   }
  }
  const dialogs=document.querySelectorAll('dialog:modal')
  const dialog=dialogs[dialogs.length-1],menu=document.body.classList.contains('menu')
  const moving=dialog?.getAnimations().some(a=>a.id==='shell-motion'&&a.playState==='running')
  if(moving)queue()
  const bounds={left:0,top:0,right:root.clientWidth,bottom:root.clientHeight}
  const layout=[]
  for(const [node,bars] of entries){
   const parent=node.closest('dialog'),host=parent||document.body
   const rect=node===root?bounds:node.getBoundingClientRect()
   const limit=parent?parent.getBoundingClientRect():bounds
   const css=getComputedStyle(node)
   const x=node.scrollWidth-node.clientWidth>1&&/auto|scroll/.test(css.overflowX)
   const y=node.scrollHeight-node.clientHeight>1&&(node===root||/auto|scroll/.test(css.overflowY))
   const visible=(!dialog||parent===dialog&&!moving)&&(!menu||node.closest('#sections'))&&css.visibility!=='hidden'
   for(const axis of ['x','y']){
    const vertical=axis==='y',edge=vertical?rect.right:rect.bottom
    const from=vertical?Math.max(rect.top,limit.top,0):Math.max(rect.left,limit.left,0)
    const end=vertical?Math.min(rect.bottom,limit.bottom,bounds.bottom):Math.min(rect.right,limit.right,bounds.right)
    const len=end-from-8-(x&&y?8:0)
    const show=visible&&len>25&&(vertical?y:x)&&edge>0&&edge<=(vertical?limit.right:limit.bottom)+1
    if(!show&&!bars[axis])continue
    layout.push({node,bars,axis,host,show,args:vertical?[edge-12,from+4,len,node.clientHeight,node.scrollHeight]:
     [from+4,edge-12,len,node.clientWidth,node.scrollWidth]})
   }
  }
  for(const {node,bars,axis,host,show,args} of layout){
   if(!show){bars[axis].bar.remove();delete bars[axis];continue}
   if(!bars[axis]?.bar.isConnected)bars[axis]=track(node,axis,host)
   else if(bars[axis].bar.popover&&!bars[axis].bar.matches(':popover-open'))bars[axis].bar.showPopover()
   bars[axis].show(...args)
  }
 }
 new MutationObserver(batch=>{
  if(batch.some(r=>r.type==='attributes'?!r.target.closest('.opal-scroll'):
    [...r.addedNodes,...r.removedNodes].some(n=>!n.classList?.contains('opal-scroll'))))collect()
 }).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','class']})
 document.addEventListener('scroll',queue,true)
 document.addEventListener('input',queue,true)
 document.addEventListener('transitionend',queue,true)
 document.addEventListener('animationend',queue,true)
 contrast.addEventListener('change',collect)
 window.addEventListener('resize',queue)
 window.visualViewport?.addEventListener('resize',queue)
 collect()
}
