// Harness sem navegador: stuba o DOM só o suficiente para carregar app.js e
// exercitar a lógica de consumo, streak, ordenação, import e .ics.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'app.js');

function makeElement() {
  const el = {
    value: '', textContent: '', innerHTML: '', hidden: false, dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    style: {},
    addEventListener() {}, appendChild() {}, click() {},
    closest: () => null,
    getContext: () => ({}),
    files: []
  };
  return el;
}

function makeContext(store) {
  const elements = new Map();
  const doc = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement());
      return elements.get(id);
    },
    querySelectorAll: () => [],
    querySelector: () => makeElement(),
    documentElement: {
      _attrs: {},
      setAttribute(k, v) { this._attrs[k] = v; },
      removeAttribute(k) { delete this._attrs[k]; },
      getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
    },
    createElement: () => makeElement(),
    body: { classList: { add() {}, remove() {} }, appendChild() {}, removeChild() {} },
    addEventListener() {},
    visibilityState: 'visible'
  };

  const ctx = {
    console,
    setTimeout: () => 0,
    clearTimeout() {},
    crypto: { randomUUID: () => 'id-' + Math.random().toString(36).slice(2) },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    document: doc,
    navigator: {},
    Blob: function () {},
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    confirm: () => true,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    TextEncoder,
    fetch: async () => ({}),
    Chart: undefined,
    Notification: undefined,
    FileReader: function () {}
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(APP, 'utf8'), ctx, { filename: 'app.js' });
  return ctx;
}

