import { buildPushRequest, importVapidKeys } from './webpush.js';

// ---------------------------------------------------------------------------
// Utilidades de data (mesma convenção do app: dia local em YYYY-MM-DD)
// ---------------------------------------------------------------------------

function dayNumber(str) {
  const [y, m, d] = String(str).split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function daysBetween(from, to) {
  return dayNumber(to) - dayNumber(from);
}

/**
 * O cron roda em UTC. Como o alvo é uma pessoa em São Paulo (UTC-3, sem
 * horário de verão desde 2019), calculamos "hoje" no fuso dela.
 */
function todayInSaoPaulo() {
  const now = new Date(Date.now() - 3 * 3600 * 1000);
  return now.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Secret',
    'Access-Control-Max-Age': '86400'
  };
}

function json(body, env, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(env) }
  });
}

/**
 * Chave de administracao da rota /run-now. Ela NUNCA e enviada ao navegador:
 * gatear /subscribe com o mesmo segredo obrigaria a publica-lo no config.js,
 * que e um arquivo publico do site, e ai qualquer visitante poderia disparar
 * a verificacao diaria e encher o celular de notificacao.
 */
function authorized(request, env) {
  return request.headers.get('X-App-Secret') === env.APP_SECRET;
}

function validSubscription(sub) {
  return Boolean(
    sub &&
    typeof sub.endpoint === 'string' &&
    sub.endpoint.startsWith('https://') &&
    sub.keys &&
    typeof sub.keys.p256dh === 'string' &&
    typeof sub.keys.auth === 'string'
  );
}

function sanitizeMeds(meds) {
  if (!Array.isArray(meds)) return [];
  return meds
    .filter(m => m && typeof m.name === 'string' && Number(m.dose) > 0)
    .slice(0, 50)
    .map(m => ({
      name: m.name.slice(0, 80),
      stock: Math.max(0, Number(m.stock) || 0),
      dose: Number(m.dose)
    }));
}

async function handleSubscribe(request, env) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: 'json inválido' }, env, 400);
  }

  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.slice(0, 64) : '';
  if (!deviceId) return json({ error: 'deviceId ausente' }, env, 400);
  if (!validSubscription(body.subscription)) {
    return json({ error: 'subscription inválida' }, env, 400);
  }

  const record = {
    subscription: body.subscription,
    meds: sanitizeMeds(body.meds),
    asOf: /^\d{4}-\d{2}-\d{2}$/.test(body.asOf) ? body.asOf : todayInSaoPaulo(),
    alertDays: Math.min(60, Math.max(1, Number(body.alertDays) || 5)),
    groupDays: Math.min(120, Math.max(1, Number(body.groupDays) || 10)),
    updatedAt: new Date().toISOString()
  };

  await env.LUQUE_SUBS.put(`sub:${deviceId}`, JSON.stringify(record));
  return json({ ok: true, meds: record.meds.length }, env);
}

async function handleUnsubscribe(request, env) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: 'json inválido' }, env, 400);
  }

  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.slice(0, 64) : '';
  if (!deviceId) return json({ error: 'deviceId ausente' }, env, 400);

  await env.LUQUE_SUBS.delete(`sub:${deviceId}`);
  return json({ ok: true }, env);
}

// ---------------------------------------------------------------------------
// Mensagem
// ---------------------------------------------------------------------------

/**
 * Reprojeta o estoque a partir da fotografia enviada pelo app. É isso que
 * mantém o aviso correto mesmo se o app ficar dias sem ser aberto.
 */
function project(record, today) {
  const elapsed = Math.max(0, daysBetween(record.asOf, today));

  return record.meds.map(med => {
    const stock = Math.max(0, med.stock - med.dose * elapsed);
    return { name: med.name, daysLeft: Math.floor(stock / med.dose) };
  });
}

