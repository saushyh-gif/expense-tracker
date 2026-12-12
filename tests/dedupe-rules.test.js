const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { makeGas } = require('./helpers/gas');

const gas = makeGas();
const call = gas.call;

describe('dedupeKey', () => {
  test('uses the Transaction Ref when present', () => {
    assert.equal(call('dedupeKey', { ref: '634400235594611', amount: 0.3 }), 'ref:634400235594611');
  });

  test('hash is stable and ignores punctuation and PTE LTD in names', () => {
    const a = { datetime: '2026-12-11T20:06:00+08:00', amount: 19.2, currency: 'SGD', direction: 'out', counterparty: 'Payee Name Pte. Ltd.' };
    const b = { ...a, counterparty: 'PAYEE NAME' };
    const k = call('dedupeKey', a);
    assert.match(k, /^h:[0-9a-f]{40}$/);
    assert.equal(call('dedupeKey', b), k);
  });

  test('hash differs when amount or time differs', () => {
    const a = { datetime: '2026-12-11T20:06:00+08:00', amount: 19.2, counterparty: 'X' };
    assert.notEqual(call('dedupeKey', a), call('dedupeKey', { ...a, amount: 19.3 }));
    assert.notEqual(call('dedupeKey', a), call('dedupeKey', { ...a, datetime: '2026-12-11T20:07:00+08:00' }));
  });

  test('Apps Script digest path matches Node crypto', () => {
    const expected = require('node:crypto').createHash('sha256').update('hello', 'utf8').digest('hex');
    assert.equal(call('sha256Hex', 'hello'), expected);
  });
});

describe('nameSimilarity', () => {
  test('identical after normalising', () => assert.equal(call('nameSimilarity', 'Kopi Corner Pte Ltd', 'KOPI CORNER'), 1));
  test('contained', () => assert.ok(call('nameSimilarity', 'STARBUCKS', 'STARBUCKS COFFEE NEX') >= 0.9));
  test('unrelated', () => assert.ok(call('nameSimilarity', 'GRAB', 'NTUC FAIRPRICE') < 0.5));
});

describe('findLikelyDuplicate', () => {
  const existing = [
    { id: 'a', datetime: '2026-12-12T13:04:00+08:00', amount: 12.9, currency: 'SGD', amount_sgd: 12.9, direction: 'out', source: 'manual', counterparty: 'A&W', deleted: false, dup_of: '' },
    { id: 'b', datetime: '2026-12-12T13:04:00+08:00', amount: 5, currency: 'SGD', amount_sgd: 5, direction: 'out', source: 'manual', counterparty: 'Toast Box', deleted: false, dup_of: '' },
  ];
  const incoming = { id: 'n', datetime: '2026-12-12T13:07:00+08:00', amount: 12.9, currency: 'SGD', direction: 'out', source: 'apple_pay', counterparty: 'A&W RESTAURANT' };

  test('same amount, 3 minutes apart, similar merchant, different source -> flagged', () => {
    assert.equal(call('findLikelyDuplicate', incoming, existing, {}), 'a');
  });
  test('outside the time window -> not flagged', () => {
    assert.equal(call('findLikelyDuplicate', { ...incoming, datetime: '2026-12-12T13:30:00+08:00' }, existing, {}), '');
  });
  test('same source -> not flagged (two real purchases)', () => {
    assert.equal(call('findLikelyDuplicate', { ...incoming, source: 'manual' }, existing, {}), '');
  });
  test('different amount -> not flagged', () => {
    assert.equal(call('findLikelyDuplicate', { ...incoming, amount: 12.8 }, existing, {}), '');
  });
  test('deleted rows are ignored', () => {
    const rows = [{ ...existing[0], deleted: true }];
    assert.equal(call('findLikelyDuplicate', incoming, rows, {}), '');
  });
  test('foreign currency compares on SGD value when both have it', () => {
    const rows = [{ ...existing[0], amount: 1200, currency: 'JPY', amount_sgd: 10.8 }];
    assert.equal(call('findLikelyDuplicate', { ...incoming, amount: 10.8, currency: 'SGD' }, rows, {}), 'a');
  });
});

describe('payee rules', () => {
  const rules = [
    { pattern: 'kopi corner', category: 'Food' },
    { pattern: '/^GRAB\\*?\\s*RIDE/', category: 'Transport' },
    { pattern: 'GRAB', category: 'Food' },
    { pattern: '/[unclosed/', category: 'Broken' },
  ];
  test('plain contains ignores case and PTE LTD', () => assert.equal(call('matchCategory', 'KOPI CORNER PTE. LTD.', rules), 'Food'));
  test('regex rule, first match wins', () => assert.equal(call('matchCategory', 'GRAB* RIDE 1234', rules), 'Transport'));
  test('falls through to later rule', () => assert.equal(call('matchCategory', 'GRABFOOD', rules), 'Food'));
  test('no match -> blank (Needs categorising)', () => assert.equal(call('matchCategory', 'UNKNOWN SHOP', rules), ''));
  test('invalid regex never throws', () => assert.equal(call('matchCategory', '[unclosed', [rules[3]]), ''));
  test('plain patterns also match inside a word, like GRAB in GRABFOOD', () => assert.equal(call('matchCategory', 'KOPITIAM', [{ pattern: 'TIA', category: 'X' }]), 'X'));
  test('pattern saved for a payee', () => assert.equal(call('rulePatternFor', 'Kopi Corner Pte Ltd'), 'KOPI CORNER'));
});
