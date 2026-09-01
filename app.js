'use strict';

// ---------------------------------------------------------------------------
// Armazenamento
// ---------------------------------------------------------------------------

// Sobe junto com o CACHE_NAME do sw.js; tools/test-interface.mjs reprova se
// os dois saírem de sincronia. Fica visível em Preferências para dar como
// saber, olhando o aparelho, se a versão que está rodando é a publicada.
const APP_VERSION = 'v7';

const KEY_MEDS = 'luque_meds_data';
const KEY_SETTINGS = 'luque_settings';
const KEY_LEGACY_CHECK = 'luque_lastCheck'; // formato antigo: timestamp em ms

const DEFAULT_SETTINGS = {
  lastConsumedDay: null,
  alertDays: 5,
  groupDays: 10,
  pushEnabled: false,
  deviceId: null,
  theme: 'neon'
};

const TEMAS = ['neon', 'pedra'];

let meds = [];
let settings = { ...DEFAULT_SETTINGS };
let chart = null;

// Guarda o alvo dos modais de reposição / edição. Usamos o id da medicação,
// nunca o índice: a lista é reordenada a cada gravação.
let editingId = null;
let refillingId = null;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** Dia local no formato YYYY-MM-DD. */
function dayStr(date) {
  const d = date || new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Converte YYYY-MM-DD num número de dias absoluto.
 * Passa por Date.UTC de propósito: aritmética com datas locais erra em dias de
 * mudança de horário, que têm 23 ou 25 horas.
 */
function dayNumber(str) {
  const [y, m, d] = str.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function daysBetween(fromStr, toStr) {
  return dayNumber(toStr) - dayNumber(fromStr);
}

function addDays(baseStr, n) {
  // Meio-dia evita que o horário de verão empurre a data para o dia anterior.
  const [y, m, d] = baseStr.split('-').map(Number);
  const date = new Date(y, m - 1, d, 12, 0, 0);
  date.setDate(date.getDate() + n);
  return dayStr(date);
}

/**
 * Le numero digitado aceitando virgula ou ponto como separador decimal.
 * O teclado do iPhone em portugues oferece virgula, e <input type="number">
 * descartava esse valor em silencio: .value voltava vazio e a validacao
 * acusava campo em branco num campo que parecia preenchido. O app ja exibia
 * quantidade com virgula em fmtQty, entao recusa-la na entrada era incoerente.
 */
function parseNumberBr(text) {
  const raw = String(text ?? '').trim().replace(',', '.');
  if (!/^-?\d*\.?\d+$/.test(raw)) return NaN;
  return parseFloat(raw);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

/** Mostra 12 em vez de 12,0 — mas preserva as meias doses. */
function fmtQty(n) {
  const v = round2(Number(n) || 0);
  return (Number.isInteger(v) ? String(v) : v.toFixed(1)).replace('.', ',');
}

function fmtDayBr(ymd) {
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.remove('show'), 3200);
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// Modelo
// ---------------------------------------------------------------------------

/** Aceita registros do formato antigo e devolve sempre a forma completa. */
function normalizeMed(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const stock = Number(raw.stock);
  const dose = Number(raw.dose);
  if (!name || !Number.isFinite(stock) || !Number.isFinite(dose)) return null;

  const box = Number(raw.unitsPerBox);

  // O id vai cru para dentro de data-id no HTML dos cards. Um backup de origem
  // desconhecida pode trazer id com aspas e escapar do atributo, entao aqui
  // so passa o formato que a gente mesmo gera.
  const safeId = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id);

  return {
    id: safeId ? raw.id : uid(),
    name,
    stock: Math.max(0, round2(stock)),
    dose: Math.max(0, round2(dose)),
    unitsPerBox: Number.isFinite(box) && box > 0 ? Math.round(box) : null,
    lastTakenDay: typeof raw.lastTakenDay === 'string' ? raw.lastTakenDay : null,
    streak: Number.isFinite(Number(raw.streak)) ? Number(raw.streak) : 0,
    bestStreak: Number.isFinite(Number(raw.bestStreak)) ? Number(raw.bestStreak) : 0,
    history: Array.isArray(raw.history) ? raw.history.slice(0, 200) : [],
    // Estado anterior ao check-in de hoje, usado para desfazer com exatidao.
    // Precisa sobreviver ao normalize, senao some na proxima carga.
    prevCheck: normalizePrevCheck(raw.prevCheck)
  };
}

function normalizePrevCheck(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const streak = Number(raw.streak);
  const best = Number(raw.bestStreak);
  if (!Number.isFinite(streak) || !Number.isFinite(best)) return undefined;
  return {
    lastTakenDay: isDayStr(raw.lastTakenDay) ? raw.lastTakenDay : null,
    streak,
    bestStreak: best
  };
}

function isDayStr(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function normalizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.alertDays = Math.min(60, Math.max(1, Number(s.alertDays) || 5));
  s.groupDays = Math.min(120, Math.max(s.alertDays, Number(s.groupDays) || 10));
  // Sem isso, um valor fora do formato faz dayNumber devolver NaN e o desconto
  // diario zerar todos os estoques de uma vez, em silencio.
  if (!isDayStr(s.lastConsumedDay)) s.lastConsumedDay = null;
  if (!TEMAS.includes(s.theme)) s.theme = 'neon';
  if (!s.deviceId) s.deviceId = uid();
  return s;
}

function load() {
  let rawMeds = [];
  try {
    rawMeds = JSON.parse(localStorage.getItem(KEY_MEDS)) || [];
  } catch (e) {
    rawMeds = [];
  }
  meds = (Array.isArray(rawMeds) ? rawMeds : []).map(normalizeMed).filter(Boolean);

  let rawSettings = null;
  try {
    rawSettings = JSON.parse(localStorage.getItem(KEY_SETTINGS));
  } catch (e) {
    rawSettings = null;
  }
  settings = normalizeSettings(rawSettings);

  if (!settings.lastConsumedDay) {
    // Migração do formato antigo: luque_lastCheck era um timestamp em ms.
    const legacy = localStorage.getItem(KEY_LEGACY_CHECK);
    const ts = legacy ? parseInt(legacy, 10) : NaN;
    const migrated = Number.isFinite(ts) ? dayStr(new Date(ts)) : null;
    settings.lastConsumedDay = isDayStr(migrated) ? migrated : dayStr();
  }
}

/** Chave de ordenação finita: Infinity - Infinity daria NaN e embaralharia a lista. */
function urgencyKey(med) {
  const d = daysLeftOf(med);
  return Number.isFinite(d) ? d : Number.MAX_SAFE_INTEGER;
}

function save() {
  // Ordena por urgência real (dias restantes), não pela quantidade absoluta:
  // 30 comprimidos a 3/dia acabam antes de 20 comprimidos a 1/dia.
  meds.sort((a, b) => urgencyKey(a) - urgencyKey(b));
  localStorage.setItem(KEY_MEDS, JSON.stringify(meds));
  localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings));
  render();
  schedulePushSync();
}

