// Renderiza o app de verdade num DOM (jsdom) e clica nos botoes,
// para pegar quebras de ligacao entre HTML e JS que o teste de logica nao ve.

import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const ROOT = new URL('..', import.meta.url).pathname;
const html = fs.readFileSync(`${ROOT}/index.html`, 'utf8');

const hoje = new Date();
const diasAtras = n => {
  const d = new Date(hoje);
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const dom = new JSDOM(html, {
  url: 'https://exemplo.test/',
  runScripts: 'outside-only',
  pretendToBeVisual: true
});
const { window } = dom;

// Estado inicial: um item urgente com nome hostil, um para aproveitar a ida,
// e um tranquilo.
window.localStorage.setItem('luque_meds_data', JSON.stringify([
  { id: 'a', name: `Lítio d'Água <img src=x onerror=alert(1)>`, stock: 8, dose: 2, history: [] },
  { id: 'b', name: 'Mirtazapina', stock: 9, dose: 1, unitsPerBox: 30, history: [] },
  { id: 'c', name: 'Juneve 70 mg', stock: 60, dose: 2, history: [] }
]));
window.localStorage.setItem('luque_settings', JSON.stringify({
  lastConsumedDay: diasAtras(2), alertDays: 5, groupDays: 10, deviceId: 'dev'
}));

// Coisas que o jsdom nao tem.
window.LUQUE_CONFIG = { pushEndpoint: '', vapidPublicKey: '', appSecret: '' };
window.Chart = undefined;
window.confirm = () => true;
window.URL.createObjectURL = () => 'blob:fake';
window.URL.revokeObjectURL = () => {};
const baixados = [];
window.HTMLAnchorElement.prototype.click = function () { baixados.push(this.download); };

window.eval(fs.readFileSync(`${ROOT}/app.js`, 'utf8'));

const doc = window.document;
const $ = sel => doc.querySelector(sel);
const $$ = sel => [...doc.querySelectorAll(sel)];

let pass = 0, fail = 0;
const check = (nome, real, esperado) => {
  const a = JSON.stringify(real), e = JSON.stringify(esperado);
  if (a === e) { pass++; console.log(`  ok   ${nome}`); }
  else { fail++; console.log(`  FALHA ${nome}\n         esperado ${e}\n         veio     ${a}`); }
};

console.log('\nRenderizacao inicial');
check('tres cards na tela', $$('.med-card').length, 3);
check('urgente vem primeiro', $$('.med-card')[0].classList.contains('status-danger'), true);
check('o folgado vem por ultimo', $$('.med-card')[2].classList.contains('status-ok'), true);
check('painel de compras visivel', $('#buyPanel').hidden, false);
check('painel lista o urgente', $('#buyPanel').textContent.includes("Lítio d'Água"), true);
check('painel sugere aproveitar a ida', $('#buyPanel').textContent.includes('Mirtazapina'), true);
check('estado vazio escondido', $('#emptyState').hidden, true);
check('barra do dia visivel', $('#todayBar').hidden, false);
check('nenhum tomado ainda', $('#todayBar').textContent.includes('0 de 3'), true);

console.log('\nEscape do nome (bug 6)');
check('nao injetou a tag img', $$('.med-card img').length, 0);
check('nome aparece como texto', $$('.med-name')[0].textContent.includes('<img'), true);

console.log('\nConsumo aplicado na abertura (bug 3)');
{
  const guardado = JSON.parse(window.localStorage.getItem('luque_meds_data'));
  const litio = guardado.find(m => m.id === 'a');
  check('2 dias x dose 2 descontados de 8', litio.stock, 4);
  const cfg = JSON.parse(window.localStorage.getItem('luque_settings'));
  check('ancora avancou', cfg.lastConsumedDay, diasAtras(0));
}

console.log('\nClique em "Tomei hoje"');
{
  const antes = JSON.parse(window.localStorage.getItem('luque_meds_data')).find(m => m.id === 'a').stock;
  $$('.med-card')[0].querySelector('[data-act="take"]').click();
  const depois = JSON.parse(window.localStorage.getItem('luque_meds_data')).find(m => m.id === 'a');
  check('estoque intocado', depois.stock, antes);
  check('sequencia comecou', depois.streak, 1);
  check('barra do dia atualizou', $('#todayBar').textContent.includes('1 de 3'), true);
  check('botao virou "Tomado hoje"',
    $$('.med-card').find(c => c.textContent.includes("Lítio d'Água")).textContent.includes('Tomado hoje'), true);
}

console.log('\nClique em "Esqueci"');
{
  const antes = JSON.parse(window.localStorage.getItem('luque_meds_data')).find(m => m.id === 'a').stock;
  $$('.med-card').find(c => c.textContent.includes("Lítio d'Água"))
    .querySelector('[data-act="forgot"]').click();
  const depois = JSON.parse(window.localStorage.getItem('luque_meds_data')).find(m => m.id === 'a');
  check('devolveu a dose', depois.stock, antes + 2);
  check('zerou a sequencia', depois.streak, 0);
}

console.log('\nReposicao por caixa');
{
  const card = $$('.med-card').find(c => c.textContent.includes('Mirtazapina'));
  card.querySelector('[data-act="refill"]').click();
  check('modal abriu', $('#refillModal').classList.contains('open'), true);
  check('campo de caixas aparece (tem unitsPerBox)', $('#refillBoxWrap').hidden, false);
  check('avisa o tamanho da caixa', $('#refillBoxHint').textContent, 'Cada caixa tem 30 unidades.');

  $('#refillBoxes').value = '2';
  $('#refillBoxes').dispatchEvent(new window.Event('input'));
  check('previa calcula 60 unidades', $('#refillPreview').textContent.includes('+60 unidades'), true);

  $('#btnConfirmRefill').click();
  const b = JSON.parse(window.localStorage.getItem('luque_meds_data')).find(m => m.id === 'b');
  check('2 caixas de 30 entraram no estoque', b.stock, 7 + 60);
  check('modal fechou', $('#refillModal').classList.contains('open'), false);
}

console.log('\nEdicao usa id, nao indice (bug 7)');
{
  // Depois da reposicao a lista foi reordenada; o card da Mirtazapina mudou de posicao.
  const card = $$('.med-card').find(c => c.textContent.includes('Mirtazapina'));
  card.querySelector('[data-act="edit"]').click();
  check('carregou a medicacao certa', $('#medName').value, 'Mirtazapina');
  $('#medName').value = 'Mirtazapina 30 mg';
  $('#btnSaveMed').click();
  const nomes = JSON.parse(window.localStorage.getItem('luque_meds_data')).map(m => m.name);
  check('renomeou a certa', nomes.includes('Mirtazapina 30 mg'), true);
  check('nao mexeu nas outras', nomes.includes('Juneve 70 mg'), true);
}

console.log('\nHistorico');
{
  const card = $$('.med-card').find(c => c.textContent.includes("Lítio d'Água"));
  card.querySelector('[data-act="history"]').click();
  check('modal de historico abriu', $('#historyModal').classList.contains('open'), true);
  check('titulo tem o nome', $('#histTitle').textContent.includes("Lítio d'Água"), true);
  const txt = $('#historyList').textContent;
  check('registrou o consumo automatico', txt.includes('Consumo automático'), true);
  check('registrou o check-in', txt.includes('Tomei'), true);
  check('registrou o esqueci', txt.includes('Esqueci de tomar'), true);
  $('[data-close="historyModal"]').click();
  check('modal fechou', $('#historyModal').classList.contains('open'), false);
}

console.log('\nLista de compras e .ics');
{
  $('#btnOpenShop').click();
  check('modal de compras abriu', $('#shopModal').classList.contains('open'), true);
  check('secao urgente presente', $('#shopContent').textContent.includes('Urgente'), true);
  $('#btnShopIcs').click();
  check('baixou o .ics consolidado', baixados.at(-1), 'lista-de-compras-luquestoque.ics');
  $('[data-close="shopModal"]').click();
}

console.log('\nPreferencias');
{
  $('#btnSettings').click();
  check('preencheu o prazo de aviso', $('#setAlert').value, '5');
  check('push aparece como nao configurado',
    $('#pushArea').textContent.includes('não configurado'), true);
  $('#setAlert').value = '10';
  $('#setGroup').value = '20';
  $('#btnSaveSettings').click();
  const cfg = JSON.parse(window.localStorage.getItem('luque_settings'));
  check('salvou os prazos', [cfg.alertDays, cfg.groupDays], [10, 20]);
}

console.log('\nBackup');
{
  $('#btnExport').click();
  check('baixou o backup', /^backup-luquestoque-\d{4}-\d{2}-\d{2}\.json$/.test(baixados.at(-1)), true);
}

console.log('\nLista vazia');
{
  const card = $$('.med-card')[0];
  card.querySelector('[data-act="edit"]').click();
  $('#btnDeleteMed').click();
  $$('.med-card').forEach(() => {
    const c = $$('.med-card')[0];
    if (c) { c.querySelector('[data-act="edit"]').click(); $('#btnDeleteMed').click(); }
  });
  check('nenhum card', $$('.med-card').length, 0);
  check('estado vazio aparece', $('#emptyState').hidden, false);
  check('grafico some', $('#chartSection').hidden, true);
  check('barra do dia some', $('#todayBar').hidden, true);
  check('painel de compras some', $('#buyPanel').hidden, true);
}

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
