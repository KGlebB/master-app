import {panel as section,btn,dateTime,esc,icon,title,options} from './components.mjs'
import {modes,themeMode} from './appearance.mjs'
import {rentalPanel,rentalTile} from './clore.mjs'
import {resourcePanel,resourceStatus,resourceTile} from './resources.mjs'

const field=(label,value)=>'<div class="kv"><span>'+label+'</span><b>'+esc(value)+'</b></div>'
const panel=(heading,symbol,body)=>section(title(icon(symbol)+heading)+body)
const warning=message=>message?'<p class="late">'+esc(message)+'</p>':''

export function staleReport(health,now=Date.now()){
 if(!health?.assigned)return false
 const last=Date.parse(health.lastRunAt||health.registeredAt)
 return !Number.isFinite(last)||now-last>=3600000
}

// The worker sends a single string, including when several operations failed.
export function serviceIssues(ui){
 const errors=String(ui.health?.error||'').split('. ').filter(Boolean)
 const backup=s=>s.startsWith('Ошибка резервного копирования')
 return {
  worker:errors.filter(s=>!backup(s)).join('. '),
  backup:errors.filter(backup).join('. '),
  copies:!!(ui.manualBackupError||ui.backupError||ui.backupWarnings||errors.some(backup))
 }
}

function missingRental(ui){
 if(!ui.live)return 'Для мониторинга Queue1407 подключите Яндекс Диск.'
 if(ui.health?.error&&!ui.health.assigned)return 'Не удалось получить отчёт Queue1407.'
 if(!ui.healthChecked&&!ui.health)return 'Загрузка отчёта Queue1407…'
 if(!ui.health?.assigned)return 'Исполнитель Queue1407 не подключён.'
 if(staleReport(ui.health))return 'Нет свежего отчёта Queue1407.'
 return 'В отчёте Queue1407 пока нет данных Clore.ai.'
}

export function statusCards(state,ui,rental,tileTitle){
 const h=ui.health||{}
 const problem=!!h.error||staleReport(h)
 const report=problem?'Проверить':h.lastRunAt?'Отчёт в '+dateTime(h.lastRunAt).slice(-5):h.assigned?'Ожидается':'Нет отчёта'
 const line=(label,value,symbol,warn=false)=>'<span class="status-line'+(warn?' caution':'')+'">'+icon(symbol,'sm')+label+'<b>'+esc(value)+'</b></span>'
 const service=btn('go',tileTitle('Состояние сервиса')+'<span class="service-lines">'+
  line('Хранилище',ui.live?'Яндекс Диск':'Демо-режим',ui.live?'Cloud':'Monitor')+
  line('Обновлено',ui.failed?'Ошибка':ui.read?dateTime(ui.read).slice(-5):'Нет данных','RefreshCw',!!ui.failed)+
  line('Фоновые операции',ui.live?report:'Недоступны','Activity',problem)+'</span>','tile status-tile','service')
 const summary=rentalTile(rental)||'<span class="rental-empty">'+esc(missingRental(ui))+'</span>'
 const resources=resourceStatus(h,state.settings)||(rental?{error:'Нет замеров ресурсов'}:null)
 return '<div class="status-cards">'+service+
  btn('go',tileTitle('Аренда сервера')+summary+resourceTile(resources),'tile rental-tile','rental')+'</div>'
}

export function rentalPage(state,ui,alerts){
 const resources=resourceStatus(ui.health,state.settings)||(alerts.rental?{error:'В отчёте пока нет замеров ресурсов.'}:null)
 const connection=!ui.live?btn('connect','Подключить Диск','primary'):
  ui.healthChecked&&!ui.health?.assigned&&!ui.health?.error?btn('serviceTab','Настройки сервиса','outline','settings'):''
 const order=rentalPanel(alerts.rental,state.settings)||
  panel('Queue1407 · Clore.ai','Server','<p>'+esc(missingRental(ui))+'</p>'+connection)
 return '<div class="grid rental-page'+(alerts.rental?'':' rental-empty-state')+'">'+order+resourcePanel(resources)+'</div>'
}

