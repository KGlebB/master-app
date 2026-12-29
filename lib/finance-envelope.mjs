// Every packet has a fresh AES key. Only the browser holds the RSA private key.
// Pin the signing key independently before trusting any decrypted data.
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
const context = recipient => utf8.encode('master-app/finance/inbox/v1/' + recipient);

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
  return { version: 1, recipient, iv: encode(iv), wrapped: encode(wrapped), ciphertext: encode(ciphertext) };
}

export async function decryptEnvelope(privateKey, packet) {
  try {
    if (packet?.version !== 1 || packet.recipient !== await recipientId(privateKey)) throw new Error();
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
    throw new Error('Не удалось расшифровать финансовый пакет. Проверьте ключ и целостность файла.');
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

function signedBytes({ version, recipient, iv, wrapped, ciphertext }) {
  return utf8.encode(JSON.stringify(['master-app/finance/sign', version, recipient, iv, wrapped, ciphertext]));
}

export async function signEnvelope({ publicKey, privateKey }, packet) {
  const key = await crypto.subtle.importKey('jwk', privateKey, ec, false, ['sign']);
  const signature = await crypto.subtle.sign(signatureAlgorithm, key, signedBytes(packet));
  const { x, y, kty, crv } = publicKey;
  return { ...packet, sender: { x, y, kty, crv }, signature: encode(signature) };
}

export async function verifyEnvelope(packet, pinnedFingerprint) {
  try {
    if (!pinnedFingerprint || packet?.version !== 1 ||
        await senderId(packet) !== pinnedFingerprint || Object.keys(packet).length !== 7 ||
        Object.keys(packet.sender).length !== 4) return false;
    const key = await crypto.subtle.importKey('jwk', packet.sender, ec, false, ['verify']);
    return await crypto.subtle.verify(signatureAlgorithm, key, decode(packet.signature), signedBytes(packet));
  } catch {
    return false;
  }
}
