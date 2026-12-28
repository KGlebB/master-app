// Explicitly clearing a placement must not revive a historical v1 link.
// An old list was sorted by ID, so its first entry was never a primary project.
export function placementOf(task) {
  if (!task || task.owner === 'dot') return '';
  if (typeof task.placement === 'string') return task.placement;
  return task.projectIds?.length === 1 ? 'p:' + task.projectIds[0] : '';
}

export function projectOf(task) {
  const value = placementOf(task);
  return value.startsWith('p:') ? value.slice(2) : '';
}

// Each edge points from a task to a prerequisite. A parent needs its children
// completed first. An explicit predecessor is a scheduling hint, not a gate.
// Find strongly connected components iteratively so deep trees are supported.
function cycles(edges, visit) {
  const reverse = new Map([...edges.keys()].map(id => [id, []]));
  for (const [id, targets] of edges) for (const target of targets) reverse.get(target).push(id);
  const seen = new Set(), order = [];
  for (const root of edges.keys()) {
    if (seen.has(root)) continue;
    const stack = [{ id: root, index: 0 }];
    seen.add(root);
    while (stack.length) {
      const frame = stack.at(-1), targets = edges.get(frame.id);
      if (frame.index === targets.length) {
        order.push(stack.pop().id);
      } else {
        const id = targets[frame.index++];
        if (!seen.has(id)) {
          seen.add(id);
          stack.push({ id, index: 0 });
        }
      }
    }
  }
  while (order.length) {
    const root = order.pop();
    if (!seen.delete(root)) continue;
    const component = new Set([root]);
    for (const id of component) {
      for (const target of reverse.get(id)) if (seen.delete(target)) component.add(target);
    }
    if (component.size > 1) for (const id of component) {
      for (const target of edges.get(id)) if (component.has(target)) visit(id, target);
    }
  }
}

// Stable issue keys distinguish a newly invalid link from an existing one.
// Only the public, human-readable issue is passed to the view.
function inspect(state) {
  const found = new Map();
  function issue(kind, id, code, message, target = '') {
    found.set([kind, id, code, target].join('/'), { kind, id, code, message });
  }
  const projects = new Set(state.projects.map(p => p.id));
  const activities = new Set(state.activities.map(a => a.id));
  const tasks = new Map(state.tasks.map(t => [t.id, t]));
  const edges = new Map(state.tasks.filter(t => t.owner === 'me').map(t => [t.id, []]));
  const incomplete = new Set(state.conflicts.filter(c => c.kind === 'task' && c.field === 'status')
    .map(c => c.recordId));
  for (const project of state.projects) {
    if (project.activityId && !activities.has(project.activityId)) {
      issue('project', project.id, 'activity', 'Деятельность проекта не найдена.', project.activityId);
    }
  }
  for (const task of state.tasks) {
    const { id, parentId, afterIds = [] } = task;
    if (task.owner !== 'me') {
      if (task.placement || parentId || afterIds.length) {
        issue('task', id, 'agent', 'У поручения агента не может быть личных связей.');
      }
      continue;
    }
    const placement = placementOf(task);
    if (task.placement == null && task.projectIds?.length > 1) {
      issue('task', id, 'legacy', 'У задачи несколько старых привязок. Выберите одну.');
    }
    if (placement.startsWith('p:') && !projects.has(projectOf(task))) {
      issue('task', id, task.placement == null ? 'legacy' : 'project', 'Проект задачи не найден.', placement);
    }
    if (placement.startsWith('a:') && !activities.has(placement.slice(2))) {
      issue('task', id, 'activity', 'Деятельность задачи не найдена.', placement);
    }
    if (task.status !== 'done') incomplete.add(id);
    if (parentId) {
      if (parentId === id) issue('task', id, 'self', 'Задача не может быть своей подзадачей.');
      else if (!edges.has(parentId)) {
        issue('task', id, 'parent', 'Родитель должен быть существующей личной задачей.', parentId);
      } else edges.get(parentId).push(id);
    }
    for (const predecessor of afterIds) {
      if (predecessor === id) issue('task', id, 'self-after', 'Задача не может зависеть от себя.');
      else if (!edges.has(predecessor)) {
        issue('task', id, 'after', 'Предшественник должен быть существующей личной задачей.', predecessor);
      } else edges.get(id).push(predecessor);
    }
  }
  cycles(edges, (id, target) => issue('task', id, 'cycle', 'Обнаружен цикл в связях задач.', target));
  // Propagate through all levels, including archived and already closed nodes.
  // Set iteration visits newly added ancestors, terminating even after a bad merge.
  for (const id of incomplete) {
    const parentId = tasks.get(id)?.parentId;
    if (!edges.has(parentId)) continue;
    incomplete.add(parentId);
    if (tasks.get(parentId).status === 'done') {
      issue('task', parentId, 'open-child',
        'У завершённой задачи есть незавершённые подзадачи. Проверьте также архив.', id);
    }
  }
  for (const milestone of state.milestones) {
    const { id, projectId, taskIds = [] } = milestone;
    if (!projects.has(projectId)) issue('milestone', id, 'project', 'Выберите проект вехи.', projectId);
    for (const taskId of taskIds) {
      const task = tasks.get(taskId);
      if (task?.owner !== 'me') {
        issue('milestone', id, 'member', 'Для вехи можно выбрать только личные задачи.', taskId);
      } else if (projectOf(task) !== projectId) {
        issue('milestone', id, 'moved', 'Связанная задача находится вне проекта вехи. Проверьте список задач.', taskId);
      }
    }
  }
  for (const report of state.reports) {
    if (tasks.get(report.taskId)?.owner !== 'dot') {
      issue('report', report.id, 'assignment', 'Для отчёта укажите существующее поручение агента.', report.taskId);
    }
  }
  return found;
}

// Never discard a readable journal because two independently valid operations
// became incompatible. Block newly invalid local writes, not unrelated repairs.
export function relationIssues(state, previous, change) {
  const found = inspect(state);
  if (!found.size) return [];
  const prior = previous?.issues.length ? inspect(previous) : null;
  const issues = new Map();
  for (const [key, { kind, id, code, message }] of found) {
    if (change && !prior?.has(key) && code !== 'legacy' && !(code === 'moved' && change.kind === 'task')) {
      if (code === 'open-child' && change.kind === 'task' && change.id !== id) {
        throw new Error('Сначала откройте родительскую задачу повторно.');
      }
      throw new Error(message);
    }
    issues.set([kind, id, code].join('/'), { kind, id, message });
  }
  return [...issues.values()];
}
