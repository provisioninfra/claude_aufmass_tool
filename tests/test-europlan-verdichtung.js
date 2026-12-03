/* Europlan als Verdichtung des Kreuzschließplans: Personen mit eigener Tür
 * werden Eigenschlüssel (ESL), gemeinsame Türen Zentralzylinder (Z) in
 * automatisch gebildeten Gruppenspalten, gleiche Schlüssel ohne eigene Tür
 * eine Spalte mit Menge; gleichschließende Türen werden vorgeschlagen.
 * Erst im Modell, dann in der Oberfläche. */
const path = require('path');
require('../src/js/catalog.js');
const M = require('../src/js/model.js');
const E = require('../src/js/europlan.js');
const Z = require('../src/js/zusammenfuehren.js');
const { starte, ersteProjektOeffnen, istUmgebungsGeraeusch } = require('./browser.js');
const { einstellungen } = require('./fixture.js');

let ok = 0, fehler = 0;
function pruefe(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i !== undefined ? '\n         -> ' + String(i).slice(0, 400) : '')); } }
const J = x => JSON.stringify(x);

/* Ein Wohnhaus wie im Alltag: je Mieter eine Spalte mit Wohnung, Haustür,
   Müll- und Fahrradraum (drei auch Tiefgarage), ein Hausmeister, ein GHS */
function wohnhaus(mitKeller, mieter) {
  mieter = mieter || 8;
  const p = M.neuesProjekt('Wohnhaus');
  const T = (nr, bez) => { const t = M.neueTuer({ nummer: nr, bezeichnung: bez, zylinderBauform: 'Doppelzylinder', masseAussen: '31', masseInnen: '36' }); p.tueren.push(t); return t; };
  const t = { haus: T('1', 'Haustür'), muell: T('2', 'Müllraum'), rad: T('3', 'Fahrradraum'), tg: T('4', 'Tiefgarage'), hz: T('5', 'Heizung') };
  const ghs = M.neueSchliessung({ kuerzel: 'GHS', bezeichnung: 'Generalhauptschlüssel', typ: 'ghs', medien: [{ typ: 'Schlüssel', anzahl: 2 }] });
  p.schliessungen.push(ghs);
  const hm = M.neuerMitarbeiter({ name: 'Hausmeister', medien: [{ typ: 'Schlüssel', anzahl: 1 }] }); p.mitarbeiter.push(hm);
  const hmS = M.spalteFuer(p, 'mitarbeiter', hm.id);
  const w = [], k = [], ms = [], spalten = [];
  for (let i = 1; i <= mieter; i++) {
    w.push(T(String(10 + i), 'Wohnung ' + i));
    if (mitKeller) k.push(T(String(30 + i), 'Keller ' + i));
    const m = M.neuerMitarbeiter({ name: 'Mieter ' + i, medien: [{ typ: 'Schlüssel', anzahl: 3 }] }); p.mitarbeiter.push(m); ms.push(m);
    const s = M.spalteFuer(p, 'mitarbeiter', m.id); spalten.push(s);
    [w[i - 1], t.haus, t.muell, t.rad].concat(mitKeller ? [k[i - 1]] : []).forEach(x => M.berechtigungSetzenVerbund(p, x.id, s.id, 'ja'));
    if (i <= 3) M.berechtigungSetzenVerbund(p, t.tg.id, s.id, 'ja');
  }
  p.tueren.forEach(x => { if (!/Wohnung/.test(x.bezeichnung)) M.berechtigungSetzenVerbund(p, x.id, ghs.id, 'ja'); });
  [t.haus, t.muell, t.rad, t.tg, t.hz].forEach(x => M.berechtigungSetzenVerbund(p, x.id, hmS.id, 'ja'));
  return { p, t, w, k, ms, spalten, ghs, hm, hmS };
}
const zeile = (plan, tuer) => plan.zeilen.filter(z => z.tuer.id === tuer.id)[0];

