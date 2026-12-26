const P = require('../planner.js');
const assert = require('assert');

const cfg = {
  agents: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map(id => ({ id, renfort: false, cdt: id === 'A1' || id === 'A4' }))
    .concat([{ id: 'R1', renfort: true, cdt: false }]),
  tables: P.DEFAULT_TABLES,
  cycle: { anchor: '2027-01-01', normal: ['J1', 'J2', 'J3', 'OFF', 'OFF', 'OFF'], optionPeriods: [{ from: '2027-06-01', to: '2027-09-30' }] },
  holidays: [], minStaff: 4, nightCount: 3, j0Range: '10:00-18:30', j2EarlyMax: '10:00', weights: {}
};

// ---- cycle : longueur inchangée, J0 sur le dernier OFF avant le J1 en période d'option
const R = P.buildRoles(cfg.cycle, '2027-01-01', '2027-12-31');
Object.keys(R).sort().forEach((k, i) => {
  if (k > '2027-12-31') return;
  const base = ['J1', 'J2', 'J3', 'OFF', 'OFF', 'OFF'][i % 6];
  const exp = (base === 'OFF' && i % 6 === 5 && k >= '2027-06-01' && k <= '2027-09-30') ? 'J0' : base;
  assert.strictEqual(R[k], exp, k);
});

// ---- demandes pseudo-aléatoires
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const requests = [];
for (let i = 0; i < 40; i++) {
  const a = 'A' + (1 + Math.floor(rnd() * 7));
  const d = P.addDays('2027-01-01', Math.floor(rnd() * 360));
  requests.push({ agent: a, from: d, to: P.addDays(d, Math.floor(rnd() * 6)), type: 'C' });
}
requests.push({ agent: 'R1', from: '2027-01-02', to: '2027-01-02', type: 'RENFORT' }, { agent: 'R1', from: '2027-03-10', to: '2027-03-12', type: 'RENFORT' },
  { agent: 'A2', from: '2027-02-01', to: '2027-02-28', type: 'CDT' },
  { agent: 'A5', from: '2027-06-05', to: '2027-06-05', type: 'VEUT', value: 'j0' }, { agent: 'A1', from: '2027-06-11', to: '2027-06-11', type: 'EVITE', value: 'j0' },
  { agent: 'A3', from: '2027-01-05', to: '2027-01-05', type: 'EVITE', value: 'nuit' });

// ---- génération de l'année
const hist = (all, m) => all.filter(d => d.date >= P.addDays(P.monthRange(m)[0], -P.HISTORY_DAYS));
let all = []; const bases = {};
for (let m = 1; m <= 12; m++) {
  const month = '2027-' + String(m).padStart(2, '0');
  const base = P.computeCounters(all, cfg, {}); bases[month] = base;
  const res = P.generateMonth(cfg, requests, base, month, null, hist(all, month));
  res.days.forEach(d => {
    if (d.role === 'OFF') return;
    if (d.role === 'J0') { assert.strictEqual(Object.keys(d.assign).length, 1); return; }
    const reg = Object.keys(d.absent).filter(i => i !== 'R1').length;
    assert.strictEqual(Object.keys(d.assign).length, 7 - reg + (d.assign.R1 ? 1 : 0), d.date);
    Object.values(d.assign).map(a => a.rank).sort((a, b) => a - b).forEach((r, i) => assert.strictEqual(r, i + 1));
    if (d.assign.R1) assert(['2027-01-02', '2027-03-10', '2027-03-11', '2027-03-12'].includes(d.date), 'renfort hors demande ' + d.date);
  });
  all = all.concat(res.days);
}
const byDate = Object.fromEntries(all.map(d => [d.date, d]));

// ---- chef de tour : rang 1 toujours CDT quand un CDT est présent
let noCdt = 0;
all.forEach(d => {
  if (d.role === 'OFF' || d.role === 'J0' || !Object.keys(d.assign).length) return;
  const ids = Object.keys(d.assign), r1 = ids.find(i => d.assign[i].rank === 1);
  if (ids.some(i => d.cdt[i])) assert(d.cdt[r1], 'rang 1 non CDT ' + d.date);
  else { noCdt++; assert(d.warnings.some(w => w.startsWith('CDT : ')), 'alerte CDT ' + d.date); }
});

// ---- N1 / repas : un seul de chaque, deux agents différents, parmi les agents de nuit
let nights = 0;
all.filter(d => d.role === 'J3' && Object.keys(d.assign).length).forEach(d => {
  const ids = Object.keys(d.assign), night = ids.filter(i => d.assign[i].rank <= cfg.nightCount);
  const n1 = ids.filter(i => d.assign[i].n1), meal = ids.filter(i => d.assign[i].meal);
  assert.strictEqual(n1.length, 1, 'N1 ' + d.date); assert.strictEqual(meal.length, night.length >= 2 ? 1 : 0, 'repas ' + d.date);
  assert(night.includes(n1[0])); if (meal.length) { assert(night.includes(meal[0])); assert.notStrictEqual(n1[0], meal[0]); }
  nights++;
});

// ---- horaire du J0 : 10h00-18h30 du lundi au samedi, 10h00-18h00 le dimanche / férié
{
  const j0s = all.filter(d => d.role === 'J0' && Object.keys(d.assign).length);
  j0s.forEach(d => { const a = Object.values(d.assign)[0]; assert.strictEqual(a.range, d.dayType === 'sunday' ? '10:00-18:00' : '10:00-18:30', 'horaire J0 ' + d.date); });
  assert(j0s.some(d => d.dayType === 'sunday') && j0s.some(d => d.dayType !== 'sunday'), 'J0 en semaine et le dimanche dans l\'année simulée');
  console.log('J0 : ' + j0s.filter(d => d.dayType === 'sunday').length + ' dimanche(s) / férié(s) en 10h00-18h00, ' + j0s.filter(d => d.dayType !== 'sunday').length + ' autres en 10h00-18h30');
}

// ---- J0 jamais attribué à l'agent N1 du J3 du même cycle (sauf alerte)
let j0n = 0;
all.filter(d => d.role === 'J0').forEach(d => {
  const j3 = byDate[P.addDays(d.date, -3)], who = Object.keys(d.assign)[0];
  if (j3 && j3.assign[who] && j3.assign[who].n1) assert(d.warnings.some(w => /N1/.test(w)), 'J0 après N1 sans alerte ' + d.date);
  else j0n++;
});

// ---- pas de J0 la veille d'un congé ou d'une récup (règle souple : sinon alerte)
let j0Leave = 0, j0LeaveOk = 0;
all.filter(d => d.role === 'J0' && Object.keys(d.assign).length).forEach(d => {
  const who = Object.keys(d.assign)[0], nd = byDate[P.addDays(d.date, 1)];
  if (nd && nd.absentType && ['CF', 'CYC', 'RS', 'RMT', 'RPT', 'REC'].includes(nd.absentType[who])) { j0Leave++; assert(d.warnings.some(w => /la veille/.test(w)), 'J0 la veille d\'un congé sans alerte ' + d.date); }
  else j0LeaveOk++;
});
{
  // cycle 2027-06-06 → 2027-06-11 : J0 le 11/06, J1 le 12/06 ; FAV (le moins de J0, hors N1 du 08/06) est en tête pour le J0
  const AG = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
  const at = (days, k) => days.find(d => d.date === k);
  const n1Of = days => { const d = at(days, '2027-06-08'); return Object.keys(d.assign).find(i => d.assign[i].n1); };
  const j0Of = days => Object.keys(at(days, '2027-06-11').assign)[0];
  const base0 = {}; AG.forEach(a => { base0[a] = { j0: 5 }; });
  const n1Agent = n1Of(P.generateMonth(cfg, [], base0, '2027-06', null, []).days);
  const FAV = AG.find(a => a !== n1Agent);
  const base = {}; AG.forEach(a => { base[a] = { j0: a === FAV ? 0 : 5 }; });
  const gen = (rq, prev) => P.generateMonth(cfg, rq, base, '2027-06', prev || null, []).days;
  const free = gen([]);
  assert.strictEqual(n1Of(free), n1Agent, 'N1 indépendante du compteur de J0'); assert.strictEqual(j0Of(free), FAV, FAV + ' attendu au J0 sans contrainte');
  // récup RS le lendemain : FAV ne fait pas le J0, sans alerte
  let days = gen([{ agent: FAV, from: '2027-06-12', to: '2027-06-12', type: 'RS' }]), j0 = at(days, '2027-06-11');
  assert.notStrictEqual(j0Of(days), FAV, 'pas de J0 la veille d\'une récup'); assert.notStrictEqual(j0Of(days), n1Of(days)); assert(!j0.warnings.some(w => /la veille/.test(w)));
  // souhait J0 de l'agent : il le garde malgré sa récup du lendemain
  days = gen([{ agent: FAV, from: '2027-06-12', to: '2027-06-12', type: 'RS' }, { agent: FAV, from: '2027-06-11', to: '2027-06-11', type: 'VEUT', value: 'j0' }]);
  assert.strictEqual(j0Of(days), FAV, 'souhait J0 respecté malgré la récup du lendemain'); assert(!at(days, '2027-06-11').warnings.some(w => /la veille/.test(w)));
  // tous en congé le lendemain sauf l'agent de la N1 : la règle N1 passe d'abord, alerte « la veille »
  days = gen(AG.filter(a => a !== n1Agent).map(a => ({ agent: a, from: '2027-06-12', to: '2027-06-12', type: 'CF' })));
  j0 = at(days, '2027-06-11');
  assert.strictEqual(n1Of(days), n1Agent); assert.notStrictEqual(j0Of(days), n1Agent, 'la règle N1 prime'); assert(j0.warnings.some(w => /la veille/.test(w)), 'alerte J0 la veille d\'un congé');
  // J0 figé puis congé posé après coup pour le lendemain : J0 conservé, alerte
  const frozen = {}; free.forEach(d => { frozen[d.date] = Object.assign({}, d, { frozen: true }); });
  const j0Who = Object.keys(at(free, '2027-06-11').assign)[0];
  days = gen([{ agent: j0Who, from: '2027-06-12', to: '2027-06-12', type: 'CF' }], frozen);
  j0 = at(days, '2027-06-11');
  assert(j0.assign[j0Who], 'J0 figé conservé'); assert(j0.warnings.some(w => /J0 figé .* la veille/.test(w)), 'alerte J0 figé la veille d\'un congé');
  console.log('J0 et congés : OK (pas de J0 la veille d\'un congé ou d\'une récup, sauf souhait ; règle N1 prioritaire ; ' + j0Leave + ' exception(s) avec alerte sur ' + (j0Leave + j0LeaveOk) + ' J0 dans l\'année)');
}

// ---- J2 tôt la veille d'une nuit
let nightAg = 0, withEarly = 0, planned = 0, planOk = 0;
all.filter(d => d.role === 'J3').forEach(d => {
  const pd = byDate[P.addDays(d.date, -1)]; if (!pd || pd.role !== 'J2') return;
  const night = Object.keys(d.assign).filter(i => d.assign[i].rank <= cfg.nightCount);
  night.forEach(i => { nightAg++; if (pd.assign[i] && P.slotMetrics && (() => { const a = pd.assign[i]; return a.kind === 'J2' && P.parseRange(a.range).start <= 600; })()) withEarly++; });
  if (pd.nextNight) { planned++; if (night.slice().sort().join() === pd.nextNight.slice().sort().join()) planOk++; }
});

// ---- échange : seuls les 2 agents sont verrouillés, conservés à la régénération
{
  const month = '2027-02', base = bases[month], monthDays = all.filter(d => d.date.startsWith(month));
  const d = monthDays.find(x => x.role === 'J1' && Object.keys(x.assign).length >= 4);
  const copy = JSON.parse(JSON.stringify(d));
  const [x, y] = Object.keys(copy.assign).slice(0, 2);
  P.swapAgents(copy, x, y);
  assert.deepStrictEqual(Object.keys(copy.lockedAgents).sort(), [x, y].sort());
  const prev = Object.fromEntries(monthDays.map(z => [z.date, z.date === d.date ? copy : z]));
  const res = P.generateMonth(cfg, requests, base, month, prev, hist(all.filter(z => z.date < month + '-01'), month));
  const nd = res.days.find(z => z.date === d.date);
  assert.strictEqual(nd.assign[x].slot, copy.assign[x].slot); assert.strictEqual(nd.assign[y].slot, copy.assign[y].slot);
  assert.deepStrictEqual(Object.keys(nd.lockedAgents).sort(), [x, y].sort());
  Object.values(nd.assign).map(a => a.rank).sort((a, b) => a - b).forEach((r, i) => assert.strictEqual(r, i + 1));
  // N1/repas : l'échange déplace la vacation complète
  const j3 = JSON.parse(JSON.stringify(monthDays.find(z => z.role === 'J3' && Object.keys(z.assign).length >= 4)));
  const n1 = Object.keys(j3.assign).find(i => j3.assign[i].n1), plain = Object.keys(j3.assign).find(i => j3.assign[i].rank > cfg.nightCount);
  P.swapAgents(j3, n1, plain); assert(j3.assign[plain].n1 && !j3.assign[n1].n1);
  console.log('échange : OK (verrou limité à', x, 'et', y + ')');
}