function buildMessage(record, today) {
  const projected = project(record, today);

  const urgent = projected
    .filter(m => m.daysLeft <= record.alertDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  if (urgent.length === 0) return null;

  const soon = projected
    .filter(m => m.daysLeft > record.alertDays && m.daysLeft <= record.groupDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const describe = m =>
    m.daysLeft <= 0 ? `${m.name} (acabou)` : `${m.name} (${m.daysLeft}d)`;

  const title = urgent.length === 1
    ? (urgent[0].daysLeft <= 0
        ? `${urgent[0].name} acabou`
        : `${urgent[0].name} acaba em ${urgent[0].daysLeft} dia${urgent[0].daysLeft === 1 ? '' : 's'}`)
    : `${urgent.length} medicações acabando`;

  let body = urgent.length === 1
    ? 'Hora de comprar.'
    : urgent.map(describe).join(', ') + '.';

  if (soon.length > 0) {
    body += ` Aproveite a ida e leve: ${soon.map(describe).join(', ')}.`;
  }

  // Web Push corta em 4096 octetos e o servico responde 413. Com 50 medicacoes
  // de nome longo da para passar disso, entao truncamos antes de tentar.
  return { title: clamp(title, 120), body: clamp(body, 1200), tag: 'estoque-baixo' };
}

/** Corta por octetos, sem partir caractere multibyte. */
function clamp(text, maxBytes) {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) return text;

  let out = '';
  for (const ch of text) {
    if (encoder.encode(out + ch).length > maxBytes - 1) break;
    out += ch;
  }
  return out + '…';
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

async function sendPush(vapid, record, message, env) {
  const { headers, body, endpoint } = await buildPushRequest({
    vapid,
    subscription: record.subscription,
    payload: JSON.stringify(message),
    contact: env.ADMIN_CONTACT || 'mailto:admin@example.com',
    ttl: 12 * 3600,
    urgency: 'normal'
  });

  return fetch(endpoint, { method: 'POST', headers, body });
}

async function runDailyCheck(env) {
  const today = todayInSaoPaulo();
  const vapid = await importVapidKeys({
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY
  });

  const summary = { checked: 0, sent: 0, quiet: 0, dropped: 0, failed: 0 };
  let cursor;

  do {
    const page = await env.LUQUE_SUBS.list({ prefix: 'sub:', cursor });
    cursor = page.list_complete ? undefined : page.cursor;

    for (const key of page.keys) {
      const record = await env.LUQUE_SUBS.get(key.name, 'json');
      if (!record) continue;
      summary.checked++;

      const message = buildMessage(record, today);
      if (!message) {
        summary.quiet++;
        continue;
      }

      try {
        const res = await sendPush(vapid, record, message, env);

        if (res.status === 404 || res.status === 410) {
          // Inscrição morta (app desinstalado, permissão revogada).
          await env.LUQUE_SUBS.delete(key.name);
          summary.dropped++;
        } else if (res.ok) {
          summary.sent++;
        } else {
          summary.failed++;
          console.error('push falhou', key.name, res.status, await res.text());
        }
      } catch (err) {
        summary.failed++;
        console.error('erro ao enviar', key.name, err);
      }
    }
  } while (cursor);

  console.log('verificação diária', today, JSON.stringify(summary));
  return summary;
}

// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }

    if (pathname === '/health') {
      return json({ ok: true, today: todayInSaoPaulo() }, env);
    }

    if (request.method !== 'POST') {
      return json({ error: 'método não suportado' }, env, 405);
    }

    // Estas duas nao exigem segredo. O que as protege e a validacao estrita do
    // corpo, o ALLOWED_ORIGIN fixo e o teto de 50 medicacoes por registro. O
    // pior caso e alguem gravar registro inutil no KV: nenhum push chega ao
    // aparelho de ninguem, porque push exige inscricao valida do proprio
    // aparelho.
    if (pathname === '/subscribe') return handleSubscribe(request, env);
    if (pathname === '/unsubscribe') return handleUnsubscribe(request, env);

    // Disparo manual, util para testar sem esperar o cron do dia seguinte.
    if (pathname === '/run-now') {
      if (!env.APP_SECRET) {
        return json({ error: 'defina APP_SECRET para usar /run-now' }, env, 403);
      }
      if (!authorized(request, env)) {
        return json({ error: 'não autorizado' }, env, 401);
      }
      return json(await runDailyCheck(env), env);
    }

    return json({ error: 'rota desconhecida' }, env, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDailyCheck(env));
  }
};
