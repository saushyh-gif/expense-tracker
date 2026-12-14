// The budget figure: a circle of liquid that drains as you spend (the approved design).
// The percentage sits in the middle in plain app type, drawn twice: normal ink above the
// waterline and liquid ink clipped to the liquid, so it reads on both. The amount sits under
// the big circle as HTML. The wave slides by exactly one wavelength and repeats.

import { escapeHtml, money } from '../format.js';
import { catColour, categoryOrder, niceMax } from '../charts.js';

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

// ---------- spending donut ----------

/**
 * ct: a categoryTotals result. One stroked circle per category, in fixed category order so
 * neighbouring slices are palette neighbours, with a 2px gap between slices. Uncategorised is
 * hatched. The total sits in the middle.
 */
export function donut(ct, categories, size = 190) {
  const stroke = 26;
  const r = size / 2 - stroke / 2 - 2;
  const C = 2 * Math.PI * r;
  const cx = size / 2;
  const gap = ct.rows.length > 1 ? 2 : 0;
  const order = categoryOrder(categories);
  const byName = new Map((categories || []).map((c) => [c.name, c]));
  let acc = 0;
  const segs = ct.rows.slice().sort((a, b) => order(a.category) - order(b.category)).map((row) => {
    const len = row.share * C;
    const dash = Math.max(0.01, len - gap);
    const colour = row.category ? catColour(byName.get(row.category) || { name: row.category }) : 'url(#hatch)';
    const s = `<circle class="seg" data-cat="${escapeHtml(row.category)}" cx="${cx}" cy="${cx}" r="${r}" fill="none" style="stroke:${colour}" stroke-width="${stroke}"
      transform="rotate(-90 ${cx} ${cx})" stroke-dasharray="${dash.toFixed(2)} ${(C - dash).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}"><title>${escapeHtml(`${row.category || 'Needs a category'}: ${money(row.amount)}`)}</title></circle>`;
    acc += len;
    return s;
  }).join('');
  const label = `Spending by category, total ${money(ct.total)}: ${ct.rows.map((x) => `${x.category || 'Needs a category'} ${money(x.amount)}`).join(', ')}`;
  return `<svg class="donut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label)}">
    <defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--surface)"/><rect width="3" height="6" fill="var(--uncat)"/></pattern></defs>
    <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--meter-track)" stroke-width="${stroke}"/>${segs}
    <text x="${cx}" y="${cx + 2}" text-anchor="middle" font-size="22" font-weight="750" fill="var(--text)">${escapeHtml(money(ct.total))}</text>
    <text x="${cx}" y="${cx + 22}" text-anchor="middle" font-size="12" fill="var(--text-2)">spent</text></svg>`;
}

/** The legend under the donut: one tappable row per category, largest first. */
export function donutLegend(ct, categories) {
  const byName = new Map((categories || []).map((c) => [c.name, c]));
  return `<ul class="legend">${ct.rows.map((row) => {
    const sw = row.category ? `<i class="key" style="background:${catColour(byName.get(row.category) || { name: row.category })}"></i>` : '<i class="key hatch"></i>';
    return `<li><button type="button" data-cat="${escapeHtml(row.category)}">${sw}<span class="name">${escapeHtml(row.category || 'Needs a category')}</span>
      <span class="pct">${Math.round(row.share * 100)}%</span><span class="amt">${escapeHtml(money(row.amount))}</span></button></li>`;
  }).join('')}</ul>`;
}

// ---------- cash flow bars ----------

function barTop(x, y, w, h) {
  if (h <= 0) return '';
  const rr = Math.min(4, w / 2, h);
  return `M${x} ${y + h}V${y + rr}Q${x} ${y} ${x + rr} ${y}H${x + w - rr}Q${x + w} ${y} ${x + w} ${y + rr}V${y + h}Z`;
}
const shortAxis = (v) => (v >= 1000 ? `${v / 1000}k` : String(v));

/**
 * In and out bars side by side for each bucket ({ label, short, inflow, outflow }).
 * opts.mini: the small Home version (no axis or labels). opts.selected: the tapped bucket.
 */
export function flowBars(buckets, { mini = false, selected = -1 } = {}) {
  const W = 320;
  const H = mini ? 84 : 170;
  const top = 14;
  const bottom = mini ? 6 : 24;
  const left = mini ? 0 : 30;
  const plotH = H - top - bottom;
  const max = niceMax(Math.max(0, ...buckets.map((b) => Math.max(b.inflow, b.outflow))));
  const gw = (W - left) / buckets.length;
  const bw = Math.min(mini ? 10 : 18, gw * 0.3);
  let out = '';
  if (!mini) {
    out += `<line x1="${left}" x2="${W}" y1="${top}" y2="${top}" stroke="var(--grid)"/>
      <line x1="${left}" x2="${W}" y1="${top + plotH / 2}" y2="${top + plotH / 2}" stroke="var(--grid)"/>
      <text x="0" y="${top + 4}">${shortAxis(max)}</text><text x="0" y="${top + plotH / 2 + 4}">${shortAxis(max / 2)}</text><text x="0" y="${top + plotH + 4}">0</text>`;
  }
  buckets.forEach((b, i) => {
    const cx = left + gw * i + gw / 2;
    const hi = (b.inflow / max) * plotH;
    const ho = (b.outflow / max) * plotH;
    const sel = selected === i && !mini;
    if (sel) out += `<rect x="${left + gw * i + 2}" y="${top}" width="${gw - 4}" height="${plotH}" rx="6" fill="var(--surface-2)"/>`;
    out += `<path d="${barTop(cx - bw - 1, top + plotH - hi, bw, hi)}" fill="var(--inflow)"/>`;
    out += `<path d="${barTop(cx + 1, top + plotH - ho, bw, ho)}" fill="var(--outflow)"/>`;
    if (!mini) {
      out += `<text x="${cx}" y="${H - 6}" text-anchor="middle"${sel ? ' font-weight="700" fill="var(--text)"' : ''}>${escapeHtml(b.short)}</text>`;
      out += `<rect data-bar="${i}" x="${left + gw * i}" y="0" width="${gw}" height="${H}" fill="transparent"/>`;
    }
  });
  out += `<line x1="${left}" x2="${W}" y1="${top + plotH}" y2="${top + plotH}" stroke="var(--axis)"/>`;
  const aria = buckets.map((b) => `${b.label}: in ${money(b.inflow)}, out ${money(b.outflow)}`).join('; ');
  return `<div class="bars"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(aria)}">${out}</svg></div>`;
}

export function barLegend() {
  return '<div class="bar-legend"><span><i class="key" style="background:var(--inflow)"></i>Money in</span><span><i class="key" style="background:var(--outflow)"></i>Money out</span></div>';
}

export function flowTotals(cf) {
  return `<div class="flow-totals">
    <div><span class="stat-label">In</span><b>${escapeHtml(money(cf.inflow))}</b></div>
    <div><span class="stat-label">Out</span><b>${escapeHtml(money(cf.outflow))}</b></div>
    <div><span class="stat-label">Net</span><b class="${cf.net < 0 ? 'neg' : 'pos'}">${escapeHtml(money(cf.net, 'SGD', { sign: true }))}</b></div>
  </div>`;
}
