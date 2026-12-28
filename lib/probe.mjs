import { dateKey, subfolder } from './local.mjs';
import { placementOf, projectOf } from './relations.mjs';
import { Store } from './store.mjs';

const projectId = 'probe-project', areaId = 'probe-activity';
const taskId = 'probe-task', childId = 'probe-child', agentId = 'probe-agent';

function check(state, count, due, moved, at) {
  const task = state.tasks.find(t => t.id === taskId);
  const child = state.tasks.find(t => t.id === childId);
  const agent = state.tasks.find(t => t.id === agentId);
  const [project] = state.projects, [milestone] = state.milestones, [report] = state.reports;
  if (state.conflicts.length || state.issues.length || state.events.length !== count ||
      state.activities.length !== 1 || state.activities[0].id !== areaId ||
      state.projects.length !== 1 || project.id !== projectId || project.activityId !== areaId ||
      state.tasks.length !== 3 || task?.owner !== 'me' || child?.owner !== 'me' ||
      projectOf(task) !== projectId || projectOf(child) !== projectId || child.parentId !== taskId ||
      task.due !== (count >= 8 ? moved : due) || child.due !== due+'T16:45' || child.priority !== 8 ||
      task.status !== (count === 10 ? 'done' : 'todo') || child.status !== (count >= 9 ? 'done' : 'todo') ||
      state.milestones.length !== 1 || milestone.projectId !== projectId || milestone.due !== moved ||
      milestone.taskIds.length !== 1 || milestone.taskIds[0] !== childId || milestone.achievedAt !== '') {
    throw new Error('Не совпали задачи, сроки, связи с проектом, деятельностью и вехой или журнал.');
  }
  if (agent?.owner !== 'dot' || placementOf(agent) || agent.status !== 'doing' ||
      state.reports.length !== 1 || report.taskId !== agentId || report.at !== at ||
      report.progress !== 50 || report.activeMinutes !== 12 || !report.estimated ||
      !state.events.some(e => e.kind === 'report' && e.taskId === agentId && e.recordId === report.id)) {
    throw new Error('Не совпали поручение и отчёт dot.');
  }
}

// Only the nested adapter reaches the stores. Each run has its own folder,
// including its backup and a new, independent restore destination.
export async function probe(adapter, progress = () => {}) {
  const folder = 'checks/' + crypto.randomUUID();
  const isolated = subfolder(adapter, folder);
  const first = new Store(isolated);
  const second = new Store(isolated);
  const now = new Date();
  const due = dateKey(1, now), moved = dateKey(2, now), at = now.toISOString();
  const verify = (state, count) => check(state, count, due, moved, at);
  const measurements = [];

  async function step(label, run) {
    progress(label);
    const start = performance.now();
    try {
      const result = await run();
      measurements.push({ label, ms: Math.round(performance.now() - start) });
      return result;
    } catch (error) {
      throw Object.assign(new Error(label + '. ' + error.message, { cause: error }), {
        status: error.status, folder, stage: label,
      });
    }
  }

  await step('Тестовая папка', () => first.init());
  await step('Поручение в прежнем формате', async () => {
    await first.save('task', agentId, { title: 'Сверить пример', owner: 'dot', status: 'doing' }, { author: 'dot' });
    if (first.hasV2) throw new Error('Не удалось проверить прежний формат журнала.');
  });
  const legacyId = first.state.events[0].opId;
  const legacy = await step('Копия прежнего журнала', () => first.backup());
  await step('Деятельность и проект', async () => {
    await first.save('activity', areaId, { title: 'Проверка данных' });
    await first.save('project', projectId, { title: 'Пробная страница', activityId: areaId });
  });
  await step('Задача, подзадача и веха', async () => {
    // Legacy and timed tasks must lead to the same project.
    await first.save('task', taskId, { title: 'Проверить страницу', projectIds: [projectId], due });
    await first.save('task', childId, { title: 'Сверить текст', placement: 'p:' + projectId, parentId: taskId,
      due: due+'T16:45', priority: 8 });
    await first.save('milestone', 'probe-milestone', { title: 'Текст готов', projectId, taskIds: [childId], due: moved });
  });
  await step('Отчёт dot', async () => {
    await first.save('report', 'probe-report', { title: 'Сверена половина примера', taskId: agentId,
      at, progress: 50, activeMinutes: 12, estimated: true }, { author: 'dot' });
    verify(first.state, 7);
  });
  // The first client already created the directories. A cold refresh reads
  // the journal without repeating directory creation for the second client.
  await step('Чтение вторым клиентом', async () => {
    verify(await second.refresh(), 7);
    if (second.journalVersion !== 3) throw new Error('Не найдены записи нового формата.');
  });
  await step('Перенос срока вторым клиентом', async () => {
    await second.save('task', taskId, { due: moved });
    verify(second.state, 8);
  });
  await step('Завершение подзадачи и задачи', async () => {
    // Store.save refreshes first, so each client sees the other's latest edit.
    await first.save('task', childId, { status: 'done' });
    verify(first.state, 9);
    await second.save('task', taskId, { status: 'done' });
    verify(second.state, 10);
  });
  const backup = await step('Резервная копия', async () => {
    const copy = await first.backup();
    verify(first.state, 10);
    return copy;
  });
  await step('Проверка копии', async () => verify(await second.verifyBackup(backup.name), 10));
  await step('Восстановление прежней копии', async () => {
    const target = subfolder(isolated, 'legacy');
    await target.ensureDir('');
    const old = await second.restore(legacy.name, target);
    if (old.events.length !== 1 || old.events[0].opId !== legacyId || old.tasks[0]?.id !== agentId ||
        old.tasks[0].owner !== 'dot' || old.tasks[0].status !== 'doing' || old.conflicts.length || old.issues.length) {
      throw new Error('Расхождение с исходной записью поручения.');
    }
  });
  const restored = await step('Пробное восстановление', async () => {
    const target = subfolder(isolated, 'restore');
    await target.ensureDir('');
    const state = await second.restore(backup.name, target);
    verify(state, 10);
    if (state.events.some((event, i) => event.opId !== first.state.events[i].opId)) {
      throw new Error('Не совпали идентификаторы операций.');
    }
    return state;
  });
  return { folder, measurements, count: restored.events.length };
}
