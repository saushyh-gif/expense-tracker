// Loads an email fixture: header lines (From, Subject, Received), a line with "---", then the body.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'fixtures');

function loadEmail(name) {
  const raw = fs.readFileSync(path.join(DIR, name), 'utf8').replace(/\r\n/g, '\n');
  const split = raw.indexOf('\n---\n');
  if (split === -1) throw new Error(`Fixture ${name} is missing the --- separator`);
  const headers = {};
  for (const line of raw.slice(0, split).split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return {
    from: headers.from || '',
    subject: headers.subject || '',
    receivedAt: headers.received || '',
    body: raw.slice(split + 5),
  };
}

function listFixtures() {
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.txt'));
}

module.exports = { loadEmail, listFixtures };
