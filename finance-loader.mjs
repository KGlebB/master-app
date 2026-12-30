// Keep finance data and modules out of the startup path. Maintain the same
// cross-tab logout channel even before finance has been opened.
export function lazyFinance(onSessionEnd, { load = () => import('./finance.mjs'), makeChannel = () =>
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('masterapp-finance-session-v2') } = {}) {
 let controller, pendingModule, current, generation=0
 const channel=makeChannel()
 function clear(){
  generation++
  current?.root.replaceChildren()
  current=null
  try{
   for(const key of Object.keys(sessionStorage))if(key.startsWith('masterapp.finance.v2.pending.'))sessionStorage.removeItem(key)
  }catch{}
 }
 if(channel)channel.onmessage=({data})=>{
  if(data==='logout'){clear();onSessionEnd?.()}
 }
 function mount(root,disk,live){
  const tag=++generation
  current=root?{root,disk,live}:null
  if(controller){controller.mount(root,disk,live);return}
  if(!root)return
  root.innerHTML='<p role="status">Открываем финансы…</p>'
  pendingModule??=load().catch(error=>{pendingModule=null;throw error})
  pendingModule.then(module=>{
   // A section may have been closed, or the account logged out, during import.
   if(tag!==generation||!root.isConnected)return
   controller??=module.financeController(onSessionEnd,{sessionChannel:channel})
   controller.mount(root,disk,live)
  }).catch(()=>{
   if(tag===generation&&root.isConnected)root.innerHTML='<p role="alert">Не удалось загрузить раздел.</p><button type="button" class="outline" data-act="financeRefresh">Повторить</button>'
  })
 }
 return {mount,refresh(){
  if(controller)controller.refresh()
  else if(current)mount(current.root,current.disk,current.live)
 },logout(){
  clear()
  if(controller)controller.logout()
  else channel?.postMessage('logout')
 }}
}
