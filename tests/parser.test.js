const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { parseDbsAlert, inferYear } = require('../apps-script/Parser.js');
const { loadEmail, listFixtures } = require('./helpers/fixtures');

const parse = (name) => parseDbsAlert(loadEmail(name));

describe('known formats (masked samples from the brief)', () => {
  test('NETS Scan & Pay', () => {
    assert.deepEqual(parse('nets.txt'), {
      ignored: false,
      kind: 'nets',
      source: 'dbs_nets',
      direction: 'out',
      amount: 0.3,
      currency: 'SGD',
      datetime: '2026-12-10T02:54:00+08:00',
      counterparty: 'MERCHANT NAME',
      account_last4: '0000',
      ref: '634400235594611',
    });
  });

  test('PayNow received', () => {
    assert.deepEqual(parse('paynow-received.txt'), {
      ignored: false,
      kind: 'paynow_in',
      source: 'dbs_paynow_in',
      direction: 'in',
      amount: 120,
      currency: 'SGD',
      datetime: '2026-12-11T16:01:00+08:00',
      counterparty: 'SENDER NAME',
      account_last4: '0000',
      ref: '1796975972121232783900C100000000000',
    });
  });

  test('PayNow sent (no Transaction Ref, kids account label)', () => {
    assert.deepEqual(parse('paynow-sent.txt'), {
      ignored: false,
      kind: 'paynow_out',
      source: 'dbs_paynow_out',
      direction: 'out',
      amount: 19.2,
      currency: 'SGD',
      datetime: '2026-12-11T20:06:00+08:00',
      counterparty: 'PAYEE NAME',
      account_last4: '0000',
      ref: '',
    });
  });
});

describe('formats found in the real mailbox (Milestone 0, masked)', () => {
  test('FAST Interbank Funds Transfer (HTML table layout) is an outgoing bank transfer', () => {
    assert.deepEqual(parse('fast-transfer-html.txt'), {
      ignored: false,
      kind: 'fast_out',
      source: 'dbs_fast_out',
      direction: 'out',
      amount: 1000,
      currency: 'SGD',
      datetime: '2026-10-14T17:13:00+08:00',
      counterparty: 'ACCOUNT HOLDER A/C ending 1111',
      account_last4: '0000',
      ref: '17919692194585590000',
    });
  });

  test('a FAST transfer that did not complete is ignored', () => {
    const email = loadEmail('fast-transfer-html.txt');
    email.body = email.body.replace('We are pleased to confirm that the transaction was completed.', 'Your transaction is being processed.');
    assert.deepEqual(parseDbsAlert(email), { ignored: true, reason: 'not_completed' });
  });
});

describe('edge cases', () => {
  test('thousands separator and trailing footer text after the merchant', () => {
    const r = parse('nets-thousands-trailing-text.txt');
    assert.equal(r.amount, 1234.5);
    assert.equal(r.counterparty, 'KOPI CORNER PTE LTD');
    assert.equal(r.account_last4, '4321');
    assert.equal(r.datetime, '2026-03-05T12:30:00+08:00');
  });

  test('PayNow received with thousands separator, alternate sender address', () => {
    const r = parse('paynow-received-thousands.txt');
    assert.equal(r.amount, 2500);
    assert.equal(r.counterparty, 'TUITION PARENT');
    assert.equal(r.account_last4, '5678');
    assert.equal(r.datetime, '2026-07-01T09:00:00+08:00');
  });

  test('year rollover: 31 Dec alert received on 1 Jan belongs to the previous year', () => {
    const r = parse('paynow-sent-year-rollover.txt');
    assert.equal(r.datetime, '2026-12-31T23:58:00+08:00');
    assert.equal(r.amount, 45);
    assert.equal(r.counterparty, 'JOHN TAN');
    assert.equal(r.account_last4, '1111');
  });

  test('year rollover: 1 Jan alert stamped 31 Dec belongs to the next year', () => {
    const r = parse('nets-clock-skew-new-year.txt');
    assert.equal(r.datetime, '2027-01-01T00:02:00+08:00');
  });

  test('HTML-only body with entities', () => {
    const r = parse('nets-html.txt');
    assert.equal(r.kind, 'nets');
    assert.equal(r.amount, 12.9);
    assert.equal(r.counterparty, 'A&W RESTAURANT');
    assert.equal(r.account_last4, '2468');
    assert.equal(r.ref, '777888999000111');
    assert.equal(r.datetime, '2026-12-12T13:04:00+08:00');
  });

  test('subject is ignored when classifying (generic subject still parses)', () => {
    const email = loadEmail('nets.txt');
    email.subject = 'iBanking Alerts';
    assert.equal(parseDbsAlert(email).kind, 'nets');
  });
});

describe('emails that must be ignored safely', () => {
  const cases = {
    'otp.txt': 'unrecognised',
    'contact-details.txt': 'unrecognised',
    'edocument.txt': 'unrecognised',
    'paynow-sent-failed.txt': 'not_completed',
    'malformed-amount.txt': 'no_amount',
    'unknown-sender.txt': 'sender',
  };
  for (const [file, reason] of Object.entries(cases)) {
    test(`${file} -> ${reason}`, () => {
      assert.deepEqual(parse(file), { ignored: true, reason });
    });
  }

  test('empty or missing input does not throw', () => {
    assert.deepEqual(parseDbsAlert(), { ignored: true, reason: 'sender' });
    assert.deepEqual(parseDbsAlert({ from: 'ibanking.alert@dbs.com' }), { ignored: true, reason: 'unrecognised' });
  });
});

describe('inferYear', () => {
  const ms = (iso) => new Date(iso).getTime();
  test('same month', () => assert.equal(inferYear(11, ms('2026-12-10T00:00:00+08:00')), 2026));
  test('alert Dec, email Jan', () => assert.equal(inferYear(11, ms('2027-01-02T00:00:00+08:00')), 2026));
  test('alert Jan, email Dec', () => assert.equal(inferYear(0, ms('2026-12-31T23:00:00+08:00')), 2027));
  test('uses SGT, not UTC: 1 Jan 01:00 SGT is still 31 Dec in UTC', () => {
    assert.equal(inferYear(0, ms('2027-01-01T01:00:00+08:00')), 2027);
  });
});

test('every fixture parses without throwing', () => {
  for (const f of listFixtures()) {
    const r = parse(f);
    assert.equal(typeof r.ignored, 'boolean', f);
  }
});