function overview(state,ui){
 const h=ui.health||{}
 const last=state.events.find(e=>e.author==='dot')
 const disk=panel('Хранилище','Cloud',
  '<p>'+(ui.live?'Папка приложения на Яндекс Диске.':'Демонстрационные данные этой вкладки. Здесь нельзя хранить личные записи.')+'</p>'+
  field('Последнее чтение',dateTime(ui.read))+field('Последняя запись в сеансе',dateTime(ui.write))+
  field('Событие от dot',dateTime(last?.recordedAt))+
  '<div class="actions">'+(ui.live?btn('checkDisk','Проверить запись и чтение','outline')+
   btn('probe','Проверить синхронизацию','outline')+btn('logout','Выйти','outline'):btn('connect','Подключить Диск','primary'))+'</div>')
 const worker=panel('Фоновые операции','Activity',
  (h.assigned?field('Устройство','MasterApp '+String(h.id||'').slice(0,8)):
   '<p>'+(ui.live?'Подключение исполнителя доступно в настройках.':'Для фоновых операций подключите Яндекс Диск.')+'</p>')+
  (staleReport(h)?warning('Нет свежего отчёта. Проверьте, работает ли исполнитель. Данные сайта остаются на Диске.'):'')+
  (h.assigned?field('Последний отчёт',dateTime(h.lastRunAt))+field('Попытка копирования',dateTime(h.lastBackupAttemptAt))+
   field('Последнее восстановление',dateTime(h.lastRestoreAt)):'')+warning(h.error))
 return disk+worker
}

function taskCopies(ui){
 const copies=ui.backups||[]
 return panel(ui.recovery?'Резервные копии':'Задачи и проекты','Database',
  (ui.backupError?warning('Список копий недоступен'):'<p>'+(ui.backups==null?'Проверка списка…':copies.length?
   'Последняя копия от '+dateTime(copies[0].createdAt):'Подтверждённых копий пока нет')+'</p>')+
  (ui.backupWarnings?warning('Пропущены повреждённые отметки копий — '+ui.backupWarnings+'.'):'')+
  copies.map(b=>btn('verify',icon('FileCheck2')+dateTime(b.createdAt)+icon('ChevronRight','sm'),'backupline',b.name,'Проверить копию от '+dateTime(b.createdAt))).join('')+
  (copies.length===ui.backupLimit?btn('older','Показать ещё','more'):''))
}

function backups(state,ui){
 return '<div class="backup-controls">'+btn('backup',icon('CloudUpload')+'Создать копии задач и календаря','primary')+
  warning(ui.manualBackupError)+warning(serviceIssues(ui).backup)+'</div>'+taskCopies(ui)+
  panel('Календарь','CalendarDays',
   (ui.health?.calendarBackupAt?field('Фоновая копия',dateTime(ui.health.calendarBackupAt)):'')+
   '<p>Записи календаря и расписание восстанавливаются отдельно от задач.</p>'+
   btn('calBackups','Копии календаря','outline'))+
  panel('Заметки','NotebookText',
   (ui.health?.notesBackupAt?field('Фоновая копия',dateTime(ui.health.notesBackupAt)):'')+
   '<p>Копия включает текст заметок, их версии и внутренние ссылки.</p>'+
   '<div class="actions">'+btn('noteBackup',icon('CloudUpload','sm')+'Создать копию заметок','outline')+btn('noteBackups','Копии заметок','textlink')+'</div>')
}

