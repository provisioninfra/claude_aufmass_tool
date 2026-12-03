/* Plausibilität über viele zufällige Projekte: Stimmen die Pläne und Zahlen
 * des Werkzeugs zueinander? Geprüft wird nicht ein Beispiel, sondern eine
 * Regel, an Hunderten erzeugten Aufmaßen:
 *  1. Der Europlan öffnet für jeden Schlüssel genau die Türen, die er im
 *     Kreuzschließplan öffnet (Eigenschlüssel, I/Z/M, X, gleichschließend).
 *  2. Schlüsselsummen: Europlan/Bestellung = Schlüsselliste (EVVA-Kreuzplan).
 *  3. Zylindersummen: Bestellübersicht = Stückzahlen der Türen; die
 *     Materialliste zählt dieselben (soweit eine Bauform feststeht).
 *  4. Europlan-Zeilen = Längen-Positionen der Türen.
 *  5. Bearbeiten im Europlan und zurück lässt den Plan, wie er war.
 *  6. Einlesen ist stabil (zweimal einlesen = einmal einlesen).
 *  7. Eine unveränderte Kundenrückmeldung ändert nichts.
 *  8. EVVA-Formular: nur erlaubte Zeichen; alle Berichte entstehen.
 * Seed über AUFMASS_SEED, Anzahl über AUFMASS_FAELLE. */
require('../src/js/catalog.js');
const M = require('../src/js/model.js');
const E = require('../src/js/europlan.js');
require('../src/js/freigabe.js');
const F = globalThis.Freigabe;
require('../src/js/pdf.js');
const Reports = require('../src/js/reports.js');
const { einstellungen } = require('./fixture.js');
const Zus = require('../src/js/zusammenfuehren.js');
const J = x => JSON.stringify(x);

let ok = 0, fehler = 0;
const fehlerArten = Object.create(null);
function pruefe(b, art, info) {
  if (b) { ok++; return; }
  fehler++;
  fehlerArten[art] = fehlerArten[art] || [];
  if (fehlerArten[art].length < 3) fehlerArten[art].push(info);
}

/* Kleiner Zufallsgenerator mit Startwert - Fehler sind wiederholbar */
let saat = parseInt(process.env.AUFMASS_SEED || '4711', 10);
function zufall() { saat = (saat * 1103515245 + 12345) & 0x7fffffff; return saat / 0x7fffffff; }
function zahl(a, b) { return a + Math.floor(zufall() * (b - a + 1)); }
function wahl(liste) { return liste[Math.floor(zufall() * liste.length)]; }

