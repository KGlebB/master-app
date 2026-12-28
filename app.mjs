import {isCallback,connect,getClient,openDisk,testWrite,redirect} from './connection.mjs'
const a=document.querySelector('#app')
a.innerHTML='<main><img width=44 src="./mark.svg" alt=""><h1>Мастер-апп</h1><p>Проверка подключения к Яндекс Диску</p><form><label>Client ID приложения Яндекса<input required autocomplete="off"></label><p id="path"></p><button>Войти через Яндекс ID</button></form><p id="result" role="status"></p></main>'
const form=document.querySelector('form'), msg=document.querySelector('#result')
document.querySelector('#path').textContent='Адрес возврата — '+redirect
form.querySelector('input').value=getClient()
form.onsubmit=ev=>{ev.preventDefault();connect(form.querySelector('input').value.trim()).catch(e=>msg.textContent=e.message)}
if(isCallback()) {
 try{
 const disk=await openDisk();await disk.list('')
 msg.textContent="Чтение доступно. Проверка создаст один тестовый файл в папке приложения."
 form.innerHTML='<button>Проверить запись и чтение</button>'
 form.onsubmit=async ev=>{ev.preventDefault();try{msg.textContent='Проверяю…';msg.textContent='Проверено — '+await testWrite(disk)}catch(e){msg.textContent=e.message}}
 }catch(e){msg.textContent=e.message}
}
