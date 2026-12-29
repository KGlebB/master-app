import icons from './assets/icons.mjs'
import {dotNotice} from './lib/assignment-notices.mjs'
import {dateKey} from './lib/local.mjs'
import {dueDay,dueTime,byDeadline,pastDue,clockTime,priorityValue,priorityColor} from './lib/schedule.mjs'
export {priorities} from './lib/schedule.mjs'
export const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
export const icon=(n,size=18)=>'<svg viewBox="0 0 24 24" width="'+size+'" height="'+size+'" stroke="currentColor" stroke-width="1.85" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[n]+'</svg>'
export const btn=(action,content,cls='',value='',hint='')=>'<button type="button" class="'+cls+'" data-act="'+action+'" data-value="'+esc(value)+'"'+(hint?' aria-label="'+esc(hint)+'" title="'+esc(hint)+'"':'')+'>'+content+'</button>'
export const ib=(a,n,h,v='')=>btn(a,icon(n,19),'ib',v,h)
export const link=url=>url?'<a rel="noopener noreferrer" target="_blank" class="textlink" href="'+esc(new URL(url).href)+'">'+icon('ExternalLink',15)+'Открыть ссылку</a>':''
export const statuses={todo:'К выполнению',doing:'В работе',waiting:'Ожидание',done:'Завершена',error:'Ошибка'}
export const assignmentStatuses={...statuses,done:'Завершено'}
export function priorityFlag(t){
 const n=priorityValue(t.priority)
 return btn('flag','<span style="--flag:'+priorityColor(n)+'">'+icon('Flag',16)+'<b>'+n+'</b></span>','flag',t.id,'Приоритет — '+n+' из 10 · '+t.title)
}
// Owners are persisted in the existing journal. ChatGPT is an import source.
export const agents={dot:{name:'dot',image:'assets/orbit.svg'}}
export const owners={me:'Я',...Object.fromEntries(Object.entries(agents).map(([id,a])=>[id,a.name]))}
export const sections={home:['Главная','LayoutGrid'],calendar:['Календарь','CalendarDays'],plan:['Планирование','Layers'],notes:['Заметки','NotebookText'],finance:['Финансы','Wallet'],log:['Агенты','Bot'],service:['Состояние сервиса','HeartPulse'],rental:['Аренда сервера','Server']}
export const options=(obj,val)=>Object.entries(obj).map(([k,v])=>'<option value="'+esc(k)+'" '+(k===val?'selected':'')+'>'+esc(v)+'</option>').join('')
export const dateTime=d=>d&&Number.isFinite(+new Date(d))?new Date(d).toLocaleString('ru',{dateStyle:'medium',timeStyle:'short'}):'Нет данных'
export const empty=(text,n='Inbox')=>'<div class="empty">'+icon(n,26)+esc(text)+'</div>'
export const open=t=>!t.archived&&t.status!=='done'
export const ordered=tasks=>tasks.slice().sort(byDeadline)
export const isAttention=(t,day,time=clockTime())=>t.owner==='dot'?dotNotice(t):
 open(t)&&(t.due===day||pastDue(t.due,day,time)||t.status==='error')
export const dateInZone=(value,settings)=>new Intl.DateTimeFormat('sv-SE',{timeZone:settings.timeZone||undefined,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value))
export const today=(settings,offset=0)=>dateKey(offset,new Date(dateInZone(Date.now(),settings)+'T12:00:00'))
const colors=['#7b67e8','#18ad91','#4c83f3','#ed9a49','#ea7291','#2698b6']
const color=p=>colors[({research:0,article:1,design:2,personal:3})[p.id]??(p.id.charCodeAt(0)+p.id.charCodeAt(1)||0)%colors.length]
export const dot=p=>'<i class="dot" style="--c:'+color(p)+'"></i>'
export function dueText(due,day){
 const date=dueDay(due),time=dueTime(due)
 if(!date)return 'Без срока'
 const text=date===day?'Сегодня':date===dateKey(1,day+'T12:00')?'Завтра':date===dateKey(-1,day+'T12:00')?'Вчера':
  new Date(date+'T12:00').toLocaleDateString('ru',{day:'numeric',month:'short',...(date.slice(0,4)!==day.slice(0,4)?{year:'numeric'}:{})})
 return text+(time?' · '+time:'')
}
export const tabs=(action,items,selected)=>'<div class="tabs">'+Object.entries(items).map(([k,v])=>btn(action,v,selected===k?'selected':'',k)).join('')+'</div>'
export const title=(s,right='')=>'<div class="title"><h2>'+s+'</h2>'+right+'</div>'
export const badge=n=>'<span class="badge">'+n+'</span>'
export const plural=(n,forms)=>forms[n%100>=11&&n%100<=14?2:n%10===1?0:n%10>=2&&n%10<=4?1:2]
export const tileTitle=label=>'<span class="tile-title">'+label+'<span class="jump">'+icon('ArrowUpRight',18)+'</span></span>'
export const fieldName=field=>({title:'Название',due:'Срок',owner:'Исполнитель',priority:'Приоритет',notes:'Описание',projectIds:'Проекты',placement:'Привязка',activityId:'Деятельность',projectId:'Проект',parentId:'Родитель',afterIds:'Блокирующие задачи',taskIds:'Задачи вехи',achievedAt:'Дата достижения',status:'Статус',url:'Ссылка',archived:'Архив',stage:'Этап',timeZone:'Часовой пояс'})[field]||field
