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
  for(const [id,title,stage,notes] of [
    ['research','Исследование','Анализ данных','Проверка гипотез и результатов экспериментов.'],
    ['article','Научная статья','Подготовка текста','Работа над рукописью и иллюстрациями.'],
    ['design','Разработка сайта','Прототип','Проектирование и тестирование интерфейса.'],
    ['personal','Личное','В работе','Повседневные дела и планы.']
  ])await db.save('project',id,{title,notes,stage})
  const tasks=[
    ['Проверить результаты эксперимента','research article',0,'high','doing'],
    ['Обновить список литературы','article',0],
    ['Согласовать макет главной страницы','design',0],
    ['Подготовить материалы к встрече','research',1,'high'],
    ['Запланировать тренировки на неделю','personal',2],
    ['Отправить тезисы доклада','article',-1,'high'],
    ['Составить план на неделю','personal',0,'normal','done'],
    ['Проверить мобильную вёрстку','design',0,'normal','done'],
    ['Собрать источники по теме статьи','article research',1,'normal','waiting','dot'],
    ['Сверить данные эксперимента','research',2,'normal','doing','dot'],
    ['Составить отчёт по сайту','design',0,'normal','done','dot'],
    ['Подготовить сводку за неделю','personal',-1,'normal','done','dot']
  ]
  for(const [i,[title,pr,offset,priority='normal',status='todo',owner='me']] of tasks.entries()){
    await db.save('task','example-'+i,{title,projectIds:pr.split(' '),due:dateKey(offset),priority,status,owner})
  }
  for(const [id,title,notes,minutes] of [
    [8,'Нужно уточнить список источников','Включить материалы конференций?',12],
    [9,'Начата проверка данных','Сверка таблиц с исходной выборкой',53],
    [10,'Подготовлен отчёт по сайту','Проверены основные страницы',126],
    [11,'Готова сводка за неделю','Собраны результаты по проектам',321]
  ])await db.save('event','log-'+id,{title,notes,taskId:'example-'+id,at:new Date(Date.now()-minutes*60000).toISOString()},{author:'dot'})
}
