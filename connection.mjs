import {beginLogin,finishLogin,YandexDisk} from './lib/disk.mjs'
import {clientId} from './config.mjs'
const idKey='masterapp.public.id'
export const redirect=new URL('./',location.href).href
export const getClient=()=>clientId || localStorage.getItem(idKey)||''
export const isCallback=()=>new URLSearchParams(location.search).has('code')||new URLSearchParams(location.search).has('error')
export async function connect(id) {
 if(!/^[a-zA-Z0-9_-]{16,120}$/.test(id)||id.startsWith('y0_')) throw Error('Укажите открытый Client ID приложения, а не токен.')
 localStorage.setItem(idKey,id)
 await beginLogin(id,redirect)
}
export async function openDisk(){return new YandexDisk(await finishLogin(redirect))}
export async function testWrite(disk) {
 const id=crypto.randomUUID(), txt=JSON.stringify({check:id,at:new Date().toISOString()})
 await disk.ensureDir('checks')
 await disk.write('checks/'+id+'.json',txt)
 if(await disk.read('checks/'+id+'.json')!==txt) throw Error('Проверочная запись не совпадает с прочитанной.')
 return id
}
