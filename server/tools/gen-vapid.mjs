// Gera um par de chaves VAPID novo.
//
//   node tools/gen-vapid.mjs
//
// A publica vai no config.js do app; a privada vira secret no Worker.
// Trocar as chaves invalida todas as inscricoes existentes: quem ja tinha
// ativado precisa desativar e ativar os avisos de novo.
//
// Sem dependencia: e so um par ECDSA P-256, exportado no mesmo formato que
// src/webpush.js espera (publica em raw, privada em pkcs8, ambas base64url).

import { webcrypto } from 'node:crypto';

const b64url = buf => Buffer.from(buf).toString('base64')
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const pair = await webcrypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
);

const publicKey = b64url(await webcrypto.subtle.exportKey('raw', pair.publicKey));
const privateKey = b64url(await webcrypto.subtle.exportKey('pkcs8', pair.privateKey));

console.log('Chave publica  (config.js -> vapidPublicKey, e o secret VAPID_PUBLIC_KEY):');
console.log(publicKey);
console.log();
console.log('Chave privada  (secret VAPID_PRIVATE_KEY, nunca sai daqui):');
console.log(privateKey);
