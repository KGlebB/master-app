// Explicit imports only. No query-string imports or automatic reads of chats or mail.
export function dialogEntry(text,state){
 let row
 try{row=JSON.parse(text)}catch{throw Error('Нужна одна запись в формате JSON.')}
 if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Нужна одна запись.')
 const {type,key,title,author='dot'}=row
 if(!['task','personal','event'].includes(type)|| !['dot','chatgpt'].includes(author))throw Error('Проверьте тип записи и автора.')
 const allowed=['type','author','key','title',...(type==='event'?['taskId','at','url']:['due'])]
 if(!Object.keys(row).every(k=>allowed.includes(k)&&typeof row[k]==='string'))throw Error('Есть лишние поля или неверные значения. Удалите все сведения о письме.')
 if(!/^[a-zA-Z0-9_-]{8,64}$/.test(key||''))throw Error('Нужен уникальный ключ из 8–64 латинских букв, цифр, дефисов или подчёркиваний.')
 if(!title?.trim()||title.length>300||/[\r\n]/.test(title))throw Error('Нужна краткая формулировка в одну строку.')
 const opId='dialog-'+author+'-'+key
 const options={opId,author}
 if(type==='event'){
  if(!state.tasks.some(t=>t.id===row.taskId))throw Error('Проверьте ID связанной задачи.')
  return {kind:'event',id:opId,patch:{title,taskId:row.taskId,at:row.at||'',url:row.url||''},options}
 }
 return {kind:'task',id:opId,patch:{title,due:row.due||'',owner:type==='personal'?'me':'dot'},options}
}
export async function acceptEntry(db,entry,confirmed){
 if(!confirmed)throw Error('Подтвердите запись. Для личных задач требуется ваше согласие.')
 const {kind,id,patch,options}=entry
 await db.save(kind,id,patch,options)
 return id
}
