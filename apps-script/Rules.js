/**
 * Rules.js
 * Pure payee-rule matching. A rule is { pattern, category, direction?, type?, to_account? }.
 *  - type 'transfer' with to_account makes matching rows transfers (for example your own
 *    Savings account) instead of giving them a category.
 *  - direction 'in' or 'out' limits a rule to money received or sent (blank: both), so one
 *    friend can map to Split when they pay you and Friends when you pay them.
 *  - Plain pattern: case-insensitive "contains" match, ignoring punctuation and words
 *    like PTE/LTD (so "kopi corner" matches "KOPI CORNER PTE. LTD.").
 *  - Pattern wrapped in slashes, like /^GRAB/ : treated as a regular expression (case-insensitive).
 * Rules are checked top to bottom; the first match wins.
 * Depends on normaliseName() from Dedupe.js (shared global scope in Apps Script).
 */

function matchRule(counterparty, rules, direction) {
  var raw = String(counterparty || '');
  if (!raw.trim() || !rules) return null;
  var norm = normaliseName(raw);
  for (var i = 0; i < rules.length; i++) {
    var rule = rules[i];
    if (!rule || !rule.pattern) continue;
    var isTransfer = rule.type === 'transfer' && rule.to_account;
    if (!rule.category && !isTransfer) continue;
    if (rule.active === false) continue;
    if (direction && rule.direction && rule.direction !== direction) continue;
    if (ruleMatches_(String(rule.pattern), raw, norm)) return rule;
  }
  return null;
}

/** The category a payee rule gives, or '' (transfer rules give no category). */
function matchCategory(counterparty, rules, direction) {
  var rule = matchRule(counterparty, rules, direction);
  return rule && rule.type !== 'transfer' ? String(rule.category || '') : '';
}

function ruleMatches_(pattern, raw, norm) {
  var p = pattern.trim();
  var re = p.match(/^\/(.+)\/([a-z]*)$/);
  if (re) {
    try {
      var flags = re[2].indexOf('i') === -1 ? re[2] + 'i' : re[2];
      return new RegExp(re[1], flags).test(raw);
    } catch (e) {
      return false;
    }
  }
  var np = normaliseName(p);
  if (!np) return false;
  return (' ' + norm + ' ').indexOf(' ' + np + ' ') !== -1 || norm.replace(/ /g, '').indexOf(np.replace(/ /g, '')) !== -1;
}

/**
 * Which account an Apple Pay card belongs to. mapText is Config card_account_map, lines or
 * commas of "card words=Account" (for example "YouTrip=YouTrip"); the first entry whose words
 * appear in the card name wins. Anything else is Spending.
 */
function accountForCard(card, mapText) {
  var name = String(card || '').toLowerCase();
  var text = String(mapText === undefined || mapText === null || mapText === '' ? 'YouTrip=YouTrip' : mapText);
  if (!name) return 'Spending';
  var entries = text.split(/[\n,;]+/);
  for (var i = 0; i < entries.length; i++) {
    var parts = entries[i].split('=');
    if (parts.length !== 2) continue;
    var words = parts[0].trim().toLowerCase();
    var account = parts[1].trim();
    if (!words) continue;
    var match = ['Spending', 'YouTrip', 'Savings'].filter(function (a) { return a.toLowerCase() === account.toLowerCase(); })[0];
    if (match && name.indexOf(words) !== -1) return match;
  }
  return 'Spending';
}

/** The pattern saved when you tick "always use this category for this payee". */
function rulePatternFor(counterparty) {
  return normaliseName(counterparty);
}
