import {moveRows} from './motion.mjs'
import {esc,icon,btn,ib,sections} from './components.mjs'

const pinKey='masterapp.navigation.v1'
export const defaultPins=Object.freeze(['home','calendar','plan','notes'])
export function normalizePins(value){
 if(!Array.isArray(value))return [...defaultPins]
 const pins=[...new Set(value.filter(key=>typeof key==='string'&&Object.hasOwn(sections,key)))]
 return !pins.length&&value.length?[...defaultPins]:pins
}
export function readPins(){
 try{return normalizePins(JSON.parse(localStorage.getItem(pinKey)))}
 catch{return [...defaultPins]}
}

function destination(key,page){
 const [label,glyph]=sections[key]
 return '<button type="button" data-act="go" data-value="'+key+'" aria-label="'+label+'" title="'+label+'"'+
   (key===page?' class="current" aria-current="page"':'')+'>'+indicator(key===page)+icon(glyph)+'<span>'+label+'</span></button>'
}
const indicator=selected=>selected?'<i class="nav-selection" aria-hidden="true"></i>':''
export function dock({pins=defaultPins,page}){
 const current=pins.includes(page)
 return '<nav class="dock glass" aria-label="Быстрый переход">'+
   (pins.length?'<div class="pin-strip">'+pins.map(key=>destination(key,page)).join('')+'</div>':'')+
   '<button type="button" data-act="menu" aria-expanded="false" aria-controls="sections" aria-label="Все разделы" title="Все разделы"'+
   (current?'':' class="current"')+'>'+indicator(!current)+icon('Ellipsis')+'</button></nav>'
}
export function navigation(ui){
 const mode=ui.live?'Яндекс Диск':'Демо-режим'
 const sync=ui.live?'Обновить':'Подключить Диск'
 return '<aside id="sections" aria-label="Все разделы">'+
  '<div class="brand"><img src="./mark.svg" alt="Мастер-апп"><strong>Все разделы</strong>'+
  ib('menu','X','Закрыть меню','','regular dismiss')+'</div>'+
  '<nav aria-label="Разделы">'+Object.keys(sections).map(k=>destination(k,ui.page)).join('')+'</nav>'+
  '<footer>'+btn('configurePins',icon('Settings')+'Настроить панель','customize')+
  btn('go',icon(ui.live?'CloudCheck':'Monitor')+'<span>'+mode+'</span>','mode','service',mode)+
  btn(ui.live?'refresh':'connect',icon(ui.live?'RefreshCw':'Cloud')+'<span>'+sync+'</span>','sync-action','',sync)+
  '</footer></aside><div class="overlay" data-act="menu"></div>'+dock(ui)
}
export function pageHeader(ui,action,alerts,heading){
 const label=sections[ui.page][0], [command,name]=action
 const year=heading?.date.match(/ \d{4}$/)?.[0]
 const title=heading?'<h1 class="day-title" aria-label="Главная">'+
  btn('calOpen','<span>'+esc(heading.weekday)+(year?' · '+year.trim():'')+'</span>'+
   '<strong>'+esc(year?heading.date.slice(0,-year.length):heading.date)+icon('ChevronDown','sm')+'</strong>',
   'cal-home-open',heading.day,'Открыть календарь на '+heading.date+' · '+heading.weekday)+'</h1>':
  '<h1 title="'+label+'">'+label+'</h1>'
 return '<header class="page-head">'+title+
  '<div class="head-actions glass">'+
  btn('search',icon('Search')+'<span>Поиск</span><kbd>Ctrl K</kbd>','search','','Поиск')+
  btn('alerts',icon('Bell')+(alerts.n?'<i></i>':''),'ib regular bell','','Уведомления')+
  btn(command,icon(name==='Обновить'?'RefreshCw':'Plus')+'<span>'+name+'</span>','primary','',name)+
  '</div></header>'
}

export function configurePins(ui,notify,onSave){
 const dialog=document.querySelector('#pin-editor')
 const chosen=new Set(ui.pins)
 const order=[...chosen,...Object.keys(sections).filter(k=>!chosen.has(k))]
 const draw=()=>{
  dialog.innerHTML='<form method="dialog"><div class="title"><h2 id="pin-title">Нижняя панель</h2>'+
    '<button class="ib regular" type="submit" value="cancel" aria-label="Закрыть">'+icon('X')+'</button></div>'+
    '<p>Отметьте нужные разделы. Стрелками измените порядок. Настройка сохраняется в этом браузере.</p>'+
    '<div class="pin-options">'+order.map((key,i)=>{
     const [label,glyph]=sections[key]
     const move=(delta,n,text,disabled)=>'<button type="button" class="ib" data-move="'+delta+'" aria-label="'+text+' · '+label+'"'+(disabled?' disabled':'')+'>'+icon(n)+'</button>'
     return '<div data-key="'+key+'"><label><input type="checkbox" value="'+key+'"'+(chosen.has(key)?' checked':'')+'>'+icon(glyph)+'<span>'+label+'</span></label>'+
      move(-1,'ArrowUp','Выше',i===0)+move(1,'ArrowDown','Ниже',i===order.length-1)+'</div>'
    }).join('')+'</div><div class="actions"><output aria-live="polite">Выбрано разделов · '+chosen.size+'</output>'+
    '<button value="save" class="primary">Сохранить</button></div></form>'
 }
 dialog.onchange=e=>{
  const field=e.target
  if(field.checked)chosen.add(field.value)
  else chosen.delete(field.value)
  dialog.querySelector('output').value='Выбрано разделов · '+chosen.size
 }
 dialog.onclick=e=>{
  const button=e.target.closest('[data-move]')
  if(!button)return
  const key=button.parentElement.dataset.key,from=order.indexOf(key),to=from+Number(button.dataset.move)
  if(to<0||to>=order.length)return
  order.splice(to,0,...order.splice(from,1))
  const top=dialog.scrollTop
  moveRows(dialog,()=>{draw();dialog.scrollTop=top})
  const row=dialog.querySelector('[data-key="'+key+'"]')
  const next=row.querySelector('[data-move="'+button.dataset.move+'"]:enabled')||row.querySelector('button:enabled')
  next.focus({preventScroll:true})
  row.scrollIntoView({block:'nearest'})
 }
 dialog.onsubmit=e=>{
  e.preventDefault()
  dialog.close()
  if(e.submitter?.value!=='save')return
  ui.pins=order.filter(k=>chosen.has(k))
  try{localStorage.setItem(pinKey,JSON.stringify(ui.pins))}
  catch{notify('Настройка панели действует до перезагрузки страницы')}
  onSave()
 }
 draw()
 dialog.showModal()
}