const BAUFORMEN = ['Doppelzylinder', 'Halbzylinder', 'Knaufzylinder', 'Briefkastenzylinder', ''];
function projektErzeugen() {
  const p = M.neuesProjekt('Zufall');
  p.anlagenart = 'mechanik'; p.systemMechanik = 'evva-4ks';
  const tueren = [];
  const anzahlTueren = zahl(2, 22);
  for (let i = 0; i < anzahlTueren; i++) {
    const t = M.neueTuer({ nummer: String(i + 1), bezeichnung: 'Tür ' + (i + 1), zylinderBauform: wahl(BAUFORMEN), masseAussen: String(wahl([30, 31, 35, 40])), masseInnen: String(wahl([30, 36, 45])), anzahl: zufall() < 0.2 ? zahl(2, 4) : 1 });
    if (zufall() < 0.08) t.brauchtZylinder = false;
    if (t.zylinderBauform === 'Knaufzylinder') t.zylinderKnaufseite = 'Knauf innen';
    if (t.anzahl > 1 && zufall() < 0.4) M.zylinderPositionenSetzen(t, [{ stk: t.anzahl - 1, aussen: t.masseAussen, innen: t.masseInnen }, { stk: 1, aussen: '45', innen: '50' }]);
    p.tueren.push(t); tueren.push(t);
  }
  /* gleichschließende Paare */
  for (let i = 1; i < tueren.length; i++) if (zufall() < 0.12) M.gleichschliessendSetzen(p, tueren[i].id, tueren[zahl(0, i - 1)].id);
  /* Gruppen */
  const gruppen = [];
  for (let g = 0; g < zahl(0, 3); g++) { const gr = M.neueGruppe({ name: 'Gruppe ' + g }); p.gruppen.push(gr); gruppen.push(gr); }
  /* Personen */
  const personen = [];
  for (let m = 0; m < zahl(0, 14); m++) {
    const ms = gruppen.filter(() => zufall() < 0.25).map(g => g.id);
    const ma = M.neuerMitarbeiter({ name: 'Person ' + m, gruppen: ms, medien: [{ typ: 'Schlüssel', anzahl: zahl(1, 4) }] });
    p.mitarbeiter.push(ma); personen.push(ma);
  }
  /* Spalten: GHS, HS, Extern, EZ, Gruppen, Personen */
  const spalten = [];
  if (zufall() < 0.8) spalten.push(Object.assign(M.neueSchliessung({ kuerzel: 'GHS', bezeichnung: 'GHS', typ: 'ghs', medien: [{ typ: 'Schlüssel', anzahl: 2 }] }), { _rolle: 'ghs' }));
  for (let h = 0; h < zahl(0, 2); h++) spalten.push(Object.assign(M.neueSchliessung({ kuerzel: 'HS' + h, bezeichnung: 'HS ' + h, typ: 'hs', medien: [{ typ: 'Schlüssel', anzahl: zahl(1, 3) }] }), { _rolle: 'hs' }));
  for (let x = 0; x < zahl(0, 2); x++) spalten.push(Object.assign(M.neueSchliessung({ kuerzel: 'EX' + x, bezeichnung: 'Extern ' + x, typ: 'extern', medien: [{ typ: 'Schlüssel', anzahl: zahl(1, 3) }] }), { _rolle: 'x' }));
  for (let z = 0; z < zahl(0, 3); z++) spalten.push(Object.assign(M.neueSchliessung({ kuerzel: 'EZ' + z, bezeichnung: 'EZ ' + z, typ: 'ez', medien: [{ typ: 'Schlüssel', anzahl: zahl(1, 3) }] }), { _rolle: 'ez' }));
  spalten.forEach(s => { delete s._rolle; p.schliessungen.push(s); });
  gruppen.forEach(g => { if (zufall() < 0.85) M.spalteFuer(p, 'gruppe', g.id); });
  personen.forEach(m => { if (zufall() < 0.85) M.spalteFuer(p, 'mitarbeiter', m.id); });
  M.spaltenAngleichen(p);
  /* Kreuze: gemeinsame Türen (Haustür …) und eigene Türen, ein paar Sonderwerte */
  const gemeinsam = tueren.filter(() => zufall() < 0.3);
  p.schliessungen.forEach(s => {
    const typ = s.typ || '';
    tueren.forEach(t => {
      if (M.istMitlaeufer(p, t)) return;
      let w = 'nein';
      if (typ === 'ghs') w = zufall() < 0.9 ? 'ja' : 'nein';
      else if (typ === 'hs' || typ === 'extern') w = zufall() < 0.4 ? 'ja' : 'nein';
      else if (s.art === 'gruppe') w = gemeinsam.indexOf(t) !== -1 && zufall() < 0.6 ? 'ja' : 'nein';
      else w = gemeinsam.indexOf(t) !== -1 && zufall() < 0.7 ? 'ja' : 'nein';
      const r = zufall();
      if (w === 'nein' && r < 0.03) w = 'plan'; else if (w === 'nein' && r < 0.05) w = 'sperr';
      else if (w === 'ja' && r < 0.04) w = 'zeit'; else if (w === 'ja' && r < 0.06) w = 'temp';
      if (w !== 'nein') M.berechtigungSetzenVerbund(p, t.id, s.id, w);
    });
    /* eigene Tür für Personen und EZ: eine bis drei Türen */
    if (s.art === 'mitarbeiter' || typ === 'ez') {
      const n = zufall() < 0.7 ? 1 : zahl(2, 3);
      for (let k = 0; k < n; k++) { const t = wahl(tueren); M.berechtigungSetzenVerbund(p, t.id, s.id, 'ja'); }
    }
  });
  return M.migriere(JSON.parse(JSON.stringify(p)));
}

