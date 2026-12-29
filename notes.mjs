import {esc,icon,btn,ib,dateTime} from './components.mjs'

export function noteTitle(note){
 const first=note.text.trimStart().split('\n',1)[0].replace(/^#{1,3}\s+/,'').trim()
 return note.title.trim()||first.slice(0,100)||'Без названия'
}
export function noteExcerpt(note,titles){
 // Bound excerpts are display text only. Never rewrite the stored Markdown.
 let text='',offset=0
 for(const link of note.links||[]){
  if(link.from>500)break
  text+=note.text.slice(offset,link.from)+(titles?.get(link.id)||link.title)
  offset=link.to
 }
 text=(text+note.text.slice(offset,500)).trim()
 if(!note.title.trim())text=text.slice(text.split('\n',1)[0].length).trim()
 return text.replace(/^\s*```.*$/gm,'').replace(/^\s*(?:#{1,3}|>)\s+/gm,'')
  .replace(/^\s*[-*+]\s+\[([xX ])\]\s+/gm,(_,mark)=>mark===' '?'☐ ':'☑ ')
  .replace(/\[\[([^\]\n]+)\]\]/g,'$1').replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/g,'$1')
  .replace(/(\*\*|~~|`|\*)([^\n]+?)\1/g,'$2').replace(/\s+/g,' ').trim()
}
export function noteTile(){
 return '<section class="tile notebook" aria-label="Заметки">'+
  btn('go','<span class="tile-title">Заметки<span class="jump">'+icon('ArrowUpRight',18)+'</span></span>'+
   '<img src="./assets/notebook.svg" alt=""><span class="note-all">Все заметки '+icon('ArrowRight',15)+'</span>','notebook-open','notes','Все заметки')+
  btn('noteNew',icon('Plus',17)+'Новая заметка','note-quick')+'</section>'
}

export function noteGrid(book){
 const query=book.query?.trim().toLocaleLowerCase('ru')||''
 const titles=new Map(book.notes.map(n=>[n.id,noteTitle(n)]))
 const filtered=book.notes.filter(n=>(n.archived===!!book.archive||n.variants?.length>1)&&
  (!query||(n.title+'\n'+n.text).toLocaleLowerCase('ru').includes(query)))
  .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id))
 if(!filtered.length){
  const label=query?'Совпадений нет':book.archive?'В архиве пока пусто':'Первая заметка'
  const body=query?'Попробуйте другое слово.':book.archive?'Здесь будут заметки, которые вы отправите в архив.':
   'Запишите мысль или список дел. Чтобы связать заметки, введите <b>[[</b> и выберите название.'
  return '<div class="note-empty">'+(query||book.archive?icon('Search',34):'<img alt="" src="./assets/notebook.svg">')+
   '<h2>'+label+'</h2><p>'+body+'</p>'+(!query&&!book.archive?btn('noteNew',icon('Pencil',16)+'Начать писать','primary'):'')+'</div>'
 }
 return filtered.map(n=>{
  const preview=noteExcerpt(n,titles)
  const info=n.variants?.length>1?'<span class="note-conflict">'+icon('GitBranch',14)+'Выбрать версию</span>':
   n.links?.length?'<span aria-label="Связей — '+n.links.length+'">'+icon('Link2',15)+n.links.length+'</span>':''
  return btn('noteOpen','<strong>'+esc(noteTitle(n))+'</strong><span class="note-excerpt">'+esc(preview)+'</span>'+
    '<span class="note-meta"><time>'+esc(dateTime(n.updatedAt))+'</time>'+info+'</span>','note-card',n.id)
 }).join('')
}

export function notesPage(state,ui){
 const book=ui.notebook||{}
 const tab=(archived,label,symbol)=>'<button type="button" data-act="noteTab" data-value="'+(archived?'archive':'active')+
  '" aria-pressed="'+(!!book.archive===archived)+'">'+icon(symbol,16)+label+'</button>'
 return '<section class="note-page">'+
  '<div class="note-controls"><div class="note-tabs">'+tab(false,'Все заметки','NotebookText')+tab(true,'Архив','Archive')+'</div>'+
  '<label class="note-filter">'+icon('Search',17)+'<input type="search" id="note-query" aria-label="Поиск по заметкам" placeholder="Поиск по заметкам" value="'+
  esc(book.query||'')+'"></label>'+ib('noteRefresh','RefreshCw','Обновить заметки')+'</div>'+
  '<div id="note-message" role="status">'+noteMessage(book)+'</div>'+
  '<div id="note-grid">'+(book.notes?noteGrid(book):'')+'</div></section>'
}
export function noteMessage(book){
 if(!book.notes&&!book.error)return 'Загрузка заметок…'
 const s=book.status||{}
 const issue=s.localError||s.error||book.error
 if(issue)return '<span class="late">'+esc(issue)+'</span>'+btn('noteRefresh','Повторить','textlink')
 if(s.count)return 'Ожидают сохранения — '+s.count
 return ''
}

const formats=[
 ['wiki','NotebookText','Ссылка на заметку'],['link','Link','Внешняя ссылка'],
 ['check','ListChecks','Список с флажками'],['bullet','List','Маркированный список'],['ordered','ListOrdered','Нумерованный список'],
 ['bold','Bold','Полужирный'],['italic','Italic','Курсив'],['strike','Strikethrough','Зачёркивание'],
 ['h1','Heading1','Заголовок 1'],['h2','Heading2','Заголовок 2'],['h3','Heading3','Заголовок 3'],
 ['quote','Quote','Цитата'],['code','Code','Код в строке'],['codeBlock','SquareCode','Блок кода'],
 ['undo','Undo2','Отменить'],['redo','Redo2','Повторить']
]
function toolbar(){
 return '<div class="note-tools" role="group" aria-label="Форматирование">'+formats.map(([command,symbol,label])=>
  '<button type="button" class="ib" data-format="'+command+'" title="'+label+'" aria-label="'+label+'">'+icon(symbol,17)+'</button>').join('')+'</div>'
}
export function editorShell(note,parent){
 return '<div class="note-bar">'+(parent?btn('noteBack',icon('ArrowLeft',17)+'<span>'+esc(noteTitle(parent))+'</span>','note-back','','Назад к исходной заметке'):
  '<span class="note-type">'+icon('NotebookText',18)+(note.archived?'Архив':'Заметка')+'</span>')+
  '<div class="note-actions">'+ib('noteArchive',note.archived?'ArchiveRestore':'Archive',note.archived?'Вернуть из архива':'В архив')+
  ib('noteClose','X','Закрыть заметку')+'</div></div>'+
  '<input class="note-title" aria-label="Название заметки" maxlength="240" autocomplete="off" placeholder="Название" value="'+esc(note.title)+'">'+
  toolbar()+'<div class="note-writing"></div>'+
  '<div class="note-bottom"><div id="note-save" role="status"></div>'+
  btn('noteClose',icon('Check',16)+'Готово','primary')+'</div>'
}
