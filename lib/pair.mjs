// A server keeps its own verifier and one-time private key. Only an invitation
// explicitly pasted by the owner inside the settings screen can start pairing.
import {clientId} from '../config.mjs'
const pending='masterapp.worker.pair.v1'
const unpack=text=>Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
const pack=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const decoder=new TextDecoder()
const encoder=new TextEncoder()
const invalid='Нужен действующий запрос pair-start с вашего компьютера или сервера.'
const hash43=/^[A-Za-z0-9_-]{43}$/
export function parsePair(text){
 try{
  if(typeof text!=='string'||!/^[A-Za-z0-9_-]{300,2200}$/.test(text))throw Error()
  const {v,id,state,challenge,expires,publicKey}=JSON.parse(decoder.decode(unpack(text)))
  if(v!==1||typeof id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)||
   !Number.isSafeInteger(expires)||expires<=Date.now()||expires>Date.now()+16*60000||
   typeof challenge!=='string'||!hash43.test(challenge)||typeof state!=='string'||!hash43.test(state)||
   typeof publicKey!=='string'||!/^[A-Za-z0-9_-]{500,800}$/.test(publicKey))throw Error()
  return {id,state,challenge,expires,publicKey}
 }catch{throw Error(invalid)}
}
async function importKey(key){
 const cryptoKey=await crypto.subtle.importKey('spki',unpack(key),{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt'])
 if(cryptoKey.algorithm.modulusLength!==3072)throw Error(invalid)
 return cryptoKey
}
export async function setupPair(text,redirect){
 const row=parsePair(text)
 await importKey(row.publicKey)
 if(new URL('./',location.href).href!==redirect)throw Error('Неверный адрес возврата.')
 const params=new URLSearchParams({response_type:'code',client_id:clientId,device_id:row.id,device_name:'MasterApp '+row.id.slice(0,8),
  redirect_uri:redirect,scope:'cloud_api:disk.app_folder',force_confirm:'yes',state:row.state,code_challenge:row.challenge,code_challenge_method:'S256'})
 sessionStorage.setItem(pending,text)
 location.assign('https://oauth.yandex.ru/authorize?'+params)
}
export function cancelPair(){sessionStorage.removeItem(pending)}
export function awaitingPair(){return sessionStorage.getItem(pending)!==null}
export async function completePair(redirect){
 const current=new URL(location.href)
 history.replaceState(null,'',current.origin+current.pathname)
 const text=sessionStorage.getItem(pending)
 cancelPair()
 const row=parsePair(text)
 const query=current.searchParams
 if(current.origin+current.pathname!==redirect||query.getAll('state').length!==1||query.get('state')!==row.state)throw Error(invalid)
 if(query.has('error'))throw Error('Подключение исполнителя отменено.')
 const code=query.get('code')
 if(!code||code.length>180||query.getAll('code').length!==1)throw Error('Не удалось получить подтверждение Яндекса.')
 const key=await importKey(row.publicKey)
 const encrypted=await crypto.subtle.encrypt({name:'RSA-OAEP'},key,encoder.encode(JSON.stringify({state:row.state,code})))
 return {id:row.id,receipt:pack(encrypted)}
}
