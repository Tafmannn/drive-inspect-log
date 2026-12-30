/**
 * The Google Apps Script the owner pastes into their own Google account. It can
 * only read Gmail (gmail.readonly) and only looks at mail from Movex.
 * Tested against a stand-in for Google's services in src/test/movex-gmail-script.test.ts.
 */
export const INTAKE_MANIFEST = JSON.stringify(
  {
    timeZone: "Europe/London",
    runtimeVersion: "V8",
    exceptionLogging: "STACKDRIVER",
    dependencies: { enabledAdvancedServices: [{ userSymbol: "Gmail", serviceId: "gmail", version: "v1" }] },
    oauthScopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/script.external_request",
      "https://www.googleapis.com/auth/script.scriptapp",
    ],
  },
  null,
  2,
);

export function intakeUrl(supabaseUrl: string): string {
  return `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/movex-intake`;
}

export function buildIntakeScript(url: string, key: string): string {
  return `// Axentra: sends Movex job and invoice emails to your Axentra account.
// Keep this private: the key below lets it add Movex jobs and invoices.
const AXENTRA_URL = ${JSON.stringify(url)};
const AXENTRA_KEY = ${JSON.stringify(key)};
const SENDER = 'no-reply@movex.co.uk';
const WANTED = /offer has been accepted|^Movex - Paid Invoice$|cancelled/i;

// Run this once. It checks now, then every 10 minutes.
function start() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('checkMovex').timeBased().everyMinutes(10).create();
  checkMovex();
}

function checkMovex() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const started = Date.now();
    const props = PropertiesService.getScriptProperties();
    const done = JSON.parse(props.getProperty('done') || '[]');
    const days = done.length ? 7 : 35; // the first run also picks up the last five weeks
    const found = [];
    let page;
    do {
      const r = Gmail.Users.Messages.list('me', { q: 'from:' + SENDER + ' newer_than:' + days + 'd (subject:accepted OR subject:"Paid Invoice" OR subject:cancelled)', maxResults: 100, pageToken: page });
      (r.messages || []).forEach(function (m) { found.push(m.id); });
      page = r.nextPageToken;
    } while (page);
    // Oldest first, so a job is known before its invoice arrives.
    const todo = found.reverse().filter(function (id) { return done.indexOf(id) < 0; });
    let sent = 0;
    for (let i = 0; i < todo.length && Date.now() - started < 240000; i++) {
      if (!sendOne(todo[i])) break; // try again next time
      done.push(todo[i]);
      props.setProperty('done', JSON.stringify(done.slice(-350)));
      sent++;
    }
    post({ done: true });
    console.log('Movex emails sent to Axentra: ' + sent + ' of ' + todo.length);
  } finally {
    lock.releaseLock();
  }
}

// True when this email is dealt with, false to try it again later.
function sendOne(id) {
  const m = Gmail.Users.Messages.get('me', id, { format: 'full' });
  const subject = header(m, 'Subject');
  const from = (/<([^>]+)>/.exec(header(m, 'From')) || [null, header(m, 'From')])[1].trim().toLowerCase();
  if (from !== SENDER || !WANTED.test(subject)) return true;
  const mail = { messageId: id, subject: subject, from: from, receivedAt: new Date(Number(m.internalDate)).toISOString(), authentic: isAuthentic(m), html: '' };
  parts(m.payload).forEach(function (p) {
    if (p.mimeType === 'text/html' && p.body && p.body.data) mail.html += Utilities.newBlob(bytes(p.body.data)).getDataAsString('UTF-8');
    if (/\\.pdf$/i.test(p.filename || '') && p.body && p.body.attachmentId && /Paid Invoice/i.test(subject)) {
      mail.pdf = Utilities.base64Encode(bytes(Gmail.Users.Messages.Attachments.get('me', id, p.body.attachmentId).data));
    }
  });
  if (/Paid Invoice/i.test(subject)) mail.html = '';
  return post(mail);
}

function post(body) {
  const r = UrlFetchApp.fetch(AXENTRA_URL, { method: 'post', contentType: 'application/json', headers: { 'x-movex-key': AXENTRA_KEY }, payload: JSON.stringify(body), muteHttpExceptions: true });
  const code = r.getResponseCode();
  if (code === 401) throw new Error('Axentra did not accept the key. Create a new one on the Movex page in Axentra.');
  if (code === 200 && JSON.parse(r.getContentText()).ok === false) console.warn('Axentra could not use an email: ' + r.getContentText());
  return code === 200 || code === 400 || code === 413;
}

// Gmail's own check that the email really came from Movex.
function isAuthentic(m) {
  const own = (m.payload.headers || []).filter(function (h) { return /^authentication-results$/i.test(h.name) && /^\\s*mx\\.google\\.com;/i.test(h.value); })[0];
  return !!own && (/\\bdmarc=pass\\b[^;]*\\bheader\\.from=movex\\.co\\.uk(?=[\\s;]|$)/i.test(own.value) || /\\bdkim=pass\\s+header\\.i=(?:[^\\s;@]*@)?movex\\.co\\.uk(?=[\\s;]|$)/i.test(own.value));
}

function header(m, name) {
  const h = (m.payload.headers || []).filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
  return h ? h.value : '';
}

function parts(p) { return [p].concat.apply([p], (p.parts || []).map(parts)); }

function bytes(data) { return typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data; }
`;
}
