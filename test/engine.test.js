// Run with: npm test   (node --test, no dependencies)
const test = require('node:test');
const assert = require('node:assert');
const { createEngine } = require('../public/js/engine.js');
const { parse } = require('../public/js/parser.js');

const fresh = () => { const e = createEngine(); return t => e.handle(t); };

test('credit sale asks which Ramesh, corrects, confirms', () => {
  const say = fresh();
  assert.match(say('രമേഷിന് രണ്ട് കിലോ അരി, ഒരു കുപ്പി വെളിച്ചെണ്ണ, ബാക്കി എഴുതിക്കോ').say, /ഏത് രമേഷ്/);
  assert.match(say('നായർ').say, /2 കിലോ അരി.*ആകെ ₹306/);
  assert.match(say('അല്ല, മൂന്ന് കിലോ').say, /3 കിലോ അരി.*₹354/);
  const r = say('ശരി');
  assert.equal(r.kind, 'saved');
  assert.match(r.say, /₹804/);
});

test('nothing is saved without confirmation', () => {
  const e = createEngine();
  const before = e.data.ledger.length;
  e.handle('സുമയ്ക്ക് രണ്ട് കിലോ അരി ബാക്കി');
  e.handle('വേണ്ട');
  assert.equal(e.data.ledger.length, before);
});

test('payment, balance, dues, stock, low stock', () => {
  const say = fresh();
  say('സുമ ഇരുനൂറ് രൂപ തന്നു');
  assert.match(say('ശരി').say, /₹620/);
  assert.match(say('ജോസഫിന് എത്ര ബാക്കിയുണ്ട്?').say, /₹1,250/);
  assert.match(say('ഈ ആഴ്ച ആര് പൈസ തന്നിട്ടില്ല?').say, /ജോസഫ്/);
  assert.match(say('അരി എത്ര ബാക്കിയുണ്ട്?').say, /40 കിലോ/);
  assert.match(say('എന്തൊക്കെയാണ് തീരാറായത്?').say, /ചെറിയ ഉള്ളി/);
});

test('reminder is only sent after the owner says send', () => {
  const say = fresh();
  const r1 = say('ജോസഫിന് റിമൈൻഡർ അയക്ക്');
  assert.equal(r1.kind, 'reminder');
  assert.ok(!r1.action);
  const r2 = say('അയക്ക്');
  assert.match(r2.action.url, /^https:\/\/wa\.me\//);
});

test('undo, Manglish, shallot vs onion, new customer', () => {
  const say = fresh();
  say('abdulinu randu packet paal baaki');
  assert.match(say('ok').say, /അബ്ദുൾ/);
  assert.match(say('ഒഴിവാക്ക്').say, /ഒഴിവാക്കി/);
  assert.match(say('സുമയ്ക്ക് ഒരു കിലോ ഉള്ളി').say, /ചെറിയ ഉള്ളിയോ സവാളയോ/);
  assert.match(say('സവാള').say, /സവാള.*₹40/);
  say('വേണ്ട');
  assert.match(say('സുരേഷിന് ഒരു സോപ്പ്').say, /പുതിയ ആളാണോ\? സുരേഷ്/);
  assert.match(say('ശരി').say, /സുരേഷ്: 1 സോപ്പ്/);
});

test('amounts above ₹5000 need a spoken "അതെ"', () => {
  const e = createEngine();
  e.handle('Ramesh Kumar 6000 rupees paid');
  assert.equal(e.handle('ശരി', { source: 'tap' }).kind, 'confirm');
  assert.equal(e.handle('അതെ').kind, 'saved');
});

test('noise and empty input are not saved', () => {
  const say = fresh();
  assert.equal(say('').understood, false);
  assert.equal(say('asdf qwer zzz').understood, false);
});

test('parser normalises numbers and units in three scripts', () => {
  const d = createEngine().data;
  assert.equal(parse('രമേഷ് നായർ ഇരുനൂറ്റി അമ്പത് രൂപ തന്നു', d).amount, 250);
  assert.equal(parse('ramesh nair two hundred rs paid', d).amount, 200);
  const p = parse('suma ku 500 gram sugar', d);
  assert.deepEqual([p.lines[0].qty, p.lines[0].unit], [500, 'g']);
  assert.equal(parse('അര കിലോ പഞ്ചസാര സുമയ്ക്ക്', d).lines[0].qty, 0.5);
});
