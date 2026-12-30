import {beginLogin,finishGrant,YandexDisk} from './lib/disk.mjs'
import {readSession,saveSession,clearSession,sessionGeneration} from './lib/remembered-session.mjs'
import {clientId} from './config.mjs'
export const redirect=new URL('./',location.href).href
export const isCallback=()=>new URLSearchParams(location.search).has('code')||new URLSearchParams(location.search).has('error')
const blocked='masterapp.remember-disabled.v1'
const changed=()=>Error('Вход завершён в другом окне. Войдите заново.')
const notSaved='Вход выполнен только для этой вкладки. Не удалось запомнить устройство.'
function pendingRemoval(){
 try{return localStorage.getItem(blocked)}catch{return null}
}

export async function connect(remember=false) {
 // Bind the choice to PKCE state. Logout in another tab invalidates an old callback.
 if(pendingRemoval()&&await forgetDisk())localStorage.removeItem(blocked)
 const marker=pendingRemoval()
 const generation=await sessionGeneration().catch(()=>null)
 await beginLogin(clientId,redirect,{remember,generation,marker})
}

export async function forgetDisk(id) {
 try{
  return await clearSession(id)
 }catch{
  // If IDB is temporarily inaccessible at logout, refuse to reuse its stale data.
  try{localStorage.setItem(blocked,crypto.randomUUID())}catch{}
  return null
 }
}

function diskFor(token,onRevoked){
 // A signed download URL can itself expire. Only reject the session on a
 // response to an authenticated API request, never on a transfer failure.
 return new YandexDisk(token,{fetch:async(url,init)=>{
  const response=await fetch(url,init)
  if(response.status===401&&init.headers?.Authorization)onRevoked?.()
  return response
 }})
}

export async function openDisk(onRevoked){
 const {token,expiresAt,intent}=await finishGrant(redirect,clientId)
 const disk=diskFor(token,onRevoked)
 const generation=intent?.generation
 if(intent&&pendingRemoval()!==intent.marker)throw changed()
 if(generation&&(await sessionGeneration().catch(()=>generation))!==generation)throw changed()
 if(intent?.remember===true&&generation&&!intent.marker&&expiresAt>Date.now()){
  try{
   const {id:owner,client_id:client}=await disk.getInfo()
   if(client&&client!==clientId)throw Object.assign(changed(),{status:401})
   const id=await saveSession({token,owner,expiresAt},generation)
   if(pendingRemoval()){
    await forgetDisk(id)
    throw new DOMException('Сеанс завершён.','AbortError')
   }
   return {disk,id,owner,expiresAt}
  }catch(e){
   if(e.name==='AbortError')throw changed()
   if(e.status===401)throw Error('Яндекс отклонил доступ. Войдите заново.')
   // Failure to remember the device must not break a valid in-memory login.
  }
 }
 // A new explicit login without remembering must not resurrect another account.
 if(await forgetDisk(generation||undefined)===false)throw changed()
 return {disk,notice:intent?.remember?notSaved:''}
}

export async function restoreDisk(onRevoked){
 try{
  if(pendingRemoval()){
   if(await forgetDisk())localStorage.removeItem(blocked)
   return null
  }
 }catch{return null}
 const saved=await readSession().catch(()=>null)
 if(!saved)return null
 const {id,token,owner,expiresAt}=saved
 const disk=diskFor(token,onRevoked)
 let info
 try{info=await disk.getInfo()}
 catch(e){
  if(e.status!==401)throw Object.assign(Error('Не удалось проверить доступ к Диску. Проверьте соединение.'),{retry:true})
 }
 if(info?.id!==owner||(info.client_id&&info.client_id!==clientId)||expiresAt<=Date.now()){
  await forgetDisk(id)
  throw Error('Не удалось подтвердить прежний аккаунт. Войдите заново.')
 }
 if(!await isCurrentSession(id))throw changed()
 return {disk,id,owner,expiresAt}
}

export function isCurrentSession(id){
 return sessionGeneration().then(current=>current===id&&!pendingRemoval(),()=>false)
}
export async function testWrite(disk) {
 const id=crypto.randomUUID(), txt=JSON.stringify({check:id,at:new Date().toISOString()})
 await disk.ensureDir('checks')
 await disk.write('checks/'+id+'.json',txt)
 if(await disk.read('checks/'+id+'.json')!==txt) throw Error('Проверочная запись не совпадает с прочитанной.')
 return id
}