console.log('\n== Wohnhaus: aus 10 Spalten werden 3 ==');
let W1 = wohnhaus(false);
let plan = E.europlan(W1.p);
pruefe(M.spaltenSortiert(W1.p).length === 10 && plan.spalten.length === 3, 'Kreuzschließplan 10 Spalten, Europlan 3 (GHS und zwei Gruppenspalten)', plan.spalten.map(s => s.schlNr).join(','));
const z1 = plan.spalten.filter(s => s.auto && s.auto.zentral.some(b => b.id === W1.t.haus.id))[0];
const z2 = plan.spalten.filter(s => s.auto && s.auto.zentral.some(b => b.id === W1.t.tg.id))[0];
pruefe(z1 && z2 && z1.schlNr === 'Z1' && z2.schlNr === 'Z2', 'die Gruppenspalten heißen Z1 und Z2', plan.spalten.map(s => s.schlNr).join(','));
pruefe(z1 && z1.funktion === 'Haustür, Müllraum, Fahrradraum', 'Z1 trägt die Namen ihrer Türen', z1 && z1.funktion);
pruefe(['haus', 'muell', 'rad'].every(n => zeile(plan, W1.t[n]).zellen[z1.id] === 'Z') && zeile(plan, W1.t.tg).zellen[z1.id] === '', 'Z an Haustür, Müll- und Fahrradraum, nicht an der Tiefgarage');
pruefe(W1.w.every(x => zeile(plan, x).esl === 3 && zeile(plan, x).zellen[z1.id] === 'I'), 'jede Wohnung: ESL 3 und I in Z1');
pruefe(W1.w.slice(0, 3).every(x => zeile(plan, x).zellen[z2.id] === 'I') && W1.w.slice(3).every(x => zeile(plan, x).zellen[z2.id] === ''), 'I in Z2 nur bei den drei Mietern mit Tiefgarage');
pruefe(zeile(plan, W1.t.hz).esl === 1 && zeile(plan, W1.t.hz).zellen[z1.id] === 'I' && zeile(plan, W1.t.hz).zellen[z2.id] === 'I',
  'der Hausmeister öffnet nur die Heizung allein: ESL 1 dort, I in beiden Gruppen');
pruefe(plan.hinweise.length === 0 && plan.vorschlaege.length === 0, 'keine Hinweise, keine Vorschläge', J(plan.hinweise));
/* Die Schlüssel stimmen: dieselben Türen wie im Kreuzschließplan */
const kp = E.kreuzplan(W1.p);
const m1 = kp.spalten.filter(s => s.mitarbeiter && s.mitarbeiter.name === 'Mieter 1')[0];
const offenM1 = kp.zeilen.filter(z => z.zellen[m1.id] === 'X').map(z => z.tuer.bezeichnung).sort();
pruefe(J(offenM1) === J(['Fahrradraum', 'Haustür', 'Müllraum', 'Tiefgarage', 'Wohnung 1']), 'die Schlüsselliste nennt für Mieter 1 genau seine Türen', J(offenM1));
const best = E.bestellung(W1.p);
pruefe(best.summeSchluessel === 2 + 8 * 3 + 1, 'Bestellung: 2 GHS + 8 × 3 Mieter + 1 Hausmeister = 27 Schlüssel', best.summeSchluessel);
pruefe(!best.schluessel.some(s => /^Z\d/.test(s.schlNr) && s.menge > 0), 'die Gruppenspalten bringen keine zusätzlichen Schlüssel');

console.log('\n== Bearbeiten im Europlan wirkt im Kreuzschließplan ==');
pruefe(J(E.moeglicheZeichen(W1.p, W1.t.muell.id, z1.id)) === J(['', 'Z']), 'an einer Z-Tür: Z oder leer');
pruefe(E.zelleSetzen(W1.p, W1.t.muell.id, z1.id, '').ok && W1.spalten.every(s => M.getBerechtigung(W1.p, W1.t.muell.id, s.id) === 'nein'),
  'Z wegnehmen nimmt allen Mietern das Kreuz am Müllraum');
