// Testa a logica de mensagem do Worker sem precisar de Cloudflare.
//
//   node tools/test-mensagem.mjs
//
// Carrega o worker.js com as dependencias de rede stubadas e exercita a
// reprojecao de estoque e a montagem do texto da notificacao.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(dir, '..', 'src', 'worker.js'), 'utf8');

// O import da lib so e usado no envio; para testar a mensagem, removemos.
const testable = source.replace(/^import .*$/m, '');
const mod = await import(
  'data:text/javascript;base64,' + Buffer.from(testable + `
export { buildMessage, project, todayInSaoPaulo, sanitizeMeds, validSubscription, authorized };
`).toString('base64')
);

let pass = 0, fail = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FALHA ${name}\n         esperado ${e}\n         veio     ${a}`); }
}

const base = { alertDays: 5, groupDays: 10, asOf: '2026-09-01' };

console.log('\nReprojecao do estoque a partir da fotografia');
{
  // 20 unidades, 2/dia => 10 dias na data da fotografia.
  const rec = { ...base, meds: [{ name: 'Litio', stock: 20, dose: 2 }] };
  check('no mesmo dia, 10 dias', mod.project(rec, '2026-09-01')[0].daysLeft, 10);
  check('6 dias depois, 4 dias', mod.project(rec, '2026-09-07')[0].daysLeft, 4);
  check('nunca fica negativo', mod.project(rec, '2026-10-30')[0].daysLeft, 0);
}

console.log('\nQuando calar a boca');
{
  const rec = { ...base, meds: [{ name: 'Litio', stock: 60, dose: 2 }] }; // 30 dias
  check('estoque folgado nao notifica', mod.buildMessage(rec, '2026-09-01'), null);
  check('lista vazia nao notifica', mod.buildMessage({ ...base, meds: [] }, '2026-09-01'), null);
}

console.log('\nUma medicacao urgente');
{
  const rec = { ...base, meds: [{ name: 'Litio 450 mg', stock: 8, dose: 2 }] }; // 4 dias
  const msg = mod.buildMessage(rec, '2026-09-01');
  check('titulo nomeia e conta os dias', msg.title, 'Litio 450 mg acaba em 4 dias');
  check('corpo direto ao ponto', msg.body, 'Hora de comprar.');
}
{
  const rec = { ...base, meds: [{ name: 'X', stock: 2, dose: 2 }] }; // 1 dia
  check('singular no titulo', mod.buildMessage(rec, '2026-09-01').title, 'X acaba em 1 dia');
}
{
  const rec = { ...base, meds: [{ name: 'X', stock: 0, dose: 2 }] };
  check('estoque zerado diz que acabou', mod.buildMessage(rec, '2026-09-01').title, 'X acabou');
}

console.log('\nCompra agrupada — o pedido principal do app');
{
  const rec = {
    ...base,
    meds: [
      { name: 'Litio', stock: 8, dose: 2 },      // 4 dias  -> urgente
      { name: 'Mirtazapina', stock: 9, dose: 1 },// 9 dias  -> aproveite
      { name: 'Juneve', stock: 60, dose: 2 }     // 30 dias -> fora
    ]
  };
  const msg = mod.buildMessage(rec, '2026-09-01');
  check('titulo do caso unico urgente', msg.title, 'Litio acaba em 4 dias');
  check('sugere aproveitar a ida', msg.body, 'Hora de comprar. Aproveite a ida e leve: Mirtazapina (9d).');
  check('nao cita o que esta tranquilo', msg.body.includes('Juneve'), false);
}
{
  const rec = {
    ...base,
    meds: [
      { name: 'A', stock: 2, dose: 2 },  // 1 dia
      { name: 'B', stock: 8, dose: 2 },  // 4 dias
      { name: 'C', stock: 8, dose: 1 }   // 8 dias
    ]
  };
  const msg = mod.buildMessage(rec, '2026-09-01');
  check('conta quantas estao acabando', msg.title, '2 medicações acabando');
  check('lista urgentes em ordem e sugere a terceira',
    msg.body, 'A (1d), B (4d). Aproveite a ida e leve: C (8d).');
}

console.log('\nPrazos configuraveis');
{
  const meds = [{ name: 'A', stock: 8, dose: 1 }]; // 8 dias
  check('alertDays 5 ainda nao avisa',
    mod.buildMessage({ alertDays: 5, groupDays: 10, asOf: '2026-09-01', meds }, '2026-09-01'), null);
  check('alertDays 10 ja avisa',
    mod.buildMessage({ alertDays: 10, groupDays: 20, asOf: '2026-09-01', meds }, '2026-09-01').title,
    'A acaba em 8 dias');
}

console.log('\nValidacao da entrada');
{
  check('descarta dose zero', mod.sanitizeMeds([{ name: 'A', stock: 5, dose: 0 }]), []);
  check('descarta sem nome', mod.sanitizeMeds([{ stock: 5, dose: 1 }]), []);
  check('descarta nao-array', mod.sanitizeMeds('oi'), []);
  check('estoque negativo vira 0',
    mod.sanitizeMeds([{ name: 'A', stock: -5, dose: 1 }])[0].stock, 0);
  check('limita a 50 itens',
    mod.sanitizeMeds(Array.from({ length: 80 }, (_, i) => ({ name: 'M' + i, stock: 1, dose: 1 }))).length, 50);

  check('subscription sem keys e rejeitada',
    mod.validSubscription({ endpoint: 'https://x/y' }), false);
  check('endpoint http e rejeitado',
    mod.validSubscription({ endpoint: 'http://x/y', keys: { p256dh: 'a', auth: 'b' } }), false);
  check('subscription completa e aceita',
    mod.validSubscription({ endpoint: 'https://x/y', keys: { p256dh: 'a', auth: 'b' } }), true);
}

console.log('\nFuso');
{
  check('dia no formato YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(mod.todayInSaoPaulo()), true);
}

console.log('\nRevisao: limite de 4096 octetos do Web Push');
{
  // 50 medicacoes com nome de 80 caracteres, todas urgentes: o pior caso que
  // sanitizeMeds deixa passar.
  const meds = Array.from({ length: 50 }, (_, i) => ({
    name: ('Medicacao ' + i + ' ').padEnd(80, 'x'),
    stock: 2, dose: 2
  }));
  const msg = mod.buildMessage({ ...base, meds }, '2026-09-01');
  const bytes = Buffer.byteLength(JSON.stringify(msg), 'utf8');
  check('payload cabe em 4096 octetos', bytes <= 4096, true);
  check('avisa que truncou', msg.body.endsWith('…'), true);
  check('titulo continua util', msg.title, '50 medicações acabando');
}
{
  const meds = [{ name: 'Remédio com acentuação ' + 'á'.repeat(2000), stock: 2, dose: 2 }];
  const msg = mod.buildMessage({ ...base, meds }, '2026-09-01');
  check('acentos nao estouram o limite',
    Buffer.byteLength(JSON.stringify(msg), 'utf8') <= 4096, true);
  check('nao partiu caractere multibyte', msg.title.includes('\ufffd'), false);
}

console.log('\nSegredo protege so a rota de administracao');
{
  const env = { APP_SECRET: 'certo' };
  const req = valor => ({ headers: { get: n => (n === 'X-App-Secret' ? valor : null) } });
  check('header correto autoriza', mod.authorized(req('certo'), env), true);
  check('header errado nao autoriza', mod.authorized(req('errado'), env), false);
  check('sem header nao autoriza', mod.authorized(req(null), env), false);

  // A regressao que este teste trava: authorized() devolvia true quando
  // APP_SECRET nao estava definido, o que abriria /run-now num Worker sem
  // segredo configurado.
  check('sem APP_SECRET no ambiente, ninguem passa',
    mod.authorized(req('qualquer'), {}), false);

  const worker = fs.readFileSync(path.join(dir, '..', 'src', 'worker.js'), 'utf8');
  const rota = worker.slice(worker.indexOf("pathname === '/subscribe'"));
  check('/subscribe vem antes de qualquer checagem de segredo',
    rota.indexOf('authorized(') > rota.indexOf("'/run-now'"), true);
}

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
