import {icon,esc} from './components.mjs'

// Civil dates stay in the app's display zone, including in a browser in a
// different time zone. Do all arithmetic at UTC noon, without DST rollover.
const stamp=d=>d.toISOString().slice(0,10)
const date=s=>new Date(s+'T12:00Z')
const pad=n=>String(n).padStart(2,'0')
const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
const months=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь']
const describe=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',dateStyle:'full'})
const caption=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',weekday:'short',day:'numeric',month:'long'})
const base='0001-01-01',last='9999-12-31'
const clamp=(d,min,max)=>d<min?min:d>max?max:d
const valid=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&d>=base&&Number.isFinite(+date(d))&&stamp(date(d))===d
function shifted(day,n,month=false){
 const d=date(day),target=d.getUTCDate()
 if(month){
  d.setUTCMonth(d.getUTCMonth()+n+1,0)
  d.setUTCDate(Math.min(target,d.getUTCDate()))
 }else d.setUTCDate(target+n)
 return d.getUTCFullYear()<1?base:d.getUTCFullYear()>9999?last:stamp(d)
}
const selector='[data-date-picker],.cdlg-dates input[type=datetime-local],input[type=date]'
export function installCalendarPicker(today){
 function open(input){
  if(document.querySelector('.date-popup[open]')||input.disabled||input.readOnly||input.closest('#finance'))return
  const triggerId=input.id
  const target=()=>input.isConnected?input:triggerId?document.getElementById(triggerId):null
  const now=today(),withTime=input.type==='datetime-local'
  const min=valid(input.min?.slice(0,10))?input.min.slice(0,10):base
  const max=valid(input.max?.slice(0,10))?input.max.slice(0,10):last
  const original=input.value.slice(0,10)
  let chosen=valid(original)?clamp(original,min,max):'',cursor=clamp(chosen||now,min,max)
  const dialog=document.createElement('dialog')
  dialog.className='date-popup'
  dialog.setAttribute('aria-label',withTime?'Выбрать дату и время':'Выбрать дату')
  const control=(action,name,glyph)=>'<button type="button" data-picker="'+action+'" class="ib" aria-label="'+name+'">'+icon(glyph)+'</button>'
  dialog.innerHTML='<div class="date-title">'+icon('CalendarDays')+'<strong></strong>'+control('close','Закрыть календарик','X')+'</div>'+
   '<div class="date-heading">'+control('previous','Предыдущий месяц','ChevronLeft')+
   '<select aria-label="Месяц">'+months.map((m,i)=>'<option value="'+pad(i+1)+'">'+m+'</option>').join('')+'</select>'+
   '<input type="number" aria-label="Год" min="1" max="9999" inputmode="numeric">'+
   control('next','Следующий месяц','ChevronRight')+'</div>'+
   '<div class="date-grid" role="group"></div>'+
   (withTime?'<label class="date-hour">Время<input type="time" required value="'+esc(input.value.slice(11,16)||'00:00')+'"></label>':'')+
   '<div class="date-actions"><button type="button" data-picker="today" class="textlink">Сегодня</button>'+
   (input.type!=='button'&&(!input.required||input.closest('.date-field'))?'<button type="button" data-picker="clear" class="textlink">Очистить</button>':'')+
   (withTime?'<button type="button" data-picker="apply" class="primary">Готово</button>':'')+'</div>'
  const grid=dialog.querySelector('.date-grid'),month=dialog.querySelector('select'),year=dialog.querySelector('[type=number]')
  const time=dialog.querySelector('[type=time]')
  const el=key=>dialog.querySelector('[data-picker="'+key+'"]')
  function render(moveFocus=true){
   const label=caption.format(date(withTime&&chosen?chosen:cursor))
   dialog.querySelector('.date-title strong').textContent=label[0].toUpperCase()+label.slice(1)
   const first=cursor.slice(0,8)+'01',end=date(first)
   const index=(end.getUTCDay()+6)%7
   end.setUTCMonth(end.getUTCMonth()+1,0)
   year.value=Number(cursor.slice(0,4))
   month.value=cursor.slice(5,7)
   grid.setAttribute('aria-label',months[Number(month.value)-1]+' '+year.value)
   el('previous').disabled=first<=min
   el('next').disabled=stamp(end)>=max
   el('today').disabled=now<min||now>max
   if(time){
    time.min=(chosen||cursor)===min?input.min.slice(11):''
    time.max=(chosen||cursor)===max?input.max.slice(11):''
   }
   let html=weekdays.map(d=>'<span>'+d+'</span>').join('')+'<i></i>'.repeat(index)
   for(let n=1;n<=end.getUTCDate();n++){
    const day=cursor.slice(0,8)+pad(n)
    html+='<button type="button" data-date="'+day+'" tabindex="'+(cursor===day?0:-1)+'" aria-label="'+describe.format(date(day))+
     '" aria-pressed="'+(day===chosen)+'"'+(day===now?' aria-current="date"':'')+(day<min||day>max?' disabled':'')+'>'+n+'</button>'
   }
   grid.innerHTML=html
   if(moveFocus)grid.querySelector('[tabindex="0"]')?.focus()
  }
  function finish(value){
   dialog.close()
   const field=target()
   if(!field||field.disabled)return
   if(value!==undefined){
    field.value=value
    field.dispatchEvent(new Event('input',{bubbles:true}))
    field.dispatchEvent(new Event('change',{bubbles:true}))
   }
   target()?.focus({preventScroll:true})
  }
  function choose(day){
   chosen=cursor=day
   if(withTime)render()
   else finish(day)
  }
  function move(day,focus=true){
   cursor=clamp(day,min,max)
   render(focus)
  }
  function jump(){
   const y=Number(year.value)
   if(!Number.isInteger(y)||y<1||y>9999){render(false);return}
   move(shifted(cursor,(y-Number(cursor.slice(0,4)))*12+Number(month.value)-Number(cursor.slice(5,7)),true),false)
  }
  year.onchange=month.onchange=jump
  dialog.onkeydown=e=>{
   if(e.target===year&&e.key==='Enter'){e.preventDefault();jump();render();return}
   if(!e.target.dataset.date)return
   const dow=(date(cursor).getUTCDay()+6)%7
   const delta=({ArrowLeft:-1,ArrowRight:1,ArrowDown:7,ArrowUp:-7,Home:-dow,End:6-dow})[e.key]
   const byMonth=e.key==='PageUp'?-1:e.key==='PageDown'?1:0
   if(delta===undefined&&!byMonth)return
   e.preventDefault()
   move(shifted(cursor,byMonth?byMonth*(e.shiftKey?12:1):delta,!!byMonth))
  }
  dialog.onclick=e=>{
   const b=e.target.closest('button')
   if(!b)return
   if(b.dataset.date)return choose(b.dataset.date)
   switch(b.dataset.picker){
    case 'close':return finish()
    case 'previous':case 'next':return move(shifted(cursor,b.dataset.picker==='next'?1:-1,true),false)
    case 'today':return choose(now)
    case 'clear':return finish('')
    case 'apply':if(time.reportValidity())finish((chosen||cursor)+'T'+time.value)
   }
  }
  dialog.oncancel=e=>{e.preventDefault();finish()}
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog)
  render(false)
  dialog.showModal()
  render()
 }
 function intercept(e){
  const input=e.target.closest?.(selector)
  if(!input||input.closest('#finance')||input.disabled||input.readOnly||e.defaultPrevented)return
  if(e.type==='keydown'&&!['F4','Enter',' '].includes(e.key)&&!(e.altKey&&e.key==='ArrowDown'))return
  e.preventDefault()
  open(input)
 }
 document.addEventListener('click',intercept,true)
 document.addEventListener('keydown',intercept,true)
 // Suppress native mobile pickers that are launched on focus before click.
 document.addEventListener('pointerdown',e=>{
  if(e.target.matches?.('input[type=date],.cdlg-dates input[type=datetime-local]')&&!e.target.closest('#finance'))e.preventDefault()
 },true)
}
