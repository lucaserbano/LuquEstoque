// Verifica contraste WCAG nos dois temas.
//
//   node tools/check-contraste.mjs
//
// Le os tokens direto do styles.css, para o teste nao virar uma copia que
// envelhece. No tema pedra o fundo testado e o PONTO MAIS CLARO da textura,
// que tools/gen-stone.py fixa: e o pior caso real que o texto vai encontrar.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url)) + '/..';
const css = fs.readFileSync(`${ROOT}/styles.css`, 'utf8');

function oklchToRgb(L, C, H) {
  const h = H * Math.PI / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774*a + 0.2158037573*b)**3;
  const m = (L - 0.1055613458*a - 0.0638541728*b)**3;
  const s = (L - 0.0894841775*a - 1.2914855480*b)**3;
  return [ 4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
          -1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
          -0.0041960863*l - 0.7034186147*m + 1.7076147010*s];
}
const clamp = v => Math.min(1, Math.max(0, v));
const lin = c => (c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4);
const lum = ([r,g,b]) => 0.2126*clamp(r) + 0.7152*clamp(g) + 0.0722*clamp(b);
const ratio = (A,B) => { const a=lum(A), b=lum(B), hi=Math.max(a,b), lo=Math.min(a,b); return (hi+0.05)/(lo+0.05); };
const cinza = v => [v/255, v/255, v/255].map(lin);
const sobre = (v, alphaPreto) => [v/255, v/255, v/255].map(c => lin(c * (1 - alphaPreto)));

/** Extrai um token oklch do bloco pedido. */
function token(bloco, nome) {
  const inicio = css.indexOf(bloco);
  if (inicio < 0) throw new Error(`bloco ausente: ${bloco}`);
  const corpo = css.slice(inicio, css.indexOf('\n}', inicio));
  const m = corpo.match(new RegExp(`${nome}:\\s*oklch\\(([\\d.]+)\\s+([\\d.]+)\\s+([\\d.-]+)\\)`));
  if (!m) throw new Error(`token ausente em ${bloco}: ${nome}`);
  return oklchToRgb(+m[1], +m[2], +m[3]);
}

// Teto da textura, lido do proprio gerador para os dois nao saírem de sincronia.
const gen = fs.readFileSync(`${ROOT}/tools/gen-stone.py`, 'utf8');
const TETO = +gen.match(/PISO,\s*TETO\s*=\s*\d+,\s*(\d+)/)[1];

let mau = 0, total = 0;
const linha = (nome, fg, bg, min) => {
  total++;
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) mau++;
  console.log(`  ${nome.padEnd(34)} ${r.toFixed(2).padStart(6)}:1  min ${min}  ${ok ? 'ok' : '*** REPROVA ***'}`);
};

console.log('\nTema CÁPSULA (padrão) — fundo sólido');
{
  const B = ':root {';
  const bg = token(B,'--bg'), surface = token(B,'--surface'), s2 = token(B,'--surface-2');
  const pior = [bg, surface, s2].reduce((a,b) => lum(a) > lum(b) ? a : b);
  linha('ink sobre o fundo mais claro', token(B,'--ink'), pior, 4.5);
  linha('ink-2 sobre o fundo mais claro', token(B,'--ink-2'), pior, 4.5);
  linha('ink-3 sobre o fundo mais claro', token(B,'--ink-3'), pior, 4.5);
  linha('crit (número grande)', token(B,'--crit'), pior, 3);
  linha('crit-2 (rótulo miúdo)', token(B,'--crit-2'), pior, 4.5);
  linha('warn', token(B,'--warn'), pior, 3);
  linha('ok', token(B,'--ok'), pior, 3);
  linha('accent', token(B,'--accent'), pior, 3);
  linha('texto sobre o acento', token(B,'--on-accent'), token(B,'--accent'), 4.5);
}

console.log(`\nTema PEDRA — contra o ponto mais claro da textura (#${TETO.toString(16)})`);
{
  const B = ':root[data-theme="pedra"] {';
  const pedra = cinza(TETO);
  const card  = sobre(TETO, 0.34);   // --surface
  const btn   = sobre(TETO, 0.18);   // --surface-2
  const pior  = [pedra, card, btn].reduce((a,b) => lum(a) > lum(b) ? a : b);

  linha('ink sobre a pedra nua', token(B,'--ink'), pior, 4.5);
  linha('ink-2 sobre a pedra nua', token(B,'--ink-2'), pior, 4.5);
  linha('ink-3 sobre a pedra nua', token(B,'--ink-3'), pior, 4.5);
  linha('mínio (número grande, ≥24px)', token(B,'--crit'), pior, 3);
  linha('mínio claro (rótulo miúdo)', token(B,'--crit-2'), pior, 4.5);
  linha('ocre', token(B,'--warn'), pior, 3);
  linha('pedra nua (status tranquilo)', token(B,'--ok'), pior, 4.5);
  linha('texto sobre o botão de mínio', token(B,'--on-accent'), token(B,'--accent'), 4.5);
}

console.log(`\n${total - mau}/${total} passam.`);
process.exit(mau === 0 ? 0 : 1);
