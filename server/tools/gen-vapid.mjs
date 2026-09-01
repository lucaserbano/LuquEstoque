// Gera um par de chaves VAPID novo.
//
//   node tools/gen-vapid.mjs
//
// A publica vai no config.js do app; a privada vira secret no Worker.
// Trocar as chaves invalida todas as inscricoes existentes: quem ja tinha
// ativado precisa desativar e ativar os avisos de novo.

import { webcrypto } from 'node:crypto';
import { ApplicationServerKeys, setWebCrypto } from 'webpush-webcrypto';

// Node nao expoe o WebCrypto no escopo global do jeito que a lib procura.
// No Cloudflare Worker isso nao e necessario.
setWebCrypto(webcrypto);

const keys = await ApplicationServerKeys.generate();
const { publicKey, privateKey } = await keys.toJSON();

console.log('Chave publica (config.js -> vapidPublicKey):');
console.log(publicKey);
console.log();
console.log('Chave privada (npx wrangler secret put VAPID_PRIVATE_KEY):');
console.log(privateKey);
