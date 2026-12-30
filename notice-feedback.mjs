import {icon} from './components.mjs'

// Keep the same live region when the notification dialog closes or its
// form is replaced. Nothing here belongs to the rerendered dashboard.
export function noticeFeedback(modal,retry){
 const doc=modal.ownerDocument
 if(!doc)return ()=>{}
 const node=doc.createElement('div')
 node.className='notice-feedback'
 node.innerHTML='<span role="status" aria-atomic="true"></span>'
 const status=node.firstElementChild
 const button=doc.createElement('button')
 button.type='button'
 button.addEventListener('click',()=>retry())
 function place(){
  const heading=modal.open&&modal.querySelector('#notice-center')&&modal.querySelector('#heading')
  if(heading){
   if(node.previousElementSibling!==heading)heading.after(node)
  }else if(node.parentElement!==doc.body)doc.body.append(node)
 }
 const observer=new MutationObserver(place)
 return ({pending,failed})=>{
  if(!pending){
   observer.disconnect()
   node.remove()
   return
  }
  if(!node.isConnected)observer.observe(modal,{childList:true,attributeFilter:['open']})
  place()
  if(+node.dataset.pending===pending&&+node.dataset.failed===failed)return
  node.dataset.pending=pending
  node.dataset.failed=failed
  node.title='Отметок в очереди — '+pending+(failed?'. Не удалось отправить — '+failed:'')
  const count='<b>'+pending+'</b>'
  if(failed){
   status.textContent=node.title
   button.setAttribute('aria-label','Повторить отправку отметок. '+node.title)
   button.innerHTML=icon('RotateCw','sm')+'<span>Повторить</span>'+count
   if(!button.isConnected)node.append(button)
  }else{
   button.remove()
   status.innerHTML=icon('RefreshCw','sm')+'<span>Отправка</span>'+count
  }
 }
}
