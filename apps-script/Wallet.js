/**
 * Wallet.js
 * Apple Pay capture from the iPhone Shortcuts "Transaction" automation.
 * Body: { secret, merchant, amount, currency, card, datetime, amount_sgd? }
 *  - amount may be a number or the text Wallet gives, such as "S$4.50", "¥1,200" or "₩5,000".
 *  - currency (optional) overrides what the symbol suggests.
 *  - card is the card name in Wallet, such as "YouTrip" or "DBS Visa Debit".
 */

// Longest symbols first so "JP¥" wins over "¥" and "US$" over "$".
var CURRENCY_SYMBOLS = [
  ['NZ$', 'NZD'], ['US$', 'USD'], ['HK$', 'HKD'], ['NT$', 'TWD'], ['CN¥', 'CNY'], ['JP¥', 'JPY'], ['MX$', 'MXN'],
  ['A$', 'AUD'], ['C$', 'CAD'], ['S$', 'SGD'], ['RM', 'MYR'], ['Rp', 'IDR'],
  ['¥', 'JPY'], ['￥', 'JPY'], ['₩', 'KRW'], ['€', 'EUR'], ['£', 'GBP'], ['฿', 'THB'], ['₫', 'VND'], ['₱', 'PHP'], ['₹', 'INR'],
];

/**
 * Pure: turns Wallet amount text into { amount, currency }.
 * A bare "$" is ambiguous, so it is read as SGD unless a currency is given.
 */
function parseWalletAmount(raw, currencyHint) {
  var hint = /^[A-Za-z]{3}$/.test(String(currencyHint || '').trim()) ? String(currencyHint).trim().toUpperCase() : '';
  if (typeof raw === 'number') return { amount: Math.abs(raw), currency: hint || 'SGD' };
  var s = String(raw || '').replace(/\s+/g, ' ').trim();
  var currency = '';
  var code = s.match(/\b([A-Z]{3})\b/);
  if (code) currency = code[1];
  if (!currency) {
    for (var i = 0; i < CURRENCY_SYMBOLS.length; i++) {
      if (s.indexOf(CURRENCY_SYMBOLS[i][0]) !== -1) { currency = CURRENCY_SYMBOLS[i][1]; break; }
    }
  }
  var numText = (s.match(/-?[\d.,]*\d/) || [''])[0].replace(/^-/, '');
  return { amount: parseLocaleNumber_(numText), currency: hint || currency || 'SGD' };
}

/** "1,200" -> 1200, "1,234.56" -> 1234.56, "1.234,56" -> 1234.56, "3,50" -> 3.5 */
function parseLocaleNumber_(t) {
  if (!t) return NaN;
  var lastComma = t.lastIndexOf(',');
  var lastDot = t.lastIndexOf('.');
  var decimalSep = '';
  if (lastComma !== -1 && lastDot !== -1) decimalSep = lastComma > lastDot ? ',' : '.';
  else if (lastDot !== -1) decimalSep = (t.match(/\./g) || []).length > 1 ? '' : '.';
  else if (lastComma !== -1) decimalSep = t.length - lastComma - 1 === 3 ? '' : ',';
  var clean;
  if (decimalSep === ',') clean = t.replace(/\./g, '').replace(',', '.');
  else if (decimalSep === '.') clean = t.replace(/,/g, '');
  else clean = t.replace(/[.,]/g, '');
  var n = parseFloat(clean);
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

function apiWallet_(body) {
  var parsed = parseWalletAmount(body.amount, body.currency);
  if (!(parsed.amount > 0)) fail_('Could not read the amount "' + body.amount + '"');
  var merchant = String(body.merchant || '').trim() || 'Apple Pay';
  var card = String(body.card || '').trim();
  var last4 = (card.match(/(\d{4})\D*$/) || [])[1] || '';
  var datetime = toSgtIso(body.datetime) || nowSgtIso();
  var input = {
    datetime: datetime,
    amount: parsed.amount,
    currency: parsed.currency,
    direction: 'out',
    counterparty: merchant,
    source: 'apple_pay',
    account_last4: last4,
    notes: card ? 'Card: ' + card : '',
    amount_sgd: body.amount_sgd,
  };
  input.dedupe_key = 'ap:' + dedupeKey({ datetime: datetime, amount: parsed.amount, currency: parsed.currency, direction: 'out', counterparty: merchant + '|' + card }).slice(2);
  var res = insertTransaction_(input);
  if (res.status === 'duplicate') return { status: 'duplicate' };
  return { status: 'added', tx: publicTx(res.tx), possibleDuplicateOf: res.tx.dup_of || '' };
}