plan = E.europlan(W1.p);
pruefe(plan.spalten.filter(s => s.auto).length === 2 && zeile(plan, W1.t.muell).zellen[plan.spalten.filter(s => s.auto)[0].id] === '', 'der Müllraum steht nicht mehr in der Gruppe');
const z1neu = plan.spalten.filter(s => s.auto && s.auto.zentral.some(b => b.id === W1.t.haus.id))[0];
pruefe(E.zelleSetzen(W1.p, W1.t.muell.id, z1neu.id, 'Z').ok && W1.spalten.every(s => M.getBerechtigung(W1.p, W1.t.muell.id, s.id) === 'ja'), 'Z wieder setzen gibt allen das Kreuz zurück');
/* Ein neuer Mieter nur mit seiner Wohnung: ESL ohne Gruppe, dann per I in die Gruppe */
const w9 = M.neueTuer({ nummer: '19', bezeichnung: 'Wohnung 9' }); W1.p.tueren.push(w9);
const m9 = M.neuerMitarbeiter({ name: 'Mieter 9', medien: [{ typ: 'Schlüssel', anzahl: 2 }] }); W1.p.mitarbeiter.push(m9);
const s9 = M.spalteFuer(W1.p, 'mitarbeiter', m9.id);
M.berechtigungSetzenVerbund(W1.p, w9.id, s9.id, 'ja');
plan = E.europlan(W1.p);
const z1b = plan.spalten.filter(s => s.auto && s.auto.zentral.some(b => b.id === W1.t.haus.id))[0];
pruefe(zeile(plan, w9).esl === 2 && zeile(plan, w9).zellen[z1b.id] === '' && plan.spalten.length === 3, 'Mieter 9 mit nur seiner Wohnung: ESL 2, noch nicht in der Gruppe');
pruefe(J(E.moeglicheZeichen(W1.p, w9.id, z1b.id)) === J(['', 'I', 'M']), 'an seiner Wohnung werden I und M angeboten');
pruefe(E.zelleSetzen(W1.p, w9.id, z1b.id, 'I').ok && ['haus', 'muell', 'rad'].every(n => M.getBerechtigung(W1.p, W1.t[n].id, s9.id) === 'ja'),
  'I nimmt ihn auf: im Kreuzschließplan bekommt er Haustür, Müll- und Fahrradraum');
plan = E.europlan(W1.p);
const z1c = plan.spalten.filter(s => s.auto && s.auto.zentral.some(b => b.id === W1.t.haus.id))[0];
pruefe(zeile(plan, w9).zellen[z1c.id] === 'I' && plan.spalten.length === 3, 'und steht mit I in derselben Gruppe - keine neue Spalte');
const r = E.zelleSetzen(W1.p, w9.id, z1c.id, '');
pruefe(r.ok && /Mieter 9/.test(r.hinweis || '') && M.getBerechtigung(W1.p, W1.t.haus.id, s9.id) === 'nein', 'leer an seiner Wohnung nimmt ihn wieder heraus, mit Hinweis', J(r));

console.log('\n== Name und Nummer einer Gruppenspalte ==');
plan = E.europlan(W1.p);
const zg = plan.spalten.filter(s => s.auto)[0];
pruefe(E.zentralBenennen(W1.p, zg.id, 'Mieterschlüssel', 'M') && E.europlan(W1.p).spalten.filter(s => s.id === zg.id)[0].funktion === 'Mieterschlüssel', 'umbenannt: Funktion „Mieterschlüssel“');
pruefe(E.europlan(W1.p).spalten.filter(s => s.id === zg.id)[0].schlNr === 'M', 'und Schl.Nr. „M“');
const mig = M.migriere(JSON.parse(J(Object.assign({}, W1.p, { europlanNamen: Object.assign({}, W1.p.europlanNamen, { 'boese': { name: 'x' }, 'auto-abc': 'kein Objekt' }) }))));
pruefe(mig.europlanNamen[zg.id] && mig.europlanNamen[zg.id].name === 'Mieterschlüssel' && !mig.europlanNamen.boese && !mig.europlanNamen['auto-abc'], 'der Name übersteht das Speichern, Fremdes fällt heraus', J(mig.europlanNamen));
pruefe(!E.zentralBenennen(W1.p, 'sch-123', 'x', 'y'), 'nur automatische Spalten lassen sich so benennen');
pruefe(E.zentralBenennen(W1.p, zg.id, '', '') && !W1.p.europlanNamen[zg.id], 'leer = wieder der Vorschlag');

