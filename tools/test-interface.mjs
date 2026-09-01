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

console.log('\nRedesign: hierarquia e anti-padroes');
{
  // Recria um estado conhecido para inspecionar a marcacao dos cards.
  // app.js roda em 'use strict', entao suas funcoes ficam no escopo do eval e
  // nao no window. Para partir de outro estado, sobe uma instancia limpa.
  const dom2 = new JSDOM(html, { url: 'https://exemplo.test/', runScripts: 'outside-only' });
  const w2 = dom2.window;
  w2.localStorage.setItem('luque_meds_data', JSON.stringify([
    { id: 'urg', name: 'Litio', stock: 8, dose: 2, streak: 5, lastTakenDay: diasAtras(1), history: [] },
    { id: 'ok2', name: 'Juneve', stock: 60, dose: 2, history: [] }
  ]));
  w2.localStorage.setItem('luque_settings', JSON.stringify({
    lastConsumedDay: diasAtras(0), alertDays: 5, groupDays: 10, deviceId: 'dev'
  }));
  w2.LUQUE_CONFIG = { pushEndpoint: '', vapidPublicKey: '', appSecret: '' };
  w2.eval(fs.readFileSync(`${ROOT}/app.js`, 'utf8'));

  const all = [...w2.document.querySelectorAll('.med-card')];
  const card = all.find(c => c.textContent.includes('Litio'));
  check('o numero grande e dias, nao unidades', card.querySelector('.med-days').textContent.trim(), '4 dias');
  check('unidades continuam visiveis', card.querySelector('.med-stock').textContent.trim(), '8 un.');
  check('status tem rotulo em texto, nao so cor',
    card.querySelector('.tag').textContent.trim(), 'Acabando');
  check('sequencia aparece como numero sobrio',
    card.querySelector('.chip').textContent.trim(), '5 dias seguidos');
  check('dose diaria visivel', card.querySelector('.med-details').textContent.includes('2/dia'), true);

  const ok = all.find(c => c.textContent.includes('Juneve'));
  check('quem esta tranquilo nao ganha rotulo de status', ok.querySelector('.tag'), null);
  check('quem tem 1 dia de sequencia nao ganha chip', ok.querySelector('.chip'), null);

  check('acoes primarias sao duas', card.querySelectorAll('.actions .btn-action').length, 2);
  check('acoes secundarias sao quatro', card.querySelectorAll('.actions-more .btn-minor').length, 4);
  check('nenhum botao so com icone',
    [...card.querySelectorAll('button')].every(b => b.textContent.trim().length > 2), true);

  const css = fs.readFileSync(`${ROOT}/styles.css`, 'utf8');
  check('sem tarja lateral no CSS', /border-left:\s*[2-9]/.test(css), false);
  check('sem gradiente em texto', css.includes('background-clip: text'), false);
  check('sem animacao de propriedade de layout', /transition:\s*width/.test(css), false);
  check('respeita movimento reduzido', css.includes('prefers-reduced-motion'), true);
  check('tem indicador de foco', css.includes(':focus-visible'), true);
}