/* --- 1. Wer öffnet was: Wahrheit aus dem Kreuzschließplan ---------------- */
function wahrheit(p) {
  const out = Object.create(null);    /* Schlüssel -> Set der Basistüren */
  const basis = t => (M.basisTuer(p, t) || t).id;
  const offen = (s, t) => M.istBerechtigt(M.getBerechtigung(p, t.id, s.id));
  p.schliessungen.forEach(s => {
    if (s.art === 'schliessung') out['s:' + s.id] = new Set(p.tueren.filter(t => offen(s, t)).map(basis));
    if (s.art === 'gruppe' && !M.gruppenMitglieder(p, s.gruppeId).length) out['s:' + s.id] = new Set(p.tueren.filter(t => offen(s, t)).map(basis));
  });
  p.mitarbeiter.forEach(m => {
    const eigene = p.schliessungen.filter(s => s.art === 'mitarbeiter' && s.mitarbeiterId === m.id);
    const gr = p.schliessungen.filter(s => s.art === 'gruppe' && (m.gruppen || []).indexOf(s.gruppeId) !== -1);
    const quellen = eigene.concat(gr);
    if (!quellen.length) return;
    out['m:' + m.id] = new Set(p.tueren.filter(t => quellen.some(s => offen(s, t))).map(basis));
  });
  return out;
}

/* --- 1. Wer öffnet was: aus dem Europlan gelesen ------------------------- */
function europlanLesen(p, plan) {
  const out = Object.create(null);
  const a = plan.analyse;
  const basisVon = z => (z.basis || z.tuer).id;
  const OEFFNET = { X: 1, Z: 1, M: 1 };
  const spalteVon = id => plan.spalten.filter(s => s.id === id)[0];
  const zeilenMit = (spId, zeichen) => new Set(plan.zeilen.filter(z => zeichen[z.zellen[spId]]).map(basisVon));
  /* Spalten mit X: ein Schlüssel (Schließung, Person mit eigener Spalte, Gruppe ohne Mitglieder) */
  plan.spalten.forEach(sp => {
    if (sp.auto) return;
    const s = sp.spalte;
    if (s.art === 'schliessung') out['s:' + s.id] = zeilenMit(sp.id, OEFFNET);
    if (s.art === 'mitarbeiter') out['m:' + s.mitarbeiterId] = zeilenMit(sp.id, OEFFNET);
    if (s.art === 'gruppe' && !M.gruppenMitglieder(p, s.gruppeId).length) out['s:' + s.id] = zeilenMit(sp.id, OEFFNET);
  });
  /* Eigenschlüssel: eigene Tür + Z/M aller Gruppen, in denen ihre Tür ein I hat */
  const iSpalten = basisId => plan.spalten.filter(sp => sp.art === 'gruppe' && plan.zeilen.some(z => basisVon(z) === basisId && z.tuer.id === basisId && z.zellen[sp.id] === 'I'));
  const eslSchluessel = [];
  Object.keys(a.inhaber).forEach(b => a.inhaber[b].forEach(i => eslSchluessel.push({ key: 'm:' + i.m.id, heim: b })));
  Object.keys(a.ezJeBasis).forEach(b => a.ezJeBasis[b].forEach(s => eslSchluessel.push({ key: 's:' + s.id, heim: b })));
  eslSchluessel.forEach(k => {
    const set = new Set([k.heim]);
    iSpalten(k.heim).forEach(sp => zeilenMit(sp.id, { Z: 1, M: 1 }).forEach(b => set.add(b)));
    if (out[k.key]) out[k.key + '#doppelt'] = set; else out[k.key] = set;
  });
  /* Gruppenmitglieder ohne eigene Spalte und ohne Eigenschlüssel: reine Gruppenschlüssel */
  p.mitarbeiter.forEach(m => {
    if (out['m:' + m.id]) return;
    const gr = plan.spalten.filter(sp => !sp.auto && sp.spalte.art === 'gruppe' && (m.gruppen || []).indexOf(sp.spalte.gruppeId) !== -1);
    if (!gr.length) return;
    const set = new Set();
    gr.forEach(sp => zeilenMit(sp.id, { Z: 1, M: 1 }).forEach(b => set.add(b)));
    out['m:' + m.id] = set;
  });
  /* Gleiche Schlüssel zusammengefasst: Z ihrer Spalte */
  plan.spalten.forEach(sp => {
    if (!sp.auto || !sp.auto.gleich) return;
    sp.auto.mitglieder.forEach(f => { out[(f.m ? 'm:' + f.m.id : 's:' + f.s.id)] = zeilenMit(sp.id, { Z: 1, M: 1 }); });
  });
  return out;
}
const setText = (p, s) => [...(s || [])].map(id => { const t = M.tuerVon(p, id); return t ? t.nummer : id; }).sort().join(',');

