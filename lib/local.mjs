// The demo is tab-scoped. Its data never enters a Disk adapter.
const prefix='masterapp.demo.v1/'
export class Demo {
  constructor(storage=sessionStorage){this.storage=storage}
  async ensureDir(){}
  async list(dir){
    const root=prefix+(dir?dir+'/':'')
    return Object.keys(this.storage).filter(key=>key.startsWith(root)&&!key.slice(root.length).includes('/'))
     .map(key=>({name:key.slice(root.length),size:this.storage.getItem(key).length,type:'file'}))
  }
  async read(name){
    const value=this.storage.getItem(prefix+name)
    if(value===null)throw Object.assign(Error('Нет записи'),{status:404})
    return value
  }
  async write(name,text,{overwrite=false}={}){
    if(!overwrite&&this.storage.getItem(prefix+name)!==null)throw Object.assign(Error('Запись существует'),{status:409})
    this.storage.setItem(prefix+name,text)
  }
}
export function subfolder(adapter,root){
  const path=p=>p?root+'/'+p:root
  return {
    ensureDir:p=>adapter.ensureDir(path(p)), list:p=>adapter.list(path(p)),
    read:p=>adapter.read(path(p)),write:(p,...a)=>adapter.write(path(p),...a)
  }
}
export function dateKey(offset=0,d=new Date()){
  const date=new Date(d)
  date.setDate(date.getDate()+offset)
  return [date.getFullYear(),('0'+(date.getMonth()+1)).slice(-2),('0'+date.getDate()).slice(-2)].join('-')
}
export async function populate(db){
  if(db.state.events.length)return
  await db.save('activity','university',{title:'Университет'})
  await db.save('activity','work',{title:'Свой бизнес'})
  for(const [id,title,stage,activityId] of [
    ['article','Научная статья','Подготовка рукописи','university'],
    ['research','Исследование','Анализ данных','university'],
    ['design','Разработка сайта','Прототип','work'],
    ['personal','Ремонт квартиры','Выбор материалов','']
  ])await db.save('project',id,{title,stage,activityId})
  const tasks=[
    ['Проверить результаты эксперимента','p:research',0,'high','doing'],
    ['Обновить список литературы','p:article',0],
    ['Согласовать макет главной страницы','p:design',1],
    ['Проверить отчёты студентов','a:university',-1,'high'],
    ['Записаться к врачу','',2],
    ['Подготовить рукопись','p:article',4,'high','doing'],
    ['Проверить требования журнала','p:article',-1,'normal','done'],
    ['Сверить смету','p:personal',null,'normal']
  ]
  for(const [i,[title,placement,offset,priority='normal',status='todo']] of tasks.entries()){
    await db.save('task','example-'+i,{title,placement,due:offset==null?'':dateKey(offset),priority,status})
  }
  for(const i of [1,6])await db.save('task','example-'+i,{parentId:'example-5'})
  await db.save('task','graphs',{title:'Обновить графики',placement:'p:article',parentId:'example-5',afterIds:['example-0'],due:dateKey(2)})
  await db.save('milestone','ready',{title:'Рукопись готова',projectId:'article',taskIds:['example-1','example-6','graphs'],due:dateKey(5)})
  await db.save('milestone','review',{title:'Макет утверждён',projectId:'design',taskIds:['example-2'],due:dateKey(3)})
  for(const [i,title,status,progress,activeMinutes,estimated,comment,minutes,remaining] of [
    [8,'Собрать источники по теме статьи','waiting',35,18,true,'Подобрал 12 источников. Уточните, включать ли материалы конференций.',53,null],
    [9,'Провести эксперимент','doing',65,35,false,'Обучение моделей продолжается. После завершения проверю результаты.',12,260],
    [10,'Подготовить отчёт по сайту','done',100,47,false,'Проверил мобильную вёрстку и подготовил отчёт.',126,null]
  ]){
    const taskId='example-'+i
    await db.save('task',taskId,{title,owner:'dot',status,due:i===9?dateKey(1):''})
    const at=new Date(Date.now()-minutes*60000).toISOString()
    await db.save('report','report-'+i,{taskId,title:comment,at,progress,activeMinutes,estimated,
      eta:remaining?new Date(Date.now()+remaining*60000).toISOString():''},{author:'dot'})
  }
  await db.save('event','log-9',{taskId:'example-9',title:'Запущено обучение моделей',at:new Date(Date.now()-60*60000).toISOString()},{author:'dot'})
}
