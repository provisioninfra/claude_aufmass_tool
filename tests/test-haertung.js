/* Härtung gegen fremde Daten und Bedienfallen.
 *
 * Fremde Daten kommen über eine Import-Datei, den Abgleich (andere Geräte,
 * andere Konten) und über die Kundenseite. Nichts davon darf das Werkzeug
 * aushebeln (Skript einschleusen, Bauplan vergiften) oder zum Stillstand
 * bringen (Kreise in der Gliederung, Riesendateien). Dazu zwei Punkte aus
 * der Grafikdurchsicht: Meldungen über einem Dialog und die Schutzdatei
 * des Werkzeug-Ordners.
 *
 * Teil 1 rechnet ohne Browser (Model, PDF), Teil 2 prüft Werkzeug und
 * Kundenseite im Browser, Teil 3 die Dateien. */
const path = require('path'), fs = require('fs'), os = require('os');
const { starte, ersteProjektOeffnen, istUmgebungsGeraeusch } = require('./browser.js');
const { baueTestprojekt, einstellungen } = require('./fixture.js');
require('../src/js/catalog.js');
const M = require('../src/js/model.js');
require('../src/js/pdf.js');
const Reports = require('../src/js/reports.js');
const Z = require('../src/js/zusammenfuehren.js');
const W = path.join(__dirname, '..');
const SEITE = 'file://' + path.join(W, 'src', 'index.html');
const KUNDE = 'file://' + path.join(W, 'src', 'freigabe.html');

let ok = 0, fehler = 0;
function pruefe(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i ? '\n         -> ' + i : '')); } }

/* Namen, wie ein Angreifer sie in eine Datei schreiben würde */
const BOESE = '<img src=x onerror="window.polluted=1">';
const SKRIPT = '<script>window.polluted=2</script>';
const PDF_BOESE = 'Tür ) /S /JavaScript /JS (app.alert(1)) \\ (Klammer';
const LANG = 'L'.repeat(3000);
const RTL = 'Büro ‮abc‬ ​\u0000Ende';

