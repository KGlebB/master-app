import { dateKey, subfolder } from './local.mjs';
import { Store } from './store.mjs';

const projects = ['probe-a', 'probe-b'];
const taskId = 'probe-task';

function check(state, due, status, count) {
  const [task] = state.tasks;
  if (state.conflicts.length || state.events.length !== count || state.tasks.length !== 1 ||
      task.id !== taskId || task.status !== status || task.due !== due ||
      state.projects.length !== 2 || task.projectIds.length !== 2 ||
      !projects.every(id => task.projectIds.includes(id) && state.projects.some(p => p.id === id))) {
    throw new Error('Не совпали задача, её срок, статус, связи с проектами или журнал.');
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
  const due = dateKey(1, now), moved = dateKey(2, now);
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
  await step('Два проекта', async () => {
    await first.save('project', projects[0], { title: 'Проверка · Макет' });
    await first.save('project', projects[1], { title: 'Проверка · Текст' });
  });
  await step('Задача в двух проектах', async () => {
    await first.save('task', taskId, { title: 'Проверить тестовую страницу', projectIds: projects, due });
    check(first.state, due, 'todo', 3);
  });
  // The first client already created the directories. A cold refresh reads
  // the journal without repeating directory creation for the second client.
  await step('Чтение вторым клиентом', async () => check(await second.refresh(), due, 'todo', 3));
  await step('Перенос срока', async () => {
    await second.save('task', taskId, { due: moved });
    check(second.state, moved, 'todo', 4);
    check(await first.refresh(), moved, 'todo', 4);
  });
  await step('Завершение и сверка', async () => {
    await first.save('task', taskId, { status: 'done' });
    check(first.state, moved, 'done', 5);
    check(await second.refresh(), moved, 'done', 5);
  });
  const backup = await step('Резервная копия', () => first.backup());
  await step('Проверка копии', async () => check(await second.verifyBackup(backup.name), moved, 'done', 5));
  const restored = await step('Пробное восстановление', async () => {
    const target = subfolder(isolated, 'restore');
    await target.ensureDir('');
    const state = await second.restore(backup.name, target);
    check(state, moved, 'done', 5);
    return state;
  });
  return { folder, measurements, count: restored.events.length };
}