// ---- échange des J0 : donné à un collègue ou échangé entre deux dates, conservé à la régénération (Damien, 19/12/2026)
{
  const AG = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
  const gen = (rq, prev) => P.generateMonth(cfg, rq, {}, '2027-06', prev || null, []).days;
  const clone = x => JSON.parse(JSON.stringify(x)), at = (days, k) => days.find(d => d.date === k);
  const prevOf = days => Object.fromEntries(days.map(d => [d.date, d]));
  const free = gen([]), j0s = free.filter(d => P.j0Holder(d));
  const n1Of = (days, d) => { const j3 = at(days, P.addDays(d.date, -3)); return j3 && Object.keys(j3.assign).find(i => j3.assign[i].n1); };
  assert(j0s.length >= 3, 'plusieurs J0 en juin');
  const D1 = j0s.find(d => n1Of(free, d)), a = P.j0Holder(D1), b = AG.find(i => i !== a && i !== n1Of(free, D1));
  // don du J0 : l'horaire du jour ne change pas, un seul J0, verrou sur le nouveau titulaire
  let days = clone(free); P.changeJ0(cfg, [], days, D1.date, b);
  let d = at(days, D1.date);
  assert.deepStrictEqual(Object.keys(d.assign), [b]); assert.strictEqual(d.assign[b].range, D1.assign[a].range); assert.deepStrictEqual(d.lockedAgents, { [b]: true });
  const c0 = P.computeCounters(free, cfg, {}), c1 = P.computeCounters(days, cfg, {});
  assert.strictEqual(c1[a].j0, c0[a].j0 - 1); assert.strictEqual(c1[b].j0, c0[b].j0 + 1);
  assert.strictEqual(P.j0Holder(at(gen([], prevOf(days)), D1.date)), b, 'J0 échangé conservé à la régénération (mois dégelé)');
  // le nouveau titulaire devient absent : J0 réattribué, alerte
  const gone = at(gen([{ agent: b, from: D1.date, to: D1.date, type: 'AM' }], prevOf(days)), D1.date);
  assert(P.j0Holder(gone) && P.j0Holder(gone) !== b); assert(gone.warnings.some(w => /J0 verrouillé de .* retiré/.test(w)));
  // échange de deux dates : chacun garde son nombre de J0, chaque jour garde son horaire
  const pair = j0s.flatMap(x => j0s.map(y => [x, y])).find(([x, y]) => x.dayType === 'sunday' && P.j0Holder(x) !== P.j0Holder(y)) || j0s.flatMap(x => j0s.map(y => [x, y])).find(([x, y]) => P.j0Holder(x) !== P.j0Holder(y));
  const [X, Y] = pair, hx = P.j0Holder(X), hy = P.j0Holder(Y);
  days = clone(free); P.changeJ0(cfg, [], days, X.date, hy, Y.date);
  assert.strictEqual(P.j0Holder(at(days, X.date)), hy); assert.strictEqual(P.j0Holder(at(days, Y.date)), hx);
  assert.strictEqual(at(days, X.date).assign[hy].range, X.assign[hx].range); assert.strictEqual(at(days, Y.date).assign[hx].range, Y.assign[hy].range);
  const c2 = P.computeCounters(days, cfg, {}); AG.forEach(i => assert.strictEqual(c2[i].j0, c0[i].j0));
  // refus sans rien modifier : absent, congé cycle (6e jour), renfort, échange dont une moitié est impossible
  const refuse = (rq, ...args) => { const z = clone(free), s = JSON.stringify(z); assert.throws(() => P.changeJ0(cfg, rq, z, ...args)); assert.strictEqual(JSON.stringify(z), s, 'refus : planning intact'); };
  refuse([{ agent: b, from: D1.date, to: D1.date, type: 'CF' }], D1.date, b);
  refuse([{ agent: b, from: D1.date, to: D1.date, type: 'CYC' }], D1.date, b);
  refuse([{ agent: hx, from: Y.date, to: Y.date, type: 'RS' }], X.date, hy, Y.date);
  refuse([], D1.date, a); refuse([], D1.date, cfg.agents.find(g => g.renfort).id);
  // règles souples : échange permis, avec alerte
  const n1 = n1Of(free, D1);
  days = clone(free); P.changeJ0(cfg, [], days, D1.date, n1); assert(at(days, D1.date).warnings.some(w => /après sa N1/.test(w)));
  P.changeJ0(cfg, [], days, D1.date, b); assert(!at(days, D1.date).warnings.some(w => /après sa N1/.test(w)), 'alerte levée quand le J0 change encore de main');
  const veille = P.j0Check(cfg, [{ agent: b, from: P.addDays(D1.date, 1), to: P.addDays(D1.date, 1), type: 'RS' }], free, D1.date, b);
  assert(veille.ok && veille.warns.some(w => /la veille/.test(w)));
  console.log('échange de J0 : OK (don ' + a + ' → ' + b + ', échange ' + X.date + ' ↔ ' + Y.date + ', verrou, refus, alertes)');
}

// ---- journées figées : conservées à l'identique à la régénération, le reste est recalculé
{
  const month = '2027-02', base = bases[month], monthDays = all.filter(d => d.date.startsWith(month));
  const copy = JSON.parse(JSON.stringify(monthDays));
  const frozenDates = copy.filter(d => d.date <= '2027-02-14' && d.role !== 'OFF').map(d => { d.frozen = true; return d.date; });
  const prev = Object.fromEntries(copy.map(z => [z.date, z]));
  // des demandes changent après coup : un congé sur une journée figée et un sur une journée libre
  const rq2 = requests.concat([{ agent: 'A6', from: '2027-02-09', to: '2027-02-09', type: 'C' }, { agent: 'A5', from: '2027-02-20', to: '2027-02-27', type: 'C' }]);
  const res = P.generateMonth(cfg, rq2, base, month, prev, hist(all.filter(z => z.date < month + '-01'), month));
  const sig = d => JSON.stringify(Object.keys(d.assign).sort().map(i => [i, d.assign[i].slot, !!d.assign[i].n1, !!d.assign[i].meal]));
  frozenDates.forEach(k => {
    const a = prev[k], b = res.days.find(z => z.date === k);
    assert.strictEqual(sig(b), sig(a), 'journée figée modifiée ' + k); assert(b.frozen);
  });
  const dead = res.days.find(z => z.date === '2027-02-09');
  if (dead.role !== 'OFF') assert(dead.warnings.some(w => /figée/.test(w) && /A6/.test(w)), 'alerte agent indisponible sur journée figée');
  const free = res.days.filter(z => z.date > '2027-02-14' && z.role !== 'OFF');
  free.forEach(z => { assert(!z.frozen); if (z.assign.A5 && z.date >= '2027-02-20' && z.date <= '2027-02-27') assert.fail('congé ignoré ' + z.date); });
  console.log('figées :', frozenDates.length, 'journées conservées à l\'identique ; reste recalculé (', free.length, 'journées )');
}

// ---- demande posée après coup : seules les journées concernées sont recalculées (mois figé ou non)
{
  const month = '2027-03', base = bases[month], h = hist(all.filter(z => z.date < month + '-01'), month);
  const sig = d => JSON.stringify(Object.keys(d.assign).sort().map(i => [i, d.assign[i].slot, d.assign[i].range, !!d.assign[i].n1, !!d.assign[i].meal]));
  [true, false].forEach(frozen => {
    const days = JSON.parse(JSON.stringify(all.filter(d => d.date.startsWith(month))));
    days.forEach(d => { if (d.role !== 'OFF') d.frozen = frozen; else delete d.frozen; });
    // rien n'a changé : aucune journée à recalculer
    assert.strictEqual(P.updateDays(cfg, requests, base, month, days, h).result, null);
    // congé posé après coup sur un J1 où l'agent travaille
    const d = days.find(x => x.role === 'J1' && x.assign.A3 && Object.keys(x.assign).length >= 5);
    const r = P.updateDays(cfg, requests.concat([{ agent: 'A3', from: d.date, to: d.date, type: 'CF' }]), base, month, days, h);
    assert.deepStrictEqual(r.dates, [d.date]);
    r.result.days.forEach(nd => {
      const od = days.find(x => x.date === nd.date);
      assert.strictEqual(!!nd.frozen, !!od.frozen, 'état figé ' + nd.date);
      if (nd.date !== d.date) assert.strictEqual(sig(nd), sig(od), 'journée non concernée modifiée ' + nd.date);
    });
    const nd = r.result.days.find(x => x.date === d.date);
    assert(!nd.assign.A3 && nd.absent.A3 === 'CF');
    assert.strictEqual(Object.keys(nd.assign).length, Object.keys(d.assign).length - 1);
    const ch = r.changes[0];
    assert(ch.items.some(it => it.id === 'A3' && it.before.slot && it.after.absent === 'CF'));
    ch.items.forEach(it => { if (it.id !== 'A3') assert(it.before && it.after && it.after.slot, 'changement listé ' + it.id); });
    // congé retiré après coup : l'agent retrouve une vacation ce jour-là seulement
    const back = P.updateDays(cfg, requests, base, month, r.result.days.map(x => Object.assign({}, x, { frozen: frozen && x.role !== 'OFF' })), h);
    assert.deepStrictEqual(back.dates, [d.date]);
    assert(back.result.days.find(x => x.date === d.date).assign.A3);
  });
  // TDS publié (stable) : mêmes vacations redistribuées pour changer le moins d'agents possible
  {
    const days = JSON.parse(JSON.stringify(all.filter(d => d.date.startsWith(month))));
    days.forEach(d => { if (d.role !== 'OFF') d.frozen = true; });
    let nStable = 0, nFree = 0, nDays = 0;
    days.filter(x => ['J1', 'J2', 'J3'].includes(x.role) && x.assign.A3 && Object.keys(x.assign).length >= 5).forEach(d => {
      const rq = requests.concat([{ agent: 'A3', from: d.date, to: d.date, type: 'RS' }]);
      const free = P.updateDays(cfg, rq, base, month, days, h), st = P.updateDays(cfg, rq, base, month, days, h, { stable: true });
      const others = r => r.changes[0].items.filter(it => it.id !== 'A3').length;
      assert(others(st) <= others(free), 'stable ' + d.date);
      nStable += others(st); nFree += others(free); nDays++;
      const nd = st.result.days.find(x => x.date === d.date), r1 = Object.keys(nd.assign).find(i => nd.assign[i].rank === 1);
      if (Object.keys(nd.assign).some(i => nd.cdt[i])) assert(nd.cdt[r1], 'rang 1 CDT ' + d.date);
      // mêmes vacations, simplement redistribuées
      const sl = x => Object.values(x.assign).map(a => a.slot + (a.n1 ? 'N' : '') + (a.meal ? 'M' : '')).sort().join();
      assert.strictEqual(sl(nd), sl(free.result.days.find(x => x.date === d.date)));
    });
    assert(nDays > 3 && nStable < nFree, 'la redistribution doit réduire les changements : ' + nStable + ' / ' + nFree);
    console.log('TDS publié : OK — agents touchés par une absence posée après coup', nStable, 'au lieu de', nFree, 'sur', nDays, 'journées');
  }

  console.log('demande après coup : OK (seule la journée posée est recalculée, changements de vacation listés)');
}

// ---- rattrapage après absence : une agente absente tout janvier revient à parité sur les nuits
{
  const ids = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];
  const c2 = { ...cfg, agents: ids.map(id => ({ id, renfort: false, cdt: id === 'B3' || id === 'B1' })) };
  const rq = [{ agent: 'B4', from: '2027-01-01', to: '2027-01-31', type: 'C' }];
  const run = credit => {
    const conf = { ...c2, absenceCredit: credit }; let d = [];
    for (let m = 1; m <= 4; m++) { const mo = '2027-0' + m; d = d.concat(P.generateMonth(conf, rq, P.computeCounters(d, conf, {}), mo, null, d.filter(z => z.date >= P.addDays(P.monthRange(mo)[0], -8))).days); }
    return P.computeCounters(d, conf, {});
  };
  const withCredit = run(1), without = run(0);
  const others = ids.filter(i => i !== 'B4' && i !== 'B3' && i !== 'B1');
  const avg = r => others.reduce((s, i) => s + r[i].nights, 0) / others.length;
  console.log('rattrapage (4 mois, B4 absente en janvier) — B4:', withCredit.B4.nights, 'avec crédit |', without.B4.nights, 'sans | autres non-CDT en moyenne:', avg(withCredit).toFixed(1));
  assert(withCredit.B4.nights >= avg(withCredit) - 1, 'B4 doit rattraper ses nuits');
  assert(withCredit.B4.nights > without.B4.nights, 'le crédit d\'absence doit aider le rattrapage');
}

