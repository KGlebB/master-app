// The user only enters a credential here. The ledger, browser storage, logs
// and the worker status must never receive its plaintext.
import { financeKey } from './finance-key.mjs';
import {
  bindingId, encryptEnvelope, verifyEnvelope, financeService, financeInbox, offerLifetime, responsePath, validRequest
} from './finance-envelope.mjs';

const unavailable = message => ({ ready: false, connected: false, pending: false, state: 'unavailable', message });
const messages = {
  denied: 'Нужен действующий токен с доступом только для чтения всех счетов.',
  unreachable: 'Не удалось проверить доступ у брокера. Проверьте токен и повторите подключение.',
  invalid: 'Команда подключения отклонена. Обновите сведения о подключении.',
  expired: 'Срок команды истёк. Отправьте её повторно.',
  access: 'Брокер не подтвердил доступ только для чтения. Проверьте токен и права в Т-Инвестициях.',
  retry: 'Обновление не удалось. Queue1407 повторит запрос позже.'
};

async function read(disk, path) {
  try { return JSON.parse(await disk.read(path)); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
const binding = async disk => bindingId(disk, await read(disk, 'service/worker.json'));

async function current(disk, pin) {
  if (!pin) return { status: unavailable('Для этого сайта подключение Queue1407 ещё не настроено.') };
  const packet = await read(disk, financeService + '/status.json');
  if (!packet) return { status: unavailable('Нет свежего запроса Queue1407. Повторите позже.') };
  if (packet.type !== 'status' || !await verifyEnvelope(packet, pin) || packet.binding !== await binding(disk)) {
    return { status: unavailable('Не удалось подтвердить привязку Queue1407. Передача токена остановлена.') };
  }
  const data = packet.data;
  const { expires, connected, asOf, lastSuccess, next, error } = data;
  if (!Number.isSafeInteger(expires) || expires <= Date.now() || expires > Date.now() + offerLifetime + 60000 ||
      typeof connected !== 'boolean' || !data.publicKey) {
    return { status: unavailable('Сеанс Queue1407 истёк. Дождитесь обновления статуса.') };
  }
  const pending = !!await read(disk, responsePath(packet.id));
  const state = pending ? 'waiting' : error ? 'error' : connected ? 'connected' : 'disabled';
  const message = pending ? 'Ожидаем подтверждения Queue1407.' :
    error ? (messages[error] || messages.invalid) + (connected && !['retry','access'].includes(error) ? ' Предыдущее подключение сохранено.' : '') :
    connected ? 'Т-Инвестиции подключены.' : 'Т-Инвестиции не подключены.';
  return { packet, status: { ready: !pending, connected, pending, state, message, asOf, lastSuccess, next } };
}

export async function financeStatus(disk, pin = financeKey) {
  try { return (await current(disk, pin)).status; }
  catch { return unavailable('Не удалось проверить состояние Queue1407. Повторите обновление.'); }
}

async function command(disk, action, token, pin) {
  let check;
  try { check = await current(disk, pin); }
  catch { throw new Error('Не удалось проверить соединение с Queue1407.'); }
  const { packet, status } = check;
  if (!status.ready) throw new Error(status.message);
  if (action === 'disconnect' && !status.connected) return status;
  try {
    const { id, binding: worker, data: { expires, publicKey } } = packet;
    const sealed = await encryptEnvelope(publicKey, {
      action, id, binding: worker, expires, ...(action === 'connect' ? { token } : {})
    });
    if (expires <= Date.now() || worker !== await binding(disk)) throw new Error();
    // Single immutable path per offer. Never overwrite another device's answer.
    await disk.write(responsePath(id), JSON.stringify(sealed), { overwrite: false });
  } catch {
    throw new Error('Отправка не подтверждена. Обновите статус перед повтором.');
  }
  return { ...status, ready: false, pending: true, state: 'waiting', message: 'Ожидаем подтверждения Queue1407.' };
}

export async function connectFinance(disk, token, pin = financeKey) {
  if (typeof token !== 'string' || !token.trim() || token.length > 4096 || /\s/.test(token.trim())) {
    throw new Error('Укажите токен только для чтения без пробелов.');
  }
  return command(disk, 'connect', token.trim(), pin);
}
export const disconnectFinance = (disk, pin = financeKey) => command(disk, 'disconnect', null, pin);

export async function readFinancePackets(disk, seenIds = [], pin = financeKey) {
  const seen = new Set(seenIds), pending = [], errors = [];
  const result = { pending, errors, senders: [] };
  if (!pin) return result;
  let files;
  try { files = await disk.list(financeInbox); }
  catch (e) { if (e.status === 404) return result; throw e; }
  if (!files.length) return result;
  const owner = await binding(disk);
  for (const { name, size } of files) {
    const id = name.slice(0,-5);
    if (!name.endsWith('.json') || !validRequest(id) || seen.has(id)) continue;
    try {
      if (size > 32 * 1024 * 1024) throw new Error();
      const packet = await read(disk, financeInbox + '/' + name);
      if (packet?.type !== 'snapshot' || packet.binding !== owner || packet.id !== id ||
          !await verifyEnvelope(packet, pin)) throw new Error();
      pending.push({ id, data:packet.data });
      seen.add(id);
    } catch {
      errors.push('Не удалось проверить пакет Queue1407 ' + name + '. Обновите данные.');
    }
  }
  return result;
}
