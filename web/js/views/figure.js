// The budget figure: a circle of liquid that drains as you spend (the approved design).
// The percentage sits in the middle in plain app type, drawn twice: normal ink above the
// waterline and liquid ink clipped to the liquid, so it reads on both. The amount sits under
// the big circle as HTML. The wave slides by exactly one wavelength and repeats.

import { escapeHtml, money } from '../format.js';

export const STATUS_TEXT = { good: 'On track', warn: 'Getting low', critical: 'Almost used up', over: 'Over budget', none: 'No budget set' };
const STATUS_COLOUR = { good: 'var(--good)', warn: 'var(--warn)', critical: 'var(--critical)', over: 'var(--critical)', none: 'var(--meter-track)' };

const ICON = {
  good: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M4.8 8.2 7 10.3l4.2-4.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 15 14H1z" fill="currentColor"/><path d="M8 6v3.6M8 11.6v.1" stroke="#0b0b0b" stroke-width="1.7" stroke-linecap="round"/></svg>',
  critical: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M8 4.3v4.3M8 11.2v.1" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
  over: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="m5.4 5.4 5.2 5.2m0-5.2-5.2 5.2" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
};

let uid = 0;

/** b: a budgetModel result. size in px. big: the Budget screen (amount under the circle). */
export function budgetFigure(b, size, big) {
  const over = b.status === 'over';
  const colour = STATUS_COLOUR[b.status];
  const frac = over ? 0 : b.fraction;
  const cx = size / 2;
  const r = cx - 3;
  const inner = r - 4;
  const level = cx + inner - frac * inner * 2;
  const amp = big ? 5 : 3;
  const wl = big ? 60 : 40;
  let d = `M ${-wl} ${level.toFixed(1)}`;
  for (let x = -wl; x < size + wl; x += wl) d += ` q ${wl / 4} ${-amp} ${wl / 2} 0 t ${wl / 2} 0`;
  d += ` V ${size + 4} H ${-wl} Z`;
  const id = `liq${++uid}`;
  const fs = big ? 46 : 20;
  const pct = over ? 'Over' : `${Math.round(frac * 100)}%`;
  const ty = (cx + fs * 0.35).toFixed(1);
  const txt = (fill) => `<text class="liq-pct" x="${cx}" y="${ty}" text-anchor="middle" font-size="${fs}" fill="${fill}">${pct}</text>`;
  const label = b.status === 'none' ? 'No budget set'
    : `Budget: ${money(b.remaining)} ${over ? '' : `left of ${money(b.budget)}, `}${STATUS_TEXT[b.status]}`;
  const svg = `<svg class="figure" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label)}">
    <defs><clipPath id="${id}"><circle cx="${cx}" cy="${cx}" r="${inner}"/></clipPath>
      <clipPath id="${id}w"><path class="wave" style="--wl:${-wl}px" d="${d}"/></clipPath></defs>
    <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${over ? colour : 'var(--meter-track)'}" stroke-width="2"/>
    <circle cx="${cx}" cy="${cx}" r="${inner}" fill="var(--surface-2)"/>
    ${frac > 0 ? `<g clip-path="url(#${id})"><path class="wave" style="--wl:${-wl}px" d="${d}" fill="${colour}"/></g>` : ''}
    ${txt(over ? 'var(--critical-ink)' : 'var(--text)')}
    ${frac > 0 ? `<g clip-path="url(#${id}w)">${txt(b.status === 'warn' ? '#0b0b0c' : 'var(--liq-ink)')}</g>` : ''}
  </svg>`;
  if (!big) return `<div class="fig">${svg}</div>`;
  return `<div class="fig">${svg}</div>
    <div class="fig-below"><b class="fig-amt${over ? ' over' : ''}">${escapeHtml(money(over ? -b.remaining : b.remaining))}</b>
    <span class="fig-sub">${over ? 'over budget' : `left of ${escapeHtml(money(b.budget))}`}</span></div>`;
}

export function statusLine(b) {
  if (b.status === 'none') return '<span class="status muted">No budget set</span>';
  const text = b.status === 'over' ? `Over budget by ${money(-b.remaining)}` : STATUS_TEXT[b.status];
  return `<span class="status status-${b.status}">${ICON[b.status]}${escapeHtml(text)}</span>`;
}
