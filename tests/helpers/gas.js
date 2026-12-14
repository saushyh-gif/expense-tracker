// Runs every apps-script/*.js file inside one shared scope, the way Apps Script does,
// with small in-memory fakes for the Google services the code uses.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const SRC = path.join(__dirname, '..', '..', 'apps-script');

// Any method call returns the same object, so formatting chains like
// range.setNumberFormat(...).setFontWeight(...) work without being modelled.
function chain(extra = {}) {
  const proxy = new Proxy(function () {}, {
    get(_t, key) {
      if (key in extra) return extra[key];
      if (key === 'then') return undefined;
      return () => proxy;
    },
    apply() { return proxy; },
  });
  return proxy;
}

function colToNum(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

class FakeRange {
  constructor(sheet, row, col, numRows, numCols) {
    Object.assign(this, { sheet, row, col, numRows, numCols });
    return new Proxy(this, {
      get(target, key) {
        if (key in target) return target[key];
        if (typeof key === 'symbol') return undefined;
        return () => target._proxy;
      },
    });
  }
  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.numRows; }
  getNumColumns() { return this.numCols; }
  getSheet() { return this.sheet; }
  getValues() {
    const out = [];
    for (let r = 0; r < this.numRows; r++) {
      const row = [];
      for (let c = 0; c < this.numCols; c++) row.push(this.sheet._get(this.row + r, this.col + c));
      out.push(row);
    }
    return out;
  }
  getValue() { return this.sheet._get(this.row, this.col); }
  setValues(values) {
    if (values.length !== this.numRows || values.some((r) => r.length !== this.numCols)) {
      throw new Error(`setValues size mismatch: range ${this.numRows}x${this.numCols}, data ${values.length}x${values[0] && values[0].length}`);
    }
    values.forEach((r, i) => r.forEach((v, j) => this.sheet._set(this.row + i, this.col + j, v)));
    return this;
  }
  setValue(v) { this.sheet._set(this.row, this.col, v); return this; }
  setFormula(f) { return this.setValue(f); }
  setFormulas(fs2) { return this.setValues(fs2); }
  getFormula() { const v = this.getValue(); return typeof v === 'string' && v.startsWith('=') ? v : ''; }
  getA1Notation() { return `R${this.row}C${this.col}`; }
}