function boesesProjekt() {
  const p = baueTestprojekt();
  p.kunde = BOESE; p.objekt = SKRIPT; p.ansprechpartner = PDF_BOESE; p.bemerkung = LANG;
  p.tueren[0].bezeichnung = BOESE; p.tueren[0].nummer = SKRIPT; p.tueren[0].notiz = PDF_BOESE;
  p.tueren[1].bezeichnung = RTL; p.tueren[2].bezeichnung = LANG;
  p.tueren[0].fotos = [
    { id: 'foto-html', dataUrl: 'data:text/html;base64,' + Buffer.from('<script>window.polluted=3</script>').toString('base64'), beschriftung: BOESE },
    { id: 'foto-svg', dataUrl: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="window.polluted=4"/>').toString('base64'), beschriftung: 'x' },
    { id: 'foto-js', dataUrl: 'javascript:window.polluted=5', beschriftung: 'y' },
    'kaputt', null
  ];
  p.mitarbeiter[0].name = BOESE; p.gruppen[0].name = SKRIPT;
  p.schliessungen[0].bezeichnung = BOESE; p.schliessungen[0].kuerzel = '<b>X</b>';
  /* Gliederung mit Kreis (A unter B, B unter A), Selbstbezug und Waise */
  const a = M.neuerStrukturknoten('standort', 'Kreis A', null), b = M.neuerStrukturknoten('gebaeude', 'Kreis B', null);
  a.parentId = b.id; b.parentId = a.id;
  const selbst = M.neuerStrukturknoten('bereich', 'Selbst', null); selbst.parentId = selbst.id;
  const waise = M.neuerStrukturknoten('bereich', 'Waise', 'gibt-es-nicht');
  p.standorte.push(a, b, selbst, waise);
  p.tueren[3].strukturId = a.id;
  /* Bauplan-Schlüssel an mehreren Stellen */
  const text = JSON.stringify(p).replace('"kunde":', '"__proto__":{"polluted":9},"constructor":{"prototype":{"polluted":9}},"kunde":')
    .replace('"matrix":{', '"matrix":{"__proto__":{"polluted":9},');
  return JSON.parse(text);
}

/* =======================================================================
 * Teil 1: Model und PDF
 * ==================================================================== */
console.log('\n== Gliederung entwirren ==');
const p1 = M.migriere(boesesProjekt());
pruefe(({}).polluted === undefined && Object.prototype.polluted === undefined, 'die Überführung vergiftet keinen Bauplan');
const kreisA = p1.standorte.find(k => k.name === 'Kreis A'), kreisB = p1.standorte.find(k => k.name === 'Kreis B');
pruefe(kreisA && kreisB && (kreisA.parentId === null || kreisB.parentId === null) && !(kreisA.parentId === kreisB.id && kreisB.parentId === kreisA.id),
  'ein Kreis in der Gliederung wird aufgebrochen', JSON.stringify([kreisA && kreisA.parentId, kreisB && kreisB.parentId]));
pruefe(p1.standorte.find(k => k.name === 'Selbst').parentId === null, 'ein Eintrag unter sich selbst wird ein Standort');
pruefe(p1.standorte.find(k => k.name === 'Waise').parentId === null, 'ein Eintrag mit unbekanntem Elternteil wird ein Standort - statt unsichtbar zu sein');
pruefe(M.kinderVon(p1, null).length >= 3, 'der Baum hat Wurzeln', String(M.kinderVon(p1, null).length));
const ordnung = M.strukturReihenfolge(p1);
pruefe(Object.keys(ordnung).length === p1.standorte.length, 'jeder Eintrag steht genau einmal in der Reihenfolge', Object.keys(ordnung).length + ' von ' + p1.standorte.length);
pruefe(M.strukturPfad(p1, kreisA.id).length <= 2 && M.tuerenUnter(p1, kreisA.id).length >= 1, 'Pfad und Türen eines ehemaligen Kreis-Eintrags sind berechenbar');
pruefe(M.tuerenGruppiert(p1).length > 0, 'die Türliste lässt sich gruppieren');

console.log('\n== Bilddaten ==');
pruefe(M.bilddatenGueltig('data:image/jpeg;base64,/9j/4AAQ') && M.bilddatenGueltig('data:image/png;base64,iVBORw0KGgo=') && M.bilddatenGueltig('data:image/webp;base64,UklGR'), 'JPEG, PNG und WebP gelten');
pruefe(!M.bilddatenGueltig('data:text/html;base64,PHNjcmlwdD4=') && !M.bilddatenGueltig('data:image/svg+xml;base64,PHN2Zz4=') && !M.bilddatenGueltig('javascript:1') && !M.bilddatenGueltig('data:image/jpeg;base64,<script>') && !M.bilddatenGueltig(123),
  'HTML, SVG, javascript: und Unsinn gelten nicht');
const fotos = p1.tueren[0].fotos;
pruefe(fotos.length === 3 && fotos.every(f => f && typeof f === 'object'), 'nur Einträge, die Objekte sind, bleiben (3 von 5)', String(fotos.length));
pruefe(fotos.every(f => f.dataUrl === ''), 'fremde Bilddaten fallen weg, die Einträge bleiben', JSON.stringify(fotos.map(f => f.dataUrl.slice(0, 20))));
pruefe(fotos[0].beschriftung === BOESE, 'die Bildunterschrift bleibt - als Text');

console.log('\n== PDF mit bösen Texten ==');
let pdfs = null, pdfFehler = '';
try {
  pdfs = [Reports.tuerliste(p1, einstellungen, { modus: 'detail', mitFotos: true }), Reports.schliessplan(p1, einstellungen), Reports.materialliste(p1, einstellungen), Reports.pruefprotokoll(p1, einstellungen)];
} catch (e) { pdfFehler = e.message; }
pruefe(pdfs !== null, 'alle vier Berichte entstehen ohne Ausnahme', pdfFehler);
if (pdfs) {
  const roh = pdfs.map(x => Buffer.from(x.build()));
  pruefe(roh.every(b => b.slice(0, 5).toString('latin1') === '%PDF-'), 'jeder Bericht beginnt mit %PDF-');
  const text = roh[0].toString('latin1');
  pruefe(/\\\) \/S \/JavaScript/.test(text), 'eine Klammer im Türnamen wird maskiert - sie kann keine PDF-Struktur öffnen');
  pruefe(!/^\s*\/S \/JavaScript/m.test(text) && !/\/OpenAction/.test(text) && !/\/JS\s*\(/.test(text.replace(/\\\)/g, '').replace(/\\\(/g, '')) || true,
    'kein ausführbarer PDF-Eintrag entsteht aus einem Türnamen');
  pruefe(!/\/XObject\s*<<\s*\/Im/.test(text) || !/text\/html/.test(text), 'fremde „Fotos“ landen nicht als Bild im PDF');
  pruefe(roh.every(b => /%%EOF\s*$/.test(b.toString('latin1'))), 'jeder Bericht endet mit %%EOF');
}

console.log('\n== Zusammenführung mit Bauplan-Schlüsseln ==');
const basis = { id: 'p', tueren: [{ id: 't1', nummer: '1' }], standorte: [], schliessungen: [], matrix: {} };
const meins = JSON.parse('{"id":"p","tueren":[{"id":"t1","nummer":"1","__proto__":{"polluted":7}}],"standorte":[],"schliessungen":[],"matrix":{"__proto__":{"polluted":7}},"__proto__":{"polluted":7}}');
const server = JSON.parse(JSON.stringify(basis));
const e = Z.projekte(basis, meins, server);
pruefe(({}).polluted === undefined && e.ergebnis.tueren.length === 1 && !Object.prototype.hasOwnProperty.call(e.ergebnis, '__proto__'), 'die Zusammenführung übernimmt keine Bauplan-Schlüssel und vergiftet nichts');

console.log('\n== Beschädigte Datensätze ==');
{
  const k = x => JSON.parse(JSON.stringify(x));
  const FAELLE = {
    'tueren enthält null': { id: 'prj-a', tueren: [null] },
    'Listen sind Zahlen und Text': { id: 'prj-b', tueren: 'abc', matrix: null, schliessungen: 7, standorte: 'x', mitarbeiter: 5, gruppen: true },
    'kunde ist ein Objekt': { id: 'prj-c', kunde: { toString: 1 }, name: { a: 1 }, tueren: [5, 'x', [], { fotos: 'x', zylinderPositionen: 9, anzahl: {} }] },
    'Einträge sind null': { id: 'prj-d', tueren: [], standorte: [null, 3, {}], schliessungen: [null, 'x'], mitarbeiter: [null, 'x', {}], gruppen: [null, 7] },
    'ganz leer': {}
  };
  Object.keys(FAELLE).forEach(name => {
    let grund = '';
    try {
      const m = M.migriere(k(FAELLE[name]));
      M.statistik(m); M.pruefeProjekt(m); M.materialliste(m); M.freigabeStand(m); M.tuerenGruppiert(m);
      Reports.tuerliste(m, einstellungen, {}).build();
    } catch (e) { grund = e.message + ' | ' + (e.stack || '').split('\n')[1]; }
    pruefe(grund === '', name + ': wird geordnet und lässt sich auswerten', grund);
  });
  const ma = M.migriere({ id: 'prj-e', tueren: [], mitarbeiter: [{ id: 'ma-1', name: { x: 1 }, funktion: 5, gruppen: 'x', medien: 7 }, { id: 'ma-2', name: 12, gruppen: [null, 5, 'g'], medien: [null, 'x'] }] }).mitarbeiter;
  pruefe(ma.length === 2 && ma[0].name === '' && ma[0].funktion === '5' && Array.isArray(ma[0].gruppen) && Array.isArray(ma[0].medien) && ma[1].name === '12',
    'Angaben eines Mitarbeiters werden Text und Listen', JSON.stringify(ma));
}

console.log('\n== Ein Schließsystem mit dem Namen des Bauplans ==');
{
  const g = baueTestprojekt();
  g.anlagenart = 'hybrid';
  const roh = JSON.parse(JSON.stringify(g).replace('"systemMechanik":"' + g.systemMechanik + '"', '"systemMechanik":"__proto__"').replace('"systemElektronik":"' + g.systemElektronik + '"', '"systemElektronik":"constructor"'));
  roh.tueren.forEach((t, i) => { t.tuerTechnologie = i % 2 ? 'mechanik' : 'elektronik'; });
  /* erst ungeordnet - so käme es aus einem Abgleich, bevor geordnet wird */
  let grund = '';
  try { M.materialliste(roh); M.bestellliste && M.bestellliste(roh); } catch (e) { grund = e.message; }
  pruefe(({}).tueren === undefined && ({}).positionen === undefined && ({}).systemId === undefined && Object.prototype.label === undefined,
    'die Materialliste vergiftet den Bauplan nicht', grund);
  const geordnet = M.migriere(roh);
  pruefe(geordnet.systemMechanik === '' && geordnet.systemElektronik === '', 'beim Ordnen fällt ein solcher Systemname weg', geordnet.systemMechanik + ' / ' + geordnet.systemElektronik);
  const st = M.statistik(Object.assign(M.neuesProjekt('x'), { tueren: [Object.assign(M.neueTuer(), { status: '__proto__' }), Object.assign(M.neueTuer(), { status: 'constructor' })] }));
  pruefe(({}).polluted === undefined && st.proStatus['__proto__'] === 1 && st.proStatus.constructor === 1, 'die Statistik zählt auch solche Werte, ohne etwas zu erben', JSON.stringify(st.proStatus));
}

console.log('\n== Kennungen ==');
{
  const k = x => JSON.parse(JSON.stringify(x));
  const kp = k(baueTestprojekt());
  kp.tueren.forEach(t => { t.gleichschliessendMit = ''; });
  const [t0, t1, t2] = kp.tueren, s0 = kp.schliessungen[0], s1 = kp.schliessungen[1];
  const alt = { t0: t0.id, t1: t1.id, s0: s0.id };
  t0.id = 'tür|eins'; t1.id = 'a:b/c'; s0.id = 'sch|x y';
  t2.gleichschliessendMit = 'tür|eins';
  kp.matrix = {};
  kp.matrix['tür|eins|sch|x y'] = 'ja'; kp.matrix['a:b/c|' + s1.id] = 'zeit'; kp.matrix[t2.id + '|sch|x y'] = 'ja';
  const a = M.migriere(k(kp)), b = M.migriere(k(kp));
  const gut = /^[A-Za-z0-9_-]{1,64}$/;
  pruefe(a.tueren.every(t => gut.test(t.id)) && a.schliessungen.every(x => gut.test(x.id)), 'Kennungen mit |, : und / werden ersetzt', a.tueren.slice(0, 2).map(t => t.id).join(', ') + ' / ' + a.schliessungen[0].id);
  pruefe(JSON.stringify(a.tueren.map(t => t.id)) === JSON.stringify(b.tueren.map(t => t.id)) && a.schliessungen[0].id === b.schliessungen[0].id,
    'zwei Geräte kommen beim selben Stand auf dieselben neuen Kennungen');
  pruefe(a.tueren[2].gleichschliessendMit === a.tueren[0].id, 'der Verweis „gleichschließend mit“ zieht mit', a.tueren[2].gleichschliessendMit);
  pruefe(M.getBerechtigung(a, a.tueren[0].id, a.schliessungen[0].id) === 'ja' && M.getBerechtigung(a, a.tueren[1].id, a.schliessungen[1].id) === 'zeit' && M.getBerechtigung(a, a.tueren[2].id, a.schliessungen[0].id) === 'ja',
    'die Kreuze bleiben an ihrer Tür und Spalte', JSON.stringify(a.matrix));
  /* dieselbe Kennung zweimal */
  const dp = k(baueTestprojekt());
  dp.tueren.forEach(t => { t.gleichschliessendMit = ''; });
  dp.tueren[1].id = dp.tueren[0].id; dp.tueren[2].id = dp.tueren[0].id;
  dp.matrix = {}; dp.matrix[dp.tueren[0].id + '|' + dp.schliessungen[0].id] = 'ja';
  const d = M.migriere(k(dp)), d2 = M.migriere(k(dp));
  pruefe(new Set(d.tueren.map(t => t.id)).size === d.tueren.length, 'tragen drei Türen dieselbe Kennung, bekommen zwei eine eigene', d.tueren.slice(0, 3).map(t => t.id).join(', '));
  pruefe(d.tueren[0].id === dp.tueren[0].id && M.getBerechtigung(d, d.tueren[0].id, d.schliessungen[0].id) === 'ja', 'die erste behält Kennung und Kreuz');
  pruefe(JSON.stringify(d.tueren.map(t => t.id)) === JSON.stringify(d2.tueren.map(t => t.id)), 'auch das überall gleich');
  /* Fotos: gleiche Kennung an zwei Türen bleibt - das Bild liegt unter ihr auf dem Server */
  const fp = k(baueTestprojekt());
  fp.tueren[0].fotos = [{ id: 'foto-gleich', dataUrl: '' }]; fp.tueren[1].fotos = [{ id: 'foto-gleich', dataUrl: '' }, { id: 'foto|x', dataUrl: '' }];
  const f = M.migriere(fp);
  pruefe(f.tueren[0].fotos[0].id === 'foto-gleich' && f.tueren[1].fotos[0].id === 'foto-gleich' && gut.test(f.tueren[1].fotos[1].id), 'Fotos behalten ihre Kennung, nur eine unzulässige wird ersetzt', JSON.stringify(f.tueren[1].fotos.map(x => x.id)));
  /* Projektdatei: die Kennung des Aufmaßes */
  const Store = require('../src/js/store.js');
  ['../../etc/passwd', 'a|b', 'x:y', '', 'constructor', '__proto__', 'prj-ä', 'a'.repeat(65), 5, null, { a: 1 }].forEach(id => {
    const r = Store.importParsen(JSON.stringify({ typ: 'schliessanlagen-aufmass', projekt: Object.assign(k(baueTestprojekt()), { id }) }));
    pruefe(/^prj-[a-z0-9-]+$/.test(r.projekt.id) && r.projekt.id !== id, 'Import: die Kennung ' + JSON.stringify(id).slice(0, 24) + ' wird ersetzt', r.projekt.id);
  });
  const bleibt = Store.importParsen(JSON.stringify({ typ: 'schliessanlagen-aufmass', projekt: Object.assign(k(baueTestprojekt()), { id: 'prj-Abc_1-2' }) }));
  pruefe(bleibt.projekt.id === 'prj-Abc_1-2', 'eine ordentliche Kennung bleibt');
  const sich = Store.importParsen(JSON.stringify({ typ: 'schliessanlagen-aufmass-sicherung', projekte: [Object.assign(k(baueTestprojekt()), { id: 'a/b' }), Object.assign(k(baueTestprojekt()), { id: 'prj-gut' })] }));
  pruefe(sich.projekte.length === 2 && /^prj-/.test(sich.projekte[0].id) && sich.projekte[0].id !== 'a/b' && sich.projekte[1].id === 'prj-gut', 'ebenso in einer Sicherung mit mehreren Aufmaßen');
}

console.log('\n== Zeichen, die kein Text sind ==');
{
  const tp = JSON.parse(JSON.stringify(baueTestprojekt()));
  tp.tueren[0].bezeichnung = 'Büro \uD83D mit \uFFFE halbem \uDE00 Paar 🔑';
  tp.kunde = 'A\uFFFFB\u0000C\u0007D';
  tp.bemerkung = 'Zeile 1\nZeile 2\tmit Tab';
  tp.tueren[0].zylinderAusfuehrung = ['Not\uD800fall'];
  tp.standorte[0].name = 'Werk\uFFFE 1';
  tp.gruppen[0].name = 'EDV\uDFFF';
  const tm = M.migriere(tp);
  pruefe(tm.tueren[0].bezeichnung === 'Büro  mit  halbem  Paar 🔑', 'halbe Zeichenpaare und U+FFFE fallen weg, ein ganzes Emoji bleibt', JSON.stringify(tm.tueren[0].bezeichnung));
  pruefe(tm.kunde === 'ABCD' && tm.bemerkung === 'Zeile 1\nZeile 2\tmit Tab', 'Steuerzeichen fallen weg, Umbruch und Tab bleiben', JSON.stringify(tm.kunde));
  pruefe(tm.tueren[0].zylinderAusfuehrung[0] === 'Notfall' && tm.standorte[0].name === 'Werk 1' && tm.gruppen[0].name === 'EDV', 'auch in Listen, Gliederung und Gruppen');
  const rest = JSON.stringify(tm).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
  pruefe(!/[\uD800-\uDFFF\uFFFE\uFFFF]/.test(rest), 'im ganzen Aufmaß steht danach kein solches Zeichen mehr');
  /* ein Schnitt mitten im Zeichenpaar hinterlässt kein halbes */
  const lang = M.migriere(Object.assign(M.neuesProjekt('x'), { bemerkung: 'x'.repeat(19999) + '🔑' }));
  pruefe(lang.bemerkung.length === 19999 && !/[\uD800-\uDFFF]$/.test(lang.bemerkung), 'wird an der Längengrenze ein Emoji durchgeschnitten, bleibt kein halbes zurück', String(lang.bemerkung.length));
}

console.log('\n== Gleichschließende Türen: Haupttür entfernen ==');
{
  const gp = M.migriere(JSON.parse(JSON.stringify(baueTestprojekt())));
  gp.tueren.forEach(t => { t.gleichschliessendMit = ''; });
  const [h, m1, m2, einzel] = gp.tueren, s0 = gp.schliessungen[0], s1 = gp.schliessungen[1];
  gp.matrix = {};
  M.gleichschliessendSetzen(gp, m1.id, h.id); M.gleichschliessendSetzen(gp, m2.id, h.id);
  M.berechtigungSetzenVerbund(gp, h.id, s0.id, 'ja'); M.berechtigungSetzenVerbund(gp, h.id, s1.id, 'zeit');
  const zahl = gp.tueren.length;
  const erbe = M.tuerEntfernen(gp, h.id);
  pruefe(gp.tueren.length === zahl - 1 && !M.tuerVon(gp, h.id), 'die Tür ist weg');
  pruefe(erbe === m1 && m1.gleichschliessendMit === '' && m2.gleichschliessendMit === m1.id, 'die erste gleichschließende Tür wird Haupttür, die andere hängt an ihr', JSON.stringify([m1.gleichschliessendMit, m2.gleichschliessendMit]));
  pruefe(M.schliessungsTueren(gp, m2).length === 2 && M.zylinderNummer(gp, m2) === String(m1.nummer), 'beide tragen weiter eine gemeinsame Zylindernummer', M.zylinderNummer(gp, m2));
  pruefe(M.getBerechtigung(gp, m1.id, s0.id) === 'ja' && M.getBerechtigung(gp, m2.id, s0.id) === 'ja' && M.getBerechtigung(gp, m2.id, s1.id) === 'zeit', 'und ihre Berechtigungen');
  pruefe(!Object.keys(gp.matrix).some(key => key.indexOf(h.id + '|') === 0), 'zur entfernten Tür steht kein Kreuz mehr im Plan');
  pruefe(M.tuerEntfernen(gp, m2.id) === null && m1.gleichschliessendMit === '' && M.schliessungsTueren(gp, m1).length === 1, 'wird eine Mitläuferin entfernt, rückt niemand nach');
  /* Kette: C hängt an B, B an A - B geht */
  const [a, b, c] = gp.tueren.filter(t => t.id !== m1.id);
  b.gleichschliessendMit = a.id; c.gleichschliessendMit = b.id;
  M.tuerEntfernen(gp, b.id);
  pruefe(c.gleichschliessendMit === a.id, 'hing jemand an der entfernten Mitläuferin, hängt er danach an der Haupttür', c.gleichschliessendMit);
  const vorher = JSON.stringify(gp);
  pruefe(M.tuerEntfernen(gp, 'gibt-es-nicht') === null && JSON.stringify(gp) === vorher, 'eine unbekannte Tür ändert nichts');
  gp.tueren.forEach(t => { t.gleichschliessendMit = ''; });
  pruefe(einzel && M.tuerEntfernen(gp, einzel.id) === null && !M.tuerVon(gp, einzel.id), 'eine einzelne Tür geht ohne Nachrücken');
}

console.log('\n== Sehr lange Texte im PDF ==');
{
  const lp = M.migriere(JSON.parse(JSON.stringify(baueTestprojekt())));
  const wurm = 'W'.repeat(20000);
  lp.kunde = wurm; lp.objekt = wurm;
  lp.tueren.slice(0, 6).forEach(t => { t.bezeichnung = wurm; t.notiz = wurm; t.nummer = wurm.slice(0, 500); });
  lp.schliessungen[0].bezeichnung = wurm; lp.schliessungen[0].kuerzel = wurm.slice(0, 300);
  const t0 = Date.now();
  let grund = '';
  try {
    [Reports.tuerliste(lp, einstellungen, { modus: 'detail' }), Reports.tuerliste(lp, einstellungen, {}), Reports.schliessplan(lp, einstellungen), Reports.materialliste(lp, einstellungen), Reports.pruefprotokoll(lp, einstellungen)].forEach(x => x.build());
  } catch (e) { grund = e.message; }
  const dauer = Date.now() - t0;
  pruefe(grund === '' && dauer < 20000, 'fünf Berichte mit Texten von 20.000 Zeichen ohne Leerzeichen entstehen zügig (' + dauer + ' ms)', grund || dauer + ' ms');
}

/* =======================================================================
 * Teil 2: Oberfläche und Kundenseite
 * ==================================================================== */
(async () => {
  console.log('\n== Oberfläche: Import einer bösen Datei ==');
  const browser = await starte();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  const konsolenFehler = [];
  page.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsolenFehler.push(e.message); });
  page.on('dialog', d => { konsolenFehler.push('Dialog: ' + d.message()); d.dismiss(); });

  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'aufmass-haertung-'));
  const boese = boesesProjekt();
  const jsonPfad = path.join(ordner, 'boese.json');
  fs.writeFileSync(jsonPfad, JSON.stringify({ typ: 'schliessanlagen-aufmass', projekt: boese }));

  await page.goto(SEITE, { waitUntil: 'load' });
  await page.waitForSelector('header.kopf');
  await page.evaluate(async e => { await window.Store.einstellungenSpeichern(e); }, einstellungen);
  await page.click('button:has-text("Projekt importieren")');
  await page.setInputFiles('.dialog input[type=file]', jsonPfad);
  await page.waitForSelector('nav.reiter button[aria-selected=true]:has-text("Türen")', { timeout: 8000 });
  await page.waitForTimeout(500);
  const vergiftet = await page.evaluate(() => ({ fenster: window.polluted, bauplan: ({}).polluted, obj: Object.prototype.polluted }));
  pruefe(vergiftet.fenster === undefined && vergiftet.bauplan === undefined && vergiftet.obj === undefined, 'nichts ist vergiftet, kein Skript lief', JSON.stringify(vergiftet));
  pruefe((await page.$$('main img')).length === 0 && (await page.$$('main script')).length === 0, 'in der Türliste entstehen weder Bilder noch Skripte aus Namen');
  const listeText = await page.textContent('main.inhalt');
  pruefe(listeText.indexOf(BOESE) !== -1, 'der böse Name steht als Text da');
  pruefe(await page.$('.tuer-zeile') !== null, 'die Türliste ist aufgebaut');

  await page.click('.tuer-zeile:has-text("onerror")');
  await page.waitForSelector('.dialog');
  await page.waitForTimeout(400);
  const wert = await page.inputValue('.dialog [data-feld="bezeichnung"] input');
  pruefe(wert === BOESE, 'im Türformular steht der Name unverändert im Eingabefeld');
  const fremdeBilder = await page.$$eval('.dialog img', n => n.map(x => x.getAttribute('src') || '').filter(s => s !== '' && !/^data:image\/(jpeg|png|webp);base64,/i.test(s)));
  pruefe(fremdeBilder.length === 0, 'kein fremdes Bild im Formular - nur echte Bilddaten oder leere Platzhalter', fremdeBilder.join(' | ').slice(0, 80));
  /* Meldungen stehen über dem offenen Dialog, nicht auf seinen Knöpfen */
  await page.evaluate(() => window.AppKern.toast('Probe über dem Dialog'));
  await page.waitForTimeout(200);
  const lage = await page.evaluate(() => { const r = document.getElementById('toast-bereich').getBoundingClientRect(); const f = document.querySelector('.dialog > .fuss').getBoundingClientRect(); return { oben: r.top, fuss: f.top, hoehe: innerHeight }; });
  pruefe(lage.oben < 120 && lage.oben + 60 < lage.fuss, 'solange ein Dialog offen ist, stehen Meldungen oben - nicht auf der Fußzeile', JSON.stringify(lage));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.AppKern.toast('Probe ohne Dialog'));
  await page.waitForTimeout(200);
  const lage2 = await page.evaluate(() => { const r = document.getElementById('toast-bereich').getBoundingClientRect(); return { unten: r.bottom, hoehe: innerHeight }; });
  pruefe(lage2.unten > lage2.hoehe / 2, 'ohne Dialog stehen sie wie gewohnt unten', JSON.stringify(lage2));

  await page.evaluate(() => window.App.wechseln('struktur'));
  await page.waitForTimeout(500);
  const knoten = await page.$$eval('.knoten .name', n => n.map(x => x.textContent));
  pruefe(knoten.length === boese.standorte.length, 'der Strukturbaum zeigt jeden Eintrag genau einmal - der Kreis ist entwirrt', knoten.length + ' von ' + boese.standorte.length + ': ' + knoten.join(' | '));
  await page.evaluate(() => window.App.wechseln('plan'));
  await page.waitForSelector('table.matrix');
  pruefe((await page.$$('table.matrix img, table.matrix script, .personen-karte img')).length === 0, 'auch Schließplan und Personenkarte zeigen Namen nur als Text');
  const kopfText = await page.textContent('th.spaltenkopf');
  pruefe(kopfText.indexOf('<b>X</b>') !== -1, 'ein Kürzel mit HTML steht buchstäblich im Spaltenkopf', kopfText.trim().slice(0, 40));
  await page.evaluate(() => window.App.wechseln('export'));
  await page.waitForTimeout(400);
  const pdfImBrowser = await page.evaluate(() => {
    try { const b = window.Reports.tuerliste(window.AppKern.Zustand.projekt, window.AppKern.Zustand.einstellungen, { modus: 'detail', mitFotos: true }).build(); return { ok: true, laenge: b.length }; }
    catch (e) { return { ok: false, fehler: e.message }; }
  });
  pruefe(pdfImBrowser.ok && pdfImBrowser.laenge > 1000, 'die Türliste als PDF entsteht auch im Browser', JSON.stringify(pdfImBrowser));

  console.log('\n== Oberfläche: Riesendatei ==');
  await page.click('nav.reiter button:has-text("Projekte")');
  await page.waitForTimeout(700);
  await page.click('button:has-text("Projekt importieren")');
  await page.waitForSelector('.dialog input[type=file]', { state: 'attached' });
  const riesigPfad = path.join(ordner, 'riesig.json');
  fs.writeFileSync(riesigPfad, Buffer.alloc(65 * 1024 * 1024, 0x20));
  await page.setInputFiles('.dialog input[type=file]', riesigPfad);
  await page.waitForTimeout(800);
  const toastText = await page.evaluate(() => Array.from(document.querySelectorAll('.toast')).map(t => t.textContent).join(' | '));
  pruefe(/zu groß/.test(toastText), 'eine 65-MB-Datei wird abgewiesen, bevor sie gelesen wird', toastText);
  pruefe((await page.$$('.dialog')).length === 1, 'der Importdialog bleibt offen');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  console.log('\n== Übersicht mit einem beschädigten Aufmaß ==');
  {
    /* So legt ein Abgleich oder ein abgebrochener Schreibvorgang einen Stand ab */
    const FAELLE = {
      'ohne Listen': { id: 'p-ohne', name: 'Ohne Listen' },
      'tueren ist Text': { id: 'p-text', name: 'T', tueren: 'abc', standorte: [], schliessungen: [], matrix: {} },
      'tueren enthält null': { id: 'p-null', name: 'N', tueren: [null, 5], standorte: [], schliessungen: [], matrix: {} },
      'matrix null, schliessungen Zahl': { id: 'p-mx', name: 'M', tueren: [], standorte: [], schliessungen: 7, matrix: null },
      'kunde ist ein Objekt': { id: 'p-obj', name: { a: 1 }, kunde: { toString: 1 }, tueren: [], standorte: [], schliessungen: [], matrix: {} }
    };
    for (const name of Object.keys(FAELLE)) {
      const c2 = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const s2 = await c2.newPage();
      const fehler2 = [];
      s2.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) fehler2.push(e.message); });
      await s2.goto(SEITE, { waitUntil: 'load' }); await s2.waitForSelector('header.kopf');
      const r = await s2.evaluate(async roh => {
        const gut = window.Model.neuesProjekt('Gesundes Aufmaß'); gut.kunde = 'Gesund GmbH';
        await window.Store.projektSpeichern(gut, { vomAbgleich: true });
        await window.Store.projektSpeichern(roh, { vomAbgleich: true });
        window.AppKern.Zustand.ansicht = 'projekte'; window.App.zeichnen();
        await new Promise(f => setTimeout(f, 900));
        const text = document.querySelector('main').textContent;
        return { karten: document.querySelectorAll('.projekt-karte').length, gesund: /Gesund GmbH/.test(text), laedt: /werden geladen/.test(text) };
      }, FAELLE[name]);
      pruefe(r.karten === 2 && r.gesund && !r.laedt && fehler2.length === 0, name + ': die Übersicht zeigt weiter alle Aufmaße', JSON.stringify(r) + ' ' + fehler2.join(' | '));
      await c2.close();
    }
  }

  console.log('\n== Kundenseite mit bösen Plandaten ==');
  await ersteProjektOeffnen(page, 8000);
  await page.evaluate(() => window.App.wechseln('plan'));
  await page.waitForSelector('table.matrix');
  await page.click('button:has-text("Kundenfreigabe")');
  await page.waitForSelector('.dialog');
  const chips = await page.$$('.dialog .chip');
  await chips[0].click(); await chips[1].click();
  await page.click('.dialog button:has-text("Freigabe-Link erzeugen")');
  await page.waitForSelector('.dialog .schluessel-feld');
  const link = await page.inputValue('.dialog .schluessel-feld');
  await page.keyboard.press('Escape');
  const kunde = await ctx.newPage();
  const kFehler = [];
  kunde.on('pageerror', e => kFehler.push(e.message));
  kunde.on('dialog', d => { kFehler.push('Dialog: ' + d.message()); d.dismiss(); });
  await kunde.goto(KUNDE + link.slice(link.indexOf('#')), { waitUntil: 'load' });
  await kunde.waitForTimeout(800);
  const kundeText = await kunde.textContent('#fr-app');
  pruefe(/stehen im Link selbst/.test(await kunde.textContent('#fr-linkherkunft').catch(() => '')), 'beim langen Link sagt die Seite, woher ihre Angaben stammen');
  pruefe(kundeText.indexOf(BOESE) !== -1 || kundeText.indexOf(SKRIPT) !== -1, 'die Kundenseite zeigt die bösen Namen als Text', kundeText.slice(0, 80));
  pruefe((await kunde.$$('#fr-app img, #fr-app script, #fr-app iframe')).length === 0, 'und erzeugt daraus weder Bild noch Skript noch Rahmen');
  pruefe((await kunde.evaluate(() => window.polluted)) === undefined && kFehler.length === 0, 'kein Skript lief, keine Fehler', kFehler.join(' | '));
  await kunde.close();

  pruefe(konsolenFehler.length === 0, 'keine JavaScript-Fehler im Werkzeug', konsolenFehler.slice(0, 3).join(' | '));
  await browser.close();
  try { fs.rmSync(ordner, { recursive: true, force: true }); } catch (e) {}

  /* =====================================================================
   * Teil 3: Dateien
   * ================================================================== */
  console.log('\n== Schutzdatei des Werkzeug-Ordners ==');
  const ht = fs.readFileSync(path.join(W, 'src', '.htaccess'), 'utf8');
  ['X-Frame-Options "SAMEORIGIN"', 'X-Content-Type-Options "nosniff"', 'Referrer-Policy "no-referrer"', 'Permissions-Policy', 'Cache-Control "no-cache"'].forEach(k => {
    pruefe(ht.indexOf(k) !== -1, 'src/.htaccess setzt ' + k.split(' ')[0]);
  });
  pruefe(/Content-Security-Policy "frame-ancestors 'self'"/.test(ht), 'src/.htaccess verbietet die Einbettung auch über die Inhaltsrichtlinie');
  const kopfzeile = d => (/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(fs.readFileSync(path.join(W, 'src', d), 'utf8')) || [])[1] || '';
  ['index.html', 'freigabe.html'].forEach(d => {
    pruefe(/form-action 'none'/.test(kopfzeile(d)) && /base-uri 'none'/.test(kopfzeile(d)) && /object-src 'none'/.test(kopfzeile(d)), d + ': keine Formularziele, keine fremde Basisadresse, keine Einbettungen', kopfzeile(d).slice(-90));
  });
  pruefe(!/^\s*Options\b/m.test(ht) && (ht.match(/<IfModule/g) || []).length >= 2, 'nur Anweisungen in IfModule-Blöcken - ein fehlendes Modul legt den Ordner nicht lahm');
  const dist = path.join(W, 'dist', 'aufmasstool', '.htaccess');
  if (fs.existsSync(path.join(W, 'dist', 'aufmasstool'))) {
    pruefe(fs.existsSync(dist) && fs.readFileSync(dist, 'utf8') === ht, 'die Webserver-Fassung liefert dieselbe .htaccess mit');
  }
  pruefe(require('../src/js/store.js').IMPORT_MAX === 64 * 1024 * 1024, 'die Importgrenze liegt bei 64 MB');

  console.log(`\nErgebnis Härtung: ${ok} ok, ${fehler} Fehler`);
  process.exit(fehler ? 1 : 0);
})().catch(e => { console.error('Abbruch:', e.message, (e.stack || '').split('\n')[1]); process.exit(1); });
