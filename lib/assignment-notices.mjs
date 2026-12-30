// A deadline, an error or a progress report is never a dot notification.
export const dotNotice = task => task.owner === 'dot' && !task.archived &&
  (task.status === 'waiting' || task.status === 'done');

export const completionKey = task => JSON.stringify([task.id, task._versions?.status ?? task.updatedAt]);

// A personal deadline can be acknowledged for the current civil day.
// Changing its due/status or a new day creates a new reminder, rather than
// concealing an outstanding obligation permanently.
export const attentionKey=(task,day)=>task.owner==='dot'?completionKey(task):
  JSON.stringify(['personal-alert',task.id,task._versions?.status??task.status,task._versions?.due??task.due,day]);

// Status versions are operation IDs. A later edit of a title, deadline or
// priority must not make an old completion look new.
export function dotFilter({ conflicts = [], events = [] }, since, read) {
  const uncertain = new Set(conflicts.filter(c => c.kind === 'task' &&
    ['status', 'owner', 'archived'].includes(c.field)).map(c => c.recordId));
  const completed = new Map();
  if (since) for (const event of events) {
    if (event.kind === 'task' && event.changes?.status === 'done') {
      completed.set(event.opId, event.recordedAt);
    }
  }
  return task => {
    if (!dotNotice(task) || uncertain.has(task.id)) return false;
    if (task.status === 'waiting') return true;
    if (read?.has(completionKey(task))) return false;
    if (!since) return true;
    const versions = task._versions?.status;
    return versions?.length ? versions.some(id => completed.get(id) >= since) : task.updatedAt >= since;
  };
}
