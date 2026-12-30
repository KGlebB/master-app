// A deadline, an error or a progress report is never a dot notification.
export const dotNotice = task => task.owner === 'dot' && !task.archived &&
  (task.status === 'waiting' || task.status === 'done');

export const completionKey = task => JSON.stringify([task.id, task._versions?.status ?? task.updatedAt]);

// The original array in localStorage was shared by all logins. Only accept
// receipts that can independently prove both owner and journal operation.
export function verifiedCompletions(state, owner, stored) {
  if (!owner || stored?.owner !== owner || !Array.isArray(stored.keys)) return [];
  const keys = new Set(stored.keys);
  const done = new Map(state.events.filter(e => e.kind === 'task' && e.changes?.status === 'done')
    .map(e => [e.opId, e.recordId]));
  const eligible = dotFilter(state);
  return state.tasks.filter(t => eligible(t) && t.status === 'done' && keys.has(completionKey(t)) &&
    t._versions?.status?.length && t._versions.status.every(id => done.get(id) === t.id));
}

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