let pass = 0, fail = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FALHA ${name}\n         esperado ${e}\n         veio     ${a}`); }
}

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// -- Bug 3: consumo ancorado em dia, âncora sempre avança -------------------
console.log('\nBug 3 — deriva do consumo diário');
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'Lítio', stock: 30, dose: 2, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(3), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  const meds = JSON.parse(store.luque_meds_data);
  check('3 dias descontam 6 unidades', meds[0].stock, 24);
  check('âncora avançou para hoje', JSON.parse(store.luque_settings).lastConsumedDay, ctx.dayStr());

  // Reabrir no mesmo dia não pode descontar de novo
  const ctx2 = makeContext(store);
  check('reabrir no mesmo dia não desconta', JSON.parse(store.luque_meds_data)[0].stock, 24);
  void ctx2;
}
{
  // O caso que travava: todos os estoques zerados
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'Lítio', stock: 0, dose: 2, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(5), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  check('âncora avança mesmo com estoque zerado',
    JSON.parse(store.luque_settings).lastConsumedDay, ctx.dayStr());
}
{
  // Relógio do aparelho no futuro/passado
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 10, dose: 1, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: '2099-01-01', alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  check('data futura não desconta', JSON.parse(store.luque_meds_data)[0].stock, 10);
  check('data futura realinha âncora', JSON.parse(store.luque_settings).lastConsumedDay, ctx.dayStr());
}

// -- Migração do formato antigo ---------------------------------------------
console.log('\nMigração do formato antigo (luque_lastCheck em ms)');
{
  const ms = Date.now() - 2 * 86400000;
  const store = {
    luque_meds_data: JSON.stringify([{ name: 'Antigo', stock: 20, dose: 2 }]),
    luque_lastCheck: String(ms)
  };
  const ctx = makeContext(store);
  const meds = JSON.parse(store.luque_meds_data);
  check('registro antigo ganhou id', typeof meds[0].id, 'string');
  check('2 dias descontados a partir do timestamp legado', meds[0].stock, 16);
  check('unitsPerBox default', meds[0].unitsPerBox, null);
  void ctx;
}

// -- Bug 4: ordenação por urgência ------------------------------------------
console.log('\nBug 4 — ordenação por dias restantes');
{
  const store = {
    luque_meds_data: JSON.stringify([
      { id: 'a', name: 'Muito estoque, dose alta', stock: 30, dose: 3, history: [] }, // 10 dias
      { id: 'b', name: 'Pouco estoque, dose baixa', stock: 20, dose: 1, history: [] } // 20 dias
    ]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  check('o que acaba antes vem primeiro',
    JSON.parse(store.luque_meds_data).map(m => m.id), ['a', 'b']);
  void ctx;
}

// -- Streak ------------------------------------------------------------------
console.log('\nHábito — check-in e streak');
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 30, dose: 2, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  const stockAntes = ctx.findMed('a').stock;

  ctx.toggleTaken('a');
  check('check-in NÃO mexe no estoque', ctx.findMed('a').stock, stockAntes);
  check('primeira sequência = 1', ctx.findMed('a').streak, 1);

  ctx.toggleTaken('a');
  check('tocar de novo desmarca', ctx.takenToday(ctx.findMed('a')), false);
  check('desmarcar volta a sequência ao que era', ctx.findMed('a').streak, 0);
  ctx.toggleTaken('a');
  check('marcar de novo funciona', ctx.findMed('a').streak, 1);

  // Sequência viva: último check-in ontem
  ctx.findMed('a').lastTakenDay = daysAgo(1);
  ctx.findMed('a').streak = 4;
  ctx.toggleTaken('a');
  check('dia seguido incrementa', ctx.findMed('a').streak, 5);
  check('recorde acompanha', ctx.findMed('a').bestStreak, 5);

  // Sequência quebrada: 3 dias sem marcar
  ctx.findMed('a').lastTakenDay = daysAgo(3);
  ctx.findMed('a').streak = 9;
  check('sequência quebrada exibe 0', ctx.currentStreak(ctx.findMed('a')), 0);
  ctx.toggleTaken('a');
  check('após a quebra recomeça em 1', ctx.findMed('a').streak, 1);
  check('recorde é preservado', ctx.findMed('a').bestStreak, 5);
}

// -- Esqueci -----------------------------------------------------------------
console.log('\nEsqueci de tomar');
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 10, dose: 1.5, streak: 6, lastTakenDay: daysAgo(0), history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  ctx.forgot('a');
  check('devolve a dose ao estoque', ctx.findMed('a').stock, 11.5);
  check('zera a sequência', ctx.findMed('a').streak, 0);
}

// -- Bug 5 / .ics ------------------------------------------------------------
console.log('\nBug 5 — .ics com dose zero e escape');
{
  const store = {
    luque_meds_data: JSON.stringify([
      { id: 'a', name: "Teste d'Água, 50mg", stock: 10, dose: 0, history: [] }
    ]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  check('dose zero => sem data de fim', ctx.infoOf(ctx.findMed('a')).endDay, null);
  check('dose zero => dias infinitos', ctx.daysLeftOf(ctx.findMed('a')), Infinity);

  const ics = ctx.buildIcs("Comprar Teste d'Água, 50mg", 'linha1\nlinha2', '2026-09-10');
  check('vírgula escapada', ics.includes('SUMMARY:Comprar Teste d\'Água\\, 50mg'), true);
  check('quebra de linha escapada', ics.includes('DESCRIPTION:linha1\\nlinha2'), true);
  check('DTEND exclusivo (dia seguinte)', ics.includes('DTEND;VALUE=DATE:20260911'), true);
  check('tem alarme', ics.includes('BEGIN:VALARM') && ics.includes('TRIGGER:PT9H'), true);
  check('sem "undefined" no arquivo', ics.includes('undefined'), false);
  check('linhas dentro de 75 octetos',
    ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75), true);
}

// -- Bug 6: escape de HTML ---------------------------------------------------
console.log('\nBug 6 — escape de nome');
{
  const ctx = makeContext({});
  check('escapa aspas e tags',
    ctx.escapeHtml(`<img src=x onerror=alert(1)> d'Água "x"`),
    '&lt;img src=x onerror=alert(1)&gt; d&#39;Água &quot;x&quot;');
}

