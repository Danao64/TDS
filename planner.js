/* Moteur de génération de planning — équipe en cycle (J1 / J2 / J3-N / OFF…).
 * Module sans dépendance : fonctionne dans le navigateur (window.Planner) et sous Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Planner = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Saisonnalité 2027 (note de service TDS LFBO 2027, § 1.2) ----------
   * Périodes « normales, avec TDS Option 1 » = périodes d'option (J0 / JE) ; le reste de l'année est en période creuse. */
  const DEFAULT_OPTION_PERIODS = [
    { from: '2027-01-13', to: '2027-07-23' },
    { from: '2027-09-01', to: '2027-12-17' }
  ];

  /* ---------- Tableaux horaires (note de service TDS LFBO 2027, vacations élémentaires J1-1 … J3-10) ----------
   * Période d'option (avec J0 / JE), pages 3 à 5 : grille « NORMALE AVEC TDS OPTION 1 ». */
  const DEFAULT_TABLES = {
    weekday: {
      J1: ['07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '06:00-15:00', '08:00-16:00', '07:00-15:00', '07:00-15:00', '07:00-15:00'],
      J2: ['12:00-20:00', '09:00-17:30', '11:30-20:00', '12:00-20:30', '12:00-20:30', '10:00-18:00', '10:00-18:30', '11:30-20:00', '11:30-20:00', '11:30-20:00'],
      J3: ['20:00-07:00', '20:00-07:00', '20:00-07:00', '16:00-00:00', '15:30-00:00', '15:30-00:00', '16:00-00:00', '15:30-00:00', '15:30-00:00', '15:30-00:00']
    },
    saturday: {
      J1: ['07:00-14:30', '07:00-14:30', '07:00-14:30', '07:00-14:30', '08:00-14:30', '07:00-14:30', '07:00-16:00', '07:00-14:30', '07:00-14:30', '07:00-14:30'],
      J2: ['12:00-20:00', '08:00-16:00', '12:00-20:00', '13:00-20:00', '11:30-19:30', '13:00-20:00', '12:00-20:00', '12:00-20:00', '12:00-20:00', '12:00-20:00'],
      J3: ['20:00-07:00', '20:00-07:00', '20:00-07:00', '17:00-00:00', '17:00-00:00', '17:00-00:00', '17:00-00:00', '17:00-00:00', '17:00-00:00', '17:00-00:00']
    },
    sunday: {
      J1: ['07:00-14:30', '07:00-14:30', '07:00-14:30', '07:00-14:30', '08:00-15:30', '07:00-14:30', '07:00-14:30', '07:00-14:30', '07:00-14:30', '07:00-14:30'],
      J2: ['12:00-20:00', '12:00-19:30', '12:30-20:00', '13:00-20:30', '10:00-17:30', '08:00-14:30', '12:30-20:00', '12:30-20:00', '12:30-20:00', '12:30-20:00'],
      J3: ['20:00-07:00', '20:00-07:00', '20:00-07:00', '16:00-00:00', '16:30-00:00', '17:00-00:00', '16:00-00:00', '16:00-00:00', '16:00-00:00', '16:00-00:00']
    }
  };

  // Période creuse (hors période d'option, « TDS socle hors option 1 »), pages 6 à 8.
  const DEFAULT_TABLES_CREUSE = {
    weekday: {
      J1: ['07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '06:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00'],
      J2: ['11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '10:00-19:00', '09:00-18:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00'],
      J3: ['20:00-07:00', '20:00-07:00', '20:00-07:00', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00']
    },
    saturday: {
      J1: ['07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '08:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00'],
      J2: ['11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '08:00-17:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00'],
      J3: ['20:00-07:00', '20:00-07:00', '20:00-07:00', '15:00-00:00', '16:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00']
    },
    sunday: {
      J1: ['07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '08:00-16:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00', '07:00-15:00'],
      J2: ['11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '08:30-16:00', '11:00-20:00', '11:00-20:00', '11:00-20:00', '11:00-20:00'],
      J3: ['20:00-07:00', '20:00-07:00', '20:00-07:00', '15:00-00:00', '17:00-00:00', '16:30-23:30', '15:00-00:00', '15:00-00:00', '15:00-00:00', '15:00-00:00']
    }
  };
  // Grille du jour : période d'option → cfg.tables ; sinon période creuse → cfg.tablesCreuse.
  function tablesFor(cfg, k) {
    return inPeriods(k, cfg.cycle && cfg.cycle.optionPeriods) ? cfg.tables : (cfg.tablesCreuse || DEFAULT_TABLES_CREUSE);
  }
  // Horaire du J0 (JE de la note de service) : 10h00-18h30 du lundi au samedi, 10h00-18h00 le dimanche et les fériés.
  function j0RangeFor(cfg, dt) {
    return dt === 'sunday' ? (cfg.j0RangeSunday || '10:00-18:00') : (cfg.j0Range || '10:00-18:30');
  }
  function periodOf(cfg, k) { return inPeriods(k, cfg.cycle && cfg.cycle.optionPeriods) ? 'option' : 'creuse'; }

  /* ---------- Quotas d'absences et besoin de couverture (note de service TDS LFBO 2027, page 9) ----------
   * « Période normale » de la note = période d'option ; sinon période creuse.
   * Alpha : nombre d'absences accordables par vacation selon le cardinal d'équipe (nombre d'agents hors renforts).
   * Bêta : pris d'abord par les formations, puis par les récups RS (décision de Damien, 26/11/2026) ; ce qui ne tient
   *   pas sur bêta est décompté sur alpha. La partie entière de bêta vaut des places chaque jour ; les parties
   *   fractionnaires (0,66) sont mises en commun sur le cycle et arrondies à l'entier supérieur (2 × 0,66 → 2 places,
   *   3 × 0,66 → 2 places), utilisables les jours concernés. Aucune place sur bêta en cardinal 6.
   * Un alpha peut dépendre de la vacation (période creuse, cardinal 8, samedi / dimanche). */
  const DEFAULT_QUOTAS = {
    normal: {
      8: { weekday: { alpha: 2, beta: 1 }, saturday: { alpha: 3, beta: 0 }, sunday: { alpha: 3, beta: 0 } },
      7: { weekday: { alpha: 2, beta: 0.66 }, saturday: { alpha: 3, beta: 0 }, sunday: { alpha: 3, beta: 0 } },
      6: { weekday: { alpha: 2, beta: 0.66 }, saturday: { alpha: 2, beta: 0 }, sunday: { alpha: 2, beta: 0 } }
    },
    creuse: {
      8: { weekday: { alpha: 3, beta: 0 }, saturday: { alpha: { J1: 4, J2: 3, J3: 4 }, beta: 0 }, sunday: { alpha: { J1: 4, J2: 4, J3: 3 }, beta: 0 } },
      7: { weekday: { alpha: 3, beta: 0 }, saturday: { alpha: 3, beta: 0 }, sunday: { alpha: 3, beta: 0 } },
      6: { weekday: { alpha: 2, beta: 0 }, saturday: { alpha: 2, beta: 0 }, sunday: { alpha: 2, beta: 0 } }
    }
  };
  // Valeur du BC (besoin de couverture) par vacation : en dessous, l'effectif est « dégradé » (§ 2.9).
  const DEFAULT_BC = {
    normal: { weekday: { J1: 7, J2: 7, J3: 7 }, saturday: { J1: 5, J2: 6, J3: 5 }, sunday: { J1: 5, J2: 6, J3: 6 } },
    creuse: { weekday: { J1: 6, J2: 6, J3: 6 }, saturday: { J1: 5, J2: 6, J3: 5 }, sunday: { J1: 5, J2: 6, J3: 6 } }
  };
  // Types d'absence décomptés sur le quota (réglable) : congés, récups et formations ; autres absences non comptées.
  const DEFAULT_QUOTA_TYPES = ['CF', 'CYC', 'EXC', 'RS', 'RMT', 'RPT', 'REC', 'FORM']; // EXC : congé exceptionnel, sur alpha (Damien, 24/12/2026)
  function quotaKey(cfg, k) { return periodOf(cfg, k) === 'option' ? 'normal' : 'creuse'; }
  // Cardinal d'équipe : réglé dans les paramètres (cfg.cardinal), sinon nombre d'agents hors renforts.
  function cardinalOf(cfg) { return +cfg.cardinal > 0 ? +cfg.cardinal : cfg.agents.filter(function (a) { return !a.renfort; }).length; }
  // Quota du jour : { alpha, beta, cardinal } ou null si le cardinal n'est pas prévu par la note (6, 7 ou 8).
  function quotaFor(cfg, k, role, dt) {
    const card = cardinalOf(cfg), q = ((cfg.quotas || DEFAULT_QUOTAS)[quotaKey(cfg, k)] || {})[card];
    if (!q || !q[dt]) return null;
    const a = q[dt].alpha;
    return { alpha: typeof a === 'object' ? a[role] : a, beta: q[dt].beta || 0, cardinal: card };
  }
  function bcFor(cfg, k, role, dt) {
    const b = ((cfg.bc || DEFAULT_BC)[quotaKey(cfg, k)] || {})[dt];
    return b && b[role] !== undefined ? b[role] : null;
  }
  // Contrôle des quotas des jours d'un même cycle : days = [{ k, role, dayType, absTypes }] (absTypes = types des
  // agents absents, hors renforts). Renvoie { k: quota }. Formations puis RS d'abord sur bêta, le reste sur alpha.
  function quotaCycle(cfg, days) {
    const counted = cfg.quotaTypes || DEFAULT_QUOTA_TYPES, out = {};
    const rows = days.map(function (d) {
      const q = quotaFor(cfg, d.k, d.role, d.dayType);
      if (!q || q.alpha === undefined) return null;
      const r = { k: d.k, q: q, form: 0, rs: 0, other: 0, formBeta: 0, rsBeta: 0 };
      d.absTypes.forEach(function (t) { if (counted.indexOf(t) < 0) return; if (t === 'FORM') r.form++; else if (t === 'RS') r.rs++; else r.other++; });
      r.slots = q.cardinal === 6 ? 0 : Math.floor(q.beta);
      r.frac = q.cardinal === 6 ? 0 : q.beta - Math.floor(q.beta);
      // places entières du jour : formations d'abord, puis RS
      r.formBeta = Math.min(r.form, r.slots); r.rsBeta = Math.min(r.rs, r.slots - r.formBeta);
      return r;
    }).filter(Boolean);
    // places fractionnaires mises en commun sur le cycle (0,66 + 0,66 → 2), formations d'abord, puis RS, dans l'ordre des jours
    let pool = Math.ceil(rows.reduce(function (s, r) { return s + r.frac; }, 0) - 1e-9);
    const shared = pool;
    ['form', 'rs'].forEach(function (t) {
      rows.forEach(function (r) {
        if (!r.frac) return;
        const take = Math.min(pool, r[t] - r[t + 'Beta']);
        if (take > 0) { r[t + 'Beta'] += take; pool -= take; }
      });
    });
    rows.forEach(function (r) {
      const onBeta = r.formBeta + r.rsBeta, used = r.form + r.rs + r.other - onBeta; // décompté sur alpha
      out[r.k] = { alpha: r.q.alpha, beta: r.q.beta, betaSlots: r.slots, cycleBeta: r.frac ? shared : 0, cardinal: r.q.cardinal,
        used: used, onBeta: onBeta, formBeta: r.formBeta, rsBeta: r.rsBeta, over: Math.max(0, used - r.q.alpha) };
    });
    return out;
  }
  // Quotas de tous les jours de cycle (J1, J2, J3) de from à to, calculés cycle par cycle (cycles complets).
  function quotaRange(cfg, requests, from, to) {
    const out = {};
    if (!from || !to || to < from) return out;
    const f = cycleSpan(cfg, from)[0], t = cycleSpan(cfg, to)[1];
    const idx = indexRequests(cfg, requests, f, t, []), roles = buildRoles(cfg.cycle, f, t), hol = holidaySet(f, addDays(t, 1), cfg.holidays);
    const reg = cfg.agents.filter(function (a) { return !a.renfort; });
    let cur = null, group = [];
    const flush = function () { if (group.length) Object.assign(out, quotaCycle(cfg, group)); group = []; };
    for (let k = f, g = 0; k <= t && g < 900; k = addDays(k, 1), g++) {
      const c0 = cycleSpan(cfg, k)[0];
      if (c0 !== cur) { flush(); cur = c0; }
      const role = roles[k];
      if (role !== 'J1' && role !== 'J2' && role !== 'J3') continue;
      const absTypes = [];
      reg.forEach(function (a) { const key = a.id + '|' + k; if (idx.absent.has(key)) absTypes.push(idx.absType.get(key)); });
      group.push({ k: k, role: role, dayType: dayType(k, hol), absTypes: absTypes });
    }
    flush();
    return out;
  }
  // Quota d'un seul jour (sans les autres jours de son cycle : la part fractionnaire de bêta y vaut une place).
  function quotaCheck(cfg, k, role, dt, absTypes) {
    return quotaCycle(cfg, [{ k: k, role: role, dayType: dt, absTypes: absTypes }])[k] || null;
  }

  const DAY_TYPE_LABEL = { weekday: 'Lundi–vendredi', saturday: 'Samedi', sunday: 'Dimanche / férié' };

  /* ---------- Heures ---------- */
  function parseRange(str) {
    const parts = String(str).replace(/h/gi, ':').split('-').map(function (x) { return x.trim(); });
    if (parts.length !== 2) throw new Error('Plage horaire invalide : ' + str);
    const t = function (x) { const p = x.split(':'); return (+p[0]) * 60 + (+(p[1] || 0)); };
    const s = t(parts[0]);
    let e = t(parts[1]);
    if (e <= s) e += 1440;
    return { start: s, end: e, dur: e - s };
  }
  function fmtRange(str) {
    const r = parseRange(str);
    const f = function (m) { m = m % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + 'h' + String(m % 60).padStart(2, '0'); };
    return f(r.start) + '-' + f(r.end);
  }

  /* ---------- Dates (clé "AAAA-MM-JJ", calculs en UTC) ---------- */
  function parseKey(k) { const p = k.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); }
  function toKey(d) { return d.toISOString().slice(0, 10); }
  function addDays(k, n) { const d = parseKey(k); d.setUTCDate(d.getUTCDate() + n); return toKey(d); }
  function dow(k) { return parseKey(k).getUTCDay(); } // 0 = dimanche
  function daysBetween(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 864e5); }
  function monthRange(month) {
    const p = month.split('-').map(Number);
    const mm = String(p[1]).padStart(2, '0');
    const last = new Date(Date.UTC(p[0], p[1], 0)).getUTCDate();
    return [p[0] + '-' + mm + '-01', p[0] + '-' + mm + '-' + String(last).padStart(2, '0')];
  }
  function serialToKey(n) { return toKey(new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5)); }
  function normalizeDate(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v > 20000 ? serialToKey(v) : null;
    if (v instanceof Date) return toKey(new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())));
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
    m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/.exec(s);
    if (m) {
      const y = m[3].length === 2 ? '20' + m[3] : m[3];
      return y + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    }
    if (/^\d{5}$/.test(s)) return serialToKey(+s);
    return null;
  }

  /* ---------- Jours fériés français ---------- */
  function easter(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
    return toKey(new Date(Date.UTC(y, mo - 1, da)));
  }
  function frenchHolidays(y) {
    const e = easter(y);
    const f = function (m, d) { return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); };
    return [f(1, 1), addDays(e, 1), f(5, 1), f(5, 8), addDays(e, 39), addDays(e, 50), f(7, 14), f(8, 15), f(11, 1), f(11, 11), f(12, 25)];
  }
  function holidaySet(fromKey, toKey_, extra) {
    const set = new Set(extra || []);
    for (let y = +fromKey.slice(0, 4); y <= +toKey_.slice(0, 4); y++) frenchHolidays(y).forEach(function (k) { set.add(k); });
    return set;
  }
  function dayType(k, hol) {
    const d = dow(k);
    if (d === 6) return 'saturday';
    if (d === 0 || hol.has(k)) return 'sunday';
    return 'weekday';
  }

  /* ---------- Cycle ---------- */
  function inPeriods(k, periods) {
    return (periods || []).some(function (p) { return k >= p.from && k <= p.to; });
  }
  // anchor = premier jour d'un cycle (J1). Le cycle ne change jamais de longueur.
  // En période d'option, le dernier jour OFF juste avant un J1 devient J0.
  function buildRoles(cycle, fromKey, toKey_) {
    const roles = {};
    const end = addDays(toKey_, 1); // pour connaître le rôle du lendemain du dernier jour
    let pos = cycle.anchor, guard = 0;
    while (pos <= end && guard++ < 20000) {
      for (let i = 0; i < cycle.normal.length; i++) { roles[pos] = cycle.normal[i]; pos = addDays(pos, 1); }
    }
    Object.keys(roles).forEach(function (k) {
      if (k <= toKey_ && roles[k] === 'OFF' && roles[addDays(k, 1)] === 'J1' && inPeriods(k, cycle.optionPeriods)) roles[k] = 'J0';
    });
    return roles;
  }

  /* ---------- Créneaux & métriques ---------- */
  function slotMetrics(kind, rank, rangeStr, dType, cfg) {
    const r = parseRange(rangeStr);
    const m = { hours: r.dur / 60, night: 0, evening: 0, late: 0, early: 0, nightWE: 0, j0: 0 };
    if (kind === 'J3') {
      if (rank <= cfg.nightCount) { m.night = 1; if (dType !== 'weekday') m.nightWE = 1; } else m.evening = 1;
    }
    if (kind === 'J2' && r.end >= 20 * 60 + 30) m.late = 1;
    if (kind === 'J1' && r.start <= 6 * 60 + 30) m.early = 1;
    if (kind === 'J0') m.j0 = 1;
    return m;
  }
  function normValue(v) {
    return String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  }
  function matchesPref(value, m) {
    switch (normValue(value)) {
      case 'nuit': return !!m.night;
      case 'soiree': return !!m.evening;
      case 'tot': return !!m.early;
      case 'tard': return !!m.late;
      case 'j0': return !!m.j0;
      default: return false;
    }
  }

  const ZERO = function () { return { hours: 0, nights: 0, n1: 0, meal: 0, evenings: 0, nightWE: 0, late: 0, early: 0, j0: 0, r1: 0, cdtDays: 0, days: 0, weDays: 0, absDays: 0, prefOk: 0, prefKo: 0 }; };
  // « -1 » des chefs de tour (J1-1, J2-1, J3-1) : r1 au total (sans détail par vacation), sur cdtDays jours
  // travaillés (J1-J3) en tant que chef de tour. Équilibrés entre chefs de tour (décision de Damien, 29/11/2026).
  function addCdtSlot(c, isCdt, kind, rank, sign) {
    if (!isCdt || (kind !== 'J1' && kind !== 'J2' && kind !== 'J3')) return;
    c.cdtDays += sign;
    if (rank === 1) c.r1 += sign;
  }
  function addAssignment(c, m, dType) {
    c.hours += m.hours; c.nights += m.night; c.evenings += m.evening; c.nightWE += m.nightWE;
    c.late += m.late; c.early += m.early; c.j0 += m.j0; c.days += 1;
    if (dType !== 'weekday') c.weDays += 1;
  }

  /* ---------- Demandes ---------- */
  const TYPE_ALIASES = {
    // congés : fractionné (CF, type par défaut, ancien « C ») ou cycle complet (Cyc)
    c: 'CF', cf: 'CF', conge: 'CF', conges: 'CF', cp: 'CF', fractionne: 'CF', 'conge fractionne': 'CF',
    cyc: 'CYC', cycle: 'CYC', 'conge cycle': 'CYC',
    // congé exceptionnel (Damien, 24/12/2026)
    exc: 'EXC', exceptionnel: 'EXC', 'conge exceptionnel': 'EXC',
    // récupérations : RS, RMT, RPT (règles propres à venir) ; REC = récup non précisée (anciennes demandes)
    rs: 'RS', rmt: 'RMT', rpt: 'RPT',
    rec: 'REC', recup: 'REC', rcp: 'REC', recuperation: 'REC',
    form: 'FORM', formation: 'FORM',
    abs: 'ABS', absence: 'ABS', autre: 'ABS', indispo: 'ABS',
    am: 'AM', maladie: 'AM', 'arret maladie': 'AM', arret: 'AM',
    renfort: 'RENFORT',
    veut: 'VEUT', souhait: 'VEUT', souhaite: 'VEUT',
    evite: 'EVITE', evitement: 'EVITE',
    fixe: 'FIXE', impose: 'FIXE',
    cdt: 'CDT', 'chef de tour': 'CDT', chef: 'CDT'
  };
  function normalizeType(t) { return TYPE_ALIASES[normValue(t)] || null; }
  // AM = arrêt maladie (Damien, 03/12/2026) : absence imprévue, hors quotas alpha / bêta et hors règle « pas de J0 la veille »
  // EXC = congé exceptionnel (Damien, 24/12/2026) : un congé (pas de J0 la veille, mail « Congés »), décompté sur alpha
  // comme les autres congés, hors soldes annuels
  const ABSENCE_TYPES = ['CF', 'CYC', 'EXC', 'RS', 'RMT', 'RPT', 'REC', 'FORM', 'ABS', 'AM'];
  // Congés et récups : pas de J0 la veille (règle souple, Damien 26/11/2026)
  const LEAVE_TYPES = ['CF', 'CYC', 'EXC', 'RS', 'RMT', 'RPT', 'REC'];
  // Libellé affiché dans le planning (une formation affiche son code, ex. « GB »)
  const ABSENCE_CODE = { CF: 'CF', CYC: 'Cyc', EXC: 'Exc', RS: 'RS', RMT: 'RMT', RPT: 'RPT', REC: 'REC', FORM: 'FORM', ABS: 'ABS', AM: 'AM' };
  function absenceLabel(type, value) {
    const v = String(value || '').trim();
    return type === 'FORM' && v ? v : ABSENCE_CODE[type] || type;
  }
  // Cycle (6 jours, du J1 au 6e jour) contenant la date k
  function cycleSpan(cfg, k) {
    const L = cfg.cycle.normal.length, pos = ((daysBetween(cfg.cycle.anchor, k) % L) + L) % L, start = addDays(k, -pos);
    return [start, addDays(start, L - 1)];
  }
  // Période réellement couverte par une demande : un congé cycle s'étend aux cycles complets touchés.
  function requestSpan(cfg, r) {
    const type = normalizeType(r.type), from = normalizeDate(r.from);
    let to = normalizeDate(r.to) || from;
    if (!type || !from) return null;
    if (to < from) to = from;
    if (type === 'CYC') return { type: type, from: cycleSpan(cfg, from)[0], to: cycleSpan(cfg, to)[1] };
    return { type: type, from: from, to: to };
  }

  function indexRequests(cfg, requests, fromKey, toKey_, warnings) {
    const ids = {};
    cfg.agents.forEach(function (a) { ids[a.id.toUpperCase()] = a.id; });
    const idx = { absent: new Map(), absType: new Map(), renfort: new Set(), cdt: new Set(), prefs: new Map(), fixed: new Map() };
    const unknown = new Set();
    (requests || []).forEach(function (r) {
      const id = ids[String(r.agent || '').trim().toUpperCase()];
      if (!id) { if (r.agent) unknown.add(r.agent); return; }
      const sp = requestSpan(cfg, r);
      if (!sp) return;
      const type = sp.type, from = sp.from, to = sp.to;
      let k = from < fromKey ? fromKey : from;
      const end = to > toKey_ ? toKey_ : to;
      for (let n = 0; k <= end && n < 400; n++, k = addDays(k, 1)) {
        const key = id + '|' + k;
        if (ABSENCE_TYPES.indexOf(type) >= 0) { idx.absent.set(key, absenceLabel(type, r.value)); idx.absType.set(key, type); }
        else if (type === 'RENFORT') idx.renfort.add(key);
        else if (type === 'CDT') idx.cdt.add(key);
        else if (type === 'FIXE') idx.fixed.set(key, String(r.value || '').trim().toUpperCase());
        else {
          if (!idx.prefs.has(key)) idx.prefs.set(key, []);
          idx.prefs.get(key).push({ agent: id, type: type, value: normValue(r.value) });
        }
      }
    });
    if (unknown.size) warnings.push('Demandes ignorées, agent inconnu : ' + Array.from(unknown).join(', '));
    return idx;
  }

  /* ---------- Affectation optimale (algorithme hongrois) ---------- */
  function hungarian(cost) {
    const n = cost.length, m = cost[0].length, INF = 1e18;
    const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0);
    const p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Array(m + 1).fill(INF), used = new Array(m + 1).fill(false);
      do {
        used[j0] = true;
        const i0 = p[j0];
        let delta = INF, j1 = 0;
        for (let j = 1; j <= m; j++) {
          if (!used[j]) {
            const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
            if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
            if (minv[j] < delta) { delta = minv[j]; j1 = j; }
          }
        }
        for (let j = 0; j <= m; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const ans = new Array(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) ans[p[j] - 1] = j - 1;
    return ans;
  }
  function jitter(s) { // départage déterministe des égalités
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100003;
    return h / 100003 * 1e-4;
  }

  /* ---------- Compteurs ---------- */
  function computeCounters(days, cfg, base) {
    const out = {};
    cfg.agents.forEach(function (a) { out[a.id] = Object.assign(ZERO(), (base && base[a.id]) || {}); });
    (days || []).forEach(function (d) {
      Object.keys(d.assign || {}).forEach(function (id) {
        const a = d.assign[id];
        if (out[id]) {
          addAssignment(out[id], slotMetrics(a.kind, a.rank, a.range, d.dayType, cfg), d.dayType);
          addCdtSlot(out[id], !!(d.cdt && d.cdt[id]), a.kind, a.rank, 1);
          if (a.n1) out[id].n1 += 1;
          if (a.meal) out[id].meal += 1;
        }
      });
      Object.keys(d.absent || {}).forEach(function (id) { if (out[id]) out[id].absDays += 1; });
      (d.prefs || []).forEach(function (p) {
        if (!out[p.agent]) return;
        const a = d.assign && d.assign[p.agent];
        const j0pref = p.value === 'j0';
        if (j0pref !== (d.role === 'J0')) return; // souhaits J0 : seulement les jours de J0 (et inversement)
        let hit;
        if (j0pref) hit = !!(a && a.kind === 'J0');
        else { if (!a) return; hit = matchesPref(p.value, slotMetrics(a.kind, a.rank, a.range, d.dayType, cfg)); }
        const ok = p.type === 'VEUT' ? hit : !hit;
        if (ok) out[p.agent].prefOk += 1; else out[p.agent].prefKo += 1;
      });
    });
    return out;
  }

  // Jours « équivalents » pour l'équité : les absences comptent comme de la présence pour les charges
  // (nuits, N1, repas, soirées…) afin qu'un agent absent rattrape ensuite ; pas pour les heures
  // (un congé est crédité comme du temps de travail).
  function effDays(c, cfg, key) {
    const credit = cfg.absenceCredit === undefined ? 1 : +cfg.absenceCredit;
    return c.days + (key === 'hours' ? 0 : credit) * c.absDays;
  }
  // Dénominateur de l'équité : jours travaillés en tant que chef de tour pour les « -1 », sinon effDays.
  function eqDays(c, cfg, key) { return key.indexOf('r1') === 0 ? (c.cdtDays || 0) : effDays(c, cfg, key); }
  /* Référence d'équité. Les compteurs initiaux (c.ini, saisis dans Paramètres, sans nombre de jours) ne sont pas
   * rapportés aux jours travaillés : ce sont des écarts de départ, comme si tous les agents avaient travaillé autant
   * de jours avant le planning. Écart d'un agent = (initial - moyenne des initiaux) + (planifié - taux planifié × jours).
   * Un agent sans compteur initial pour ce critère (nouvel arrivant, nouveau chef de tour) part de l'équilibre.
   * Avant cette correction (30/11/2026), le taux d'équipe mélangeait initiaux et jours planifiés : en janvier, un seul
   * jour travaillé de plus « valait » une N1 entière et faussait la répartition. */
  function iniOf(c, key) { return (c && c.ini && +c.ini[key]) || 0; }
  function teamRef(counters, ids, cfg, keys) {
    const ref = { rate: {}, mean: {} };
    keys.forEach(function (key) {
      let s = 0, d = 0, si = 0, ni = 0;
      ids.forEach(function (id) {
        const c = counters[id]; if (!c) return;
        const ini = iniOf(c, key);
        s += (c[key] || 0) - ini; d += eqDays(c, cfg, key);
        if (ini > 0) { si += ini; ni++; }
      });
      ref.rate[key] = d ? s / d : 0;
      ref.mean[key] = ni ? si / ni : 0;
    });
    return ref;
  }
  function devFrom(c, key, ref, cfg) {
    const ini = iniOf(c, key);
    return (c[key] || 0) - ini - ref.rate[key] * eqDays(c, cfg, key) + (ini > 0 ? ini - ref.mean[key] : 0);
  }

  /* ---------- Génération d'un mois ---------- */
  // J2 tardifs et débuts tôt ne sont plus des critères d'équilibre (décision de Damien, 26/11/2026) : comptés pour information seulement.
  const DEFAULT_WEIGHTS = { hours: 0.125, night: 8, evening: 1, nightWE: 2, n1: 8, meal: 2, r1: 4, j2tot: 25, pref: 40, n1Extra: 40, gap: 160 };
  // Continuité avec le mois précédent (Damien, 25/12/2026) : les plafonds mensuels (1 N1, 1 repas, 3 nuits) sont aussi
  // regardés sur GAP_DAYS jours glissants à cheval sur le mois N-1 (règle souple, coût W.gap) ; le J0 évite un agent
  // qui l'a tenu dans les J0_GAP_DAYS jours avant le mois (départage à nombre de J0 égal). L'historique fourni à
  // generateMonth doit couvrir au moins GAP_DAYS jours (HISTORY_DAYS).
  // N1_GAP_SPREAD : la règle ne doit jamais amener l'écart de N1 entre agents (max − min, rapporté aux jours travaillés)
  // à 2 ou plus, et ne prive jamais de N1 l'agent nettement le moins servi qui n'en a pas encore ce mois (Damien, 25/12/2026).
  const GAP_DAYS = 24, J0_GAP_DAYS = 12, HISTORY_DAYS = 30, N1_GAP_SPREAD = 2; // 24 jours = 4 cycles (Damien, 25/12/2026)
  // Priorités d'équilibre (décision de Damien, 13/11/2026) : N1, nuits et repas passent avant tout le reste.
  // Poids utilisés par le lissage du mois à la place des pondérations ordinaires pour ces trois compteurs
  // (environ 100 fois plus lourds) : un échange qui les déséquilibre n'est jamais accepté pour gagner sur
  // les heures, les soirées ou les J2 tardifs. Mesuré sur 20 années simulées : mois avec un écart de 2 nuits
  // entre deux agents 10-12 % → 1-3 %, de 2 N1 10-14 % → 6-9 %, de 2 repas 10-20 % → 5-12 %.
  const DEFAULT_PRIORITY = { nights: 800, n1: 1600, meal: 800 };
  // Rythme de rattrapage : l'équité se fait sur l'année, pas en un mois. Au plus maxNightsMonth nuits par agent et par mois,
  // une N1 par mois (une 2e seulement exceptionnellement, coût n1Extra), jamais plus de maxN1Month ; au plus maxMealMonth
  // repas par agent et par mois (1 par défaut, décision de Damien du 30/11/2026).
  // Nuits rapportées à la présence (Damien, 30/11/2026) : sur le mois, au plus nightShare (la moitié par défaut, arrondi
  // au-dessus) des J3 où l'agent est présent, pour qu'un agent peu présent ne fasse pas toutes ses J3 de nuit
  // (ex. 4 J3 présents : 2 nuits, pas 3). Règle souple (SHARE_PENALTY), le rang 1 chef de tour reste prioritaire.
  const CAP_PENALTY = 1e4, SHARE_PENALTY = 1e4;
  // Le moins servi en N1 fait une N1 dans le mois (Damien, 25/12/2026) ; même règle pour le repas et le J0 (Damien,
  // 26/12/2026 : le moins servi en repas fait un repas, le moins servi en J0 un J0, sauf s'il l'a fait au cycle précédent).
  // Règle générale, dans la mesure du possible
  // (sous les plafonds de nuits et la part de nuits), alerte sinon. LEAST_GAP : retard minimal sur le plus servi pour
  // qu'elle joue (à égalité, rien à rattraper).
  // CYCLE_N1_DAYS : N1 « au cycle précédent » = au plus un cycle (6 jours) avant le J3 regardé.
  const LEAST_PENALTY = 5e3, LEAST_GAP = 0.5, CYCLE_N1_DAYS = 7;
  // Jamais deux N1 de suite au même agent (N1 au J3 du cycle précédent, mois précédent compris) dès qu'un autre agent
  // de nuit peut la prendre sans dépasser le plafond de N1 (Damien, 26/12/2026). CONSEC_PENALTY : choix de la N1 ;
  // CONSEC_REFINE : lissage (plus que ce qu'il peut gagner sur l'équité des N1, moins que le plafond mensuel).
  // Même règle pour le repas (Damien, 26/12/2026) : jamais deux repas de suite, sous le plafond mensuel de repas.
  const CONSEC_PENALTY = 1e5, CONSEC_REFINE = 2e4;
  function caps(cfg) {
    return { nights: cfg.maxNightsMonth === undefined ? 3 : +cfg.maxNightsMonth, n1: cfg.maxN1Month === undefined ? 2 : +cfg.maxN1Month,
      meal: cfg.maxMealMonth === undefined ? 1 : +cfg.maxMealMonth, share: cfg.nightShare === undefined ? 0.5 : +cfg.nightShare,
      j0: cfg.maxJ0Month === undefined ? 1 : +cfg.maxJ0Month, // au plus 1 J0 par agent et par mois (Damien, 26/12/2026)
      // au moins 3 cycles entre deux N1 (ou deux repas) d'un même agent (Damien, 26/12/2026 : « au moins 3 ou 4 cycles »)
      gapCycles: cfg.minGapCycles === undefined ? 3 : Math.min(5, Math.max(1, +cfg.minGapCycles)) }; // 5 cycles = HISTORY_DAYS
  }
  // ratio = part de nuits que le mois impose à l'équipe (postes de nuit / présences en J3) : si elle dépasse nightShare
  // (petite équipe, absences), c'est elle qui sert de limite.
  // Jamais toutes les J3 présentes de nuit (au plus présentes - 1, dès 2 J3 présentes).
  function nightShareCap(cfg, presentJ3, ratio) {
    const C = caps(cfg);
    let n = Math.ceil(Math.max(C.share, ratio || 0) * presentJ3 - 1e-9);
    if (presentJ3 >= 2) n = Math.min(n, presentJ3 - 1);
    return Math.min(C.nights, Math.max(1, n));
  }

  function earlyLimit(cfg) {
    const m = /^(\d{1,2})[:h](\d{2})?$/i.exec(String(cfg.j2EarlyMax || '10:00').trim());
    return m ? (+m[1]) * 60 + (+(m[2] || 0)) : 600;
  }
  function isEarlyJ2(a, cfg) { return !!a && a.kind === 'J2' && parseRange(a.range).start <= earlyLimit(cfg); }

  // history : jours déjà générés juste avant le mois (pour les règles qui regardent en arrière).
  // prevByDate : jours du même mois déjà générés (pour conserver les vacations verrouillées).
  function generateMonth(cfg, requests, base, month, prevByDate, history) {
    const range = monthRange(month), from = range[0], to = range[1], next = addDays(to, 1);
    const warnings = [];
    const W = Object.assign({}, DEFAULT_WEIGHTS, cfg.weights || {});
    const hol = holidaySet(from, next, cfg.holidays);
    const roles = buildRoles(cfg.cycle, from, to);
    if (cfg.cycle.anchor > from) warnings.push('La date d\'ancrage du cycle (' + cfg.cycle.anchor + ') est postérieure au début du mois : les jours précédents sont considérés OFF.');
    const idx = indexRequests(cfg, requests, from, next, warnings);
    const quotas = quotaRange(cfg, requests, from, to); // quotas d'absences, bêta mis en commun par cycle
    const regular = cfg.agents.filter(function (a) { return !a.renfort; }).map(function (a) { return a.id; });
    const renfortIds = new Set(cfg.agents.filter(function (a) { return a.renfort; }).map(function (a) { return a.id; }));
    const counters = {};
    cfg.agents.forEach(function (a) { counters[a.id] = Object.assign(ZERO(), (base && base[a.id]) || {}); });
    const agentById = {};
    cfg.agents.forEach(function (a) { agentById[a.id] = a; });
    const cdtOf = function (id, k) { return !!(agentById[id] && agentById[id].cdt) || idx.cdt.has(id + '|' + k); };
    const limit = earlyLimit(cfg);
    const byDate = {};
    (history || []).forEach(function (d) { byDate[d.date] = d; });
    // N1, repas, nuits et J0 de chaque agent dans les jours générés avant le mois (fenêtre glissante, Damien 25/12/2026)
    const before = {};
    (history || []).forEach(function (d) {
      if (d.date >= from || daysBetween(d.date, from) > GAP_DAYS) return;
      Object.keys(d.assign || {}).forEach(function (id) {
        const a = d.assign[id], h = before[id] = before[id] || { n1: [], meal: [], night: [], j0: [] };
        if (a.n1) h.n1.push(d.date);
        if (a.meal) h.meal.push(d.date);
        if (a.kind === 'J3' && a.rank <= cfg.nightCount) h.night.push(d.date);
        if (d.role === 'J0') h.j0.push(d.date);
      });
    });
    // nombre de f (n1, meal, night, j0) de l'agent le mois d'avant, à moins de span jours du jour k
    const nearBefore = function (id, f, k, span) { const h = before[id]; return h ? h[f].filter(function (z) { return daysBetween(z, k) < (span || GAP_DAYS); }).length : 0; };
    // agent nettement le moins servi en N1 ou en repas (key ; au moins une demi-N1 / un demi-repas derrière tous les
    // autres) et sans N1 / repas ce mois (held = 1 : sans compter celui qu'il tient en ce moment, pour le lissage) :
    // la règle du mois précédent ne l'en écarte pas, sauf s'il l'a fait au cycle précédent
    const monthOf = function (key) { return key === 'n1' ? monthN1 : monthMeal; };
    const keyLeast = function (key, id, held, k) {
      if (monthOf(key)[id] - (held || 0) > 0) return false;
      if (k && prevCycle(id, k, key)) return false; // trop récent (écart minimum en cycles)
      const ref = teamRef(counters, regular, cfg, [key]), d = devFrom(counters[id], key, ref, cfg) - (held || 0);
      return regular.every(function (r) { return r === id || devFrom(counters[r], key, ref, cfg) - d >= 0.5; });
    };
    const gapKey = function (key, id, k, held) { const n = renfortIds.has(id) ? 0 : nearBefore(id, key, k); return n && !keyLeast(key, id, held, k) ? n * W.gap : 0; };
    const gapN1 = function (id, k, held) { return gapKey('n1', id, k, held); };
    const gapMeal = function (id, k, held) { return gapKey('meal', id, k, held); };
    // nuit de trop sur 30 jours glissants : nuits du mois d'avant encore dans la fenêtre + nuits du mois déjà faites
    // N1 (f = 'n1') ou repas (f = 'meal') tenu par l'agent trop récemment : moins de CAP.gapCycles cycles avant le J3 k
    // (3 cycles par défaut : pas aux 2 J3 précédents), mois précédent compris (Damien, 26/12/2026)
    const restDays = function () { return CAP.gapCycles * cfg.cycle.normal.length; };
    const prevCycle = function (id, k, f) {
      for (let b = 1, n = restDays(); b < n; b++) { const d = byDate[addDays(k, -b)]; if (d && d.role === 'J3' && d.assign[id] && d.assign[id][f]) return true; }
      return false;
    };
    const prevCycleN1 = function (id, k) { return prevCycle(id, k, 'n1'); };
    const gapNight = function (id, k, done) { return !renfortIds.has(id) && nearBefore(id, 'night', k) && nearBefore(id, 'night', k) + done >= CAP.nights ? W.gap : 0; };
    const days = [];
    const CAP = caps(cfg);
    const monthN = {}, monthN1 = {}, monthMeal = {}, monthJ0 = {}; // nuits, N1, repas et J0 de chaque agent dans le mois
    cfg.agents.forEach(function (a) { monthN[a.id] = 0; monthN1[a.id] = 0; monthMeal[a.id] = 0; monthJ0[a.id] = 0; });
    const n1Cost = function (id, cnt) { const c = cnt === undefined ? monthN1[id] : cnt; return c >= CAP.n1 ? CAP_PENALTY : (c >= 1 ? W.n1Extra : 0); };
    const mealCost = function (id) { return monthMeal[id] >= CAP.meal ? CAP_PENALTY : 0; }; // plafond mensuel de repas
    const pinned = {}; // date -> agents dont la vacation est imposée ou verrouillée (intouchables au lissage)

    function availability(k) {
      const avail = [], absent = {}, absType = {};
      cfg.agents.forEach(function (a) {
        const key = a.id + '|' + k;
        if (idx.absent.has(key)) {
          // congé cycle : affiché seulement sur les jours officiellement travaillés (J1, J2, J3) ;
          // le 6e jour (J0 en période d'option), l'agent n'est pas disponible mais rien n'est affiché
          if (idx.absType.get(key) === 'CYC' && roles[k] !== 'J1' && roles[k] !== 'J2' && roles[k] !== 'J3') return;
          absent[a.id] = idx.absent.get(key); absType[a.id] = idx.absType.get(key); return;
        }
        if (renfortIds.has(a.id) && !idx.renfort.has(key)) return;
        avail.push(a.id);
      });
      return { avail: avail, absent: absent, absType: absType };
    }
    // J3 du mois où chaque agent est présent, et nuits qu'il peut faire en conséquence (règle souple)
    const presJ3 = {}, shareCap = {};
    cfg.agents.forEach(function (a) { presJ3[a.id] = 0; });
    for (let k = from; k <= to; k = addDays(k, 1)) if (roles[k] === 'J3') availability(k).avail.forEach(function (id) { presJ3[id] += 1; });
    let j3Days = 0, j3Pres = 0;
    for (let k = from; k <= to; k = addDays(k, 1)) if (roles[k] === 'J3') j3Days++;
    regular.forEach(function (id) { j3Pres += presJ3[id]; });
    const teamShare = j3Pres ? cfg.nightCount * j3Days / j3Pres : 0;
    cfg.agents.forEach(function (a) { shareCap[a.id] = nightShareCap(cfg, presJ3[a.id], teamShare); });
    // agents les moins servis au début du mois, présents sur au moins un jour concerné (J3 pour la N1 et le repas,
    // J0 pour le J0) : ils doivent en faire un ce mois (Damien, 25-26/12/2026). S'ils ont fait la N1 / le repas au cycle
    // précédent, pas au J3 suivant (prevCycle) mais plus tard dans le mois (Damien, 26/12/2026) ; J0 : dispensés du mois.
    // N1 et repas : écart rapporté aux jours travaillés (dev) ; J0 : nombre de J0 (tour de rôle), retard d'au moins 1.
    const leastOf = function (key, role, gap) {
      const out = {};
      const pres = regular.filter(function (id) { for (let k = from; k <= to; k = addDays(k, 1)) if (roles[k] === role && availability(k).avail.indexOf(id) >= 0) return true; return false; });
      if (!pres.length) return out;
      const ref0 = key === 'j0' ? null : teamRef(counters, regular, cfg, [key]), dv = {};
      regular.forEach(function (id) { dv[id] = key === 'j0' ? counters[id].j0 : devFrom(counters[id], key, ref0, cfg); });
      const lo = Math.min.apply(null, pres.map(function (id) { return dv[id]; })), hi = Math.max.apply(null, regular.map(function (id) { return dv[id]; }));
      if (hi - lo < gap) return out;
      let first = null; for (let k = from; k <= to && !first; k = addDays(k, 1)) if (roles[k] === role) first = k;
      pres.forEach(function (id) {
        if (key === 'j0' && first && nearBefore(id, key, first, CYCLE_N1_DAYS)) return; // J0 tenu au cycle précédent
        if (dv[id] <= lo + 0.25 && hi - dv[id] >= gap) out[id] = true;
      });
      return out;
    };
    const leastN1 = leastOf('n1', 'J3', LEAST_GAP), leastMeal = leastOf('meal', 'J3', LEAST_GAP), leastJ0 = leastOf('j0', 'J0', 1);
    // bonus pour sa 1re N1 / son 1er repas du mois ; entre plusieurs moins servis, d'abord celui qui a déjà fait le plus
    // de nuits ce mois (il lui reste le moins d'occasions avant le plafond)
    const leastCost = function (id) { return leastN1[id] && monthN1[id] === 0 ? -LEAST_PENALTY - 50 * monthN[id] : 0; };
    const leastMealCost = function (id) { return leastMeal[id] && monthMeal[id] === 0 ? -LEAST_PENALTY - 50 * monthN[id] : 0; };
    const overShare = function (id, n) { return renfortIds.has(id) ? 0 : Math.max(0, (n === undefined ? monthN[id] + 1 : n) - shareCap[id]); };
    function applyAssign(day, id, kind, rank, rangeStr) {
      day.assign[id] = { slot: kind === 'J0' ? 'J0' : kind + '-' + rank, kind: kind, rank: rank, range: rangeStr };
      const m = slotMetrics(kind, rank, rangeStr, day.dayType, cfg);
      addAssignment(counters[id], m, day.dayType);
      addCdtSlot(counters[id], !!day.cdt[id], kind, rank, 1);
      monthN[id] += m.night;
      if (kind === 'J0') monthJ0[id] += 1;
    }
    function flag(day, id, f) { day.assign[id][f] = true; counters[id][f] += 1; if (f === 'n1') monthN1[id] += 1; if (f === 'meal') monthMeal[id] += 1; }

    // Résout les vacations J1/J2/J3 d'un jour SANS modifier les compteurs (sert aussi aux simulations).
    function solve(k, dt, kind, avail, fixedList, opts) {
      opts = opts || {};
      const out = { items: [], warnings: [] };
      const table = tablesFor(cfg, k)[dt][kind], n = avail.length;
      const rangeOf = function (rank) { return table[Math.min(rank, table.length) - 1]; };
      if (n > table.length) out.warnings.push('Plus d\'agents (' + n + ') que d\'horaires définis (' + table.length + ') : le dernier horaire est répété.');
      const slots = [];
      for (let r = 1; r <= n; r++) slots.push({ rank: r, range: rangeOf(r) });
      const fixedRank = new Set(), taken = {}, free = [];
      (fixedList || []).forEach(function (f) { fixedRank.add(f.rank); taken[f.id] = true; f.pinned = true; out.items.push(f); });
      avail.forEach(function (id) {
        if (taken[id]) return;
        const f = idx.fixed.get(id + '|' + k);
        if (f) {
          const mm = /^(J[123])-(\d+)$/.exec(f);
          if (mm && mm[1] === kind && +mm[2] <= n && !fixedRank.has(+mm[2])) {
            fixedRank.add(+mm[2]);
            out.items.push({ id: id, rank: +mm[2], range: rangeOf(+mm[2]), pinned: true });
            return;
          }
          out.warnings.push('Créneau imposé « ' + f + ' » inapplicable pour ' + id + ' ce jour.');
        }
        free.push(id);
      });
      const freeSlots = slots.filter(function (s) { return !fixedRank.has(s.rank); });

      // taux d'équipe (hors renforts) : l'écart se mesure par jour travaillé (N1 et repas compris : chaque agent,
      // chef de tour ou non, doit en faire autant)
      const ref = teamRef(counters, regular, cfg, ['hours', 'nights', 'evenings', 'nightWE', 'n1', 'meal', 'r1']);
      const dev = function (id, key) { return renfortIds.has(id) ? 0 : devFrom(counters[id], key, ref, cfg); };

      if (free.length) {
        const needCdt = !fixedRank.has(1);
        const cdtFree = free.some(function (id) { return cdtOf(id, k); });
        const cost = free.map(function (id) {
          return freeSlots.map(function (s) {
            const m = slotMetrics(kind, s.rank, s.range, dt, cfg);
            let c = W.hours * dev(id, 'hours') * m.hours + W.night * dev(id, 'nights') * m.night +
              W.evening * dev(id, 'evenings') * m.evening + W.nightWE * dev(id, 'nightWE') * m.nightWE;
            if (m.night) {
              c += W.n1 * dev(id, 'n1') + W.meal * dev(id, 'meal');
              if (!renfortIds.has(id) && monthN[id] >= CAP.nights) c += CAP_PENALTY;   // plafond mensuel de nuits
              else if (overShare(id) > 0) c += SHARE_PENALTY;                            // au-delà de la moitié des J3 présents
              if (opts.plan && opts.plan.indexOf(id) < 0) c += 1e5;      // équipe de nuit prévue la veille
              if (opts.noEarly && opts.noEarly(id)) c += W.j2tot;        // pas de J2 tôt la veille
              c += gapNight(id, k, monthN[id]);                         // 3 nuits sur 30 jours glissants (mois N-1 compris)
            }
            if (kind === 'J2' && opts.early && opts.early.has(id) && parseRange(s.range).start <= limit) c -= W.j2tot;
            (idx.prefs.get(id + '|' + k) || []).forEach(function (p) {
              if (matchesPref(p.value, m)) c += (p.type === 'VEUT' ? -W.pref : W.pref);
            });
            if (s.rank === 1 && needCdt && cdtFree && !cdtOf(id, k)) c += 1e6;   // rang 1 = chef de tour
            if (s.rank === 1 && cdtOf(id, k)) c += W.r1 * dev(id, 'r1');   // « -1 » répartis entre chefs de tour
            return c + jitter(id + k + s.rank);
          });
        });
        hungarian(cost).forEach(function (j, i) { out.items.push({ id: free[i], rank: freeSlots[j].rank, range: freeSlots[j].range }); });
      }

      // N1 (reste éveillé) et repas : deux agents différents parmi ceux qui font la nuit
      if (kind === 'J3') {
        // Règle du mois précédent bridée (Damien, 25/12/2026) : quand elle joue ce jour-là, un agent dont la N1 amènerait
        // l'écart de N1 entre agents à N1_GAP_SPREAD ou plus perd l'avantage qu'elle lui donne (même coût W.gap).
        const gapToday = out.items.some(function (it) { return it.rank <= cfg.nightCount && gapN1(it.id, k) > 0; });
        // Garde générale (Damien, 26/12/2026) : une N1 qui amènerait l'écart de N1 à 2 ou plus coûte 2 × LEAST_PENALTY,
        // plus que les bonus du moins servi (repas compris) : le choix du binôme N1 + repas ne sacrifie pas l'équité des N1.
        const n1Spread = function (x) {
          if (renfortIds.has(x)) return 0;
          let hi = -Infinity, lo = Infinity;
          // un agent qui a fait la N1 il y a moins de CAP.gapCycles cycles ne compte pas comme « le moins servi » ici
          const prevN1 = function (id) { return prevCycle(id, k, 'n1'); };
          regular.forEach(function (id) { const d = dev(id, 'n1') + (id === x ? 1 : 0); if (d > hi) hi = d; if (d < lo && !prevN1(id)) lo = d; });
          return hi - lo >= N1_GAP_SPREAD - 1e-9 ? 2 * LEAST_PENALTY + (gapToday ? W.gap : 0) : 0; // écart de 2 ou plus : refusé
        };
        // pas deux N1 de suite : écarté dès qu'un autre agent de nuit peut la prendre sous le plafond (Damien, 26/12/2026)
        const freshN1 = out.items.some(function (it) { return it.rank <= cfg.nightCount && !it.meal && !prevCycleN1(it.id, k) && n1Cost(it.id) < CAP_PENALTY; });
        const n1Rest = function (id) { return freshN1 && prevCycleN1(id, k) ? CONSEC_PENALTY : 0; };
        const n1Gap = function (id) { return gapN1(id, k) + n1Spread(id) + n1Rest(id); };
        // même garde pour le repas : écart de repas entre agents jamais porté à 2 ou plus par la règle
        const gapTodayMeal = out.items.some(function (it) { return it.rank <= cfg.nightCount && gapMeal(it.id, k) > 0; });
        const mealSpread = function (x) {
          if (!gapTodayMeal || renfortIds.has(x)) return 0;
          let hi = -Infinity, lo = Infinity;
          regular.forEach(function (id) { const d = dev(id, 'meal') + (id === x ? 1 : 0); if (d > hi) hi = d; if (d < lo) lo = d; });
          return hi - lo >= N1_GAP_SPREAD - 1e-9 ? W.gap : 0;
        };
        // pas deux repas de suite : écarté dès qu'un autre agent de nuit peut le prendre sous le plafond (Damien, 26/12/2026)
        const freshMeal = out.items.some(function (it) { return it.rank <= cfg.nightCount && !it.n1 && !prevCycle(it.id, k, 'meal') && mealCost(it.id) < CAP_PENALTY; });
        const mealRest = function (id) { return freshMeal && prevCycle(id, k, 'meal') ? CONSEC_PENALTY : 0; };
        const mealGap = function (id) { return gapMeal(id, k) + mealSpread(id) + leastMealCost(id) + mealRest(id); };
        const night = out.items.filter(function (it) { return it.rank <= cfg.nightCount; });
        const hasN1 = night.some(function (it) { return it.n1; }), hasMeal = night.some(function (it) { return it.meal; });
        const plain = function () { return night.filter(function (it) { return !it.n1 && !it.meal; }); };
        const jn = function (it, key) { return jitter(it.id + k + key); };
        const cand = plain();
        if (!hasN1 && !hasMeal && cand.length >= 2) {
          let best = null;
          cand.forEach(function (a) {
            cand.forEach(function (b) {
              if (a === b) return;
              const c = W.n1 * dev(a.id, 'n1') + n1Cost(a.id) + n1Gap(a.id) + leastCost(a.id) + W.meal * dev(b.id, 'meal') + mealCost(b.id) + mealGap(b.id) + jn(a, 'n') + jn(b, 'm');
              if (!best || c < best.c) best = { a: a, b: b, c: c };
            });
          });
          best.a.n1 = true; best.b.meal = true;
        } else {
          if (!hasN1 && cand.length) {
            cand.sort(function (a, b) { return W.n1 * dev(a.id, 'n1') + n1Cost(a.id) + n1Gap(a.id) + leastCost(a.id) + jn(a, 'n') - W.n1 * dev(b.id, 'n1') - n1Cost(b.id) - n1Gap(b.id) - leastCost(b.id) - jn(b, 'n'); });
            cand[0].n1 = true;
          }
          const c2 = plain();
          if (!hasMeal && c2.length) {
            c2.sort(function (a, b) { return W.meal * dev(a.id, 'meal') + mealCost(a.id) + mealGap(a.id) + jn(a, 'm') - W.meal * dev(b.id, 'meal') - mealCost(b.id) - mealGap(b.id) - jn(b, 'm'); });
            c2[0].meal = true;
          }
        }
        if (night.length && !night.some(function (it) { return it.n1; })) out.warnings.push('Aucun agent pour la N1.');
        if (night.length && !night.some(function (it) { return it.meal; })) out.warnings.push('Pas de repas : un seul agent de nuit.');
      }
      return out;
    }

    for (let k = from; k <= to; k = addDays(k, 1)) {
      const dt = dayType(k, hol);
      const role = roles[k] || 'OFF';
      const day = { date: k, dayType: dt, role: role, period: periodOf(cfg, k), assign: {}, absent: {}, absentType: {}, prefs: [], warnings: [], lockedAgents: {}, cdt: {} };
      days.push(day);
      byDate[k] = day;
      if (role === 'OFF') continue;

      const av = availability(k), avail = av.avail;
      day.absent = av.absent; day.absentType = av.absType;
      Object.keys(av.absent).forEach(function (id) { counters[id].absDays += 1; });
      avail.forEach(function (id) {
        if (cdtOf(id, k)) day.cdt[id] = true;
        (idx.prefs.get(id + '|' + k) || []).forEach(function (p) { day.prefs.push(p); });
      });

      // Journée figée : conservée telle quelle (vacations, N1, repas, verrous), seuls les compteurs sont mis à jour
      const prevF = prevByDate && prevByDate[k];
      if (prevF && prevF.frozen) {
        if (prevF.role !== role) {
          day.warnings.push('Journée figée ignorée : le rôle du jour a changé (' + prevF.role + ' → ' + role + ').');
        } else {
          day.frozen = true;
          Object.keys(prevF.assign).forEach(function (id) {
            const a = prevF.assign[id];
            if (!counters[id]) { day.warnings.push('Journée figée : agent ' + id + ' inconnu, vacation retirée.'); return; }
            applyAssign(day, id, a.kind, a.rank, a.range);
            if (a.n1) flag(day, id, 'n1');
            if (a.meal) flag(day, id, 'meal');
            if (avail.indexOf(id) < 0) { day.drift = true; day.warnings.push('Journée figée : ' + id + ' est indisponible d\'après les demandes (vacation conservée).'); }
          });
          if (role === 'J0') Object.keys(prevF.assign).forEach(function (id) { // J0 figé la veille d'un congé ou d'une récup posé ensuite
            const key = id + '|' + addDays(k, 1), wish = (idx.prefs.get(id + '|' + k) || []).some(function (p) { return p.type === 'VEUT' && p.value === 'j0'; });
            if (idx.absent.has(key) && LEAVE_TYPES.indexOf(idx.absType.get(key)) >= 0 && !wish) day.warnings.push('J0 figé de ' + id + ' la veille de son ' + idx.absent.get(key) + ' : à revoir si besoin.');
          });
          if (role !== 'J0') avail.forEach(function (id) { if (!day.assign[id]) { day.drift = true; day.warnings.push('Journée figée : ' + id + ' est disponible mais n\'a pas de vacation.'); } });
          if (prevF.nextNight) day.nextNight = prevF.nextNight.slice();
          if (prevF.lockedAgents) day.lockedAgents = Object.assign({}, prevF.lockedAgents);
          continue;
        }
      }

      if (role === 'J0') {
        const pool0 = avail.filter(function (id) { return !renfortIds.has(id); });
        if (!pool0.length) { day.warnings.push('Aucun agent disponible pour le J0.'); continue; }
        const wants = function (id, t) { return (idx.prefs.get(id + '|' + k) || []).some(function (p) { return p.type === t && p.value === 'j0'; }); };
        // Règles souples, dans cet ordre : (1) l'agent qui a fait la N1 du J3 de ce cycle ne fait pas le J0 de fin
        // de cycle ; (2) pas de J0 la veille d'un congé ou d'une récup (sauf souhait J0 de l'agent).
        let j3 = null;
        for (let b = 1; b <= 7 && !j3; b++) { const pd = byDate[addDays(k, -b)]; if (pd && pd.role === 'J3') j3 = pd; }
        const n1ids = j3 ? Object.keys(j3.assign).filter(function (id) { return j3.assign[id].n1; }) : [];
        const nextK = addDays(k, 1);
        const leaveNext = function (id) { const key = id + '|' + nextK; return idx.absent.has(key) && LEAVE_TYPES.indexOf(idx.absType.get(key)) >= 0 && !wants(id, 'VEUT'); };
        const noN1 = pool0.filter(function (id) { return n1ids.indexOf(id) < 0; });
        const best = noN1.filter(function (id) { return !leaveNext(id); });
        // au plus CAP.j0 J0 par agent et par mois (Damien, 26/12/2026) : passe avant les deux règles souples ci-dessus ;
        // dépassé seulement si tous les agents disponibles ont déjà leur J0 du mois (alerte)
        const capOk = function (l) { return l.filter(function (id) { return monthJ0[id] < CAP.j0; }); };
        const cands = [capOk(best), capOk(noN1), capOk(pool0), best, noN1, pool0].filter(function (l) { return l.length; })[0];
        // Souhait J0 = -2, évitement J0 = +2 sur le nombre de J0 déjà faits : la demande est prioritaire
        // tant que l'écart avec l'agent le moins servi reste borné (équité préservée).
        // J0 tenu peu avant le mois (mois N-1) : départage à nombre de J0 égal
        // le moins servi en J0 sans J0 ce mois passe en tête (-3, avant un souhait J0 d'un autre)
        const score = function (id) { return counters[id].j0 + (wants(id, 'VEUT') ? -2 : 0) + (wants(id, 'EVITE') ? 2 : 0) + (nearBefore(id, 'j0', k, J0_GAP_DAYS) ? 0.5 : 0) + (leastJ0[id] && monthJ0[id] === 0 ? -3 : 0); };
        cands.sort(function (a, b) { return score(a) - score(b) || counters[a].hours - counters[b].hours || (a < b ? -1 : 1); });
        const imposed = pool0.filter(function (id) { return idx.fixed.get(id + '|' + k) === 'J0'; });
        // J0 échangé à la main (verrou 🔒) : conservé tant que l'agent est disponible
        const prevJ = prevByDate && prevByDate[k], held = prevJ && prevJ.role === 'J0' ? Object.keys(prevJ.assign).filter(function (id) { return prevJ.lockedAgents && prevJ.lockedAgents[id]; })[0] : null;
        const locked0 = held && pool0.indexOf(held) >= 0 ? held : null;
        if (held && !locked0) day.warnings.push('J0 verrouillé de ' + held + ' retiré : agent indisponible.');
        if (locked0) day.lockedAgents[locked0] = true;
        const pick = locked0 || (imposed.length ? imposed[0] : cands[0]);
        const why = locked0 ? ' (échange manuel).' : imposed.length ? ' (créneau imposé).' : ' (aucun autre agent disponible).';
        if (n1ids.indexOf(pick) >= 0) day.warnings.push('J0 de ' + pick + ' après sa N1 du ' + j3.date + why);
        if (leaveNext(pick)) day.warnings.push('J0 de ' + pick + ' la veille de son ' + idx.absent.get(pick + '|' + nextK) + ' du ' + nextK + why);
        if (monthJ0[pick] >= CAP.j0) day.warnings.push(pick + ' : ' + (monthJ0[pick] + 1) + 'e J0 ce mois (plafond ' + CAP.j0 + ')' + (locked0 || imposed.length ? why : ' (tous les agents disponibles ont déjà leur J0 du mois).'));
        if (wants(pick, 'EVITE')) day.warnings.push('Évitement J0 non respecté pour ' + pick + (locked0 ? why : ' (pas d\'autre agent disponible ou écart de J0 trop important).'));
        applyAssign(day, pick, 'J0', 1, j0RangeFor(cfg, dt));
        continue;
      }

      const kind = role; // J1 | J2 | J3
      const table = tablesFor(cfg, k)[dt][kind], n = avail.length;
      const qc = quotas[k];
      if (qc && qc.over) day.warnings.push('Quota d\'absences dépassé : ' + qc.used + ' absence(s) décomptée(s) pour un alpha de ' + qc.alpha + ' (cardinal ' + qc.cardinal + ').');
      day.bc = bcFor(cfg, k, kind, dt);
      if (n === 0) { day.warnings.push('Aucun agent disponible.'); continue; }
      if (n < cfg.minStaff) day.warnings.push('Effectif de ' + n + ' < minimum ' + cfg.minStaff + '.');
      if (kind === 'J3' && n < cfg.nightCount) day.warnings.push('Seulement ' + n + ' agent(s) pour ' + cfg.nightCount + ' postes de nuit.');

      // vacations verrouillées (échanges manuels) : conservées, le reste du jour est recalculé autour
      const fixedList = [], usedRank = new Set();
      const prev = prevByDate && prevByDate[k];
      if (prev && prev.role === role) {
        const lk = prev.lockedAgents || (prev.locked ? Object.keys(prev.assign).reduce(function (o, id) { o[id] = true; return o; }, {}) : {});
        Object.keys(lk).forEach(function (id) {
          const a = prev.assign[id];
          if (!a) return;
          if (avail.indexOf(id) < 0) { day.warnings.push('Vacation verrouillée de ' + id + ' retirée : agent indisponible.'); return; }
          if (a.rank > n || usedRank.has(a.rank)) { day.warnings.push('Vacation verrouillée de ' + id + ' (' + a.slot + ') retirée : effectif modifié.'); return; }
          usedRank.add(a.rank);
          fixedList.push({ id: id, rank: a.rank, range: table[Math.min(a.rank, table.length) - 1], n1: !!a.n1, meal: !!a.meal });
          day.lockedAgents[id] = true;
        });
      }

      // J2 tôt la veille d'une nuit : on prévoit l'équipe de nuit du lendemain pour lui réserver les J2 tôt
      const prevDay = byDate[addDays(k, -1)];
      let plan = null, early = null;
      if (kind === 'J3' && prevDay && prevDay.nextNight && !fixedList.length) {
        const T = prevDay.nextNight;
        if (T.length === Math.min(cfg.nightCount, n) && T.every(function (id) { return avail.indexOf(id) >= 0; })) plan = T;
      }
      const noEarly = (kind === 'J3' && prevDay && prevDay.role === 'J2') ? function (id) { return !isEarlyJ2(prevDay.assign[id], cfg); } : null;
      if (kind === 'J2' && roles[addDays(k, 1)] === 'J3') {
        const nk = addDays(k, 1), avN = availability(nk).avail;
        if (avN.length) {
          const today = new Set(avail);
          const dry = solve(nk, dayType(nk, hol), 'J3', avN, [], { noEarly: function (id) { return !today.has(id); } });
          day.nextNight = dry.items.filter(function (it) { return it.rank <= cfg.nightCount; }).map(function (it) { return it.id; });
          early = new Set(day.nextNight);
        }
      }

      const res = solve(k, dt, kind, avail, fixedList, { plan: plan, noEarly: noEarly, early: early });
      res.warnings.forEach(function (w) { day.warnings.push(w); });
      pinned[k] = {};
      res.items.forEach(function (it) {
        if (it.pinned) pinned[k][it.id] = true;
        applyAssign(day, it.id, kind, it.rank, it.range);
        if (it.n1) flag(day, it.id, 'n1');
        if (it.meal) flag(day, it.id, 'meal');
      });
    }

    /* ---------- Lissage du mois ----------
     * L'affectation jour par jour est gloutonne : elle ne voit pas la fin du mois. On reprend donc le mois
     * entier et on échange des vacations (ou la N1 / le repas) entre deux agents d'un même jour tant que
     * cela réduit l'écart global au taux d'équipe (somme pondérée des écarts au carré), sans toucher aux
     * journées figées, vacations verrouillées ou imposées, au rang 1 chef de tour, ni au J0 après N1. */
    (function refine() {
      const KEYS = [['hours', 'hours'], ['nights', 'night'], ['evenings', 'evening'], ['nightWE', 'nightWE'], ['n1', 'n1'], ['meal', 'meal'], ['r1', 'r1']];
      const PRIO = Object.assign({}, DEFAULT_PRIORITY, cfg.priority || {});
      const ref = teamRef(counters, regular, cfg, KEYS.map(function (kw) { return kw[0]; }));
      const load = function (id) { // écart global d'un agent
        const c = counters[id];
        let f = 0;
        KEYS.forEach(function (kw) { const d = devFrom(c, kw[0], ref, cfg); f += (PRIO[kw[0]] !== undefined ? PRIO[kw[0]] : W[kw[1]]) / 2 * d * d; });
        if (!renfortIds.has(id)) {
          f += Math.max(0, monthN[id] - CAP.nights) * CAP_PENALTY + overShare(id, monthN[id]) * SHARE_PENALTY;
          for (let x = 1; x < monthN1[id]; x++) f += n1Cost(id, x);   // 2e N1 : exceptionnelle ; au-delà du plafond : interdite
          f += Math.max(0, monthN1[id] - CAP.n1) * 10 * CONSEC_REFINE; // le plafond passe avant « pas deux N1 de suite »
          f += Math.max(0, monthMeal[id] - CAP.meal) * 10 * CONSEC_REFINE; // repas au-delà du plafond mensuel (avant « pas deux de suite »)
          if (leastN1[id] && monthN1[id] === 0) f += LEAST_PENALTY;    // le moins servi sans N1 ce mois
          days.forEach(function (d) { // deux N1 / deux repas de suite
            const a = d.assign[id]; if (!a || d.role !== 'J3') return;
            if (a.n1 && prevCycle(id, d.date, 'n1')) f += CONSEC_REFINE;
            if (a.meal && prevCycle(id, d.date, 'meal')) f += CONSEC_REFINE;
          });
          if (leastMeal[id] && monthMeal[id] === 0) f += LEAST_PENALTY; // le moins servi sans repas ce mois
          if (before[id]) { // rapprochements avec le mois précédent (fenêtre glissante) ; N1 : pas si lui retirer sa N1
            // amènerait l'écart de N1 à N1_GAP_SPREAD ou plus (le plus servi trop loin devant lui)
            const late = function (key) { return Math.max.apply(null, regular.map(function (r) { return devFrom(counters[r], key, ref, cfg); })) - (devFrom(counters[id], key, ref, cfg) - 1) >= N1_GAP_SPREAD - 1e-9; };
            const n1Late = late('n1'), mealLate = late('meal');
            let nights = 0;
            days.forEach(function (d) {
              const a = d.assign[id]; if (!a || d.role !== 'J3') return;
              if (a.n1 && !n1Late) f += gapN1(id, d.date, 1);
              if (a.meal && !mealLate) f += gapMeal(id, d.date, 1);
              if (a.rank <= cfg.nightCount) { f += gapNight(id, d.date, nights); nights++; }
            });
          }
        }
        return f;
      };
      const metricsOf = function (day, a) { return slotMetrics(a.kind, a.rank, a.range, day.dayType, cfg); };
      const count = function (day, id, sign) { // ajoute (+1) ou retire (-1) la vacation des compteurs
        const a = day.assign[id], m = metricsOf(day, a), c = counters[id];
        c.hours += sign * m.hours; c.nights += sign * m.night; c.evenings += sign * m.evening; c.nightWE += sign * m.nightWE;
        c.late += sign * m.late; c.early += sign * m.early;
        addCdtSlot(c, !!day.cdt[id], a.kind, a.rank, sign);
        if (a.n1) c.n1 += sign;
        if (a.meal) c.meal += sign;
        monthN[id] += sign * m.night;
        if (a.n1) monthN1[id] += sign;
        if (a.meal) monthMeal[id] += sign;
      };
      const isNight = function (day, id) { const a = day && day.assign[id]; return !!a && a.kind === 'J3' && a.rank <= cfg.nightCount; };
      // règles souples d'un agent ce jour-là : souhaits / évitements, J2 tôt la veille d'une nuit
      const soft = function (day, id) {
        const a = day.assign[id], m = metricsOf(day, a);
        let c = 0;
        (idx.prefs.get(id + '|' + day.date) || []).forEach(function (p) { if (matchesPref(p.value, m)) c += (p.type === 'VEUT' ? -W.pref : W.pref); });
        if (day.role === 'J3' && m.night) {
          const pd = byDate[addDays(day.date, -1)];
          if (pd && pd.role === 'J2' && !isEarlyJ2(pd.assign[id], cfg)) c += W.j2tot;
        }
        if (day.role === 'J2' && !isEarlyJ2(a, cfg)) {
          const nd = byDate[addDays(day.date, 1)];
          const nightNext = nd ? isNight(nd, id) : (day.nextNight || []).indexOf(id) >= 0;
          if (nightNext) c += W.j2tot;
        }
        return c;
      };
      const j0After = function (day) { // agent du J0 qui clôt le cycle de ce J3
        for (let b = 1; b <= 7; b++) {
          const nd = byDate[addDays(day.date, b)];
          if (nd && nd.role === 'J0') return Object.keys(nd.assign)[0] || null;
          if (nd && nd.role === 'J1') return null;
        }
        return null;
      };
      const cost = function (day, a, b) { return load(a) + load(b) + soft(day, a) + soft(day, b); };
      const EPS = 1e-6;
      // essaie une modification ; la garde si elle améliore, sinon l'annule
      const attempt = function (day, a, b, apply, undo) {
        const before = cost(day, a, b);
        count(day, a, -1); count(day, b, -1);
        apply();
        count(day, a, 1); count(day, b, 1);
        if (cost(day, a, b) < before - EPS) return true;
        count(day, a, -1); count(day, b, -1);
        undo();
        count(day, a, 1); count(day, b, 1);
        return false;
      };
      const work = days.filter(function (d) { return !d.frozen && (d.role === 'J1' || d.role === 'J2' || d.role === 'J3') && pinned[d.date]; });
      let improved = true, pass = 0;
      while (improved && pass++ < 60) {
        improved = false;
        work.forEach(function (day) {
          const free = Object.keys(day.assign).filter(function (id) { return !pinned[day.date][id] && !renfortIds.has(id); }).sort();
          const cdtHere = function (id) { return !!day.cdt[id]; };
          const j0id = day.role === 'J3' ? j0After(day) : null;
          for (let i = 0; i < free.length; i++) {
            for (let j = i + 1; j < free.length; j++) {
              const a = free[i], b = free[j], x = day.assign[a], y = day.assign[b];
              // 1) échange des deux vacations complètes (N1 / repas suivent la vacation)
              const cdtOk = (x.rank !== 1 || !cdtHere(a) || cdtHere(b)) && (y.rank !== 1 || !cdtHere(b) || cdtHere(a));
              const j0Ok = !j0id || !((j0id === a && y.n1) || (j0id === b && x.n1));
              if (cdtOk && j0Ok && (x.range !== y.range || !!x.n1 !== !!y.n1 || !!x.meal !== !!y.meal || isNight(day, a) !== isNight(day, b))) {
                const sw = function () { const t = day.assign[a]; day.assign[a] = day.assign[b]; day.assign[b] = t; };
                if (attempt(day, a, b, sw, sw)) { improved = true; continue; }
              }
              // 2) nuit : la N1 ou le repas change d'agent (les rangs restent en place)
              if (day.role === 'J3' && isNight(day, a) && isNight(day, b)) {
                const p = day.assign[a], q = day.assign[b];
                const flags = function (pa, pb) { return function () { p.n1 = pa[0]; p.meal = pa[1]; q.n1 = pb[0]; q.meal = pb[1]; ['n1', 'meal'].forEach(function (f) { if (!p[f]) delete p[f]; if (!q[f]) delete q[f]; }); }; };
                const cur = [[!!p.n1, !!p.meal], [!!q.n1, !!q.meal]];
                if ((cur[0][0] !== cur[1][0] || cur[0][1] !== cur[1][1]) && !(j0id && ((j0id === a && q.n1) || (j0id === b && p.n1)))) {
                  if (attempt(day, a, b, flags(cur[1], cur[0]), flags(cur[0], cur[1]))) improved = true;
                }
              }
            }
          }
        });
      }
      // le plan de nuit mémorisé la veille suit l'équipe de nuit finale
      days.forEach(function (d) {
        const nd = byDate[addDays(d.date, 1)];
        if (d.role !== 'J2' || d.frozen || !d.nextNight || !nd || nd.role !== 'J3' || !Object.keys(nd.assign).length) return;
        d.nextNight = Object.keys(nd.assign).filter(function (id) { return isNight(nd, id); }).sort();
      });
    })();
    cfg.agents.forEach(function (a) {
      if (a.renfort) return;
      if (monthN[a.id] > CAP.nights) warnings.push(a.id + ' : ' + monthN[a.id] + ' nuits ce mois (plafond ' + CAP.nights + ', dépassement inévitable : effectif insuffisant ou journées imposées).');
      if (monthN1[a.id] > CAP.n1) warnings.push(a.id + ' : ' + monthN1[a.id] + ' N1 ce mois (plafond ' + CAP.n1 + ', dépassement inévitable).');
      if (monthN[a.id] <= CAP.nights && overShare(a.id, monthN[a.id]) > 0) warnings.push(a.id + ' : ' + monthN[a.id] + ' nuits pour ' + presJ3[a.id] + ' J3 présent(s) ce mois (au-delà de ' + shareCap[a.id] + ', inévitable : peu d\'agents de nuit disponibles ou chef de tour seul).');
      if (leastN1[a.id] && monthN1[a.id] === 0 && regular.some(function (r) { return !leastN1[r] && monthN1[r] > 0; })) warnings.push(a.id + ' : le moins servi en N1 n\'a pas de N1 ce mois (inévitable : plafond ou part de nuits, journées figées ou imposées, effectif de nuit).');
      if (leastMeal[a.id] && monthMeal[a.id] === 0 && regular.some(function (r) { return !leastMeal[r] && monthMeal[r] > 0; })) warnings.push(a.id + ' : le moins servi en repas n\'a pas de repas ce mois (inévitable : plafond ou part de nuits, journées figées ou imposées, effectif de nuit).');
      if (leastJ0[a.id] && monthJ0[a.id] === 0 && regular.some(function (r) { return !leastJ0[r] && monthJ0[r] > 0; })) warnings.push(a.id + ' : le moins servi en J0 n\'a pas de J0 ce mois (inévitable : N1 du cycle, veille de congé, absence, J0 imposé ou verrouillé).');
      if (monthMeal[a.id] > CAP.meal) warnings.push(a.id + ' : ' + monthMeal[a.id] + ' repas ce mois (plafond ' + CAP.meal + ', dépassement inévitable : trop peu d\'agents de nuit disponibles).');
    });
    days.forEach(function (d) {
      if (d.role !== 'J3') return;
      const dd = d.date.slice(8, 10) + '/' + d.date.slice(5, 7);
      Object.keys(d.assign).forEach(function (id) {
        if (d.assign[id].n1 && prevCycle(id, d.date, 'n1')) warnings.push(id + ' : N1 à moins de ' + CAP.gapCycles + ' cycles de sa précédente (' + dd + ', inévitable : autres agents de nuit au plafond de N1 ou eux aussi trop proches, journée figée ou N1 imposée).');
        if (d.assign[id].meal && prevCycle(id, d.date, 'meal')) warnings.push(id + ' : repas à moins de ' + CAP.gapCycles + ' cycles de son précédent (' + dd + ', inévitable : autres agents de nuit au plafond de repas ou eux aussi trop proches, journée figée ou repas imposé).');
      });
    });
    days.forEach(checkCdt);
    return { month: month, days: days, warnings: warnings, generatedAt: new Date().toISOString() };
  }

  /* ---------- Contrôle d'effectif des demandes (à la saisie, avant génération) ----------
   * Pour chaque jour de cycle entre from et to : agents disponibles (hors absents, renforts seulement les jours
   * saisis), présence d'un chef de tour, et problèmes : effectif < minimum, aucun CDT, nuits non couvertes. */
  function staffingCheck(cfg, requests, from, to) {
    const out = {}, warnings = [];
    if (!from || !to || to < from) return out;
    const idx = indexRequests(cfg, requests, from, to, warnings);
    const roles = buildRoles(cfg.cycle, from, to);
    const hol = holidaySet(from, to, cfg.holidays);
    const quotas = quotaRange(cfg, requests, from, to);
    for (let k = from, g = 0; k <= to && g < 800; k = addDays(k, 1), g++) {
      const role = roles[k];
      if (role !== 'J1' && role !== 'J2' && role !== 'J3') continue;
      const avail = [], absTypes = [];
      let cdt = false;
      const dt = dayType(k, hol);
      cfg.agents.forEach(function (a) {
        const key = a.id + '|' + k;
        if (idx.absent.has(key)) { if (!a.renfort) absTypes.push(idx.absType.get(key)); return; }
        if (a.renfort && !idx.renfort.has(key)) return;
        avail.push(a.id);
        if (a.cdt || idx.cdt.has(key)) cdt = true;
      });
      const problems = [];
      const quota = quotas[k] || null;
      if (quota && quota.over) problems.push('quota d\'absences dépassé : ' + quota.used + ' pour un alpha de ' + quota.alpha);
      if (avail.length < cfg.minStaff) problems.push(avail.length + ' agent(s) pour ' + cfg.minStaff + ' minimum');
      if (!cdt && avail.length) problems.push('aucun chef de tour');
      if (role === 'J3' && avail.length < cfg.nightCount) problems.push('nuits non couvertes');
      out[k] = { role: role, dayType: dt, avail: avail, cdt: cdt, problems: problems, quota: quota, bc: bcFor(cfg, k, role, dt) };
    }
    return out;
  }

  /* ---------- Demandes posées après coup : recalcul des seules journées concernées ----------
   * days : planning actuel du mois. Les journées où les demandes ne correspondent plus au planning
   * (agent planifié devenu absent, agent redevenu disponible sans vacation, J0 tenu par un agent indisponible)
   * sont recalculées ; toutes les autres sont conservées à l'identique, figées ou non.
   * Renvoie { dates, changes, result } : result = nouveau mois (null si rien à faire),
   * changes = [{ date, role, items: [{ id, before, after }] }] avec before / after = vacation ({slot, range, n1, meal}),
   * { absent: libellé } ou null. */
  /* TDS publié (opts.stable) : les journées recalculées gardent les mêmes vacations (horaires, N1, repas) mais on les
   * redistribue entre les agents présents pour changer le moins de monde possible : un agent garde sa vacation si elle
   * existe encore, sinon ses horaires ; à égalité, le choix du moteur (équité) l'emporte. Rang 1 réservé à un chef de
   * tour présent, vacations verrouillées 🔒 intouchables. */
  function stabilizeDay(o, d, cfg) {
    if (!o || (d.role !== 'J1' && d.role !== 'J2' && d.role !== 'J3')) return;
    const ids = Object.keys(d.assign), slots = ids.map(function (id) { return d.assign[id]; });
    if (ids.length < 2) return;
    const nc = cfg.nightCount, cdtHere = ids.some(function (id) { return d.cdt && d.cdt[id]; });
    const cost = ids.map(function (id) {
      const old = o.assign && o.assign[id];
      return slots.map(function (s, j) {
        if (d.lockedAgents && d.lockedAgents[id] && ids[j] !== id) return 1e6;
        if (s.rank === 1 && cdtHere && !(d.cdt && d.cdt[id])) return 1e6;
        let c = ids[j] === id ? 0 : 0.1; // à égalité : choix du moteur
        if (!old) return c;
        const sameFlags = !!old.n1 === !!s.n1 && !!old.meal === !!s.meal;
        if (old.range === s.range && old.rank === s.rank && sameFlags) return c;
        if (old.range === s.range && (old.rank <= nc) === (s.rank <= nc) && sameFlags) return c + 1; // même horaire, autre libellé
        return c + 10;
      });
    });
    const pick = hungarian(cost), na = {};
    pick.forEach(function (j, i) { na[ids[i]] = Object.assign({}, slots[j]); });
    d.assign = na;
  }
  function updateDays(cfg, requests, base, month, days, history, opts) {
    opts = opts || {};
    const keep = function (o) { const p = {}; days.forEach(function (d) { p[d.date] = Object.assign({}, d, { frozen: o(d) }); }); return p; };
    const sim = generateMonth(cfg, requests, base, month, keep(function () { return true; }), history);
    const dates = sim.days.filter(function (d) { return d.drift; }).map(function (d) { return d.date; });
    if (!dates.length) return { dates: [], changes: [], result: null };
    const todo = new Set(dates), orig = {};
    days.forEach(function (d) { orig[d.date] = d; });
    const res = generateMonth(cfg, requests, base, month, keep(function (d) { return !todo.has(d.date); }), history);
    res.days.forEach(function (d) { // l'état figé de chaque journée reste celui d'avant
      const o = orig[d.date];
      if (o && o.frozen) d.frozen = true; else delete d.frozen;
      delete d.drift;
      if (opts.stable && todo.has(d.date)) stabilizeDay(o, d, cfg);
    });
    const state = function (d, id) {
      if (d.assign[id]) { const a = d.assign[id]; return { slot: a.slot, range: a.range, n1: !!a.n1, meal: !!a.meal }; }
      if (d.absent && d.absent[id]) return { absent: d.absent[id] };
      return null;
    };
    const same = function (x, y) { return JSON.stringify(x) === JSON.stringify(y); };
    const changes = [];
    res.days.forEach(function (d) {
      if (!todo.has(d.date)) return;
      const o = orig[d.date] || { assign: {}, absent: {} }, items = [];
      const ids = Object.keys(Object.assign({}, o.assign, o.absent, d.assign, d.absent));
      ids.forEach(function (id) {
        const b = state(o, id), a = state(d, id);
        if (!same(b, a)) items.push({ id: id, before: b, after: a });
      });
      changes.push({ date: d.date, role: d.role, items: items });
    });
    return { dates: dates, changes: changes, result: res };
  }

  /* ---------- Aperçu d'un mois non généré : structure du cycle et demandes des agents ----------
   * Pour chaque jour : rôle (J1, J2, J3, J0, OFF), type de jour, période, et par agent son état d'après les demandes :
   * absent (libellé affiché), indisponible sans affichage (congé cycle le jour du J0), renfort disponible,
   * souhaits / évitements, créneau imposé, chef de tour sur la période. Les jours de cycle reprennent le contrôle
   * d'effectif de staffingCheck (disponibles, BC, problèmes). */
  function previewMonth(cfg, requests, month) {
    const range = monthRange(month), from = range[0], to = range[1];
    const warnings = [];
    const idx = indexRequests(cfg, requests, from, to, warnings);
    const roles = buildRoles(cfg.cycle, from, to);
    const hol = holidaySet(from, addDays(to, 1), cfg.holidays);
    const check = staffingCheck(cfg, requests, from, to);
    const days = [];
    for (let k = from; k <= to; k = addDays(k, 1)) {
      const role = roles[k] || 'OFF', dt = dayType(k, hol);
      const day = { date: k, dayType: dt, role: role, period: periodOf(cfg, k), absent: {}, absentType: {}, unavailable: {}, avail: [], renfort: {}, prefs: {}, fixed: {}, cdt: {}, problems: [], bc: null };
      days.push(day);
      if (role === 'OFF') continue;
      cfg.agents.forEach(function (a) {
        const key = a.id + '|' + k;
        if (idx.absent.has(key)) {
          if (idx.absType.get(key) === 'CYC' && role !== 'J1' && role !== 'J2' && role !== 'J3') { day.unavailable[a.id] = 'congé cycle'; return; }
          day.absent[a.id] = idx.absent.get(key); day.absentType[a.id] = idx.absType.get(key); return;
        }
        if (a.renfort) { if (!idx.renfort.has(key)) return; day.renfort[a.id] = true; }
        day.avail.push(a.id);
        if (a.cdt || idx.cdt.has(key)) day.cdt[a.id] = true;
        if (idx.prefs.has(key)) day.prefs[a.id] = idx.prefs.get(key).filter(function (p) { return (p.value === 'j0') === (role === 'J0'); });
        if (day.prefs[a.id] && !day.prefs[a.id].length) delete day.prefs[a.id];
        if (idx.fixed.has(key)) day.fixed[a.id] = idx.fixed.get(key);
      });
      const c = check[k];
      if (c) { day.problems = c.problems; day.bc = c.bc; day.quota = c.quota; }
    }
    return { days: days, warnings: warnings };
  }

  /* ---------- Contrôle chef de tour (rang 1) ---------- */
  function checkCdt(day) {
    day.warnings = (day.warnings || []).filter(function (w) { return w.indexOf('CDT : ') !== 0; });
    if (day.role === 'OFF' || day.role === 'J0') return;
    const r1 = Object.keys(day.assign).filter(function (id) { return day.assign[id].rank === 1; })[0];
    if (!r1 || (day.cdt && day.cdt[r1])) return;
    const other = Object.keys(day.assign).some(function (id) { return day.cdt && day.cdt[id]; });
    day.warnings.push('CDT : ' + day.assign[r1].slot + ' (' + r1 + ') n\'est pas chef de tour' + (other ? ' alors qu\'un chef de tour est présent.' : ' (aucun chef de tour disponible ce jour).'));
  }

  /* ---------- Échange manuel ---------- */
  function swapAgents(day, a, b) {
    const x = day.assign[a], y = day.assign[b];
    if (!x || !y) throw new Error('Les deux agents doivent avoir une vacation ce jour.');
    day.assign[a] = y; day.assign[b] = x; // la vacation complète (y compris N1 / repas) change d'agent
    day.lockedAgents = day.lockedAgents || {};
    day.lockedAgents[a] = true; day.lockedAgents[b] = true;
  }

  /* ---------- Échange des J0 (Damien, 19/12/2026) ----------
   * Un seul agent tient le J0 : on le donne à un collègue (changeJ0 sans date2) ou on échange deux J0 de dates
   * différentes (date2 = J0 tenu par b). L'horaire reste celui du jour. days : planning du mois, précédé des
   * derniers jours du mois d'avant (pour retrouver la N1 du cycle). */
  function j0Holder(day) { return day && day.role === 'J0' ? Object.keys(day.assign)[0] || null : null; }
  // L'agent id peut-il tenir le J0 de cette date ? { ok, reason, warns } (warns = règles souples non tenues)
  // except : date d'un J0 que l'agent cède dans le même échange (échange de deux J0), non comptée pour le plafond
  function j0Check(cfg, requests, days, date, id, except) {
    const ag = cfg.agents.filter(function (a) { return a.id === id; })[0];
    if (!ag) return { ok: false, reason: 'agent inconnu', warns: [] };
    if (ag.renfort) return { ok: false, reason: 'renfort', warns: [] };
    const next = addDays(date, 1), idx = indexRequests(cfg, requests, date, next, []);
    if (idx.absent.has(id + '|' + date)) return { ok: false, reason: idx.absent.get(id + '|' + date), warns: [] };
    const warns = [], wants = function (t) { return (idx.prefs.get(id + '|' + date) || []).some(function (p) { return p.type === t && p.value === 'j0'; }); };
    const byDate = {}; let j3 = null;
    days.forEach(function (d) { byDate[d.date] = d; });
    for (let b = 1; b <= 7 && !j3; b++) { const pd = byDate[addDays(date, -b)]; if (pd && pd.role === 'J3') j3 = pd; }
    if (j3 && j3.assign[id] && j3.assign[id].n1) warns.push('J0 de ' + id + ' après sa N1 du ' + j3.date + ' (échange manuel).');
    if (idx.absent.has(id + '|' + next) && LEAVE_TYPES.indexOf(idx.absType.get(id + '|' + next)) >= 0 && !wants('VEUT')) warns.push('J0 de ' + id + ' la veille de son ' + idx.absent.get(id + '|' + next) + ' du ' + next + ' (échange manuel).');
    if (wants('EVITE')) warns.push('Évitement J0 non respecté pour ' + id + ' (échange manuel).');
    const others = days.filter(function (d) { return d.role === 'J0' && d.date !== date && d.date !== except && d.date.slice(0, 7) === date.slice(0, 7) && d.assign[id]; }).length;
    if (others >= caps(cfg).j0) warns.push((others + 1) + 'e J0 du mois pour ' + id + ' (plafond ' + caps(cfg).j0 + ').');
    return { ok: true, reason: '', warns: warns };
  }
  function changeJ0(cfg, requests, days, date, b, date2) {
    const find = function (k) { return days.filter(function (d) { return d.date === k; })[0]; };
    const d1 = find(date), a = j0Holder(d1), d2 = date2 ? find(date2) : null;
    if (!a) throw new Error('Aucun J0 à échanger ce jour.');
    if (a === b) throw new Error('Choisissez deux agents différents.');
    if (date2 && j0Holder(d2) !== b) throw new Error(b + ' ne tient pas le J0 du ' + date2 + '.');
    // tout est contrôlé avant de modifier quoi que ce soit
    const moves = [[d1, b, d2 && d2.date]].concat(d2 ? [[d2, a, d1.date]] : []).map(function (m) {
      const c = j0Check(cfg, requests, days, m[0].date, m[1], m[2]);
      if (!c.ok) throw new Error(m[1] + ' ne peut pas faire le J0 du ' + m[0].date + ' (' + c.reason + ').');
      return { day: m[0], id: m[1], warns: c.warns };
    });
    moves.forEach(function (m) {
      const slot = m.day.assign[j0Holder(m.day)];
      m.day.assign = {}; m.day.assign[m.id] = slot;
      m.day.lockedAgents = {}; m.day.lockedAgents[m.id] = true; m.day.locked = false;
      m.day.warnings = (m.day.warnings || []).filter(function (w) { return !/^(J0 |Évitement J0 )/.test(w); }).concat(m.warns);
    });
  }

  /* ---------- Impact d'un échange sur l'équité ----------
   * counters : compteurs cumulés (période d'équité) incluant déjà le jour. Renvoie la variation de l'écart global
   * (somme pondérée des écarts au carré au taux d'équipe) pour les deux agents : < 0 = l'échange rééquilibre. */
  const SWAP_KEYS = [['hours', 'hours', 'hours'], ['nights', 'night', 'night'], ['evenings', 'evening', 'evening'], ['nightWE', 'nightWE', 'nightWE'], ['n1', 'n1', null], ['meal', 'meal', null]];
  function swapImpact(cfg, counters, day, a, b) {
    const W = Object.assign({}, DEFAULT_WEIGHTS, cfg.weights || {});
    const x = day.assign[a], y = day.assign[b];
    if (!x || !y) return 0;
    const reg = cfg.agents.filter(function (g) { return !g.renfort && counters[g.id]; }).map(function (g) { return g.id; });
    const mx = slotMetrics(x.kind, x.rank, x.range, day.dayType, cfg), my = slotMetrics(y.kind, y.rank, y.range, day.dayType, cfg);
    const val = function (m, as, key) { return key[2] ? m[key[2]] : (as[key[0]] ? 1 : 0); };
    let delta = 0;
    const ref = teamRef(counters, reg, cfg, SWAP_KEYS.map(function (key) { return key[0]; }));
    SWAP_KEYS.forEach(function (key) {
      const diff = val(my, y, key) - val(mx, x, key); // ce que a gagne (et b perd) en prenant la vacation de b
      if (!diff) return;
      [[a, diff], [b, -diff]].forEach(function (p) {
        if (reg.indexOf(p[0]) < 0) return;
        const dev = devFrom(counters[p[0]], key[0], ref, cfg);
        delta += W[key[1]] / 2 * ((dev + p[1]) * (dev + p[1]) - dev * dev);
      });
    });
    // « -1 » des chefs de tour : le rang 1 ne compte que pour un CDT (changer le chef du J1, par exemple)
    if ((x.rank === 1) !== (y.rank === 1) && day.role !== 'J0') {
      const r1 = teamRef(counters, reg, cfg, ['r1']), gain = y.rank === 1 ? 1 : -1; // gain de a
      [[a, gain], [b, -gain]].forEach(function (p) {
        if (reg.indexOf(p[0]) < 0 || !(day.cdt && day.cdt[p[0]])) return;
        const dev = devFrom(counters[p[0]], 'r1', r1, cfg);
        delta += W.r1 / 2 * ((dev + p[1]) * (dev + p[1]) - dev * dev);
      });
    }
    return delta;
  }

  /* ---------- Soldes de congés et de récups (Damien, 24/12/2026) ----------
   * Congés annuels : cfg.leave.cf congés fractionnés (19 jours de vacation) et cfg.leave.cycles congés cycle (3 cycles
   * de 6 jours) par an. Le reste d'une année est reporté sur la suivante, à poser avant la date limite de l'année
   * (cfg.leave.reportUntil[année] = dernier dimanche des vacances scolaires d'hiver de la dernière zone ; Damien,
   * 24/12/2026) : les congés posés jusqu'à cette date prennent d'abord le report, le report non posé est perdu.
   * Report de départ (première année) : cfg.leaveAgents[id].cf / cyc. Congés exceptionnels : droits saisis par année
   * (cfg.leaveAgents[id].exc[année]), sans report. Récups (note DSNA 25-024) :
   *  - chaque J0 tenu donne 1 récup, créditée le lendemain du J0 (fin du cycle) ; sur l'année civile, 2/3 en RPT
   *    (arrondi au-dessus) et le reste en RS ;
   *  - cfg.leave.rptYear RPT au 1er janvier pour chacun (1), plus cfg.leaveAgents[id].extra RPT forfaitaires par an
   *    (correspondant RH ou sécurité, maître de mémoire) ;
   *  - report de départ (cfg.leaveAgents[id].rs / rpt / rmt), valable jusqu'à la fin de la première année ;
   *  - une récup gagnée l'année N est valable jusqu'au 31/12 de N+1 : les récups posées l'année N prennent d'abord
   *    celles de N-1 (qui expirent), puis celles de N.
   * Une absence posée compte 1 par jour de vacation (J1, J2, J3) ; un congé cycle compte 1 par cycle couvert.
   * Les J0 sont ceux du planning généré (days, y compris les mois futurs déjà générés) : solde prévisionnel au 31/12.
   * Renvoie, pour l'année year et chaque agent hors renforts :
   *   CF / CYC : { droit, report, pose, reste, expire, limite } ; EXC : { droit, pose, reste } ;
   *   RS / RPT / RMT : { report, acquis, pose, reste, expire } ; j0 (J0 crédités dans l'année).
   * report = reste de l'année d'avant encore valable ; expire = part du reste à poser avant la date limite (congés :
   * limite, récups : 31/12), sinon perdue. */
  // Dates limites des reports de congés : 2027, fin des vacances d'hiver en zone B (reprise le lundi 8 mars) ;
  // 2028, en zone A (reprise le lundi 6 mars). Les années suivantes se saisissent dans Paramètres.
  const DEFAULT_LEAVE = { cf: 19, cycles: 3, rptYear: 1, reportUntil: { 2027: '2027-03-07', 2028: '2028-03-05' } };
  const RECUP_TYPES = ['RS', 'RPT', 'RMT'];
  function leaveBalance(cfg, requests, days, year, firstYear) {
    const L = Object.assign({}, DEFAULT_LEAVE, cfg.leave || {}), LA = cfg.leaveAgents || {};
    year = +year; firstYear = +firstYear || year;
    const end = year + '-12-31', start0 = firstYear + '-01-01';
    const ids = cfg.agents.filter(function (a) { return !a.renfort; }).map(function (a) { return a.id; });
    const roles = buildRoles(cfg.cycle, start0 < cfg.cycle.anchor ? cfg.cycle.anchor : start0, end);
    const work = function (k) { return roles[k] === 'J1' || roles[k] === 'J2' || roles[k] === 'J3'; };
    // jours posés : clé agent|type|année -> nombre (un jour compté une seule fois par agent et par type)
    const seen = new Set(), used = {}, RU = L.reportUntil || {};
    const limit = function (y) { return normalizeDate(RU[y]) || null; }; // date limite des reports de l'année y
    const add = function (id, type, y) { const key = id + '|' + type + '|' + y; used[key] = (used[key] || 0) + 1; };
    (requests || []).forEach(function (r) {
      const sp = requestSpan(cfg, r); if (!sp) return;
      const id = String(r.agent || '').trim().toUpperCase(), type = sp.type;
      if (ids.indexOf(id) < 0 || (type !== 'CF' && type !== 'CYC' && type !== 'EXC' && RECUP_TYPES.indexOf(type) < 0)) return;
      for (let k = sp.from, g = 0; k <= sp.to && k <= end && g < 800; k = addDays(k, 1), g++) {
        if (k < start0 || !work(k)) continue;
        // congé cycle : compté une fois, sur le J1 du cycle
        if (type === 'CYC' && roles[k] !== 'J1') continue;
        const key = id + '|' + type + '|' + k; if (seen.has(key)) continue; seen.add(key);
        add(id, type, +k.slice(0, 4));
        if (limit(+k.slice(0, 4)) && k <= limit(+k.slice(0, 4))) add(id, type + '<', +k.slice(0, 4)); // posé avant la date limite des reports
      }
    });
    const nUsed = function (id, type, y) { return used[id + '|' + type + '|' + y] || 0; };
    // J0 crédités par année (lendemain du J0)
    const j0 = {};
    (days || []).forEach(function (d) {
      if (d.role !== 'J0') return;
      Object.keys(d.assign || {}).forEach(function (id) {
        const cy = +addDays(d.date, 1).slice(0, 4); if (cy < firstYear || cy > year) return;
        j0[id + '|' + cy] = (j0[id + '|' + cy] || 0) + 1;
      });
    });
    const out = {};
    ids.forEach(function (id) {
      const la = LA[id] || {}, o = { j0: j0[id + '|' + year] || 0 };
      [['CF', +L.cf || 0, 'cf'], ['CYC', +L.cycles || 0, 'cyc']].forEach(function (x) {
        const t = x[0], droit = x[1];
        let rep = +la[x[2]] || 0, res = null; // report de l'année d'avant
        for (let y = firstYear; y <= year; y++) {
          const u = nUsed(id, t, y), early = limit(y) ? nUsed(id, t + '<', y) : u; // sans date limite : report valable toute l'année
          const fromRep = Math.min(rep, early), left = droit - (u - fromRep); // reste des droits de l'année (négatif = dépassement)
          // dépassement des droits de l'année : le report non posé avant la date limite ne le couvre pas
          if (y === year) res = { droit: droit, report: rep, pose: u, reste: left < 0 ? left : rep - fromRep + left, expire: rep - fromRep, limite: limit(y) };
          rep = Math.max(0, left); // reporté sur l'année suivante
        }
        o[t] = res;
      });
      const ex = la.exc || {};
      o.EXC = { droit: +ex[year] || 0, pose: nUsed(id, 'EXC', year) }; o.EXC.reste = o.EXC.droit - o.EXC.pose;
      RECUP_TYPES.forEach(function (t) {
        const gain = function (y) { // récups gagnées l'année y (y = firstYear - 1 : report de départ)
          if (y < firstYear) return +la[t.toLowerCase()] || 0;
          const n = j0[id + '|' + y] || 0, rpt = Math.ceil(2 * n / 3);
          if (t === 'RPT') return rpt + (+L.rptYear || 0) + (+la.extra || 0);
          if (t === 'RS') return n - rpt;
          return 0;
        };
        let prev = gain(firstYear - 1), res = null; // prev = reste de l'année d'avant, encore valable cette année
        for (let y = firstYear; y <= year; y++) {
          const g = gain(y), u = nUsed(id, t, y), fromPrev = Math.min(prev, u);
          const left = g - (u - fromPrev); // reste de l'année y (négatif = posé au-delà du solde)
          if (y === year) res = { report: prev, acquis: g, pose: u, reste: prev - fromPrev + left, expire: prev - fromPrev };
          prev = Math.max(0, left);
        }
        o[t] = res;
      });
      out[id] = o;
    });
    return out;
  }

  /* ---------- Mail de dépôt des demandes d'absence ---------- */
  const MAIL_TITLES = { C: 'Congés', REC: 'Récupérations', FORM: 'Formations', ABS: 'Autres absences' };
  const MAIL_GROUP = { CF: 'C', CYC: 'C', EXC: 'C', RS: 'REC', RMT: 'REC', RPT: 'REC', REC: 'REC', FORM: 'FORM', ABS: 'ABS' };
  const MAIL_SUB = { CF: 'CF', CYC: 'congé cycle', EXC: 'congé exceptionnel', RS: 'RS', RMT: 'RMT', RPT: 'RPT' };
  function fmtFr(k) { return k.slice(8, 10) + '/' + k.slice(5, 7) + '/' + k.slice(0, 4); }
  // opts : types, from, to, onlyUnsent, greeting, signature, subject
  function buildLeaveMail(cfg, requests, opts) {
    opts = opts || {};
    const types = opts.types && opts.types.length ? opts.types : Object.keys(MAIL_TITLES);
    const items = [];
    (requests || []).forEach(function (r, i) {
      const sp = requestSpan(cfg, r);
      if (!sp) return;
      const group = MAIL_GROUP[sp.type];
      if (!group || types.indexOf(group) < 0) return;
      if (opts.onlyUnsent && r.sent) return;
      if (opts.from && sp.to < opts.from) return;
      if (opts.to && sp.from > opts.to) return;
      const sub = sp.type === 'FORM' ? String(r.value || '').trim() : (MAIL_SUB[sp.type] || '');
      items.push({ i: i, type: group, sub: sub, agent: String(r.agent || '').trim(), from: sp.from, to: sp.to, note: String(r.note || '').trim() });
    });
    if (!items.length) return { subject: '', body: '', included: [], count: 0 };
    items.sort(function (a, b) {
      return a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0;
    });
    const mn = items.reduce(function (m, x) { return x.from < m ? x.from : m; }, items[0].from);
    const mx = items.reduce(function (m, x) { return x.to > m ? x.to : m; }, items[0].to);
    const roles = buildRoles(cfg.cycle, mn, mx);
    const vacations = function (it) { // vacations de cycle (J1/J2/J3) couvertes par la demande
      if (it.from < cfg.cycle.anchor) return null;
      const list = [];
      for (let k = it.from, g = 0; k <= it.to && g < 800; k = addDays(k, 1), g++) { if (roles[k] === 'J1' || roles[k] === 'J2' || roles[k] === 'J3') list.push(roles[k]); }
      return list;
    };
    const line = function (it) {
      const v = vacations(it), n = daysBetween(it.from, it.to) + 1;
      let when;
      if (it.from === it.to) when = 'le ' + fmtFr(it.from) + (v ? (v.length ? ' (' + v[0] + ')' : ' (jour OFF)') : '');
      else when = 'du ' + fmtFr(it.from) + ' au ' + fmtFr(it.to) + ' (' + n + ' jours' + (v ? (v.length ? ', dont ' + v.length + ' vacation' + (v.length > 1 ? 's' : '') + ' de cycle' : ', aucune vacation de cycle') : '') + ')';
      return '- ' + it.agent + (it.sub ? ' (' + it.sub + ')' : '') + ' : ' + when + (it.note ? ' — ' + it.note : '');
    };
    const present = [], parts = [];
    ['C', 'REC', 'FORM', 'ABS'].forEach(function (t) {
      const g = items.filter(function (x) { return x.type === t; });
      if (!g.length) return;
      present.push(MAIL_TITLES[t].toLowerCase());
      parts.push(MAIL_TITLES[t].toUpperCase() + ' (' + g.length + ')\n' + g.map(line).join('\n'));
    });
    const greeting = opts.greeting === undefined ? 'Bonjour,' : opts.greeting;
    const signature = opts.signature === undefined ? 'Cordialement,' : opts.signature;
    const lines = [];
    if (greeting) lines.push(greeting, '');
    lines.push('Veuillez trouver ci-dessous les demandes de l\'équipe à enregistrer :', '', parts.join('\n\n'));
    if (signature) lines.push('', signature);
    const period = mn === mx ? 'le ' + fmtFr(mn) : 'du ' + fmtFr(mn) + ' au ' + fmtFr(mx);
    return { subject: opts.subject || ('Demandes de ' + present.join(' / ') + ' — ' + period), body: lines.join('\n'), included: items.map(function (x) { return x.i; }), count: items.length };
  }

  return {
    buildLeaveMail: buildLeaveMail,
    DEFAULT_TABLES: DEFAULT_TABLES, DEFAULT_TABLES_CREUSE: DEFAULT_TABLES_CREUSE, tablesFor: tablesFor, periodOf: periodOf, j0RangeFor: j0RangeFor, DEFAULT_WEIGHTS: DEFAULT_WEIGHTS, DEFAULT_PRIORITY: DEFAULT_PRIORITY, DAY_TYPE_LABEL: DAY_TYPE_LABEL,
    parseRange: parseRange, fmtRange: fmtRange, parseKey: parseKey, toKey: toKey, addDays: addDays, dow: dow,
    daysBetween: daysBetween, monthRange: monthRange, normalizeDate: normalizeDate, normalizeType: normalizeType,
    normValue: normValue, frenchHolidays: frenchHolidays, holidaySet: holidaySet, dayType: dayType,
    buildRoles: buildRoles, slotMetrics: slotMetrics, computeCounters: computeCounters, generateMonth: generateMonth,
    LEAST_GAP: LEAST_GAP, HISTORY_DAYS: HISTORY_DAYS, GAP_DAYS: GAP_DAYS, N1_GAP_SPREAD: N1_GAP_SPREAD, DEFAULT_OPTION_PERIODS: DEFAULT_OPTION_PERIODS, DEFAULT_QUOTAS: DEFAULT_QUOTAS, DEFAULT_BC: DEFAULT_BC, DEFAULT_QUOTA_TYPES: DEFAULT_QUOTA_TYPES,
    quotaFor: quotaFor, bcFor: bcFor, quotaCheck: quotaCheck, quotaCycle: quotaCycle, quotaRange: quotaRange, cardinalOf: cardinalOf,
    ABSENCE_TYPES: ABSENCE_TYPES, absenceLabel: absenceLabel, cycleSpan: cycleSpan, requestSpan: requestSpan,
    leaveBalance: leaveBalance, DEFAULT_LEAVE: DEFAULT_LEAVE, RECUP_TYPES: RECUP_TYPES,
    swapAgents: swapAgents, j0Holder: j0Holder, j0Check: j0Check, changeJ0: changeJ0, updateDays: updateDays, previewMonth: previewMonth, caps: caps, nightShareCap: nightShareCap, staffingCheck: staffingCheck, swapImpact: swapImpact, checkCdt: checkCdt, effDays: effDays, eqDays: eqDays, teamRef: teamRef, devFrom: devFrom, hungarian: hungarian, ZERO: ZERO
  };
});
