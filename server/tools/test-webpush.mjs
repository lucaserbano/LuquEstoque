// Verifica a criptografia contra o vetor de teste da secao 5 do RFC 8291.
//
//   node tools/test-webpush.mjs
//
// Reproduzir byte a byte o exemplo publicado no RFC e a unica forma honesta
// de afirmar que a implementacao esta correta: um push aceito por um servico
// so provaria que aquele servico aceitou.

import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Node 26 ja expoe crypto como getter somente-leitura; so preenche o que falta.
if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', { value: webcrypto });
globalThis.atob ??= s => Buffer.from(s, 'base64').toString('binary');
globalThis.btoa ??= s => Buffer.from(s, 'binary').toString('base64');

const dir = path.dirname(fileURLToPath(import.meta.url));
const { buildPushRequest, importVapidKeys, b64urlToBytes, bytesToB64url } =
  await import(path.join(dir, '..', 'src', 'webpush.js'));

let pass = 0, fail = 0;
const check = (name, actual, expected) => {
  if (String(actual) === String(expected)) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FALHA ${name}\n         esperado ${expected}\n         veio     ${actual}`); }
};

// --- Vetor do RFC 8291, secao 5 -------------------------------------------
const V = {
  plaintext: 'When I grow up, I want to be a watermelon',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
  expected:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
    'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
    'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
};

// O RFC da a chave efemera do servidor em bruto; monta o JWK correspondente.
const pub = b64urlToBytes(V.asPublic);
const jwk = {
  kty: 'EC', crv: 'P-256',
  x: bytesToB64url(pub.slice(1, 33)),
  y: bytesToB64url(pub.slice(33, 65)),
  d: V.asPrivate,
  ext: true
};
const serverKeys = {
  privateKey: await webcrypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']),
  publicKey: await webcrypto.subtle.importKey('jwk', { ...jwk, d: undefined, key_ops: [] }, { name: 'ECDH', namedCurve: 'P-256' }, true, [])
};

// VAPID de mentira: o vetor do RFC cobre so a criptografia do corpo.
const vapidPair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const vapid = await importVapidKeys({
  publicKey: bytesToB64url(await webcrypto.subtle.exportKey('raw', vapidPair.publicKey)),
  privateKey: bytesToB64url(await webcrypto.subtle.exportKey('pkcs8', vapidPair.privateKey))
});

console.log('\nRFC 8291 secao 5 — vetor de teste oficial');
{
  const req = await buildPushRequest({
    vapid,
    subscription: {
      endpoint: 'https://push.example.net/push/abc',
      keys: { p256dh: V.uaPublic, auth: V.authSecret }
    },
    payload: V.plaintext,
    contact: 'mailto:teste@exemplo.com',
    salt: b64urlToBytes(V.salt),
    serverKeys
  });

  check('corpo cifrado bate byte a byte com o RFC', bytesToB64url(req.body), V.expected);
  check('Content-Encoding e aes128gcm, nao o rascunho aesgcm',
    req.headers['Content-Encoding'], 'aes128gcm');
  check('Content-Length confere', req.headers['Content-Length'], String(req.body.length));
}

console.log('\nEstrutura do corpo');
{
  const req = await buildPushRequest({
    vapid,
    subscription: { endpoint: 'https://push.example.net/p', keys: { p256dh: V.uaPublic, auth: V.authSecret } },
    payload: 'oi', contact: 'mailto:a@b.c'
  });
  const body = req.body;
  check('salt ocupa os 16 primeiros octetos', body.slice(0, 16).length, 16);
  check('record size = 4096', new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0), 4096);
  check('idlen = 65 (ponto P-256 nao comprimido)', body[20], 65);
  check('salt e sorteado a cada envio',
    bytesToB64url(body.slice(0, 16)) === V.salt, false);
}

console.log('\nVAPID (RFC 8292)');
{
  const req = await buildPushRequest({
    vapid,
    subscription: { endpoint: 'https://web.push.apple.com/abc123', keys: { p256dh: V.uaPublic, auth: V.authSecret } },
    payload: 'oi', contact: 'mailto:erbano@exemplo.com',
    now: 1_800_000_000_000
  });

  const auth = req.headers.Authorization;
  check('esquema vapid', auth.startsWith('vapid t='), true);
  check('inclui a chave publica', auth.includes(`k=${vapid.publicKey}`), true);

  const jwtPart = auth.slice('vapid t='.length, auth.indexOf(','));
  const [h, p, sig] = jwtPart.split('.');
  const header = JSON.parse(Buffer.from(h, 'base64url'));
  const claims = JSON.parse(Buffer.from(p, 'base64url'));

  check('algoritmo ES256', header.alg, 'ES256');
  check('audience e a origem do endpoint', claims.aud, 'https://web.push.apple.com');
  check('subject e o contato', claims.sub, 'mailto:erbano@exemplo.com');
  check('expira em 12h', claims.exp - 1_800_000_000, 12 * 3600);
  check('expira dentro das 24h que o RFC permite', claims.exp - 1_800_000_000 <= 86400, true);
  check('assinatura tem 64 octetos (r||s cru)', b64urlToBytes(sig).length, 64);

  const valida = await webcrypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, vapidPair.publicKey,
    b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`)
  );
  check('assinatura confere com a chave publica', valida, true);
}

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