function findMed(id) {
  return meds.find(m => m.id === id) || null;
}

function logAction(med, action, change) {
  if (!med.history) med.history = [];

  const entry = {
    day: dayStr(),
    date: new Date().toLocaleDateString('pt-BR'),
    action,
    change: round2(change),
    final: round2(med.stock)
  };

  // Consumos automáticos seguidos viram uma entrada só, senão as reposições e
  // edições — que são o que interessa olhar — somem do histórico em dias.
  const prev = med.history[0];
  if (prev && prev.action === action && action === 'Consumo automático' && prev.day === entry.day) {
    prev.change = round2(prev.change + entry.change);
    prev.final = entry.final;
    return;
  }

  med.history.unshift(entry);
  if (med.history.length > 200) med.history.length = 200;
}

// ---------------------------------------------------------------------------
// Consumo diário
// ---------------------------------------------------------------------------

function daysLeftOf(med) {
  if (!(med.dose > 0)) return Infinity;
  return Math.floor(med.stock / med.dose);
}

function infoOf(med) {
  const daysLeft = daysLeftOf(med);
  if (!Number.isFinite(daysLeft)) {
    return { daysLeft: Infinity, endDay: null, endLabel: '—' };
  }
  const endDay = addDays(dayStr(), daysLeft);
  return { daysLeft, endDay, endLabel: fmtDayBr(endDay) };
}

/**
 * Desconta os dias inteiros já transcorridos desde a última vez que contamos.
 * A âncora é uma data de calendário, e avança SEMPRE — inclusive quando nada
 * foi descontado. Ancorar em timestamp e só avançar quando havia estoque era
 * o que fazia a conta derivar.
 */
function applyDailyConsumption() {
  const today = dayStr();
  const missed = daysBetween(settings.lastConsumedDay, today);

  // Negado de proposito: pega tambem NaN, que passaria por `missed <= 0` e por
  // `missed < 0` e acabaria zerando todo o estoque.
  if (!(missed > 0)) {
    // Relogio do aparelho voltou no tempo, ou a ancora veio corrompida.
    if (!(missed === 0)) settings.lastConsumedDay = today;
    return 0;
  }

  let touched = 0;
  meds.forEach(med => {
    if (med.dose > 0 && med.stock > 0) {
      const before = med.stock;
      med.stock = Math.max(0, round2(med.stock - med.dose * missed));
      if (med.stock !== before) {
        logAction(med, 'Consumo automático', med.stock - before);
        touched++;
      }
    }
  });

  settings.lastConsumedDay = today;
  return touched > 0 ? missed : 0;
}

// ---------------------------------------------------------------------------
// Hábito
// ---------------------------------------------------------------------------

function takenToday(med) {
  return med.lastTakenDay === dayStr();
}

/** A sequência só continua viva se o último check-in foi hoje ou ontem. */
function currentStreak(med) {
  if (!med.lastTakenDay) return 0;
  const gap = daysBetween(med.lastTakenDay, dayStr());
  return gap <= 1 ? med.streak : 0;
}

/**
 * Alterna o check-in do dia. Marcar por engano e nao conseguir voltar atras e
 * pior do que nao ter o botao: o numero de dias seguidos deixa de ser
 * verdadeiro e o app passa a mentir para o usuario.
 *
 * Para desfazer com exatidao, o estado anterior e guardado no proprio registro
 * no momento da marcacao. Recalcular a sequencia de tras para frente seria
 * chute: nao da para saber, so olhando o numero, se ele veio de uma sequencia
 * viva ou de um recomeco.
 */
