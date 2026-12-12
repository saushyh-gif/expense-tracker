/**
 * Rules.js
 * Pure payee-rule matching. A rule is { pattern, category }.
 *  - Plain pattern: case-insensitive "contains" match, ignoring punctuation and words
 *    like PTE/LTD (so "kopi corner" matches "KOPI CORNER PTE. LTD.").
 *  - Pattern wrapped in slashes, like /^GRAB/ : treated as a regular expression (case-insensitive).
 * Rules are checked top to bottom; the first match wins.
 * Depends on normaliseName() from Dedupe.js (shared global scope in Apps Script).
 */

function matchCategory(counterparty, rules) {
  var raw = String(counterparty || '');
  if (!raw.trim() || !rules) return '';
  var norm = normaliseName(raw);
  for (var i = 0; i < rules.length; i++) {
    var rule = rules[i];
    if (!rule || !rule.pattern || !rule.category) continue;
    if (rule.active === false) continue;
    if (ruleMatches_(String(rule.pattern), raw, norm)) return String(rule.category);
  }
  return '';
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

/** The pattern saved when you tick "always use this category for this payee". */
function rulePatternFor(counterparty) {
  return normaliseName(counterparty);
}
