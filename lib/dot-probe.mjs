import {Store} from './store.mjs'
import {subfolder} from './local.mjs'
import {sendDot,readDot} from './dot-client.mjs'
import {syncDot} from './dot.mjs'

// Each run starts with an empty namespace and never touches the working journal.
export async function probeDot(adapter,notify=()=>{}){
 const path='checks/dot-'+crypto.randomUUID()
 const disk=subfolder(adapter,path)
 const task={key:'probe_assignment',type:'task',title:'Проверка обмена',due:'2026-12-15T13:30'}
 const id='dialog-dot-'+task.key
 notify('Отправка через клиент dot')
 const result=await sendDot(disk,task)
 if(result.status!=='applied'||result.id!==id)throw Error('Не подтверждено создание поручения.')
 notify('Запись файлов через Диск')
 const rows=[
  {key:'probe_stage',type:'event',title:'Данные получены',taskId:id},
  {key:'probe_report_1',type:'report',title:'Результат подготовлен',taskId:id,at:'2026-12-15T12:00:00+03:00'},
  {key:'probe_report_2',type:'report',title:'Начало проверки',taskId:id,at:'2026-12-15T08:30:00Z',
   progress:0,activeMinutes:0,estimated:false,eta:'2026-12-15T10:00:00Z'},
  {key:'probe_finish',type:'update',taskId:id,base:id,status:'done'},
  {key:'probe_personal',type:'personal',title:'Только после подтверждения',due:'2026-12-16T14:45'}
 ]
 await Promise.all(rows.map(row=>disk.write('dot/inbox/'+row.key+'.json',JSON.stringify(row),{overwrite:false})))
 notify('Проверка второго клиента')
 const db=new Store(disk)
 await db.refresh()
 await syncDot(db,disk)
 notify('Повторная синхронизация и сверка')
 const report=await syncDot(db,disk)
 const summary=await readDot(disk)
 const latest=summary.assignments[0]?.latestReport
 if(db.state.tasks.length!==1||db.state.tasks[0].status!=='done'||db.state.events.length!==5||
    db.state.reports.length!==2||summary.reports?.length!==2||latest?.id!=='dialog-dot-probe_report_1'||
    latest.progress!==null||latest.activeMinutes!==null||summary.reports[1].activeMinutes!==0||
    summary.reports[1].progress!==0||summary.applied.probe_report_2!==summary.reports[1].id||
    report.errors.length||report.pending.length!==1||summary.pending[0]!=='probe_personal'||
    report.pending[0].due!=='2026-12-16T14:45'||summary.assignments[0]?.due!==task.due||
    summary.assignments[0]?.status!=='done'||summary.applied.probe_finish!==id||
    summary.events[0]?.taskId!==id||summary.applied.probe_assignment!==id)throw Error('Результат проверки обмена не совпал.')
 return path
}