function settings(state,ui){
 const p=ui.push||{}
 const account=panel('Вход и подключение','Cloud',
  (ui.sessionId?'<p>Вход сохранён на этом устройстве. При выходе приложение удалит сохранённый доступ и завершит сеанс во всех окнах этого профиля.</p>'+
   '<div class="actions">'+btn('logout','Выйти','outline')+'</div>':
   ui.live?'<p>Быстрый вход сразу открывает Яндекс ID при запуске. Чтобы запомнить вход на личном устройстве, выберите «Запомнить на этом устройстве» при следующем входе.</p>'+
   '<div class="actions">'+btn('quickLogin',ui.quickLogin?'Отключить быстрый вход':'Включить быстрый вход','outline')+
   btn('logout','Выйти','outline')+'</div>':btn('connect','Подключить Диск','primary')))
 const clock=panel('Время и расписание','CalendarDays',
  field('Часовой пояс',state.settings.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone)+
  '<div class="actions">'+btn('zone','Часовой пояс','outline')+btn('calOptions','Расписание','outline')+'</div>')
 const worker=panel('Фоновый исполнитель','Server','<p>'+(ui.live?
  'Исполнитель создаёт резервные копии и отправляет уведомления.':'Для подключения исполнителя нужен Яндекс Диск.')+'</p>'+
  (ui.live?btn('pair','Подключить исполнителя','outline'):''))
 const push=panel('Push-уведомления','Bell','<p>'+
  (!ui.live?'Доступно после подключения Диска.':esc(p.reason||(p.supported?(p.enabled?'Включены на этом устройстве':'Выключены на этом устройстве'):'Проверка доступности…')))+'</p>'+
  (ui.pushError?'<p role="alert" class="late">'+esc(ui.pushError)+'</p>':'')+
  (ui.pushPending?'<p role="status">Ожидаем ответ браузера. Можно продолжить работу с задачами.</p>':
   ui.live&&p.supported?btn('push',p.enabled?'Отключить':'Включить','outline'):''))
 const appearance=panel('Оформление','Sun',
  '<label class="appearance-mode">Тема<select id="appearance-mode">'+
  options(modes,themeMode(ui.theme,state.settings.theme))+'</select></label>'+
  '<p>В режиме «По времени суток» светлая тема включается в 06:00, тёмная — в 18:00 по часовому поясу приложения.</p>'+
  '<small>Выбор сохраняется в этом браузере.</small>')
 return appearance+clock+account+worker+push
}

const serviceTabs={overview:['Обзор',overview],backups:['Копии',backups],settings:['Настройки',settings]}
export function servicePage(state,ui){
 if(ui.recovery)return '<div class="grid service">'+panel('Восстановление','ArchiveRestore',
  '<p>Запись в рабочий журнал приостановлена. Повторите чтение или выберите копию для проверки и восстановления в отдельную папку.</p>'+
  btn('logout','Выйти','outline'))+taskCopies(ui)+'</div>'
 const tab=Object.hasOwn(serviceTabs,ui.serviceTab)?ui.serviceTab:'overview'
 const layout=tab==='overview'&&!ui.health?.assigned?' no-worker':''
 const issues=serviceIssues(ui)
 const errors={overview:ui.failed||issues.worker||staleReport(ui.health),backups:issues.copies,settings:ui.pushError}
 return '<div class="tabs segments glass service-tabs" role="tablist" aria-label="Состояние сервиса">'+
  Object.entries(serviceTabs).map(([id,[name]])=>
   '<button type="button" role="tab" id="service-'+id+'" aria-controls="service-panel" aria-selected="'+(tab===id)+
   '" tabindex="'+(tab===id?'0':'-1')+'" class="'+(tab===id?'selected':'')+'" data-act="serviceTab" data-value="'+id+'">'+name+
   (errors[id]?'<span class="tab-problem" role="img" aria-label="Требует внимания"></span>':'')+'</button>').join('')+
  '</div><div class="grid service'+layout+'" role="tabpanel" id="service-panel" aria-labelledby="service-'+tab+'">'+serviceTabs[tab][1](state,ui)+'</div>'
}