function toggleTaken(id) {
  const med = findMed(id);
  if (!med) return;

  if (takenToday(med)) {
    undoCheckIn(med);
  } else {
    doCheckIn(med);
  }
}

function doCheckIn(med) {
  const today = dayStr();

  med.prevCheck = {
    lastTakenDay: med.lastTakenDay,
    streak: med.streak,
    bestStreak: med.bestStreak
  };

  const gap = med.lastTakenDay ? daysBetween(med.lastTakenDay, today) : null;
  med.streak = gap === 1 ? med.streak + 1 : 1;
  med.bestStreak = Math.max(med.bestStreak, med.streak);
  med.lastTakenDay = today;

  // De propósito não mexe no estoque: o desconto diário já cobre este dia.
  logAction(med, 'Tomei', 0);
  save();

  toast(med.streak > 1
    ? `${med.name} marcado. ${med.streak} dias seguidos.`
    : `${med.name} marcado.`);
}

function undoCheckIn(med) {
  const snap = med.prevCheck;

  if (snap) {
    med.lastTakenDay = snap.lastTakenDay;
    med.streak = snap.streak;
    med.bestStreak = snap.bestStreak;
  } else {
    // Registro anterior a este recurso, ou vindo de backup antigo: nao ha
    // estado guardado. Volta o que da para afirmar com seguranca e mantem o
    // recorde, que e historico e nao deve encolher por um desfazer.
    med.streak = Math.max(0, med.streak - 1);
    med.lastTakenDay = med.streak > 0 ? addDays(dayStr(), -1) : null;
  }
  delete med.prevCheck;

  // Tira do historico o registro que acabou de ser criado, em vez de anotar um
  // desfazer: um toque errado nao e um evento que valha a pena guardar.
  const first = med.history && med.history[0];
  if (first && first.action === 'Tomei' && first.day === dayStr()) {
    med.history.shift();
  }

  save();
  toast(`${med.name} desmarcado.`);
}

function forgot(id) {
  const med = findMed(id);
  if (!med) return;

  med.stock = round2(med.stock + med.dose);
  med.streak = 0;
  logAction(med, 'Esqueci de tomar', med.dose);
  save();
  toast(`Estoque de ${med.name} corrigido (+${fmtQty(med.dose)}).`);
}

// ---------------------------------------------------------------------------
// Tema
// ---------------------------------------------------------------------------

const THEME_COLOR = { neon: '#050505', pedra: '#2a2a2a' };

/**
 * O atributo no <html> e o unico interruptor: todo o resto do tema sai da
 * redefinicao dos tokens no CSS. O script no <head> ja aplicou o tema salvo
 * antes da primeira pintura; esta funcao cobre a troca em tempo de uso.
 */
function applyTheme() {
  const tema = settings.theme;
  const root = document.documentElement;

  if (tema === 'neon') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', tema);

  // A barra de status do iOS acompanha.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLOR[tema] || THEME_COLOR.neon);

  document.querySelectorAll('[data-theme-pick]').forEach(btn => {
    const escolhido = btn.dataset.themePick === tema;
    btn.classList.toggle('is-active', escolhido);
    btn.setAttribute('aria-pressed', String(escolhido));
  });
}

function setTheme(tema) {
  if (!TEMAS.includes(tema) || tema === settings.theme) return;
  settings.theme = tema;
  applyTheme();
  // Grava direto, sem passar por save(): trocar o tema nao reordena a lista
  // nem precisa sincronizar nada com o servidor.
  localStorage.setItem(KEY_SETTINGS, JSON.stringify(settings));
  renderChart(); // o grafico le os tokens do CSS, entao precisa ser refeito
}

// ---------------------------------------------------------------------------
// Renderização
// ---------------------------------------------------------------------------

function statusOf(daysLeft) {
  if (daysLeft <= settings.alertDays) return 'danger';
  if (daysLeft <= settings.groupDays) return 'warning';
  return 'ok';
}

function render() {
  renderBuyPanel();
  renderTodayBar();
  renderList();
  renderChart();
}

