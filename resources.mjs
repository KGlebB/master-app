import {esc,icon} from './components.mjs'

const minute=60000
export const resourceMaxAge=3*minute
const valid=n=>Number.isFinite(n)&&n>=0
const load=n=>valid(n)&&n<=100?n:null
const number=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:1})
const percent=n=>load(n)==null?'—':number(n)+'%'
const size=n=>n>=2**30?number(n/2**30)+' ГиБ':number(n/2**20)+' МиБ'
const space=d=>valid(d?.used)&&valid(d?.total)&&d.total>0&&d.used<=d.total?size(d.used)+' из '+size(d.total):'Нет данных'
const meter=value=>'<span class="load-meter" aria-hidden="true"><i style="width:'+(value??0)+'%"></i></span>'

export function resourceStatus(health,settings={},now=Date.now()){
 const data=health?.resources
 if(!health?.assigned||!data)return null
 if(!Number.isSafeInteger(data.at)||data.at<=0||data.at>now+minute)return {error:'Нет данных о ресурсах'}
 const clock=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:settings.timeZone||undefined})
 const time=clock.format(data.at)
 if(now-data.at>=resourceMaxAge||data.error)return {error:'Нет свежих данных',time:new Date(data.at).toLocaleString('ru-RU',
  {timeZone:settings.timeZone||undefined,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}
 const gpus=Array.isArray(data.gpus)?data.gpus.filter(g=>g&&typeof g.name==='string').slice(0,32):[]
 const gpuLoads=gpus.map(g=>load(g.percent)).filter(v=>v!=null)
 const cpu=data.cpu,ram=data.ram,disk=data.disk
 const usage=(label,device)=>[label,load(device?.percent),[space(device),
   valid(device?.available)?'Доступно '+size(device.available):'']]
 const items=[
  ['GPU',gpuLoads.length?Math.max(...gpuLoads):null,gpus.length?gpus.flatMap(g=>[
   g.name.slice(0,80)+(gpus.length>1?' · '+percent(g.percent):''),'Видеопамять · '+space(g.vram)
  ]):['Нет данных GPU']],
  ['CPU',load(cpu?.percent),[cpu?.scope==='container'?'Контейнер':'Хост',
   valid(cpu?.cores)?'Доступно · '+number(cpu.cores)+' CPU':'',
   cpu?.scope==='container'&&load(cpu.host)!=null?'Весь хост · '+percent(cpu.host):'']],
  usage('ОЗУ',ram),usage('Диск',disk)
 ]
 const labels=[gpus.length>1?'GPU · максимум':'GPU','CPU',ram?.scope==='container'?'ОЗУ контейнера':'ОЗУ хоста','Диск /']
 const history=Array.isArray(data.history)?data.history.slice(-60):[]
 const metrics=items.map(([key,value,details],index)=>{
  const points=new Map()
  for(const row of history){
   if(!Array.isArray(row)||!Number.isSafeInteger(row[0])||row[0]>data.at||row[0]<=data.at-60*minute)continue
   const v=load(row[index+1])
   if(v!=null)points.set(Math.max(1,60-Math.round((data.at-row[0])/minute)),{time:clock.format(row[0]),v})
  }
  return {key,value,details:details.filter(Boolean),label:labels[index],points}
 })
 return {time,metrics}
}

export function resourceTile(info){
 if(!info)return ''
 const summary=info.error?'<span class="load-missing">'+esc(info.error)+'</span>':
  '<span class="load-brief">'+info.metrics.map(({key,value})=>
   '<span><small>'+key+'</small><b>'+percent(value)+'</b>'+meter(value)+'</span>').join('')+'</span>'
 return '<span class="load-mini"><span class="load-heading"><strong>Ресурсы Queue1407</strong><small>'+esc(info.time)+'</small></span>'+summary+'</span>'
}

function trend(points){
 if(!points.size)return ''
 let bars='',peak=0,sum=0
 for(const [col,{time,v}] of points){
  peak=Math.max(peak,v)
  sum+=v
  bars+='<i style="grid-column:'+col+';height:'+v+'%" title="'+esc(time+' · '+percent(v))+'"></i>'
 }
 return '<div class="load-trend" aria-hidden="true">'+bars+'</div><small>'+
  (points.size===1?'Первый замер':'Среднее '+percent(sum/points.size)+' · пик '+percent(peak))+'</small>'
}

export function resourcePanel(info){
 if(!info)return ''
 const cards=info.error?'<p class="load-missing">'+esc(info.error)+'</p>':
  '<div class="load-cards">'+info.metrics.map(({value,details,label,points})=>
   '<div class="load-card"><div class="load-heading"><strong>'+label+'</strong><b>'+percent(value)+'</b></div>'+
   meter(value)+'<div class="load-details">'+details.map(d=>'<div>'+esc(d)+'</div>').join('')+'</div>'+trend(points)+'</div>').join('')+
  '</div><small>Замеры за последний час, раз в минуту. Среднее и пик рассчитаны по полученным значениям.</small>'
 return '<section class="panel load-panel" aria-label="Ресурсы Queue1407"><div class="load-heading"><h2>'+
  icon('Activity',20)+'Ресурсы Queue1407</h2>'+(info.time?'<small>Замер в '+esc(info.time)+'</small>':'')+'</div>'+cards+'</section>'
}