// ---- rythme de rattrapage : au plus 3 nuits et 2 N1 par agent et par mois, la 2e N1 reste exceptionnelle
{
  const ids = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'];
  const c3 = { ...cfg, agents: ids.map((id, i) => ({ id, renfort: false, cdt: i < 3 })) };
  const rq = [{ agent: 'B4', from: '2027-01-04', to: '2027-02-21', type: 'C' }, { agent: 'B5', from: '2027-10-04', to: '2027-11-14', type: 'C' }];
  let d = [], over = 0, twoN1 = 0, natMonths = [];
  for (let m = 1; m <= 12; m++) {
    const mo = '2027-' + String(m).padStart(2, '0');
    const res = P.generateMonth(c3, rq, P.computeCounters(d, c3, {}), mo, null, d.filter(z => z.date >= P.addDays(P.monthRange(mo)[0], -8)));
    const mc = P.computeCounters(res.days, c3, {});
    ids.forEach(i => { if (mc[i].nights > 3 || mc[i].n1 > 2) over++; if (mc[i].n1 === 2) twoN1++; });
    natMonths.push(mc.B4.nights);
    d = d.concat(res.days);
  }
  const fc = P.computeCounters(d, c3, {});
  const rate = ids.reduce((s, i) => s + fc[i].nights, 0) / ids.reduce((s, i) => s + P.effDays(fc[i], c3, 'nights'), 0);
  const natDev = fc.B4.nights - rate * P.effDays(fc.B4, c3, 'nights');
  console.log('rythme : B4 (congés janv.-févr.) nuits par mois', natMonths.join(' '), '| écart fin d\'année', natDev.toFixed(1), '| mois à 2 N1 :', twoN1);
  assert.strictEqual(over, 0, 'plafond mensuel de nuits / N1 dépassé');
  assert(twoN1 <= 2, '2e N1 du mois trop fréquente');
  assert(Math.max(...natMonths) <= 3);
  assert(natDev > -2, 'B4 doit avoir rattrapé l\'essentiel de ses nuits sur l\'année');
}

// ---- grilles horaires : période creuse hors période d'option (juin-septembre ici), grille d'option pendant
{
  let creuse = 0, option = 0;
  all.forEach(d => {
    if (d.role !== 'J1' && d.role !== 'J2' && d.role !== 'J3') return;
    const inOpt = d.date >= '2027-06-01' && d.date <= '2027-09-30';
    const grid = inOpt ? P.DEFAULT_TABLES : P.DEFAULT_TABLES_CREUSE;
    assert.strictEqual(d.period, inOpt ? 'option' : 'creuse', 'période ' + d.date);
    Object.values(d.assign).forEach(a => assert.strictEqual(a.range, grid[d.dayType][a.kind][a.rank - 1], 'horaire ' + d.date + ' ' + a.slot));
    if (inOpt) option++; else creuse++;
  });
  assert(creuse > 0 && option > 0);
  assert.strictEqual(P.periodOf(cfg, '2027-05-31'), 'creuse'); assert.strictEqual(P.periodOf(cfg, '2027-06-01'), 'option');
  console.log('grilles : ' + creuse + ' jours en période creuse, ' + option + ' en période d\'option, horaires conformes');
}

// ---- saisonnalité 2027 (note de service) : périodes d'option par défaut
{
  const c27 = { ...cfg, cycle: { ...cfg.cycle, optionPeriods: P.DEFAULT_OPTION_PERIODS } };
  [['2027-01-12', 'creuse'], ['2027-01-13', 'option'], ['2027-07-23', 'option'], ['2027-07-24', 'creuse'], ['2027-08-31', 'creuse'],
   ['2027-09-01', 'option'], ['2027-12-17', 'option'], ['2027-12-18', 'creuse']].forEach(([k, p]) => assert.strictEqual(P.periodOf(c27, k), p, k));
  // les périodes d'option font 16 et 9 cycles de 12 jours
  assert.strictEqual(P.daysBetween('2027-01-13', '2027-07-23') + 1, 16 * 12);
  assert.strictEqual(P.daysBetween('2027-09-01', '2027-12-17') + 1, 9 * 12);
  console.log('saisonnalité 2027 : OK');
}