function renderList() {
  const list = document.getElementById('medList');
  const empty = document.getElementById('emptyState');
  list.innerHTML = '';

  empty.hidden = meds.length > 0;
  document.getElementById('chartSection').hidden = meds.length === 0;

  meds.forEach(med => {
    const info = infoOf(med);
    const status = statusOf(info.daysLeft);
    const streak = currentStreak(med);
    const done = takenToday(med);

    const tag = status === 'danger'
      ? '<span class="tag tag-danger">Acabando</span>'
      : status === 'warning'
        ? '<span class="tag tag-warning">Acaba em breve</span>'
        : '';

    // A sequência é um número, não um troféu: sem chama, sem comemoração.
    const streakChip = streak > 1
      ? `<span class="chip" title="Recorde: ${med.bestStreak} dias">${streak} dias seguidos</span>`
      : '';

    const hasDose = Number.isFinite(info.daysLeft);

    const li = document.createElement('li');
    li.className = `med-card status-${status}${done ? ' is-done' : ''}`;
    li.innerHTML = `
      <div class="med-header">
        <div class="med-heading">
          <div class="med-name carved">${escapeHtml(med.name)}</div>
          <div class="med-meta">${tag}${streakChip}</div>
        </div>
        <div class="med-amount">
          <div class="med-days carved">${hasDose ? `${info.daysLeft}<span> dias</span>` : '<span>sem dose</span>'}</div>
          <div class="med-stock">${fmtQty(med.stock)} un.</div>
        </div>
      </div>

      <div class="med-details">
        <span>Acaba em <strong>${info.endLabel}</strong></span>
        <span>${med.dose > 0 ? `${fmtQty(med.dose)}/dia` : 'defina a dose'}</span>
      </div>

      <div class="actions">
        <button class="btn-action btn-take${done ? ' taken' : ''}" data-act="take" data-id="${med.id}"
                aria-pressed="${done}" title="${done ? 'Toque para desmarcar' : 'Marcar como tomado hoje'}">
          ${done ? 'Tomado hoje \u00b7 desfazer' : 'Tomei hoje'}
        </button>
        <button class="btn-action btn-refill" data-act="refill" data-id="${med.id}">Repor</button>
      </div>
      <div class="actions-more">
        <button class="btn-minor" data-act="forgot" data-id="${med.id}">Esqueci</button>
        <button class="btn-minor" data-act="history" data-id="${med.id}">Histórico</button>
        <button class="btn-minor" data-act="calendar" data-id="${med.id}">Lembrete</button>
        <button class="btn-minor" data-act="edit" data-id="${med.id}">Editar</button>
      </div>
    `;
    list.appendChild(li);
  });
}

function renderTodayBar() {
  const bar = document.getElementById('todayBar');
  const active = meds.filter(m => m.dose > 0);

  if (active.length === 0) {
    bar.hidden = true;
    return;
  }

  const done = active.filter(takenToday).length;
  const allDone = done === active.length;

  bar.hidden = false;
  bar.innerHTML = `
    <div class="today-top">
      <span>Tomados hoje</span>
      <strong>${done} de ${active.length}</strong>
    </div>
    <div class="today-track">
      <div class="today-fill${allDone ? ' full' : ''}" style="transform:scaleX(${done / active.length})"></div>
    </div>
  `;
}

function renderBuyPanel() {
  const panel = document.getElementById('buyPanel');
  const { urgent, soon } = shoppingGroups();

  if (urgent.length === 0) {
    panel.hidden = true;
    return;
  }

  const line = med => {
    const info = infoOf(med);
    return `<li><span>${escapeHtml(med.name)}</span><span class="days">${info.daysLeft}d</span></li>`;
  };

  panel.hidden = false;
  panel.innerHTML = `
    <h2 class="buy-title carved">Comprar${urgent.length > 1 ? ` (${urgent.length})` : ''}</h2>
    <ul class="buy-list urgent">${urgent.map(line).join('')}</ul>
    ${soon.length ? `
      <p class="buy-sub">Aproveite a mesma ida:</p>
      <ul class="buy-list soon">${soon.map(line).join('')}</ul>
    ` : ''}
    <button class="primary" id="btnOpenShop">Ver lista de compras</button>
  `;

  document.getElementById('btnOpenShop').addEventListener('click', openShoppingList);
}

