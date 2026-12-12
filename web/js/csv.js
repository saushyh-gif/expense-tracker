// CSV export. Text cells that start with = + - @ are prefixed with ' so spreadsheet apps
// never run them as formulas (CSV injection).

const COLUMNS = ['date', 'time', 'direction', 'amount', 'currency', 'amount_sgd', 'counterparty', 'category', 'source', 'notes', 'id'];

function cell(v, isText) {
  let s = v === null || v === undefined ? '' : String(v);
  if (isText && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(txs) {
  const lines = [COLUMNS.join(',')];
  for (const t of txs) {
    lines.push([
      cell(String(t.datetime).slice(0, 10)),
      cell(String(t.datetime).slice(11, 16)),
      cell(t.direction),
      cell(Number(t.amount).toFixed(2)),
      cell(t.currency || 'SGD'),
      cell(t.amount_sgd === '' || t.amount_sgd === undefined ? '' : Number(t.amount_sgd).toFixed(2)),
      cell(t.counterparty, true),
      cell(t.category, true),
      cell(t.source),
      cell(t.notes, true),
      cell(t.id),
    ].join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
