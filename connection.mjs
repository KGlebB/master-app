import {beginLogin,finishLogin,YandexDisk} from './lib/disk.mjs'
import {clientId} from './config.mjs'
export const redirect=new URL('./',location.href).href
export const isCallback=()=>new URLSearchParams(location.search).has('code')||new URLSearchParams(location.search).has('error')
export async function connect() {
 await beginLogin(clientId,redirect)
}
export async function openDisk(){return new YandexDisk(await finishLogin(redirect,clientId))}
export async function testWrite(disk) {
 const id=crypto.randomUUID(), txt=JSON.stringify({check:id,at:new Date().toISOString()})
 await disk.ensureDir('checks')
 await disk.write('checks/'+id+'.json',txt)
 if(await disk.read('checks/'+id+'.json')!==txt) throw Error('Проверочная запись не совпадает с прочитанной.')
 return id
}
