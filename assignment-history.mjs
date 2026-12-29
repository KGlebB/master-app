import {agents, assignmentStatuses, btn, esc, icon} from './components.mjs'

const initial = 3
const increment = 5
const panelId = id => 'assignment-records-' + id
const buttonId = id => 'assignment-disclosure-' + id

function entry(event, format) {
  const author = Object.hasOwn(agents, event.author) ? agents[event.author].name :
    event.author === 'chatgpt' ? 'ChatGPT' : 'Владелец'
  const status = assignmentStatuses[event.changes?.status]
  const label = event.kind === 'task' ? event.title.replace(/^Задача · /, 'Поручение · ') : event.title
  const at = Date.parse(event.at)
  const time = Number.isFinite(at) ? format.format(at) + ' · ' : ''
  const detail = status && event.notes === 'Статус' ? status : event.notes
  return btn('event', '<span class="eventbody"><strong>' + esc(label) + '</strong>' +
    (detail ? '<span class="excerpt">' + esc(detail) + '</span>' : '') +
    '<small>' + esc(time) + esc(author) + '</small></span>', 'event', event.id)
}

// Retain only the number of visible rows, so a refresh always draws current
// records. Closed cards do not scan the journal or build hidden event lists.
export function assignmentHistory(t, state, ui) {
  const limit = ui.assignmentHistory?.get(t.id)
  const button = '<button type="button" class="history-toggle" id="' + esc(buttonId(t.id)) +
    '" data-act="toggleAssignmentHistory" data-value="' + esc(t.id) +
    '" aria-expanded="' + Boolean(limit) + '" aria-controls="' + esc(panelId(t.id)) + '">' +
    icon('History','sm') + 'История' + icon('ChevronDown','sm') + '</button>'
  let body = ''
  if (limit) {
    const records = state.events.filter(e => e.taskId === t.id)
      .sort((a,b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    const format = new Intl.DateTimeFormat('ru', {dateStyle:'medium', timeStyle:'short',
      timeZone:state.settings?.timeZone || undefined})
    body = (records.slice(0, limit).map(e => entry(e, format)).join('') || '<p>Пока нет событий</p>') +
      '<div class="history-tools">' +
      btn('addEvent', icon('Plus','sm') + 'Добавить запись', 'textlink', t.id) +
      (records.length > limit ? btn('moreAssignmentHistory', 'Показать ещё', 'textlink', t.id) : '') + '</div>'
  }
  return '<div class="assignment-history" role="group" aria-label="' + esc(t.title) + '">' + button +
    '<div id="' + esc(panelId(t.id)) + '"' + (limit ? '' : ' hidden') + '>' + body + '</div></div>'
}

export function historyActions(ui, render) {
  const opened = ui.assignmentHistory ??= new Map()
  return {
    toggleAssignmentHistory(id) {
      if (opened.has(id)) opened.delete(id)
      else opened.set(id, initial)
      render()
      globalThis.document?.getElementById(buttonId(id))?.focus({preventScroll:true})
    },
    moreAssignmentHistory(id) {
      const count = opened.get(id)
      if (!count) return
      opened.set(id, count + increment)
      render()
      // render replaces the clicked button, which may also disappear entirely.
      // Continue keyboard navigation at the first of the newly disclosed rows.
      const panel = globalThis.document?.getElementById(panelId(id))
      panel?.querySelectorAll('[data-act="event"]')[count]?.focus()
    }
  }
}