function renderChart() {
  const canvas = document.getElementById('stockChart');
  if (!canvas || typeof Chart === 'undefined' || meds.length === 0) return;

  // Lê os tokens do CSS para o gráfico não virar uma segunda paleta paralela.
  const css = getComputedStyle(document.documentElement);
  const token = name => css.getPropertyValue(name).trim();
  const palette = { danger: token('--crit'), warning: token('--warn'), ok: token('--ok') };
  const ink2 = token('--ink-2');
  const line = token('--line');

  const labels = meds.map(m => m.name);
  const data = meds.map(m => m.stock);
  const colors = meds.map(m => palette[statusOf(daysLeftOf(m))]);

  if (chart) chart.destroy();
  chart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [{ label: 'Estoque', data, backgroundColor: colors, borderRadius: 6 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { color: ink2 }, grid: { color: line } },
        x: { ticks: { color: ink2, font: { size: 10 } }, grid: { display: false } }
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Lista de compras agrupada
// ---------------------------------------------------------------------------

function shoppingGroups() {
  const urgent = [];
  const soon = [];

  meds.forEach(med => {
    const d = daysLeftOf(med);
    if (!Number.isFinite(d)) return;
    if (d <= settings.alertDays) urgent.push(med);
    else if (d <= settings.groupDays) soon.push(med);
  });

  return { urgent, soon };
}

function shoppingText() {
  const { urgent, soon } = shoppingGroups();
  const lines = ['Lista de compras — LuquEstoque', ''];

  const describe = med => {
    const info = infoOf(med);
    const boxes = med.unitsPerBox ? ` (~${Math.ceil((med.dose * 30) / med.unitsPerBox)} caixa(s) p/ 30 dias)` : '';
    return `- ${med.name} — acaba em ${info.daysLeft} dia(s), ${info.endLabel}${boxes}`;
  };

  lines.push('Urgente:');
  urgent.forEach(m => lines.push(describe(m)));

  if (soon.length) {
    lines.push('', 'Aproveite a ida:');
    soon.forEach(m => lines.push(describe(m)));
  }

  return lines.join('\n');
}

function openShoppingList() {
  const { urgent, soon } = shoppingGroups();
  if (urgent.length === 0) {
    toast('Nada urgente por enquanto.');
    return;
  }

  const block = (title, items, cls) => !items.length ? '' : `
    <h3 class="shop-heading ${cls}">${title}</h3>
    <ul class="shop-list">
      ${items.map(m => {
        const info = infoOf(m);
        const boxes = m.unitsPerBox
          ? `<span class="shop-hint">≈ ${Math.ceil((m.dose * 30) / m.unitsPerBox)} caixa(s) para 30 dias</span>`
          : '';
        return `<li>
          <div class="shop-name">${escapeHtml(m.name)}${boxes}</div>
          <div class="shop-days">${info.daysLeft}d<span>${info.endLabel}</span></div>
        </li>`;
      }).join('')}
    </ul>`;

  document.getElementById('shopContent').innerHTML =
    block('Urgente', urgent, 'urgent') +
    block('Aproveite a ida', soon, 'soon');

  openModal('shopModal');
}

// ---------------------------------------------------------------------------
// Calendário (.ics)
// ---------------------------------------------------------------------------

function icsEscape(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

/**
 * O padrão exige linhas de no máximo 75 OCTETOS, e as seguintes começam com
 * espaço. Contar caracteres não serve: "Lítio" ocupa 6 octetos em 5 caracteres,
 * e um corte no meio de um par substituto quebraria o arquivo.
 */
function icsFold(line) {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;

  const parts = [];
  let current = '';
  let limit = 75;

  for (const ch of line) { // itera por code point, nunca parte um emoji ao meio
    const size = encoder.encode(ch).length;
    if (encoder.encode(current).length + size > limit) {
      parts.push(current);
      current = ch;
      limit = 74; // as continuações gastam um octeto com o espaço inicial
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);

  return parts[0] + parts.slice(1).map(p => '\r\n ' + p).join('');
}

function buildIcs(summary, description, ymd) {
  const compact = ymd.replace(/-/g, '');
  const end = addDays(ymd, 1).replace(/-/g, ''); // DTEND é exclusivo em all-day
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LuquEstoque//Farmacia Pessoal//PT-BR',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid()}@luquestoque`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${compact}`,
    `DTEND;VALUE=DATE:${end}`,
    `SUMMARY:${icsEscape(summary)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    // Relativo à meia-noite do dia do evento: dispara às 9h.
    'TRIGGER:PT9H',
    `DESCRIPTION:${icsEscape(summary)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ];

  return lines.map(icsFold).join('\r\n') + '\r\n';
}

function calendarForMed(id) {
  const med = findMed(id);
  if (!med) return;

  const info = infoOf(med);
  if (!info.endDay) {
    toast('Defina a dose diária para calcular a data.');
    return;
  }

  // Lembrar antes de acabar, não no dia em que acaba — mas nunca no passado.
  const today = dayStr();
  let target = addDays(info.endDay, -settings.alertDays);
  if (daysBetween(today, target) < 0) target = today;

  download(
    `comprar-${med.name.replace(/[^\w\-]+/g, '-').toLowerCase()}.ics`,
    buildIcs(
      `Comprar ${med.name}`,
      `Estoque de ${med.name} acaba em ${info.endLabel} (${info.daysLeft} dias). — LuquEstoque`,
      target
    ),
    'text/calendar'
  );
  toast('Evento gerado. Abra o arquivo para adicionar ao calendário.');
}

function calendarForList() {
  const { urgent } = shoppingGroups();
  if (urgent.length === 0) return;

  const today = dayStr();
  const soonest = urgent.reduce((min, m) => {
    const d = daysLeftOf(m);
    return d < min ? d : min;
  }, Infinity);

  let target = addDays(today, Math.max(0, soonest - settings.alertDays));
  if (daysBetween(today, target) < 0) target = today;

  const names = urgent.map(m => m.name).join(', ');
  download(
    'lista-de-compras-luquestoque.ics',
    buildIcs(`Farmácia: ${names}`, shoppingText(), target),
    'text/calendar'
  );
  toast('Evento gerado com a lista completa.');
}

// ---------------------------------------------------------------------------
// Modais e formulários
// ---------------------------------------------------------------------------

function openModal(id) {
  document.getElementById(id).classList.add('open');
  document.body.classList.add('modal-open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
  document.body.classList.remove('modal-open');
  if (id === 'addModal') resetAddForm();
}

function resetAddForm() {
  editingId = null;
  ['medName', 'medStock', 'medDose', 'medBox'].forEach(f => {
    document.getElementById(f).value = '';
  });
  document.getElementById('btnDeleteMed').hidden = true;
  document.getElementById('modalTitle').textContent = 'Nova medicação';
}

function openEdit(id) {
  const med = findMed(id);
  if (!med) return;

  editingId = id;
  document.getElementById('modalTitle').textContent = 'Editar medicação';
  document.getElementById('medName').value = med.name;
  document.getElementById('medStock').value = med.stock;
  document.getElementById('medDose').value = med.dose;
  document.getElementById('medBox').value = med.unitsPerBox || '';
  document.getElementById('btnDeleteMed').hidden = false;
  openModal('addModal');
}

function saveMed() {
  const name = document.getElementById('medName').value.trim();
  const stock = parseNumberBr(document.getElementById('medStock').value);
  const dose = parseNumberBr(document.getElementById('medDose').value);
  const boxRaw = parseInt(document.getElementById('medBox').value, 10);
  const unitsPerBox = Number.isFinite(boxRaw) && boxRaw > 0 ? boxRaw : null;

  if (!name) return toast('Dê um nome à medicação.');
  if (!Number.isFinite(stock) || stock < 0) return toast('Informe o estoque atual.');
  if (!Number.isFinite(dose) || dose < 0) return toast('Informe a dose diária.');

  if (editingId) {
    const med = findMed(editingId);
    if (med) {
      const delta = round2(stock) - med.stock;
      med.name = name;
      med.stock = round2(stock);
      med.dose = round2(dose);
      med.unitsPerBox = unitsPerBox;
      logAction(med, 'Edição manual', delta);
    }
  } else {
    const med = normalizeMed({ name, stock, dose, unitsPerBox, history: [] });
    logAction(med, 'Cadastro', stock);
    meds.push(med);
  }

  closeModal('addModal');
  save();
  toast('Salvo.');
}

function deleteMed() {
  if (!editingId) return;
  const med = findMed(editingId);
  if (!med) return;
  if (!confirm(`Apagar "${med.name}" e todo o histórico dela?`)) return;

  meds = meds.filter(m => m.id !== editingId);
  closeModal('addModal');
  save();
  toast('Medicação removida.');
}

function openRefill(id) {
  const med = findMed(id);
  if (!med) return;

  refillingId = id;
  document.getElementById('refillTitle').textContent = `Repor ${med.name}`;
  document.getElementById('refillBoxes').value = '';
  document.getElementById('refillUnits').value = '';

  const hasBox = Boolean(med.unitsPerBox);
  document.getElementById('refillBoxWrap').hidden = !hasBox;
  document.getElementById('refillBoxHint').textContent = hasBox
    ? `Cada caixa tem ${med.unitsPerBox} unidades.`
    : '';

  updateRefillPreview();
  openModal('refillModal');
}

function refillTotal() {
  const med = findMed(refillingId);
  if (!med) return 0;
  const boxes = parseNumberBr(document.getElementById('refillBoxes').value) || 0;
  const units = parseNumberBr(document.getElementById('refillUnits').value) || 0;
  return round2(boxes * (med.unitsPerBox || 0) + units);
}

function updateRefillPreview() {
  const med = findMed(refillingId);
  const preview = document.getElementById('refillPreview');
  if (!med) return;

  const total = refillTotal();
  if (total <= 0) {
    preview.textContent = '';
    return;
  }

  const after = round2(med.stock + total);
  const days = med.dose > 0 ? Math.floor(after / med.dose) : null;
  preview.innerHTML = `+${fmtQty(total)} unidades → total ${fmtQty(after)}` +
    (days !== null ? `, dura ${days} dias (até ${fmtDayBr(addDays(dayStr(), days))})` : '');
}

function confirmRefill() {
  const med = findMed(refillingId);
  if (!med) return;

  const total = refillTotal();
  if (total <= 0) return toast('Informe a quantidade comprada.');

  med.stock = round2(med.stock + total);
  logAction(med, 'Reposição', total);
  closeModal('refillModal');
  save();
  toast(`+${fmtQty(total)} em ${med.name}.`);
}

function viewHistory(id) {
  const med = findMed(id);
  if (!med) return;

  document.getElementById('histTitle').textContent = med.name;
  const list = document.getElementById('historyList');

  if (!med.history || med.history.length === 0) {
    list.innerHTML = '<li class="history-item">Sem histórico ainda.</li>';
  } else {
    list.innerHTML = med.history.map(h => {
      const cls = h.change > 0 ? 'up' : h.change < 0 ? 'down' : 'flat';
      const sign = h.change > 0 ? '+' : '';
      const amount = h.change === 0 ? '—' : `${sign}${fmtQty(h.change)}`;
      return `<li class="history-item">
        <div>
          <div class="hist-action">${escapeHtml(h.action)}</div>
          <div class="hist-date">${escapeHtml(h.date || h.day || '')}</div>
        </div>
        <div class="hist-change ${cls}">${amount}<span>total ${fmtQty(h.final)}</span></div>
      </li>`;
    }).join('');
  }

  openModal('historyModal');
}

// ---------------------------------------------------------------------------
// Preferências
// ---------------------------------------------------------------------------

function openSettings() {
  document.getElementById('setAlert').value = settings.alertDays;
  document.getElementById('setGroup').value = settings.groupDays;
  document.getElementById('appVersion').textContent = APP_VERSION;
  renderPushArea();
  openModal('settingsModal');
}

/**
 * Busca versao nova na hora. Existe porque o iOS costuma restaurar um app
 * instalado em vez de recarrega-lo, e sem isso a unica saida era finalizar o
 * app a forca — o que nao e obvio para ninguem.
 */
async function buscarAtualizacao() {
  if (!('serviceWorker' in navigator)) {
    location.reload();
    return;
  }
  toast('Procurando atualização…');
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) await reg.update();
  } catch (e) {
    // Sem rede: recarregar ainda e o melhor que da para fazer.
  }
  location.reload();
}

function saveSettings() {
  const alertDays = parseInt(document.getElementById('setAlert').value, 10);
  const groupDays = parseInt(document.getElementById('setGroup').value, 10);

  if (!Number.isFinite(alertDays) || alertDays < 1) return toast('Prazo de aviso inválido.');
  if (!Number.isFinite(groupDays) || groupDays < alertDays) {
    return toast('O prazo de agrupamento precisa ser maior ou igual ao de aviso.');
  }

  settings.alertDays = alertDays;
  settings.groupDays = groupDays;
  closeModal('settingsModal');
  save();
  toast('Preferências salvas.');
}

// ---------------------------------------------------------------------------
// Backup
// ---------------------------------------------------------------------------

function exportData() {
  const payload = {
    version: 2,
    app: 'LuquEstoque',
    exportedAt: new Date().toISOString(),
    settings,
    meds
  };
  download(
    `backup-luquestoque-${dayStr()}.json`,
    JSON.stringify(payload, null, 2),
    'application/json'
  );
  toast('Backup salvo.');
}

function importData(input) {
  const file = input.files && input.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = e => {
    let parsed;
    try {
      parsed = JSON.parse(e.target.result);
    } catch (err) {
      input.value = '';
      return toast('Arquivo não é um JSON válido.');
    }

    // Aceita tanto o envelope novo quanto o array puro das versões antigas.
    const rawMeds = Array.isArray(parsed) ? parsed : parsed && parsed.meds;
    if (!Array.isArray(rawMeds)) {
      input.value = '';
      return toast('Arquivo não parece um backup do LuquEstoque.');
    }

    const imported = rawMeds.map(normalizeMed).filter(Boolean);
    if (imported.length === 0) {
      input.value = '';
      return toast('Nenhuma medicação válida no arquivo.');
    }

    const skipped = rawMeds.length - imported.length;
    if (!confirm(`Restaurar ${imported.length} medicação(ões)? Isso substitui os dados atuais.`)) {
      input.value = '';
      return;
    }

    meds = imported;
    if (!Array.isArray(parsed) && parsed.settings) {
      settings = normalizeSettings({ ...parsed.settings, deviceId: settings.deviceId });
    }
    // Restaurar num aparelho novo não pode disparar desconto retroativo.
    settings.lastConsumedDay = dayStr();

    input.value = '';
    save();
    toast(skipped > 0
      ? `Restaurado. ${skipped} registro(s) inválido(s) ignorado(s).`
      : 'Dados restaurados.');
  };
  reader.readAsText(file);
}

// ---------------------------------------------------------------------------
// Push
// ---------------------------------------------------------------------------

function pushConfig() {
  const cfg = window.LUQUE_CONFIG || {};
  return (cfg.pushEndpoint && cfg.vapidPublicKey) ? cfg : null;
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}

function renderPushArea() {
  const area = document.getElementById('pushArea');
  const cfg = pushConfig();

  if (!cfg) {
    area.innerHTML = `<p class="field-hint">
      Servidor de avisos ainda não configurado. Siga <code>server/README.md</code>
      e preencha <code>config.js</code> para ativar.
    </p>`;
    return;
  }

  if (!pushSupported()) {
    area.innerHTML = `<p class="field-hint">
      Este navegador não suporta avisos. No iPhone, é preciso abrir o app
      pelo ícone da tela de início.
    </p>`;
    return;
  }

  if (Notification.permission === 'denied') {
    area.innerHTML = `<p class="field-hint">
      Avisos bloqueados nas configurações do sistema. Libere as notificações
      do LuquEstoque para voltar a receber.
    </p>`;
    return;
  }

  if (settings.pushEnabled && Notification.permission === 'granted') {
    area.innerHTML = `
      <p class="field-hint">Avisos ativos. A verificação roda todo dia de manhã.</p>
      <button class="btn-tool wide" id="btnPushOff">Desativar avisos</button>`;
    document.getElementById('btnPushOff').addEventListener('click', disablePush);
  } else {
    area.innerHTML = `
      <p class="field-hint">
        Receba um aviso quando faltarem ${settings.alertDays} dias para alguma medicação acabar.
      </p>
      <button class="btn-tool wide" id="btnPushOn">Ativar avisos</button>`;
    document.getElementById('btnPushOn').addEventListener('click', enablePush);
  }
}

async function enablePush() {
  const cfg = pushConfig();
  if (!cfg) return;

  try {
    // requestPermission precisa partir de um gesto do usuário — por isso está
    // amarrado ao clique do botão, e não ao carregamento da página.
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast('Permissão de notificação negada.');
      renderPushArea();
      return;
    }

    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey)
    });

    settings.pushEnabled = true;
    await syncPush(subscription);
    save();
    renderPushArea();
    toast('Avisos ativados.');
  } catch (err) {
    console.error(err);
    toast('Não foi possível ativar os avisos.');
  }
}

