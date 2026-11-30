/*
 * Parayu conversation engine.
 * A small state machine on top of the parser:
 *   idle -> (clarifying)* -> confirming -> saved
 * Nothing is written to the ledger until the owner confirms.
 * Pure logic: storage is injected, so the same code runs in the browser and in tests.
 */
(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./parser.js') : root.ParayuParser);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ParayuEngine = api;
})(typeof self !== 'undefined' ? self : this, function (Parser) {
  'use strict';

  const BIG_AMOUNT = 5000;
  const DAY = 24 * 60 * 60 * 1000;

  const UNIT_ML = { kg: 'കിലോ', g: 'ഗ്രാം', litre: 'ലിറ്റർ', bottle: 'കുപ്പി', packet: 'പാക്കറ്റ്', piece: '' };

  // ---------- seed data ----------
  function seed(now) {
    const t = now || Date.now();
    const customers = [
      { id: 'c1', name: 'രമേഷ് നായർ', en: 'Ramesh Nair', keys: ['രമേഷ്', 'ramesh'], surnames: ['നായർ', 'നായര്', 'nair', 'nayar'], orForm: 'രമേഷ് നായരോ', voc: 'രമേഷേ', phone: '' },
      { id: 'c2', name: 'രമേഷ് കുമാർ', en: 'Ramesh Kumar', keys: ['രമേഷ്', 'ramesh'], surnames: ['കുമാർ', 'കുമാറ്', 'kumar'], orForm: 'രമേഷ് കുമാറോ', voc: 'രമേഷേ', phone: '' },
      { id: 'c3', name: 'സുമ', en: 'Suma', keys: ['സുമ', 'suma'], surnames: [], voc: 'സുമേ', phone: '' },
      { id: 'c4', name: 'അബ്ദുൾ', en: 'Abdul', keys: ['അബ്ദുൾ', 'അബ്ദുള്', 'അബ്ദുല്', 'abdul'], surnames: [], voc: 'അബ്ദുളേ', phone: '' },
      { id: 'c5', name: 'ജോസഫ്', en: 'Joseph', keys: ['ജോസഫ്', 'ജോസെഫ്', 'joseph', 'josef'], surnames: [], voc: 'ജോസഫേ', phone: '' },
    ];
    const items = [
      { id: 'rice', name: 'അരി', en: 'rice', keys: ['അരി', 'ari', 'rice'], unit: 'kg', price: 48, stock: 40, lowAt: 10, priceQ: 'ഒരു കിലോ അരിക്ക് എത്ര രൂപ?' },
      { id: 'oil', name: 'വെളിച്ചെണ്ണ', en: 'coconut oil', keys: ['വെളിച്ചെണ്ണ', 'വെളിച്ചണ്ണ', 'velichenna', 'velichanna', 'coconut oil', 'oil'], unit: 'bottle', price: 210, stock: 12, lowAt: 4 },
      { id: 'sugar', name: 'പഞ്ചസാര', en: 'sugar', keys: ['പഞ്ചസാര', 'panchasara', 'sugar'], unit: 'kg', price: 46, stock: 4, lowAt: 5 },
      { id: 'tea', name: 'ചായപ്പൊടി', en: 'tea powder', keys: ['ചായപ്പൊടി', 'ചായപ്പൊടി', 'ചായ', 'chayapodi', 'chaya', 'tea powder', 'tea'], unit: 'packet', price: 60, stock: 20, lowAt: 5 },
      { id: 'shallot', name: 'ചെറിയ ഉള്ളി', en: 'shallot', keys: ['ചെറിയ ഉള്ളി', 'ചെറിയുള്ളി', 'ചുവന്നുള്ളി', 'ചുവന്ന ഉള്ളി', 'കുഞ്ഞുള്ളി', 'cheriya ulli', 'kunjulli', 'small onion', 'shallot'], unit: 'kg', price: 80, stock: 2, lowAt: 5 },
      { id: 'onion', name: 'സവാള', en: 'onion', keys: ['സവാള', 'വലിയ ഉള്ളി', 'വലിയുള്ളി', 'savala', 'valiya ulli', 'big onion', 'onion'], unit: 'kg', price: 40, stock: 15, lowAt: 5 },
      { id: 'milk', name: 'പാൽ', en: 'milk', keys: ['പാൽ', 'പാല്', 'paal', 'pal', 'milk'], unit: 'packet', price: 28, stock: 30, lowAt: 10 },
      { id: 'soap', name: 'സോപ്പ്', en: 'soap', keys: ['സോപ്പ്', 'soap', 'sopp', 'soppu'], unit: 'piece', price: 38, stock: 3, lowAt: 5 },
    ];
    const opening = (id, cid, amount, daysAgo, type) => ({
      id, customerId: cid, type: type || 'credit', lines: [], amount, ts: t - daysAgo * DAY, undone: false, note: type === 'payment' ? '' : 'പഴയ ബാക്കി',
    });
    const ledger = [
      opening('s1', 'c1', 450, 9),
      opening('s2', 'c3', 820, 12),
      opening('s3', 'c4', 500, 10),
      opening('s4', 'c4', 200, 2, 'payment'),
      opening('s5', 'c5', 1250, 15),
      opening('s6', 'c2', 150, 4),
    ];
    return { version: 1, shopName: 'Parayu Stores', customers, items, ledger, seq: 1 };
  }

  // ---------- formatting ----------
  function money(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  function fmtQty(q) {
    if (q === 0.5) return 'അര';
    if (q === 0.25) return 'കാൽ';
    if (q === 0.75) return 'മുക്കാൽ';
    if (q === 1.5) return 'ഒന്നര';
    return String(+Number(q).toFixed(3));
  }
  function lineText(item, qty) {
    const u = UNIT_ML[item.unit];
    return [fmtQty(qty), u, item.name].filter(Boolean).join(' ');
  }
  function toSpeech(s) {
    return String(s).replace(/₹\s?([\d,]+)/g, (_, d) => d.replace(/,/g, '') + ' രൂപ').replace(/—/g, ',');
  }

  function createEngine(opts) {
    const store = (opts && opts.store) || { load: () => null, save: () => {} };
    const now = (opts && opts.now) || (() => Date.now());
    let data = store.load() || seed(now());
    let st = { pending: null, clarify: null, reminder: null };

    const persist = () => store.save(data);
    const cust = id => data.customers.find(c => c.id === id);
    const item = id => data.items.find(i => i.id === id);
    const nextId = () => 'e' + (data.seq++) + '_' + now().toString(36);

    function balance(cid) {
      return data.ledger.filter(e => e.customerId === cid && !e.undone)
        .reduce((s, e) => s + (e.type === 'credit' ? e.amount : -e.amount), 0);
    }
    function dues(weekOnly) {
      const cutoff = now() - 7 * DAY;
      return data.customers.map(c => ({ c, bal: balance(c.id) }))
        .filter(x => x.bal > 0)
        .filter(x => !weekOnly || !data.ledger.some(e => e.customerId === x.c.id && e.type === 'payment' && !e.undone && e.ts >= cutoff))
        .sort((a, b) => b.bal - a.bal);
    }
    function lowStock() { return data.items.filter(i => i.stock <= i.lowAt).sort((a, b) => a.stock / a.lowAt - b.stock / b.lowAt); }

    function reply(say, extra) {
      const r = Object.assign({ say, speech: toSpeech(say), kind: 'info', understood: true }, extra || {});
      r.state = st.pending ? 'confirming' : st.clarify ? 'clarifying' : st.reminder ? 'reminder' : 'idle';
      return r;
    }
    const YES_NO = [{ label: 'ശരി', text: 'ശരി' }, { label: 'വേണ്ട', text: 'വേണ്ട' }];

    // ---------- draft pipeline: resolve missing pieces one question at a time ----------
    function ask(field, say, draft, options, extra) {
      st.clarify = Object.assign({ field, draft }, extra || {});
      return reply(say, { kind: 'ask', options: options || [] });
    }

    function advance(draft) {
      // customer
      if (!draft.customerId) {
        const ids = draft.customerIds || [];
        if (ids.length > 1) {
          const cs = ids.map(cust);
          const firstName = cs[0].name.split(' ')[0];
          const q = cs.every(c => c.orForm)
            ? `ഏത് ${firstName}? ${cs.map(c => c.orForm).join(' ')}?`
            : `ഏത് ${firstName}? ${cs.map(c => c.name).join(', ')}?`;
          return ask('customer', q, draft, cs.map(c => ({ label: c.name, text: c.name })), { ids });
        }
        if (ids.length === 1) draft.customerId = ids[0];
        else if (draft.newName) {
          return ask('newCustomer', `പുതിയ ആളാണോ? ${draft.newName} എന്ന പേരിൽ ചേർക്കട്ടെ?`, draft, YES_NO);
        } else {
          const q = draft.kind === 'payment' ? 'ആരാണ് പൈസ തന്നത്?' : draft.kind === 'credit' ? 'ആരുടെ പേരിലാണ് എഴുതേണ്ടത്?' : 'ആരുടെ കാര്യമാണ്?';
          return ask('customerMissing', q, draft, data.customers.map(c => ({ label: c.name, text: c.name })));
        }
      }
      const c = cust(draft.customerId);

      if (draft.kind === 'balance') {
        const b = balance(c.id);
        return reply(b > 0 ? `${c.name} — ബാക്കി ${money(b)}.` : `${c.name} — ബാക്കി ഒന്നുമില്ല.`, { kind: 'answer', focus: 'dues' });
      }
      if (draft.kind === 'reminder') {
        const b = balance(c.id);
        if (b <= 0) return reply(`${c.name} — ബാക്കി ഒന്നുമില്ല. സന്ദേശം വേണ്ട.`, { kind: 'answer' });
        const msg = `${c.voc || c.name + ','} ${money(b)} ബാക്കിയുണ്ട്. സൗകര്യം പോലെ തരണേ. നന്ദി. — ${data.shopName}`;
        const url = 'https://wa.me/' + (c.phone || '') + '?text=' + encodeURIComponent(msg);
        st.reminder = { customerId: c.id, msg, url };
        return reply(`സന്ദേശം തയ്യാർ: "${msg}" അയക്കണോ? "അയക്ക്" എന്ന് പറയൂ.`, {
          kind: 'reminder', draftMessage: msg, options: [{ label: 'അയക്ക്', text: 'അയക്ക്' }, { label: 'വേണ്ട', text: 'വേണ്ട' }],
        });
      }
      if (draft.kind === 'payment') {
        if (!draft.amount) return ask('amount', 'എത്ര രൂപ തന്നു?', draft);
        return toConfirm(draft);
      }
      // credit sale
      if (!draft.lines.length) return ask('item', 'എന്ത് സാധനമാണ്?', draft, data.items.map(i => ({ label: i.name, text: i.name })));
      const amb = draft.lines.find(l => !l.itemId && l.ambiguous);
      if (amb) {
        return ask('ambiguousItem', 'ചെറിയ ഉള്ളിയോ സവാളയോ?', draft, amb.ambiguous.map(id => ({ label: item(id).name, text: item(id).name })), { line: draft.lines.indexOf(amb) });
      }
      const noQty = draft.lines.find(l => l.qty == null);
      if (noQty) return ask('qty', `${item(noQty.itemId).name} എത്ര വേണം?`, draft, [], { line: draft.lines.indexOf(noQty) });
      const noPrice = draft.lines.find(l => item(l.itemId).price == null);
      if (noPrice) {
        const it = item(noPrice.itemId);
        return ask('price', it.priceQ || `${it.name} — ഒന്നിന്റെ വില എത്ര രൂപ?`, draft, [], { itemId: it.id });
      }
      return toConfirm(draft);
    }

    function convertQty(it, qty, unit) {
      if (unit === 'g' && it.unit === 'kg') return qty / 1000;
      if (unit === 'kg' && it.unit === 'g') return qty * 1000;
      return qty;
    }

    function toConfirm(draft) {
      st.clarify = null;
      const c = cust(draft.customerId);
      let say, card;
      if (draft.kind === 'credit') {
        draft.lines.forEach(l => { l.qtyN = convertQty(item(l.itemId), l.qty, l.unit); });
        draft.amount = draft.lines.reduce((s, l) => s + l.qtyN * item(l.itemId).price, 0);
        const parts = draft.lines.map(l => {
          const it = item(l.itemId);
          const warn = l.qtyN > it.stock ? ` (സ്റ്റോക്കിൽ ${fmtQty(it.stock)} മാത്രം)` : '';
          return lineText(it, l.qtyN) + warn;
        });
        say = `${c.name}: ${parts.join(', ')}. ആകെ ${money(draft.amount)}. ബാക്കിയിൽ ചേർക്കട്ടെ?`;
        card = { type: 'credit', customer: c.name, lines: draft.lines.map(l => ({ text: lineText(item(l.itemId), l.qtyN), amount: l.qtyN * item(l.itemId).price })), total: draft.amount };
      } else {
        say = `${c.name} ${money(draft.amount)} തന്നു. വരവ് വെക്കട്ടെ?`;
        card = { type: 'payment', customer: c.name, total: draft.amount, balanceAfter: balance(c.id) - draft.amount };
      }
      draft.requireStrong = draft.amount > BIG_AMOUNT;
      if (draft.requireStrong) say += ` തുക ${money(BIG_AMOUNT)}-ൽ കൂടുതലാണ്. ഉറപ്പാണെങ്കിൽ "അതെ" എന്ന് പറയൂ.`;
      st.pending = draft;
      return reply(say, {
        kind: 'confirm', card, requireVoice: draft.requireStrong,
        options: draft.requireStrong ? [{ label: 'വേണ്ട', text: 'വേണ്ട' }] : YES_NO,
      });
    }

    function commit(draft) {
      st.pending = null;
      const c = cust(draft.customerId);
      const e = { id: nextId(), customerId: c.id, type: draft.kind, lines: [], amount: Math.round(draft.amount), ts: now(), undone: false };
      if (draft.kind === 'credit') {
        e.lines = draft.lines.map(l => {
          const it = item(l.itemId);
          it.stock = Math.max(0, +(it.stock - l.qtyN).toFixed(3));
          return { itemId: it.id, qty: l.qtyN, unit: it.unit, price: it.price };
        });
      }
      data.ledger.push(e);
      persist();
      const b = balance(c.id);
      const say = draft.kind === 'credit'
        ? `ചേർത്തു. ${c.name} — ` + (b >= 0 ? `ആകെ ബാക്കി ${money(b)}.` : `മുൻകൂർ ${money(-b)} ബാക്കിയുണ്ട്.`)
        : `വരവ് വെച്ചു. ${c.name} — ഇനി ബാക്കി ${money(Math.max(0, b))}.` + (b < 0 ? ` (${money(-b)} മുൻകൂർ)` : '');
      const low = e.lines.map(l => item(l.itemId)).filter(it => it.stock <= it.lowAt);
      const extra = low.length ? ` ${low.map(i => i.name).join(', ')} തീരാറായി.` : '';
      return reply(say + extra, { kind: 'saved', saved: e });
    }

    function undoLast() {
      const e = [...data.ledger].reverse().find(x => !x.undone && !x.id.startsWith('s'));
      if (!e) return reply('ഒഴിവാക്കാൻ ഒന്നുമില്ല.', { kind: 'info' });
      e.undone = true;
      e.lines.forEach(l => { const it = item(l.itemId); if (it) it.stock = +(it.stock + l.qty).toFixed(3); });
      persist();
      return reply(`അവസാന എൻട്രി ഒഴിവാക്കി: ${cust(e.customerId).name} ${money(e.amount)}.`, { kind: 'saved', undone: e });
    }

    function draftFrom(p, kind) {
      return {
        kind, customerIds: p.customerIds, newName: p.newName, amount: p.amount,
        lines: p.lines.map(l => ({ itemId: l.itemId, ambiguous: l.ambiguous, qty: l.qty, unit: l.unit })),
      };
    }

    const MAJOR = ['credit', 'payment', 'dues', 'lowStock', 'stock', 'balance', 'reminder'];

    // ---------- fresh command ----------
    function fresh(p) {
      switch (p.intent) {
        case 'credit': return advance(draftFrom(p, 'credit'));
        case 'payment': return advance(draftFrom(p, 'payment'));
        case 'balance': return advance(draftFrom(p, 'balance'));
        case 'reminder': return advance(draftFrom(p, 'reminder'));
        case 'undo': return undoLast();
        case 'dues': {
          const week = p.flags.week;
          const list = dues(week);
          if (!list.length) return reply(week ? 'ഈ ആഴ്ച എല്ലാവരും തന്നിട്ടുണ്ട്.' : 'ആർക്കും ബാക്കിയില്ല.', { kind: 'answer', focus: 'dues' });
          const top = list.slice(0, 3).map(x => `${x.c.name} ${money(x.bal)}`).join(', ');
          const more = list.length > 3 ? ` (ആകെ ${list.length} പേർ)` : '';
          return reply(`${week ? 'ഈ ആഴ്ച പൈസ തരാത്തവർ' : 'ബാക്കിയുള്ളവർ'}: ${top}.${more}`, { kind: 'answer', focus: 'dues', list: list.map(x => ({ name: x.c.name, amount: x.bal })) });
        }
        case 'lowStock': {
          const low = lowStock();
          if (!low.length) return reply('ഒന്നും തീരാറായിട്ടില്ല.', { kind: 'answer', focus: 'stock' });
          return reply(`തീരാറായവ: ${low.map(i => lineText(i, i.stock)).join(', ')}.`, { kind: 'answer', focus: 'stock' });
        }
        case 'stock': {
          const its = p.lines.map(l => (l.itemId ? [item(l.itemId)] : l.ambiguous.map(item))).flat();
          return reply(its.map(i => `${i.name}: സ്റ്റോക്ക് ${fmtQty(i.stock)} ${UNIT_ML[i.unit] || 'എണ്ണം'}`).join('. ') + '.', { kind: 'answer', focus: 'stock' });
        }
        case 'confirm': case 'deny': case 'send':
          return reply('ഇപ്പോൾ ഉറപ്പിക്കാൻ ഒന്നുമില്ല. സാധനം, പേര്, അളവ് — പറയൂ.', { kind: 'info' });
        case 'empty':
          return reply('ശരിയായി കേട്ടില്ല, ഒന്നുകൂടി പറയാമോ?', { kind: 'error', understood: false });
        case 'customerOnly': {
          if (p.customerIds.length === 1) return advance(draftFrom(p, 'balance'));
          if (p.customerIds.length > 1) return advance(draftFrom(p, 'balance'));
          return reply('മനസ്സിലായില്ല, ഒന്നുകൂടി പറയാമോ?', { kind: 'error', understood: false });
        }
        default:
          return reply('മനസ്സിലായില്ല, ഒന്നുകൂടി പറയാമോ?', { kind: 'error', understood: false });
      }
    }

    // ---------- answer to a clarifying question ----------
    function resolveClarify(p, source) {
      const cl = st.clarify; const d = cl.draft;
      if (p.intent === 'undo' || (p.intent === 'deny' && cl.field !== 'newCustomer')) {
        st.clarify = null; return reply('ശരി, ഒഴിവാക്കി.', { kind: 'info' });
      }
      switch (cl.field) {
        case 'customer': {
          const hit = p.customerIds.filter(id => cl.ids.includes(id));
          if (hit.length === 1) { d.customerId = hit[0]; st.clarify = null; return advance(d); }
          break;
        }
        case 'customerMissing': {
          if (p.customerIds.length) { d.customerIds = p.customerIds; st.clarify = null; return advance(d); }
          if (p.newName && !MAJOR.includes(p.intent)) { d.newName = p.newName; st.clarify = null; return advance(d); }
          break;
        }
        case 'newCustomer': {
          if (p.intent === 'confirm' || (p.flags.confirm && !p.flags.deny)) {
            const base = d.newName;
            const keys = [base.toLowerCase()];
            const c = { id: 'c' + (data.customers.length + 1) + '_' + now().toString(36), name: base, en: /[a-z]/i.test(base) ? base : '', keys, surnames: [], phone: '' };
            data.customers.push(c); persist();
            d.customerId = c.id; st.clarify = null;
            return advance(d);
          }
          if (p.intent === 'deny') { d.newName = null; d.customerIds = []; st.clarify = null; return advance(d); }
          if (p.customerIds.length) { d.customerIds = p.customerIds; d.newName = null; st.clarify = null; return advance(d); }
          break;
        }
        case 'ambiguousItem': {
          const ln = d.lines[cl.line];
          const direct = p.lines.find(l => l.itemId && ln.ambiguous.includes(l.itemId));
          const pick = direct ? direct.itemId : p.words.small ? 'shallot' : p.words.big ? 'onion' : null;
          if (pick) {
            ln.itemId = pick; ln.ambiguous = null;
            if (ln.qty == null && direct && direct.qty != null) { ln.qty = direct.qty; ln.unit = direct.unit; }
            st.clarify = null; return advance(d);
          }
          break;
        }
        case 'item': {
          if (p.lines.length) { d.lines = p.lines.map(l => ({ itemId: l.itemId, ambiguous: l.ambiguous, qty: l.qty, unit: l.unit })); st.clarify = null; return advance(d); }
          break;
        }
        case 'qty': {
          const q = p.qtys[0];
          if (q) { d.lines[cl.line].qty = q.value; d.lines[cl.line].unit = q.unit; st.clarify = null; return advance(d); }
          break;
        }
        case 'price': {
          const n = p.numbers[0];
          if (n && n.value > 0) { item(cl.itemId).price = n.value; persist(); st.clarify = null; return advance(d); }
          break;
        }
        case 'amount': {
          if (p.amount) { d.amount = p.amount; st.clarify = null; return advance(d); }
          break;
        }
      }
      // Not an answer. A new full command replaces the question; otherwise ask again.
      if (MAJOR.includes(p.intent) && (p.lines.length || p.intent !== 'credit')) { st.clarify = null; return fresh(p); }
      const again = advance(d);
      again.say = 'മനസ്സിലായില്ല. ' + again.say; again.speech = toSpeech(again.say);
      again.understood = false;
      return again;
    }

    // ---------- answer while an entry waits for confirmation ----------
    function resolvePending(p, source) {
      const d = st.pending;
      if (p.intent === 'undo') { st.pending = null; return reply('ശരി, ചേർത്തില്ല.', { kind: 'info' }); }
      const isCorrection = (p.intent === 'deny' || p.intent === 'numberOnly') && (p.qtys.length || p.numbers.length);
      if (isCorrection) {
        if (d.kind === 'payment') {
          d.amount = p.amount || p.numbers[0].value;
        } else {
          const q = p.qtys[0] || { value: p.numbers[0].value, unit: null };
          let idx = -1;
          const named = p.lines.find(l => l.itemId);
          if (named) idx = d.lines.findIndex(l => l.itemId === named.itemId);
          if (idx < 0 && q.unit) idx = d.lines.findIndex(l => item(l.itemId).unit === q.unit || (q.unit === 'g' && item(l.itemId).unit === 'kg'));
          if (idx < 0) idx = 0;
          d.lines[idx].qty = q.value; d.lines[idx].unit = q.unit || d.lines[idx].unit;
        }
        st.pending = null;
        const r = toConfirm(d);
        r.say = 'മാറ്റി. ' + r.say; r.speech = toSpeech(r.say);
        return r;
      }
      if (p.intent === 'confirm' || (p.flags.confirm && !p.flags.deny && !MAJOR.includes(p.intent))) {
        if (d.requireStrong && (!p.flags.strongYes || source === 'tap')) {
          return reply(`തുക വലുതാണ് (${money(d.amount)}). ഉറപ്പിക്കാൻ "അതെ" എന്ന് പറയൂ.`, { kind: 'confirm', requireVoice: true, options: [{ label: 'വേണ്ട', text: 'വേണ്ട' }] });
        }
        return commit(d);
      }
      if (p.intent === 'deny') { st.pending = null; return reply('ശരി, ചേർത്തില്ല.', { kind: 'info' }); }
      if (MAJOR.includes(p.intent)) { st.pending = null; const r = fresh(p); r.say = '(മുമ്പത്തേത് ചേർത്തില്ല.) ' + r.say; r.speech = toSpeech(r.say); return r; }
      const r = toConfirm(d);
      r.say = '"ശരി" എന്നോ "വേണ്ട" എന്നോ പറയൂ. ' + r.say; r.speech = toSpeech(r.say); r.understood = false;
      return r;
    }

    function resolveReminder(p) {
      const rm = st.reminder;
      if (p.intent === 'send' || p.intent === 'confirm' || (p.flags.send && !p.flags.reminder)) {
        st.reminder = null;
        return reply('WhatsApp തുറക്കുന്നു. അവിടെ Send അമർത്തൂ.', { kind: 'saved', action: { type: 'open', url: rm.url } });
      }
      st.reminder = null;
      if (p.intent === 'deny' || p.intent === 'undo') return reply('ശരി, അയച്ചില്ല.', { kind: 'info' });
      return fresh(p);
    }

    // ---------- public API ----------
    function handle(text, o) {
      const source = (o && o.source) || 'voice';
      const p = (o && o.parsed) || Parser.parse(text, data);
      let r;
      if (st.pending) r = resolvePending(p, source);
      else if (st.clarify) r = resolveClarify(p, source);
      else if (st.reminder) r = resolveReminder(p);
      else r = fresh(p);
      r.intent = p.intent;
      r.heard = text;
      return r;
    }

    // Tap fallback: build a credit draft straight from buttons, still confirmed before saving.
    function submitTap(customerId, lines) {
      st.pending = null; st.clarify = null; st.reminder = null;
      return advance({ kind: 'credit', customerIds: [customerId], lines: lines.map(l => ({ itemId: l.itemId, qty: l.qty, unit: null })) });
    }

    function reset() { data = seed(now()); st = { pending: null, clarify: null, reminder: null }; persist(); }
    function cancelAll() { st = { pending: null, clarify: null, reminder: null }; }

    return {
      handle, submitTap, reset, cancelAll, balance, dues, lowStock,
      get data() { return data; },
      get state() { return st.pending ? 'confirming' : st.clarify ? 'clarifying' : st.reminder ? 'reminder' : 'idle'; },
      customerList: () => data.customers.map(c => ({ name: c.name, en: c.en })),
      itemList: () => data.items.map(i => ({ name: i.name, en: i.en, unit: i.unit })),
    };
  }

  return { createEngine, seed, money, toSpeech, fmtQty, BIG_AMOUNT };
});