class FakeSheet {
  constructor(name) { this.name = name; this.rows = []; this.frozen = 0; }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  _get(r, c) { const row = this.rows[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
  _set(r, c, v) {
    while (this.rows.length < r) this.rows.push([]);
    const row = this.rows[r - 1];
    while (row.length < c) row.push('');
    row[c - 1] = v;
  }
  getLastRow() {
    for (let i = this.rows.length - 1; i >= 0; i--) if (this.rows[i].some((v) => v !== '' && v !== null)) return i + 1;
    return 0;
  }
  getLastColumn() {
    let max = 0;
    for (const row of this.rows) for (let j = row.length - 1; j >= max; j--) if (row[j] !== '' && row[j] !== null) { max = j + 1; break; }
    return max;
  }
  getMaxRows() { return Math.max(1000, this.rows.length); }
  getMaxColumns() { return Math.max(26, this.getLastColumn()); }
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      const m = a.match(/^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i);
      const r1 = m[2] ? +m[2] : 1;
      const c1 = colToNum(m[1]);
      const c2 = m[3] ? colToNum(m[3]) : c1;
      const r2 = m[4] ? +m[4] : (m[3] ? this.getMaxRows() : r1);
      return this._range(r1, c1, r2 - r1 + 1, c2 - c1 + 1);
    }
    return this._range(a, b, c || 1, d || 1);
  }
  _range(r, c, nr, nc) { const range = new FakeRange(this, r, c, nr, nc); range._proxy = range; return range; }
  appendRow(values) { const r = this.getLastRow() + 1; values.forEach((v, j) => this._set(r, j + 1, v)); return this; }
  setFrozenRows(n) { this.frozen = n; return this; }
  deleteRow(r) { this.rows.splice(r - 1, 1); return this; }
  clear() { this.rows = []; return this; }
  hideSheet() { this.hidden = true; return this; }
  copyTo(ss) {
    const c = ss.insertSheet('Copy of ' + this.name);
    c.rows = this.rows.map((r) => r.slice());
    return c;
  }
  // Rows as plain objects keyed by the header row, handy for assertions.
  objects() {
    const [head, ...body] = this.getDataRange().getValues();
    return body.filter((r) => r.some((v) => v !== '')).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
}
// Unknown sheet methods (formatting, protection, conditional formats) are accepted and ignored.
const sheetProxyHandler = {
  get(target, key) {
    if (key in target) return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
    if (typeof key === 'symbol') return undefined;
    return () => chain();
  },
};

class FakeSpreadsheet {
  constructor(name = 'Expense Tracker') { this.sheets = []; this.tz = 'Etc/GMT'; this.locale = 'en_US'; this.name = name; this.copies = []; this.copyFails = false; }
  getId() { return 'fake-spreadsheet'; }
  getName() { return this.name; }
  getUrl() { return 'https://example.invalid/' + encodeURIComponent(this.name); }
  // Full copy in "Drive". Set copyFails = true to test the in-file backup fallback.
  copy(name) {
    if (this.copyFails) throw new Error('Drive copy not allowed');
    const c = new FakeSpreadsheet(name);
    for (const s of this.sheets) { const n = c.insertSheet(s.getName()); n.rows = s.rows.map((r) => r.slice()); }
    this.copies.push(c);
    return c;
  }
  getSheets() { return this.sheets.slice(); }
  getSheetByName(n) { return this.sheets.find((s) => s.getName() === n) || null; }
  insertSheet(name) {
    const s = new Proxy(new FakeSheet(name), sheetProxyHandler);
    this.sheets.push(s);
    return s;
  }
  deleteSheet(sheet) { this.sheets = this.sheets.filter((s) => s !== sheet); }
  setSpreadsheetTimeZone(tz) { this.tz = tz; }
  getSpreadsheetTimeZone() { return this.tz; }
  setSpreadsheetLocale(l) { this.locale = l; }
  getSpreadsheetLocale() { return this.locale; }
  setActiveSheet(s) { this.active = s; }
  moveActiveSheet(pos) { const i = this.sheets.indexOf(this.active); if (i >= 0) { this.sheets.splice(i, 1); this.sheets.splice(pos - 1, 0, this.active); } }
  toast() {}
}

function b64url(text) {
  return Buffer.from(text, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

class FakeGmail {
  constructor() { this.messages = new Map(); this.queries = []; this.getCalls = 0; }
  add({ id, from, subject, body, receivedAt, html = false }) {
    const internalDate = String(new Date(receivedAt).getTime());
    this.messages.set(id, {
      id,
      threadId: id,
      internalDate,
      payload: {
        mimeType: 'multipart/alternative',
        headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }],
        parts: [{ mimeType: html ? 'text/html' : 'text/plain', body: { data: b64url(body) } }],
      },
    });
  }
  get Users() {
    const self = this;
    return {
      Messages: {
        list(user, opts = {}) {
          self.queries.push(opts.q);
          let ids = [...self.messages.keys()].reverse();
          // Opt-in (honourNewerThan = true): filter like real Gmail so window bugs show up in tests.
          const nt = self.honourNewerThan && /newer_than:(\d+)d/.exec(opts.q || '');
          if (nt) ids = ids.filter((id) => Number(self.messages.get(id).internalDate) >= Date.now() - Number(nt[1]) * 86400000);
          const start = opts.pageToken ? Number(opts.pageToken) : 0;
          const size = opts.maxResults || 100;
          const page = ids.slice(start, start + size).map((id) => ({ id, threadId: id }));
          const res = { messages: page, resultSizeEstimate: ids.length };
          if (start + size < ids.length) res.nextPageToken = String(start + size);
          return res;
        },
        get(user, id) {
          self.getCalls++;
          const m = self.messages.get(id);
          if (!m) throw new Error('Not found: ' + id);
          return JSON.parse(JSON.stringify(m));
        },
      },
    };
  }
}

function makeGas(options = {}) {
  const spreadsheet = new FakeSpreadsheet();
  const gmail = new FakeGmail();
  const props = new Map(Object.entries(options.properties || {}));
  const triggers = [];
  const logs = [];
  let uuidCounter = 0;
  const lockStats = { acquired: 0, released: 0 };

  const Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest(_alg, text) {
      return [...crypto.createHash('sha256').update(String(text), 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b));
    },
    getUuid() { uuidCounter++; return crypto.randomUUID(); },
    formatDate(d, tz, fmt) {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
      return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
    },
    base64DecodeWebSafe(s) { return [...Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')]; },
    newBlob(bytes) { return { getDataAsString: () => Buffer.from(bytes).toString('utf8') }; },
    sleep() {},
  };

  const context = {
    console,
    SpreadsheetApp: {
      getActive: () => spreadsheet,
      getActiveSpreadsheet: () => spreadsheet,
      newDataValidation: () => chain({ build: () => ({ kind: 'validation' }) }),
      newConditionalFormatRule: () => chain({ build: () => ({ kind: 'conditional' }) }),
      flush() {},
      BorderStyle: {},
    },
    Gmail: gmail,
    Utilities,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { props.set(k, String(v)); },
        deleteProperty: (k) => { props.delete(k); },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock() { lockStats.acquired++; },
        tryLock() { lockStats.acquired++; return true; },
        releaseLock() { lockStats.released++; },
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      createTextOutput(text) {
        return { content: text, setMimeType() { return this; }, getContent() { return this.content; } };
      },
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger(handler) {
        const spec = { handler };
        const builder = {
          timeBased() { spec.type = 'time'; return builder; },
          everyMinutes(n) { spec.everyMinutes = n; return builder; },
          create() {
            const t = { ...spec, getHandlerFunction: () => handler, getUniqueId: () => String(triggers.length) };
            triggers.push(t);
            return t;
          },
        };
        return builder;
      },
    },
    Logger: { log: (...a) => logs.push(a.join(' ')) },
    Session: { getScriptTimeZone: () => 'Asia/Singapore' },
  };
  vm.createContext(context);

  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort();
  for (const f of files) {
    vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), context, { filename: f });
  }

  return {
    context,
    spreadsheet,
    gmail,
    props,
    triggers,
    logs,
    lockStats,
    // Read any global (functions, var or const) from the shared script scope.
    get: (name) => vm.runInContext(name, context),
    // Call a global function with JSON-safe arguments and get a JSON-safe result (avoids cross-realm surprises).
    call: (name, ...args) => {
      context.__args = JSON.parse(JSON.stringify(args));
      return JSON.parse(JSON.stringify(vm.runInContext(`${name}.apply(null, __args)`, context) ?? null));
    },
    sheet: (name) => spreadsheet.getSheetByName(name),
  };
}

module.exports = { makeGas, FakeSpreadsheet };