const FAELLE = parseInt(process.env.AUFMASS_FAELLE || '1000', 10);
for (let fall = 0; fall < FAELLE; fall++) {
  const startSaat = saat;
  let p;
  try { p = projektErzeugen(); } catch (e) { pruefe(false, 'Erzeugen', fall + ': ' + e.message); continue; }
  const name = 'Fall ' + fall + ' (Saat ' + startSaat + ')';
  let plan;
  try { plan = E.europlan(p); } catch (e) { pruefe(false, 'Europlan wirft', name + ': ' + e.stack.split('\n').slice(0, 3).join(' | ')); continue; }

  /* 1. gleiche Schließwirkung */
  const soll = wahrheit(p), ist = europlanLesen(p, plan);
  Object.keys(soll).forEach(k => {
    const a = setText(p, soll[k]), b = setText(p, ist[k]);
    pruefe(a === b, 'Europlan öffnet andere Türen als der Kreuzschließplan', name + ' ' + k + ' (' + (k.startsWith('m:') ? (M.mitarbeiterVon(p, k.slice(2)) || {}).name : (p.schliessungen.find(s => s.id === k.slice(2)) || {}).kuerzel) + '): Kreuzplan ' + a + ' / Europlan ' + b);
  });
  Object.keys(ist).forEach(k => { if (k.endsWith('#doppelt')) pruefe(false, 'Schlüssel doppelt im Europlan', name + ' ' + k); });

  /* 2. Schlüsselsummen */
  const best = E.bestellung(p);
  const kp = E.kreuzplan(p);
  const kpSumme = kp.spalten.reduce((s, x) => s + (x.menge || 0), 0) + kp.zeilen.reduce((s, z) => s + (!z.teil && !z.mitlaeufer && z.esl ? z.esl : 0), 0);
  pruefe(best.summeSchluessel === kpSumme, 'Schlüsselsumme Europlan ≠ Schlüsselliste', name + ': Europlan ' + best.summeSchluessel + ' / Liste ' + kpSumme);

  /* 3. Zylindersummen */
  const zylSoll = p.tueren.reduce((s, t) => s + (t.brauchtZylinder === false ? 0 : Math.max(1, parseInt(t.anzahl, 10) || 1)), 0);
  pruefe(best.summeZylinder === zylSoll, 'Zylindersumme der Bestellung falsch', name + ': ' + best.summeZylinder + ' / ' + zylSoll);
  const ml = M.materialliste(p);
  let mlZyl = 0; (ml.systeme || []).forEach(s => (s.positionen || []).forEach(x => { if (x.gruppe === 'Zylinder') mlZyl += x.menge; }));
  const mitBauform = p.tueren.reduce((s, t) => s + (t.brauchtZylinder === false || !t.zylinderBauform ? 0 : Math.max(1, parseInt(t.anzahl, 10) || 1)), 0);
  pruefe(mlZyl === mitBauform, 'Materialliste zählt andere Zylinder', name + ': ' + mlZyl + ' / ' + mitBauform);

  /* 4. Zeilen = Positionen */
  const posSumme = p.tueren.reduce((s, t) => s + M.zylinderPositionen(t).length, 0);
  pruefe(plan.zeilen.length === posSumme, 'Europlan-Zeilen ≠ Längen-Positionen', name + ': ' + plan.zeilen.length + ' / ' + posSumme);
  const stkSumme = plan.zeilen.reduce((s, z) => s + z.stk, 0), anzSumme = p.tueren.reduce((s, t) => s + Math.max(1, parseInt(t.anzahl, 10) || 1), 0);
  pruefe(stkSumme === anzSumme, 'Stk. im Europlan ≠ Stückzahl der Türen', name + ': ' + stkSumme + ' / ' + anzSumme);

  /* 5. Bearbeiten und zurück */
  const vorher = JSON.stringify(p.matrix);
  /* nur Gruppen, deren Mitglieder keine angelegte Gruppe haben - sonst zeigt
     der Europlan das Z richtig in einer anderen Spalte */
  plan.spalten.filter(s => s.auto && !s.auto.gleich && s.auto.mitglieder.every(f => !f.m || !(f.m.gruppen || []).length)).slice(0, 2).forEach(sp => {
    /* eine Tür, die noch kein Eigenschlüssel öffnet - sonst wandert sie nach dem Z in eine andere Gruppenspalte */
    const z = plan.zeilen.find(x => !x.mitlaeufer && !x.teil && x.zellen[sp.id] === '' && !(plan.analyse.faltJeHeim[x.tuer.id] || []).length && !(plan.analyse.ezJeBasis[x.tuer.id] || []).length &&
      !plan.analyse.faltbar.some(f => f.geteilt.some(b => b.id === x.tuer.id)));
    if (!z) return;
    const r1 = E.zelleSetzen(p, z.tuer.id, sp.id, 'Z');
    /* Hat die Gruppe nur ein Mitglied, bekommt es mit der neuen Tür eine zweite
       eigene Tür und wird wieder eine Spalte - die Gruppenspalte gibt es dann
       nicht mehr. Der Rückweg zählt nur, solange sie besteht. */
    const danach = E.europlan(p).spalten.filter(x => x.id === sp.id)[0];
    const kennung = g => g.mitglieder.map(f => f.s.id + '@' + f.heim.id).sort().join();
    const gleicheMitglieder = danach && kennung(danach.auto) === kennung(sp.auto) && danach.auto.zentral.some(b => b.id === z.tuer.id);
    if (!gleicheMitglieder) {
      sp.auto.mitglieder.forEach(f => M.berechtigungSetzenVerbund(p, z.tuer.id, f.s.id, 'nein'));
      pruefe(r1.ok && JSON.stringify(p.matrix) === vorher, 'Z setzen und wieder wegnehmen ändert den Plan', name + ' Tür ' + z.tuer.nummer + ' (Spalte aufgelöst)');
      return;
    }
    const r2 = E.zelleSetzen(p, z.tuer.id, sp.id, '');
    pruefe(r1.ok && r2.ok && JSON.stringify(p.matrix) === vorher, 'Z setzen und wieder wegnehmen ändert den Plan', name + ' Tür ' + z.tuer.nummer + ' ' + JSON.stringify([r1, r2]));
  });

  /* 6. Einlesen stabil */
  const einmal = M.migriere(JSON.parse(JSON.stringify(p)));
  const zweimal = M.migriere(JSON.parse(JSON.stringify(einmal)));
  pruefe(JSON.stringify(einmal) === JSON.stringify(zweimal), 'zweimal einlesen ≠ einmal', name);
  pruefe(JSON.stringify(einmal.matrix) === JSON.stringify(p.matrix), 'Einlesen verändert Kreuze', name);

  /* 7. unveränderte Kundenrückmeldung */
  try {
    const kopie = JSON.parse(JSON.stringify(p)); kopie.freigabenLokal = [];
    const daten = F.erstellen(kopie, { freigegebeneSchliessungen: kopie.schliessungen.map(s => s.id), rechte: { m: 1, g: 0, s: 0 } });
    F.freigabeMerken(kopie, daten);
    const rund = F.ausAnker(F.alsAnker(daten));
    const ant = F.antwortErstellen(rund, rund.matrix, { ma: rund.ma, n: [] });
    const vorM = JSON.stringify(kopie.matrix), vorMa = JSON.stringify(kopie.mitarbeiter);
    const ber = F.antwortUebernehmen(kopie, F.antwortAusSchluessel(F.antwortAlsSchluessel(ant)), {});
    pruefe(JSON.stringify(kopie.matrix) === vorM && JSON.stringify(kopie.mitarbeiter) === vorMa && !ber.uebernommen, 'unveränderte Rückmeldung ändert etwas', name + ' ' + JSON.stringify(ber).slice(0, 200));
  } catch (e) { pruefe(false, 'Freigabe wirft', name + ': ' + e.message); }

  /* 9. Kundenrückmeldung mit Änderungen: genau das kommt an, sonst nichts */
  try {
    const kopie = JSON.parse(JSON.stringify(p)); kopie.freigabenLokal = [];
    const frei = kopie.schliessungen.filter(() => zufall() < 0.5).map(s => s.id);
    const daten = F.erstellen(kopie, { freigegebeneSchliessungen: frei, rechte: { m: 1, g: 0, s: 0 }, vorgabenSchuetzen: true });
    F.freigabeMerken(kopie, daten);
    const rund = F.ausAnker(F.alsAnker(daten));
    const matrix = rund.matrix.split('');
    const S = rund.s.length;
    /* gleichschließende Türen setzt die Kundenseite gemeinsam: nur Türen ohne Partner */
    const imVerbund = new Set(); (rund.vb || []).forEach(g => g.forEach(id => imVerbund.add(id)));
    const gewollt = Object.create(null);
    for (let i = 0; i < matrix.length; i++) {
      const tId = rund.t[Math.floor(i / S)][0], sId = rund.s[i % S][0];
      if (rund.maske[i] !== '1' || imVerbund.has(tId) || zufall() > 0.3) continue;
      matrix[i] = matrix[i] === '1' ? '0' : '1';
      gewollt[tId + '|' + sId] = matrix[i] === '1' ? 'ja' : 'nein';
    }
    const neuZellen = rund.t.map(x => (!imVerbund.has(x[0]) && zufall() < 0.3) ? '1' : '0').join('');
    const ant = F.antwortErstellen(rund, matrix.join(''), { ma: rund.ma.concat([['neu-plaus1', 'Neue Person', [], [['Schlüssel', 2]]]]), n: [['mitarbeiter', 'neu-plaus1', neuZellen]] });
    const vorher = JSON.parse(JSON.stringify(kopie.matrix));
    F.antwortUebernehmen(kopie, F.antwortAusSchluessel(F.antwortAlsSchluessel(ant)), {});
    let falsch = [];
    Object.keys(gewollt).forEach(k => { const ist = kopie.matrix[k] || 'nein'; if (ist !== gewollt[k]) falsch.push(k + ' soll ' + gewollt[k] + ' ist ' + ist); });
    Object.keys(Object.assign({}, vorher, kopie.matrix)).forEach(k => {
      if (gewollt[k] !== undefined) return;
      const [tId, sId] = k.split('|');
      const neueSpalte = !kopie.schliessungen.some(s => s.id === sId) || !p.schliessungen.some(s => s.id === sId);
      if (!neueSpalte && (vorher[k] || 'nein') !== (kopie.matrix[k] || 'nein')) falsch.push(k + ' ungefragt ' + vorher[k] + ' -> ' + kopie.matrix[k]);
    });
    pruefe(!falsch.length, 'Rückmeldung: andere Kreuze als gewollt', name + ': ' + falsch.slice(0, 3).join('; '));
    const neu = kopie.mitarbeiter.find(m => m.name === 'Neue Person');
    const neuSp = neu && kopie.schliessungen.find(s => s.art === 'mitarbeiter' && s.mitarbeiterId === neu.id);
    const neuOffen = neuSp ? kopie.tueren.filter(x => !M.istMitlaeufer(kopie, x) && M.getBerechtigung(kopie, x.id, neuSp.id) === 'ja').map(x => x.id).sort().join() : '';
    const neuSoll = rund.t.filter((x, i) => neuZellen[i] === '1').map(x => x[0]).sort().join();
    pruefe(neu && neu.medien[0].anzahl === 2 && (neuSoll === '' || neuOffen === neuSoll), 'Rückmeldung: neue Person falsch übernommen', name + ': ' + neuOffen + ' / ' + neuSoll);
  } catch (e) { pruefe(false, 'Rückmeldung wirft', name + ': ' + e.stack.split('\n').slice(0, 2).join(' | ')); }

  /* 10. Zwei Geräte ändern verschiedene Felder: beide Änderungen bleiben */
  try {
    const basis = JSON.parse(JSON.stringify(p));
    const a = JSON.parse(JSON.stringify(p)), b = JSON.parse(JSON.stringify(p));
    const ta = a.tueren.filter(x => !M.istMitlaeufer(a, x)), sa = a.schliessungen;
    if (ta.length >= 2 && sa.length) {
      const k1 = ta[0].id + '|' + sa[0].id, k2 = ta[ta.length - 1].id + '|' + sa[sa.length - 1].id;
      if (k1 !== k2) {
        a.matrix[k1] = a.matrix[k1] === 'ja' ? undefined : 'ja'; if (a.matrix[k1] === undefined) delete a.matrix[k1];
        b.matrix[k2] = b.matrix[k2] === 'ja' ? undefined : 'ja'; if (b.matrix[k2] === undefined) delete b.matrix[k2];
        a.tueren[0].notiz = 'Gerät A'; b.tueren[b.tueren.length - 1].masseAussen = '55';
        const erg = Zus.projekte(basis, a, b);
        const r = erg.ergebnis;
        pruefe(!erg.konflikte.length && r.matrix[k1] === a.matrix[k1] && r.matrix[k2] === b.matrix[k2], 'Zusammenführen verliert ein Kreuz', name + ' ' + J(erg.konflikte).slice(0, 200));
        const ra = r.tueren.find(x => x.id === a.tueren[0].id), rb = r.tueren.find(x => x.id === b.tueren[b.tueren.length - 1].id);
        pruefe(ra && rb && ra.notiz === 'Gerät A' && rb.masseAussen === '55', 'Zusammenführen verliert eine Türangabe', name);
      }
    }
  } catch (e) { pruefe(false, 'Zusammenführen wirft', name + ': ' + e.message); }

  /* 8. EVVA-Formular und Berichte */
  try {
    const blatt = E.evvaBlatt(p, {}, 'euro');
    const erlaubt = /^[XOZIM]$/;
    const falsch = Object.keys(blatt.zellen).filter(k => { const m = /^([A-Z]+)(\d+)$/.exec(k); if (!m || +m[2] < 5) return false; const spalte = m[1]; return (spalte.length > 1 || spalte > 'G') && !erlaubt.test(String(blatt.zellen[k].v)); });
    pruefe(!falsch.length, 'EVVA-Formular: unerlaubtes Zeichen', name + ' ' + falsch.slice(0, 3).map(k => k + '=' + blatt.zellen[k].v).join(' '));
    const mappe = E.evvaMappe(p, {}, 'kreuz');
    pruefe(mappe.blaetter.length === 3, 'EVVA-Mappe unvollständig', name);
  } catch (e) { pruefe(false, 'EVVA wirft', name + ': ' + e.message); }
  if (fall % 10 === 0) {
    ['schliessplan', 'europlan', 'materialliste', 'tuerliste', 'pruefprotokoll'].forEach(art => {
      try { const doc = Reports[art](p, einstellungen, {}); pruefe(doc.build().length > 1000, 'Bericht leer', name + ' ' + art); }
      catch (e) { pruefe(false, 'Bericht wirft', name + ' ' + art + ': ' + e.message); }
    });
  }
}

Object.keys(fehlerArten).forEach(art => {
  console.log('  FEHL ' + art);
  fehlerArten[art].forEach(x => console.log('         -> ' + x));
});
console.log('\nErgebnis Plausibilität: ' + ok + ' ok, ' + fehler + ' Fehler (' + FAELLE + ' zufällige Projekte)');
process.exit(fehler ? 1 : 0);
