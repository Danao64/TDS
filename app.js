/* Interface — Planning TDS. Toutes les données sont stockées dans le navigateur (localStorage). */
(function () {
  'use strict';
  const P = window.Planner;
  const LS = 'tds-planning-v1';
  // Le planning commence en janvier 2027 : aucun mois, aucune date de planning antérieurs.
  const FIRST_MONTH = '2027-01', FIRST_DAY = '2027-01-01';
  const MONTHS_FR = ['JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE'];
  const DOW = ['Di', 'Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa'];
  const TYPES = { CF: 'Congé fractionné (CF)', CYC: 'Congé cycle (Cyc)', EXC: 'Congé exceptionnel (Exc)', RS: 'Récup RS', RMT: 'Récup RMT', RPT: 'Récup RPT', REC: 'Récup (non précisée)', FORM: 'Formation (valeur : code, ex. GB)', ABS: 'Autre absence', AM: 'Arrêt maladie', RENFORT: 'Renfort disponible', VEUT: 'Souhaite', EVITE: 'Évite', FIXE: 'Créneau imposé', CDT: 'Chef de tour (sur la période)' };
  const COUNTER_FIELDS = [['hours', 'Heures'], ['nights', 'Nuits'], ['n1', 'N1 🌙'], ['meal', 'Repas 🍽️'], ['evenings', 'Soirées J3'], ['nightWE', 'Nuits WE/férié'], ['j0', 'J0'], ['r1', 'CDT']];
  // Ordre des colonnes dans les statistiques (Damien, 26/12/2026) : N1, repas, J0, nuits, CDT, puis le reste
  const STAT_ORDER = ['n1', 'meal', 'j0', 'nights', 'r1', 'nightWE', 'evenings', 'hours'];
  const STAT_FIELDS = STAT_ORDER.map(function (k) { return COUNTER_FIELDS.filter(function (f) { return f[0] === k; })[0]; });

  /* ---------- État ---------- */
  function defaultState() {
    return {
      version: 1,
      cfg: {
        agents: ['AG1', 'AG2', 'AG3', 'AG4', 'AG5', 'AG6'].map(function (id, i) { return { id: id, renfort: false, cdt: i < 2, reg: i }; }),
        tables: JSON.parse(JSON.stringify(P.DEFAULT_TABLES)),
        tablesCreuse: JSON.parse(JSON.stringify(P.DEFAULT_TABLES_CREUSE)),
        cycle: {
          anchor: '2027-01-01',
          normal: ['J1', 'J2', 'J3', 'OFF', 'OFF', 'OFF'],
          optionPeriods: JSON.parse(JSON.stringify(P.DEFAULT_OPTION_PERIODS))
        },
        holidays: [], cardinal: 7, minStaff: 4, nightCount: 3, j0Range: '10:00-18:30', j0RangeSunday: '10:00-18:00', j2EarlyMax: '10:00', absenceCredit: 1,
        weights: Object.assign({}, P.DEFAULT_WEIGHTS)
      },
      initial: {}, requests: [], months: {}
    };
  }
  // Enregistrement automatique dans un fichier (voir plus bas)
  const fs = { supported: typeof window.showSaveFilePicker === 'function' && typeof window.indexedDB !== 'undefined', handle: null, name: '', status: 'off', error: '', savedAt: 0, dirty: false };
  let fsBooted = false, fsTimer = null, fsChain = Promise.resolve();
  let bootChangedAt = 0; // date de dernière modification lue au démarrage (avant migrations) : comparée au fichier auto
  function load() {
    try {
      const raw = localStorage.getItem(LS);
      if (raw) { const s = JSON.parse(raw); bootChangedAt = s.changedAt || 0; return Object.assign(defaultState(), s); }
    } catch (e) { /* ignore */ }
    return defaultState();
  }
  let state = load();
  // Mise à jour des pondérations par défaut (v2 : nuit 4 → 8 pour un rattrapage plus franc sur l'année)
  let migrated = false;
  let countersMig = false;
  if (!state.countersV) { // J2 tardifs, débuts tôt et jours retirés des compteurs initiaux et de l'équilibre (Damien, 26/11/2026) ; autres valeurs conservées
    let hadDays = false;
    Object.keys(state.initial || {}).forEach(function (id) { const ini = state.initial[id]; if (ini) { if (+ini.days) hadDays = true; delete ini.late; delete ini.early; delete ini.days; } });
    if (state.cfg && state.cfg.weights) { delete state.cfg.weights.late; delete state.cfg.weights.early; }
    if (hadDays) Object.keys(state.months || {}).forEach(function (m) { state.months[m].stale = 'les jours travaillés des compteurs initiaux ont été retirés'; });
    state.countersV = 1; countersMig = true;
  }
  if (!state.weightsVersion) {
    if (state.cfg.weights && state.cfg.weights.night === 4) { state.cfg.weights.night = P.DEFAULT_WEIGHTS.night; migrated = true; }
    state.weightsVersion = 2;
  }
  state.requests.forEach(function (r) { if (r.type === 'C') r.type = 'CF'; }); // ancien « Congé » = congé fractionné
  let ndsUpdated = false;
  if (state.ndsVersion !== 2027) { // saisonnalité de la note de service TDS LFBO 2027
    const cur = JSON.stringify(state.cfg.cycle.optionPeriods || []), nxt = JSON.stringify(P.DEFAULT_OPTION_PERIODS);
    if (cur !== nxt) { ndsUpdated = cur; state.cfg.cycle.optionPeriods = JSON.parse(nxt); }
    state.ndsVersion = 2027;
  }
  if (!state.cardinalV) { // équipe de 7 contrôleurs : cardinal d'équipe des quotas (réglable dans Paramètres)
    if (!state.cfg.cardinal) state.cfg.cardinal = 7;
    state.cardinalV = 1;
  }
  if (!state.quotaFormV) { // les formations comptent désormais sur le quota (bêta d'abord, puis alpha)
    if (state.cfg.quotaTypes && state.cfg.quotaTypes.indexOf('FORM') < 0) state.cfg.quotaTypes.push('FORM');
    state.quotaFormV = 1;
  }
  if (!state.quotaExcV) { // congé exceptionnel décompté sur le quota alpha (Damien, 24/12/2026)
    if (state.cfg.quotaTypes && state.cfg.quotaTypes.indexOf('EXC') < 0) state.cfg.quotaTypes.push('EXC');
    state.quotaExcV = 1;
  }
  if (!state.cfg.j0RangeSunday) state.cfg.j0RangeSunday = '10:00-18:00'; // J0 du dimanche / férié (note de service)
  if (!state.cfg.tablesCreuse) state.cfg.tablesCreuse = JSON.parse(JSON.stringify(P.DEFAULT_TABLES_CREUSE)); // grilles de période creuse (ajout)
  delete state.cfg.equityPeriod; // ancien réglage « remise à zéro annuelle », retiré : les compteurs sont toujours cumulés
  function save() {
    state.changedAt = Date.now();
    try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) { toast('Sauvegarde locale impossible : ' + e.message); }
    fsSchedule(); // enregistrement automatique dans le fichier choisi
    renderNotice();
  }
  const ui = { tab: 'planning', month: startMonth(), statMonth: null,
    mail: { open: false, types: { C: true, REC: true, FORM: true, ABS: true }, from: '', to: '', onlyUnsent: true, subject: '', body: '', idx: [] } };
  if (!state.mail) state.mail = { greeting: 'Bonjour,', signature: 'Cordialement,' };

  /* ---------- Utilitaires ---------- */
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.from((r || document).querySelectorAll(s)); };
  const esc = function (s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 4500);
  }
  function download(name, content, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  const num = function (v) { return Math.round(v * 10) / 10; };
  const ids = function () { return state.cfg.agents.map(function (a) { return a.id; }); };
  // Ordre d'affichage : chefs de tour d'abord, puis les autres ; dans chaque groupe, ordre d'inscription.
  function agentReg(a) { return a.reg !== undefined ? a.reg : state.cfg.agents.indexOf(a); }
  function sortedAgents() {
    // équipe d'abord (CDT en tête), renforts tout en bas (Damien, 24/12/2026)
    return state.cfg.agents.slice().sort(function (x, y) { return (!!x.renfort - !!y.renfort) || (!!y.cdt - !!x.cdt) || (agentReg(x) - agentReg(y)); });
  }
  // Ligne de séparation entre l'équipe et les renforts dans une grille (cols = nombre de colonnes après l'agent)
  function renSepRow(list, a, cols) {
    const i = list.indexOf(a);
    return a.renfort && (i === 0 || !list[i - 1].renfort) ? '<tr class="sep-ren"><td class="sticky">Renforts</td><td colspan="' + cols + '"></td></tr>' : '';
  }
  function nextReg() {
    let m = -1;
    state.cfg.agents.forEach(function (a) { m = Math.max(m, agentReg(a)); });
    $$('#ag-table tbody tr').forEach(function (tr) { m = Math.max(m, +tr.dataset.reg || 0); });
    return m + 1;
  }

  function initialCounters() {
    const o = {};
    state.cfg.agents.forEach(function (a) {
      const ini = state.initial[a.id] || {};
      // ini : valeurs de départ, à part pour l'équité (écarts de départ, non rapportés aux jours travaillés : P.teamRef)
      o[a.id] = Object.assign(P.ZERO(), ini, { ini: Object.assign({}, ini) });
    });
    return o;
  }
  function sortedMonths() { return Object.keys(state.months).sort(); }
  function daysBefore(month) {
    return sortedMonths().filter(function (m) { return m < month; }).reduce(function (acc, m) { return acc.concat(state.months[m].days); }, []);
  }
  // Compteurs cumulés en continu depuis le début (compteurs initiaux + tous les mois précédents) :
  // jamais de remise à zéro au 1er janvier, un retard de fin d'année se rattrape l'année suivante.
  function countersBefore(month) { return P.computeCounters(daysBefore(month), state.cfg, initialCounters()); }
  // Soldes de congés et de récups de l'année (prévision au 31/12, J0 de tous les mois générés)
  function allDays() { return sortedMonths().reduce(function (acc, m) { return acc.concat(state.months[m].days); }, []); }
  function leaveFor(year) { return P.leaveBalance(state.cfg, state.requests, allDays(), year, FIRST_DAY.slice(0, 4)); }
  const LEAVE_LABEL = { CF: 'CF', CYC: 'congé cycle', EXC: 'congé exceptionnel', RS: 'RS', RPT: 'RPT', RMT: 'RMT' };
  const frShort = function (k) { return k ? k.slice(8, 10) + '/' + k.slice(5, 7) : ''; };
  function statsFor(month) {
    const before = countersBefore(month);
    const after = P.computeCounters(state.months[month].days, state.cfg, before);
    return { before: before, after: after };
  }

  /* ---------- Annuler : instantanés de l'état avant chaque action (en mémoire, perdus au rechargement) ---------- */
  const undoStack = [], UNDO_MAX = 15;
  function pushUndo(label) {
    undoStack.push({ label: label, data: JSON.stringify(state) });
    if (undoStack.length > UNDO_MAX) undoStack.shift();
    paintUndo();
  }
  function undo() {
    const u = undoStack.pop(); if (!u) return;
    state = JSON.parse(u.data);
    save(); render(); paintUndo();
    toast('Annulé : ' + u.label + '.');
  }
  function paintUndo() {
    const b = $('#undo-btn'); if (!b) return;
    const u = undoStack[undoStack.length - 1];
    b.hidden = !u;
    if (u) { b.textContent = '↶ Annuler'; b.title = 'Annuler : ' + u.label + (undoStack.length > 1 ? ' (' + undoStack.length + ' actions annulables)' : ''); }
  }

  /* ---------- Bandeau : sauvegarde conseillée, mois à régénérer ---------- */
  const BACKUP_DAYS = 7;
  function backupDue() {
    if (fs.status === 'ok') return null; // enregistrement automatique actif : pas besoin d'export manuel
    if (!state.lastBackup) return sortedMonths().length || state.requests.length ? 'Aucune sauvegarde exportée pour l\'instant.' : null;
    if (!state.changedAt || state.lastBackup >= state.changedAt) return null; // rien de nouveau depuis l'export
    if (state.genSinceBackup) return 'Un planning a été généré ou modifié depuis la dernière sauvegarde.';
    const d = Math.floor((Date.now() - state.lastBackup) / 864e5);
    return d >= BACKUP_DAYS ? 'Dernière sauvegarde il y a ' + d + ' jours.' : null;
  }
  function staleMonths() { return sortedMonths().filter(function (m) { return state.months[m].stale; }); }
  function staleReason(m) { const r = state.months[m].stale; return typeof r === 'string' ? r : 'un mois précédent a été régénéré'; }
  // Marque à régénérer les mois générés à partir de « from » (inclus) ; les mois suivants héritent de la raison.
  function markStale(from, reason) {
    sortedMonths().forEach(function (m) { if (m >= from) state.months[m].stale = reason; });
  }
  function renderNotice() {
    const el = $('#notice'); if (!el) return;
    let h = '';
    h += fsNoticeHtml();
    const due = backupDue();
    if (due) h += '<div class="notice"><span>💾 <b>Sauvegarde conseillée.</b> ' + esc(due) + ' Les données ne vivent que dans ce navigateur : un nettoyage du cache les efface.</span><button class="btn" data-act="json-export">Exporter la sauvegarde</button></div>';
    const st = staleMonths();
    if (st.length) {
      h += '<div class="notice warnbox"><span>⚠ <b>À régénérer : ' + st.map(monthLabel).map(esc).join(', ') + '.</b> ' +
        esc(staleReason(st[0]).charAt(0).toUpperCase() + staleReason(st[0]).slice(1)) + ' : l\'équité de ' + (st.length > 1 ? 'ces mois' : 'ce mois') + ' est faussée. Les journées figées et les échanges sont conservés.</span>' +
        '<button class="btn" data-act="regen-stale">Régénérer dans l\'ordre</button></div>';
    }
    const pend = pendingMonths();
    if (pend.length) {
      h += '<div class="notice warnbox"><span>📝 <b>Demandes posées après coup</b> sur un planning déjà généré (' + pend.map(monthLabel).map(esc).join(', ') + '). ' +
        'Seules les journées concernées seront recalculées ; le reste du planning ne change pas, même figé.</span>' +
        '<button class="btn" data-act="update-days">Mettre à jour ces journées</button></div>';
    }
    (state.changeLog || []).forEach(function (c, i) {
      h += '<div class="notice warnbox changes"><div><b>⚠ Vacations modifiées le ' + esc(fmtDayLong(c.date)) + ' (' + esc(c.role) + ')</b> suite à une demande posée après coup. Prévenez les agents concernés :' +
        '<ul>' + c.items.map(function (it) { return '<li><b>' + esc(it.id) + '</b> : ' + esc(changeText(it.before)) + ' → <b>' + esc(changeText(it.after)) + '</b>' + (hoursMoved(it) ? ' <span class="deg">(horaires modifiés)</span>' : '') + '</li>'; }).join('') + '</ul></div>' +
        '<button class="btn sec" data-act="ack-change" data-i="' + i + '">✓ Agents prévenus</button></div>';
    });
    el.innerHTML = h; el.hidden = !h;
  }
  function pendingMonths() { return sortedMonths().filter(function (m) { return state.months[m].pending; }); }
  function fmtDayLong(k) { return DOW_LONG[P.dow(k)] + ' ' + (+k.slice(8)) + ' ' + MONTHS_FR[+k.slice(5, 7) - 1].toLowerCase(); }
  function changeText(s) {
    if (!s) return 'pas de vacation';
    if (s.absent) return 'absent (' + s.absent + ')';
    return s.slot.replace(/-1$/, ' CDT') + ' ' + P.fmtRange(s.range) + (s.n1 ? ' + N1' : '') + (s.meal ? ' + repas' : '');
  }
  function hoursMoved(it) { return !!(it.before && it.after && it.before.range && it.after.range && it.before.range !== it.after.range); }
  // Recalcule, dans l'ordre, les seules journées des mois générés que les demandes ne reflètent plus.
  function updatePendingDays(opt) {
    opt = opt || {};
    const pend = pendingMonths(); if (!pend.length) return;
    if (!opt.noUndo) pushUndo('mise à jour des journées après une demande');
    const log = [];
    try {
      pend.forEach(function (m) {
        const mm = state.months[m];
        const hist = daysBefore(m).filter(function (x) { return x.date >= P.addDays(P.monthRange(m)[0], -P.HISTORY_DAYS); }); // mois N-1 : fenêtre glissante
        const r = P.updateDays(state.cfg, state.requests, countersBefore(m), m, mm.days, hist, { stable: !!mm.published }); // TDS publié : le moins de changements possible
        delete mm.pending;
        if (!r.result) return;
        mm.days = r.result.days; mm.warnings = r.result.warnings;
        r.changes.forEach(function (c) { if (c.items.length) log.push(c); });
        sortedMonths().forEach(function (x) { if (x > m && !state.months[x].pending) state.months[x].stale = 'une journée de ' + monthLabel(m).toLowerCase() + ' a été recalculée après une demande'; });
      });
      state.changeLog = (state.changeLog || []).concat(log);
      state.genSinceBackup = true;
      save(); keepScroll(render);
      const warn = opt.warn ? '<p class="bad">⚠ ' + opt.warn.map(function (b) { return esc(fmtDay(b.date) + ' (' + b.role + ') : ' + b.problems.join(', ')); }).join('<br>') + '</p>' : '';
      if (log.length) showModal(opt.title || 'Vacations modifiées', warn + '<p>Changements de vacations à communiquer aux agents concernés :</p>' + changesHtml(log) +
        '<p class="muted">Ces changements restent affichés en haut de page jusqu\'à « ✓ Agents prévenus ».</p>');
      else if (opt.title) showModal(opt.title, warn + '<p>Aucune vacation d\'un autre agent ne change.</p>');
      else toast('Aucune journée à modifier : le planning correspond déjà aux demandes.');
    } catch (e) { save(); render(); toast('Erreur : ' + e.message); }
  }
  function exportBackup() {
    state.lastBackup = Date.now(); state.genSinceBackup = false;
    try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) { /* ignore */ }
    download('planning-tds-sauvegarde-' + P.toKey(new Date()) + '.json', JSON.stringify(state), 'application/json');
    renderNotice(); if (ui.tab === 'data') renderData();
  }

  /* ---------- Onglets ---------- */
  function showTab(t) {
    ui.tab = t;
    $$('#tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === t); });
    ['planning', 'agent', 'stats', 'requests', 'params', 'data'].forEach(function (n) { $('#tab-' + n).hidden = n !== t; });
    render();
  }
  function render() {
    renderNotice();
    ({ planning: renderPlanning, agent: renderAgent, stats: renderStats, requests: renderRequests, params: renderParams, data: renderData })[ui.tab]();
  }

  /* =====================================================================
   *  PLANNING
   * ===================================================================== */
  // Menu des mois : mois générés (✓, ⚠ si à régénérer), le mois suivant à générer, et le mois affiché.
  function startMonth() { const a = state.cfg.cycle.anchor.slice(0, 7); return a < FIRST_MONTH ? FIRST_MONTH : a; }
  function shiftMonth(m, n) { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)); return P.toKey(d).slice(0, 7); }
  function monthOptions() {
    const gen = sortedMonths(), set = new Set(gen);
    set.add(ui.month);
    set.add(gen.length ? shiftMonth(gen[gen.length - 1], 1) : startMonth());
    return Array.from(set).filter(function (m) { return m >= FIRST_MONTH; }).sort().map(function (m) {
      const mm = state.months[m];
      const tag = mm ? (mm.stale ? ' ⚠ à régénérer' : ' ✓') : ' — à générer';
      return '<option value="' + m + '"' + (m === ui.month ? ' selected' : '') + '>' + monthLabel(m) + tag + '</option>';
    }).join('');
  }
  function monthNavHtml(id) { // choix du mois, partagé par Planning équipe et Planning individuel
    return '<div class="month-nav"><button class="btn sec" data-act="month-prev" title="Mois précédent"' + (ui.month <= FIRST_MONTH ? ' disabled' : '') + '>◀</button>' +
      '<label>Mois<select id="' + id + '">' + monthOptions() + '</select></label>' +
      '<button class="btn sec" data-act="month-next" title="Mois suivant">▶</button></div>';
  }
  function renderPlanning() {
    crClose();
    const el = $('#tab-planning');
    const mm = state.months[ui.month];
    let html = '<div class="card"><div class="row">' + monthNavHtml('pl-month') +
      '<button class="btn" data-act="generate">' + (mm ? 'Régénérer le mois' : 'Générer le mois') + '</button>';
    if (mm) {
      html += mm.published ? '<span class="pub-badge" title="Mois figé ; échanges et absences restent possibles">✓ TDS publié le ' + fmtDate(mm.published) + '</span><button class="btn sec" data-act="unpublish">Annuler la publication</button>'
        : '<button class="btn pub" data-act="publish" title="Fige tout le mois affiché ; échanges et absences restent possibles">📢 Publier TDS</button>';
      html += '<button class="btn sec" data-act="export-csv">Export CSV</button><button class="btn sec" data-act="export-xlsx">Export Excel</button><button class="btn sec" data-act="print-pdf">📄 Exporter en PDF</button><button class="btn sec danger" data-act="clear-month" title="Efface tout ce qui a été généré automatiquement pour ce mois (vacations, N1, repas, J0, journées figées, échanges, publication). Vos demandes sont conservées.">🗑 Effacer le TDS généré</button>';
    }
    html += '</div></div>'; // encadré réduit à la ligne de boutons (choix du mois, génération, exports)
    if (!mm) {
      el.innerHTML = html + previewHtml(P.previewMonth(state.cfg, state.requests, ui.month));
      bindPlanning(); return;
    }
    const warns = [];
    // Alerte « date d'ancrage » : masquée une fois acquittée, tant que la date d'ancrage ne change pas
    const isAnchorWarn = function (w) { return w.indexOf('La date d\'ancrage du cycle') === 0; };
    (mm.warnings || []).forEach(function (w) { if (!(isAnchorWarn(w) && state.ackAnchor === state.cfg.cycle.anchor)) warns.push(w); });
    mm.days.forEach(function (d) { (d.warnings || []).forEach(function (w) { warns.push(d.date + ' : ' + w); }); });
    if (warns.length) html += '<div class="card"><b class="warn">' + warns.length + ' alerte(s)</b><ul class="alerts">' + warns.map(function (w) {
      return '<li>' + esc(w) + (isAnchorWarn(w) ? ' <button class="btn sec ack" data-act="ack-anchor" title="Ne plus afficher cette alerte (elle reviendra si la date d\'ancrage change)">✓ Compris</button>' : '') + '</li>';
    }).join('') + '</ul></div>';
    html += freezeHtml(mm) + gridHtml(mm) + printStatsHtml(ui.month);
    html += swapHtml(mm);
    el.innerHTML = html;
    bindPlanning();
  }
  function freezeHtml(mm) {
    const n = mm.days.filter(function (d) { return d.frozen; }).length;
    const rg = P.monthRange(ui.month);
    return '<div class="card"><div class="row"><b>❄ Figer des journées</b> <span class="muted">' + n + ' journée(s) figée(s)</span>' +
      '<label>Figer jusqu\'au (inclus)<input type="date" id="fr-until" min="' + rg[0] + '" max="' + rg[1] + '" value="' + (function () { const t = P.toKey(new Date()); return t < rg[0] ? rg[0] : (t > rg[1] ? rg[1] : t); })() + '"></label>' +
      '<button class="btn sec" data-act="freeze-until">Figer jusqu\'à cette date</button>' +
      '<button class="btn sec" data-act="freeze-all">Tout figer</button><button class="btn sec" data-act="unfreeze-all">Tout dégeler</button></div></div>';
  }
  function keepScroll(fn) {
    const g = $('.grid-wrap'), l = g ? g.scrollLeft : 0, t = g ? g.scrollTop : 0, y = window.scrollY;
    fn();
    const g2 = $('.grid-wrap'); if (g2) { g2.scrollLeft = l; g2.scrollTop = t; }
    window.scrollTo(0, y);
  }
  function setFrozen(pred, on) {
    if (!on && isPublished(ui.month) && !confirm('Le TDS de ce mois est publié : dégeler des journées permettra à une régénération de les modifier. Continuer ?')) return 0;
    pushUndo(on ? 'gel de journées' : 'dégel de journées');
    const mm = state.months[ui.month]; let n = 0;
    mm.days.forEach(function (d) { if (d.role !== 'OFF' && pred(d) && !!d.frozen !== on) { d.frozen = on; n++; } });
    save(); keepScroll(renderPlanning); return n;
  }
  // Icônes N1 (croissant de lune épais) et repas (assiette entre fourchette et couteau), pensées pour le fond J3 foncé
  const ICON_N1 = '<svg class="ico" viewBox="0 0 16 16" aria-label="N1" role="img"><path d="M8.45 1.52A6.5 6.5 0 1 0 14.3 9.61A5 5 0 0 1 8.45 1.52Z" fill="#ffc928" stroke="#a87400" stroke-width=".6"/></svg>';
  const ICON_MEAL = '<svg class="ico ico-meal" viewBox="0 0 26 16" aria-label="repas" role="img"><g fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round"><path d="M3 2v4M1.6 2v3.2a1.4 1.4 0 0 0 2.8 0V2M3 6.6V14"/><path d="M23.2 14V2c1.6 1.6 1.8 5 0 6.6"/></g><circle cx="13" cy="8" r="6.6" fill="#fff" stroke="#9aa6c8" stroke-width=".8"/><circle cx="13" cy="8" r="4.2" fill="none" stroke="#c3cbe3" stroke-width=".8"/></svg>';
  // Symboles N1/repas sur une ligne à part, horaires en dessous ; à l'export PDF, « J1-1 » devient « J1 CDT »
  function printSlotHtml(as) {
    const sym = (as.n1 ? ICON_N1 : '') + (as.meal ? ICON_MEAL : '');
    return '<b class="prt">' + esc(as.slot.replace(/-1$/, ' CDT')) + '</b>' + (sym ? '<span class="sym">' + sym + '</span>' : '');
  }
  function slotLabel(as) { return as.slot + (as.n1 ? ' 🌙' : '') + (as.meal ? ' 🍽️' : ''); }
  function visibleAgents(mm) {
    return sortedAgents().filter(function (a) {
      if (!a.renfort) return true;
      return mm.days.some(function (d) { return d.assign[a.id] || d.absent[a.id]; });
    });
  }
  // BC (besoin de couverture) d'un jour de cycle : mémorisé à la génération, sinon recalculé (anciens plannings)
  function dayBc(d) {
    if (d.role !== 'J1' && d.role !== 'J2' && d.role !== 'J3') return null;
    return d.bc !== undefined ? d.bc : P.bcFor(state.cfg, d.date, d.role, d.dayType);
  }
  function monthLabel(m) { return MONTHS_FR[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function gridHtml(mm) {
    // Colonnes des jours OFF (vides) : 66 % de la largeur normale, à l'écran comme à l'impression
    const off = function (d) { return d.role === 'OFF' ? ' offday' : ''; };
    const nOff = mm.days.filter(function (d) { return d.role === 'OFF'; }).length, nWork = mm.days.length - nOff;
    const offPct = (0.66 * 100 / (nWork + 0.66 * nOff)).toFixed(3); // part de la largeur des jours, pour l'impression
    let h = '<div class="month-banner" id="month-banner">' + monthLabel(ui.month) + '</div><div class="grid-wrap"><table class="grid" style="--offw:' + offPct + '%"><thead><tr><th class="sticky">Agent</th>';
    mm.days.forEach(function (d) {
      h += '<th class="' + (d.dayType !== 'weekday' ? 'we' : '') + (d.frozen ? ' frozen' : '') + off(d) + '">' + (d.frozen ? '<span class="fz">❄<br></span>' : '') + DOW[P.dow(d.date)] + '<br>' + d.date.slice(8) + '</th>';
    });
    h += '</tr><tr><th class="sticky">Rôle</th>';
    mm.days.forEach(function (d) {
      const n = Object.keys(d.assign).length, bc = dayBc(d), deg = bc !== null && n < bc;
      h += '<th class="role-' + d.role + off(d) + '">' + d.role + (d.role !== 'OFF' ? '<br><small class="' + (deg ? 'deg' : '') + '"' + (bc !== null ? ' title="' + n + ' présent(s) pour un besoin de couverture (BC) de ' + bc + (deg ? ' : effectif dégradé' : '') + '"' : '') + '>' + n + (bc !== null ? '/' + bc : '') + (Object.keys(d.lockedAgents || {}).length || d.locked ? ' 🔒' : '') + '</small>' : '') + '</th>';
    });
    h += '</tr><tr><th class="sticky" title="Figer la journée avant de régénérer">Figer ❄</th>';
    mm.days.forEach(function (d) {
      h += '<th class="' + (d.frozen ? 'frozen' : '') + off(d) + '">' + (d.role !== 'OFF' ? '<input type="checkbox" data-freeze="' + d.date + '"' + (d.frozen ? ' checked' : '') + ' title="Figer ' + d.date + '">' : '') + '</th>';
    });
    h += '</tr></thead><tbody>';
    const vis = visibleAgents(mm);
    vis.forEach(function (a) {
      h += renSepRow(vis, a, mm.days.length);
      h += '<tr><td class="sticky"><a href="#" class="ag-link" data-act="open-agent" data-id="' + esc(a.id) + '" title="Voir le planning individuel de ' + esc(a.id) + '">' + esc(a.id) + '</a>' + (a.cdt ? ' <small class="muted">CDT</small>' : '') + (a.renfort ? ' <small class="muted">renf.</small>' : '') + '</td>';
      mm.days.forEach(function (d) {
        const as = d.assign[a.id];
        const cell = d.role !== 'OFF' ? ' data-cell="' + d.date + '|' + esc(a.id) + '|' + d.role + '|' + Math.max(Object.keys(d.assign).length, 1) + '"' : '';
        if (as) {
          // glisser-déposer : échange avec un autre agent du même jour (J1, J2, J3)
          // J0 : glisser sur un collègue (il prend le J0) ou sur un autre J0 du mois (échange des deux dates)
          const j0 = d.role === 'J0', dd = j0 || (['J1', 'J2', 'J3'].indexOf(d.role) >= 0 && Object.keys(d.assign).length > 1);
          h += '<td class="k-' + as.kind + (d.frozen ? ' frozen' : '') + ((d.lockedAgents && d.lockedAgents[a.id]) || d.locked ? ' lock' : '') + '"' +
            (dd ? ' draggable="true" data-dd="' + d.date + '|' + esc(a.id) + '"' : '') + cell +
            ' title="' + esc(P.DAY_TYPE_LABEL[d.dayType]) + (j0 ? ' — glisser sur un collègue pour lui donner le J0, ou sur un autre J0 pour échanger les dates' : dd ? ' — glisser sur un autre agent du même jour pour échanger' : '') + ' — cliquer pour poser une demande"><b class="scr">' + esc(as.slot) + '</b>' + printSlotHtml(as) + '<small>' + P.fmtRange(as.range) + '</small></td>';
        } else if (d.absent[a.id]) {
          h += '<td class="abs' + (d.frozen ? ' frozen' : '') + '"' + cell + ' title="' + esc(absText(d, a.id)) + ' — cliquer pour voir ou supprimer la demande">' + esc(d.absent[a.id]) + '</td>';
        } else h += '<td class="off' + (d.frozen ? ' frozen' : '') + off(d) + '"' + cell + (cell ? ' title="Cliquer pour poser une demande"' : '') + '></td>';
      });
      h += '</tr>';
    });
    return h + '</tbody></table></div><p class="print-legend"><span class="ico-chip">' + ICON_N1 + '</span> N1 · <span class="ico-chip">' + ICON_MEAL + '</span> repas · CDT = chef de tour · J1 / J2 / J3 = vacations du cycle · J0 = jour d\'option</p>';
  }
  /* ---------- Aperçu d'un mois non généré : structure du cycle + demandes ---------- */
  const PREF_TXT = { nuit: 'nuit', soiree: 'soirée', tot: 'tôt', tard: 'tard', j0: 'J0' };
  function previewHtml(pv) {
    const days = pv.days;
    const off = function (d) { return d.role === 'OFF' ? ' offday' : ''; };
    const agents = sortedAgents().filter(function (a) { return !a.renfort || days.some(function (d) { return d.renfort[a.id] || d.absent[a.id]; }); });
    const nPb = days.filter(function (d) { return d.problems.length; }).length;
    let h = '<div class="card preview-info"><b>Mois pas encore généré</b> — aperçu de la structure du cycle et des demandes saisies. ' +
      (nPb ? '<span class="deg">⚠ ' + nPb + ' jour(s) à problème (survolez le ⚠ sous le rôle).</span> ' : 'Effectif suffisant tous les jours de cycle. ') +
      'Les vacations et horaires seront attribués à la génération.</div>';
    h += '<div class="month-banner">' + monthLabel(ui.month) + ' <small>· aperçu</small></div><div class="grid-wrap"><table class="grid preview"><thead><tr><th class="sticky">Agent</th>';
    days.forEach(function (d) { h += '<th class="' + (d.dayType !== 'weekday' ? 'we' : '') + off(d) + '">' + DOW[P.dow(d.date)] + '<br>' + d.date.slice(8) + '</th>'; });
    h += '</tr><tr><th class="sticky" title="Disponibles / besoin de couverture (BC)">Rôle</th>';
    days.forEach(function (d) {
      let sub = '';
      if (d.role === 'J0') sub = '<br><small>' + d.avail.filter(function (id) { return !d.renfort[id]; }).length + ' dispo</small>';
      else if (d.role !== 'OFF') {
        const n = d.avail.length, deg = d.bc !== null && n < d.bc;
        sub = '<br><small class="' + (deg ? 'deg' : '') + '" title="' + n + ' agent(s) disponible(s) pour un besoin de couverture (BC) de ' + d.bc + '">' + n + '/' + d.bc + '</small>' +
          (d.problems.length ? '<small class="bad" title="' + esc(d.problems.join('\n')) + '">⚠</small>' : '');
      }
      h += '<th class="role-' + d.role + off(d) + '" title="' + esc(P.DAY_TYPE_LABEL[d.dayType]) + (d.period ? ' · période ' + (d.period === 'option' ? 'd\'option' : 'creuse') : '') + '">' + d.role + sub + '</th>';
    });
    h += '</tr></thead><tbody>';
    agents.forEach(function (a) {
      h += renSepRow(agents, a, days.length);
      h += '<tr><td class="sticky">' + esc(a.id) + (a.cdt ? ' <small class="muted">CDT</small>' : '') + (a.renfort ? ' <small class="muted">renf.</small>' : '') + '</td>';
      days.forEach(function (d) {
        if (d.role === 'OFF') { h += '<td class="off offday"></td>'; return; }
        const cell = ' data-cell="' + d.date + '|' + esc(a.id) + '|' + d.role + '|' + Math.max(d.avail.length, 1) + '"';
        if (d.absent[a.id]) { h += '<td class="abs"' + cell + ' title="' + esc(absText(d, a.id)) + ' — cliquer pour voir ou supprimer la demande">' + esc(d.absent[a.id]) + '</td>'; return; }
        if (d.unavailable[a.id]) { h += '<td class="off na"' + cell + ' title="Indisponible (' + esc(d.unavailable[a.id]) + ')">—</td>'; return; }
        if (d.avail.indexOf(a.id) < 0) { h += '<td class="off"' + cell + ' title="Cliquer pour poser une demande"></td>'; return; } // renfort non disponible
        const tags = [];
        if (d.renfort[a.id]) tags.push('<span class="tag t-ren" title="Renfort disponible">dispo</span>');
        if (d.fixed[a.id]) tags.push('<span class="tag t-fix" title="Créneau imposé">📌 ' + esc(d.fixed[a.id]) + '</span>');
        (d.prefs[a.id] || []).forEach(function (p) {
          const v = PREF_TXT[p.value] || p.value;
          tags.push(p.type === 'VEUT' ? '<span class="tag t-veut" title="Souhaite : ' + esc(v) + '">♥ ' + esc(v) + '</span>' : '<span class="tag t-evite" title="Évite : ' + esc(v) + '">✕ ' + esc(v) + '</span>');
        });
        if (d.cdt[a.id] && !a.cdt) tags.push('<span class="tag t-cdt" title="Chef de tour sur la période (demande)">CDT</span>');
        h += '<td class="pv pv-' + d.role + '"' + cell + ' title="Cliquer pour poser une demande">' + tags.join('') + '</td>';
      });
      h += '</tr>';
    });
    return h + '</tbody></table></div><p class="muted"><b>Cliquez sur une case</b> pour poser une demande (congé, récup, formation, souhait…) ou supprimer celle du jour. Case vide teintée = agent disponible ce jour-là · gris = absence (libellé de la demande) · ♥ souhaite / ✕ évite · 📌 créneau imposé · sous le rôle : disponibles / BC, ⚠ effectif insuffisant, sans chef de tour, nuits non couvertes ou quota dépassé.</p>';
  }
  /* ---------- Planning individuel : vue, impression, export calendrier (.ics) ---------- */
  const ABS_NAME = { CF: 'Congé fractionné', CYC: 'Congé cycle', EXC: 'Congé exceptionnel', RS: 'Récup RS', RMT: 'Récup RMT', RPT: 'Récup RPT', REC: 'Récup', FORM: 'Formation', ABS: 'Absence', AM: 'Arrêt maladie',
    C: 'Congé' }; // C : anciens plannings
  function absText(d, id) { // libellé complet d'une absence (formation : « Formation GB »)
    const code = d.absent[id], type = (d.absentType && d.absentType[id]) || code;
    if (type === 'FORM') return code && code !== 'FORM' ? 'Formation ' + code : 'Formation';
    return ABS_NAME[type] || code;
  }
  const DOW_LONG = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  function cdtSlot(slot) { return slot.replace(/-1$/, ' CDT'); }
  function agentLines(id, days) { // une ligne par jour où l'agent travaille ou est absent
    const out = [];
    days.forEach(function (d) {
      const as = d.assign[id];
      if (as) out.push({ date: d.date, as: as, dayType: d.dayType });
      else if (d.absent[id]) out.push({ date: d.date, abs: absText(d, id) });
    });
    return out;
  }
  function renderAgent() {
    const el = $('#tab-agent');
    const mm = state.months[ui.month];
    const list = mm ? visibleAgents(mm) : [];
    if (list.length && (!ui.agent || !list.some(function (a) { return a.id === ui.agent; }))) ui.agent = list[0].id;
    let html = '<div class="card no-print"><div class="row">' + monthNavHtml('ag-month');
    if (list.length) {
      html += '<label>Agent<select id="ag-sheet">' + list.map(function (a) { return '<option' + (a.id === ui.agent ? ' selected' : '') + '>' + esc(a.id) + '</option>'; }).join('') + '</select></label>' +
        '<button class="btn sec" data-act="agent-print">📄 Imprimer / PDF</button>' +
        '<button class="btn sec" data-act="agent-ics">📅 Calendrier du mois (.ics)</button>' +
        '<button class="btn sec" data-act="agent-ics-all">📅 Tous les mois générés (.ics)</button>';
    }
    html += '</div></div>';
    if (!mm) html += '<p class="muted">Aucun planning pour ce mois. Générez-le d\'abord dans l\'onglet Planning équipe.</p>';
    else if (list.length) html += agentSheetHtml(mm);
    el.innerHTML = html;
    const m = $('#ag-month'); if (m) m.onchange = function () { if (m.value) { ui.month = m.value; renderAgent(); } };
    const ag = $('#ag-sheet'); if (ag) ag.onchange = function () { ui.agent = ag.value; renderAgent(); };
  }
  function agentSheetHtml(mm) {
    const lines = agentLines(ui.agent, mm.days);
    let work = 0, hours = 0;
    lines.forEach(function (l) { if (l.as) { work++; hours += P.parseRange(l.as.range).dur / 60; } });
    let h = '<div class="card agent-card">' +
      '<h2 class="agent-title">' + esc(ui.agent) + ' — ' + monthLabel(ui.month) + '</h2>' +
      '<p class="muted">' + work + ' vacation(s), ' + num(hours) + ' h' + (lines.length > work ? ', ' + (lines.length - work) + ' jour(s) d\'absence' : '') + '. Le fichier .ics s\'importe dans le calendrier du téléphone (iPhone : ouvrir le fichier ; Google Agenda : Paramètres › Importer).</p>' + leaveLine(ui.agent, +ui.month.slice(0, 4));
    if (!lines.length) return h + '<p class="muted">Aucune vacation ce mois-ci.</p></div>';
    h += '<table class="list agent-list"><thead><tr><th>Date</th><th>Vacation</th><th>Horaires</th><th>Nuit</th></tr></thead><tbody>';
    lines.forEach(function (l) {
      const day = DOW_LONG[P.dow(l.date)] + ' ' + (+l.date.slice(8)) + ' ' + MONTHS_FR[+l.date.slice(5, 7) - 1].toLowerCase();
      if (l.abs) { h += '<tr class="abs"><td>' + day + '</td><td colspan="3">' + esc(l.abs) + '</td></tr>'; return; }
      const sym = (l.as.n1 ? ICON_N1 + ' N1' : '') + (l.as.meal ? ICON_MEAL + ' repas' : '');
      h += '<tr class="k-' + l.as.kind + '"><td>' + day + '</td><td><b>' + esc(cdtSlot(l.as.slot)) + '</b></td><td>' + P.fmtRange(l.as.range) + '</td><td class="agent-sym">' + sym + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  function printAgent() {
    const old = document.title;
    document.title = 'Planning ' + ui.agent + ' ' + monthLabel(ui.month);
    document.body.classList.add('print-agent');
    const restore = function () { document.title = old; document.body.classList.remove('print-agent'); window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
  }
  function icsDate(k, min) { // heure locale « flottante » : le calendrier l'affiche à l'heure de l'appareil
    const day = P.addDays(k, Math.floor(min / 1440)), m = min % 1440;
    return day.replace(/-/g, '') + 'T' + String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0') + '00';
  }
  function icsText(t) { return String(t).replace(/\\/g, '\\\\').replace(/[,;]/g, function (c) { return '\\' + c; }).replace(/\n/g, '\\n'); }
  function exportIcs(all) {
    const months = all ? sortedMonths() : [ui.month];
    const id = ui.agent, stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    const ev = [];
    months.forEach(function (m) {
      agentLines(id, state.months[m].days).forEach(function (l) {
        const uid = 'tds-' + id + '-' + l.date + '@planning-tds';
        if (l.abs) {
          ev.push(['BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp, 'DTSTART;VALUE=DATE:' + l.date.replace(/-/g, ''), 'DTEND;VALUE=DATE:' + P.addDays(l.date, 1).replace(/-/g, ''),
            'SUMMARY:' + icsText(l.abs), 'TRANSP:TRANSPARENT', 'END:VEVENT']);
          return;
        }
        const r = P.parseRange(l.as.range);
        const extra = (l.as.n1 ? ' · N1' : '') + (l.as.meal ? ' · repas' : '');
        ev.push(['BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp, 'DTSTART:' + icsDate(l.date, r.start), 'DTEND:' + icsDate(l.date, r.end),
          'SUMMARY:' + icsText(cdtSlot(l.as.slot) + extra), 'DESCRIPTION:' + icsText('Vacation ' + l.as.slot + ' (' + P.fmtRange(l.as.range) + ')' + extra), 'END:VEVENT']);
      });
    });
    if (!ev.length) { toast('Aucune vacation à exporter pour ' + id + '.'); return; }
    const head = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Planning TDS//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:' + icsText('Planning TDS ' + id)];
    const body = head.concat([].concat.apply([], ev), ['END:VCALENDAR']).join('\r\n') + '\r\n';
    download('planning-' + id + '-' + (all ? 'tous-les-mois' : ui.month) + '.ics', body, 'text/calendar;charset=utf-8');
    toast(ev.length + ' événement(s) exporté(s) pour ' + id + '. Réimporter le fichier met à jour les vacations déjà présentes.');
  }
  function swapHtml(mm) {
    const active = mm.days.filter(function (d) { return d.role !== 'OFF' && Object.keys(d.assign).length > (d.role === 'J0' ? 0 : 1); });
    if (!active.length) return '';
    return '<div class="card"><h2 style="margin-top:0">Échanger deux agents</h2><div class="row">' +
      '<label>Jour<select id="sw-day">' + active.map(function (d) { return '<option value="' + d.date + '">' + DOW[P.dow(d.date)] + ' ' + d.date.slice(8) + ' · ' + d.role + '</option>'; }).join('') + '</select></label>' +
      '<label>Agent A<select id="sw-a"></select></label><label>Agent B<select id="sw-b"></select></label>' +
      '<button class="btn" data-act="swap">Échanger</button><button class="btn sec" data-act="unlock">Déverrouiller A et B</button></div>' +
      '<div id="sw-suggest"></div>' +
      '<p class="muted">Un échange fige tout le mois ❄ : les plannings individuels déjà diffusés ne bougent plus, même si vous régénérez le mois. Une absence posée après coup ne recalcule que sa journée (bandeau « Demandes posées après coup »). Les vacations des deux agents sont en plus verrouillées 🔒 : si vous dégelez le mois, l\'échange est conservé et le reste est recalculé autour. La vacation complète change d\'agent (N1 🌙 et repas 🍽️ compris).</p><p class="muted"><b>Demandes :</b> cliquez sur la case d\'un agent pour poser une demande ce jour-là (congé, récup, formation, souhait, créneau imposé…) ou supprimer celle qui y est.</p><p class="muted"><b>Plus rapide :</b> dans le tableau, faites glisser la case d\'un agent sur celle d\'un autre agent du même jour (J1, J2 ou J3), puis confirmez.</p><p class="muted"><b>J0 :</b> faites glisser le J0 sur la case d\'un collègue le même jour (il prend le J0), ou sur un autre J0 du mois (les deux agents échangent leurs dates). Dans cette carte, choisissez le jour du J0 : les deux possibilités sont proposées pour l\'agent B.</p></div>';
  }
  function fillSwap() {
    const mm = state.months[ui.month]; const sel = $('#sw-day'); if (!mm || !sel) return;
    const d = mm.days.find(function (x) { return x.date === sel.value; });
    if (d.role === 'J0') {
      $('#sw-a').innerHTML = '<option>' + esc(P.j0Holder(d)) + '</option>';
      $('#sw-b').innerHTML = j0Options(d).map(function (o) { return '<option value="' + esc(o.key) + '">' + esc(o.b) + (o.date2 ? ' · J0 du ' + fmtDay(o.date2) : '') + '</option>'; }).join('');
      suggestSwaps(); return;
    }
    const opts = Object.keys(d.assign).map(function (id) { return '<option>' + esc(id) + '</option>'; }).join('');
    $('#sw-a').innerHTML = opts; $('#sw-b').innerHTML = opts;
    if ($('#sw-b').options.length > 1) $('#sw-b').selectedIndex = 1;
    suggestSwaps();
  }
  // Suggestions : avec qui l'agent A peut échanger ce jour-là en déséquilibrant le moins les compteurs (compteurs cumulés).
  function suggestSwaps() {
    const box = $('#sw-suggest'), mm = state.months[ui.month]; if (!box || !mm) return;
    const d = mm.days.find(function (x) { return x.date === $('#sw-day').value; }), a = $('#sw-a').value;
    if (!d || !d.assign[a]) { box.innerHTML = ''; return; }
    if (d.role === 'J0') { suggestJ0(box, d, a); return; }
    const counters = statsFor(ui.month).after;
    const list = Object.keys(d.assign).filter(function (b) { return b !== a; }).map(function (b) { return swapInfo(d, a, b, counters); });
    list.sort(function (p, q) { return (p.cdtKo - q.cdtKo) || (p.delta - q.delta); });
    const verdict = function (o) { const v = swapVerdict(o); return '<span class="' + v[0] + '">' + v[1] + '</span>'; };
    box.innerHTML = '<p class="muted" style="margin-bottom:4px">Échanges possibles pour <b>' + esc(a) + '</b> (' + esc(slotLabel(d.assign[a])) + '), du plus équitable au moins équitable — cliquez pour choisir l\'agent B :</p><div class="sw-list">' +
      list.map(function (o) {
        return '<button class="btn sec sw-pick" data-act="sw-pick" data-b="' + esc(o.b) + '"><b>' + esc(o.b) + '</b> · ' + esc(slotLabel(o.slot)) + (o.sameHours ? ' · mêmes horaires' : '') + ' · ' + verdict(o) + '</button>';
      }).join('') + '</div>';
  }
  // Échange de a et b le jour d : mêmes horaires ? (l'échange reste permis, par exemple pour changer le chef du J1 ; Damien, 20/12/2026), rang 1 retiré à un chef de tour ?, impact sur l'équité (compteurs cumulés)
  function swapInfo(d, a, b, counters) {
    const x = d.assign[a], y = d.assign[b];
    const cdt = function (id) { return !!(d.cdt && d.cdt[id]); };
    const cdtKo = (x.rank === 1 && cdt(a) && !cdt(b)) || (y.rank === 1 && cdt(b) && !cdt(a));
    return { b: b, delta: P.swapImpact(state.cfg, counters || statsFor(ui.month).after, d, a, b), sameHours: x.range === y.range, cdtKo: cdtKo, slot: y };
  }
  function swapVerdict(o) { // [classe, texte]
    if (o.cdtKo) return ['bad', '⚠ rang 1 sans chef de tour'];
    if (o.delta < -0.5) return ['good', 'rééquilibre'];
    if (o.delta <= 0.5) return ['muted', 'neutre'];
    return [o.delta > 8 ? 'bad' : 'warn', 'déséquilibre ' + (o.delta > 8 ? 'fort' : 'léger')];
  }
  /* ---------- Échange des J0 (Damien, 19/12/2026) ----------
   * Deux façons : donner le J0 à un collègue disponible ce jour-là, ou échanger deux J0 du mois affiché. */
  function j0Ctx() { const s = P.addDays(P.monthRange(ui.month)[0], -8); return daysBefore(ui.month).filter(function (x) { return x.date >= s; }).concat(state.months[ui.month].days); }
  // Possibilités pour le J0 du jour d : { key: 'agent' ou 'agent|date2', b, date2, warns, verdict, ja, jb } (ja, jb = J0 cumulés actuels)
  function j0Options(d) {
    const a = P.j0Holder(d); if (!a) return [];
    const ctx = j0Ctx(), cnt = statsFor(ui.month).after, out = [];
    const j0n = function (id) { return cnt[id] ? cnt[id].j0 : 0; };
    const chk = function (date, id, except) { return P.j0Check(state.cfg, state.requests, ctx, date, id, except); };
    sortedAgents().forEach(function (g) {
      if (g.id === a) return;
      const c = chk(d.date, g.id); if (!c.ok) return;
      const diff = j0n(a) - j0n(g.id); // J0 de plus pour l'agent qui le donne
      out.push({ key: g.id, b: g.id, warns: c.warns, ja: j0n(a), jb: j0n(g.id), diff: diff,
        verdict: diff >= 2 ? ['good', 'rééquilibre'] : diff === 1 ? ['muted', 'neutre'] : [diff < -1 ? 'bad' : 'warn', 'déséquilibre ' + (diff < -1 ? 'fort' : 'léger')] });
    });
    out.sort(function (x, y) { return (x.warns.length - y.warns.length) || (y.diff - x.diff); });
    state.months[ui.month].days.forEach(function (d2) {
      const b = P.j0Holder(d2); if (!b || b === a || d2.date === d.date) return;
      const c1 = chk(d.date, b, d2.date), c2 = chk(d2.date, a, d.date); if (!c1.ok || !c2.ok) return;
      out.push({ key: b + '|' + d2.date, b: b, date2: d2.date, warns: c1.warns.concat(c2.warns), ja: j0n(a), jb: j0n(b), verdict: ['muted', 'neutre'] });
    });
    return out;
  }
  function suggestJ0(box, d, a) {
    const ctx = j0Ctx(), list = j0Options(d);
    const btn = function (o) {
      return '<button class="btn sec sw-pick" data-act="sw-pick" data-b="' + esc(o.key) + '"' + (o.warns.length ? ' title="' + esc(o.warns.join('\n')) + '"' : '') + '><b>' + esc(o.b) + '</b> · ' +
        (o.date2 ? 'J0 du ' + fmtDay(o.date2) : num(o.jb) + ' J0 cumulé(s)') + ' · <span class="' + o.verdict[0] + '">' + o.verdict[1] + '</span>' + (o.warns.length ? ' <span class="warn">⚠</span>' : '') + '</button>';
    };
    const give = list.filter(function (o) { return !o.date2; }), swap = list.filter(function (o) { return o.date2; });
    const no = state.cfg.agents.filter(function (g) { return !g.renfort && g.id !== a; }).map(function (g) { return [g.id, P.j0Check(state.cfg, state.requests, ctx, d.date, g.id)]; }).filter(function (x) { return !x[1].ok; });
    box.innerHTML = '<p class="muted" style="margin-bottom:4px">Donner le J0 de <b>' + esc(a) + '</b> (' + num(statsFor(ui.month).after[a].j0) + ' J0 cumulé(s)) à :</p><div class="sw-list">' + (give.map(btn).join('') || '<span class="muted">aucun agent disponible</span>') + '</div>' +
      (swap.length ? '<p class="muted" style="margin-bottom:4px">Ou échanger avec un autre J0 du mois :</p><div class="sw-list">' + swap.map(btn).join('') + '</div>' : '') +
      (no.length ? '<p class="muted">Indisponible(s) ce jour-là : ' + no.map(function (x) { return esc(x[0] + ' (' + x[1].reason + ')'); }).join(', ') + '.</p>' : '');
  }
  function dropJ0(d, b, date2) {
    const a = P.j0Holder(d), key = b + (date2 ? '|' + date2 : ''), o = j0Options(d).find(function (x) { return x.key === key; });
    if (!o) return;
    const msg = (o.date2
      ? 'Échanger les J0 de ' + a + ' et ' + b + ' ?\n\n' + a + ' prend le J0 du ' + fmtDay(o.date2) + '\n' + b + ' prend le J0 du ' + fmtDay(d.date) + '\n\nÉquité : neutre (même nombre de J0)'
      : 'Donner le J0 du ' + fmtDay(d.date) + ' à ' + b + ' ?\n\nJ0 cumulés : ' + a + ' ' + num(o.ja) + ' → ' + num(o.ja - 1) + ', ' + b + ' ' + num(o.jb) + ' → ' + num(o.jb + 1) + '\nÉquité : ' + o.verdict[1]) +
      (o.warns.length ? '\n\n⚠ ' + o.warns.join('\n⚠ ') : '') +
      '\n\nLe mois sera figé ❄ et le J0 verrouillé 🔒 (bouton « Annuler » pour revenir en arrière).';
    if (confirm(msg)) doSwap(false, { date: d.date, a: a, b: b, date2: date2 });
  }
  // Glisser-déposer dans la grille du Planning équipe : « date|agent » de la case source et de la case cible
  function dropSwap(src, dst) {
    const ps = src.split('|'), pd = dst.split('|');
    const mm = state.months[ui.month], d = mm && mm.days.find(function (x) { return x.date === ps[0]; });
    if (d && d.role === 'J0') { dropJ0(d, pd[1], pd[0] !== ps[0] ? pd[0] : undefined); return; }
    if (ps[0] !== pd[0] || ps[1] === pd[1]) return;
    if (!d || !d.assign[ps[1]] || !d.assign[pd[1]]) return;
    const a = ps[1], b = pd[1], x = d.assign[a], y = d.assign[b], o = swapInfo(d, a, b);
    const line = function (id, as) { return id + ' prend ' + slotLabel(as) + ' (' + P.fmtRange(as.range) + ')'; };
    const msg = 'Échanger les vacations du ' + fmtDay(d.date) + ' ?\n\n' + line(a, y) + '\n' + line(b, x) +
      (o.sameHours ? '\n(mêmes horaires : seul le rang' + (!!x.n1 !== !!y.n1 || !!x.meal !== !!y.meal ? ', la N1 ou le repas' : '') + ' change)' : '') +
      (!o.cdtKo && (x.rank === 1 || y.rank === 1) ? '\n\nChef de tour du ' + d.role + ' : ' + (x.rank === 1 ? b + ' à la place de ' + a : a + ' à la place de ' + b) : '') + '\n\nÉquité : ' + swapVerdict(o)[1] +
      (o.cdtKo ? '\nLe rang 1 ne serait plus tenu par un chef de tour.' : '') +
      '\n\nLe mois sera figé ❄ et les deux vacations verrouillées 🔒 (bouton « Annuler » pour revenir en arrière).';
    if (confirm(msg)) doSwap(false, { date: d.date, a: a, b: b });
  }
  let dragSrc = null;
  const DD_CLASSES = ['dd-src', 'dd-ok', 'dd-over'];
  function ddClear(c, keep) { DD_CLASSES.forEach(function (k) { if (k !== keep) c.classList.toggle(k, false); }); }
  function ddKey(td) { return td.dataset.dd || td.dataset.cell.split('|').slice(0, 2).join('|'); } // « date|agent » d'une case
  function ddEnd() {
    dragSrc = null;
    $$('#tab-planning td.dd-src, #tab-planning td.dd-ok, #tab-planning td.dd-over').forEach(function (c) { ddClear(c); });
  }
  document.addEventListener('dragstart', function (e) {
    const td = e.target.closest && e.target.closest('#tab-planning td[data-dd]'); if (!td) return;
    dragSrc = td.dataset.dd;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', dragSrc); } catch (x) { /* ignore */ }
    td.classList.add('dd-src');
    const date = dragSrc.split('|')[0];
    const day = state.months[ui.month].days.find(function (x) { return x.date === date; });
    if (day && day.role === 'J0') { // cibles : collègues disponibles ce jour-là, autres J0 du mois échangeables
      const ok = {}; j0Options(day).forEach(function (o) { ok[(o.date2 || date) + '|' + o.b] = true; });
      $$('#tab-planning td[data-cell]').forEach(function (c) { if (ok[ddKey(c)]) c.classList.add('dd-ok'); });
      return;
    }
    $$('#tab-planning td[data-dd]').forEach(function (c) { if (c !== td && c.dataset.dd.split('|')[0] === date) c.classList.add('dd-ok'); });
  });
  document.addEventListener('dragover', function (e) {
    const td = dragSrc && e.target.closest && e.target.closest('#tab-planning td.dd-ok'); if (!td) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    $$('#tab-planning td.dd-over').forEach(function (c) { if (c !== td) c.classList.toggle('dd-over', false); });
    td.classList.add('dd-over');
  });
  document.addEventListener('drop', function (e) {
    const td = dragSrc && e.target.closest && e.target.closest('#tab-planning td.dd-ok'); if (!td) return;
    e.preventDefault();
    const src = dragSrc; ddEnd(); dropSwap(src, ddKey(td));
  });
  document.addEventListener('dragend', ddEnd);

  /* ---------- Demandes depuis la grille du Planning équipe (Damien, 01/12/2026) ----------
   * Clic sur la case d'un agent un jour de cycle : petit menu avec les demandes déjà posées ce jour-là (suppression)
   * et l'ajout d'une demande (type, valeur, jusqu'au, note). Même traitement que dans l'onglet Demandes. */
  const CR_TYPES = ['CF', 'CYC', 'EXC', 'RS', 'RMT', 'RPT', 'FORM', 'AM', 'ABS', 'VEUT', 'EVITE', 'FIXE', 'CDT'];
  const CR_PUBLISHED = ['CF', 'CYC', 'EXC', 'RS', 'RMT', 'RPT', 'FORM', 'AM', 'ABS']; // mois publié : absences seulement
  const CR_LABEL = { CF: 'Congé fractionné (CF)', CYC: 'Congé cycle (Cyc)', EXC: 'Congé exceptionnel (Exc)', RS: 'Récup RS', RMT: 'Récup RMT', RPT: 'Récup RPT', REC: 'Récup', FORM: 'Formation', ABS: 'Autre absence', AM: 'Arrêt maladie',
    VEUT: 'Souhaite', EVITE: 'Évite', FIXE: 'Créneau imposé', CDT: 'Chef de tour', RENFORT: 'Renfort disponible', C: 'Congé' };
  let cr = null; // case ouverte : { date, id, role, n }
  function crPop() {
    let p = $('#cell-req');
    if (!p) { p = document.createElement('div'); p.id = 'cell-req'; p.className = 'cellreq'; p.hidden = true; document.body.appendChild(p); }
    return p;
  }
  function crClose() { cr = null; const p = $('#cell-req'); if (p) p.hidden = true; }
  function cellRequests(id, date) { // demandes de l'agent qui couvrent ce jour (congé cycle : tout le cycle)
    return state.requests.map(function (r, i) { return i; }).filter(function (i) {
      const r = state.requests[i]; if (r.agent !== id) return false;
      const sp = P.requestSpan(state.cfg, r);
      return sp && sp.from <= date && sp.to >= date;
    });
  }
  function reqSummary(r) {
    const sp = P.requestSpan(state.cfg, r) || { from: r.from, to: r.to };
    const v = r.value ? ' ' + (PREF_TXT[r.value] || r.value) : '';
    return (CR_LABEL[r.type] || r.type) + v + (sp.from !== sp.to ? ' du ' + fmtDay(sp.from) + ' au ' + fmtDay(sp.to) : ' le ' + fmtDay(sp.from)) + (r.note ? ' — ' + r.note : '');
  }
  function crValueHtml(type) {
    if (type === 'VEUT' || type === 'EVITE') {
      return '<label>Quoi<select id="cr-val">' + ['nuit', 'soiree', 'tot', 'tard'].concat(cr.role === 'J0' || P.periodOf(state.cfg, cr.date) === 'option' ? ['j0'] : []).map(function (v) { return '<option value="' + v + '">' + PREF_TXT[v] + '</option>'; }).join('') + '</select></label>';
    }
    if (type === 'FIXE') {
      const opts = cr.role === 'J0' ? ['J0'] : Array.from({ length: Math.max(cr.n, 1) }, function (x, i) { return cr.role + '-' + (i + 1); });
      return '<label>Créneau<select id="cr-val">' + opts.map(function (v) { return '<option>' + v + '</option>'; }).join('') + '</select></label>';
    }
    if (type === 'FORM') return '<label>Code formation<input id="cr-val" size="8" placeholder="ex. GB"></label>';
    return '';
  }
  function crFill() {
    const p = crPop(), a = state.cfg.agents.find(function (x) { return x.id === cr.id; }) || {};
    const pub = isPublished(ui.month);
    const types = pub ? CR_PUBLISHED.slice() : (a.renfort ? ['RENFORT'] : []).concat(CR_TYPES.filter(function (t) { return t !== 'CDT' || !a.cdt; }));
    const ex = cellRequests(cr.id, cr.date);
    const type = cr.type && types.indexOf(cr.type) >= 0 ? cr.type : types[0];
    p.innerHTML = '<div class="cr-head"><b>' + esc(cr.id) + '</b> · ' + fmtDay(cr.date) + ' <span class="muted">(' + cr.role + ')</span><button class="x" data-act="cr-close" title="Fermer">✕</button></div>' +
      (ex.length ? '<div class="cr-ex">' + ex.map(function (i) {
        return '<div>' + esc(reqSummary(state.requests[i])) + ' <button class="x" data-act="cr-del" data-i="' + i + '" title="Supprimer cette demande">✕</button></div>';
      }).join('') + '</div>' : '') +
      '<div class="row"><label>Nouvelle demande<select id="cr-type">' + types.map(function (t) { return '<option value="' + t + '"' + (t === type ? ' selected' : '') + '>' + CR_LABEL[t] + '</option>'; }).join('') + '</select></label>' +
      crValueHtml(type) +
      (type === 'CYC' ? '<span class="muted cr-hint">couvre les 6 jours du cycle</span>' : '<label>Jusqu\'au (inclus)<input type="date" id="cr-to" min="' + cr.date + '" value="' + cr.date + '"></label>') +
      '<label>Note<input id="cr-note" size="12"></label>' +
      '<button class="btn" data-act="cr-add">Ajouter</button></div>' +
      (pub ? '<p class="muted cr-hint">TDS publié : seules les absences peuvent être posées ici (quotas alpha / bêta contrôlés) ; les vacations modifiées s\'afficheront.</p>' : '');
    $('#cr-type').onchange = function (e) { cr.type = e.target.value; crFill(); };
  }
  function crOpen(td) {
    const f = td.dataset.cell.split('|');
    cr = { date: f[0], id: f[1], role: f[2], n: +f[3] || 1 };
    const p = crPop(); crFill(); p.hidden = false;
    const rc = td.getBoundingClientRect(), vw = document.documentElement.clientWidth, w = p.offsetWidth, h = p.offsetHeight;
    let left = rc.left, top = rc.bottom + 4;
    if (left + w > vw - 8) left = Math.max(8, vw - 8 - w);
    if (top + h > window.innerHeight - 8 && rc.top - h - 4 > 8) top = rc.top - h - 4;
    p.style.left = (left + window.scrollX) + 'px'; p.style.top = (top + window.scrollY) + 'px';
    const s = $('#cr-type'); if (s) s.focus();
  }
  function crAdd() {
    if (!cr) return;
    const type = $('#cr-type').value, vEl = $('#cr-val'), toEl = $('#cr-to');
    const value = vEl ? vEl.value.trim() : '';
    let to = toEl && toEl.value ? toEl.value : cr.date; if (to < cr.date) to = cr.date;
    if (type === 'FORM' && !value) { toast('Indiquez le code de la formation (ex. GB).'); if (vEl) vEl.focus(); return; }
    pushUndo('ajout d\'une demande de ' + cr.id);
    const r = { agent: cr.id, from: cr.date, to: to, type: type, value: value, note: $('#cr-note').value.trim(), ts: nextTs(), sent: '' };
    state.requests.push(r);
    requestChanged([r]);
    const bad = requestChecks()[state.requests.length - 1], mm = state.months[ui.month];
    if (mm && mm.published && DAY_TYPES.indexOf(type) >= 0) {
      // TDS publié : congé / récup refusés si le quota alpha / bêta ou l'effectif ne le permet pas (sauf confirmation) ;
      // un arrêt maladie est toujours posé (imprévu), avec les éventuels problèmes dans la fenêtre
      if (bad && (bad.length || bad.leave) && type !== 'AM' && !confirm('⚠ Cette demande pose problème :\n\n' + bad.map(function (b) { return fmtDay(b.date) + ' (' + b.role + ') : ' + b.problems.join(', '); }).concat(bad.leave ? [bad.leave] : []).join('\n') +
        '\n\nLe TDS est publié. Poser quand même cette demande ?')) {
        undo(); crClose(); toast('Demande non posée.'); return;
      }
      crClose();
      updatePendingDays({ noUndo: true, title: 'Demande posée : ' + r.agent + ', ' + reqSummary(r), warn: bad && bad.length ? bad : null });
      return;
    }
    save(); crClose(); keepScroll(renderPlanning);
    toast(bad && bad.length ? '⚠ ' + r.agent + ' absent : ' + fmtDay(bad[0].date) + ' (' + bad[0].role + ') ' + bad[0].problems.join(', ') + (bad.length > 1 ? ' — et ' + (bad.length - 1) + ' autre(s) jour(s).' : '.') + (bad.leave ? ' ⚠ ' + bad.leave + '.' : '')
      : bad && bad.leave ? '⚠ Demande ajoutée, mais ' + bad.leave + ' (' + r.agent + ').'
      : 'Demande ajoutée : ' + r.agent + ', ' + reqSummary(r) + (mm && mm.pending ? '. Cliquez sur « Mettre à jour ces journées » pour l\'appliquer.' : mm && mm.stale ? '. Mois à régénérer.' : '.'));
  }
  function crDel(i) {
    const r = state.requests[i]; if (!r) return;
    const sp = P.requestSpan(state.cfg, r);
    if (sp && sp.from !== sp.to && !confirm('Supprimer la demande de ' + r.agent + ' : ' + reqSummary(r) + ' ?')) return;
    pushUndo('suppression d\'une demande de ' + r.agent);
    requestChanged([r]); state.requests.splice(i, 1);
    if (isPublished(ui.month) && pendingMonths().length) { crClose(); updatePendingDays({ noUndo: true, title: 'Demande supprimée : ' + r.agent + ', ' + reqSummary(r) }); return; }
    save(); crClose(); keepScroll(renderPlanning);
    toast('Demande supprimée : ' + r.agent + ', ' + reqSummary(r) + '.');
  }
  document.addEventListener('click', function (e) {
    const p = $('#cell-req');
    if (p && !p.hidden && !p.contains(e.target) && !e.target.closest('td[data-cell]')) crClose();
    const td = e.target.closest('#tab-planning td[data-cell]'); if (!td || e.target.closest('a,button,input')) return;
    crOpen(td);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('#modal') && !$('#modal').hidden) { closeModal(); return; }
    if (!cr) return;
    if (e.key === 'Escape') crClose();
    else if (e.key === 'Enter' && e.target.closest && e.target.closest('#cell-req') && e.target.tagName !== 'BUTTON') { e.preventDefault(); crAdd(); }
  });

  /* ---------- Fenêtre (pop-up) : changements de vacations à communiquer ---------- */
  function showModal(title, html) {
    let m = $('#modal');
    if (!m) { m = document.createElement('div'); m.id = 'modal'; m.className = 'modal-bg'; document.body.appendChild(m); }
    m.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><h2>' + esc(title) + '</h2>' + html +
      '<div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="modal-close">OK</button></div></div>';
    m.hidden = false;
    const b = $('#modal [data-act="modal-close"]'); if (b) b.focus();
  }
  function closeModal() { const m = $('#modal'); if (m) m.hidden = true; modalOk = null; }
  // Fenêtre de confirmation : case à cocher (check) obligatoire avant le bouton rouge (okLabel) ; « Annuler » par défaut
  let modalOk = null;
  function confirmModal(title, html, check, okLabel, onOk) {
    showModal(title, html + '<label class="chk-line"><input type="checkbox" id="modal-chk"> ' + esc(check) + '</label>');
    $('#modal .row').innerHTML = '<button class="btn sec" data-act="modal-close">Annuler</button><button class="btn danger" data-act="modal-ok" disabled>' + esc(okLabel) + '</button>';
    modalOk = onOk;
    $('#modal-chk').onchange = function (e) { $('#modal [data-act="modal-ok"]').disabled = !e.target.checked; };
    $('#modal [data-act="modal-close"]').focus();
  }
  function changesHtml(log) {
    return log.map(function (c) {
      return '<div class="chg"><b>' + esc(fmtDayLong(c.date)) + ' (' + esc(c.role) + ')</b><ul>' + c.items.map(function (it) {
        return '<li><b>' + esc(it.id) + '</b> : ' + esc(changeText(it.before)) + ' → <b>' + esc(changeText(it.after)) + '</b>' + (hoursMoved(it) ? ' <span class="deg">(horaires modifiés)</span>' : '') + '</li>';
      }).join('') + '</ul></div>';
    }).join('');
  }
  function fmtDate(k) { return k.slice(8, 10) + '/' + k.slice(5, 7) + '/' + k.slice(0, 4); }
  /* ---------- TDS publié (Damien, 03/12/2026) : le mois affiché est figé en entier ; on peut encore échanger des
   * vacations d'un même jour et poser congé, récup ou arrêt maladie (contrôle alpha / bêta) ; les vacations des
   * autres agents qui changent ce jour-là s'affichent dans une fenêtre. ---------- */
  function isPublished(m) { return !!(state.months[m] && state.months[m].published); }
  function publishMonth() {
    const mm = state.months[ui.month]; if (!mm) return;
    const label = monthLabel(ui.month).toLowerCase();
    if (!confirm('Publier le TDS de ' + label + ' ?\n\nToutes les journées du mois seront figées ❄ : une régénération ne les modifie plus.\n\n' +
      'Vous pourrez encore échanger des vacations entre deux agents d\'un même jour, et poser un congé, une récup ou un arrêt maladie en cliquant sur une case (contrôle des quotas alpha / bêta). Les changements de vacations des autres agents ce jour-là s\'afficheront dans une fenêtre.')) return;
    pushUndo('publication du TDS de ' + label);
    let n = 0;
    mm.days.forEach(function (d) { if (d.role !== 'OFF' && !d.frozen) { d.frozen = true; n++; } });
    mm.published = P.toKey(new Date());
    state.genSinceBackup = true;
    save(); keepScroll(renderPlanning);
    toast('TDS de ' + label + ' publié' + (n ? ' : ' + n + ' journée(s) figée(s).' : '.'));
  }
  function unpublishMonth() {
    const mm = state.months[ui.month]; if (!mm) return;
    if (!confirm('Annuler la publication du TDS de ' + monthLabel(ui.month).toLowerCase() + ' ?\n\nLes journées restent figées ❄ ; utilisez « Tout dégeler » pour pouvoir le régénérer librement.')) return;
    pushUndo('annulation de la publication');
    delete mm.published;
    save(); keepScroll(renderPlanning);
    toast('Publication annulée.');
  }
  function bindPlanning() {
    const m = $('#pl-month'); if (m) m.onchange = function () { if (m.value) { ui.month = m.value; renderPlanning(); } };
    const sw = $('#sw-day'); if (sw) { sw.onchange = fillSwap; fillSwap(); $('#sw-a').onchange = suggestSwaps; }
  }
  // Génère (ou régénère) un mois ; renvoie le nombre de journées figées conservées.
  function generateFor(month) {
    const prev = {};
    if (state.months[month]) state.months[month].days.forEach(function (d) { prev[d.date] = d; });
    const before = sortedMonths().filter(function (m) { return m < month; });
    const res = P.generateMonth(state.cfg, state.requests, countersBefore(month), month, prev, daysBefore(month).filter(function (x) { return x.date >= P.addDays(P.monthRange(month)[0], -P.HISTORY_DAYS); }));
    if (before.length) {
      const last = before[before.length - 1];
      const exp = P.toKey(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 2, 1))).slice(0, 7);
      if (last !== exp) res.warnings.push('Le mois ' + exp + ' n\'est pas généré : l\'équité ne le prend pas en compte.');
    }
    state.months[month] = { days: res.days, warnings: res.warnings, generatedAt: res.generatedAt };
    sortedMonths().forEach(function (m) { if (m > month) state.months[m].stale = 'le planning de ' + monthLabel(month).toLowerCase() + ' a changé'; });
    state.genSinceBackup = true;
    return res.days.filter(function (d) { return d.frozen; }).length;
  }
  function generate() {
    if (ui.month < FIRST_MONTH) { toast('Le planning commence en janvier 2027.'); return; }
    if (isPublished(ui.month) && !confirm('Le TDS de ' + monthLabel(ui.month).toLowerCase() + ' est publié. Régénérer quand même ? (les journées figées ❄ sont conservées)')) return;
    pushUndo((state.months[ui.month] ? 'régénération de ' : 'génération de ') + monthLabel(ui.month).toLowerCase());
    try {
      const nFrozen = generateFor(ui.month);
      save(); renderPlanning(); toast('Planning de ' + ui.month + ' généré' + (nFrozen ? ' · ' + nFrozen + ' journée(s) figée(s) conservée(s).' : '.'));
    } catch (e) { toast('Erreur : ' + e.message); }
  }
  // Efface le planning du mois affiché (vacations, journées figées, échanges) ; les demandes sont conservées.
  function clearMonth() {
    const mm = state.months[ui.month]; if (!mm) return;
    const label = monthLabel(ui.month).toLowerCase();
    const nFrozen = mm.days.filter(function (d) { return d.frozen; }).length;
    const nLocked = mm.days.filter(function (d) { return Object.keys(d.lockedAgents || {}).length || d.locked; }).length;
    const later = sortedMonths().filter(function (m) { return m > ui.month; });
    const nReq = state.requests.filter(function (r) { const sp = P.requestSpan(state.cfg, r); const rg = P.monthRange(ui.month); return sp && sp.from <= rg[1] && sp.to >= rg[0]; }).length;
    // Confirmation en deux temps (Damien, 03/12/2026) : case à cocher, puis bouton rouge ; « Annuler » a le focus, Échap annule
    const month = ui.month;
    confirmModal('🗑 Effacer le TDS de ' + label + ' ?',
      (mm.published ? '<p class="bad"><b>⚠ Ce TDS est PUBLIÉ.</b></p>' : '') +
      '<p><b>Seront supprimés :</b> vacations, N1, repas, J0' + (nFrozen ? ', ' + nFrozen + ' journée(s) figée(s)' : '') + (nLocked ? ', les échanges de ' + nLocked + ' journée(s)' : '') + (mm.published ? ', la publication' : '') + '.</p>' +
      '<p><b>Conservées :</b> vos demandes (' + nReq + ' sur ce mois : congés, récups, formations, souhaits, créneaux imposés…) et les paramètres. Le mois repasse en aperçu, prêt à être régénéré.</p>' +
      (later.length ? '<p>Les mois suivants (' + esc(later.map(monthLabel).join(', ').toLowerCase()) + ') seront à régénérer.</p>' : '') +
      '<p class="muted">Astuce : exportez une sauvegarde avant ; le bouton « Annuler » en haut permet aussi de revenir en arrière.</p>',
      'Je confirme vouloir effacer le TDS de ' + label, 'Effacer le TDS',
      function () { doClearMonth(month, label, later); });
  }
  function doClearMonth(month, label, later) {
    if (!state.months[month]) return;
    ui.month = month;
    pushUndo('effacement de ' + label);
    delete state.months[ui.month];
    state.changeLog = (state.changeLog || []).filter(function (c) { return c.date.slice(0, 7) !== ui.month; }); // changements à communiquer devenus sans objet
    later.forEach(function (m) { state.months[m].stale = 'le planning de ' + label + ' a été effacé'; });
    state.genSinceBackup = true;
    save(); renderPlanning(); toast('TDS de ' + label + ' effacé : vos demandes sont conservées (aperçu).');
  }
  // Régénère, dans l'ordre, tous les mois à partir du premier mois à régénérer.
  function regenStale() {
    const st = staleMonths(); if (!st.length) return;
    const todo = sortedMonths().filter(function (m) { return m >= st[0]; });
    pushUndo('régénération de ' + todo.length + ' mois');
    try {
      todo.forEach(function (m) { generateFor(m); });
      save(); render(); toast(todo.length + ' mois régénéré(s) dans l\'ordre : ' + todo.map(monthLabel).join(', ') + '.');
    } catch (e) { save(); render(); toast('Erreur : ' + e.message); }
  }
  function doSwap(unlock, opt) { // opt = { date, a, b } (glisser-déposer), sinon la carte « Échanger deux agents »
    const mm = state.months[ui.month], date = opt ? opt.date : $('#sw-day').value;
    const d = mm.days.find(function (x) { return x.date === date; });
    try {
      const j0 = d.role === 'J0', bv = opt ? [opt.b, opt.date2] : $('#sw-b').value.split('|');
      const a = opt ? opt.a : $('#sw-a').value, b = unlock && j0 ? a : bv[0], date2 = j0 ? bv[1] : undefined;
      if (!unlock && j0 && !j0Options(d).some(function (o) { return o.b === b && o.date2 === date2; })) { toast('Échange de J0 impossible : choisissez un agent disponible.'); return; }
      if (!unlock && a === b) { toast('Choisissez deux agents différents.'); return; }
      pushUndo(j0 ? (unlock ? 'déverrouillage du J0 de ' + a : 'échange de J0 ' + a + ' ↔ ' + b) + ' le ' + fmtDay(d.date) : (unlock ? 'déverrouillage ' : 'échange ') + a + (unlock ? ' et ' : ' ↔ ') + b + ' le ' + fmtDay(d.date));
      if (unlock) {
        if (d.locked) { d.lockedAgents = Object.keys(d.assign).reduce(function (o, id) { o[id] = true; return o; }, {}); d.locked = false; }
        if (d.lockedAgents) { delete d.lockedAgents[a]; delete d.lockedAgents[b]; }
        toast(j0 ? 'J0 de ' + a + ' déverrouillé.' : 'Vacations de ' + a + ' et ' + b + ' déverrouillées.');
      } else {
        if (a === b) { toast('Choisissez deux agents différents.'); return; }
        if (j0) P.changeJ0(state.cfg, state.requests, j0Ctx(), d.date, b, date2); else P.swapAgents(d, a, b);
        // Un échange fige tout le mois : une régénération ne touche plus aucun planning individuel
        let nf = 0;
        mm.days.forEach(function (x) { if (x.role !== 'OFF' && !x.frozen) { x.frozen = true; nf++; } });
        toast((j0 ? (date2 ? 'J0 échangés : ' + a + ' le ' + fmtDay(date2) + ', ' + b + ' le ' + fmtDay(d.date) + '.' : 'J0 du ' + fmtDay(d.date) + ' : ' + a + ' → ' + b + '.') : 'Échange effectué : ' + a + ' ↔ ' + b + '.') + (nf ? ' Le mois est figé ❄ : une régénération ne modifiera plus les plannings individuels. Une absence posée après coup ne recalculera que sa journée.' : ''));
      }
      sortedMonths().forEach(function (m) { if (m > ui.month) state.months[m].stale = 'un échange a été fait en ' + monthLabel(ui.month).toLowerCase(); });
      state.genSinceBackup = true;
      P.checkCdt(d);
      save(); renderPlanning();
    } catch (e) { toast(e.message); }
  }
  function exportRows(mm) {
    const head = ['Agent'].concat(mm.days.map(function (d) { return DOW[P.dow(d.date)] + ' ' + d.date.slice(8); }));
    const rows = [head, ['Rôle'].concat(mm.days.map(function (d) { return d.role; }))];
    visibleAgents(mm).forEach(function (a) {
      rows.push([a.id].concat(mm.days.map(function (d) {
        const as = d.assign[a.id];
        return as ? slotLabel(as) + ' ' + P.fmtRange(as.range) : (d.absent[a.id] || (d.role === 'OFF' ? 'OFF' : ''));
      })));
    });
    return rows;
  }
  // PDF : impression du seul planning du mois affiché (bandeau + tableau) ; choisir « Enregistrer au format PDF »
  function printPlanning() {
    const old = document.title;
    document.title = 'Planning ' + monthLabel(ui.month);
    const restore = function () { document.title = old; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
  }
  function exportCsv() {
    const rows = exportRows(state.months[ui.month]);
    const csv = '﻿' + rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
    download('planning-' + ui.month + '.csv', csv, 'text/csv;charset=utf-8');
  }
  function exportXlsx() {
    if (!window.XLSX) { toast('Bibliothèque Excel indisponible (hors ligne ?). Utilisez l\'export CSV.'); return; }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(exportRows(state.months[ui.month])), ui.month);
    const st = statsFor(ui.month);
    const srows = [['Agent'].concat(STAT_FIELDS.map(function (f) { return f[1] + ' (cumul)'; })).concat(['Jours', 'Jours WE'])];
    ids().forEach(function (id) { const c = st.after[id]; srows.push([id].concat(STAT_FIELDS.map(function (f) { return num(c[f[0]]); })).concat([c.days, c.weDays])); });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(srows), 'Stats');
    XLSX.writeFile(wb, 'planning-' + ui.month + '.xlsx');
  }

  /* =====================================================================
   *  STATISTIQUES
   * ===================================================================== */
  function renderStats() {
    const el = $('#tab-stats'); const months = sortedMonths();
    if (!months.length) { el.innerHTML = '<p class="muted">Générez au moins un mois pour voir les statistiques.</p>'; return; }
    if (!ui.statMonth || !state.months[ui.statMonth]) ui.statMonth = months[months.length - 1];
    let h = '<div class="card"><div class="row"><label>Cumul jusqu\'à la fin de<select id="st-month">' +
      months.map(function (m) { return '<option' + (m === ui.statMonth ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select></label></div>' +
      '<p class="muted">Cumul = compteurs initiaux + tous les mois générés jusqu\'au mois choisi (pas de remise à zéro au 1er janvier). Sous chaque valeur : « ce mois » et l\'écart au taux d\'équipe rapporté aux jours travaillés (rouge = trop chargé, bleu = moins chargé). « CDT » : J1-1, J2-1, J3-1 tenus par chaque chef de tour, répartis entre chefs de tour au prorata de leurs jours travaillés en tant que chef de tour.</p></div>';
    el.innerHTML = h + '<div class="card" style="overflow:auto">' + statsTableHtml(ui.statMonth) + '</div>' + leaveTableHtml(+ui.statMonth.slice(0, 4));
    $('#st-month').onchange = function (e) { ui.statMonth = e.target.value; renderStats(); };
  }
  // Soldes de congés et de récups de l'année (Damien, 24/12/2026)
  function leaveTableHtml(year) {
    const lb = leaveFor(year);
    const cell = function (o, conge) {
      const cls = o.reste < 0 ? ' class="bad"' : '';
      const sub = conge ? (o.report ? 'report ' + num(o.report) + ' · ' : '') + 'posés ' + num(o.pose) + ' / ' + num(o.droit) +
          (o.expire > 0 ? '<br><span class="warn">dont ' + num(o.expire) + ' avant le ' + (o.limite ? frShort(o.limite) : '31/12') + '</span>' : '')
        : (o.report ? 'report ' + num(o.report) + ' · ' : '') + 'acquis ' + num(o.acquis) + ' · posées ' + num(o.pose) + (o.expire > 0 ? '<br><span class="warn">dont ' + num(o.expire) + ' avant le 31/12</span>' : '');
      return '<td' + cls + '><b>' + num(o.reste) + '</b><small>' + sub + '</small></td>';
    };
    let h = '<div class="card" style="overflow:auto"><h2 style="margin-top:0">Congés et récups ' + year + ' <small class="muted">(reste à poser, prévision au 31/12)</small></h2>' +
      '<table class="stats" style="width:100%"><thead><tr><th>Agent</th><th>CF</th><th>Congés cycle</th><th>Congés exc.</th><th>RS</th><th>RPT</th><th>RMT</th><th title="J0 crédités dans l\'année (mois générés)">J0 → récups</th></tr></thead><tbody>';
    sortedAgents().forEach(function (a) {
      const o = lb[a.id]; if (!o) return;
      const rpt = Math.ceil(2 * o.j0 / 3);
      h += '<tr><td>' + esc(a.id) + '</td>' + cell(o.CF, true) + cell(o.CYC, true) + cell(o.EXC, true) + cell(o.RS) + cell(o.RPT) + cell(o.RMT) +
        '<td>' + o.j0 + '<small>' + rpt + ' RPT, ' + (o.j0 - rpt) + ' RS</small></td></tr>';
    });
    return h + '</tbody></table><p class="muted">Reste = droits − demandes déjà saisies pour l\'année (même futures). En rouge : plus de jours posés que de droits. « Dont … avant le … » : reste de l\'année d\'avant, perdu s\'il n\'est pas posé à temps (congés : dernier dimanche des vacances d\'hiver de la dernière zone ; récups : 31/12). Droits, reports et forfaits : Paramètres › Congés et récups.</p></div>';
  }
  function leaveLine(id, year) {
    const o = leaveFor(year)[id]; if (!o) return '';
    const part = function (t) { const x = o[t]; return '<span' + (x.reste < 0 ? ' class="bad"' : '') + '>' + LEAVE_LABEL[t] + ' ' + num(x.reste) + (t === 'CF' || t === 'CYC' || t === 'EXC' ? ' / ' + num(x.droit + (x.report || 0)) : '') + (x.expire > 0 ? ' <small class="warn">(' + num(x.expire) + ' avant le ' + (x.limite ? frShort(x.limite) : '31/12') + ')</small>' : '') + '</span>'; };
    return '<p class="leave-line"><b>Reste à poser en ' + year + '</b> (prévision) : ' + ['CF', 'CYC', 'EXC', 'RS', 'RPT', 'RMT'].map(part).join(' · ') + '</p>';
  }
  // Tableau des statistiques cumulées jusqu'à la fin du mois (onglet Statistiques et impression du planning)
  function statsTableHtml(month) {
    const st = statsFor(month);
    const reg = state.cfg.agents.filter(function (a) { return !a.renfort; }).map(function (a) { return a.id; });
    const keys = STAT_ORDER.concat(['days', 'weDays']);
    const ref = P.teamRef(st.after, reg, state.cfg, COUNTER_FIELDS.map(function (f) { return f[0]; }));
    const cdtIds = reg.filter(function (id) { return st.after[id].cdtDays > 0; }); // agents ayant été chefs de tour
    const labels = STAT_FIELDS.concat([['days', 'Jours travaillés'], ['weDays', 'Jours WE/férié']]);
    let h = '<table class="stats" style="width:100%"><thead><tr><th>Agent</th>' + labels.map(function (l) { return '<th>' + l[1] + '</th>'; }).join('') + '<th>Souhaits OK / KO</th><th>Jours d\'absence</th></tr></thead><tbody>';
    sortedAgents().forEach(function (a) {
      if (a.renfort) return; // renforts hors statistiques (Damien, 24/12/2026)
      const c = st.after[a.id], b = st.before[a.id];
      h += '<tr><td>' + esc(a.id) + '</td>';
      keys.forEach(function (k) {
        let cls = '', dv = '';
        const monthV = c[k] - b[k];
        if (!a.renfort && k !== 'days' && k !== 'weDays' && (k !== 'r1' || c.cdtDays > 0)) {
          const d = P.devFrom(c, k, ref, state.cfg), thr = k === 'hours' ? 8 : 1;
          dv = (d > 0 ? '+' : '') + num(d);
          if (d >= thr) cls = 'hi'; else if (d <= -thr) cls = 'lo';
        }
        h += '<td class="' + cls + '">' + num(c[k] || 0) + '<small>ce mois ' + num(monthV || 0) + (dv ? ' · écart ' + dv : '') + '</small></td>';
      });
      h += '<td>' + c.prefOk + ' / ' + c.prefKo + '</td><td>' + c.absDays + '</td></tr>';
    });
    // Taux moyen par agent : moyenne des agents hors renforts (cumul, et « ce mois » en dessous)
    // (« CDT » : moyenne des seuls chefs de tour)
    const avg = function (k, src) { const g = k === 'r1' ? cdtIds : reg; return g.length ? g.reduce(function (s, id) { return s + (src[id][k] || 0); }, 0) / g.length : 0; };
    h += '<tr class="avg"><td><i>Taux moyen par agent</i></td>' + keys.map(function (k) {
      return '<td>' + num(avg(k, st.after)) + '<small>ce mois ' + num(avg(k, st.after) - avg(k, st.before)) + '</small></td>';
    }).join('') + '<td></td><td>' + num(avg('absDays', st.after)) + '</td></tr>';
    return h + '</tbody></table>';
  }
  // Bloc imprimé sous la grille (export PDF du planning équipe) : statistiques au dernier jour du mois
  function printStatsHtml(month) {
    const last = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
    return '<div class="print-stats"><h3>Statistiques cumulées au ' + last + '/' + month.slice(5, 7) + '/' + month.slice(0, 4) + '</h3>' +
      statsTableHtml(month) +
      '<p>Cumul depuis les compteurs initiaux (sans remise à zéro au 1er janvier). Sous chaque valeur : « ce mois » et l\'écart au taux d\'équipe rapporté aux jours travaillés (rouge = trop chargé, bleu = moins chargé).</p></div>';
  }

  /* =====================================================================
   *  DEMANDES
   * ===================================================================== */
  function renderRequests() {
    const el = $('#tab-requests');
    const agentOpts = function (sel) { return (sel && ids().indexOf(sel) < 0 ? '<option selected>' + esc(sel) + '</option>' : '') + sortedAgents().map(function (a) { return '<option' + (a.id === sel ? ' selected' : '') + '>' + esc(a.id) + '</option>'; }).join(''); };
    const typeOpts = function (sel) { return Object.keys(TYPES).map(function (t) { return '<option value="' + t + '"' + (t === sel ? ' selected' : '') + '>' + TYPES[t] + '</option>'; }).join(''); };
    let h = '<div class="card"><div class="row"><button class="btn" data-act="req-add">+ Ajouter une demande</button>' +
      '<label>Importer (CSV, XLSX)<input type="file" id="req-file" accept=".csv,.xlsx,.xls"></label>' +
      '<button class="btn sec" data-act="req-template">Télécharger le modèle CSV</button>' +
      '<button class="btn" data-act="mail-toggle">✉ Générer le mail de dépôt</button>' +
      '<button class="btn sec danger" data-act="req-clear">Tout supprimer</button></div>' +
      '<p class="muted">Absences (l\'agent ne travaille pas) : <b>congé fractionné (CF)</b> sur les jours saisis ; <b>congé cycle (Cyc)</b> : il suffit de saisir une date du cycle, le congé couvre les 6 jours du cycle (affiché « Cyc » sur J1, J2, J3 ; l\'agent ne peut pas faire le J0 du 6e jour) ; <b>récups RS, RMT, RPT</b> ; <b>formation</b> avec son code en valeur (ex. <code>GB</code>, affiché tel quel dans le planning) ; autre absence (ABS) ; <b>Souhaite / Évite</b> avec une valeur parmi <code>nuit</code>, <code>soiree</code>, <code>tot</code>, <code>tard</code>, <code>j0</code> (le souhait ou l\'évitement J0 ne compte que les jours où un J0 existe) ; <b>Créneau imposé</b> avec une valeur du type <code>J2-3</code> ou <code>J0</code> ; <b>Renfort disponible</b> pour les agents marqués « renfort » dans les paramètres : un renfort n\'est <b>jamais</b> planifié en dehors des jours saisis ici. <b>Chef de tour</b> : l\'agent est considéré CDT sur la période, en plus de la case des paramètres.</p></div>';
    h += mailPanelHtml();
    h += '<div class="card" style="overflow:auto"><table class="list"><thead><tr><th>Agent</th><th>Du</th><th>Au</th><th>Type</th><th>Valeur</th><th>Note</th><th title="Demande déjà déposée auprès de l\'administration">Déposée</th><th title="Effectif les jours de cycle couverts par la demande">Contrôle</th><th></th></tr></thead><tbody>';
    const chk = requestChecks();
    reqOrder().forEach(function (i) {
      const r = state.requests[i];
      h += '<tr data-i="' + i + '"><td><select data-f="agent">' + agentOpts(r.agent) + '</select></td>' +
        '<td><input type="date" data-f="from" min="' + FIRST_DAY + '" value="' + esc(r.from) + '"></td><td><input type="date" data-f="to" min="' + FIRST_DAY + '" value="' + esc(r.to) + '"></td>' +
        '<td><select data-f="type">' + typeOpts(r.type) + '</select></td><td><input data-f="value" list="val-list" value="' + esc(r.value) + '"></td>' +
        '<td><input data-f="note" value="' + esc(r.note) + '"></td><td style="text-align:center"><input type="checkbox" data-f="sent" title="' + (r.sent ? 'Déposée le ' + esc(r.sent) : 'Pas encore déposée') + '"' + (r.sent ? ' checked' : '') + '></td>' + checkCell(chk[i]) + '<td><button class="x" data-act="req-del" data-i="' + i + '">✕</button></td></tr>';
    });
    if (!state.requests.length) h += '<tr><td colspan="9" class="muted">Aucune demande.</td></tr>';
    el.innerHTML = h + '</tbody></table></div><datalist id="val-list">' + ['nuit', 'soiree', 'tot', 'tard', 'j0', 'J1-1', 'J2-1', 'J3-1'].map(function (v) { return '<option value="' + v + '">'; }).join('') + '</datalist>';
    $('#req-file').onchange = importRequests;
    $$('#tab-requests tbody tr[data-i]').forEach(function (tr) {
      $$('[data-f]', tr).forEach(function (inp) {
        inp.onchange = function () {
          const r = state.requests[+tr.dataset.i], old = Object.assign({}, r);
          pushUndo('modification d\'une demande de ' + r.agent);
          r[inp.dataset.f] = inp.type === 'checkbox' ? (inp.checked ? P.toKey(new Date()) : '') : inp.value;
          if ((inp.dataset.f === 'from' || inp.dataset.f === 'to') && r[inp.dataset.f] && r[inp.dataset.f] < FIRST_DAY) { r[inp.dataset.f] = FIRST_DAY; toast('Le planning commence le 1er janvier 2027 : date ramenée au 01/01/2027.'); }
          if (inp.dataset.f === 'from' && !r.to) { r.to = r.from; }
          if (REQ_NEUTRAL.indexOf(inp.dataset.f) < 0) {
            requestChanged([old, r]);
            const bad = requestChecks()[+tr.dataset.i];
            if (bad && bad.length) toast('⚠ ' + r.agent + ' absent : ' + fmtDay(bad[0].date) + ' (' + bad[0].role + ') ' + bad[0].problems.join(', ') + (bad.length > 1 ? ' — et ' + (bad.length - 1) + ' autre(s) jour(s).' : '.') + (bad.leave ? ' ⚠ ' + bad.leave + '.' : ''));
            else if (bad && bad.leave) toast('⚠ ' + r.agent + ' : ' + bad.leave + '. La demande est gardée ; vérifiez les droits dans Paramètres › Congés et récups.');
          }
          save(); if (['agent', 'from', 'to', 'type'].indexOf(inp.dataset.f) >= 0) renderRequests();
        };
      });
    });
  }
  /* ---------- Ordre d'affichage : les dernières demandes en haut ---------- */
  /* ---------- Contrôle des demandes d'absence : effectif des jours couverts ---------- */
  const ABS_TYPES = P.ABSENCE_TYPES;
  function requestChecks() { // index de la demande -> jours à problème (ou [] si tout va bien, null si sans objet)
    const out = {}, abs = [], lb = {};
    state.requests.forEach(function (r, i) {
      const sp = P.requestSpan(state.cfg, r);
      if (!sp || ABS_TYPES.indexOf(sp.type) < 0) { out[i] = null; return; }
      abs.push({ i: i, from: sp.from, to: sp.to, cyc: sp.type === 'CYC', leave: leaveOver(r, sp, lb) });
    });
    if (!abs.length) return out;
    const from = abs.reduce(function (m, x) { return x.from < m ? x.from : m; }, abs[0].from);
    const to = abs.reduce(function (m, x) { return x.to > m ? x.to : m; }, abs[0].to);
    const days = P.staffingCheck(state.cfg, state.requests, from < state.cfg.cycle.anchor ? state.cfg.cycle.anchor : from, to);
    abs.forEach(function (x) {
      const bad = [];
      for (let k = x.from, g = 0; k <= x.to && g < 400; k = P.addDays(k, 1), g++) {
        const d = days[k];
        if (d && d.problems.length) bad.push({ date: k, role: d.role, problems: d.problems });
        if (d && d.quota && (!x.maxQ || d.quota.used > x.maxQ.used)) x.maxQ = { used: d.quota.used, alpha: d.quota.alpha, onBeta: d.quota.onBeta, date: k };
      }
      bad.cycle = x.cyc ? [x.from, x.to] : null;
      bad.maxQ = x.maxQ || null;
      bad.leave = x.leave;
      out[x.i] = bad;
    });
    return out;
  }
  // Congé ou récup posé au-delà du solde de l'année (alerte, la demande reste possible) ; lb = cache par année
  function leaveOver(r, sp, lb) {
    if (!LEAVE_LABEL[sp.type]) return '';
    const id = String(r.agent || '').trim().toUpperCase(), years = [];
    for (let y = +sp.from.slice(0, 4); y <= +sp.to.slice(0, 4); y++) years.push(y);
    return years.map(function (y) {
      if (y < +FIRST_DAY.slice(0, 4)) return '';
      if (!lb[y]) lb[y] = leaveFor(y);
      const o = lb[y][id] && lb[y][id][sp.type];
      return o && o.reste < 0 ? 'solde ' + LEAVE_LABEL[sp.type] + ' ' + y + ' dépassé (' + num(o.reste) + ')' : '';
    }).filter(Boolean).join(', ');
  }
  function fmtDay(k) { return DOW[P.dow(k)] + ' ' + k.slice(8) + '/' + k.slice(5, 7); }
  function checkCell(bad) {
    if (bad === null || bad === undefined) return '<td></td>';
    const cyc = bad.cycle ? '<small class="muted">cycle du ' + fmtDay(bad.cycle[0]) + ' au ' + fmtDay(bad.cycle[1]) + '</small><br>' : '';
    const qt = bad.maxQ ? ' Quota le plus chargé : ' + bad.maxQ.used + ' absence(s) sur alpha pour un alpha de ' + bad.maxQ.alpha + (bad.maxQ.onBeta ? ', ' + bad.maxQ.onBeta + ' sur bêta' : '') + ' (' + fmtDay(bad.maxQ.date) + ').' : '';
    const lv = bad.leave ? '<span class="warn" title="Droits et reports : Paramètres › Congés et récups">⚠ ' + esc(bad.leave) + '</span><br>' : '';
    if (!bad.length) return '<td class="chk-ok" title="Effectif suffisant, quota d\'absences respecté et chef de tour présent tous les jours de cycle couverts.' + esc(qt) + '">' + cyc + lv + '✓' + (bad.maxQ ? ' <small class="muted">' + bad.maxQ.used + '/' + bad.maxQ.alpha + '</small>' : '') + '</td>';
    const txt = bad.map(function (b) { return fmtDay(b.date) + ' (' + b.role + ') : ' + b.problems.join(', '); });
    return '<td class="chk-bad" title="' + esc(txt.join('\n')) + '">' + cyc + lv + '⚠ ' + esc(txt[0]) + (txt.length > 1 ? ' <small>+' + (txt.length - 1) + ' jour(s)</small>' : '') + '</td>';
  }
  const REQ_NEUTRAL = ['note', 'sent']; // champs sans effet sur le planning
  function reqMonth(r) { const d = P.normalizeDate(r.from); return d ? d.slice(0, 7) : null; }
  const DAY_TYPES = ABS_TYPES.concat(['RENFORT']); // demandes qui ne changent que la présence d'un agent
  function requestChanged(reqs) { // reqs : demandes concernées, avant et après modification
    reqs = reqs.filter(Boolean);
    const spans = reqs.map(function (r) { return P.requestSpan(state.cfg, r); });
    if (spans.length && spans.every(function (s) { return !s || DAY_TYPES.indexOf(s.type) >= 0; })) {
      // absence ou renfort posé après coup : seules les journées concernées seront recalculées
      spans.forEach(function (s) {
        if (!s) return;
        sortedMonths().forEach(function (m) { const rg = P.monthRange(m); if (s.from <= rg[1] && s.to >= rg[0]) state.months[m].pending = true; });
      });
      return;
    }
    const ms = reqs.map(reqMonth).filter(Boolean).sort(); if (!ms.length) return;
    // on part du mois de début de la demande : elle peut déborder sur les mois suivants
    markStale(ms[0], 'une demande a été modifiée en ' + monthLabel(ms[0]).toLowerCase());
  }
  function nextTs() { return Math.max(Date.now(), state.requests.reduce(function (m, r) { return Math.max(m, r.ts || 0); }, 0) + 1); }
  function reqOrder() {
    return state.requests.map(function (r, i) { return i; }).sort(function (a, b) {
      const ta = state.requests[a].ts || 0, tb = state.requests[b].ts || 0;
      if (ta !== tb) return tb - ta;
      return ta ? a - b : b - a; // même lot d'import : ordre du fichier ; anciennes demandes sans date : la plus récemment saisie d'abord
    });
  }

  /* ---------- Mail de dépôt des demandes ---------- */
  function mailPanelHtml() {
    const m = ui.mail;
    if (!m.open) return '';
    const chk = function (attr, on, label) { return '<label style="flex-direction:row;align-items:center;gap:5px;color:var(--ink)"><input type="checkbox" ' + attr + (on ? ' checked' : '') + '> ' + label + '</label>'; };
    return '<div class="card" id="mail-panel"><h2 style="margin-top:0">✉ Mail de dépôt des demandes</h2>' +
      '<div class="row"><label>Du<input type="date" id="ml-from" min="' + FIRST_DAY + '" value="' + esc(m.from) + '"></label><label>Au<input type="date" id="ml-to" min="' + FIRST_DAY + '" value="' + esc(m.to) + '"></label>' +
      chk('data-ml-type="C"', m.types.C, 'Congés') + chk('data-ml-type="REC"', m.types.REC, 'Récupérations') + chk('data-ml-type="FORM"', m.types.FORM, 'Formations') + chk('data-ml-type="ABS"', m.types.ABS, 'Autres absences') +
      chk('id="ml-unsent"', m.onlyUnsent, 'Uniquement les demandes non déposées') + '</div>' +
      '<div class="row" style="margin-top:10px"><label style="flex:1;min-width:200px">Formule d\'appel<input id="ml-greet" value="' + esc(state.mail.greeting) + '"></label>' +
      '<label style="flex:2;min-width:260px">Signature<textarea id="ml-sig" rows="2">' + esc(state.mail.signature) + '</textarea></label>' +
      '<button class="btn" data-act="mail-gen">Générer le texte</button></div>' +
      '<label style="margin-top:10px">Objet<input id="ml-subject" value="' + esc(m.subject) + '"></label>' +
      '<label style="margin-top:10px">Corps du mail (modifiable)<textarea id="ml-body" rows="14">' + esc(m.body) + '</textarea></label>' +
      '<div class="row" style="margin-top:10px"><button class="btn" data-act="mail-copy">Copier le corps</button><button class="btn sec" data-act="mail-copy-subject">Copier l\'objet</button>' +
      '<button class="btn sec" data-act="mail-open">Ouvrir dans ma messagerie</button><button class="btn sec" data-act="mail-mark">Marquer ces demandes comme déposées</button></div>' +
      '<p class="muted">Seules les absences (congés, récupérations, formations, autres) sont reprises, avec le nombre de vacations de cycle concernées. Le destinataire se saisit dans votre messagerie. Formule d\'appel et signature sont mémorisées dans ce navigateur.</p></div>';
  }
  function mailRead() {
    const m = ui.mail;
    m.from = $('#ml-from').value; m.to = $('#ml-to').value; m.onlyUnsent = $('#ml-unsent').checked;
    $$('[data-ml-type]').forEach(function (c) { m.types[c.dataset.mlType] = c.checked; });
    state.mail.greeting = $('#ml-greet').value; state.mail.signature = $('#ml-sig').value; save();
  }
  function mailGen() {
    mailRead();
    const m = ui.mail;
    const res = P.buildLeaveMail(state.cfg, state.requests, {
      types: Object.keys(m.types).filter(function (t) { return m.types[t]; }), from: m.from || null, to: m.to || null,
      onlyUnsent: m.onlyUnsent, greeting: state.mail.greeting, signature: state.mail.signature
    });
    m.subject = res.subject; m.body = res.body; m.idx = res.included; renderRequests();
    toast(res.count ? res.count + ' demande(s) incluse(s).' : 'Aucune demande à inclure (vérifiez les types, la période et « non déposées »).');
  }
  function copyText(text, label) {
    const done = function () { toast(label + ' copié.'); };
    const fallback = function () {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('Copie impossible : sélectionnez le texte à la main.'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }
  function mailAction(act) {
    const body = $('#ml-body').value, subject = $('#ml-subject').value;
    if (act === 'mail-copy-subject') { copyText(subject, 'Objet'); return; }
    if (!body.trim()) { toast('Générez d\'abord le texte.'); return; }
    if (act === 'mail-copy') copyText(body, 'Corps du mail');
    else if (act === 'mail-open') {
      const url = 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
      if (url.length > 1900) { copyText(body, 'Corps du mail'); toast('Texte trop long pour ouvrir la messagerie automatiquement : il a été copié, collez-le dans votre mail.'); }
      else window.location.href = url;
    } else if (act === 'mail-mark') {
      if (!ui.mail.idx.length) { toast('Aucune demande à marquer.'); return; }
      const today = P.toKey(new Date());
      ui.mail.idx.forEach(function (i) { if (state.requests[i]) state.requests[i].sent = today; });
      const n = ui.mail.idx.length; ui.mail.idx = []; save(); renderRequests(); toast(n + ' demande(s) marquée(s) comme déposées.');
    }
  }

  function parseCsv(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/)[0] || '';
    const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  function rowsToRequests(rows) {
    const norm = P.normValue;
    const hi = rows.findIndex(function (r) { return r.some(function (c) { return /agent|trigramme/.test(norm(c)); }); });
    if (hi < 0) throw new Error('En-tête introuvable : il faut une colonne « agent ».');
    const head = rows[hi].map(norm);
    const col = function (names) { return head.findIndex(function (h) { return names.indexOf(h) >= 0; }); };
    const ci = { agent: col(['agent', 'trigramme']), from: col(['debut', 'du', 'from', 'date']), to: col(['fin', 'au', 'to']), type: col(['type']), value: col(['valeur', 'value', 'detail']), note: col(['note', 'commentaire']) };
    if (ci.from < 0 || ci.type < 0) throw new Error('Colonnes requises : agent, debut (ou date), type.');
    const out = [], rejected = [];
    rows.slice(hi + 1).forEach(function (r, n) {
      if (!r.some(function (c) { return String(c).trim(); })) return;
      const g = function (c) { return c < 0 ? '' : r[c]; };
      const from = P.normalizeDate(g(ci.from)), to = P.normalizeDate(g(ci.to)) || from, type = P.normalizeType(g(ci.type));
      const agent = String(g(ci.agent)).trim();
      if (!from || !type || !agent) { rejected.push('ligne ' + (hi + n + 2)); return; }
      if ((to || from) < FIRST_DAY) { rejected.push('ligne ' + (hi + n + 2) + ' (avant janvier 2027)'); return; }
      out.push({ agent: agent, from: from < FIRST_DAY ? FIRST_DAY : from, to: to, type: type, value: String(g(ci.value) || '').trim(), note: String(g(ci.note) || '').trim() });
    });
    return { out: out, rejected: rejected };
  }
  function importRequests(e) {
    const f = e.target.files[0]; if (!f) return;
    const done = function (rows) {
      try {
        const res = rowsToRequests(rows);
        const known = {}; ids().forEach(function (id) { known[id.toUpperCase()] = id; });
        let added = 0; const unknown = new Set(); const bts = nextTs();
        pushUndo('import de ' + res.out.length + ' demande(s)');
        res.out.forEach(function (r) {
          const k = known[r.agent.toUpperCase()];
          if (k) r.agent = k; else if (r.type !== 'RENFORT') unknown.add(r.agent);
          else if (r.type === 'RENFORT') { state.cfg.agents.push({ id: r.agent.toUpperCase(), renfort: true, reg: nextReg() }); known[r.agent.toUpperCase()] = r.agent.toUpperCase(); r.agent = r.agent.toUpperCase(); }
          r.ts = bts; state.requests.push(r); added++;
        });
        requestChanged(res.out);
        save(); renderRequests();
        toast(added + ' demande(s) importée(s)' + (res.rejected.length ? ' · ignorées : ' + res.rejected.join(', ') : '') + (unknown.size ? ' · agent(s) inconnu(s) à corriger : ' + Array.from(unknown).join(', ') : '') + '.');
      } catch (err) { toast('Import impossible : ' + err.message); }
    };
    if (/\.csv$/i.test(f.name)) {
      const rd = new FileReader(); rd.onload = function () { done(parseCsv(rd.result)); }; rd.readAsText(f, 'utf-8');
    } else {
      if (!window.XLSX) { toast('Bibliothèque Excel indisponible : utilisez un CSV.'); return; }
      const rd = new FileReader();
      rd.onload = function () {
        const wb = XLSX.read(new Uint8Array(rd.result), { type: 'array' });
        done(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }));
      };
      rd.readAsArrayBuffer(f);
    }
    e.target.value = '';
  }
  function requestTemplate() {
    const a = ids()[0] || 'AG1', b = ids()[1] || 'AG2';
    const rows = [['agent', 'debut', 'fin', 'type', 'valeur', 'note'],
      [a, '2027-01-12', '2027-01-16', 'CF', '', 'congé fractionné'],
      [b, '2027-02-02', '2027-02-02', 'CYC', '', 'congé cycle (une date du cycle suffit)'],
      [b, '2027-01-19', '2027-01-19', 'RS', '', ''],
      [a, '2027-01-20', '2027-01-20', 'FORM', 'GB', 'formation'],
      [a, '2027-01-25', '2027-01-25', 'EVITE', 'nuit', ''],
      [b, '2027-01-26', '2027-01-26', 'VEUT', 'tot', ''],
      [a, '2027-06-05', '2027-06-05', 'EVITE', 'j0', ''],
      [b, '2027-01-27', '2027-01-27', 'FIXE', 'J2-1', ''],
      [a, '2027-02-01', '2027-02-05', 'CDT', '', 'fait fonction de chef de tour']];
    download('modele-demandes.csv', '﻿' + rows.map(function (r) { return r.join(';'); }).join('\r\n'), 'text/csv;charset=utf-8');
  }

  /* =====================================================================
   *  PARAMÈTRES
   * ===================================================================== */
  let excDraft = {}, excYear = null; // congés exceptionnels par année, en cours de saisie dans Paramètres
  function excKeep() { // garde les valeurs affichées de l'année choisie dans le brouillon
    $$('#lv-table tbody tr').forEach(function (tr) { const i = $('[data-exc]', tr); if (!i) return; (excDraft[tr.dataset.agent] = excDraft[tr.dataset.agent] || {})[excYear] = Math.max(0, parseFloat(i.value) || 0); });
  }
  function renderParams() {
    const c = state.cfg, w = Object.assign({}, P.DEFAULT_WEIGHTS, c.weights);
    let h = '<div class="card"><h2 style="margin-top:0">Équipe et compteurs initiaux</h2>' +
      '<p class="muted">Compteurs de départ (cumul avant le premier mois généré, par exemple le report de l\'année précédente). Laisser à 0 pour une équipe qui démarre à zéro.</p>' +
      '<div style="overflow:auto"><table class="list" id="ag-table"><thead><tr><th title="Ordre d\'affichage dans les plannings et les statistiques">Ordre</th><th>Agent</th><th>Renfort</th><th>CDT</th>' + COUNTER_FIELDS.map(function (f) { return '<th>' + f[1] + '</th>'; }).join('') + '<th></th></tr></thead><tbody>';
    sortedAgents().forEach(function (a, i, l) { h += agentRow(a, a.renfort && (i === 0 || !l[i - 1].renfort)); });
    h += '</tbody></table></div><button class="btn sec" data-act="ag-add">+ Agent</button>' +
      '<p class="muted"><b>Ordre</b> : glisser une ligne par la poignée ⠿, ou utiliser ▲ ▼ ; l\'ordre est enregistré aussitôt et repris dans les plannings et les statistiques. Les CDT restent en tête de liste et les renforts tout en bas, sous un trait. <b>CDT</b> (chef de tour) : seul un CDT peut tenir J1-1, J2-1 et J3-1 ; s\'il n\'y en a aucun de disponible ce jour-là, une alerte est affichée. <b>Renfort</b> : jamais planifié, sauf les jours saisis dans l\'onglet Demandes (type « Renfort disponible »).</p></div>';
    const lv = Object.assign({}, P.DEFAULT_LEAVE, c.leave || {}), la = c.leaveAgents || {}, y0 = FIRST_DAY.slice(0, 4);
    // congés exceptionnels : droits par année (brouillon gardé quand on change d'année avant d'enregistrer)
    excDraft = {}; sortedAgents().forEach(function (a) { excDraft[a.id] = Object.assign({}, (la[a.id] || {}).exc || {}); });
    const lastY = Math.max(+y0, +(sortedMonths().slice(-1)[0] || y0).slice(0, 4), +ui.month.slice(0, 4)) + 1;
    if (!excYear || excYear < +y0 || excYear > lastY) excYear = Math.max(+y0, +ui.month.slice(0, 4));
    const yOpts = []; for (let y = +y0; y <= lastY; y++) yOpts.push('<option' + (y === excYear ? ' selected' : '') + '>' + y + '</option>');
    const ru = Object.keys(lv.reportUntil || {}).sort().map(function (y) { const k = P.normalizeDate(lv.reportUntil[y]); return k ? k.slice(8, 10) + '/' + k.slice(5, 7) + '/' + k.slice(0, 4) : ''; }).filter(Boolean).join('\n');
    h += '<div class="card"><h2 style="margin-top:0">Congés et récups</h2><div class="row">' +
      '<label>Congés fractionnés (CF) par an<input type="number" min="0" id="p-lv-cf" value="' + lv.cf + '" style="width:80px"></label>' +
      '<label>Congés cycle par an<input type="number" min="0" id="p-lv-cyc" value="' + lv.cycles + '" style="width:80px"></label>' +
      '<label>RPT de début d\'année (tous)<input type="number" min="0" id="p-lv-rpt" value="' + lv.rptYear + '" style="width:80px"></label>' +
      '<label title="Dernier dimanche des vacances scolaires d\'hiver de la dernière zone : les CF et congés cycle reportés de l\'année d\'avant sont à poser au plus tard ce jour-là">Date limite des reports CF / cycle (une par année, JJ/MM/AAAA)<textarea id="p-lv-until" rows="3" style="width:160px">' + esc(ru) + '</textarea></label>' +
      '<label>Congés exceptionnels de l\'année<select id="p-lv-year">' + yOpts.join('') + '</select></label></div>' +
      '<div style="overflow:auto"><table class="list" id="lv-table"><thead><tr><th>Agent</th><th title="CF non posés au 1er janvier ' + y0 + ', à poser avant la date limite">Report CF</th><th title="Congés cycle non posés au 1er janvier ' + y0 + ', à poser avant la date limite">Report cycles</th><th title="RS non posées au 1er janvier ' + y0 + '">Report RS</th><th>Report RPT</th><th>Report RMT</th><th title="Correspondant RH ou sécurité : 2 ; maître de mémoire : 2">RPT forfaitaires en plus / an</th><th>Congés exceptionnels <span id="lv-exc-y">' + excYear + '</span></th></tr></thead><tbody>' +
      sortedAgents().filter(function (a) { return !a.renfort; }).map(function (a) {
        const v = la[a.id] || {}, inp = function (k) { return '<td><input type="number" min="0" step="any" data-lv="' + k + '" value="' + (+v[k] || 0) + '" style="width:70px"></td>'; };
        return '<tr data-agent="' + esc(a.id) + '"><td>' + esc(a.id) + '</td>' + inp('cf') + inp('cyc') + inp('rs') + inp('rpt') + inp('rmt') + inp('extra') +
          '<td><input type="number" min="0" step="any" data-exc value="' + (+excDraft[a.id][excYear] || 0) + '" style="width:70px"></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="muted">Soldes affichés dans Statistiques et dans le Planning individuel (prévision au 31 décembre). Congés : droits de l\'année ; une demande CF compte 1 par jour de vacation (J1, J2, J3), un congé cycle 1 par cycle. Le reste d\'une année est reporté sur la suivante et doit être posé avant la date limite (dernier dimanche des vacances d\'hiver de la dernière zone : 07/03/2027, 05/03/2028 ; ajoutez les années suivantes) ; les congés posés jusqu\'à cette date prennent d\'abord le report. Congés exceptionnels : droits à saisir pour chaque année (choisir l\'année au-dessus du tableau), sans report. Récups (note DSNA 25-024) : chaque J0 du planning généré donne 1 récup, créditée le lendemain ; sur l\'année, 2/3 en RPT (arrondi au-dessus), le reste en RS. Une récup est valable jusqu\'au 31 décembre de l\'année suivante : celles de l\'année d\'avant sont posées en premier. Les reports saisis ici sont ceux du 1er janvier ' + y0 + ' ; les années suivantes, l\'appli les calcule. Après un nouvel agent, enregistrez les paramètres pour faire apparaître sa ligne.</p></div>';
    const frDate = function (k) { return k.slice(8, 10) + '/' + k.slice(5, 7) + '/' + k.slice(0, 4); };
    const per = (c.cycle.optionPeriods || []).map(function (p) { return frDate(p.from) + ' ' + frDate(p.to); }).join('\n');
    h += '<div class="card"><h2 style="margin-top:0">Cycle</h2><div class="row">' +
      '<label>Premier jour d\'un cycle (J1)<input type="date" id="p-anchor" min="' + FIRST_DAY + '" value="' + esc(c.cycle.anchor) + '"></label>' +
      '<label>Cycle normal<input id="p-normal" size="30" value="' + esc(c.cycle.normal.join(',')) + '"></label>' +
      '</div>' +
      '<div class="row" style="margin-top:10px"><label style="flex:1;min-width:260px">Périodes d\'option — une par ligne : date de début puis date de fin, au format JJ/MM/AAAA (ex. 01/06/2027 30/09/2027)<textarea id="p-periods" rows="3" placeholder="01/06/2027 30/09/2027">' + esc(per) + '</textarea></label>' +
      '<label style="flex:1;min-width:260px">Jours fériés supplémentaires (un par ligne, AAAA-MM-JJ)<textarea id="p-hol" rows="3">' + esc((c.holidays || []).join('\n')) + '</textarea></label></div>' +
      '<p class="muted">Les jours fériés français sont calculés automatiquement ; un férié en semaine utilise la grille « dimanche / férié ». Le cycle (6 jours) est déroulé à partir de la date d\'ancrage et ne change jamais de longueur : en période d\'option, le dernier jour OFF juste avant chaque J1 devient J0.</p></div>';
    h += '<div class="card"><h2 style="margin-top:0">Règles et pondérations</h2><div class="row">' +
      '<label title="Nombre de contrôleurs de l\'équipe hors renforts, pour les quotas alpha / bêta (vide : compté dans la liste des agents)">Cardinal d\'équipe<input type="number" id="p-card" min="1" value="' + (c.cardinal || '') + '"></label>' +
      '<label>Effectif minimum<input type="number" id="p-min" min="1" value="' + c.minStaff + '"></label>' +
      '<label>Postes de nuit effective (J3)<input type="number" id="p-nights" min="0" value="' + c.nightCount + '"></label>' +
      '<label>Horaire du J0 (lundi-samedi)<input id="p-j0" value="' + esc(c.j0Range) + '"></label>' +
      '<label>Horaire du J0 (dimanche, férié)<input id="p-j0sun" value="' + esc(c.j0RangeSunday || '10:00-18:00') + '"></label>' +
      '<label>J2 « tôt » : début au plus tard à<input id="p-j2early" size="6" value="' + esc(c.j2EarlyMax || '10:00') + '"></label>' +
      '<label>Crédit d\'absence pour l\'équité (0 à 1)<input type="number" id="p-abscredit" step="0.1" min="0" max="1" style="width:90px" value="' + (c.absenceCredit === undefined ? 1 : c.absenceCredit) + '"></label>' +
      '<label>Nuits max. par agent et par mois<input type="number" id="p-maxnights" min="1" style="width:90px" value="' + P.caps(c).nights + '"></label>' +
      '<label>N1 max. par agent et par mois<input type="number" id="p-maxn1" min="1" style="width:90px" value="' + P.caps(c).n1 + '"></label>' +
      '<label>Repas max. par agent et par mois<input type="number" id="p-maxmeal" min="1" style="width:90px" value="' + P.caps(c).meal + '"></label>' +
      '<label>J0 max. par agent et par mois<input type="number" id="p-maxj0" min="1" style="width:90px" value="' + P.caps(c).j0 + '"></label>' +
      '<label title="Écart minimum entre deux N1, et entre deux repas, d\'un même agent (mois précédent compris) ; alerte si inévitable">Cycles min. entre deux N1 / deux repas<input type="number" id="p-mincyc" min="1" max="5" style="width:90px" value="' + P.caps(c).gapCycles + '"></label>' +
      '<label title="Sur le mois, nuits au plus égales à cette part des J3 où l\'agent est présent (arrondi au-dessus) : 0,5 = 2 nuits pour 4 J3 présents">Part max. de nuits sur les J3 présents<input type="number" id="p-share" step="0.05" min="0.3" max="1" style="width:90px" value="' + P.caps(c).share + '"></label></div><div class="row" style="margin-top:10px">' +
      [['hours', 'Heures (par h)'], ['night', 'Nuit'], ['evening', 'Soirée J3'], ['nightWE', 'Nuit WE/férié'], ['n1', 'N1 🌙 (par écart)'], ['meal', 'Repas 🍽️ (par écart)'], ['r1', '-1 chef de tour'], ['n1Extra', '2e N1 du mois (exceptionnelle)'], ['gap', 'N1, repas, nuits trop proches du mois précédent'], ['j2tot', 'J2 tôt avant une nuit'], ['pref', 'Souhait / évitement']].map(function (x) {
        return '<label>' + x[1] + '<input type="number" step="any" min="0" data-w="' + x[0] + '" value="' + w[x[0]] + '" style="width:90px"></label>';
      }).join('') +
      '</div><p class="muted">Crédit d\'absence : à 1, un jour d\'absence (congé, récup…) compte comme un jour de présence pour l\'équité des nuits, N1, repas, soirées, etc. : un agent absent rattrape ensuite son retard ; à 0, seule la présence compte. Les heures ne sont pas concernées. Plus le poids est élevé, plus l\'algorithme évite de charger un agent déjà au-dessus du taux d\'équipe sur ce critère. Le poids « souhait » doit rester élevé pour que les demandes soient prioritaires sur l\'équité.</p>' +
      '<p class="muted">Rythme de rattrapage : l\'équité se fait sur l\'année entière, pas en un mois. Un agent en retard (congés, absence) rattrape au plus jusqu\'au plafond de nuits du mois, et une seule N1 par mois ; une 2e N1 n\'est donnée qu\'exceptionnellement (son poids la rend coûteuse), jamais au-delà du plafond. Un dépassement inévitable (effectif insuffisant) est signalé en alerte.</p>' +
      '<p class="muted">Les compteurs ne sont jamais remis à zéro au 1er janvier : un retard de fin d\'année (congés en novembre-décembre) se rattrape au début de l\'année suivante, au même rythme plafonné.</p></div>';
    const qTypes = c.quotaTypes || P.DEFAULT_QUOTA_TYPES;
    h += '<div class="card"><h2 style="margin-top:0">Quotas d\'absences et besoin de couverture</h2>' +
      '<p class="muted">Note de service TDS LFBO 2027, page 9. « Période normale » = période d\'option ; sinon période creuse. Cardinal d\'équipe : <b>' + P.cardinalOf(c) + '</b>' + (c.cardinal ? ' (réglé dans « Règles et pondérations »)' : ' agent(s) hors renforts') + ([6, 7, 8].indexOf(P.cardinalOf(c)) < 0 ? ' <span class="warn">(non prévu par la note : pas de contrôle de quota)</span>' : '') + '. Alpha = absences accordables par vacation ; formations puis récups RS sont décomptées d\'abord sur bêta, le reste sur alpha ; les formations passent avant les RS. Les bêta de 0,66 d\'un même cycle sont mis en commun et arrondis à l\'entier supérieur (2 × 0,66 → 2 places sur le cycle) ; aucune place sur bêta en cardinal 6. BC = besoin de couverture : en dessous, l\'effectif de la vacation est dégradé.</p>' +
      '<div class="row">Types décomptés sur le quota : ' + P.ABSENCE_TYPES.map(function (t) {
        return '<label style="flex-direction:row;align-items:center;gap:4px;color:var(--ink)"><input type="checkbox" data-qt="' + t + '"' + (qTypes.indexOf(t) >= 0 ? ' checked' : '') + '>' + esc(TYPES[t] ? TYPES[t].replace(/ \(valeur.*\)$/, '') : t) + '</label>';
      }).join('') + '</div>' +
      '<label style="margin-top:10px">Quotas (alpha / bêta par période, cardinal et type de jour) et BC (JSON)<textarea id="p-quotas" rows="10">' + esc(JSON.stringify({ quotas: c.quotas || P.DEFAULT_QUOTAS, bc: c.bc || P.DEFAULT_BC }, null, 1)) + '</textarea></label></div>';
    h += '<div class="card"><h2 style="margin-top:0">Tableaux horaires — période creuse (JSON)</h2><textarea id="p-tables-creuse" rows="12">' + esc(JSON.stringify(c.tablesCreuse || P.DEFAULT_TABLES_CREUSE, null, 1)) + '</textarea>' +
      '<p class="muted">Utilisés hors période d\'option (cycle J1 J2 J3 Repos Repos Repos). Valeurs par défaut : note de service TDS LFBO 2027, « TDS socle hors option 1 », pages 6 à 8.</p></div>';
    h += '<div class="card"><h2 style="margin-top:0">Tableaux horaires — période d\'option (JSON)</h2><textarea id="p-tables" rows="12">' + esc(JSON.stringify(c.tables, null, 1)) + '</textarea>' +
      '<p class="muted">Par type de jour (weekday, saturday, sunday) et par vacation (J1, J2, J3), la liste des horaires attribués dans l\'ordre du rang (rang 1 = J1-1, etc.). Utilisés pendant la période d\'option (avec J0). Valeurs par défaut : grille « NORMALE AVEC TDS OPTION 1 », note de service TDS LFBO 2027, pages 3 à 5.</p></div>';
    h += '<button class="btn" data-act="params-save">Enregistrer les paramètres</button>';
    $('#tab-params').innerHTML = h;
    const ys = $('#p-lv-year'); if (ys) ys.onchange = function () { excKeep(); excYear = +ys.value; $('#lv-exc-y').textContent = excYear;
      $$('#lv-table tbody tr').forEach(function (tr) { const i = $('[data-exc]', tr); if (i) i.value = +(excDraft[tr.dataset.agent] || {})[excYear] || 0; }); };
  }
  function agentRow(a, firstRen) {
    const ini = state.initial[a.id] || {};
    return '<tr data-reg="' + (a.reg !== undefined ? a.reg : agentReg(a)) + '"' + (firstRen ? ' class="ren-first" title="Renforts"' : '') + '><td class="ag-move"><span class="ag-grip" draggable="true" title="Glisser pour changer l\'ordre">⠿</span>' +
      '<button class="ag-mv" data-act="ag-up" title="Monter">▲</button><button class="ag-mv" data-act="ag-down" title="Descendre">▼</button></td><td><input data-k="id" value="' + esc(a.id) + '" size="6"></td><td><input type="checkbox" data-k="renfort"' + (a.renfort ? ' checked' : '') + '></td><td><input type="checkbox" data-k="cdt"' + (a.cdt ? ' checked' : '') + '></td>' +
      COUNTER_FIELDS.map(function (f) { return '<td><input type="number" step="any" data-c="' + f[0] + '" value="' + (ini[f[0]] || 0) + '" style="width:70px"></td>'; }).join('') +
      '<td><button class="x" data-act="ag-del">✕</button></td></tr>';
  }
  /* ---------- Ordre des agents dans Paramètres (Damien, 06/12/2026) ----------
   * Glisser la poignée ⠿ d'une ligne, ou ▲ ▼ : l'ordre (a.reg) est enregistré aussitôt, sans toucher aux autres
   * champs du tableau. Les CDT restent en tête et les renforts en bas : une ligne ne se déplace que dans son groupe. */
  let agDrag = null, agDragOrder = '';
  function agIsCdt(tr) { // groupe de la ligne : renfort, CDT ou équipe
    const r = $('[data-k=renfort]', tr), c = $('[data-k=cdt]', tr);
    return r && r.checked ? 'R' : c && c.checked ? 'C' : 'E';
  }
  function agRowsKey() { return $$('#ag-table tbody tr').map(function (tr) { return tr.dataset.reg; }).join(','); }
  function agSaveOrder() {
    const rows = $$('#ag-table tbody tr'), byId = {}, byReg = {}, done = new Set();
    state.cfg.agents.forEach(function (a) { byId[a.id] = a; if (byReg[agentReg(a)] === undefined) byReg[agentReg(a)] = a; });
    pushUndo('ordre des agents');
    rows.forEach(function (tr, i) {
      const id = $('[data-k=id]', tr).value.trim().toUpperCase();
      let a = byId[id]; if (!a || done.has(a)) a = byReg[tr.dataset.reg];
      if (a && !done.has(a)) { a.reg = i; done.add(a); }
      tr.dataset.reg = i;
    });
    let n = rows.length;
    state.cfg.agents.forEach(function (a) { if (!done.has(a)) a.reg = n++; });
    save();
  }
  function agMove(tr, up) {
    const other = up ? tr.previousElementSibling : tr.nextElementSibling;
    if (!other) return;
    if (agIsCdt(other) !== agIsCdt(tr)) { toast('Les CDT restent en tête et les renforts en bas : déplacement limité à leur groupe.'); return; }
    tr.parentNode.insertBefore(tr, up ? other : other.nextSibling);
    agSaveOrder();
  }
  document.addEventListener('dragstart', function (e) {
    const g = e.target.closest && e.target.closest('#ag-table .ag-grip'); if (!g) return;
    agDrag = g.closest('tr'); agDragOrder = agRowsKey();
    agDrag.classList.add('ag-drag');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', 'agent'); e.dataTransfer.setDragImage(agDrag, 12, 12); } catch (x) { /* ignore */ }
  });
  document.addEventListener('dragover', function (e) {
    if (!agDrag) return;
    const tr = e.target.closest && e.target.closest('#ag-table tbody tr');
    if (!tr || agIsCdt(tr) !== agIsCdt(agDrag)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    if (tr === agDrag) return;
    const r = tr.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
    tr.parentNode.insertBefore(agDrag, after ? tr.nextSibling : tr);
  });
  document.addEventListener('drop', function (e) { if (agDrag && e.target.closest && e.target.closest('#ag-table')) e.preventDefault(); });
  document.addEventListener('dragend', function () {
    if (!agDrag) return;
    agDrag.classList.toggle('ag-drag', false); agDrag = null;
    if (agRowsKey() !== agDragOrder) { agSaveOrder(); toast('Ordre des agents enregistré.'); }
  });

  function saveParams() {
    try {
      const c = state.cfg, old = ids(), sig0 = JSON.stringify([state.cfg, state.initial]), snap = JSON.stringify(state);
      const agents = [], initial = {}, seen = new Set();
      $$('#ag-table tbody tr').forEach(function (tr) {
        const id = $('[data-k=id]', tr).value.trim().toUpperCase();
        if (!id) return;
        if (seen.has(id)) throw new Error('Agent en double : ' + id);
        seen.add(id);
        agents.push({ id: id, renfort: $('[data-k=renfort]', tr).checked, cdt: $('[data-k=cdt]', tr).checked, reg: agents.length });
        const ini = {}; $$('[data-c]', tr).forEach(function (i) { ini[i.dataset.c] = parseFloat(i.value) || 0; });
        initial[id] = ini;
      });
      if (!agents.length) throw new Error('Il faut au moins un agent.');
      const split = function (s) { return s.split(/[,;\s]+/).map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean); };
      const normal = split($('#p-normal').value);
      const okRole = function (r) { return ['J0', 'J1', 'J2', 'J3', 'OFF'].indexOf(r) >= 0; };
      if (!normal.length || !normal.every(okRole)) throw new Error('Cycle : valeurs admises J1, J2, J3, OFF.');
      const anchor = P.normalizeDate($('#p-anchor').value);
      if (!anchor) throw new Error('Date d\'ancrage invalide.');
      if (anchor < FIRST_DAY) throw new Error('le planning commence le 1er janvier 2027 : la date d\'ancrage ne peut pas être antérieure.');
      // JJ/MM/AAAA (affiché) ou AAAA-MM-JJ (anciennes saisies) ; une ligne non reconnue est signalée
      const periods = [];
      $('#p-periods').value.split('\n').forEach(function (l, n) {
        if (!l.trim()) return;
        const d = (l.match(/\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/g) || []).map(P.normalizeDate).filter(Boolean);
        if (d.length < 2) throw new Error('période d\'option ligne ' + (n + 1) + ' : il faut deux dates au format JJ/MM/AAAA (ex. 01/06/2027 30/09/2027).');
        if (d[1] < d[0]) throw new Error('période d\'option ligne ' + (n + 1) + ' : la date de fin est avant la date de début.');
        periods.push({ from: d[0], to: d[1] });
      });
      if (periods.some(function (p) { return p.to < FIRST_DAY; })) throw new Error('période d\'option antérieure à janvier 2027.');
      periods.forEach(function (p) { if (p.from < FIRST_DAY) p.from = FIRST_DAY; });
      const hol = ($('#p-hol').value.match(/\d{4}-\d{2}-\d{2}/g) || []).filter(function (k) { return k >= FIRST_DAY; });
      const readTables = function (sel, label) {
        let t;
        try { t = JSON.parse($(sel).value); } catch (err) { throw new Error('tableaux horaires « ' + label + ' » : JSON invalide.'); }
        ['weekday', 'saturday', 'sunday'].forEach(function (dt) {
          ['J1', 'J2', 'J3'].forEach(function (k) {
            if (!t[dt] || !Array.isArray(t[dt][k]) || !t[dt][k].length) throw new Error('Tableau horaire « ' + label + ' » manquant : ' + dt + ' / ' + k);
            t[dt][k].forEach(function (r) { P.parseRange(r); });
          });
        });
        return t;
      };
      const tables = readTables('#p-tables', 'période d\'option'), tablesCreuse = readTables('#p-tables-creuse', 'période creuse');
      P.parseRange($('#p-j0').value); P.parseRange($('#p-j0sun').value);
      const j2e = $('#p-j2early').value.trim().replace(/h/i, ':');
      if (!/^\d{1,2}:\d{2}$/.test(j2e)) throw new Error('Heure « J2 tôt » invalide (ex. 10:00).');
      const weights = {}; $$('[data-w]').forEach(function (i) { weights[i.dataset.w] = parseFloat(i.value) || 0; });
      let qb;
      try { qb = JSON.parse($('#p-quotas').value); } catch (err) { throw new Error('quotas / BC : JSON invalide.'); }
      if (!qb.quotas || !qb.quotas.normal || !qb.quotas.creuse || !qb.bc || !qb.bc.normal || !qb.bc.creuse) throw new Error('quotas / BC : il faut « quotas » et « bc », chacun avec « normal » et « creuse ».');
      const quotaTypes = $$('[data-qt]').filter(function (i) { return i.checked; }).map(function (i) { return i.dataset.qt; });
      Object.assign(c, { quotas: qb.quotas, bc: qb.bc, quotaTypes: quotaTypes, agents: agents, tables: tables, tablesCreuse: tablesCreuse, holidays: hol, cardinal: +$('#p-card').value || 0, minStaff: +$('#p-min').value || 1, nightCount: +$('#p-nights').value || 0, j0Range: $('#p-j0').value.trim(), j0RangeSunday: $('#p-j0sun').value.trim(), j2EarlyMax: j2e, absenceCredit: Math.min(1, Math.max(0, parseFloat($('#p-abscredit').value) || 0)), maxNightsMonth: Math.max(1, +$('#p-maxnights').value || 3), maxN1Month: Math.max(1, +$('#p-maxn1').value || 2), maxMealMonth: Math.max(1, +$('#p-maxmeal').value || 1), maxJ0Month: Math.max(1, +$('#p-maxj0').value || 1), minGapCycles: Math.min(5, Math.max(1, +$('#p-mincyc').value || 3)), nightShare: Math.min(1, Math.max(0.3, parseFloat($('#p-share').value) || 0.5)), weights: weights });
      c.cycle = { anchor: anchor, normal: normal, optionPeriods: periods };
      const lvNum = function (sel, def) { const v = parseFloat($(sel).value); return isFinite(v) && v >= 0 ? v : def; };
      const until = {};
      $('#p-lv-until').value.split('\n').forEach(function (l, n) {
        if (!l.trim()) return;
        const k = P.normalizeDate((l.match(/\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/) || [])[0]);
        if (!k) throw new Error('date limite des reports, ligne ' + (n + 1) + ' : date au format JJ/MM/AAAA attendue (ex. 07/03/2027).');
        until[k.slice(0, 4)] = k;
      });
      c.leave = { cf: lvNum('#p-lv-cf', P.DEFAULT_LEAVE.cf), cycles: lvNum('#p-lv-cyc', P.DEFAULT_LEAVE.cycles), rptYear: lvNum('#p-lv-rpt', P.DEFAULT_LEAVE.rptYear), reportUntil: until };
      excKeep();
      const la = {};
      $$('#lv-table tbody tr').forEach(function (tr) {
        if (!seen.has(tr.dataset.agent)) return; // agent supprimé ou renommé
        const v = {}; $$('[data-lv]', tr).forEach(function (i) { v[i.dataset.lv] = Math.max(0, parseFloat(i.value) || 0); });
        const ex = {}; Object.keys(excDraft[tr.dataset.agent] || {}).forEach(function (y) { if (excDraft[tr.dataset.agent][y] > 0) ex[y] = excDraft[tr.dataset.agent][y]; });
        if (Object.keys(ex).length) v.exc = ex;
        la[tr.dataset.agent] = v;
      });
      c.leaveAgents = la;
      state.initial = initial;
      const renamed = old.filter(function (id) { return !seen.has(id); });
      if (JSON.stringify([state.cfg, state.initial]) !== sig0) {
        undoStack.push({ label: 'modification des paramètres', data: snap }); if (undoStack.length > UNDO_MAX) undoStack.shift(); paintUndo();
        if (sortedMonths().length) markStale(sortedMonths()[0], 'les paramètres ont été modifiés');
      }
      save(); renderParams();
      toast('Paramètres enregistrés.' + (renamed.length ? ' Agents retirés/renommés : ' + renamed.join(', ') + ' (régénérez les mois concernés).' : '') + ' Les plannings déjà générés ne changent pas tant qu\'ils ne sont pas régénérés.');
    } catch (e) { toast('Paramètres non enregistrés : ' + e.message); }
  }

  /* =====================================================================
   *  DONNÉES
   * ===================================================================== */
  function renderData() {
    $('#tab-data').innerHTML = fsCardHtml() + '<div class="card"><h2 style="margin-top:0">Sauvegarde manuelle</h2><div class="row">' +
      '<button class="btn" data-act="json-export">Exporter tout (JSON)</button>' +
      '<label>Restaurer une sauvegarde<input type="file" id="json-file" accept=".json"></label></div>' +
      '<p class="muted">Le fichier contient paramètres, demandes et plannings générés : il est nominatif, ne le publiez pas dans un dépôt public. Mois générés : ' + (sortedMonths().join(', ') || 'aucun') + '.</p>' +
      '<p>Dernière sauvegarde exportée : <b>' + (state.lastBackup ? new Date(state.lastBackup).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : 'jamais') + '</b>. Un bandeau la rappelle après chaque génération ou échange, et au bout de ' + BACKUP_DAYS + ' jours sans export.</p></div>' +
      '<div class="card"><h2 style="margin-top:0">Réinitialisation</h2><button class="btn danger" data-act="reset">Tout effacer</button></div>';
    $('#json-file').onchange = function (e) {
      const f = e.target.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = function () {
        try {
          const s = JSON.parse(rd.result);
          if (!s.cfg || !s.cfg.cycle || !s.cfg.agents) throw new Error('fichier non reconnu');
          pushUndo('restauration d\'une sauvegarde');
          state = Object.assign(defaultState(), s); dropBefore2027(); save(); ui.month = startMonth(); toast('Sauvegarde restaurée.'); render();
        } catch (err) { toast('Restauration impossible : ' + err.message); }
      };
      rd.readAsText(f);
    };
  }

  /* ---------- Actions (délégation) ---------- */
  document.addEventListener('click', function (e) {
    const t = e.target.closest('[data-act],[data-tab]'); if (!t) return;
    if (t.dataset.tab) { showTab(t.dataset.tab); return; }
    switch (t.dataset.act) {
      case 'generate': generate(); break;
      case 'month-prev': if (ui.month > FIRST_MONTH) { ui.month = shiftMonth(ui.month, -1); render(); } break;
      case 'month-next': ui.month = shiftMonth(ui.month, 1); render(); break;
      case 'open-agent': e.preventDefault(); ui.agent = t.dataset.id; showTab('agent'); window.scrollTo(0, 0); break;
      case 'freeze-until': { const u = $('#fr-until').value; if (!u) { toast('Choisissez une date.'); break; } toast(setFrozen(function (d) { return d.date <= u; }, true) + ' journée(s) figée(s) jusqu\'au ' + u + '.'); break; }
      case 'freeze-all': toast(setFrozen(function () { return true; }, true) + ' journée(s) figée(s).'); break;
      case 'unfreeze-all': toast(setFrozen(function () { return true; }, false) + ' journée(s) dégelée(s).'); break;
      case 'export-csv': exportCsv(); break;
      case 'export-xlsx': exportXlsx(); break;
      case 'print-pdf': printPlanning(); break;
      case 'swap': doSwap(false); break;
      case 'cr-add': crAdd(); break;
      case 'cr-del': crDel(+t.dataset.i); break;
      case 'cr-close': crClose(); break;
      case 'publish': publishMonth(); break;
      case 'unpublish': unpublishMonth(); break;
      case 'modal-close': closeModal(); break;
      case 'modal-ok': { const f = modalOk; if (!$('#modal-chk') || !$('#modal-chk').checked) break; closeModal(); if (f) f(); break; }
      case 'unlock': doSwap(true); break;
      case 'req-add': pushUndo('ajout d\'une demande'); state.requests.push({ agent: ids()[0] || '', from: ui.month + '-01', to: ui.month + '-01', type: 'CF', value: '', note: '', ts: nextTs(), sent: '' }); requestChanged([state.requests[state.requests.length - 1]]); save(); renderRequests(); break;
      case 'req-del': pushUndo('suppression d\'une demande de ' + (state.requests[+t.dataset.i] || {}).agent); requestChanged([state.requests[+t.dataset.i]]); state.requests.splice(+t.dataset.i, 1); save(); renderRequests(); break;
      case 'req-clear': if (confirm('Supprimer toutes les demandes ?')) { pushUndo('suppression de toutes les demandes'); requestChanged(state.requests.slice()); state.requests = []; save(); renderRequests(); } break;
      case 'update-days': updatePendingDays({ title: 'Journées mises à jour' }); break;
      case 'ack-change': state.changeLog.splice(+t.dataset.i, 1); save(); renderNotice(); break;
      case 'regen-stale': regenStale(); break;
      case 'undo': undo(); break;
      case 'ack-anchor': state.ackAnchor = state.cfg.cycle.anchor; save(); keepScroll(renderPlanning); toast('Alerte sur la date d\'ancrage masquée.'); break;
      case 'sw-pick': $('#sw-b').value = t.dataset.b; $$('.sw-pick').forEach(function (x) { x.classList.toggle('on', x === t); }); break;
      case 'clear-month': clearMonth(); break;
      case 'agent-print': printAgent(); break;
      case 'agent-ics': exportIcs(false); break;
      case 'agent-ics-all': exportIcs(true); break;
      case 'req-template': requestTemplate(); break;
      case 'mail-toggle': ui.mail.open = !ui.mail.open; renderRequests(); break;
      case 'mail-gen': mailGen(); break;
      case 'mail-copy': case 'mail-copy-subject': case 'mail-open': case 'mail-mark': mailAction(t.dataset.act); break;
      case 'ag-add': $('#ag-table tbody').insertAdjacentHTML('beforeend', agentRow({ id: '', renfort: false, reg: nextReg() })); break;
      case 'ag-del': t.closest('tr').remove(); break;
      case 'ag-up': case 'ag-down': agMove(t.closest('tr'), t.dataset.act === 'ag-up'); break;
      case 'params-save': saveParams(); break;
      case 'json-export': exportBackup(); break;
      case 'fs-create': fsCreate(); break;
      case 'fs-open': fsOpen(); break;
      case 'fs-reconnect': fsReconnect(); break;
      case 'fs-now': fsWrite().then(function () { if (fs.status === 'ok') toast('Enregistré dans « ' + fs.name + ' ».'); }); break;
      case 'fs-off': fsOff(); break;
      case 'reset': if (confirm('Effacer paramètres, demandes et plannings ?')) { pushUndo('réinitialisation complète'); state = defaultState(); save(); ui.month = startMonth(); render(); toast('Données réinitialisées.'); } break;
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'ml-body') ui.mail.body = e.target.value;
    else if (e.target.id === 'ml-subject') ui.mail.subject = e.target.value;
  });
  document.addEventListener('change', function (e) {
    const t = e.target.closest && e.target.closest('input[data-freeze]'); if (!t) return;
    const d = state.months[ui.month].days.find(function (x) { return x.date === t.dataset.freeze; });
    if (!t.checked && isPublished(ui.month) && !confirm('Le TDS de ce mois est publié : dégeler le ' + fmtDay(d.date) + ' permettra à une régénération de le modifier. Continuer ?')) { t.checked = true; return; }
    pushUndo((t.checked ? 'gel du ' : 'dégel du ') + fmtDay(d.date));
    d.frozen = t.checked; save(); keepScroll(renderPlanning);
  });


  /* ---------- Enregistrement automatique dans un fichier (Damien, 03/12/2026) ----------
   * Chrome / Edge (API File System Access) : l'utilisateur choisit un fichier .json (par ex. dans iCloud Drive) ;
   * chaque save() l'écrit (après 0,8 s de calme) et il est relu à l'ouverture : s'il est plus récent que les données
   * du navigateur (autre navigateur, autre Mac), il est chargé automatiquement. Le lien vers le fichier est gardé dans
   * IndexedDB ; si le navigateur redemande l'autorisation, un bandeau propose de reconnecter le fichier. */
  function idbKv(mode, fn) {
    return new Promise(function (resolve, reject) {
      const rq = indexedDB.open('tds-planning', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
      rq.onerror = function () { reject(rq.error); };
      rq.onsuccess = function () {
        const db = rq.result, tx = db.transaction('kv', mode), q = fn(tx.objectStore('kv'));
        tx.oncomplete = function () { db.close(); resolve(q ? q.result : undefined); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      };
    });
  }
  function fsRemember(h) { return idbKv('readwrite', function (st) { return st.put(h, 'fileHandle'); }).catch(function () { /* lien non mémorisé : actif jusqu'à la fermeture */ }); }
  function fsForget() { return idbKv('readwrite', function (st) { return st.delete('fileHandle'); }).catch(function () { /* ignore */ }); }
  function hasData(s) {
    if (!s) return false;
    const dflt = ['AG1', 'AG2', 'AG3', 'AG4', 'AG5', 'AG6'].join();
    return Object.keys(s.months || {}).length > 0 || (s.requests || []).length > 0 || ((s.cfg && s.cfg.agents) || []).map(function (a) { return a.id; }).join() !== dflt;
  }
  function validState(d) { return !!(d && d.cfg && d.cfg.cycle && d.cfg.agents); }
  function fsPaint() { renderNotice(); if (ui.tab === 'data') renderData(); }
  function fsSchedule() {
    if (fsBooted) fs.dirty = true;
    if (!fs.handle || fs.status !== 'ok') return;
    clearTimeout(fsTimer); fsTimer = setTimeout(fsWrite, 800);
  }
  function fsWrite() {
    clearTimeout(fsTimer); fsTimer = null;
    if (!fs.handle) return fsChain;
    const text = JSON.stringify(state), h = fs.handle;
    fsChain = fsChain.then(function () { return h.createWritable(); }).then(function (w) {
      return w.write(text).then(function () { return w.close(); });
    }).then(function () {
      const was = fs.status; fs.status = 'ok'; fs.error = ''; fs.savedAt = Date.now();
      if (was !== 'ok') fsPaint(); else { renderNotice(); const el = $('#fs-saved'); if (el) el.textContent = fsSavedText(); }
    }).catch(function (e) { fs.status = 'error'; fs.error = e && e.message ? e.message : String(e); fsPaint(); });
    return fsChain;
  }
  function fsSavedText() { return fs.savedAt ? 'dernier enregistrement à ' + new Date(fs.savedAt).toLocaleTimeString('fr-FR') : 'pas encore enregistré pendant cette session'; }
  function fsRead() {
    return fs.handle.getFile().then(function (f) { return f.text(); }).then(function (text) {
      let data = null;
      try { data = text.trim() ? JSON.parse(text) : null; } catch (e) { data = undefined; } // undefined : fichier illisible
      return { text: text, data: data };
    });
  }
  function fsLoad(text, data) { // remplace les données du navigateur par celles du fichier (puis rechargement : migrations comprises)
    try {
      localStorage.setItem(LS, text);
      sessionStorage.setItem('tds-fs-loaded', JSON.stringify({ name: fs.name, at: data.changedAt || 0 }));
    } catch (e) { toast('Chargement du fichier impossible : ' + e.message); return; }
    location.reload();
  }
  // Ouverture (ou reconnexion) : le plus récent des deux l'emporte ; un navigateur vide prend toujours le fichier.
  function fsSync() {
    return fsRead().then(function (r) {
      const d = r.data;
      if (validState(d)) {
        const fileAt = d.changedAt || 0, localAt = (fs.dirty ? state.changedAt : bootChangedAt) || 0;
        if ((hasData(d) && !hasData(state)) || fileAt > localAt) { fsLoad(r.text, d); return; }
        fs.status = 'ok'; fs.error = '';
        if (localAt > fileAt || (state.changedAt || 0) > fileAt) fsWrite(); else fsPaint();
        return;
      }
      if (d === undefined && r.text.trim()) { fs.status = 'error'; fs.error = 'le fichier « ' + fs.name + ' » n\'est pas une sauvegarde du Planning TDS'; fsPaint(); return; }
      fs.status = 'ok'; fs.error = ''; fsWrite(); fsPaint(); // fichier vide : on y écrit les données
    }).catch(function (e) { fs.status = 'error'; fs.error = e && e.message ? e.message : String(e); fsPaint(); });
  }
  function fsReconnect() {
    if (!fs.handle) return;
    fs.handle.requestPermission({ mode: 'readwrite' }).then(function (p) {
      if (p !== 'granted') { toast('Accès au fichier refusé : enregistrement automatique en pause.'); return; }
      fsSync();
    }).catch(function (e) { toast('Reconnexion impossible : ' + e.message); });
  }
  function fsCreate() {
    window.showSaveFilePicker({ suggestedName: 'planning-tds.json', types: [{ description: 'Sauvegarde Planning TDS', accept: { 'application/json': ['.json'] } }] }).then(function (h) {
      fs.handle = h; fs.name = h.name; fs.status = 'ok'; fs.error = '';
      fsRemember(h);
      return fsWrite().then(function () { fsPaint(); if (fs.status === 'ok') toast('Enregistrement automatique activé dans « ' + h.name + ' ».'); });
    }).catch(function (e) { if (e && e.name !== 'AbortError') toast('Impossible : ' + e.message); });
  }
  function fsOpen() {
    let h;
    window.showOpenFilePicker({ types: [{ description: 'Sauvegarde Planning TDS', accept: { 'application/json': ['.json'] } }] }).then(function (hs) {
      h = hs[0];
      return h.requestPermission({ mode: 'readwrite' });
    }).then(function (p) {
      if (p !== 'granted') { toast('Accès en écriture refusé.'); return; }
      const prev = { handle: fs.handle, name: fs.name };
      fs.handle = h; fs.name = h.name;
      return fsRead().then(function (r) {
        const d = r.data;
        if (validState(d) && hasData(d)) {
          const info = 'enregistré le ' + (d.changedAt ? new Date(d.changedAt).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : 'date inconnue') + ', ' + Object.keys(d.months || {}).length + ' mois générés, ' + (d.requests || []).length + ' demandes';
          if (hasData(state) && !confirm('Le fichier « ' + h.name + ' » contient un planning (' + info + ').\n\nOK : charger ce fichier ; il remplace les données de ce navigateur et sera ensuite tenu à jour automatiquement.\nAnnuler : ne pas utiliser ce fichier.')) { fs.handle = prev.handle; fs.name = prev.name; return; }
          return fsRemember(h).then(function () { fsLoad(r.text, d); });
        }
        if (d === undefined && r.text.trim() && !confirm('« ' + h.name + ' » n\'est pas une sauvegarde du Planning TDS. L\'écraser avec vos données ?')) { fs.handle = prev.handle; fs.name = prev.name; return; }
        fs.status = 'ok'; fs.error = '';
        return fsRemember(h).then(fsWrite).then(function () { toast('Enregistrement automatique activé dans « ' + h.name + ' ».'); fsPaint(); });
      });
    }).catch(function (e) { if (e && e.name !== 'AbortError') toast('Impossible : ' + e.message); });
  }
  function fsOff() {
    if (!confirm('Arrêter l\'enregistrement automatique dans « ' + fs.name + ' » ?\n\nLe fichier est conservé tel quel ; les données restent aussi dans ce navigateur.')) return;
    clearTimeout(fsTimer); fsForget();
    fs.handle = null; fs.name = ''; fs.status = 'off'; fs.error = ''; fs.savedAt = 0;
    fsPaint(); toast('Enregistrement automatique arrêté.');
  }
  function fsNoticeHtml() {
    if (fs.status === 'prompt') return '<div class="notice"><span>🔗 <b>Enregistrement automatique en pause.</b> Le navigateur demande votre accord pour accéder de nouveau au fichier « ' + esc(fs.name) + ' » (les données plus récentes du fichier seront chargées).</span><button class="btn" data-act="fs-reconnect">Reconnecter le fichier</button></div>';
    if (fs.status === 'error') return '<div class="notice warnbox"><span>⚠ <b>Enregistrement automatique impossible</b> (' + esc(fs.error) + '). Vos données restent dans ce navigateur.</span><button class="btn" data-act="fs-reconnect">Réessayer</button></div>';
    return '';
  }
  function fsCardHtml() {
    let h = '<div class="card"><h2 style="margin-top:0">💾 Enregistrement automatique dans un dossier</h2>';
    if (!fs.supported) return h + '<p>Fonction disponible dans <b>Chrome</b> ou <b>Edge</b> sur ordinateur (Safari et Firefox ne permettent pas à une page web d\'écrire dans un dossier). Ici, utilisez l\'export manuel ci-dessous.</p></div>';
    if (fs.status === 'off') h += '<p>Désactivé : les données ne vivent que dans ce navigateur.</p><div class="row"><button class="btn" data-act="fs-create">Créer le fichier de sauvegarde…</button><button class="btn sec" data-act="fs-open">Utiliser un fichier existant…</button></div>';
    else if (fs.status === 'ok') h += '<p class="good">✓ Activé : chaque modification est enregistrée dans « <b>' + esc(fs.name) + '</b> » — <span id="fs-saved">' + fsSavedText() + '</span>.</p><div class="row"><button class="btn sec" data-act="fs-now">Enregistrer maintenant</button><button class="btn sec" data-act="fs-open">Changer de fichier…</button><button class="btn sec danger" data-act="fs-off">Arrêter</button></div>';
    else if (fs.status === 'prompt') h += '<p class="warn">En pause : le navigateur demande votre accord pour accéder à « <b>' + esc(fs.name) + '</b> ».</p><div class="row"><button class="btn" data-act="fs-reconnect">Reconnecter le fichier</button><button class="btn sec danger" data-act="fs-off">Arrêter</button></div>';
    else h += '<p class="bad">⚠ Erreur avec « ' + esc(fs.name) + ' » : ' + esc(fs.error) + '</p><div class="row"><button class="btn" data-act="fs-reconnect">Réessayer</button><button class="btn sec" data-act="fs-open">Choisir un autre fichier…</button><button class="btn sec danger" data-act="fs-off">Arrêter</button></div>';
    return h + '<p class="muted">Choisissez un fichier, par exemple dans <b>iCloud Drive</b> (hors du dossier du dépôt GitHub : il est nominatif). Chaque modification y est enregistrée quelques instants après, et le fichier est relu à chaque ouverture de l\'appli : s\'il est plus récent (modifié depuis un autre navigateur ou un autre Mac), ses données sont chargées automatiquement. Sur un nouveau navigateur ou un autre Mac, ouvrez l\'appli dans Chrome ou Edge, puis « Utiliser un fichier existant… ». Quand Chrome demande l\'accès au fichier, choisissez <b>« Autoriser à chaque visite »</b> pour que tout se fasse sans clic. Évitez d\'avoir l\'appli ouverte dans deux navigateurs en même temps : le dernier qui enregistre l\'emporte.</p></div>';
  }
  window.addEventListener('pagehide', function () { if (fsTimer) fsWrite(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden' && fsTimer) fsWrite(); });
  function fsInit() {
    try {
      const loaded = sessionStorage.getItem('tds-fs-loaded');
      if (loaded) {
        sessionStorage.removeItem('tds-fs-loaded');
        const o = JSON.parse(loaded);
        toast('Données chargées automatiquement depuis « ' + o.name + ' »' + (o.at ? ' (enregistrées le ' + new Date(o.at).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) + ')' : '') + '.');
      }
    } catch (e) { /* ignore */ }
    if (!fs.supported) return;
    idbKv('readonly', function (st) { return st.get('fileHandle'); }).then(function (h) {
      if (!h || typeof h.queryPermission !== 'function') return;
      fs.handle = h; fs.name = h.name;
      return h.queryPermission({ mode: 'readwrite' }).then(function (p) {
        if (p === 'granted') return fsSync();
        fs.status = 'prompt'; fsPaint();
      });
    }).catch(function () { /* IndexedDB indisponible : fonction inactive */ });
  }

  /* ---------- Thème clair / sombre ---------- */
  function currentTheme() {
    const a = document.documentElement.getAttribute('data-theme');
    if (a) return a;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function paintThemeBtn() { $('#theme-btn').textContent = currentTheme() === 'dark' ? '☀️ Mode clair' : '🌙 Mode sombre'; }
  $('#theme-btn').addEventListener('click', function () {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('tds-theme', next); } catch (e) { /* ignore */ }
    paintThemeBtn();
  });
  paintThemeBtn();

  // Mois antérieurs à janvier 2027 (anciennes données) : retirés, récupérables avec ↶ Annuler tant que la page est ouverte.
  function dropBefore2027() {
    const old = Object.keys(state.months).filter(function (m) { return m < FIRST_MONTH; });
    if (!old.length) return 0;
    pushUndo('retrait des mois antérieurs à janvier 2027');
    old.forEach(function (m) { delete state.months[m]; });
    if (state.cfg.cycle.anchor < FIRST_DAY) state.cfg.cycle.anchor = FIRST_DAY;
    return old.length;
  }
  const dropped = dropBefore2027();
  if (dropped) { save(); ui.month = startMonth(); }
  render();
  if (dropped) toast(dropped + ' mois antérieur(s) à janvier 2027 retiré(s) : le planning commence en janvier 2027 (↶ Annuler pour les récupérer).');
  if (ndsUpdated !== false) {
    // permet ↶ Annuler : on empile l'état avant la mise à jour
    const before = JSON.parse(JSON.stringify(state)); before.cfg.cycle.optionPeriods = JSON.parse(ndsUpdated); // ndsVersion conservé : annuler garde les anciennes dates
    undoStack.push({ label: 'mise à jour des périodes d\'option 2027', data: JSON.stringify(before) }); paintUndo();
    if (sortedMonths().length) markStale(sortedMonths()[0], 'les périodes d\'option ont été mises à jour');
    save(); render();
    toast('Périodes d\'option 2027 de la note de service enregistrées : du 13/01 au 23/07 et du 01/09 au 17/12 (le reste de l\'année en période creuse). ↶ Annuler pour revenir aux anciennes.');
  }
  if (countersMig && !migrated) save();
  if (migrated) { save(); toast('Pondération « Nuit » passée de 4 à 8 (nouveau réglage par défaut, rattrapage des nuits sur l\'année). Modifiable dans Paramètres.'); }
  fsBooted = true;
  fsInit(); // enregistrement automatique : relit le fichier choisi (chargé s'il est plus récent)
})();
