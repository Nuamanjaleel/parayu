/*
 * Parayu server: serves the web app and two optional AI endpoints.
 * Zero npm dependencies (Node 18+). The Groq key stays here, never in the browser.
 * Without GROQ_API_KEY the app still runs fully on the built-in rule-based parser.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

// Optional .env loading (the app must also start without it).
(function loadDotEnv() {
  const p = path.join(__dirname, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const PORT = parseInt(process.env.PORT || '3000', 10);
const KEY = (process.env.GROQ_API_KEY || '').trim();
const HAS_KEY = KEY.length > 0 && !/^your|placeholder|changeme/i.test(KEY);
const LLM_MODEL = process.env.GROQ_LLM_MODEL || 'llama-3.3-70b-versatile';
const STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3';
const GROQ = 'https://api.groq.com/openai/v1';
const PUBLIC = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function send(res, status, body, type) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': type || (isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8'),
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Very small per-IP rate limit so a public demo link cannot burn the API key.
const hits = new Map();
function limited(req) {
  const ip = req.socket.remoteAddress || 'x';
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 30;
}

const SYSTEM_PROMPT = `You convert a Kerala shopkeeper's spoken sentence into ONE canonical English command for a ledger app.
The sentence may be Malayalam script, English, or Malayalam typed in English letters (Manglish), mixed in any order, and may contain speech-recognition errors.
Output JSON only: {"canonical": "<command>"}.
Allowed command forms (use exactly these keywords, lowercase):
- credit <customer> <qty> <unit> <item>, <qty> <unit> <item> ...   (goods given on credit / baaki)
- paid <customer> <amount> rs                                     (customer paid money)
- balance <customer>                                              (how much does a customer owe)
- stock <item>                                                    (how much of an item is in stock)
- low stock                                                       (what is running out)
- who not paid this week                                          (list of people who have not paid)
- reminder <customer>                                             (send a payment reminder)
- yes | no | undo
- unknown                                                         (if you cannot tell)
Units: kg, g, litre, bottle, packet, piece. Numbers as digits.
Use customer and item names exactly as given in the lists when they match; otherwise write the new customer name in English letters.
If the sentence says only a first name that matches several customers, write only that first name.`;

async function groqUnderstand(text, customers, items) {
  const user = `Customers: ${customers.join(', ') || '-'}\nItems: ${items.join(', ') || '-'}\nSentence: ${text}`;
  const r = await fetch(`${GROQ}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: LLM_MODEL, temperature: 0, max_tokens: 120,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: user }],
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Object.assign(new Error(`groq ${r.status}`), { status: 502 });
  const j = await r.json();
  const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  const parsed = JSON.parse(content || '{}');
  return String(parsed.canonical || 'unknown').slice(0, 300);
}

async function groqTranscribe(buf, mime) {
  const fd = new FormData();
  const ext = /mp4|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';
  fd.append('file', new Blob([buf], { type: mime || 'audio/webm' }), `speech.${ext}`);
  fd.append('model', STT_MODEL);
  fd.append('language', 'ml');
  fd.append('response_format', 'json');
  fd.append('temperature', '0');
  const r = await fetch(`${GROQ}/audio/transcriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}` }, body: fd, signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw Object.assign(new Error(`groq stt ${r.status}`), { status: 502 });
  const j = await r.json();
  return String(j.text || '').trim();
}

async function api(req, res, url) {
  if (url.pathname === '/api/health') return send(res, 200, { ok: true });
  if (url.pathname === '/api/status') {
    return send(res, 200, { llm: HAS_KEY, stt: HAS_KEY, model: HAS_KEY ? LLM_MODEL : null, message: HAS_KEY ? 'Groq key set' : 'GROQ_API_KEY not set: using the built-in parser and the browser voice' });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  if (!HAS_KEY) return send(res, 503, { error: 'key_not_set', message: 'GROQ_API_KEY not set' });
  if (limited(req)) return send(res, 429, { error: 'rate_limited' });

  if (url.pathname === '/api/understand') {
    const body = JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}');
    const text = String(body.text || '').slice(0, 500);
    if (!text) return send(res, 400, { error: 'empty' });
    const list = v => (Array.isArray(v) ? v.map(String).slice(0, 200) : []);
    const canonical = await groqUnderstand(text, list(body.customers), list(body.items));
    return send(res, 200, { canonical });
  }
  if (url.pathname === '/api/transcribe') {
    const buf = await readBody(req, 6 * 1024 * 1024);
    if (buf.length < 500) return send(res, 400, { error: 'too_short' });
    const text = await groqTranscribe(buf, String(req.headers['content-type'] || 'audio/webm'));
    return send(res, 200, { text });
  }
  return send(res, 404, { error: 'not_found' });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'forbidden');
  fs.stat(file, (err, st) => {
    const target = !err && st.isFile() ? file : path.join(PUBLIC, 'index.html');
    fs.readFile(target, (e, buf) => {
      if (e) return send(res, 500, 'error');
      send(res, 200, buf, MIME[path.extname(target)] || 'application/octet-stream');
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
    serveStatic(req, res, url);
  } catch (err) {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    console.error('[parayu]', req.method, url.pathname, err.message);
    if (!res.headersSent) send(res, status, { error: 'failed', message: err.message });
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Parayu running on http://localhost:${PORT}`);
    console.log(HAS_KEY ? `Groq enabled (${LLM_MODEL}, ${STT_MODEL})` : 'GROQ_API_KEY not set: AI upgrades off, built-in parser on.');
  });
}
module.exports = { server };