console.log('\n== Wohnung und Keller: Vorschlag „gleichschließend“ ==');
let W2 = wohnhaus(true);
plan = E.europlan(W2.p);
pruefe(plan.spalten.length === 10 && plan.vorschlaege.length === 8, 'mit eigenen Kellern bleiben die Mieter Spalten - dafür 8 Vorschläge', plan.spalten.length + ' / ' + plan.vorschlaege.length);
const v1 = plan.vorschlaege.filter(v => v.name === 'Mieter 1')[0];
pruefe(v1 && J(v1.tueren.map(x => x.bezeichnung)) === J(['Wohnung 1', 'Keller 1']) && J(v1.folgen) === J(['GHS öffnet dann auch Wohnung 1']), 'der Vorschlag nennt die Türen und die Folge', J(v1 && v1.folgen));
pruefe(E.vorschlagAusblenden(W2.p, v1.schluessel) && E.europlan(W2.p).vorschlaege.length === 7, '„Nicht vorschlagen“ blendet ihn aus');
pruefe(M.migriere(JSON.parse(J(W2.p))).europlanVorschlaegeAus.indexOf(v1.schluessel) !== -1, 'und das bleibt gespeichert');
E.europlan(W2.p).vorschlaege.forEach(v => E.vorschlagUebernehmen(W2.p, v.schluessel));
E.vorschlagUebernehmen(W2.p, v1.schluessel);
plan = E.europlan(W2.p);
pruefe(plan.spalten.length === 3 && plan.vorschlaege.length === 0, 'nach dem Übernehmen: 3 Spalten', plan.spalten.map(s => s.schlNr).join(','));
pruefe(W2.k.every((x, i) => zeile(plan, x).zylNr === zeile(plan, W2.w[i]).zylNr && zeile(plan, x).esl === null && zeile(plan, W2.w[i]).esl === 3),
  'Keller n trägt die Zyl.Nr. der Wohnung n, ESL nur an der Wohnung');
pruefe(M.getBerechtigung(W2.p, W2.w[0].id, W2.ghs.id) === 'ja', 'wie angekündigt öffnet der GHS jetzt auch die Wohnungen');

console.log('\n== Wann eine Person Spalte bleibt ==');
let W3 = wohnhaus(false, 3);
/* Ehepaar: zwei Spalten, eine Wohnung - beide werden ESL, die Summe zählt */
const ehe = M.neuerMitarbeiter({ name: 'Frau Mieter 1', medien: [{ typ: 'Schlüssel', anzahl: 2 }] }); W3.p.mitarbeiter.push(ehe);
const eheS = M.spalteFuer(W3.p, 'mitarbeiter', ehe.id);
[W3.w[0], W3.t.haus, W3.t.muell, W3.t.rad].forEach(x => M.berechtigungSetzenVerbund(W3.p, x.id, eheS.id, 'ja'));
/* Sie öffnet die Tiefgarage nicht, er schon: Ein I an der Wohnung gälte für
   beide - also bleiben beide Spalten */
plan = E.europlan(W3.p);
pruefe(plan.spalten.some(s => s.id === eheS.id) && plan.spalten.some(s => s.id === W3.spalten[0].id) && plan.hinweise.some(h => /andere weitere Türen/.test(h)),
  'Ehepaar mit verschiedenen Türen (nur er hat die Tiefgarage): beide bleiben Spalten, mit Hinweis', J(plan.hinweise));
