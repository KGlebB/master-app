// Deadlines use local civil time in the service zone. A date alone lasts
// through the end of that day, including a timed task due at 23:59.
export const dueDay=due=>due?.slice(0,10)||''
export const dueTime=due=>due?.slice(11)||''
export const dueOrder=due=>!due?'z':dueTime(due)?due:due+'T24:00'
export const dueLater=(a,b)=>!!a&&!!b&&dueOrder(a)>dueOrder(b)
export const pastDue=(due,day,time)=>!!due&&(dueDay(due)<day||
 (dueDay(due)===day&&!!dueTime(due)&&dueTime(due)<=time))
const clocks=new Map()
export function clockTime(settings={},now=Date.now()){
 const zone=settings.timeZone||undefined
 if(!clocks.has(zone))clocks.set(zone,new Intl.DateTimeFormat('en-GB',{
  timeZone:zone,hourCycle:'h23',hour:'2-digit',minute:'2-digit'
 }))
 return clocks.get(zone).format(now)
}
export function calendarSky(settings,now=Date.now()){
 const hour=Number(clockTime(settings,now).slice(0,2))
 if(hour<6||hour>=22)return 'night'
 if(hour<12)return 'morning'
 return hour<18?'day':'evening'
}
export function combineDue(day,time){
 if(time&&!day)throw Error('Укажите дату для выбранного времени.')
 return time?day+'T'+time:day||''
}

export const priorities={low:1,normal:5,high:10}
export const priorityValue=value=>typeof value==='number'?value:priorities[value]??5
export const byDeadline=(a,b)=>Number(a.status==='done')-Number(b.status==='done')||
 dueOrder(a.due).localeCompare(dueOrder(b.due))||priorityValue(b.priority)-priorityValue(a.priority)||
 a.title.localeCompare(b.title,'ru')
export function priorityColor(value){
 const n=(priorityValue(value)-1)/9
 // Neutral slate to a deep carmine, through progressively warmer reds.
 const from=[123,135,153],to=[168,5,42]
 return '#'+from.map((start,i)=>Math.round(start+(to[i]-start)*n).toString(16).padStart(2,'0')).join('')
}
