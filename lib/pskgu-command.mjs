// One immutable request per minute in the app folder. Concurrent clients
// attach to the same command, including after a lost upload acknowledgement.
// The worker scans only current UTC dates, never a growing historical list.
export const requestWindow=60_000
export const requestTTL=120_000
export const requestFolder=ms=>'calendar/requests/'+new Date(ms).toISOString().slice(0,10)
export const requestPath=ms=>requestFolder(ms)+'/check-'+Math.floor(ms/requestWindow)+'.json'
export const receiptPath=c=>requestFolder(Date.parse(c.createdAt))+'/result-'+c.id+'.json'
export const claimPath=c=>requestFolder(Date.parse(c.createdAt))+'/started-'+c.id+'.json'
export function activeCommand(c,now,path){
 const created=Date.parse(c?.createdAt),expires=Date.parse(c?.expiresAt)
 return c?.v===1&&typeof c.id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(c.id)&&
  typeof c.createdAt==='string'&&typeof c.expiresAt==='string'&&created<=now&&now<expires&&
  expires===created+requestTTL&&requestPath(created)===path
}
export async function sendCheck(disk,now=Date.now()){
 const c={v:1,id:crypto.randomUUID(),createdAt:new Date(now).toISOString(),expiresAt:new Date(now+requestTTL).toISOString()}
 const path=requestPath(now)
 await disk.ensureDir(requestFolder(now))
 try{await disk.write(path,JSON.stringify(c),{overwrite:false});return c}
 catch(error){
  const existing=await disk.read(path).then(JSON.parse).catch(()=>null)
  if(activeCommand(existing,now+requestWindow-1-now%requestWindow,path))return existing
  throw error
 }
}
export async function receiveCheck(disk,command){
 let raw
 try{raw=await disk.read(receiptPath(command))}catch(error){if(error.status===404)return null;throw error}
 const r=JSON.parse(raw)
 if(r?.v!==1||r.id!==command.id||typeof r.error!=='string'||
    (!r.error&&(!/^[a-f0-9]{64}$/.test(r.revision)||typeof r.changed!=='boolean'||
      !Number.isFinite(Date.parse(r.checkedAt))||Date.parse(r.checkedAt)<Date.parse(command.createdAt)))){
  throw Error('Ответ исполнителя не соответствует запросу.')
 }
 return r
}
