// Server side of accounts: anchors, wallets, the daily rate snapshot and bootstrap.
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { makeGas } = require('./helpers/gas');

function env() {
  const gas = makeGas();
  gas.call('setupSheet');
  return gas;
}

describe('balances you enter (anchors)', () => {
  let gas;
  beforeEach(() => { gas = env(); });

  test('setAnchor saves one row and returns it; deleteAnchor undoes it', () => {
    const res = gas.call('apiSetAnchor_', { account: 'Spending', currency: 'sgd', balance: '842.555', note: 'payday' });
    assert.match(res.anchor.id, /^an_[0-9a-f]{12}$/);
    assert.equal(res.anchor.currency, 'SGD');
    assert.equal(res.anchor.balance, 842.56);
    assert.match(res.anchor.datetime, /\+08:00$/);
    assert.equal(gas.sheet('BalanceAnchors').objects().length, 1);
    assert.equal(gas.call('apiDeleteAnchor_', { id: res.anchor.id }).anchors.length, 0);
  });

  test('negative balances are allowed (overdrawn), but not text or blanks', () => {
    assert.equal(gas.call('apiSetAnchor_', { account: 'Spending', currency: 'SGD', balance: -12.5 }).anchor.balance, -12.5);
    assert.throws(() => gas.call('apiSetAnchor_', { account: 'Spending', currency: 'SGD', balance: '' }), /must be a number/);
    assert.throws(() => gas.call('apiSetAnchor_', { account: 'Spending', currency: 'SGD', balance: 'lots' }), /must be a number/);
  });

  test('only tracked wallets: not Savings, not a wallet you do not have', () => {
    assert.throws(() => gas.call('apiSetAnchor_', { account: 'Savings', currency: 'SGD', balance: 1 }), /Spending and YouTrip only/);
    assert.throws(() => gas.call('apiSetAnchor_', { account: 'YouTrip', currency: 'EUR', balance: 1 }), /no YouTrip EUR wallet/);
    assert.ok(gas.call('apiSetAnchor_', { account: 'YouTrip', currency: 'JPY', balance: 15000 }).anchor);
  });
});

describe('YouTrip wallets', () => {
  test('add, hide and bring back a wallet; nothing is deleted', () => {
    const gas = env();
    let accts = gas.call('apiSaveWallet_', { currency: 'eur' }).accounts;
    assert.ok(accts.find((a) => a.account === 'YouTrip' && a.currency === 'EUR' && a.tracked));
    gas.call('apiSetAnchor_', { account: 'YouTrip', currency: 'EUR', balance: 40 });
    accts = gas.call('apiRemoveWallet_', { currency: 'EUR' }).accounts;
    assert.equal(accts.find((a) => a.currency === 'EUR').tracked, false);
    assert.equal(gas.sheet('BalanceAnchors').objects().length, 1, 'its balances stay');
    const rows = gas.sheet('Accounts').objects().length;
    gas.call('apiSaveWallet_', { currency: 'EUR' });
    assert.equal(gas.sheet('Accounts').objects().length, rows, 'adding again reuses the row');
  });

  test('refuses unknown currencies and removing the SGD wallet', () => {
    const gas = env();
    assert.throws(() => gas.call('apiSaveWallet_', { currency: 'XYZ' }), /Pick one of/);
    assert.throws(() => gas.call('apiRemoveWallet_', { currency: 'SGD' }), /cannot be removed/);
  });
});

describe('daily rate snapshot', () => {
  test('copies valid live rates, keeps the old snapshot when a rate is missing', () => {
    const gas = env();
    const fx = gas.sheet('FX');
    const col = (h) => fx.getRange(1, 1, 1, 10).getValues()[0].indexOf(h) + 1;
    // The fake Sheet keeps formulas as text; real Sheets returns the number. Start from blanks.
    fx.objects().forEach((_, i) => fx.getRange(i + 2, col('rate_to_sgd')).setValue(''));
    assert.equal(gas.call('snapshotRates'), 0); // adds the snapshot columns, copies nothing
    const row = (cur) => fx.objects().findIndex((r) => r.currency === cur) + 2;
    fx.getRange(row('JPY'), col('rate_to_sgd')).setValue(0.0089);
    fx.getRange(row('USD'), col('rate_to_sgd')).setValue(1.34);
    assert.equal(gas.call('snapshotRates'), 2);
    assert.deepEqual(gas.call('readRateSnapshot'), { USD: 1.34, JPY: 0.0089 });
    fx.getRange(row('USD'), col('rate_to_sgd')).setValue('');
    fx.getRange(row('JPY'), col('rate_to_sgd')).setValue(0.009);
    gas.call('snapshotRates');
    const snap = gas.call('readRateSnapshot');
    assert.equal(snap.USD, 1.34, 'USD keeps yesterday\'s snapshot');
    assert.equal(snap.JPY, 0.009);
    assert.match(String(gas.call('readConfig').rates_as_of), /\+08:00$/);
  });

  test('the email job takes it once a day, and a failure never stops email import', () => {
    const gas = env();
    gas.call('ingestEmails');
    const first = gas.call('readConfig').rates_as_of;
    gas.call('ingestEmails');
    assert.equal(gas.call('readConfig').rates_as_of, first);
    gas.context.snapshotRates = () => { throw new Error('boom'); };
    gas.call('setConfigValue', 'rates_as_of', '2026-01-01T00:00:00+08:00');
    assert.equal(gas.call('ingestEmails').errors, 0);
  });
});

describe('bootstrap', () => {
  test('includes accounts, anchors, rates and when rates were taken', () => {
    const gas = env();
    gas.call('apiSetAnchor_', { account: 'Spending', currency: 'SGD', balance: 100 });
    const b = gas.call('apiBootstrap_', {});
    assert.equal(b.accounts.length, 5);
    assert.equal(b.anchors.length, 1);
    assert.equal(typeof b.rates, 'object');
    assert.ok('rates_as_of' in b.config);
  });
});