M.berechtigungSetzenVerbund(W3.p, W3.t.tg.id, eheS.id, 'ja');
plan = E.europlan(W3.p);
pruefe(zeile(plan, W3.w[0]).esl === 5 && !plan.spalten.some(s => s.spalte.art === 'mitarbeiter'), 'mit denselben Türen: ESL 3 + 2 = 5 an der gemeinsamen Wohnung', zeile(plan, W3.w[0]).esl);
/* zeitlich begrenzt an einer gemeinsamen Tür */
M.berechtigungSetzenVerbund(W3.p, W3.t.muell.id, W3.spalten[1].id, 'zeit');
plan = E.europlan(W3.p);
pruefe(plan.spalten.some(s => s.id === W3.spalten[1].id) && plan.hinweise.some(h => /Mieter 2/.test(h) && /zeitlich/.test(h)), 'zeitlich begrenzt am Müllraum: Mieter 2 bleibt Spalte, mit Hinweis', J(plan.hinweise));
M.berechtigungSetzenVerbund(W3.p, W3.t.muell.id, W3.spalten[1].id, 'ja');
/* Hausmeister mit fünf eigenen Türen */
const lager = ['Lager 1', 'Lager 2', 'Lager 3', 'Lager 4'].map((b, i) => { const x = M.neueTuer({ nummer: '6' + i, bezeichnung: b }); W3.p.tueren.push(x); M.berechtigungSetzenVerbund(W3.p, x.id, W3.hmS.id, 'ja'); return x; });
plan = E.europlan(W3.p);
pruefe(plan.spalten.some(s => s.id === W3.hmS.id) && plan.hinweise.some(h => /Hausmeister/.test(h) && /5 Türen/.test(h)) && !plan.vorschlaege.some(v => v.name === 'Hausmeister'),
  'ein Schlüssel mit fünf eigenen Türen bleibt Spalte - ohne Vorschlag, mit Hinweis', J(plan.hinweise));
/* Gleiche Schlüssel ohne eigene Tür: zusammen eine Spalte */
const rein = ['Reinigung A', 'Reinigung B', 'Reinigung C'].map(n => { const m = M.neuerMitarbeiter({ name: n, medien: [{ typ: 'Schlüssel', anzahl: 1 }] }); W3.p.mitarbeiter.push(m); const s = M.spalteFuer(W3.p, 'mitarbeiter', m.id); [W3.t.haus, W3.t.muell].forEach(x => M.berechtigungSetzenVerbund(W3.p, x.id, s.id, 'ja')); return s; });
plan = E.europlan(W3.p);
const gleich = plan.spalten.filter(s => s.auto && s.auto.gleich)[0];
pruefe(gleich && gleich.menge === 3 && rein.every(s => !plan.spalten.some(x => x.id === s.id)) && /Reinigung A/.test(gleich.funktion),
  'drei Reinigungskräfte mit denselben Türen: eine Spalte, Menge 3', gleich && J([gleich.funktion, gleich.menge]));
pruefe(gleich && zeile(plan, W3.t.haus).zellen[gleich.id] === 'Z' && zeile(plan, W3.t.rad).zellen[gleich.id] === '', 'Z an ihren Türen');
pruefe(E.bestellung(W3.p).schluessel.some(s => s.schlNr === gleich.schlNr && s.menge === 3), 'in der Bestellung als ein Schlüssel mit Menge 3');
pruefe(E.kreuzplan(W3.p).spalten.filter(s => s.mitarbeiter && /Reinigung/.test(s.mitarbeiter.name)).length === 3, 'die Schlüsselliste führt sie weiter einzeln (mit Namen)');

