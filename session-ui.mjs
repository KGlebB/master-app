import {btn,esc} from './components.mjs'

// Keep session termination available even on pages that never open finance.
export function sessionUI(onEnd,onCheck){
 const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('masterapp-finance-session-v2'):null
 let finance,root,disk,live
 function clear(){
  root?.replaceChildren()
  root=null
  finance?.mount(null)
  try{
   for(const key of Object.keys(sessionStorage))if(key.startsWith('masterapp.finance.v2.pending.'))sessionStorage.removeItem(key)
  }catch{}
 }
 function send(value){
  channel?.postMessage(value)
  if(!channel)try{localStorage.setItem('masterapp.session.event',value+'-'+crypto.randomUUID())}catch{}
 }
 function receive(data){
  if(data==='logout'){clear();onEnd()}
  if(data==='check')onCheck()
 }
 if(channel)channel.onmessage=e=>receive(e.data)
 else window.addEventListener('storage',e=>{
  if(e.key==='masterapp.session.event')receive(e.newValue?.split('-')[0])
 })
 async function mount(node,adapter,connected){
  root=node
  disk=adapter
  live=connected
  if(!node||finance)return finance?.mount(root,disk,live)
  node.innerHTML='<p role="status">Открываем финансы…</p>'
  try{
   const {financeController}=await import('./finance.mjs')
   if(root!==node||!node.isConnected)return
   finance??=financeController()
   finance.mount(root,disk,live)
  }catch(e){
   if(root===node)node.innerHTML='<p role="alert">'+esc(e.message)+'</p>'+btn('financeRefresh','Повторить','outline')
  }
 }
 return {mount,refresh:()=>finance?finance.refresh():mount(root,disk,live),
  changed:()=>send('check'),logout:()=>{clear();send('logout')}}
}
