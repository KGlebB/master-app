// A fresh server RSA key protects one connection command. Ledger entries and
// signed snapshots never contain the broker credential or need decryption.
const rsa = { name: 'RSA-OAEP', hash: 'SHA-256' };
const aes = { name: 'AES-GCM', length: 256 };
const ec = { name: 'ECDSA', namedCurve: 'P-256' };
const signatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };
const utf8 = new TextEncoder();
function encode(value) {
  const bytes = new Uint8Array(value);
  let raw = '';
  for (let i = 0; i < bytes.length; i += 16384) {
    raw += String.fromCharCode(...bytes.subarray(i, i + 16384));
  }
  return btoa(raw);
}
function decode(value) {
  if (typeof value !== 'string' || !value) throw new Error();
  const raw = atob(value);
  if (btoa(raw) !== value) throw new Error();
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
const fingerprint = async value => encode(await crypto.subtle.digest('SHA-256', utf8.encode(value)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const context = recipient => utf8.encode('master-app/finance-v2/command/' + recipient);

// Tie offers and incoming data to the active Yandex user, worker and generation.
// The signing key is separate from VAPID and pinned in the published site.
const owners = new WeakMap();
export async function bindingId(disk, current) {
  if (!current?.id || !current.vapidPublicKey || !Number.isSafeInteger(current.generation) || current.generation < 1) {
    throw new Error('Не обнаружена действующая привязка Queue1407.');
  }
  if (!owners.has(disk)) {
    const owner = (await disk.getInfo()).id;
    if (!owner) throw new Error('Не удалось проверить владельца Диска.');
    owners.set(disk, String(owner));
  }
  return fingerprint(JSON.stringify(['finance-v2', owners.get(disk), current.id,
    current.generation, current.vapidPublicKey]));
}

export const financeService = 'service/finance-v2';
export const financeInbox = 'finance-v2/inbox';
export const offerLifetime = 15 * 60000;
export const validRequest = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id);
export function responsePath(id) {
  if (!validRequest(id)) throw new Error('Недействительный сеанс подключения.');
  return financeService + '/' + id + '.json';
}

export async function recipientId(jwk) {
  if (!jwk?.n) throw new Error('Неизвестный ключ финансового раздела.');
  return fingerprint(jwk.n);
}

async function exportPair(pair) {
  return {
    publicKey: await crypto.subtle.exportKey('jwk', pair.publicKey),
    privateKey: await crypto.subtle.exportKey('jwk', pair.privateKey)
  };
}
export async function generateRecipient() {
  return exportPair(await crypto.subtle.generateKey({
    ...rsa, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1])
  }, true, ['encrypt', 'decrypt']));
}

export async function importRecipient(publicKey) {
  if (!publicKey || Object.keys(publicKey).some(k => !['alg','ext','kty','n','e','key_ops'].includes(k))) {
    throw new Error('Нужен только открытый ключ финансового раздела.');
  }
  const key = await crypto.subtle.importKey('jwk', publicKey, rsa, false, ['encrypt']);
  if (key.type !== 'public' || key.algorithm.modulusLength !== 3072 || publicKey.e !== 'AQAB') {
    throw new Error('Неизвестный формат ключа.');
  }
  return key;
}

export async function encryptEnvelope(publicKey, payload) {
  const target = await importRecipient(publicKey);
  const recipient = await recipientId(publicKey);
  const key = await crypto.subtle.generateKey(aes, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.encrypt({ name: rsa.name }, target,
    await crypto.subtle.exportKey('raw', key));
  const ciphertext = await crypto.subtle.encrypt({ name: aes.name, iv, additionalData: context(recipient) },
    key, utf8.encode(JSON.stringify(payload)));
  return { version: 2, recipient, iv: encode(iv), wrapped: encode(wrapped), ciphertext: encode(ciphertext) };
}

export async function decryptEnvelope(privateKey, packet) {
  try {
    if (packet?.version !== 2 || packet.recipient !== await recipientId(privateKey)) throw new Error();
    const iv = decode(packet.iv);
    const wrapped = decode(packet.wrapped);
    if (iv.length !== 12 || wrapped.length !== 384) throw new Error();
    const target = await crypto.subtle.importKey('jwk', privateKey, rsa, false, ['decrypt']);
    const raw = await crypto.subtle.decrypt({ name: rsa.name }, target, wrapped);
    if (raw.byteLength !== 32) throw new Error();
    const key = await crypto.subtle.importKey('raw', raw, aes, false, ['decrypt']);
    const plaintext = await crypto.subtle.decrypt({ name: aes.name, iv, additionalData: context(packet.recipient) },
      key, decode(packet.ciphertext));
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext));
  } catch {
    throw new Error('Не удалось проверить команду подключения.');
  }
}

export async function generateSender() {
  return exportPair(await crypto.subtle.generateKey(ec, true, ['sign', 'verify']));
}

export async function senderId(packet) {
  const { x, y, kty, crv } = packet?.sender || {};
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y || packet.sender.d) {
    throw new Error('Неизвестный ключ отправителя.');
  }
  return fingerprint(JSON.stringify([kty, crv, x, y]));
}

function signedBytes({ version, type, binding, id, data }) {
  if (version !== 2 || !['status','snapshot'].includes(type) || !validRequest(id) ||
      !binding || !data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Некорректный пакет.');
  return utf8.encode(JSON.stringify(['master-app/finance-v2/sign', version, type, binding, id, data]));
}

export async function signEnvelope({ publicKey, privateKey }, { type, binding, id, data }) {
  const packet = { version: 2, type, binding, id, data };
  const key = await crypto.subtle.importKey('jwk', privateKey, ec, false, ['sign']);
  const signature = await crypto.subtle.sign(signatureAlgorithm, key, signedBytes(packet));
  const { x, y, kty, crv } = publicKey;
  return { ...packet, sender: { x, y, kty, crv }, signature: encode(signature) };
}

export async function verifyEnvelope(packet, pinnedFingerprint) {
  try {
    if (!pinnedFingerprint || packet?.version !== 2 ||
        await senderId(packet) !== pinnedFingerprint || Object.keys(packet).length !== 7 ||
        Object.keys(packet.sender).length !== 4) return false;
    const key = await crypto.subtle.importKey('jwk', packet.sender, ec, false, ['verify']);
    return await crypto.subtle.verify(signatureAlgorithm, key, decode(packet.signature), signedBytes(packet));
  } catch {
    return false;
  }
}
