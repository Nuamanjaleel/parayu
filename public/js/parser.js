/*
 * Parayu rule-based parser.
 * Turns one spoken shop sentence (Malayalam, English, or Manglish, mixed freely)
 * into a structured result: intent, customer candidates, item lines, amounts.
 * Runs in the browser and in Node (for tests). No dependencies.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ParayuParser = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VIRAMA = '്'; // ്
  const U_SIGN = 'ു'; // ു
  const ML_RE = /[ഀ-ൿ]/;

  // ---------- numbers ----------
  // Malayalam number words keyed by their stem (final ് or ു removed).
  const NUM_ML = {
    'ഒന്ന': 1, 'ഒര': 1, 'രണ്ട': 2, 'മൂന്ന': 3, 'നാല': 4, 'അഞ്ച': 5, 'ആറ': 6, 'ഏഴ': 7,
    'എട്ട': 8, 'ഒമ്പത': 9, 'ഒൻപത': 9, 'പത്ത': 10, 'പതിനൊന്ന': 11, 'പന്ത്രണ്ട': 12,
    'പതിനഞ്ച': 15, 'ഇരുപത': 20, 'ഇരുപത്തഞ്ച': 25, 'മുപ്പത': 30, 'നാൽപത': 40, 'നാല്പത': 40,
    'അമ്പത': 50, 'അൻപത': 50, 'അറുപത': 60, 'എഴുപത': 70, 'എൺപത': 80, 'തൊണ്ണൂറ': 90,
    'നൂറ': 100, 'ഇരുനൂറ': 200, 'മുന്നൂറ': 300, 'നാനൂറ': 400, 'അഞ്ഞൂറ': 500,
    'അറുനൂറ': 600, 'എഴുനൂറ': 700, 'എണ്ണൂറ': 800, 'തൊള്ളായിരം': 900,
    'ആയിരം': 1000, 'രണ്ടായിരം': 2000, 'മൂവായിരം': 3000, 'അയ്യായിരം': 5000, 'പതിനായിരം': 10000,
    'നൂറ്റമ്പത': 150, 'ഇരുനൂറ്റമ്പത': 250, 'മുന്നൂറ്റമ്പത': 350, 'നാനൂറ്റമ്പത': 450,
    'നൂറ്റി': 100, 'ഇരുനൂറ്റി': 200, 'മുന്നൂറ്റി': 300, 'നാനൂറ്റി': 400, 'അഞ്ഞൂറ്റി': 500,
    'ആയിരത്തി': 1000, 'രണ്ടായിരത്തി': 2000,
    'അര': 0.5, 'കാൽ': 0.25, 'ഒന്നര': 1.5, 'രണ്ടര': 2.5, 'മുക്കാൽ': 0.75,
  };
  // English and Manglish (Malayalam typed in English letters).
  // "aaru" is left out on purpose: in Manglish it usually means "who" (ആര്).
  const NUM_LATIN = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50,
    sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, half: 0.5,
    onnu: 1, oru: 1, randu: 2, rendu: 2, moonu: 3, moonnu: 3, munnu: 3, moon: 3, naalu: 4,
    nalu: 4, anju: 5, ezhu: 7, ettu: 8, onpathu: 9, ombathu: 9, pathu: 10, irupathu: 20,
    ambathu: 50, anpathu: 50, nooru: 100, irunooru: 200, munnooru: 300, naanooru: 400,
    anjooru: 500, aayiram: 1000, ayiram: 1000, ara: 0.5, onnara: 1.5, randara: 2.5,
  };

  const UNITS = [
    ['kg', ['കിലോഗ്രാം', 'കിലോ', 'kilogram', 'kilos', 'kilo', 'kgs', 'kg']],
    ['g', ['ഗ്രാം', 'grams', 'gram', 'gms', 'gm', 'g']],
    ['litre', ['ലിറ്റർ', 'ലിറ്റര', 'litres', 'liters', 'litre', 'liter', 'ltr']],
    ['bottle', ['കുപ്പി', 'bottles', 'bottle', 'kuppi']],
    ['packet', ['പാക്കറ്റ', 'പാക്ക', 'packets', 'packet', 'pack', 'paket', 'packat', 'pkt']],
    ['piece', ['എണ്ണം', 'pieces', 'piece', 'pcs', 'nos', 'ennam']],
  ];
  const CURRENCY = ['രൂപ', 'rupees', 'rupee', 'rupa', 'roopa', 'rs', 'inr'];

  // ---------- keyword families (prefix match for Malayalam, exact or prefix for Latin) ----------
  const KW = {
    confirm: ['ശരി', 'ശെരി', 'അതെ', 'ഉവ്വ', 'ഓക്കെ', 'ഓകെ', '=ok', '=okay', '=yes', '=sari', '=shari', '=seri', '=athe', '=uvvu', '=ha', '=haa', '=yeah', '=correct'],
    strongYes: ['അതെ', 'ഉറപ്പ', '=yes', '=athe', 'urapp'],
    deny: ['അല്ല', 'വേണ്ട', 'തെറ്റ', '=alla', '=no', '=venda', '=vendaa', '=wrong', '=nope'],
    undo: ['ഒഴിവാക്ക', 'റദ്ദാക്ക', 'മായ്ക്ക', 'ozhivakk', 'ozhivak', '=undo', '=cancel'],
    reminder: ['റിമൈൻഡ', 'ഓർമ്മിപ്പ', 'ഓർമിപ്പ', 'ഓർമ്മപ്പെടുത്ത', 'remind', 'ormipp'],
    send: ['അയക്ക', 'അയയ്ക്ക', 'അയച്ചോ', 'ayakk', 'ayak', '=send'],
    who: ['ആര', 'ആർ', '=who', '=aaru', '=aar', 'aarokke', '=aara'],
    notPaid: ['തന്നിട്ടില്ല', 'തന്നില്ല', 'തരാനുണ്ട', 'തരാൻ', 'തരാത്ത', 'thannittilla', 'thannilla', 'tharanund', '=not', "=hasn't", '=havent', "=haven't"],
    duesWord: ['ബാക്കിക്കാർ', 'കടക്കാർ', '=dues', '=pending'],
    lowStock: ['തീരാറായ', 'തീർന്ന', 'തീരാൻ', 'തീരാറ', 'കുറവുള്ള', 'കുറഞ്ഞ', 'theerar', 'theern', '=low', 'kuravu', 'kuranj', '=running'],
    payment: ['തന്നു', 'തന്നിട്ടുണ്ട', 'അടച്ചു', 'അടച്ച', 'കിട്ടി', 'വരവ', 'thannu', 'adachu', 'kitti', '=paid', '=gave', '=payment'],
    query: ['എത്ര', 'ബാലൻസ', 'സ്റ്റോക്ക', 'ഉണ്ടോ', 'ethra', 'etra', '=how', '=balance', '=stock', '=much'],
    credit: ['ബാക്കി', 'എഴുത', 'കടം', 'baaki', 'baki', 'bakki', 'ezhuth', '=write', '=credit', 'kadam'],
    week: ['ആഴ്ച', '=week', 'aazhcha', 'azhcha'],
    small: ['ചെറിയ', 'ചെറ', 'cheriya', '=small', 'kunj', 'കുഞ്ഞ', 'ചുവന്ന'],
    big: ['വലിയ', 'valiya', '=big', '=large'],
    filler: ['=ഈ', '=ആ', 'ഇന്ന', 'പിന്നെ', '=ഉം', '=ഇട്', '=ഇടൂ', 'ചേർക്ക', '=കൊടുക്ക്', '=ആണ്', 'ഇല്ല', 'വേണം', 'പൈസ', 'പണം', 'എന്ത', 'എന്തൊക്കെ', '=ഇത്',
      '=and', '=um', '=pinne', '=inu', '=nu', '=ku', '=kku', '=to', '=for', '=the', '=please', '=plz', '=add', '=give', '=put',
      '=of', '=a', '=an', '=is', '=has', '=have', '=paisa', '=money', '=today', '=this', '=me', '=list', '=what', '=which'],
  };

  // ---------- small helpers ----------
  function stripFinal(t) {
    if (t.length > 1 && (t.endsWith(VIRAMA) || t.endsWith(U_SIGN))) return t.slice(0, -1);
    return t;
  }

  function editDistance(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  // Rough phonetic key for Latin spellings, so "Raamesh", "Remesh" and "Ramesh" meet.
  function phonetic(s) {
    return s.toLowerCase()
      .replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/ii/g, 'i')
      .replace(/sh/g, 's').replace(/zh/g, 'l').replace(/th/g, 't').replace(/dh/g, 'd')
      .replace(/ph/g, 'f').replace(/w/g, 'v').replace(/y$/g, 'i').replace(/e/g, 'a')
      .replace(/(.)\1+/g, '$1');
  }

  function kwMatch(token, list) {
    const stem = stripFinal(token);
    for (const k of list) {
      if (k[0] === '=') { if (token === k.slice(1)) return true; continue; }
      if (ML_RE.test(k)) { if (token.startsWith(k) || stem === k) return true; }
      else if (token.startsWith(k)) return true;
    }
    return false;
  }
  function anyKw(tokens, list) { return tokens.some(t => kwMatch(t, list)); }
  function isKeyword(t) {
    return Object.keys(KW).some(k => kwMatch(t, KW[k])) || CURRENCY.includes(t);
  }

  // ---------- normalisation ----------
  function normalize(text) {
    let s = String(text || '');
    // Old-style chillu encodings (consonant + virama + ZWJ) become atomic chillus.
    s = s.replace(/ന്‍/g, 'ൻ').replace(/ണ്‍/g, 'ൺ').replace(/ര്‍/g, 'ർ')
      .replace(/ല്‍/g, 'ൽ').replace(/ള്‍/g, 'ൾ').replace(/ക്‍/g, 'ൿ');
    s = s.replace(/[​-‍﻿]/g, '');
    s = s.replace(/[൦-൯]/g, d => String('൦൧൨൩൪൫൬൭൮൯'.indexOf(d)));
    s = s.toLowerCase();
    s = s.replace(/₹\s*/g, ' rs ');
    s = s.replace(/(\d),(\d{2,3})/g, '$1$2'); // 1,250 -> 1250
    s = s.replace(/(\d)\.(\d)/g, '$1§$2');   // protect decimals
    s = s.replace(/[.,?!;:"'()\[\]{}\-–—/\\।|*]+/g, ' ');
    s = s.replace(/§/g, '.');
    s = s.replace(/(\d)([^\d\s.])/g, '$1 $2').replace(/([^\d\s.])(\d)/g, '$1 $2');
    return s.replace(/\s+/g, ' ').trim();
  }

  function numberValue(t) {
    if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    if (NUM_LATIN[t] !== undefined) return NUM_LATIN[t];
    if (NUM_ML[t] !== undefined) return NUM_ML[t];
    const st = stripFinal(t);
    if (NUM_ML[st] !== undefined) return NUM_ML[st];
    return null;
  }

  function unitOf(t) {
    for (const [u, keys] of UNITS) {
      for (const k of keys) {
        if (ML_RE.test(k)) { if (t.startsWith(k)) return u; }
        else if (t === k) return u;
      }
    }
    return null;
  }

  // ---------- entity matching ----------
  function keyMatchesToken(key, token) {
    if (ML_RE.test(key)) {
      const k = stripFinal(key);
      if (k.length >= 2 && token.startsWith(k)) return true;
      if (k.length >= 4 && token.length >= k.length && editDistance(token.slice(0, k.length), k) <= 1) return true;
      return false;
    }
    if (token === key || token === key + 's') return true;
    if (key.length >= 4 && token.startsWith(key)) return true;            // rameshinu, josephinu
    if (key.length >= 5 && editDistance(token, key) <= 1) return true;    // spelling slips
    if (key.length >= 4 && phonetic(token.slice(0, key.length + 1)).startsWith(phonetic(key))) return true;
    return false;
  }

  // Finds every place an entity key (possibly multi-word) matches the tokens.
  function findMatches(tokens, entities, keyField) {
    const out = [];
    for (const e of entities) {
      for (const key of (e[keyField] || [])) {
        const parts = key.toLowerCase().split(' ');
        for (let i = 0; i + parts.length <= tokens.length; i++) {
          let ok = true;
          for (let j = 0; j < parts.length; j++) {
            const last = j === parts.length - 1;
            const t = tokens[i + j];
            if (last ? !keyMatchesToken(parts[j], t) : !(t === parts[j] || keyMatchesToken(parts[j], t))) { ok = false; break; }
          }
          if (ok) out.push({ entity: e, start: i, len: parts.length, keyLen: key.length });
        }
      }
    }
    // Longest match wins; a token belongs to one entity only.
    out.sort((a, b) => b.len - a.len || b.keyLen - a.keyLen || a.start - b.start);
    // Two entities with the same name (two Rameshes) may share the exact same span.
    const used = new Map(); const accepted = [];
    for (const m of out) {
      const span = m.start + ':' + m.len;
      let free = true;
      for (let k = m.start; k < m.start + m.len; k++) if (used.has(k) && used.get(k) !== span) free = false;
      if (!free) continue;
      if (accepted.some(a => a.entity === m.entity)) continue;
      for (let k = m.start; k < m.start + m.len; k++) used.set(k, span);
      accepted.push(m);
    }
    return accepted.sort((a, b) => a.start - b.start);
  }

  // Bare "ഉള്ളി" could be shallot or onion; the engine asks which.
  const AMBIGUOUS_ITEMS = [{ id: '__ulli', keys: ['ഉള്ളി', 'ulli', 'ully'], options: ['shallot', 'onion'] }];

  function deriveNewName(token) {
    if (!token) return null;
    let t = token;
    if (ML_RE.test(t)) {
      if (t.endsWith('ിന്')) t = t.slice(0, -3) + VIRAMA;
      else if (t.endsWith('യ്ക്ക്')) t = t.slice(0, -6);
      else if (t.endsWith('ക്ക്')) t = t.slice(0, -4);
      else if (t.endsWith('േ')) t = t.slice(0, -1) + VIRAMA;
      return t.length >= 2 ? t : null;
    }
    t = t.replace(/(inu|ikku|kku|nu|ku)$/, '');
    if (t.length < 3 || !/^[a-z]+$/.test(t)) return null;
    return t[0].toUpperCase() + t.slice(1);
  }

  // ---------- main parse ----------
  function parse(text, data) {
    const norm = normalize(text);
    const tokens = norm ? norm.split(' ') : [];
    const customers = (data && data.customers) || [];
    const items = (data && data.items) || [];

    // 1. classify tokens: numbers (combined), units, currency
    const cls = tokens.map(() => ({ type: 'other' }));
    const numbers = [];
    for (let i = 0; i < tokens.length; i++) {
      const v = numberValue(tokens[i]);
      if (v === null) continue;
      let value = v, j = i + 1;
      while (j < tokens.length) {
        const w = numberValue(tokens[j]);
        if (w === null) break;
        if ((w === 100 || w === 1000) && value < w) value *= w;   // "two hundred"
        else if (w < value) value += w;                            // "ഇരുനൂറ്റി അമ്പത്"
        else break;
        j++;
      }
      const prev = tokens[i - 1], next = tokens[j];
      const money = (next && CURRENCY.some(c => next.startsWith(c))) || prev === 'rs' || prev === 'inr';
      const num = { value, start: i, end: j - 1, money };
      numbers.push(num);
      for (let k = i; k < j; k++) cls[k] = { type: 'num', num };
      i = j - 1;
    }
    for (let i = 0; i < tokens.length; i++) {
      if (cls[i].type !== 'other') continue;
      const u = unitOf(tokens[i]);
      if (u) cls[i] = { type: 'unit', unit: u };
      else if (CURRENCY.some(c => tokens[i].startsWith(c))) cls[i] = { type: 'currency' };
    }

    // 2. entities on the remaining tokens
    const masked = tokens.map((t, i) => (cls[i].type === 'other' ? t : '\u0000'));
    const itemMatches = findMatches(masked, items.concat(AMBIGUOUS_ITEMS), 'keys');
    itemMatches.forEach(m => { for (let k = m.start; k < m.start + m.len; k++) cls[k] = { type: 'item', match: m }; });
    const masked2 = tokens.map((t, i) => (cls[i].type === 'other' ? t : '\u0000'));
    const nameMatches = findMatches(masked2, customers, 'keys');
    nameMatches.forEach(m => { for (let k = m.start; k < m.start + m.len; k++) cls[k] = { type: 'name' }; });
    const masked3 = tokens.map((t, i) => (cls[i].type === 'other' ? t : '\u0000'));
    const surnameMatches = findMatches(masked3, customers, 'surnames');
    surnameMatches.forEach(m => { for (let k = m.start; k < m.start + m.len; k++) cls[k] = { type: 'name' }; });

    const byName = [...new Set(nameMatches.map(m => m.entity.id))];
    const bySurname = [...new Set(surnameMatches.map(m => m.entity.id))];
    let customerIds;
    if (byName.length) {
      const both = byName.filter(id => bySurname.includes(id));
      customerIds = both.length ? both : byName;
    } else customerIds = bySurname;

    // 3. quantity groups: number [+ unit] or bare unit ("കിലോ അരി")
    const qtys = [];
    for (let i = 0; i < tokens.length; i++) {
      const c = cls[i];
      if (c.type === 'num' && !c.num.money && c.num.start === i) {
        const after = cls[c.num.end + 1];
        const unit = after && after.type === 'unit' ? after.unit : null;
        qtys.push({ value: c.num.value, unit, pos: i, used: false });
        i = unit ? c.num.end + 1 : c.num.end;
      } else if (c.type === 'unit') {
        qtys.push({ value: 1, unit: c.unit, pos: i, used: false });
      }
    }

    // 4. pair quantities with items (works for "2 കിലോ അരി" and "അരി 2 കിലോ")
    const lines = itemMatches.map(m => ({
      itemId: m.entity.options ? null : m.entity.id,
      ambiguous: m.entity.options || null,
      qty: null, unit: null, pos: m.start,
    }));
    if (lines.length && qtys.length) {
      const prefixMode = qtys[0].pos < lines[0].pos;
      lines.forEach((ln, idx) => {
        const lo = prefixMode ? (idx ? lines[idx - 1].pos : -1) : ln.pos;
        const hi = prefixMode ? ln.pos : (idx + 1 < lines.length ? lines[idx + 1].pos : Infinity);
        const cand = qtys.filter(q => !q.used && q.pos > lo && q.pos < hi);
        const q = prefixMode ? cand[cand.length - 1] : cand[0];
        if (q) { q.used = true; ln.qty = q.value; ln.unit = q.unit; }
      });
    }

    // 5. flags and intent
    const f = {};
    for (const k of Object.keys(KW)) f[k] = anyKw(tokens, KW[k]);
    f.confirm = f.confirm && !f.deny;
    const first = tokens[0] || '';
    const startsWithDeny = kwMatch(first, KW.deny);
    const moneyNums = numbers.filter(n => n.money);
    const amount = moneyNums.length ? moneyNums[0].value
      : (numbers.length && !qtys.some(q => q.unit) ? numbers[0].value : null);

    let intent = 'unknown';
    if (!tokens.length) intent = 'empty';
    else if (f.undo) intent = 'undo';
    else if (f.reminder) intent = 'reminder';
    else if (startsWithDeny) intent = 'deny';
    else if ((f.who && (f.notPaid || f.credit)) || f.duesWord || (f.notPaid && !customerIds.length)) intent = 'dues';
    else if (f.lowStock && !customerIds.length) intent = 'lowStock';
    else if (f.payment && !lines.length) intent = 'payment';
    else if (f.query && !numbers.length && !lines.length && customerIds.length) intent = 'balance';
    else if (f.query && !numbers.length && lines.length && !customerIds.length) intent = 'stock';
    else if (f.query && f.credit && customerIds.length && !lines.length) intent = 'balance';
    else if (lines.length) intent = 'credit';
    else if (f.deny) intent = 'deny';
    else if (f.confirm) intent = 'confirm';
    else if (f.send) intent = 'send';
    else if (customerIds.length) intent = 'customerOnly';
    else if (numbers.length || qtys.length) intent = 'numberOnly';

    // 6. possible new customer name (only when nobody known was named)
    let newName = null;
    if (!customerIds.length) {
      const idx = cls.findIndex((c, i) => c.type === 'other' && !isKeyword(tokens[i]));
      if (idx >= 0 && (idx === 0 || ['credit', 'payment', 'unknown', 'customerOnly'].includes(intent))) {
        newName = deriveNewName(tokens[idx]);
      }
    }
    if (intent === 'unknown' && newName && tokens.length <= 2) intent = 'customerOnly';

    return {
      text: String(text || ''), norm, tokens, intent, flags: f,
      customerIds, newName, lines, qtys, numbers, amount,
      words: { small: f.small, big: f.big },
    };
  }

  return { parse, normalize, numberValue, editDistance, phonetic, deriveNewName, stripFinal };
});