async function disablePush() {
  const cfg = pushConfig();
  try {
    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.getSubscription();
    if (subscription) {
      if (cfg) {
        await fetch(`${cfg.pushEndpoint}/unsubscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: settings.deviceId })
        }).catch(() => {});
      }
      await subscription.unsubscribe();
    }
  } catch (err) {
    console.error(err);
  }

  settings.pushEnabled = false;
  save();
  renderPushArea();
  toast('Avisos desativados.');
}

/**
 * Manda ao servidor a fotografia atual do estoque. O cron recalcula os dias
 * restantes a partir de `asOf`, então o servidor continua correto mesmo se o
 * app ficar dias sem abrir.
 */
async function syncPush(existingSubscription) {
  const cfg = pushConfig();
  if (!cfg || !settings.pushEnabled || !pushSupported()) return;

  try {
    const reg = await navigator.serviceWorker.ready;
    const subscription = existingSubscription || await reg.pushManager.getSubscription();
    if (!subscription) return;

    await fetch(`${cfg.pushEndpoint}/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceId: settings.deviceId,
        subscription,
        asOf: dayStr(),
        alertDays: settings.alertDays,
        groupDays: settings.groupDays,
        meds: meds
          .filter(m => m.dose > 0)
          .map(m => ({ name: m.name, stock: m.stock, dose: m.dose }))
      })
    });
  } catch (err) {
    console.error('sync push falhou', err);
  }
}