console.log('\n== Befunde der Plausibilitätsprüfung bleiben behoben ==');
{
  /* Gemeinsame Wohnung, aber nur einer hat die Tiefgarage: keiner bekommt sie im Europlan dazu */
  const q = M.neuesProjekt('Befunde');
  const T = (nr, bez, extra) => { const x = M.neueTuer(Object.assign({ nummer: nr, bezeichnung: bez, zylinderBauform: 'Doppelzylinder', masseAussen: '31', masseInnen: '36' }, extra || {})); q.tueren.push(x); return x; };
  const P = (name, n) => { const m = M.neuerMitarbeiter({ name, medien: [{ typ: 'Schlüssel', anzahl: n || 1 }] }); q.mitarbeiter.push(m); return { m, s: M.spalteFuer(q, 'mitarbeiter', m.id) }; };
  const setze = (x, s, w) => M.berechtigungSetzenVerbund(q, x.id, s.id, w || 'ja');
  const w = T('1', 'Wohnung'), haus = T('2', 'Haus'), tg = T('3', 'Tiefgarage'), wf = T('4', 'Wohnung F'), wd = T('5', 'Wohnung D'), we = T('6', 'Wohnung E');
  const A1 = P('A'), B1 = P('B'), F1 = P('F'), D1 = P('D'), E1 = P('E');
  [w, haus].forEach(x => setze(x, A1.s)); [w, haus, tg].forEach(x => setze(x, B1.s)); [wf, haus].forEach(x => setze(x, F1.s)); [wd, tg].forEach(x => setze(x, D1.s)); [we, tg].forEach(x => setze(x, E1.s));
  let pl = E.europlan(q);
  const zw = pl.zeilen.find(z => z.tuer.id === w.id);
  const tgSpalten = pl.spalten.filter(s => s.auto && pl.zeilen.find(z => z.tuer.id === tg.id).zellen[s.id] === 'Z');
  pruefe(!tgSpalten.some(s => zw.zellen[s.id] === 'I'), 'gemeinsame Wohnung, nur B hat die Tiefgarage: an der Wohnung kein I in der Tiefgaragen-Spalte', J(pl.spalten.map(s => s.schlNr)));

  /* Eigene Tür ohne Zylinder (Wandleser): der Schlüssel bleibt Spalte, nichts fällt aus dem Formular */
  const b1 = T('7', 'Büro Wandleser', { brauchtZylinder: false });
  const I1 = P('Ida', 2); [b1, haus].forEach(x => setze(x, I1.s));
  pl = E.europlan(q);
  pruefe(pl.spalten.some(s => s.id === I1.s.id) && pl.hinweise.some(h => /keinen Zylinder/.test(h)), 'eigene Tür ohne Zylinder: Ida bleibt Spalte, mit Hinweis', J(pl.hinweise));

  /* ESL an einer gemeinsamen Tür: eine Einzelschließung, auch beim zweiten Mal */
  const vorSchl = E.bestellung(q).summeSchluessel;
  pruefe(E.eslSetzen(q, haus.id, 1, { typ: 'Schlüssel' }).ok && E.eslSetzen(q, haus.id, 1, { typ: 'Schlüssel' }).ok, 'ESL 1 an der Haustür zweimal gesetzt');
  pl = E.europlan(q);
  const ezs = q.schliessungen.filter(s => s.typ === 'ez');
  pruefe(ezs.length === 1 && pl.zeilen.find(z => z.tuer.id === haus.id).esl === 1 && E.bestellung(q).summeSchluessel === vorSchl + 1,
    'genau eine Einzelschließung, ESL 1 an der Haustür, ein Schlüssel mehr', J([ezs.length, pl.zeilen.find(z => z.tuer.id === haus.id).esl, vorSchl, E.bestellung(q).summeSchluessel]));
  const hausSpalten = pl.spalten.filter(s => s.auto && ['Z', 'M'].indexOf(pl.zeilen.find(z => z.tuer.id === haus.id).zellen[s.id]) !== -1);
  pruefe(hausSpalten.length && hausSpalten.every(s => pl.zeilen.find(z => z.tuer.id === haus.id).zellen[s.id] === 'M'), 'die Gruppe sperrt die Haustür jetzt mit (M)');

  /* Leer an einer leeren Gruppenzelle nimmt niemanden aus der Gruppe */
  const lab = M.neueGruppe({ name: 'Labor' }); q.gruppen.push(lab); const labS = M.spalteFuer(q, 'gruppe', lab.id);
  const r101 = T('8', 'Raum 101'), r5 = T('9', 'Tür 5');
  setze(r5, labS);
  const anna = P('Anna'); anna.m.gruppen = [lab.id];
  setze(r101, anna.s); setze(haus, anna.s, 'zeit');
  pl = E.europlan(q);
  pruefe(pl.zeilen.find(z => z.tuer.id === r101.id).zellen[labS.id] === '' && E.zelleSetzen(q, r101.id, labS.id, '').ok && anna.m.gruppen.indexOf(lab.id) !== -1,
    'leer an einer leeren Gruppenzelle: Anna bleibt in der Gruppe', J(anna.m.gruppen));

  /* Zwei Schlüssel mit derselben eigenen Tür: verschiedene Schl.Nr. */
  const bernd = P('Bernd'); setze(r101, bernd.s); setze(haus, bernd.s);
  pl = E.europlan(q);
  const nummern = pl.spalten.map(s => String(s.schlNr).toUpperCase()).filter(Boolean);
  pruefe(nummern.length === new Set(nummern).size, 'jede Spalte des Europlans hat eine eigene Schl.Nr.', nummern.join(','));
  const kn = E.kreuzplan(q).spalten.map(s => String(s.schlNr).toUpperCase()).filter(Boolean);
  pruefe(kn.length === new Set(kn).size, 'ebenso in der Schlüsselliste', kn.join(','));

  /* Abgleich: ein auf den Vorschlag zurückgesetzter Name kommt nicht wieder */
  const ausgang = { europlanNamen: { 'auto-abc': { name: 'Mieter', nummer: 'M' } } };
  const geraet = { europlanNamen: {} }, server = { europlanNamen: { 'auto-abc': { name: 'Mieter', nummer: 'M' } } };
  pruefe(!Z.projekte(ausgang, geraet, server).ergebnis.europlanNamen['auto-abc'], 'Abgleich: ein gelöschter Name bleibt gelöscht');
  const server2 = { europlanNamen: { 'auto-abc': { name: 'Mietparteien', nummer: 'M' } } };
  pruefe(Z.projekte(ausgang, geraet, server2).ergebnis.europlanNamen['auto-abc'].name === 'Mietparteien', 'hat das andere Gerät ihn geändert, gilt dessen Name');
}