// -- Bug 8: import valida ----------------------------------------------------
console.log('\nBug 8 — normalização do import');
{
  const ctx = makeContext({});
  check('objeto sem nome é rejeitado', ctx.normalizeMed({ foo: 1 }), null);
  check('stock não numérico é rejeitado', ctx.normalizeMed({ name: 'X', stock: 'abc', dose: 1 }), null);
  check('null é rejeitado', ctx.normalizeMed(null), null);
  check('string é rejeitada', ctx.normalizeMed('oi'), null);
  const ok = ctx.normalizeMed({ name: ' Lítio ', stock: '30', dose: '2', unitsPerBox: '30' });
  check('nome é aparado', ok.name, 'Lítio');
  check('números vindos como string funcionam', [ok.stock, ok.dose, ok.unitsPerBox], [30, 2, 30]);
  check('estoque negativo vira 0', ctx.normalizeMed({ name: 'X', stock: -5, dose: 1 }).stock, 0);
}

// -- Agrupamento de compras --------------------------------------------------
console.log('\nCompra agrupada');
{
  const store = {
    luque_meds_data: JSON.stringify([
      { id: 'urgente', name: 'A', stock: 8, dose: 2, history: [] },   // 4 dias
      { id: 'aproveita', name: 'B', stock: 9, dose: 1, history: [] }, // 9 dias
      { id: 'tranquilo', name: 'C', stock: 50, dose: 2, history: [] } // 25 dias
    ]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  const g = ctx.shoppingGroups();
  check('urgente (<=5d)', g.urgent.map(m => m.id), ['urgente']);
  check('aproveite a ida (6-10d)', g.soon.map(m => m.id), ['aproveita']);
  check('tranquilo fica de fora', g.urgent.concat(g.soon).some(m => m.id === 'tranquilo'), false);

  const txt = ctx.shoppingText();
  check('texto traz o urgente', txt.includes('A — acaba em 4 dia(s)'), true);
  check('texto traz a seção de aproveitar', txt.includes('Aproveite a ida:'), true);
}

// -- Histórico ---------------------------------------------------------------
console.log('\nHistórico — coalescência e limite');
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 100, dose: 1, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  const med = ctx.findMed('a');
  ctx.logAction(med, 'Consumo automático', -1);
  ctx.logAction(med, 'Consumo automático', -1);
  check('consumos do mesmo dia viram uma entrada', med.history.length, 1);
  check('entrada agregada soma', med.history[0].change, -2);
  ctx.logAction(med, 'Reposição', 30);
  check('reposição entra separada', med.history.length, 2);

  for (let i = 0; i < 400; i++) ctx.logAction(med, 'Reposição', 1);
  check('histórico limitado a 200', med.history.length, 200);
}

// -- Formatação --------------------------------------------------------------
console.log('\nFormatação de quantidade');
{
  const ctx = makeContext({});
  check('inteiro sem decimal', ctx.fmtQty(12), '12');
  check('meia dose com vírgula', ctx.fmtQty(1.5), '1,5');
  check('zero', ctx.fmtQty(0), '0');
}

// -- Achados da revisao de codigo ------------------------------------------
console.log('\nRevisao: id malicioso vindo de backup');
{
  const ctx = makeContext({});
  const mau = ctx.normalizeMed({ id: 'x" onmouseover="alert(1)', name: 'X', stock: 1, dose: 1 });
  check('id com aspas e descartado', mau.id.includes('"'), false);
  check('id valido e preservado', ctx.normalizeMed({ id: 'abc-123_XY', name: 'X', stock: 1, dose: 1 }).id, 'abc-123_XY');
  check('id vazio ganha um novo', typeof ctx.normalizeMed({ id: '', name: 'X', stock: 1, dose: 1 }).id, 'string');
}

console.log('\nRevisao: ancora corrompida nao pode zerar o estoque');
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 30, dose: 2, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: '2026-09-01T00:00:00.000Z', alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  const guardado = JSON.parse(store.luque_meds_data)[0];
  check('estoque intacto', guardado.stock, 30);
  check('nao virou null', guardado.stock === null, false);
  check('ancora saneada', JSON.parse(store.luque_settings).lastConsumedDay, ctx.dayStr());
}
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 30, dose: 2, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: 'lixo', alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  makeContext(store);
  check('lixo na ancora tambem nao zera', JSON.parse(store.luque_meds_data)[0].stock, 30);
}