// ---- contrôle d'effectif des demandes (avant génération)
{
  const rq = [
    { agent: 'A1', from: '2027-01-01', to: '2027-01-01', type: 'C' }, { agent: 'A4', from: '2027-01-01', to: '2027-01-01', type: 'C' }, // les 2 CDT absents le 1er
    { agent: 'A2', from: '2027-01-02', to: '2027-01-02', type: 'C' }, { agent: 'A3', from: '2027-01-02', to: '2027-01-02', type: 'REC' },
    { agent: 'A5', from: '2027-01-02', to: '2027-01-02', type: 'FORM' }, { agent: 'A6', from: '2027-01-02', to: '2027-01-02', type: 'C' }
  ];
  const chk = P.staffingCheck(cfg, rq, '2027-01-01', '2027-01-06');
  assert.deepStrictEqual(Object.keys(chk), ['2027-01-01', '2027-01-02', '2027-01-03'], 'seuls les jours de cycle sont contrôlés');
  assert(chk['2027-01-01'].problems.includes('aucun chef de tour'));
  assert.strictEqual(chk['2027-01-02'].avail.length, 3, '7 agents - 4 absents, renfort non compté sans demande RENFORT');
  assert(chk['2027-01-02'].problems.some(x => x.startsWith('3 agent(s) pour 4 minimum')));
  assert(chk['2027-01-02'].problems.some(x => /quota d'absences dépassé : 4/.test(x)), 'la formation compte désormais sur le quota');
  assert.deepStrictEqual(chk['2027-01-03'].problems, []);
  console.log('contrôle des demandes : OK');
}

// ---- quotas d'absences (alpha / bêta) et besoin de couverture (BC), note de service page 9
{
  // cardinal 7 (A1..A7, le renfort ne compte pas) ; 2027-01-08 = vendredi, J2, période creuse → alpha 3
  assert.strictEqual(P.cardinalOf(cfg), 7);
  const q = P.quotaFor(cfg, '2027-01-08', 'J2', 'weekday');
  assert.deepStrictEqual([q.alpha, q.beta, q.cardinal], [3, 0, 7]);
  const abs = (ids, type) => ids.map(a => ({ agent: a, from: '2027-01-08', to: '2027-01-08', type }));
  const c3 = P.staffingCheck(cfg, abs(['A2', 'A3', 'A5'], 'CF'), '2027-01-08', '2027-01-08')['2027-01-08'];
  assert(!c3.problems.some(p => /quota/.test(p)), '3 congés pour alpha 3 : accepté');
  const c4 = P.staffingCheck(cfg, abs(['A2', 'A3', 'A5'], 'CF').concat(abs(['A6'], 'RPT')), '2027-01-08', '2027-01-08')['2027-01-08'];
  assert(c4.problems.some(p => /quota d'absences dépassé : 4 pour un alpha de 3/.test(p)), c4.problems.join());
  const cf = P.staffingCheck(cfg, abs(['A2', 'A3', 'A5'], 'CF').concat(abs(['A6'], 'FORM')), '2027-01-08', '2027-01-08')['2027-01-08'];
  assert(cf.problems.some(p => /quota d'absences dépassé : 4 pour un alpha de 3/.test(p)), 'formation sans bêta disponible : décomptée sur alpha');
  const cfA = P.staffingCheck(cfg, abs(['A2', 'A3', 'A5'], 'CF').concat(abs(['A6'], 'ABS')), '2027-01-08', '2027-01-08')['2027-01-08'];
  assert(!cfA.problems.some(p => /quota/.test(p)), 'autre absence (ABS) : non décomptée');
  // période normale (= période d'option), cardinal 8 : alpha 2 + bêta 1 en semaine → une RS peut passer sur bêta
  const c8 = { ...cfg, agents: cfg.agents.concat([{ id: 'A8', renfort: false, cdt: false }]) };
  const k = '2027-06-08'; // mardi, J3, période d'option
  assert.deepStrictEqual(P.quotaFor(c8, k, 'J3', 'weekday'), { alpha: 2, beta: 1, cardinal: 8 });
  const ab = (ids, type) => ids.map(a => ({ agent: a, from: k, to: k, type }));
  assert.strictEqual(P.staffingCheck(c8, ab(['A2', 'A3'], 'CF').concat(ab(['A5'], 'RS')), k, k)[k].quota.over, 0, '2 CF + 1 RS sur bêta : accepté');
  assert.strictEqual(P.staffingCheck(c8, ab(['A2', 'A3', 'A5'], 'CF'), k, k)[k].quota.over, 1, '3 CF pour alpha 2 : dépassé');
  // bêta d'abord pour les formations, puis pour les RS ; la formation passe avant la RS
  const qf = P.staffingCheck(c8, ab(['A2', 'A3'], 'CF').concat(ab(['A5'], 'FORM')), k, k)[k].quota;
  assert.deepStrictEqual([qf.formBeta, qf.rsBeta, qf.used, qf.over], [1, 0, 2, 0], '2 CF + 1 formation sur bêta : accepté');
  const qfr = P.staffingCheck(c8, ab(['A2'], 'CF').concat(ab(['A5'], 'FORM'), ab(['A6'], 'RS')), k, k)[k].quota;
  assert.deepStrictEqual([qfr.formBeta, qfr.rsBeta, qfr.used, qfr.over], [1, 0, 2, 0], 'formation sur bêta, RS sur alpha');
  const qfr2 = P.staffingCheck(c8, ab(['A2', 'A3'], 'CF').concat(ab(['A5'], 'FORM'), ab(['A6'], 'RS')), k, k)[k].quota;
  assert.strictEqual(qfr2.over, 1, '2 CF + formation (bêta) + RS (alpha) : dépassé de 1');
  const qff = P.staffingCheck(c8, ab(['A5', 'A6'], 'FORM').concat(ab(['A7'], 'RS')), k, k)[k].quota;
  assert.deepStrictEqual([qff.formBeta, qff.rsBeta, qff.used], [1, 0, 2], '2 formations : 1 sur bêta, 1 sur alpha ; la RS reste sur alpha');
  // cardinal 7, période normale : bêta 0,66 en semaine, mis en commun sur le cycle (2 jours × 0,66 → 2 places)
  const ab2 = (ids, type, day) => ids.map(a => ({ agent: a, from: day, to: day, type }));
  const [d7, d8] = ['2027-06-07', '2027-06-08']; // J2 lundi, J3 mardi (J1 = dimanche 06/06, bêta 0)
  assert.strictEqual(P.quotaFor(cfg, d7, 'J2', 'weekday').beta, 0.66);
  const rqP = ab2(['A2', 'A3'], 'CF', d7).concat(ab2(['A5'], 'FORM', d7), ab2(['A2', 'A3'], 'CF', d8), ab2(['A6'], 'RS', d8));
  const qp = P.staffingCheck(cfg, rqP, d7, d8);
  assert.deepStrictEqual([qp[d7].quota.cycleBeta, qp[d7].quota.formBeta, qp[d7].quota.over, qp[d8].quota.rsBeta, qp[d8].quota.over], [2, 1, 0, 1, 0], 'formation et RS sur les 2 places bêta du cycle');
  const qp2 = P.staffingCheck(cfg, rqP.concat(ab2(['A7'], 'RS', d7)), d7, d8);
  assert.deepStrictEqual([qp2[d7].quota.onBeta, qp2[d7].quota.over, qp2[d8].quota.rsBeta, qp2[d8].quota.over], [2, 0, 0, 1], '3e absence bêta : plus de place, la RS du mardi passe sur alpha');
  // génération : mêmes quotas par cycle (pas d'alerte quand tout tient sur bêta)
  const gq = P.generateMonth(cfg, rqP, {}, '2027-06', null, []);
  [d7, d8].forEach(k => assert(!gq.days.find(d => d.date === k).warnings.some(w => /Quota/.test(w)), 'alerte de quota à tort ' + k));
  // cardinal d'équipe réglé dans les paramètres : prioritaire sur le nombre d'agents
  const cc = { ...cfg, agents: cfg.agents.filter(a => !['A6', 'A7'].includes(a.id)), cardinal: 7 };
  assert.strictEqual(P.cardinalOf(cc), 7); assert.strictEqual(P.quotaFor(cc, d7, 'J2', 'weekday').cardinal, 7);
  // cardinal 6 : pas de place sur bêta
  const c6 = { ...cfg, agents: cfg.agents.filter(a => a.id !== 'A7') };
  assert.strictEqual(P.staffingCheck(c6, ab(['A5'], 'FORM'), k, k)[k].quota.onBeta, 0, 'cardinal 6 : rien sur bêta');
  // période creuse, cardinal 8, samedi : alpha propre à chaque vacation (J1 4, J2 3, J3 4)
  assert.strictEqual(P.quotaFor(c8, '2027-01-02', 'J2', 'saturday').alpha, 3);
  assert.strictEqual(P.quotaFor(c8, '2027-01-02', 'J1', 'saturday').alpha, 4);
  // BC
  assert.strictEqual(P.bcFor(cfg, '2027-01-08', 'J2', 'weekday'), 6, 'BC période creuse semaine');
  assert.strictEqual(P.bcFor(cfg, '2027-06-08', 'J3', 'weekday'), 7, 'BC période normale semaine');
  assert.strictEqual(P.bcFor(cfg, '2027-06-06', 'J1', 'sunday'), 5, 'BC dimanche');
  // génération : alerte de quota dépassé et BC mémorisé sur chaque jour de cycle
  const res = P.generateMonth(cfg, abs(['A2', 'A3', 'A5', 'A6'], 'CF'), {}, '2027-01', null, []);
  const d5 = res.days.find(d => d.date === '2027-01-08');
  assert(d5.warnings.some(w => /Quota d'absences dépassé : 4/.test(w)), d5.warnings.join());
  assert.strictEqual(d5.bc, 6);
  console.log('quotas et BC : OK (alpha / bêta selon cardinal et période, formations puis RS sur bêta, 0,66 mis en commun par cycle, BC par vacation)');
}

// ---- impact d'un échange : rééquilibrer = négatif, aggraver = positif
{
  const month = '2027-03', md = all.filter(z => z.date.startsWith(month));
  const counters = P.computeCounters(all.filter(z => z.date < '2027-04-01'), cfg, {});
  const day = md.find(z => z.role === 'J3' && Object.keys(z.assign).length >= 5);
  const ids = Object.keys(day.assign), night = ids.filter(i => day.assign[i].rank <= cfg.nightCount && !day.assign[i].n1 && !day.assign[i].meal), eve = ids.filter(i => day.assign[i].rank > cfg.nightCount);
  const a = night[0], b = eve[0];
  const d1 = P.swapImpact(cfg, counters, day, a, b), d2 = P.swapImpact(cfg, counters, day, b, a);
  assert(Math.abs(d1 - d2) < 1e-9, 'impact symétrique');
  // on charge artificiellement a en nuits : lui retirer sa nuit doit rééquilibrer
  const heavy = JSON.parse(JSON.stringify(counters)); heavy[a].nights += 6; heavy[b].nights -= 6;
  assert(P.swapImpact(cfg, heavy, day, a, b) < 0, 'retirer une nuit à un agent surchargé doit rééquilibrer');
  const light = JSON.parse(JSON.stringify(counters)); light[a].nights -= 6; light[b].nights += 6;
  assert(P.swapImpact(cfg, light, day, a, b) > 0, 'donner une nuit à un agent déjà chargé doit déséquilibrer');
  // mêmes horaires, deux chefs de tour : seul le « -1 » change de main (Damien, 20/12/2026)
  const j1 = { date: '2027-03-01', dayType: 'weekday', role: 'J1', cdt: { A1: true, A4: true }, assign: {
    A1: { slot: 'J1-1', kind: 'J1', rank: 1, range: '07:00-15:00' }, A4: { slot: 'J1-2', kind: 'J1', rank: 2, range: '07:00-15:00' }, A3: { slot: 'J1-3', kind: 'J1', rank: 3, range: '07:00-15:00' } } };
  const k = JSON.parse(JSON.stringify(counters)); k.A1.r1 += 5; k.A4.r1 -= 5;
  assert(P.swapImpact(cfg, k, j1, 'A1', 'A4') < 0, 'passer le -1 au chef de tour en retard doit rééquilibrer');
  k.A1.r1 -= 10; k.A4.r1 += 10;
  assert(P.swapImpact(cfg, k, j1, 'A1', 'A4') > 0 && Math.abs(P.swapImpact(cfg, k, j1, 'A1', 'A4') - P.swapImpact(cfg, k, j1, 'A4', 'A1')) < 1e-9);
  assert.strictEqual(P.swapImpact(cfg, k, j1, 'A4', 'A3'), 0, 'mêmes horaires sans rang 1 : neutre');
  const before = P.computeCounters([j1], cfg, {}); P.swapAgents(j1, 'A1', 'A4'); const after = P.computeCounters([j1], cfg, {});
  assert.strictEqual(j1.assign.A4.slot, 'J1-1'); assert.strictEqual(before.A1.r1 - after.A1.r1, 1); assert.strictEqual(after.A4.r1 - before.A4.r1, 1);
  P.checkCdt(j1); assert(!j1.warnings.length, 'un autre chef de tour au rang 1 : pas d\'alerte');
  console.log('impact d\'un échange : OK');
}

// ---- types d'absence : congé fractionné (CF), congé cycle (Cyc), récups RS / RMT / RPT, formation avec son code
{
  // cycle 2027-06-06 → 2027-06-11 (J1 J2 J3 OFF OFF J0, période d'option) ; congé cycle posé sur une seule date du cycle
  const span = P.requestSpan(cfg, { type: 'Cyc', from: '2027-06-08', to: '2027-06-08' });
  assert.deepStrictEqual([span.from, span.to], ['2027-06-06', '2027-06-11'], 'un congé cycle couvre les 6 jours du cycle');
  const rq = [
    { agent: 'A5', from: '2027-06-07', to: '2027-06-07', type: 'CYC' },
    { agent: 'A2', from: '2027-06-07', to: '2027-06-07', type: 'FORM', value: 'GB' },
    { agent: 'A3', from: '2027-06-06', to: '2027-06-06', type: 'RS' }, { agent: 'A6', from: '2027-06-07', to: '2027-06-07', type: 'RMT' },
    { agent: 'A7', from: '2027-06-08', to: '2027-06-08', type: 'RPT' }, { agent: 'A1', from: '2027-06-01', to: '2027-06-01', type: 'C' }
  ];
  // A5 serait le seul candidat au J0 du 12/06 s'il était disponible : on rend les autres indisponibles ce jour-là
  const others = ['A1', 'A2', 'A3', 'A4', 'A6', 'A7'].map(a => ({ agent: a, from: '2027-06-11', to: '2027-06-11', type: 'C' }));
  const res = P.generateMonth(cfg, rq.concat(others), {}, '2027-06', null, []);
  const day = k => res.days.find(d => d.date === k);
  ['2027-06-06', '2027-06-07', '2027-06-08'].forEach(k => { assert.strictEqual(day(k).absent.A5, 'Cyc', 'Cyc affiché ' + k); assert(!day(k).assign.A5); });
  ['2027-06-09', '2027-06-10'].forEach(k => assert(!day(k).absent.A5, 'Cyc non affiché sur un jour OFF ' + k));
  const j0 = day('2027-06-11');
  assert.strictEqual(j0.role, 'J0'); assert(!j0.assign.A5, 'pas de J0 le 6e jour d\'un congé cycle'); assert(!j0.absent.A5, 'Cyc non affiché le jour du J0');
  assert(j0.warnings.some(w => /Aucun agent disponible pour le J0/.test(w)));
  assert.strictEqual(day('2027-06-07').absent.A2, 'GB', 'la formation affiche son code');
  assert.strictEqual(day('2027-06-07').absentType.A2, 'FORM');
  assert.strictEqual(day('2027-06-06').absent.A3, 'RS'); assert.strictEqual(day('2027-06-07').absent.A6, 'RMT'); assert.strictEqual(day('2027-06-08').absent.A7, 'RPT');
  assert.strictEqual(day('2027-06-01').absent.A1, 'CF', 'ancien type C = congé fractionné');
  // compteurs : le 6e jour d'un congé cycle n'est pas compté comme jour d'absence
  const cc = P.computeCounters(res.days, cfg, {});
  assert.strictEqual(cc.A5.absDays, 3, 'congé cycle : 3 jours d\'absence (J1, J2, J3)');
  // mail : sous-type indiqué, congé cycle étendu au cycle complet
  const m = P.buildLeaveMail(cfg, rq, {});
  assert(m.body.includes('- A5 (congé cycle) : du 06/06/2027 au 11/06/2027 (6 jours, dont 3 vacations de cycle)'), m.body);
  assert(m.body.includes('- A2 (GB) : le 07/06/2027 (J2)'), m.body);
  assert(m.body.includes('- A3 (RS) : le 06/06/2027 (J1)') && m.body.includes('- A6 (RMT)') && m.body.includes('- A7 (RPT)'), m.body);
  assert(/RÉCUPÉRATIONS \(3\)/.test(m.body) && /CONGÉS \(2\)/.test(m.body), m.body);
  console.log('types d\'absence : OK (Cyc sur J1-J3 seulement et pas de J0 le 6e jour, formation « GB », RS / RMT / RPT)');
}

// ---- priorités d'équilibre : N1, nuits et repas passent avant le reste (équipe de 6 dont 3 CDT, une année)
{
  const ids6 = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6'];
  const c6 = { ...cfg, agents: ids6.map((id, i) => ({ id, renfort: false, cdt: i < 3 })), cycle: { ...cfg.cycle, optionPeriods: P.DEFAULT_OPTION_PERIODS }, maxNightsMonth: 3, maxN1Month: 2 };
  let sd = 31; const rn = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const rq6 = [];
  for (let i = 0; i < 30; i++) { const d = P.addDays('2027-01-01', Math.floor(rn() * 360)); rq6.push({ agent: ids6[Math.floor(rn() * 6)], from: d, to: P.addDays(d, Math.floor(rn() * 6)), type: 'CF' }); }
  let d6 = []; const worst = { nights: 0, n1: 0, meal: 0 };
  for (let m = 1; m <= 12; m++) {
    const month = '2027-' + String(m).padStart(2, '0');
    d6 = d6.concat(P.generateMonth(c6, rq6, P.computeCounters(d6, c6, {}), month, null, hist(d6, month)).days);
    const cc = P.computeCounters(d6, c6, {});
    Object.keys(worst).forEach(k => {
      const rate = ids6.reduce((s, i) => s + cc[i][k], 0) / ids6.reduce((s, i) => s + P.effDays(cc[i], c6, k), 0);
      const dv = ids6.map(i => cc[i][k] - rate * P.effDays(cc[i], c6, k));
      worst[k] = Math.max(worst[k], Math.max(...dv) - Math.min(...dv));
    });
  }
  console.log('priorités : pire écart mensuel sur l\'année (rapporté aux jours travaillés) — nuits', worst.nights.toFixed(2), '| N1', worst.n1.toFixed(2), '| repas', worst.meal.toFixed(2));
  // nuits : 2,5 depuis la règle « nuits rapportées à la présence » (30/11/2026), qui étale le rattrapage après une absence ;
  // repas : 2 au plus avec le plafond d'un repas par mois
  Object.keys(worst).forEach(k => assert(worst[k] < ({ nights: 2.5, meal: 2 + 1e-9 }[k] || 2), 'écart de ' + k + ' trop grand : ' + worst[k].toFixed(2)));
}

// ---- repas : au plus 1 par agent et par mois (plafond réglable maxMealMonth), dépassement seulement inévitable et signalé
{
  const perMonth = {};
  all.forEach(d => Object.keys(d.assign).forEach(id => { if (d.assign[id].meal) { const k = id + '|' + d.date.slice(0, 7); perMonth[k] = (perMonth[k] || 0) + 1; } }));
  const over = Object.keys(perMonth).filter(k => perMonth[k] > 1);
  const meals = Object.values(perMonth).reduce((s, v) => s + v, 0), j3 = all.filter(d => d.role === 'J3' && Object.keys(d.assign).length).length;
  assert.strictEqual(over.length, 0, 'plus d\'un repas dans le mois : ' + over.join(', '));
  assert.strictEqual(meals, j3, 'un repas par nuit');
  // équipe de 5 sur un mois à 6 nuits : 6 repas pour 5 agents, un 2e repas est inévitable et signalé
  const ids5 = ['C1', 'C2', 'C3', 'C4', 'C5'];
  const c5 = { ...cfg, agents: ids5.map((id, i) => ({ id, renfort: false, cdt: i < 2 })), minStaff: 3 };
  const roles5 = P.buildRoles(cfg.cycle, '2027-01-01', '2027-12-31');
  const mo5 = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map(m => '2027-' + m).find(mo => Object.keys(roles5).filter(k => k.startsWith(mo) && roles5[k] === 'J3').length > 5);
  const r5 = P.generateMonth(c5, [], {}, mo5, null, []);
  const m5 = P.computeCounters(r5.days, c5, {});
  const n5 = r5.days.filter(d => d.role === 'J3').length;
  assert(n5 > 5, mo5 + ' doit compter plus de 5 nuits');
  assert.strictEqual(ids5.filter(i => m5[i].meal > 1).length, n5 - 5, 'seulement les repas en trop');
  assert(r5.warnings.some(w => w.includes('repas ce mois')), 'alerte de dépassement du plafond de repas');
  // plafond réglé à 2
  const r5b = P.generateMonth({ ...c5, maxMealMonth: 2 }, [], {}, mo5, null, []);
  assert(!r5b.warnings.some(w => w.includes('repas ce mois')));
  console.log('repas : OK — au plus 1 par agent et par mois (' + meals + ' repas sur l\'année), dépassement inévitable signalé');
}

// ---- compteurs initiaux (sans nombre de jours) : écarts de départ, non rapportés aux jours travaillés du planning
{
  const ids = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7'];
  const ci = { ...cfg, agents: ids.map((id, i) => ({ id, renfort: false, cdt: i < 2 })), cycle: { ...cfg.cycle, optionPeriods: P.DEFAULT_OPTION_PERIODS } };
  const n1 = [16, 17, 16, 16, 15, 16, 17], nights = [48, 46, 47, 47, 46, 48, 47], meal = [16, 16, 15, 16, 16, 17, 16];
  const base = {};
  ids.forEach((id, i) => { const ini = { n1: n1[i], nights: nights[i], meal: meal[i], hours: 1500, evenings: 40, nightWE: 15 }; base[id] = Object.assign(P.ZERO(), ini, { ini }); });
  const rq = [{ agent: 'D3', from: '2027-01-07', to: '2027-01-18', type: 'CF' }, { agent: 'D6', from: '2027-01-25', to: '2027-01-30', type: 'CF' }];
  // écart = (initial - moyenne des initiaux) + (planifié - taux × jours) : au départ, écart = initial - moyenne
  const ref0 = P.teamRef(base, ids, ci, ['n1']);
  assert(Math.abs(P.devFrom(base.D5, 'n1', ref0, ci) - (15 - 113 / 7)) < 1e-9);
  const jan = P.generateMonth(ci, rq, base, '2027-01', null, []);
  const mc = P.computeCounters(jan.days, ci, {});
  // 5 N1 en janvier : les deux agents à 17 n'en font pas, ceux à 15-16 en font une
  assert.deepStrictEqual(ids.filter(i => mc[i].n1 === 0).sort(), ['D2', 'D7'], 'N1 de janvier : ' + ids.map(i => i + '=' + mc[i].n1).join(' '));
  // sur l'année, les écarts de départ se résorbent
  let d = jan.days;
  for (let m = 2; m <= 12; m++) {
    const mo = '2027-' + String(m).padStart(2, '0');
    d = d.concat(P.generateMonth(ci, rq, P.computeCounters(d, ci, base), mo, null, hist(d, mo)).days);
  }
  const fc = P.computeCounters(d, ci, base), ref = P.teamRef(fc, ids, ci, ['n1', 'nights', 'meal']);
  // nuits : comparées entre non-CDT (les chefs de tour tiennent le J3-1, donc plus de nuits : écart structurel)
  const spread = k => { const v = ids.filter((i, n) => k !== 'nights' || n >= 2).map(i => P.devFrom(fc[i], k, ref, ci)); return Math.max(...v) - Math.min(...v); };
  console.log('compteurs initiaux : OK — N1 de janvier aux agents en retard, écart fin d\'année N1', spread('n1').toFixed(2), '| nuits (non-CDT)', spread('nights').toFixed(2), '| repas', spread('meal').toFixed(2));
  ['n1', 'nights', 'meal'].forEach(k => assert(spread(k) < 2, 'écart de départ non résorbé : ' + k));
}

// ---- nuits rapportées à la présence : au plus la moitié des J3 présents du mois (arrondi au-dessus), jamais toutes
{
  assert.deepStrictEqual([1, 2, 3, 4, 5, 6].map(p => P.nightShareCap({}, p)), [1, 1, 2, 2, 3, 3]);
  assert.strictEqual(P.nightShareCap({}, 4, 0.6), 3, 'part imposée par le mois (petite équipe) plus forte');
  assert.strictEqual(P.nightShareCap({}, 2, 0.9), 1, 'jamais toutes les J3 présentes de nuit');
  assert.strictEqual(P.nightShareCap({ nightShare: 1 }, 4), 3);
  // E5 absente la dernière semaine de janvier (4 J3 présents) et très en retard de nuits : 2 nuits, pas 3
  const ids = ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7'];
  const ce = { ...cfg, agents: ids.map((id, i) => ({ id, renfort: false, cdt: i < 2 })) };
  const base = {}; ids.forEach(id => { const ini = { nights: id === 'E5' ? 40 : 46 }; base[id] = Object.assign(P.ZERO(), ini, { ini }); });
  const rq = [{ agent: 'E5', from: '2027-01-25', to: '2027-01-31', type: 'CF' }];
  const nightsOf = conf => { const r = P.generateMonth(conf, rq, base, '2027-01', null, []); return P.computeCounters(r.days, conf, {}).E5.nights; };
  const withRule = nightsOf(ce), loose = nightsOf({ ...ce, nightShare: 1 });
  assert.strictEqual(withRule, 2, 'E5 : ' + withRule + ' nuits pour 4 J3 présents');
  assert.strictEqual(loose, 3, 'sans la règle, E5 rattraperait 3 nuits');
  // année simulée : aucun non-CDT ne fait toutes ses J3 présentes de nuit (dès 2 J3 présentes)
  let allNights = 0;
  for (let m = 1; m <= 12; m++) {
    const mo = '2027-' + String(m).padStart(2, '0'), md = all.filter(d => d.date.startsWith(mo) && d.role === 'J3' && Object.keys(d.assign).length);
    ['A2', 'A3', 'A5', 'A6', 'A7'].forEach(id => {
      const pres = md.filter(d => !d.absent[id]), n = pres.filter(d => d.assign[id] && d.assign[id].rank <= 3).length;
      if (pres.length >= 2 && n === pres.length) allNights++;
    });
  }
  assert.strictEqual(allNights, 0, 'agent de nuit à toutes ses J3 présentes');
  console.log('nuits / présence : OK — 4 J3 présents → 2 nuits (3 sans la règle), jamais toutes les J3 présentes de nuit');
}

// ---- arrêt maladie (AM) : absence affichée « AM », hors quotas alpha / bêta, sans effet sur la règle « pas de J0 la veille »
{
  assert.strictEqual(P.requestSpan(cfg, { agent: 'A2', from: '2027-03-01', type: 'arrêt maladie' }).type, 'AM');
  assert(P.ABSENCE_TYPES.includes('AM'));
  const res = P.generateMonth(cfg, [{ agent: 'A2', from: '2027-03-01', to: '2027-03-03', type: 'AM' }], {}, '2027-03', null, []);
  const d = res.days.find(x => x.date === '2027-03-02');
  assert.strictEqual(d.absent.A2, 'AM'); assert.strictEqual(d.absentType.A2, 'AM'); assert(!d.assign.A2);
  const q = P.quotaCheck(cfg, '2027-03-02', 'J1', 'weekday', ['AM']), q2 = P.quotaCheck(cfg, '2027-03-02', 'J1', 'weekday', ['CF']);
  assert.strictEqual(q.used, 0, 'AM hors quota'); assert.strictEqual(q2.used, 1);
  console.log('arrêt maladie : OK (AM affiché, hors quotas)');
}
// ---- continuité avec le mois précédent (Damien, 25/12/2026) : N1, repas, nuits et J0 regardés sur 24 jours glissants (4 cycles)
{
  const gapCount = (days, noGap) => {
    const out = { n1: 0, meal: 0, j0: 0, nights: 0 };
    cfg.agents.filter(a => !a.renfort).forEach(a => {
      const dates = f => days.filter(d => d.assign[a.id] && f(d, d.assign[a.id])).map(d => d.date);
      const cross = (ds, gap) => ds.filter((k, i) => i && ds[i - 1].slice(0, 7) !== k.slice(0, 7) && P.daysBetween(ds[i - 1], k) < gap).length;
      out.n1 += cross(dates((d, x) => x.n1), P.GAP_DAYS); out.meal += cross(dates((d, x) => x.meal), P.GAP_DAYS); out.j0 += cross(dates(d => d.role === 'J0'), 7);
      const nd = dates((d, x) => x.kind === 'J3' && x.rank <= 3);
      out.nights += nd.filter(k => nd.filter(z => z <= k && P.daysBetween(z, k) < P.GAP_DAYS).length > 3).length;
    });
    return out;
  };
  // même année sans la règle (poids nul) pour comparer
  const c0 = { ...cfg, weights: { gap: 0 } }; let d0 = [];
  for (let m = 1; m <= 12; m++) { const mo = '2027-' + String(m).padStart(2, '0'); d0 = d0.concat(P.generateMonth(c0, requests, P.computeCounters(d0, c0, {}), mo, null, hist(d0, mo)).days); }
  const g = gapCount(all), g0 = gapCount(d0);
  assert(g.n1 + g.meal + g.nights < (g0.n1 + g0.meal + g0.nights) / 2, 'rapprochements d\'un mois à l\'autre au moins divisés par 2');
  assert.strictEqual(g.j0, 0, 'pas deux J0 de suite d\'un mois à l\'autre');
  // sans historique (premier mois), la règle ne joue pas
  assert.deepStrictEqual(P.generateMonth(cfg, requests, {}, '2027-01', null, []).days.map(d => JSON.stringify(d.assign)),
    P.generateMonth({ ...cfg, weights: { gap: 0 } }, requests, {}, '2027-01', null, []).days.map(d => JSON.stringify(d.assign)));
  // garde : la règle ne porte jamais l'écart de N1 entre agents au-delà de 2 (Damien, 25/12/2026). A3 a fait une N1 le
  // 27/01 et il est de nuit le 02/02 (créneau imposé J3-3), J3 suivant : jamais deux N1 de suite (Damien, 26/12/2026),
  // même en retard d'une ou deux N1 ; en retard, il fait sa N1 plus tard dans le mois.
  const jan = all.filter(d => d.date < '2027-02-01').map(d => JSON.parse(JSON.stringify(d)));
  const j27 = jan.find(d => d.date === '2027-01-27');
  Object.values(j27.assign).forEach(x => { delete x.n1; });
  const a3 = j27.assign.A3 || (j27.assign.A3 = { slot: 'J3-3', kind: 'J3', rank: 3, range: j27.assign[Object.keys(j27.assign)[0]].range }); a3.n1 = true;
  const ids7 = cfg.agents.filter(a => !a.renfort).map(a => a.id), rqA3 = [{ agent: 'A3', from: '2027-02-02', to: '2027-02-02', type: 'FIXE', value: 'J3-3' }];
  const n1On = (late) => {
    const b = P.computeCounters(jan, cfg, {}), lo = Math.min(...ids7.map(i => b[i].n1));
    ids7.forEach(i => { b[i].n1 = lo + 2; }); b.A3.n1 = lo + 2 - late;
    const fd = P.generateMonth(cfg, rqA3, b, '2027-02', null, hist(jan, '2027-02')).days, d = fd.find(x => x.date === '2027-02-02');
    assert(d.assign.A3 && d.assign.A3.rank <= 3, 'A3 de nuit le 02/02');
    if (late) assert(fd.some(x => x.date > '2027-02-02' && x.assign.A3 && x.assign.A3.n1), 'A3 en retard de ' + late + ' N1 : sa N1 plus tard en février');
    return !!d.assign.A3.n1;
  };
  assert(!n1On(0), 'à égalité de N1, pas de 2e N1 en 7 jours pour A3');
  assert(!n1On(1), 'A3 en retard d\'une N1 : pas deux N1 de suite');
  assert(!n1On(2), 'A3 en retard de 2 N1 : pas deux N1 de suite');
  console.log('mois précédent : OK — à moins de ' + P.GAP_DAYS + ' jours d\'un mois à l\'autre : N1 ' + g0.n1 + ' → ' + g.n1 + ', repas ' + g0.meal + ' → ' + g.meal + ', plus de 3 nuits ' + g0.nights + ' → ' + g.nights + ', J0 de suite ' + g.j0);
}
// ---- jamais deux N1 de suite au même agent (Damien, 26/12/2026), puis au moins 3 cycles entre deux N1 et entre deux
// repas d'un même agent (« au moins 3 ou 4 cycles », réglage minGapCycles, 3 par défaut), mois précédent compris
{
  assert.strictEqual(P.caps(cfg).gapCycles, 3, '3 cycles minimum par défaut');
  const consec = (days, c) => { let n = 0; const ids = [...new Set(days.flatMap(d => Object.keys(d.assign)))];
    ids.forEach(id => ['n1', 'meal'].forEach(f => { const ds = days.filter(d => d.assign[id] && d.assign[id][f]).map(d => d.date);
      for (let i = 1; i < ds.length; i++) if (P.daysBetween(ds[i - 1], ds[i]) < 6 * (c || 3)) n++; }));
    return n; };
  let tot = 0, warn = 0, tot4 = 0;
  [7, 11, 19, 23].forEach(seed0 => {
    let seed = seed0; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, rq = [];
    for (let i = 0; i < 40; i++) { const a = 'A' + (1 + Math.floor(rnd() * 7)), d = P.addDays('2027-01-01', Math.floor(rnd() * 360)); rq.push({ agent: a, from: d, to: P.addDays(d, Math.floor(rnd() * 6)), type: 'CF' }); }
    const c7 = { ...cfg, agents: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map(id => ({ id, renfort: false, cdt: id === 'A1' || id === 'A4' })), weights: {} };
    let d7 = [];
    for (let m = 1; m <= 12; m++) { const mo = '2027-' + String(m).padStart(2, '0'); const r = P.generateMonth(c7, rq, P.computeCounters(d7, c7, {}), mo, null, hist(d7, mo)); warn += r.warnings.filter(w => /cycles de s/.test(w)).length; d7 = d7.concat(r.days); }
    tot += consec(d7);
    if (seed0 === 7) { // réglage à 4 cycles : respecté (alerte sinon)
      const c4 = { ...c7, minGapCycles: 4 }; let d4 = [], w4 = 0;
      for (let m = 1; m <= 12; m++) { const mo = '2027-' + String(m).padStart(2, '0'); const r = P.generateMonth(c4, rq, P.computeCounters(d4, c4, {}), mo, null, hist(d4, mo)); w4 += r.warnings.filter(w => /moins de 4 cycles/.test(w)).length; d4 = d4.concat(r.days); }
      tot4 = consec(d4, 4) - w4;
    }
  });
  assert.strictEqual(tot, 0, 'au moins 3 cycles entre deux N1 / deux repas d\'un agent (V2.27 : 2 cycles parfois ; V2.25 : N1 de suite, graine 19)');
  assert(tot4 <= 0, 'réglage 4 cycles : respecté ou signalé');
  assert.strictEqual(warn, 0, 'pas d\'alerte : jamais inévitable ici');
  // le plus servi, N1 au dernier J3 de février, de nuit au premier J3 de mars : la N1 va à un autre
  const feb = all.filter(d => d.date < '2027-03-01').map(d => JSON.parse(JSON.stringify(d)));
  const d26 = feb.find(d => d.date === '2027-02-26');
  Object.values(d26.assign).forEach(x => { delete x.n1; });
  d26.assign.A3 = d26.assign.A3 || { slot: 'J3-3', kind: 'J3', rank: 3, range: Object.values(d26.assign)[0].range };
  d26.assign.A3.rank = Math.min(d26.assign.A3.rank, 3); d26.assign.A3.n1 = true; delete d26.assign.A3.meal;
  const b = P.computeCounters(feb, cfg, {}); b.A3.n1 += 2; // A3 le plus servi en N1
  const mar = P.generateMonth(cfg, [{ agent: 'A3', from: '2027-03-04', to: '2027-03-04', type: 'FIXE', value: 'J3-3' }], b, '2027-03', null, hist(feb, '2027-03'));
  const m4 = mar.days.find(d => d.date === '2027-03-04');
  assert(m4.assign.A3 && m4.assign.A3.rank <= 3 && !m4.assign.A3.n1, 'A3 de nuit le 04/03 sans N1');
  assert(Object.keys(m4.assign).some(i => m4.assign[i].n1), 'la N1 du 04/03 est tenue par un autre');
  // A3 a fait la N1 du 20/02, 2 cycles avant le 04/03 où il est de nuit : pas de N1 ce jour-là
  const f2 = all.filter(d => d.date < '2027-03-01').map(d => JSON.parse(JSON.stringify(d)));
  ['2027-02-20', '2027-02-26'].forEach(k => { const d = f2.find(x => x.date === k); Object.values(d.assign).forEach(x => { delete x.n1; }); const o = Object.keys(d.assign).find(i => i !== 'A3' && d.assign[i].rank <= 3 && !d.assign[i].meal); d.assign[o].n1 = true; });
  const d20 = f2.find(d => d.date === '2027-02-20'); Object.values(d20.assign).forEach(x => { delete x.n1; });
  d20.assign.A3 = d20.assign.A3 || { slot: 'J3-3', kind: 'J3', rank: 3, range: Object.values(d20.assign)[0].range };
  d20.assign.A3.rank = Math.min(d20.assign.A3.rank, 3); d20.assign.A3.n1 = true; delete d20.assign.A3.meal;
  if (!Object.values(d20.assign).some(x => x.meal)) { const o = Object.keys(d20.assign).find(i => i !== 'A3' && d20.assign[i].rank <= 3); d20.assign[o].meal = true; }
  const b2 = P.computeCounters(f2, cfg, {}), ids2 = cfg.agents.filter(a => !a.renfort).map(a => a.id), lo2 = Math.min(...ids2.map(i => b2[i].n1));
  ids2.forEach(i => { b2[i].n1 = lo2 + 1; }); b2.A3.n1 = lo2; // A3 en retard d'une N1
  const mar2 = P.generateMonth(cfg, [{ agent: 'A3', from: '2027-03-04', to: '2027-03-04', type: 'FIXE', value: 'J3-3' }], b2, '2027-03', null, hist(f2, '2027-03'));
  const m42 = mar2.days.find(d => d.date === '2027-03-04');
  assert(m42.assign.A3 && m42.assign.A3.rank <= 3 && !m42.assign.A3.n1, 'N1 2 cycles avant : pas de N1 le 04/03');
  console.log('N1 et repas espacés : OK — au moins 3 cycles entre deux N1 / deux repas sur 4 années simulées (réglage 4 cycles respecté), pas de N1 2 cycles après la sienne');
}
// ---- même règle pour le repas (Damien, 26/12/2026) : A3 a le repas du 26/02, en retard d'un ou deux repas, de nuit le
// 04/03 (J3 suivant) : pas de repas ce jour-là (la V2.26 le lui redonnait en retard d'un ou deux repas)
{
  const mealOn = (late) => {
    const feb = all.filter(d => d.date < '2027-03-01').map(d => JSON.parse(JSON.stringify(d))), d26 = feb.find(d => d.date === '2027-02-26');
    Object.values(d26.assign).forEach(x => { delete x.meal; });
    d26.assign.A3 = d26.assign.A3 || { slot: 'J3-3', kind: 'J3', rank: 3, range: Object.values(d26.assign)[0].range };
    d26.assign.A3.rank = Math.min(d26.assign.A3.rank, 3); delete d26.assign.A3.n1; d26.assign.A3.meal = true;
    if (!Object.values(d26.assign).some(x => x.n1)) { const o = Object.keys(d26.assign).find(i => i !== 'A3' && d26.assign[i].rank <= 3); d26.assign[o].n1 = true; }
    const b = P.computeCounters(feb, cfg, {}), ids7 = cfg.agents.filter(a => !a.renfort).map(a => a.id), lo = Math.min(...ids7.map(i => b[i].meal));
    ids7.forEach(i => { b[i].meal = lo + late; }); b.A3.meal = lo;
    const r = P.generateMonth(cfg, [{ agent: 'A3', from: '2027-03-04', to: '2027-03-04', type: 'FIXE', value: 'J3-3' }], b, '2027-03', null, hist(feb, '2027-03'));
    const m4 = r.days.find(d => d.date === '2027-03-04');
    assert(m4.assign.A3 && m4.assign.A3.rank <= 3, 'A3 de nuit le 04/03');
    assert(Object.keys(m4.assign).some(i => m4.assign[i].meal), 'un repas le 04/03');
    assert(!r.warnings.some(w => /deux J3 de suite/.test(w)), 'pas d\'alerte : un autre agent peut prendre le repas');
    if (late) assert(r.days.some(d => d.date > '2027-03-04' && d.assign.A3 && d.assign.A3.meal), 'A3 en retard de ' + late + ' repas : son repas plus tard en mars (Damien, 26/12/2026)');
    return !!m4.assign.A3.meal;
  };
  [0, 1, 2].forEach(late => assert(!mealOn(late), 'A3 en retard de ' + late + ' repas : pas deux repas de suite'));
  console.log('repas de suite : OK — pas de repas au J3 qui suit le sien ; en retard, repas plus tard dans le mois');
}
// ---- le moins servi en N1 fait une N1 dans le mois (Damien, 25/12/2026), sauf s'il a fait la N1 au cycle précédent
{
  const feb = all.filter(d => d.date < '2027-03-01').map(d => JSON.parse(JSON.stringify(d)));
  const ids7 = cfg.agents.filter(a => !a.renfort).map(a => a.id);
  const j26 = feb.find(d => d.date === '2027-02-26'); assert.strictEqual(j26.role, 'J3');
  const marchFor = (n1Prev) => {
    const h = feb.map(d => JSON.parse(JSON.stringify(d))), d26 = h.find(d => d.date === '2027-02-26');
    Object.values(d26.assign).forEach(x => { delete x.n1; });
    const n1Holder = n1Prev ? 'A3' : Object.keys(d26.assign).find(i => i !== 'A3' && d26.assign[i].rank <= 3 && !d26.assign[i].meal);
    if (!d26.assign[n1Holder]) d26.assign[n1Holder] = { slot: 'J3-3', kind: 'J3', rank: 3, range: Object.values(d26.assign)[0].range };
    d26.assign[n1Holder].rank = Math.min(d26.assign[n1Holder].rank, 3); d26.assign[n1Holder].n1 = true; delete d26.assign[n1Holder].meal;
    const b = P.computeCounters(h, cfg, {}), lo = Math.min(...ids7.map(i => b[i].n1));
    ids7.forEach(i => { b[i].n1 = lo + 1; }); b.A3.n1 = lo; // A3 en retard d'une N1 sur tous les autres
    return P.generateMonth(cfg, [], b, '2027-03', null, hist(h, '2027-03'));
  };
  const r1 = marchFor(false);
  assert(r1.days.some(d => d.assign.A3 && d.assign.A3.n1), 'le moins servi (A3) fait une N1 en mars');
  assert(!r1.warnings.some(w => w.startsWith('A3 : le moins servi')));
  const r2 = marchFor(true), first = r2.days.find(d => d.role === 'J3');
  assert(!(first.assign.A3 && first.assign.A3.n1), 'N1 au cycle précédent : pas de N1 au J3 suivant pour A3');
  assert(r2.days.some(d => d.date > first.date && d.assign.A3 && d.assign.A3.n1), 'N1 au cycle précédent : sa N1 plus tard en mars (Damien, 26/12/2026)');
  assert(!r2.warnings.some(w => w.startsWith('A3 : le moins servi')), 'N1 au cycle précédent : pas d\'alerte');
  // années simulées (7 agents, période d'option avril-octobre, congés au hasard, règle du mois précédent arrêtée) où,
  // avant cette règle, le moins servi en N1 au début d'un mois finissait le mois sans N1 alors qu'il était de J3
  let tried = 0, ok = 0;
  const cy = { ...cfg, agents: cfg.agents.filter(a => !a.renfort), weights: { gap: 0 },
    cycle: { ...cfg.cycle, optionPeriods: [{ from: '2027-04-01', to: '2027-10-31' }] } };
  [23, 101, 7, 11].forEach(s0 => {
    let sd = s0; const rr = () => (sd = (sd * 16807) % 2147483647) / 2147483647, rq = [];
    for (let i = 0; i < 40; i++) { const a = 'A' + (1 + Math.floor(rr() * 7)), d = P.addDays('2027-01-01', Math.floor(rr() * 360)); rq.push({ agent: a, from: d, to: P.addDays(d, Math.floor(rr() * 6)), type: 'CF' }); }
    let dy = [];
    for (let m = 1; m <= 12; m++) {
      const mo = '2027-' + String(m).padStart(2, '0'), b = P.computeCounters(dy, cy, {});
      const rate = ids7.reduce((x, i) => x + b[i].n1, 0) / Math.max(1, ids7.reduce((x, i) => x + P.effDays(b[i], cy, 'n1'), 0));
      const dv = ids7.map(i => b[i].n1 - rate * P.effDays(b[i], cy, 'n1')), least = dy.length ? ids7[dv.indexOf(Math.min(...dv))] : null;
      const r = P.generateMonth(cy, rq, b, mo, null, hist(dy, mo));
      const tie = dv.filter(x => x < Math.min(...dv) + 0.05).length > 1; // ex æquo : une N1 pour plusieurs, pas compté
      if (least && !tie && Math.max(...dv) - Math.min(...dv) >= P.LEAST_GAP && r.days.some(d => d.role === 'J3' && d.assign[least])) {
        tried++; if (r.days.some(d => d.assign[least] && d.assign[least].n1)) ok++;
      }
      dy = dy.concat(r.days);
    }
  });
  assert(tried >= 10 && ok === tried, 'moins servi sans N1 dans le mois : ' + (tried - ok) + ' / ' + tried);
  console.log('moins servi en N1 : OK (N1 dans le mois ; N1 au cycle précédent : plus tard dans le mois ; N1 pour le moins servi ' + ok + ' mois sur ' + tried + ')');
}
// ---- même règle pour le repas et le J0 (Damien, 26/12/2026) : le moins servi en fait un dans le mois, sauf s'il l'a fait
// au cycle précédent ; au plus 1 J0 par agent et par mois. Années simulées (7 agents, période d'option avril-octobre,
// congés au hasard) où la version précédente ratait un repas du moins servi (graine 11) et donnait 2 J0 dans un mois (23).
{
  const ids7 = cfg.agents.filter(a => !a.renfort).map(a => a.id);
  const cy = { ...cfg, agents: cfg.agents.filter(a => !a.renfort), cycle: { ...cfg.cycle, optionPeriods: [{ from: '2027-04-01', to: '2027-10-31' }] } };
  assert.strictEqual(P.caps(cy).j0, 1, 'au plus 1 J0 par agent et par mois par défaut');
  let mealTried = 0, mealOk = 0, j0Two = 0, j0Months = 0;
  [11, 23, 7, 101].forEach(s0 => {
    let sd = s0; const rr = () => (sd = (sd * 16807) % 2147483647) / 2147483647, rq = [];
    for (let i = 0; i < 40; i++) { const a = 'A' + (1 + Math.floor(rr() * 7)), d = P.addDays('2027-01-01', Math.floor(rr() * 360)); rq.push({ agent: a, from: d, to: P.addDays(d, Math.floor(rr() * 6)), type: 'CF' }); }
    let dy = [];
    for (let m = 1; m <= 12; m++) {
      const mo = '2027-' + String(m).padStart(2, '0'), b = P.computeCounters(dy, cy, {});
      const rate = ids7.reduce((x, i) => x + b[i].meal, 0) / Math.max(1, ids7.reduce((x, i) => x + P.effDays(b[i], cy, 'meal'), 0));
      const dv = ids7.map(i => b[i].meal - rate * P.effDays(b[i], cy, 'meal')), least = dy.length ? ids7[dv.indexOf(Math.min(...dv))] : null;
      const r = P.generateMonth(cy, rq, b, mo, null, hist(dy, mo));
      // à égalité (moins de 0,05 d'écart), un seul repas pour plusieurs moins servis : le cas n'est pas compté
      const tie = dv.filter(x => x < Math.min(...dv) + 0.05).length > 1;
      if (least && !tie && Math.max(...dv) - Math.min(...dv) >= P.LEAST_GAP && r.days.some(d => d.role === 'J3' && d.assign[least])) {
        mealTried++; if (r.days.some(d => d.assign[least] && d.assign[least].meal)) mealOk++;
      }
      if (r.days.some(d => d.role === 'J0')) j0Months++;
      ids7.forEach(i => { if (r.days.filter(d => d.role === 'J0' && d.assign[i]).length > 1) j0Two++; });
      dy = dy.concat(r.days);
    }
  });
  assert(mealTried >= 10 && mealOk === mealTried, 'moins servi sans repas dans le mois : ' + (mealTried - mealOk) + ' / ' + mealTried);
  assert(j0Months >= 10 && j0Two === 0, 'agent avec 2 J0 dans un mois : ' + j0Two);
  // 2e J0 inévitable (un seul agent disponible) : accepté avec alerte
  const solo = { ...cy, agents: [{ id: 'A1', cdt: true }, { id: 'A2' }].map(a => ({ renfort: false, cdt: false, ...a })), minStaff: 1 };
  const rs = P.generateMonth(solo, [{ agent: 'A2', from: '2027-05-01', to: '2027-05-31', type: 'ABS' }], {}, '2027-05', null, []);
  const j0s = rs.days.filter(d => d.role === 'J0');
  assert(j0s.length >= 2 && j0s.every(d => d.assign.A1), 'seul agent disponible : il tient tous les J0');
  assert(j0s.slice(1).every(d => d.warnings.some(w => /e J0 ce mois \(plafond 1\)/.test(w))), 'alerte au-delà de 1 J0 dans le mois');
  // échange manuel : alerte si l'agent a déjà un J0 dans le mois, pas pour un échange de deux J0
  const mj = rs.days, d1 = j0s[0], d2 = j0s[1];
  const sw = mj.map(d => JSON.parse(JSON.stringify(d))); sw.find(d => d.date === d2.date).assign = { A2: d2.assign.A1 };
  assert(P.j0Check(solo, [], sw, d1.date, 'A2').warns.some(w => /2e J0 du mois pour A2/.test(w)), 'don du J0 : 2e J0 du mois signalé');
  assert(!P.j0Check(solo, [], sw, d1.date, 'A2', d2.date).warns.some(w => /J0 du mois/.test(w)), 'échange de deux J0 : pas d\'alerte');
  console.log('repas et J0 du moins servi : OK (repas pour le moins servi ' + mealOk + ' mois sur ' + mealTried + ' ; aucun agent à 2 J0 dans un mois sur ' + j0Months + ' mois à J0 ; 2e J0 inévitable signalé)');
}
// ---- congé exceptionnel (EXC, Damien 24/12/2026) : affiché « Exc », congé (pas de J0 la veille, mail « Congés »), décompté sur alpha, hors soldes
{
  assert.strictEqual(P.requestSpan(cfg, { agent: 'A2', from: '2027-03-01', type: 'Exceptionnel' }).type, 'EXC');
  assert.strictEqual(P.requestSpan(cfg, { agent: 'A2', from: '2027-03-01', type: 'congé exceptionnel' }).type, 'EXC');
  const res = P.generateMonth(cfg, [{ agent: 'A2', from: '2027-03-01', to: '2027-03-03', type: 'EXC' }], {}, '2027-03', null, []);
  const d = res.days.find(x => x.date === '2027-03-02');
  assert.strictEqual(d.absent.A2, 'Exc'); assert.strictEqual(d.absentType.A2, 'EXC'); assert(!d.assign.A2);
  const qe = P.quotaCheck(cfg, '2027-03-02', 'J1', 'weekday', ['EXC']);
  assert.strictEqual(qe.used, 1, 'EXC décompté sur le quota'); assert(!qe.onBeta, 'EXC sur alpha, pas sur bêta');
  const mail = P.buildLeaveMail(cfg, [{ agent: 'A2', from: '2027-03-01', to: '2027-03-01', type: 'EXC' }]);
  assert(/CONGÉS \(1\)/.test(mail.body) && /A2 \(congé exceptionnel\)/.test(mail.body), 'EXC dans le mail, rubrique Congés');
  const lb = P.leaveBalance(cfg, [{ agent: 'A2', from: '2027-03-01', to: '2027-03-03', type: 'EXC' }], [], 2027, 2027).A2;
  assert.strictEqual(lb.CF.pose + lb.CYC.pose, 0, 'EXC hors soldes CF / cycle');
  console.log('congé exceptionnel : OK (Exc affiché, décompté sur alpha, mail Congés, hors soldes)');
}

// ---- aperçu d'un mois non généré : structure du cycle et demandes
{
  const rq = [{ agent: 'A2', from: '2027-06-08', to: '2027-06-08', type: 'FORM', value: 'GB' }, { agent: 'A5', from: '2027-06-06', to: '2027-06-06', type: 'CYC' },
    { agent: 'A3', from: '2027-06-07', to: '2027-06-07', type: 'VEUT', value: 'nuit' }, { agent: 'A6', from: '2027-06-07', to: '2027-06-07', type: 'FIXE', value: 'J1-3' },
    { agent: 'R1', from: '2027-06-08', to: '2027-06-08', type: 'RENFORT' }, { agent: 'A7', from: '2027-06-11', to: '2027-06-11', type: 'VEUT', value: 'j0' }];
  const pv = P.previewMonth(cfg, rq, '2027-06');
  const R6 = P.buildRoles(cfg.cycle, '2027-06-01', '2027-06-30');
  assert.strictEqual(pv.days.length, 30); pv.days.forEach(d => assert.strictEqual(d.role, R6[d.date] || 'OFF', d.date));
  const g = k => pv.days.find(d => d.date === k);
  assert.strictEqual(g('2027-06-08').absent.A2, 'GB');
  ['2027-06-06', '2027-06-07', '2027-06-08'].forEach(k => assert.strictEqual(g(k).absent.A5, 'Cyc'));
  assert.strictEqual(g('2027-06-11').role, 'J0'); assert(g('2027-06-11').unavailable.A5 && !g('2027-06-11').absent.A5, 'congé cycle : pas de J0 le 6e jour, rien affiché');
  assert.deepStrictEqual(g('2027-06-07').prefs.A3, [{ agent: 'A3', type: 'VEUT', value: 'nuit' }]); assert.strictEqual(g('2027-06-07').fixed.A6, 'J1-3');
  assert(g('2027-06-08').renfort.R1 && g('2027-06-08').avail.includes('R1') && !g('2027-06-07').avail.includes('R1'));
  assert(g('2027-06-11').prefs.A7 && !g('2027-06-10').prefs.A7);
  assert.strictEqual(g('2027-06-08').avail.length, 6); // 7 réguliers - A2 - A5 + R1
  assert.strictEqual(g('2027-06-08').bc, P.bcFor(cfg, '2027-06-08', 'J3', g('2027-06-08').dayType));
  console.log('aperçu d\'un mois non généré : OK');
}

// ---- mail de dépôt des demandes
{
  const rq = [
    { agent: 'A1', from: '2027-01-12', to: '2027-01-16', type: 'C', note: 'vacances' },
    { agent: 'A2', from: '2027-01-14', to: '2027-01-14', type: 'REC' },
    { agent: 'A3', from: '2027-01-20', to: '2027-01-20', type: 'récup', sent: '2027-01-02' },
    { agent: 'A4', from: '2027-02-03', to: '2027-02-04', type: 'FORM' },
    { agent: 'A5', from: '2027-01-05', to: '2027-01-05', type: 'EVITE', value: 'nuit' }
  ];
  const m = P.buildLeaveMail(cfg, rq, { onlyUnsent: true });
  assert.strictEqual(m.count, 3); assert.deepStrictEqual(m.included, [0, 1, 3]);
  assert(/CONGÉS \(1\)/.test(m.body) && /RÉCUPÉRATIONS \(1\)/.test(m.body) && /FORMATIONS \(1\)/.test(m.body));
  assert(m.body.includes('- A1 (CF) : du 12/01/2027 au 16/01/2027 (5 jours, dont 3 vacations de cycle) — vacances'), m.body);
  assert(m.body.includes('- A2 : le 14/01/2027 (J2)'), m.body);
  assert(!m.body.includes('A5') && !m.body.includes('A3'), 'souhait et demande déjà déposée exclus');
  assert(m.subject.startsWith('Demandes de congés / récupérations / formations — du 12/01/2027 au 04/02/2027'), m.subject);
  assert.strictEqual(P.buildLeaveMail(cfg, rq, { types: ['C'] }).count, 1);
  assert.strictEqual(P.buildLeaveMail(cfg, rq, { from: '2027-02-01' }).count, 1);
  assert.strictEqual(P.buildLeaveMail(cfg, rq, { onlyUnsent: false }).count, 4);
  console.log('mail : OK\n' + m.body.split('\n').slice(0, 9).join('\n'));
}

// ---- synthèse
const c = P.computeCounters(all, cfg, {});

// ---- lissage mensuel : écart d'heures resserré, et aucune vacation imposée déplacée
{
  const reg = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
  const rate = reg.reduce((s, i) => s + c[i].hours, 0) / reg.reduce((s, i) => s + P.effDays(c[i], cfg, 'hours'), 0);
  const devs = reg.map(i => c[i].hours - rate * P.effDays(c[i], cfg, 'hours'));
  const spreadH = Math.max(...devs) - Math.min(...devs);
  console.log('lissage : écart max-min des heures (rapporté aux jours travaillés) =', spreadH.toFixed(1), 'h');
  assert(spreadH < 5, 'écart d\'heures trop grand : ' + spreadH.toFixed(1));
  // N1 : autant pour les chefs de tour (A1, A4) que pour les autres, même s'ils font plus de nuits
  const n1s = reg.map(i => c[i].n1), avgN1 = g => g.reduce((s, i) => s + c[i].n1, 0) / g.length;
  const gap = Math.abs(avgN1(['A1', 'A4']) - avgN1(['A2', 'A3', 'A5', 'A6', 'A7']));
  console.log('N1 : CDT', avgN1(['A1', 'A4']).toFixed(1), '| non-CDT', avgN1(['A2', 'A3', 'A5', 'A6', 'A7']).toFixed(1), '| min-max', Math.min(...n1s) + '-' + Math.max(...n1s));
  assert(gap <= 1, 'N1 inégales entre CDT et non-CDT'); assert(Math.max(...n1s) - Math.min(...n1s) <= 2, 'N1 mal réparties');
  // repas : même règle que la N1
  const meals = reg.map(i => c[i].meal), avgM = g => g.reduce((s, i) => s + c[i].meal, 0) / g.length;
  console.log('repas : CDT', avgM(['A1', 'A4']).toFixed(1), '| non-CDT', avgM(['A2', 'A3', 'A5', 'A6', 'A7']).toFixed(1), '| min-max', Math.min(...meals) + '-' + Math.max(...meals));
  assert(Math.abs(avgM(['A1', 'A4']) - avgM(['A2', 'A3', 'A5', 'A6', 'A7'])) <= 1, 'repas inégaux entre CDT et non-CDT'); assert(Math.max(...meals) - Math.min(...meals) <= 2, 'repas mal répartis');
  const rqF = requests.concat([{ agent: 'A3', from: '2027-03-03', to: '2027-03-03', type: 'FIXE', value: 'J2-4' }]);
  const res = P.generateMonth(cfg, rqF, bases['2027-03'], '2027-03', null, hist(all.filter(z => z.date < '2027-03-01'), '2027-03'));
  const d = res.days.find(z => z.date === '2027-03-03');
  assert.strictEqual(d.role, 'J2'); assert.strictEqual(d.assign.A3.slot, 'J2-4', 'créneau imposé déplacé par le lissage');
  // déterministe : deux générations identiques donnent le même mois
  const res2 = P.generateMonth(cfg, rqF, bases['2027-03'], '2027-03', null, hist(all.filter(z => z.date < '2027-03-01'), '2027-03'));
  assert.strictEqual(JSON.stringify(res.days), JSON.stringify(res2.days));
}
// ---- J2 tardifs et débuts tôt : comptés pour information, plus des critères d'équilibre
{
  assert(!('late' in P.DEFAULT_WEIGHTS) && !('early' in P.DEFAULT_WEIGHTS), 'plus de poids J2 tardif / début tôt');
  const b1 = P.computeCounters(all.filter(z => z.date < '2027-04-01'), cfg, {});
  const b2 = JSON.parse(JSON.stringify(b1)); b2.A1.late += 40; b2.A2.early += 40; b2.A3.late -= 20;
  const h = hist(all.filter(z => z.date < '2027-04-01'), '2027-04');
  const r1 = P.generateMonth(cfg, requests, b1, '2027-04', null, h), r2 = P.generateMonth(cfg, requests, b2, '2027-04', null, h);
  assert.strictEqual(JSON.stringify(r1.days.map(d => d.assign)), JSON.stringify(r2.days.map(d => d.assign)), 'les compteurs J2 tardifs / débuts tôt ne changent plus la génération');
  console.log('J2 tardifs / débuts tôt : OK (hors équilibre)');
}
// ---- « -1 » (J1-1, J2-1, J3-1) répartis entre chefs de tour, au prorata de leurs jours de chef de tour
{
  const cc = P.computeCounters(all, cfg, {});
  const exp = id => cc[id].r1 / cc[id].cdtDays;
  assert(Math.abs(exp('A1') - exp('A4')) < 0.04, '-1 inégaux entre chefs de tour : ' + cc.A1.r1 + '/' + cc.A1.cdtDays + ' vs ' + cc.A4.r1 + '/' + cc.A4.cdtDays);
  assert.strictEqual(cc.A3.r1, 0, 'pas de -1 compté pour un non-CDT'); assert.strictEqual(cc.A3.cdtDays, 0);
  assert(cc.A2.cdtDays > 0 && cc.A2.cdtDays < 20, 'A2 chef de tour en février seulement');
  console.log('-1 chefs de tour : OK — A1 ' + cc.A1.r1 + ' / ' + cc.A1.cdtDays + ' j | A4 ' + cc.A4.r1 + ' / ' + cc.A4.cdtDays + ' j');
}
// ---- J0 répartis à tour de rôle : périodes d'option 2027, congés et récups, un agent absent deux mois
{
  const ids = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
  const cfgJ = Object.assign({}, cfg, { agents: cfg.agents.filter(a => !a.renfort), tablesCreuse: P.DEFAULT_TABLES_CREUSE, cardinal: 7,
    cycle: Object.assign({}, cfg.cycle, { optionPeriods: P.DEFAULT_OPTION_PERIODS }) });
  let sd = 11; const rj = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const rq = [{ agent: 'A6', from: '2027-03-01', to: '2027-04-30', type: 'ABS' }];
  for (let i = 0; i < 35; i++) { const d = P.addDays('2027-01-01', Math.floor(rj() * 360)); rq.push({ agent: ids[Math.floor(rj() * 7)], from: d, to: P.addDays(d, Math.floor(rj() * 6)), type: rj() < .3 ? 'RS' : 'CF' }); }
  let allJ = []; const acc = Object.fromEntries(ids.map(i => [i, 0])); let worst = 0;
  for (let m = 1; m <= 12; m++) {
    const month = '2027-' + String(m).padStart(2, '0');
    const res = P.generateMonth(cfgJ, rq, P.computeCounters(allJ, cfgJ, {}), month, null, hist(allJ, month));
    res.days.forEach(d => { if (d.role !== 'J0') return; Object.keys(d.assign).forEach(i => acc[i]++); worst = Math.max(worst, Math.max(...Object.values(acc)) - Math.min(...Object.values(acc))); });
    allJ = allJ.concat(res.days);
  }
  const v = Object.values(acc), spread = Math.max(...v) - Math.min(...v);
  assert(spread <= 1, 'J0 mal répartis en fin d\'année : ' + v.join(' ')); // en cours d'année, un écart de 3 reste possible quelques jours : agent de retour d'une longue absence écarté
  // par la règle N1 du cycle, suivant en congé le lendemain (cas du 06/05 depuis la règle du mois précédent)
  assert(worst <= 3, 'écart de J0 en cours d\'année : ' + worst);
  console.log('J0 à tour de rôle : OK — ' + v.reduce((s, x) => s + x, 0) + ' J0 : ' + v.join(' ') + ' (écart fin d\'année ' + spread + ', au pire ' + worst + ' en cours d\'année)');
}
// ---- soldes de congés et de récups (Damien, 24/12/2026) : CF 19, 3 cycles, récups des J0 (2/3 RPT), reports, validité N+1
{
  // cycle du test : J1 le 01/01/2027, J1 J2 J3 OFF OFF OFF
  const cl = { ...cfg, agents: cfg.agents.concat([{ id: 'R1', renfort: true }]), leave: { cf: 19, cycles: 3, rptYear: 1 },
    leaveAgents: { A1: { rs: 1, rpt: 2, rmt: 0, extra: 2 } } };
  const rq = [
    { agent: 'A1', from: '2027-01-01', to: '2027-01-06', type: 'CF' },           // 3 jours de vacation (J1, J2, J3)
    { agent: 'A1', from: '2027-01-02', to: '2027-01-02', type: 'CF' },           // jour déjà compté
    { agent: 'A2', from: '2027-01-08', to: '2027-01-08', type: 'CYC' },          // 1 cycle
    { agent: 'A3', from: '2027-01-07', to: '2027-01-13', type: 'CYC' },          // 2 cycles
    { agent: 'A1', from: '2027-01-19', to: '2027-01-21', type: 'RPT' },          // 3 RPT
    { agent: 'A2', from: '2027-01-25', to: '2027-01-26', type: 'RMT' },          // 2 RMT sans droit
    { agent: 'R1', from: '2027-01-25', to: '2027-01-26', type: 'CF' }
  ];
  const j0 = (date, id) => ({ date, role: 'J0', assign: { [id]: { slot: 'J0', kind: 'J0', rank: 1, range: '10:00-18:30' } } });
  const days = ['2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10', '2027-12-31'].map(d => j0(d, 'A1'));
  const y1 = P.leaveBalance(cl, rq, days, 2027, 2027), a1 = y1.A1;
  assert.deepStrictEqual(a1.CF, { droit: 19, report: 0, pose: 3, reste: 16, expire: 0, limite: '2027-03-07' }, 'CF : 1 par jour de vacation, sans doublon');
  assert.deepStrictEqual(y1.A2.CYC, { droit: 3, report: 0, pose: 1, reste: 2, expire: 0, limite: '2027-03-07' }); assert.strictEqual(y1.A3.CYC.pose, 2, 'congé cycle sur deux cycles');
  assert.strictEqual(a1.j0, 4, 'le J0 du 31/12 est crédité l\'année suivante');
  assert.deepStrictEqual(a1.RPT, { report: 2, acquis: 6, pose: 3, reste: 5, expire: 0 }, 'RPT : 3 des J0 (2/3 arrondi au-dessus) + 1 + 2 forfaitaires, report posé en premier');
  assert.deepStrictEqual(a1.RS, { report: 1, acquis: 1, pose: 0, reste: 2, expire: 1 }, 'RS : le tiers restant des J0');
  assert.deepStrictEqual(y1.A2.RMT, { report: 0, acquis: 0, pose: 2, reste: -2, expire: 0 }, 'RMT posées sans droit : solde négatif');
  assert(!y1.R1, 'renforts hors soldes');
  const y2 = P.leaveBalance(cl, rq, days, 2028, 2027).A1;
  assert.deepStrictEqual(y2.CF, { droit: 19, report: 16, pose: 0, reste: 35, expire: 16, limite: '2028-03-05' }, 'reste de CF reporté, à poser avant la date limite');
  assert.deepStrictEqual(y2.RPT, { report: 5, acquis: 4, pose: 0, reste: 9, expire: 5 }, 'reste de 2027 valable en 2028, à poser avant le 31/12');
  assert.deepStrictEqual(y2.RS, { report: 1, acquis: 0, pose: 0, reste: 1, expire: 1 }, 'report de départ perdu fin 2027');
  // reports de CF / cycles : posés avant la date limite d'abord sur le report, sinon perdus ; congés exceptionnels par année
  const cr = { ...cl, leaveAgents: { A5: { cf: 4, cyc: 1, exc: { 2027: 2 } } } };
  const rq2 = [
    { agent: 'A5', from: '2027-01-01', to: '2027-01-03', type: 'CF' },   // 3 CF avant le 07/03 : sur le report (4)
    { agent: 'A5', from: '2027-03-14', to: '2027-03-14', type: 'CF' },   // après la date limite : sur les droits de l'année
    { agent: 'A5', from: '2027-04-13', to: '2027-04-13', type: 'CYC' },  // congé cycle après la date limite : report de cycle perdu
    { agent: 'A5', from: '2027-02-06', to: '2027-02-08', type: 'EXC' }   // 3 jours exceptionnels pour 2 droits
  ];
  const r5 = P.leaveBalance(cr, rq2, [], 2027, 2027).A5;
  assert.deepStrictEqual(r5.CF, { droit: 19, report: 4, pose: 4, reste: 19, expire: 1, limite: '2027-03-07' }, 'report CF : 3 sur 4 posés avant la limite');
  assert.deepStrictEqual(r5.CYC, { droit: 3, report: 1, pose: 1, reste: 3, expire: 1, limite: '2027-03-07' }, 'report de cycle non posé avant la limite');
  assert.deepStrictEqual(r5.EXC, { droit: 2, pose: 3, reste: -1 }, 'congés exceptionnels : droits de l\'année, dépassement signalé');
  const r6 = P.leaveBalance(cr, rq2, [], 2028, 2027).A5;
  assert.strictEqual(r6.CF.report, 18, 'seuls les droits de 2027 non posés passent en 2028 (le report perdu ne revient pas)');
  assert.strictEqual(r6.CYC.report, 2); assert.deepStrictEqual(r6.EXC, { droit: 0, pose: 0, reste: 0 }, 'congés exceptionnels sans report');
  const nolim = P.leaveBalance({ ...cr, leave: { cf: 19, cycles: 3, rptYear: 1, reportUntil: {} } }, rq2, [], 2027, 2027).A5;
  assert.strictEqual(nolim.CF.expire, 0, 'sans date limite, le report vaut toute l\'année'); assert.strictEqual(nolim.CF.reste, 19);
  const over = P.leaveBalance(cr, rq2.concat([{ agent: 'A5', from: '2027-04-01', to: '2027-12-31', type: 'CF' }]), [], 2027, 2027).A5.CF;
  assert(over.reste < 0 && over.expire === 1, 'CF posés après la limite au-delà des droits : dépassement, même avec un report non posé');
  console.log('congés et récups : OK (CF ' + a1.CF.reste + '/19, RPT ' + a1.RPT.reste + ', RS ' + a1.RS.reste + ', reports CF / cycles jusqu\'à la fin des vacances d\'hiver, congés exceptionnels)');
}
console.table(Object.fromEntries(Object.entries(c).map(([k, v]) => [k, { h: +v.hours.toFixed(1), nuits: v.nights, N1: v.n1, repas: v.meal, soir: v.evenings, nWE: v.nightWE, tard: v.late, tot: v.early, j0: v.j0, jours: v.days }])));
console.log('nuits:', nights, '| jours sans CDT:', noCdt, '| J0 hors N1:', j0n);
console.log('agents de nuit avec J2 tôt la veille:', withEarly + '/' + nightAg, '(' + Math.round(100 * withEarly / nightAg) + ' %) | équipe de nuit conforme au plan:', planOk + '/' + planned);
console.log('OK');
