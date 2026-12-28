// Explicit imports only. No query-string imports or automatic reads of chats or mail.
import {parseManual,assertAssignment} from './dot-entry.mjs'

export function dialogEntry(text,state){
 // parseManual validates due exactly as the inbox does, without converting
 // a service-local deadline to the time zone of the device importing it.
 const entry=parseManual(text)
 if(entry.kind==='event'||entry.kind==='report')assertAssignment(state,entry.patch.taskId)
 return entry
}
export async function acceptEntry(db,entry,confirmed){
 if(confirmed!==true)throw Error('Подтвердите запись. Для личных задач требуется ваше согласие.')
 const {kind,id,patch,options}=entry
 // The consent dialog can stay open while another device changes a task.
 // Store validates after refresh and after checking an existing receipt.
 await db.save(kind,id,patch,{...options,validateCurrent:state=>{
  if(kind==='event'||kind==='report')assertAssignment(state,patch.taskId)
  if(state.tasks.some(t=>t.id===id))throw Error('Идентификатор уже занят другой карточкой.')
 }})
 return id
}