console.log('\n== Zwei Geräte: Namen und abgelehnte Vorschläge gehen nicht verloren ==');
const basis = M.migriere(JSON.parse(J(W1.p)));
const a = JSON.parse(J(basis)), b = JSON.parse(J(basis));
a.europlanNamen = { 'auto-aaa': { name: 'Mieter', nummer: 'M' } }; b.europlanNamen = { 'auto-bbb': { name: 'Garage', nummer: 'TG' } };
a.europlanVorschlaegeAus = ['x,y']; b.europlanVorschlaegeAus = ['u,v'];
const zus = Z.projekte(basis, a, b);
const erg = zus.projekt || zus.ergebnis || zus;
pruefe(erg.europlanNamen && erg.europlanNamen['auto-aaa'] && erg.europlanNamen['auto-bbb'], 'Namen beider Geräte bleiben', J(erg.europlanNamen));
pruefe(Array.isArray(erg.europlanVorschlaegeAus) && erg.europlanVorschlaegeAus.length === 2, 'abgelehnte Vorschläge beider Geräte bleiben', J(erg.europlanVorschlaegeAus));

/* --- Oberfläche --------------------------------------------------------- */
(async () => {
  console.log('\n== Oberfläche ==');
  const browser = await starte();
  const konsole = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push(e.message); });
    await page.goto('file://' + path.join(__dirname, '..', 'src', 'index.html'), { waitUntil: 'load' });
    await page.waitForSelector('header.kopf');
    const W = wohnhaus(true);
    await page.evaluate(async ([p, e]) => {
      localStorage.setItem('aufmass.planDarstellung', 'euro');
      await window.Store.projektSpeichern(window.Model.migriere(p));
      await window.Store.einstellungenSpeichern(Object.assign({}, e, { letztesProjekt: p.id }));
    }, [W.p, einstellungen]);
    await page.reload(); await page.waitForSelector('header.kopf');
    await ersteProjektOeffnen(page);
    await page.evaluate(() => window.App.wechseln('plan'));
    await page.waitForSelector('table.matrix.europlan');
    const text1 = await page.textContent('#euro-verdichtung');
    pruefe(/10 Spalten im Kreuzschließplan → 10 Spalten im Europlan/.test(text1), 'der Europlan nennt die Spalten vorher und nachher', text1.trim());
    pruefe(/8 Vorschläge/.test(await page.textContent('#euro-vorschlaege')) && (await page.$$('.euro-vorschlag')).length === 5, 'acht Vorschläge, fünf davon einzeln mit Knöpfen');
    pruefe(/GHS öffnet dann auch Wohnung 1/.test(await page.textContent('#euro-vorschlaege')), 'mit der Folge für den GHS');
    await page.click('#euro-vorschlaege-alle');
    await page.waitForTimeout(500);
    const text2 = await page.textContent('#euro-verdichtung');
    pruefe(/→ 3 Spalten im Europlan/.test(text2) && await page.$('#euro-vorschlaege') === null, 'nach „Alle übernehmen“: 3 Spalten, keine Vorschläge mehr', text2.trim());
    const koepfe = await page.$$eval('table.matrix.europlan thead tr.schlnr th', n => n.map(x => x.textContent.trim()).slice(-3));
    pruefe(J(koepfe) === J(['GHS', 'Z1', 'Z2']), 'Spalten GHS, Z1, Z2', J(koepfe));
    /* Umbenennen über den Spaltenkopf */
    await page.click('table.matrix.europlan th.spaltenkopf.auto >> nth=0');
    await page.waitForSelector('.dialog input');
    await page.fill('.dialog input >> nth=0', 'Mieterschlüssel');
    await page.fill('.dialog input >> nth=1', 'M');
    await page.click('.dialog .fuss button:has-text("Übernehmen")');
    await page.waitForTimeout(400);
    pruefe(/Mieterschlüssel/.test(await page.textContent('table.matrix.europlan thead')) && (await page.$$eval('table.matrix.europlan thead tr.schlnr th', n => n.map(x => x.textContent.trim()))).indexOf('M') !== -1,
      'der neue Name steht im Spaltenkopf, die Nummer in Schl.Nr');
    /* Z am Müllraum wegnehmen: im Kreuzschließplan verschwinden die Kreuze der Mieter */
    const muellZeile = 'table.matrix.europlan tbody tr:has(td.raum:text-is("Müllraum"))';
    const spalteM = await page.$eval('table.matrix.europlan th.spaltenkopf.auto >> nth=0', th => th.getAttribute('data-spalte'));
    const idx = await page.$$eval('table.matrix.europlan thead tr.schlnr th', (n, id) => n.length, spalteM);
    const zellen = await page.$$(muellZeile + ' td.zelle');
    const autoIndex = (await page.$$eval('table.matrix.europlan th.spaltenkopf', n => n.map(x => x.getAttribute('data-spalte')))).indexOf(spalteM);
    await zellen[autoIndex].click();
    await page.waitForSelector('.dialog .wahl');
    await page.click('.dialog .wahl:has(b:text-is("·"))');
    await page.waitForTimeout(400);
    const nachher = await page.evaluate(() => { const p = window.AppKern.Zustand.projekt; const t = p.tueren.find(x => x.bezeichnung === 'Müllraum'); return p.schliessungen.filter(s => s.art === 'mitarbeiter' && window.Model.getBerechtigung(p, t.id, s.id) === 'ja').length; });
    pruefe(nachher === 0 && idx > 0, 'Z am Müllraum weg: im Kreuzschließplan öffnet ihn keiner aus der Gruppe mehr (Mieter und Hausmeister)', nachher);
    await page.click('.plan-schalter button[data-darstellung="kreuz"]');
    await page.waitForSelector('table.matrix:not(.europlan)');
    const kreuzSpalten = await page.$$eval('table.matrix th.spaltenkopf', n => n.length);
    pruefe(kreuzSpalten === 10, 'der Kreuzschließplan behält seine 10 Spalten (eine je Person)', kreuzSpalten);
    await ctx.close();
  } catch (e) {
    pruefe(false, 'Ablauf ohne Ausnahme', e.stack);
  } finally {
    pruefe(!konsole.length, 'keine JavaScript-Fehler', konsole.join('\n'));
    await browser.close();
    console.log('\nErgebnis Europlan-Verdichtung: ' + ok + ' ok, ' + fehler + ' Fehler');
    process.exit(fehler ? 1 : 0);
  }
})();