console.log('\nconfig.js nao pode carregar segredo');
{
  const cfg = fs.readFileSync(`${ROOT}/config.js`, 'utf8');
  check('sem campo appSecret', /appSecret/i.test(cfg), false);
  check('sem X-App-Secret no cliente',
    fs.readFileSync(`${ROOT}/app.js`, 'utf8').includes('X-App-Secret'), false);
  check('endpoint preenchido', /pushEndpoint:\s*'https:\/\//.test(cfg), true);
  check('chave publica preenchida', /vapidPublicKey:\s*'B[\w-]{20,}'/.test(cfg), true);
}

console.log('\nDesfazer pelo botao, na tela');
{
  const dom3 = new JSDOM(html, { url: 'https://exemplo.test/', runScripts: 'outside-only' });
  const w3 = dom3.window;
  w3.localStorage.setItem('luque_meds_data', JSON.stringify([
    { id: 'x', name: 'Litio', stock: 30, dose: 2, streak: 4, bestStreak: 6, lastTakenDay: diasAtras(1), history: [] }
  ]));
  w3.localStorage.setItem('luque_settings', JSON.stringify({
    lastConsumedDay: diasAtras(0), alertDays: 5, groupDays: 10, deviceId: 'dev'
  }));
  w3.LUQUE_CONFIG = { pushEndpoint: '', vapidPublicKey: '' };
  w3.eval(fs.readFileSync(`${ROOT}/app.js`, 'utf8'));
  const d3 = w3.document;
  const botao = () => d3.querySelector('[data-act="take"]');

  check('comeca como "Tomei hoje"', botao().textContent.trim(), 'Tomei hoje');
  check('aria-pressed comeca false', botao().getAttribute('aria-pressed'), 'false');

  botao().click();
  check('vira "Tomado hoje · desfazer"', botao().textContent.trim(), 'Tomado hoje · desfazer');
  check('aria-pressed vira true', botao().getAttribute('aria-pressed'), 'true');
  check('convida a desmarcar', botao().getAttribute('title'), 'Toque para desmarcar');
  check('barra do dia contou', d3.querySelector('#todayBar').textContent.includes('1 de 1'), true);

  botao().click();
  check('volta a "Tomei hoje"', botao().textContent.trim(), 'Tomei hoje');
  check('barra do dia descontou', d3.querySelector('#todayBar').textContent.includes('0 de 1'), true);
  const salvo = JSON.parse(w3.localStorage.getItem('luque_meds_data'))[0];
  check('gravou a sequencia revertida', salvo.streak, 4);
  check('gravou o dia revertido', salvo.lastTakenDay, diasAtras(1));
}

console.log('\nVirgula na dose, pelo formulario');
{
  const dom4 = new JSDOM(html, { url: 'https://exemplo.test/', runScripts: 'outside-only' });
  const w4 = dom4.window;
  w4.localStorage.setItem('luque_meds_data', '[]');
  w4.LUQUE_CONFIG = { pushEndpoint: '', vapidPublicKey: '' };
  w4.eval(fs.readFileSync(`${ROOT}/app.js`, 'utf8'));
  const d4 = w4.document;

  check('campo da dose aceita texto', d4.querySelector('#medDose').getAttribute('type'), 'text');
  check('mas abre o teclado decimal', d4.querySelector('#medDose').getAttribute('inputmode'), 'decimal');

  d4.querySelector('#medName').value = 'Meio comprimido';
  d4.querySelector('#medStock').value = '10';
  d4.querySelector('#medDose').value = '0,5';
  d4.querySelector('#btnSaveMed').click();

  const meds = JSON.parse(w4.localStorage.getItem('luque_meds_data'));
  check('salvou com virgula', meds.length, 1);
  check('dose virou 0.5', meds[0].dose, 0.5);
  check('mostra 20 dias no card',
    d4.querySelector('.med-days').textContent.trim(), '20 dias');
  check('mostra a dose com virgula',
    d4.querySelector('.med-details').textContent.includes('0,5/dia'), true);
}

console.log('\nTema: paridade de tokens entre os dois blocos');
{
  const css = fs.readFileSync(`${ROOT}/styles.css`, 'utf8');
  const bloco = (abre) => {
    const i = css.indexOf(abre);
    return css.slice(i, css.indexOf('\n}', i));
  };
  const tokensDe = (txt) => new Set([...txt.matchAll(/^\s*(--[\w-]+):/gm)].map(m => m[1]));

  const padrao = tokensDe(bloco(':root {'));
  const pedra = tokensDe(bloco(':root[data-theme="pedra"] {'));

  // Tokens que nao mudam com o tema: espaco, raio, camada, tempo, alvo.
  const invariantes = t => /^--(s\d|r-|z-|ease|fast|base|alvo)/.test(t);
  const deCor = [...padrao].filter(t => !invariantes(t));

  const faltando = deCor.filter(t => !pedra.has(t));
  check('todo token de cor tem contraparte no tema pedra', faltando, []);
  check('o tema pedra nao inventa token solto',
    [...pedra].filter(t => !padrao.has(t)), []);
}

console.log('\nTema: troca, persistencia e validacao');
{
  const boot = (settings) => {
    const d = new JSDOM(html, { url: 'https://exemplo.test/', runScripts: 'outside-only' });
    const w = d.window;
    w.localStorage.setItem('luque_meds_data', JSON.stringify([
      { id: 'a', name: 'Litio', stock: 8, dose: 2, history: [] }
    ]));
    if (settings) w.localStorage.setItem('luque_settings', JSON.stringify(settings));
    w.LUQUE_CONFIG = { pushEndpoint: '', vapidPublicKey: '' };
    w.eval(fs.readFileSync(`${ROOT}/app.js`, 'utf8'));
    return w;
  };

  const w = boot({ lastConsumedDay: diasAtras(0), alertDays: 5, groupDays: 10, deviceId: 'd' });
  const root = () => w.document.documentElement.getAttribute('data-theme');
  const meta = () => w.document.querySelector('meta[name="theme-color"]').getAttribute('content');
  const pick = t => w.document.querySelector(`[data-theme-pick="${t}"]`);

  check('comeca no tema padrao, sem atributo', root(), null);
  check('botao do tema padrao marcado', pick('neon').getAttribute('aria-pressed'), 'true');

  pick('pedra').click();
  check('troca aplica o atributo', root(), 'pedra');
  check('barra de status acompanha', meta(), '#2a2a2a');
  check('marcacao dos botoes inverte', pick('pedra').getAttribute('aria-pressed'), 'true');
  check('gravou a escolha', JSON.parse(w.localStorage.getItem('luque_settings')).theme, 'pedra');

  pick('neon').click();
  check('volta para o padrao', root(), null);
  check('gravou a volta', JSON.parse(w.localStorage.getItem('luque_settings')).theme, 'neon');

  // Persistencia entre sessoes
  const w2 = boot({ lastConsumedDay: diasAtras(0), alertDays: 5, groupDays: 10, deviceId: 'd', theme: 'pedra' });
  check('tema salvo sobrevive a recarga',
    w2.document.documentElement.getAttribute('data-theme'), 'pedra');

  // Valor invalido nao pode deixar o app num tema inexistente
  const w3 = boot({ lastConsumedDay: diasAtras(0), alertDays: 5, groupDays: 10, deviceId: 'd', theme: 'marmore' });
  check('tema desconhecido cai no padrao',
    w3.document.documentElement.getAttribute('data-theme'), null);
  check('e e corrigido no armazenamento',
    JSON.parse(w3.localStorage.getItem('luque_settings')).theme, 'neon');
}

console.log('\nTema: entalhe e ativos');
{
  const d = new JSDOM(html, { url: 'https://exemplo.test/', runScripts: 'outside-only' });
  const w = d.window;
  w.localStorage.setItem('luque_meds_data', JSON.stringify([
    { id: 'a', name: 'Litio', stock: 8, dose: 2, history: [] }
  ]));
  w.localStorage.setItem('luque_settings', JSON.stringify({
    lastConsumedDay: diasAtras(0), alertDays: 5, groupDays: 10, deviceId: 'd', theme: 'pedra'
  }));
  w.LUQUE_CONFIG = { pushEndpoint: '', vapidPublicKey: '' };
  w.eval(fs.readFileSync(`${ROOT}/app.js`, 'utf8'));

  const card = w.document.querySelector('.med-card');
  check('nome da medicacao e inscricao', card.querySelector('.med-name').classList.contains('carved'), true);
  check('numero de dias e inscricao', card.querySelector('.med-days').classList.contains('carved'), true);
  check('a marca e inscricao', w.document.querySelector('h1').classList.contains('carved'), true);

  // O script anti-piscada precisa rodar antes da folha de estilo.
  const posScript = html.indexOf("data-theme', 'pedra'");
  const posCss = html.indexOf('href="styles.css"');
  check('tema e aplicado antes do CSS carregar', posScript < posCss, true);

  // Ativos existem e estao no cache do service worker.
  const sw = fs.readFileSync(`${ROOT}/sw.js`, 'utf8');
  for (const a of ['img/ardosia.webp', 'fonts/cinzel-400.woff2', 'fonts/cinzel-700.woff2']) {
    check(`${a} existe`, fs.existsSync(`${ROOT}/${a}`), true);
    check(`${a} entra no cache offline`, sw.includes(a), true);
  }
  check('licenca da fonte versionada', fs.existsSync(`${ROOT}/fonts/OFL.txt`), true);
}

console.log('\nMinio so onde a norma permite');
{
  const css = fs.readFileSync(`${ROOT}/styles.css`, 'utf8');

  // --crit passa em 3:1, nao em 4.5:1. Entao ele so pode pintar texto grande,
  // borda e tinta de fundo. Qualquer `color: var(--crit)` fora do numero de
  // dias e um texto que ficou abaixo do minimo — foi o que aconteceu com o
  // "4d" do painel de compras.
  const pintaTexto = [...css.matchAll(/([^{}]+)\{([^}]*color:\s*var\(--crit\)[^}]*)\}/g)]
    .map(m => m[1].trim().split('\n').pop().trim())
    .filter(sel => !/border-color/.test(sel));

  const permitido = sel => /med-days/.test(sel);
  check('nenhum texto miudo pintado com --crit',
    pintaTexto.filter(sel => !permitido(sel)), []);
  check('o numero de dias usa --crit', pintaTexto.some(permitido), true);

  // O acento nao pode voltar a ser o minio: foi isso que deixou o app laranja.
  const blocoPedra = css.slice(css.indexOf(':root[data-theme="pedra"] {'));
  const corpo = blocoPedra.slice(0, blocoPedra.indexOf('\n}'));
  const crit = corpo.match(/--crit:\s*oklch\(([^)]+)\)/)[1];
  const accent = corpo.match(/--accent:\s*oklch\(([^)]+)\)/)[1];
  check('acento e distinto do minio', accent !== crit, true);
  check('acento e calcario claro, nao pigmento',
    Number(accent.split(/\s+/)[0]) > 0.8, true);
}

console.log('\nVersao visivel e sincronizada');
{
  const app = fs.readFileSync(`${ROOT}/app.js`, 'utf8');
  const sw = fs.readFileSync(`${ROOT}/sw.js`, 'utf8');

  const versaoApp = app.match(/APP_VERSION = '([^']+)'/)[1];
  const versaoSw = sw.match(/CACHE_NAME = 'luque-estoque-(v\d+)'/)[1];

  // Se as duas divergirem, o numero mostrado no aparelho passa a mentir — e
  // era justamente por nao ter como olhar a versao que ficou dificil saber se
  // o telefone estava atualizado.
  check('versao do app bate com a do cache', versaoApp, versaoSw);
  check('a tela mostra a versao', html.includes('id="appVersion"'), true);
  check('existe botao de buscar atualizacao', html.includes('id="btnUpdate"'), true);
}

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail === 0 ? 0 : 1);