console.log('\nRevisao: ordenacao com duas medicacoes sem dose');
{
  const store = {
    luque_meds_data: JSON.stringify([
      { id: 'semdose1', name: 'A', stock: 5, dose: 0, history: [] },
      { id: 'urgente', name: 'B', stock: 2, dose: 2, history: [] },
      { id: 'semdose2', name: 'C', stock: 5, dose: 0, history: [] }
    ]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  makeContext(store);
  const ordem = JSON.parse(store.luque_meds_data).map(m => m.id);
  check('quem tem dose vem primeiro, sem NaN embaralhando', ordem[0], 'urgente');
  check('as duas sem dose ficam no fim', ordem.slice(1).sort(), ['semdose1', 'semdose2']);
}

console.log('\nRevisao: dobra do .ics conta octetos');
{
  const ctx = makeContext({});
  const nome = 'Ácido Acetilsalicílico Tamponado Efervescente Revestido Ação Prolongada 500mg';
  const ics = ctx.buildIcs(`Comprar ${nome}`, `Descrição com acentuação ${nome}`, '2026-09-10');
  const linhas = ics.split('\r\n');
  check('toda linha cabe em 75 octetos',
    linhas.every(l => Buffer.byteLength(l, 'utf8') <= 75), true);
  check('continuacoes comecam com espaco',
    linhas.filter(l => Buffer.byteLength(l, 'utf8') > 70 && !l.includes(':')).every(l => l.startsWith(' ')), true);
  const remontado = linhas.map(l => l.startsWith(' ') ? l.slice(1) : '\n' + l).join('');
  check('desdobrar recupera o nome inteiro', remontado.includes(nome), true);
}
{
  const ctx = makeContext({});
  const ics = ctx.buildIcs('Comprar 💊💊💊 Remédio com emoji bem longo para forçar a dobra da linha', 'x', '2026-09-10');
  check('emoji nao e partido ao meio', ics.includes('\ufffd'), false);
  check('linhas dentro do limite com emoji',
    ics.split('\r\n').every(l => Buffer.byteLength(l, 'utf8') <= 75), true);
}

console.log('\nMeio comprimido: virgula na entrada');
{
  const ctx = makeContext({});
  check('virgula vira decimal', ctx.parseNumberBr('0,5'), 0.5);
  check('ponto continua valendo', ctx.parseNumberBr('0.5'), 0.5);
  check('um quarto de comprimido', ctx.parseNumberBr('0,25'), 0.25);
  check('uma e meia', ctx.parseNumberBr('1,5'), 1.5);
  check('inteiro', ctx.parseNumberBr('2'), 2);
  check('espaco em volta nao atrapalha', ctx.parseNumberBr(' 3 '), 3);

  // A validacao existente depende de NaN para barrar entrada ruim.
  check('vazio e NaN', Number.isNaN(ctx.parseNumberBr('')), true);
  check('texto e NaN', Number.isNaN(ctx.parseNumberBr('abc')), true);
  check('undefined e NaN', Number.isNaN(ctx.parseNumberBr(undefined)), true);
  check('lixo com numero e NaN', Number.isNaN(ctx.parseNumberBr('2 comprimidos')), true);
  check('duas virgulas e NaN', Number.isNaN(ctx.parseNumberBr('1,2,3')), true);

  // Ida e volta com o que a tela mostra.
  check('o que fmtQty exibe volta a ser lido',
    ctx.parseNumberBr(ctx.fmtQty(0.5)), 0.5);
}

console.log('\nMeio comprimido: o calculo inteiro');
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'Meio', stock: 10, dose: 0.5, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  check('10 comprimidos a meio por dia duram 20 dias', ctx.daysLeftOf(ctx.findMed('a')), 20);
  check('dose de 0,5 e exibida com virgula', ctx.fmtQty(0.5), '0,5');
}
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'Meio', stock: 10, dose: 0.5, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(3), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  makeContext(store);
  check('3 dias descontam 1,5 comprimido', JSON.parse(store.luque_meds_data)[0].stock, 8.5);
}
{
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'Meio', stock: 4, dose: 0.5, streak: 3, lastTakenDay: daysAgo(0), history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: null, alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  ctx.forgot('a');
  check('esqueci devolve meia dose', ctx.findMed('a').stock, 4.5);
}