let syncTimer = null;
function schedulePushSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncPush(), 1500);
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function bindEvents() {
  // Delegação: os cards são recriados a cada render, então nada de onclick inline.
  document.getElementById('medList').addEventListener('click', event => {
    const btn = event.target.closest('button[data-act]');
    if (!btn) return;

    const { act, id } = btn.dataset;
    ({
      take: toggleTaken,
      forgot,
      refill: openRefill,
      history: viewHistory,
      calendar: calendarForMed,
      edit: openEdit
    })[act]?.(id);
  });

  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });

  document.getElementById('btnAdd').addEventListener('click', () => {
    resetAddForm();
    openModal('addModal');
  });

  document.getElementById('btnSaveMed').addEventListener('click', saveMed);
  document.getElementById('btnDeleteMed').addEventListener('click', deleteMed);
  document.getElementById('btnConfirmRefill').addEventListener('click', confirmRefill);
  document.getElementById('refillBoxes').addEventListener('input', updateRefillPreview);
  document.getElementById('refillUnits').addEventListener('input', updateRefillPreview);

  document.querySelectorAll('[data-theme-pick]').forEach(btn => {
    btn.addEventListener('click', () => setTheme(btn.dataset.themePick));
  });

  document.getElementById('btnSettings').addEventListener('click', openSettings);
  document.getElementById('btnSaveSettings').addEventListener('click', saveSettings);
  document.getElementById('btnUpdate').addEventListener('click', buscarAtualizacao);

  document.getElementById('btnExport').addEventListener('click', exportData);
  document.getElementById('btnImport').addEventListener('click', () => {
    document.getElementById('importFile').click();
  });
  document.getElementById('importFile').addEventListener('change', e => importData(e.target));

  document.getElementById('btnShopIcs').addEventListener('click', calendarForList);
  document.getElementById('btnShopCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(shoppingText());
      toast('Lista copiada.');
    } catch (err) {
      toast('Não foi possível copiar.');
    }
  });

  // Voltar ao app depois de horas abertas precisa reprocessar a virada do dia.
  // Só grava quando algo mudou: salvar a cada troca de app reordenaria os cards
  // debaixo do dedo do usuário e recriaria o gráfico à toa.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const missed = applyDailyConsumption();
    if (missed <= 0) return;
    save();
    toast(`Estoque atualizado: ${missed} dia(s) de consumo.`);
  });
}

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------

function init() {
  load();
  applyTheme();
  bindEvents();

  const missed = applyDailyConsumption();
  save();

  if (missed > 0) {
    toast(`Estoque atualizado: ${missed} dia(s) de consumo descontado(s).`);
  }

  registrarServiceWorker();
}

/**
 * No iOS, reabrir um app instalado normalmente RESTAURA a pagina em vez de
 * recarrega-la, entao nenhuma requisicao acontece e o app fica preso na versao
 * que estava em cache — indefinidamente. Foi o que houve: o servidor ja tinha
 * a versao nova e o aparelho continuava mostrando a antiga.
 *
 * Aqui o app procura atualizacao toda vez que volta ao primeiro plano e, quando
 * um service worker novo assume, recarrega uma unica vez.
 */
function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  // Se ja havia um controlador, a troca significa versao nova assumindo. Numa
  // primeira instalacao o controlador aparece do nada e recarregar seria so um
  // salto sem motivo.
  const tinhaControlador = Boolean(navigator.serviceWorker.controller);
  let recarregando = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinhaControlador || recarregando) return;
    recarregando = true;
    location.reload();
  });

  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch(err => console.error('SW:', err));
}

init();
