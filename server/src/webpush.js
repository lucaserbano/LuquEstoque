/**
 * Web Push (RFC 8291) com criptografia aes128gcm, e VAPID (RFC 8292).
 *
 * Escrito a mao de proposito: as bibliotecas que rodam em Cloudflare Worker
 * (webpush-webcrypto, @block65/webcrypto-web-push) implementam so o
 * `aesgcm` do rascunho antigo, que ficou de fora do RFC. O servico de push
 * da Apple, que atende o Safari e o iOS, so entende `aes128gcm` — usar o
 * rascunho faria todo push para iPhone falhar.
 *
 * Usa apenas WebCrypto, disponivel no Worker sem dependencia nenhuma.
 * Verificado contra o vetor de teste da secao 5 do RFC 8291.
 */

const enc = new TextEncoder();

export function b64urlToBytes(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

export function bytesToB64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** HKDF-SHA256 completo (extract + expand), que e o que deriveBits faz. */
async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    bytes * 8
  );
  return new Uint8Array(bits);
}

// ---------------------------------------------------------------------------
// VAPID
// ---------------------------------------------------------------------------

/**
 * As chaves vem serializadas como no `wrangler secret`: publica em raw
 * (ponto P-256 nao comprimido) e privada em pkcs8, ambas base64url.
 */
export async function importVapidKeys({ publicKey, privateKey }) {
  const publicBytes = b64urlToBytes(publicKey);
  return {
    publicKey,
    publicBytes,
    signingKey: await crypto.subtle.importKey(
      'pkcs8',
      b64urlToBytes(privateKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    )
  };
}

/** Cabecalho Authorization do RFC 8292: `vapid t=<jwt>, k=<chave publica>`. */
async function vapidAuth(vapid, endpoint, contact, nowSeconds) {
  const audience = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const claims = {
    aud: audience,
    // O RFC limita a 24h; 12h da folga sem chegar perto do teto.
    exp: nowSeconds + 12 * 3600,
    sub: contact
  };

  const signingInput = `${bytesToB64url(enc.encode(JSON.stringify(header)))}.${bytesToB64url(enc.encode(JSON.stringify(claims)))}`;

  // ECDSA no WebCrypto ja devolve r||s cru, que e o formato do JWS.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    vapid.signingKey,
    enc.encode(signingInput)
  );

  return `vapid t=${signingInput}.${bytesToB64url(signature)}, k=${vapid.publicKey}`;
}

// ---------------------------------------------------------------------------
// Criptografia (RFC 8291)
// ---------------------------------------------------------------------------

async function encryptPayload(payload, subscription, { salt, serverKeys }) {
  const uaPublicBytes = b64urlToBytes(subscription.keys.p256dh);
  const authSecret = b64urlToBytes(subscription.keys.auth);

  const keyPair = serverKeys || await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', keyPair.publicKey));

  const uaPublicKey = await crypto.subtle.importKey(
    'raw', uaPublicBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, []
  );

  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaPublicKey }, keyPair.privateKey, 256
  ));

  // key_info = "WebPush: info" || 0x00 || ua_public || as_public
  const keyInfo = concat(enc.encode('WebPush: info'), new Uint8Array([0]), uaPublicBytes, asPublicBytes);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  const cek = await hkdf(salt, ikm, concat(enc.encode('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = await hkdf(salt, ikm, concat(enc.encode('Content-Encoding: nonce'), new Uint8Array([0])), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // 0x02 e o delimitador de padding do ultimo (e unico) registro.
  const padded = concat(enc.encode(payload), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce }, aesKey, padded
  ));

  // Cabecalho do corpo: salt(16) | record_size(4) | idlen(1) | keyid(65)
  const recordSize = new Uint8Array(4);
  new DataView(recordSize.buffer).setUint32(0, 4096);

  return concat(salt, recordSize, new Uint8Array([asPublicBytes.length]), asPublicBytes, ciphertext);
}

// ---------------------------------------------------------------------------

/**
 * Monta a requisicao HTTP de push. `salt` e `serverKeys` existem para o teste
 * poder reproduzir o vetor do RFC; em producao sao sorteados.
 */
export async function buildPushRequest({
  vapid, subscription, payload, contact,
  ttl = 43200, urgency = 'normal',
  salt, serverKeys, now
}) {
  const body = await encryptPayload(payload, subscription, {
    salt: salt || crypto.getRandomValues(new Uint8Array(16)),
    serverKeys
  });

  const nowSeconds = Math.floor((now ?? Date.now()) / 1000);

  return {
    endpoint: subscription.endpoint,
    headers: {
      Authorization: await vapidAuth(vapid, subscription.endpoint, contact, nowSeconds),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
      TTL: String(ttl),
      Urgency: urgency
    },
    body
  };
}