console.log('\nDesfazer o "tomado hoje"');
{
  // Uma sequência viva de 4 dias: o desfazer tem que devolver exatamente isso.
  const store = {
    luque_meds_data: JSON.stringify([{
      id: 'a', name: 'X', stock: 30, dose: 2,
      streak: 4, bestStreak: 9, lastTakenDay: daysAgo(1), history: []
    }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(0), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);

  ctx.toggleTaken('a');
  check('marcou: sequência foi a 5', ctx.findMed('a').streak, 5);
  check('marcou: consta no histórico', ctx.findMed('a').history[0].action, 'Tomei');

  ctx.toggleTaken('a');
  const m = ctx.findMed('a');
  check('desfez: sequência voltou a 4', m.streak, 4);
  check('desfez: último dia voltou a ontem', m.lastTakenDay, daysAgo(1));
  check('desfez: recorde preservado', m.bestStreak, 9);
  check('desfez: saiu do histórico', m.history.length, 0);
  check('desfez: não deixa rastro de estado', m.prevCheck, undefined);
  check('desfez: estoque nunca foi tocado', m.stock, 30);
}
{
  // Marcar pela primeira vez e desfazer: volta a nunca ter sido marcado.
  const store = {
    luque_meds_data: JSON.stringify([{ id: 'a', name: 'X', stock: 30, dose: 2, history: [] }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(0), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  ctx.toggleTaken('a');
  check('recorde subiu para 1', ctx.findMed('a').bestStreak, 1);
  ctx.toggleTaken('a');
  check('desfez: sequência zerada', ctx.findMed('a').streak, 0);
  check('desfez: nunca marcado de novo', ctx.findMed('a').lastTakenDay, null);
  check('desfez: recorde volta a 0', ctx.findMed('a').bestStreak, 0);
}
{
  // O desfazer precisa sobreviver a um recarregamento do app.
  const store = {
    luque_meds_data: JSON.stringify([{
      id: 'a', name: 'X', stock: 30, dose: 2,
      streak: 7, bestStreak: 7, lastTakenDay: daysAgo(1), history: []
    }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(0), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  ctx.toggleTaken('a');

  const ctx2 = makeContext(store);   // simula fechar e abrir o app
  check('estado de desfazer sobreviveu à recarga',
    typeof ctx2.findMed('a').prevCheck, 'object');
  ctx2.toggleTaken('a');
  check('desfaz corretamente após recarregar', ctx2.findMed('a').streak, 7);
  check('e restaura o dia certo', ctx2.findMed('a').lastTakenDay, daysAgo(1));
}
{
  // Registro antigo, sem estado guardado: nao pode quebrar nem inventar.
  const store = {
    luque_meds_data: JSON.stringify([{
      id: 'a', name: 'X', stock: 30, dose: 2,
      streak: 3, bestStreak: 8, lastTakenDay: daysAgo(0), history: []
    }]),
    luque_settings: JSON.stringify({ lastConsumedDay: daysAgo(0), alertDays: 5, groupDays: 10, deviceId: 'd' })
  };
  const ctx = makeContext(store);
  check('comeca marcado', ctx.takenToday(ctx.findMed('a')), true);
  ctx.toggleTaken('a');
  const m = ctx.findMed('a');
  check('sem estado guardado, desmarca mesmo assim', ctx.takenToday(m), false);
  check('sequência recua um dia', m.streak, 2);
  check('recorde nao encolhe por um desfazer', m.bestStreak, 8);
}

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
