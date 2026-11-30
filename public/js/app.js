/* Parayu UI: voice in, engine, voice out, and every fallback. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const { createEngine, money, fmtQty } = window.ParayuEngine;
  const STORE_KEY = 'parayu-data-v1';

  // ---------- storage (localStorage can throw in private modes) ----------
  const store = {
    load() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; } },
    save(d) { try { localStorage.setItem(STORE_KEY, JSON.stringify(d)); } catch (e) { /* keep in memory */ } },
  };
  const engine = createEngine({ store });
  store.save(engine.data);

  const ui = {
    mic: $('mic'), heard: $('heard'), reply: $('reply'), card: $('card'), options: $('options'),
    banner: $('banner'), panel: $('tabpanel'), aiChip: $('aiChip'), tap: $('tap'), demo: $('demo'),
  };
  let tab = 'dues';
  let fails = 0;
  let listening = false;
  let server = { llm: false, stt: false };
  let lastResult = null;
  let micDenied = false;

  // ---------- banners ----------
  const banners = {};
  function setBanner(key, text, bad) {
    if (text) banners[key] = { text, bad }; else delete banners[key];
    const all = Object.values(banners);
    ui.banner.hidden = !all.length;
    ui.banner.textContent = all.map(b => b.text).join('  ·  ');
    ui.banner.classList.toggle('bad', all.some(b => b.bad));
  }

  // ---------- speech out ----------
  const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  let mlVoice = null;
  function pickVoice() {
    if (!synth) return;
    const vs = synth.getVoices();
    mlVoice = vs.find(v => /^ml(-|_|$)/i.test(v.lang)) || null;
    if (vs.length) setBanner('voice', mlVoice ? null : 'ഈ ഫോണിൽ മലയാളം ശബ്ദം ഇല്ല — മറുപടി എഴുതി കാണിക്കുന്നു. (No Malayalam voice on this device; replies are shown as text.)');
  }
  if (synth) { pickVoice(); synth.onvoiceschanged = pickVoice; setTimeout(pickVoice, 1500); }
  else setBanner('voice', 'ഈ ബ്രൗസറിൽ ശബ്ദ മറുപടി ഇല്ല — എഴുതി കാണിക്കുന്നു.');

  function speak(text, then) {
    if (!synth || !text) { if (then) setTimeout(then, 300); return; }
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ml-IN'; if (mlVoice) u.voice = mlVoice; u.rate = 0.95;
      let done = false;
      const finish = () => { if (!done) { done = true; if (then) then(); } };
      u.onend = finish; u.onerror = finish;
      setTimeout(finish, Math.min(15000, 1500 + text.length * 90)); // some Android builds never fire onend
      synth.speak(u);
    } catch (e) { if (then) then(); }
  }

  // ---------- rendering ----------
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function showResult(r) {
    lastResult = r;
    ui.reply.textContent = r.say;
    ui.reply.className = 'reply ' + (r.kind || 'info');
    // confirmation card
    if (r.card && r.kind === 'confirm') {
      const c = r.card;
      const rows = c.type === 'credit'
        ? '<ul>' + c.lines.map(l => `<li><span>${esc(l.text)}</span><span>${money(l.amount)}</span></li>`).join('') + '</ul>'
        : `<ul><li><span>വരവ് (payment)</span><span>${money(c.total)}</span></li><li><span>ശേഷം ബാക്കി</span><span>${money(Math.max(0, c.balanceAfter))}</span></li></ul>`;
      ui.card.innerHTML = `<h3>${esc(c.customer)}</h3>${rows}<div class="total"><span>ആകെ</span><span>${money(c.total)}</span></div>` +
        (r.requireVoice ? '<p class="note">₹5,000-ൽ കൂടുതൽ: “അതെ” എന്ന് പറഞ്ഞ് ഉറപ്പിക്കണം.</p>' : '');
      ui.card.hidden = false;
    } else if (r.kind === 'reminder' && r.draftMessage) {
      ui.card.innerHTML = `<h3>WhatsApp സന്ദേശം</h3><p>${esc(r.draftMessage)}</p>`;
      ui.card.hidden = false;
    } else ui.card.hidden = true;
    // answer chips
    ui.options.innerHTML = '';
    (r.options || []).forEach(o => {
      const b = document.createElement('button');
      b.className = 'opt' + (o.text === 'ശരി' || o.text === 'അയക്ക്' ? ' yes' : o.text === 'വേണ്ട' ? ' no' : '');
      b.textContent = o.label;
      b.onclick = () => run(o.text, 'tap');
      ui.options.appendChild(b);
    });
    if (r.focus && r.focus !== tab) setTab(r.focus); else renderTab();
    if (r.action && r.action.type === 'open') window.open(r.action.url, '_blank', 'noopener');
  }

  function setTab(t) {
    tab = t;
    document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    renderTab();
  }

  function renderTab() {
    const d = engine.data;
    let html = '';
    if (tab === 'dues') {
      const list = engine.dues(false);
      html = list.length ? list.map(x => `<div class="rowi"><span>${esc(x.c.name)}${x.c.en ? `<small>${esc(x.c.en)}</small>` : ''}</span><span class="amt">${money(x.bal)}</span></div>`).join('')
        : '<p class="empty">ആർക്കും ബാക്കിയില്ല.</p>';
    } else if (tab === 'stock') {
      const unitMl = { kg: 'കിലോ', g: 'ഗ്രാം', litre: 'ലിറ്റർ', bottle: 'കുപ്പി', packet: 'പാക്കറ്റ്', piece: 'എണ്ണം' };
      html = d.items.map(i => {
        const low = i.stock <= i.lowAt;
        return `<div class="rowi"><span>${esc(i.name)}<small>${esc(i.en)} · ${money(i.price || 0)}/${unitMl[i.unit]}</small></span><span class="amt ${low ? 'low' : ''}">${fmtQty(i.stock)} ${unitMl[i.unit]}${low ? '<span class="pill">കുറവ്</span>' : ''}</span></div>`;
      }).join('');
    } else {
      const items = Object.fromEntries(d.items.map(i => [i.id, i]));
      const cust = Object.fromEntries(d.customers.map(c => [c.id, c]));
      const rows = [...d.ledger].sort((a, b) => b.ts - a.ts).slice(0, 40);
      html = rows.map(e => {
        const who = cust[e.customerId] ? cust[e.customerId].name : '?';
        const what = e.type === 'payment' ? 'വരവ്' : e.lines.length ? e.lines.map(l => `${fmtQty(l.qty)} ${items[l.itemId] ? items[l.itemId].name : ''}`).join(', ') : (e.note || 'ബാക്കി');
        const when = new Date(e.ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        return `<div class="rowi ${e.undone ? 'undone' : ''}"><span>${esc(who)}<small>${esc(what)} · ${when}</small></span><span class="amt">${e.type === 'payment' ? '−' : '+'}${money(e.amount)}${e.type === 'payment' ? '<span class="pill pay">വരവ്</span>' : ''}</span></div>`;
      }).join('') || '<p class="empty">ഒന്നുമില്ല.</p>';
    }
    ui.panel.innerHTML = html;
  }

  // ---------- the pipeline: text -> engine (-> LLM fallback) -> screen + voice ----------
  async function run(text, source) {
    ui.heard.textContent = text ? `“${text}”` : '';
    ui.heard.classList.remove('live');
    let r = engine.handle(text, { source });

    // Rule parser didn't understand: ask the LLM to rewrite the sentence into a canonical command.
    if (!r.understood && text && text.trim() && server.llm && navigator.onLine && source !== 'tap') {
      try {
        ui.mic.classList.add('busy');
        const res = await fetch('/api/understand', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, customers: engine.data.customers.map(c => c.en || c.name), items: engine.data.items.map(i => i.en) }),
        });
        if (res.ok) {
          const { canonical } = await res.json();
          if (canonical && canonical !== 'unknown') {
            const r2 = engine.handle(canonical, { source });
            if (r2.understood) { r = r2; r.heard = text; }
          }
        }
      } catch (e) { /* stay with the rule-based answer */ }
      finally { ui.mic.classList.remove('busy'); }
    }

    if (r.understood) fails = 0;
    else if (source !== 'tap') { fails++; if (fails >= 2) openTap('രണ്ട് തവണ മനസ്സിലായില്ല — ബട്ടണുകൾ ഉപയോഗിക്കാം.'); }
    showResult(r);
    const expectsAnswer = ['ask', 'confirm', 'reminder'].includes(r.kind) || !r.understood;
    speak(r.speech, () => {
      if (expectsAnswer && source === 'voice' && $('autoListen').checked && canListen()) startListening();
    });
    return r;
  }

  // ---------- speech in ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function canListen() { return navigator.onLine && !micDenied && (!!SR || server.stt); }

  function setListening(on) {
    listening = on;
    ui.mic.classList.toggle('listening', on);
    ui.mic.setAttribute('aria-label', on ? 'Stop (നിർത്തുക)' : 'Speak (മൈക്ക്)');
    if (on) { ui.heard.textContent = 'കേൾക്കുന്നു… (listening)'; ui.heard.classList.add('live'); }
  }

  function heardNothing() {
    fails++;
    const r = { say: 'ശരിയായി കേട്ടില്ല, ഒന്നുകൂടി പറയാമോ?', kind: 'error', understood: false, options: lastResult && lastResult.options };
    r.speech = r.say;
    if (fails >= 2) openTap('രണ്ട് തവണ കേട്ടില്ല — ബട്ടണുകൾ ഉപയോഗിക്കാം.');
    showResult(Object.assign({}, lastResult || {}, r));
    speak(r.speech);
  }

  function onMicDenied() {
    micDenied = true;
    setBanner('mic', 'മൈക്ക് അനുവാദം ഇല്ല. താഴെയുള്ള ബട്ടണുകൾ ഉപയോഗിക്കൂ. (Microphone blocked: allow it in browser settings, or use tap entry.)', true);
    openTap();
  }

  function startListening() {
    if (listening) return stopListening();
    if (synth) synth.cancel();
    if (!navigator.onLine) { setBanner('net', offlineText, true); openTap(); return; }
    if (micDenied) { openTap(); return; }
    const whisper = $('useWhisper').checked && server.stt;
    if (whisper || (!SR && server.stt)) return recordWhisper();
    if (!SR) {
      setBanner('sr', 'ഈ ബ്രൗസറിൽ ശബ്ദം തിരിച്ചറിയൽ ഇല്ല. Android-ൽ Chrome ഉപയോഗിക്കൂ, അല്ലെങ്കിൽ ടൈപ്പ് ചെയ്യൂ.', true);
      ui.demo.open = true; return;
    }
    rec = new SR();
    rec.lang = 'ml-IN'; rec.interimResults = true; rec.maxAlternatives = 3; rec.continuous = false;
    let finalText = '', conf = 1, gotFinal = false;
    const silenceTimer = setTimeout(() => { try { rec.stop(); } catch (e) { } }, 9000);
    rec.onstart = () => setListening(true);
    rec.onresult = ev => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) { finalText += res[0].transcript; conf = res[0].confidence; gotFinal = true; }
        else interim += res[0].transcript;
      }
      ui.heard.textContent = (finalText + ' ' + interim).trim() || 'കേൾക്കുന്നു…';
    };
    rec.onerror = ev => {
      clearTimeout(silenceTimer);
      setListening(false);
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') onMicDenied();
      else if (ev.error === 'network') { setBanner('net', offlineText, true); openTap(); }
      else if (ev.error === 'no-speech') heardNothing();
      gotFinal = true; // handled
    };
    rec.onend = () => {
      clearTimeout(silenceTimer);
      setListening(false);
      if (finalText.trim()) {
        // Chrome reports 0 when it has no confidence score; only a real low score triggers a retry.
        const p = window.ParayuParser.parse(finalText, engine.data);
        if (conf > 0 && conf < 0.6 && ['unknown', 'empty'].includes(p.intent)) return heardNothing(); run(finalText.trim(), 'voice');
      } else if (!gotFinal) heardNothing();
    };
    try { rec.start(); } catch (e) { setListening(false); }
  }

  function stopListening() {
    if (rec) { try { rec.stop(); } catch (e) { } }
    if (mediaRec && mediaRec.state === 'recording') mediaRec.stop();
  }

  // Groq Whisper path: record, stop after ~2 s of silence (or second tap), send to our server.
  let mediaRec = null;
  async function recordWhisper() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { onMicDenied(); return; }
    const chunks = [];
    mediaRec = new MediaRecorder(stream);
    mediaRec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let spoke = false, quietSince = Date.now();
    const started = Date.now();
    const tick = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += (v - 128) * (v - 128);
      const rms = Math.sqrt(sum / buf.length);
      if (rms > 6) { spoke = true; quietSince = Date.now(); }
      const silentFor = Date.now() - quietSince;
      if ((spoke && silentFor > 2000) || (!spoke && silentFor > 6000) || Date.now() - started > 15000) stopListening();
    }, 120);
    mediaRec.onstop = async () => {
      clearInterval(tick); stream.getTracks().forEach(t => t.stop()); ctx.close();
      setListening(false);
      if (!spoke) return heardNothing();
      const blob = new Blob(chunks, { type: mediaRec.mimeType || 'audio/webm' });
      ui.heard.textContent = 'മനസ്സിലാക്കുന്നു… (transcribing)';
      ui.mic.classList.add('busy');
      try {
        const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
        const j = await res.json();
        ui.mic.classList.remove('busy');
        if (!res.ok || !j.text) return heardNothing();
        run(j.text, 'voice');
      } catch (e) { ui.mic.classList.remove('busy'); heardNothing(); }
    };
    mediaRec.start();
    setListening(true);
  }

  // ---------- tap fallback ----------
  let tapCustomer = null; const tapQty = {};
  const STEP = { kg: 0.5, g: 100, litre: 0.5, bottle: 1, packet: 1, piece: 1 };
  function openTap(msg) {
    ui.tap.hidden = false;
    renderTap();
    if (msg) setBanner('tap', msg);
  }
  function renderTap() {
    const d = engine.data;
    const cs = $('tapCustomers'); cs.innerHTML = '';
    d.customers.forEach(c => {
      const b = document.createElement('button');
      b.textContent = c.name; b.setAttribute('aria-pressed', String(tapCustomer === c.id));
      b.onclick = () => { tapCustomer = c.id; renderTap(); };
      cs.appendChild(b);
    });
    const is = $('tapItems'); is.innerHTML = '';
    d.items.forEach(i => {
      const q = tapQty[i.id] || 0;
      const row = document.createElement('div'); row.className = 'stepper';
      row.innerHTML = `<span>${esc(i.name)}</span><button aria-label="less">−</button><output>${fmtQty(q)}</output><button aria-label="more">+</button>`;
      const [minus, plus] = row.querySelectorAll('button');
      minus.onclick = () => { tapQty[i.id] = Math.max(0, +(q - STEP[i.unit]).toFixed(3)); renderTap(); };
      plus.onclick = () => { tapQty[i.id] = +(q + STEP[i.unit]).toFixed(3); renderTap(); };
      is.appendChild(row);
    });
    $('tapSubmit').disabled = !(tapCustomer && Object.values(tapQty).some(v => v > 0));
  }
  $('tapSubmit').onclick = () => {
    const lines = Object.entries(tapQty).filter(([, v]) => v > 0).map(([itemId, qty]) => ({ itemId, qty }));
    const r = engine.submitTap(tapCustomer, lines);
    Object.keys(tapQty).forEach(k => delete tapQty[k]); tapCustomer = null; renderTap();
    showResult(r); speak(r.speech);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  $('tapClose').onclick = () => { ui.tap.hidden = true; setBanner('tap', null); };
  $('tapBtn').onclick = () => { if (ui.tap.hidden) { openTap(); ui.tap.scrollIntoView({ behavior: 'smooth' }); } else ui.tap.hidden = true; };

  // ---------- demo phrases (one per voice-flow step, plus edge cases) ----------
  const DEMO = [
    ['1 · Credit sale', 'രമേഷിന് രണ്ട് കിലോ അരി, ഒരു കുപ്പി വെളിച്ചെണ്ണ, ബാക്കി എഴുതിക്കോ'],
    ['1b · Which Ramesh?', 'രമേഷ് നായർ'],
    ['3 · Correct', 'അല്ല, മൂന്ന് കിലോ'],
    ['2 · Confirm', 'ശരി'],
    ['4 · Payment', 'സുമ ഇരുനൂറ് രൂപ തന്നു'],
    ['4b · Confirm', 'ശരി'],
    ['5 · Who has not paid', 'ഈ ആഴ്ച ആര് പൈസ തന്നിട്ടില്ല?'],
    ['6 · Balance', 'ജോസഫിന് എത്ര ബാക്കിയുണ്ട്?'],
    ['7 · Stock', 'അരി എത്ര ബാക്കിയുണ്ട്?'],
    ['7b · Running low', 'എന്തൊക്കെയാണ് തീരാറായത്?'],
    ['8 · Reminder', 'ജോസഫിന് റിമൈൻഡർ അയക്ക്'],
    ['8b · Send', 'അയക്ക്'],
    ['Undo', 'ഒഴിവാക്ക്'],
    ['Manglish', 'abdulinu randu packet paal baaki'],
    ['Shallot or onion?', 'സുമയ്ക്ക് ഒരു കിലോ ഉള്ളി'],
    ['New customer', 'സുരേഷിന് ഒരു സോപ്പ്'],
    ['Big amount (needs “അതെ”)', 'Ramesh Kumar 6000 rupees paid'],
  ];
  const dl = $('demoList');
  DEMO.forEach(([label, text]) => {
    const b = document.createElement('button'); b.type = 'button';
    b.innerHTML = `<b>${esc(label)}</b>${esc(text)}`;
    b.onclick = () => { run(text, 'typed'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    dl.appendChild(b);
  });
  $('typeForm').onsubmit = e => {
    e.preventDefault();
    const v = $('typeInput').value.trim(); if (!v) return;
    $('typeInput').value = ''; run(v, 'typed'); window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  $('kbBtn').onclick = () => { ui.demo.open = true; ui.demo.scrollIntoView({ behavior: 'smooth' }); setTimeout(() => $('typeInput').focus(), 400); };
  $('resetBtn').onclick = () => { engine.reset(); fails = 0; showResult({ say: 'ഡെമോ ഡാറ്റ പുനഃസ്ഥാപിച്ചു.', kind: 'info' }); };
  document.querySelectorAll('.tabs button').forEach(b => { b.onclick = () => setTab(b.dataset.tab); });
  ui.mic.onclick = () => startListening();

  // ---------- connectivity ----------
  const offlineText = 'ഇന്റർനെറ്റ് ഇല്ല — ശബ്ദം ഇപ്പോൾ പ്രവർത്തിക്കില്ല. ബട്ടണുകളും പഴയ വിവരങ്ങളും ഉപയോഗിക്കാം. (Offline: voice paused, tap entry and saved data still work.)';
  function netChanged() {
    setBanner('net', navigator.onLine ? null : offlineText, true);
    ui.mic.disabled = !navigator.onLine;
    if (!navigator.onLine) openTap();
  }
  window.addEventListener('online', netChanged); window.addEventListener('offline', netChanged);
  netChanged();

  // ---------- server capabilities ----------
  fetch('/api/status').then(r => r.json()).then(s => {
    server = s;
    ui.aiChip.textContent = s.llm ? 'AI: Groq ✓' : 'AI: key not set';
    ui.aiChip.classList.toggle('on', !!s.llm);
    ui.aiChip.title = s.message || '';
    $('useWhisper').disabled = !s.stt;
  }).catch(() => { ui.aiChip.textContent = 'AI: offline'; $('useWhisper').disabled = true; });

  if (!window.isSecureContext) setBanner('https', 'മൈക്കിന് HTTPS വേണം (or open via localhost).', true);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => { });

  renderTab();
})();
