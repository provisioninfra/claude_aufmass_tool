/* Das Türformular: eine Seite, oben das Nötigste, alles Weitere in
 * zugeklappten Zeilen. Geprüft wird, was das Versprechen ausmacht:
 *  - jede Pflichtangabe steht ohne Aufklappen auf der Seite,
 *  - keine Angabe ist weggefallen,
 *  - beim Bearbeiten ist offen, was ausgefüllt ist,
 *  - Speichern, Duplizieren und Löschen arbeiten von dieser Seite aus. */
const path = require('path');
const { starte, ersteProjektOeffnen } = require('./browser.js');
const { baueTestprojekt, einstellungen } = require('./fixture.js');
const SEITE = 'file://' + path.join(__dirname, '..', 'src', 'index.html');

let ok = 0, fehler = 0;
function p(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i ? '\n         -> ' + i : '')); } }

async function oeffnen(browser, viewport, seitenFehler) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', e => seitenFehler.push(e.message));
  await page.goto(SEITE, { waitUntil: 'load' });
  await page.waitForSelector('header.kopf');
  const projekt = baueTestprojekt();
  await page.evaluate(async ([pr, e]) => {
    await window.Store.projektSpeichern(pr);
    await window.Store.einstellungenSpeichern(e);
  }, [projekt, Object.assign({}, einstellungen, { letztesProjekt: projekt.id })]);
  await page.reload({ waitUntil: 'load' });
  await ersteProjektOeffnen(page, 8000);
  await page.evaluate(() => window.App.wechseln('tueren'));
  await page.waitForSelector('.tuer-zeile');
  return { page, ctx };
}

/* Was steht im Dialog, und was davon ist ohne Aufklappen zu sehen? */
function lage(page) {
  return page.evaluate(() => {
    const d = document.querySelector('.dialog');
    const zuSehen = e => e.offsetParent !== null && !e.closest('details:not([open])');
    const namen = liste => liste.map(e => e.getAttribute('data-feld'));
    return {
      titel: d.querySelector('.kopf h2').textContent.trim(),
      kern: namen([...d.querySelectorAll('.kern .feld[data-feld]')].filter(zuSehen)),
      schalter: namen([...d.querySelectorAll('.kern .schalter[data-feld]')].filter(zuSehen)),
      bloecke: [...d.querySelectorAll('.kern-block')].map(e => e.getAttribute('data-abschnitt')),
      mehr: [...d.querySelectorAll('details.mehr')].map(e => ({
        id: e.getAttribute('data-abschnitt'), offen: e.open,
        zusatz: e.querySelector('summary .zusatz').textContent, gefuellt: e.querySelector('summary .zusatz').classList.contains('gefuellt') })),
      alle: namen([...d.querySelectorAll('[data-feld]')]),
      fuss: [...d.querySelectorAll('.fuss button')].map(e => e.textContent.trim()),
      leiste: d.querySelector('.pflicht-leiste').textContent.trim()
    };
  });
}
const wahl = (page, feld, wert) => page.selectOption('.dialog [data-feld="' + feld + '"] select', wert);
const mehr = (l, id) => l.mehr.filter(m => m.id === id)[0];

(async () => {
  const browser = await starte();
  const seitenFehler = [];
  const { page } = await oeffnen(browser, { width: 1100, height: 900 }, seitenFehler);

  console.log('\n== Neue Tür: eine Seite, nur das Nötigste ==');
  await page.click('main button:has-text("+ Neue Tür")');
  await page.waitForSelector('.dialog .tuer-formular');
  let l = await lage(page);
  p(/^Neue Tür \S+$/.test(l.titel), 'die laufende Nummer steht im Titel', l.titel);
  p(l.kern.join(',') === 'bezeichnung,strukturId,tuerTechnologie,zylinderBauform,masseAussen,masseInnen,notiz',
    'sieben Felder: Bezeichnung, Bereich, Ausführung, Zylinderart, zwei Längen, Bemerkung', l.kern.join(','));
  p(l.schalter.join(',') === 'brauchtZylinder,brauchtBeschlag,brauchtSchloss,brauchtWandleser,nacharbeit',
    'dazu die vier Bauteile und „Nacharbeit erforderlich“', l.schalter.join(','));
  p(await page.$('.dialog .kern button:has-text("Foto aufnehmen")') !== null && await page.$('.dialog .kern button:has-text("Aus Mediathek wählen")') !== null,
    'Fotos lassen sich direkt aufnehmen oder auswählen');
  p(l.mehr.length === 4 && l.mehr.every(m => !m.offen && !m.gefuellt && /,/.test(m.zusatz)),
    'vier zugeklappte Zeilen, jede mit Stichworten zum Inhalt', l.mehr.map(m => m.id + ': ' + m.zusatz).join(' | '));
  p(l.fuss.join('|') === 'Abbrechen|Speichern & nächste|Tür speichern', 'unten: Abbrechen, Speichern & nächste, Tür speichern', l.fuss.join('|'));
  p(await page.$('.dialog .schritt-fortschritt') === null && !l.fuss.some(x => /Weiter|Zurück/.test(x)), 'es gibt keinen Schritt-Ablauf mehr');
  const leer = await page.evaluate(() => [...document.querySelectorAll('.dialog select, .dialog input[type=text], .dialog textarea')]
    .filter(e => e.value && !/aufgemessen/.test(e.value) && !e.closest('[data-feld="nummer"]') && !e.closest('[data-feld="anzahl"]')).map(e => (e.closest('[data-feld]') || e).getAttribute('data-feld') + '=' + e.value));
  p(leer.length === 0, 'die neue Tür beginnt leer', leer.join(', '));

  console.log('\n== Jede Pflichtangabe steht auf der ersten Seite ==');
  for (const k of ['brauchtBeschlag', 'brauchtSchloss', 'brauchtWandleser']) {
    await page.click('.dialog .schalter[data-feld="' + k + '"]');
    await page.waitForTimeout(120);
  }
  await wahl(page, 'tuerTechnologie', 'elektronik');
  await page.waitForTimeout(120);
  await wahl(page, 'zylinderBauform', 'Knaufzylinder');
  await wahl(page, 'beschlagBauform', 'Schutzbeschlag');
  await wahl(page, 'schlossBauform', 'Einsteckschloss');
  await page.waitForTimeout(200);
  l = await lage(page);
  const pflicht = await page.evaluate(() => {
    const M = window.Model, pr = window.AppKern.Zustand.projekt;
    const t = M.neueTuer({ brauchtZylinder: true, brauchtBeschlag: true, brauchtSchloss: true, brauchtWandleser: true,
      tuerTechnologie: 'elektronik', zylinderBauform: 'Knaufzylinder', beschlagBauform: 'Schutzbeschlag', schlossBauform: 'Einsteckschloss' });
    return M.pflichtListe(pr, t).map(f => f.schluessel);
  });
  const sichtbar = l.kern.concat(l.schalter).concat(['bauteile']);
  const fehlt = pflicht.filter(k => sichtbar.indexOf(k) === -1);
  p(pflicht.length >= 17 && fehlt.length === 0, 'alle ' + pflicht.length + ' Pflichtangaben einer voll bestückten Tür sind ohne Aufklappen zu sehen', 'nicht sichtbar: ' + fehlt.join(', '));
  p(['beschlagAusfuehrung', 'beschlagBestueckung'].every(k => pflicht.indexOf(k) !== -1 && l.kern.indexOf(k) !== -1), 'darunter Ausführung und Bestückung des Beschlags');
  p(l.bloecke.join(',') === 'lage,bauteile,zylinder,beschlag,schloss,masse,abschluss', 'die Blöcke folgen den Bauteilen', l.bloecke.join(','));
  const zeilen = await page.evaluate(() => {
    const oben = namen => namen.map(n => Math.round(document.querySelector('.dialog .kern [data-feld="' + n + '"]').getBoundingClientRect().top));
    return { beschlag: oben(['beschlagBauform', 'beschlagAusfuehrung', 'beschlagBestueckung']),
             schloss: oben(['schlossBauform', 'schlossFunktion']),
             masse: oben(['dornmass', 'entfernung', 'vierkant', 'tuerblattstaerke', 'dinRichtung']),
             doppelt: ['dornmass', 'entfernung', 'vierkant', 'tuerblattstaerke', 'dinRichtung'].filter(n => document.querySelectorAll('.dialog [data-feld="' + n + '"]').length !== 1) };
  });
  const eineZeile = a => a.every(x => x === a[0]);
  p(eineZeile(zeilen.beschlag) && eineZeile(zeilen.schloss), 'Beschlag und Schloss: Bauform und Angaben je in einer Zeile', JSON.stringify(zeilen));
  p(eineZeile(zeilen.masse) && zeilen.doppelt.length === 0, 'die fünf Maße stehen in einer Zeile und genau einmal im Formular', JSON.stringify(zeilen));
  p(l.mehr.map(m => m.id).join(',') === 'mehrTuer,mehrZylinder,mehrBeschlag,mehrSchloss,elektronik,tuerdaten,bestand' && l.mehr.every(m => !m.offen),
    'zu jedem Bauteil gibt es eine Zeile „Mehr …“, alle bleiben zu', l.mehr.map(m => m.id + (m.offen ? '*' : '')).join(','));

  console.log('\n== Es ist nichts weggefallen ==');
  const erwartet = ['bezeichnung', 'strukturId', 'tuerTechnologie', 'zylinderBauform', 'masseAussen', 'masseInnen', 'zylinderKnaufseite',
    'beschlagBauform', 'beschlagAusfuehrung', 'beschlagBestueckung', 'schlossBauform', 'schlossFunktion', 'dornmass', 'entfernung', 'vierkant',
    'tuerblattstaerke', 'dinRichtung', 'notiz', 'nummer', 'anzahl', 'kategorie', 'status', 'systemNotiz', 'zylinderAusfuehrung',
    'beschlagSicherheit', 'beschlagOptionen', 'schlossStulpform', 'schlossStulpbreite', 'schlossStulplaenge', 'schlossFallenart',
    'schlossRiegelausschluss', 'schlossVerriegelungspunkte', 'schlossNorm', 'stulpmass', 'elStromversorgung', 'elVernetzung', 'elFunkabdeckung',
    'elKabeluebergang', 'elTuerueberwachung', 'elTueroeffnerBestand', 'elLeitungsweg', 'elBemerkung', 'tuerbreite', 'tuerhoehe', 'tuerAnschlag',
    'tuermaterial', 'profilbreite', 'oeffnungsrichtung', 'bohrbild', 'masseBemerkung', 'bestandFabrikat', 'bestandZylinderart',
    'bestandLaengeAussen', 'bestandLaengeInnen', 'bestandAnzahlSchluessel', 'bestandBemerkung'];
  const nichtDa = erwartet.filter(k => l.alle.indexOf(k) === -1);
  p(nichtDa.length === 0, 'alle ' + erwartet.length + ' Angaben der früheren Abschnitte sind weiter im Formular', 'fehlen: ' + nichtDa.join(', '));

  console.log('\n== Zeilen „Mehr …“ ==');
  await page.click('.dialog details[data-abschnitt="tuerdaten"] > summary');
  await page.waitForTimeout(100);
  await wahl(page, 'tuermaterial', { index: 1 });
  await page.fill('.dialog [data-feld="bohrbild"] input', 'PZ 92');
  await page.waitForTimeout(100);
  l = await lage(page);
  p(mehr(l, 'tuerdaten').offen && mehr(l, 'tuerdaten').zusatz === '2 Angaben' && mehr(l, 'tuerdaten').gefuellt, 'die Zeile zählt mit, was in ihr eingetragen ist', JSON.stringify(mehr(l, 'tuerdaten')));
  /* Ein Schalter baut das Formular neu auf - offen bleibt offen, Eingaben bleiben */
  await page.click('.dialog .schalter[data-feld="brauchtWandleser"]');
  await page.waitForTimeout(150);
  l = await lage(page);
  p(mehr(l, 'tuerdaten').offen && await page.inputValue('.dialog [data-feld="bohrbild"] input') === 'PZ 92',
    'nach einem Neuaufbau bleibt die Zeile offen und die Eingabe erhalten');
  await page.click('.dialog .alles-zeigen');
  await page.waitForTimeout(150);
  l = await lage(page);
  p(l.mehr.every(m => m.offen) && await page.textContent('.dialog .alles-zeigen') === 'Weniger zeigen', '„Alle Angaben“ klappt alle Zeilen auf');
  await page.click('.dialog .alles-zeigen');
  await page.waitForTimeout(150);
  l = await lage(page);
  p(l.mehr.every(m => !m.offen) && await page.textContent('.dialog .alles-zeigen') === 'Alle Angaben' && mehr(l, 'tuerdaten').zusatz === '2 Angaben',
    '„Weniger zeigen“ klappt sie wieder zu - der Zähler bleibt sichtbar');

  console.log('\n== Fehlende Angaben finden ==');
  p(/^!?\s*\d+ Pflichtangaben fehlen/.test(l.leiste) && /Speichern ist möglich/.test(l.leiste), 'die Leiste nennt die Zahl und erlaubt das Speichern', l.leiste);
  await page.click('.dialog .pflicht-umschalter');
  await page.waitForTimeout(100);
  await page.click('.dialog .pflicht-leiste .chip:has-text("Dornmaß")');
  await page.waitForTimeout(200);
  const fokus = await page.evaluate(() => { const a = document.activeElement; const f = a && a.closest('[data-feld]'); return f ? f.getAttribute('data-feld') : (a ? a.tagName : ''); });
  p(fokus === 'dornmass', 'ein Tipp auf die fehlende Angabe springt in ihr Feld', fokus);
  const offenMarkiert = await page.$$eval('.dialog .kern .pflicht-offen', n => n.map(e => e.getAttribute('data-feld')));
  p(offenMarkiert.indexOf('dornmass') !== -1 && offenMarkiert.indexOf('bezeichnung') !== -1, 'offene Pflichtfelder sind gekennzeichnet', offenMarkiert.join(','));

  console.log('\n== Speichern von dieser Seite ==');
  const vorher = await page.evaluate(() => window.AppKern.Zustand.projekt.tueren.length);
  /* Weder Nummer noch Bezeichnung: So eine Tür fände niemand wieder */
  const nrFeld = '.dialog [data-feld="nummer"] input';
  await page.click('.dialog details[data-abschnitt="mehrTuer"] > summary');
  const nrVorher = await page.inputValue(nrFeld);
  await page.fill(nrFeld, '');
  await page.click('.dialog .fuss button:has-text("Tür speichern")');
  await page.waitForTimeout(250);
  const fokusBez = await page.evaluate(() => { const f = document.activeElement && document.activeElement.closest('[data-feld]'); return f ? f.getAttribute('data-feld') : ''; });
  p(await page.$('.dialog .tuer-formular') !== null && await page.evaluate(() => window.AppKern.Zustand.projekt.tueren.length) === vorher && fokusBez === 'bezeichnung',
    'ohne Nummer und ohne Bezeichnung wird nicht gespeichert, das Formular springt zur Bezeichnung', fokusBez);
  await page.fill(nrFeld, nrVorher);
  await page.fill('.dialog [data-feld="bezeichnung"] input', 'Prüftür eine Seite');
  await wahl(page, 'beschlagAusfuehrung', { index: 1 });
  await page.waitForTimeout(150);
  await wahl(page, 'beschlagBestueckung', { index: 1 });
  await page.fill('.dialog [data-feld="notiz"] textarea', 'Bemerkung von der ersten Seite');
  await page.click('.dialog .schalter[data-feld="nacharbeit"]');
  await page.waitForTimeout(150);
  await page.fill('.dialog [data-feld="nacharbeitText"] textarea', 'Maß nachmessen');
  const nrNeu = l.titel.replace('Neue Tür ', '');
  await page.click('.dialog .fuss button:has-text("Speichern & nächste")');
  await page.waitForTimeout(700);
  const gespeichert = await page.evaluate(() => {
    const t = window.AppKern.Zustand.projekt.tueren.find(x => x.bezeichnung === 'Prüftür eine Seite');
    return t && { nr: t.nummer, beschlag: t.beschlagBauform, ausf: !!t.beschlagAusfuehrung, best: !!t.beschlagBestueckung, schloss: t.schlossBauform,
      zyl: t.zylinderBauform, notiz: t.notiz, nach: t.nacharbeit, nachText: t.nacharbeitText, bohr: t.bohrbild, mat: !!t.tuermaterial, tech: t.tuerTechnologie, status: t.status };
  });
  p(gespeichert && gespeichert.nr === nrNeu && gespeichert.beschlag === 'Schutzbeschlag' && gespeichert.ausf && gespeichert.best && gespeichert.schloss === 'Einsteckschloss' &&
    gespeichert.zyl === 'Knaufzylinder' && gespeichert.tech === 'elektronik', 'die Angaben der ersten Seite sind gespeichert', JSON.stringify(gespeichert));
  p(gespeichert && gespeichert.notiz === 'Bemerkung von der ersten Seite' && gespeichert.nach === true && gespeichert.nachText === 'Maß nachmessen',
    'Bemerkung und Nacharbeit ebenso', JSON.stringify(gespeichert));
  p(gespeichert && gespeichert.bohr === 'PZ 92' && gespeichert.mat, 'und die Angaben aus einer Zeile „Mehr …“', JSON.stringify(gespeichert));
  p(gespeichert && gespeichert.status === 'klaerung', 'mit fehlenden Pflichtangaben steht die Tür auf „Klärung nötig“', gespeichert && gespeichert.status);
  await page.waitForSelector('.dialog .tuer-formular');
  l = await lage(page);
  p(/^Neue Tür \S+$/.test(l.titel) && l.titel !== 'Neue Tür ' + nrNeu && l.kern.length === 7 && l.mehr.length === 4 && l.mehr.every(m => !m.offen && !m.gefuellt),
    '„Speichern & nächste“ öffnet eine leere Tür mit der nächsten Nummer, alles wieder zu', l.titel + ' / ' + l.kern.length + ' / ' + l.mehr.length);
  await page.click('.dialog .fuss button:has-text("Abbrechen")');
  await page.waitForTimeout(250);
  p(await page.$('.dialog') === null && await page.evaluate(() => window.AppKern.Zustand.projekt.tueren.length) === vorher + 1, 'Abbrechen legt keine weitere Tür an');

  console.log('\n== Bearbeiten: offen ist, was ausgefüllt ist ==');
  await page.locator('.tuer-zeile', { hasText: 'Prüftür eine Seite' }).click();
  await page.waitForSelector('.dialog .tuer-formular');
  l = await lage(page);
  p(l.titel === 'Tür bearbeiten: ' + nrNeu && l.fuss.join('|') === 'Abbrechen|Änderungen übernehmen', 'Titel und Knöpfe nennen das Bearbeiten', l.titel + ' / ' + l.fuss.join('|'));
  p(mehr(l, 'tuerdaten').offen && mehr(l, 'tuerdaten').zusatz === '2 Angaben', 'die Zeile mit Angaben ist offen', JSON.stringify(mehr(l, 'tuerdaten')));
  const zu = l.mehr.filter(m => m.id !== 'tuerdaten');
  p(zu.length >= 5 && zu.every(m => !m.offen && !m.gefuellt), 'die leeren Zeilen bleiben zu', zu.map(m => m.id + (m.offen ? '*' : '')).join(','));
  p(await page.inputValue('.dialog [data-feld="nacharbeitText"] textarea') === 'Maß nachmessen', 'die Nacharbeit steht mit ihrem Text da');
  p(await page.$('.dialog .weitere-aktionen button:has-text("Duplizieren")') !== null && await page.$('.dialog .weitere-aktionen button:has-text("Löschen")') !== null,
    'Duplizieren und Löschen stehen am Ende des Formulars');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  p(await page.$('.dialog') === null, 'ohne Änderung schließt Escape ohne Rückfrage');
  await page.locator('.tuer-zeile', { hasText: 'Haupteingang Königsallee' }).click();
  await page.waitForSelector('.dialog .tuer-formular');
  l = await lage(page);
  const offene = l.mehr.filter(m => m.offen), geschlossene = l.mehr.filter(m => !m.offen);
  p(offene.length >= 3 && offene.every(m => /^\d+ Angaben?$/.test(m.zusatz)) && geschlossene.every(m => !/^\d+ Angabe/.test(m.zusatz)),
    'bei einer vollständig aufgenommenen Tür ist genau das offen, was Inhalt hat', l.mehr.map(m => m.id + (m.offen ? '*' : '') + ' ' + m.zusatz).join(' | '));
  await page.fill('.dialog [data-feld="bezeichnung"] input', 'Haupteingang geändert');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  p(await page.$('.dialog h2:has-text("Änderungen verwerfen?")') !== null, 'mit einer Änderung fragt Escape nach');
  await page.click('.dialog .fuss button:has-text("Verwerfen")');
  await page.waitForTimeout(300);
  p(await page.evaluate(() => window.AppKern.Zustand.projekt.tueren.some(t => t.bezeichnung === 'Haupteingang Königsallee')), 'verworfen heißt: nichts geändert');

  console.log('\n== Gleichschließende Türen: Duplizieren und Löschen ==');
  const verbund = await page.evaluate(async () => {
    const K = window.AppKern, M = window.Model, pr = K.Zustand.projekt;
    const nach = b => pr.tueren.find(t => t.bezeichnung === b);
    const haupt = nach('Büro Empfang'), f1 = nach('Büro Geschäftsleitung'), f2 = nach('Archiv / Aktenlager');
    f1.gleichschliessendMit = haupt.id; f2.gleichschliessendMit = haupt.id;
    M.gleichschliessungAngleichen(pr);
    K.alsGeaendertMarkieren(); await K.speichern();
    window.App.wechseln('tueren');
    const s = pr.schliessungen[0];
    return { haupt: haupt.id, f1: f1.id, f2: f2.id, f1nr: f1.nummer, s: s.id, kreuze: M.getBerechtigung(pr, haupt.id, s.id) };
  });
  await page.waitForSelector('.tuer-zeile');
  await page.locator('.tuer-zeile', { hasText: 'Büro Geschäftsleitung' }).click();
  await page.waitForSelector('.dialog .tuer-formular');
  await page.click('.dialog .weitere-aktionen button:has-text("Duplizieren")');
  await page.waitForTimeout(700);
  await page.waitForSelector('.dialog .tuer-formular');
  const kopie = await page.evaluate(v => {
    const M = window.Model, pr = window.AppKern.Zustand.projekt;
    const alle = pr.tueren.filter(t => t.bezeichnung === 'Büro Geschäftsleitung');
    const k = alle.find(t => t.id !== v.f1);
    return k && { anzahl: alle.length, nr: k.nummer, haengtAn: k.gleichschliessendMit, gleich: pr.schliessungen.every(s => M.getBerechtigung(pr, k.id, s.id) === M.getBerechtigung(pr, v.haupt, s.id)),
      titel: document.querySelector('.dialog .kopf h2').textContent.trim() };
  }, verbund);
  p(kopie && kopie.anzahl === 2 && kopie.nr && kopie.nr !== verbund.f1nr && kopie.titel === 'Tür bearbeiten: ' + kopie.nr, 'die Kopie hat eine eigene Nummer und ist gleich geöffnet', JSON.stringify(kopie));
  p(kopie && kopie.haengtAn === verbund.haupt && kopie.gleich, 'die Kopie einer gleichschließenden Tür gehört zur selben Schließung und trägt deren Kreuze', JSON.stringify(kopie));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.locator('.tuer-zeile', { hasText: 'Büro Empfang' }).click();
  await page.waitForSelector('.dialog .tuer-formular');
  await page.click('.dialog .weitere-aktionen button:has-text("Löschen")');
  await page.waitForSelector('.dialog h2:has-text("Tür löschen?")');
  await page.click('.dialog .fuss button.gefahr, .dialog .fuss button:has-text("Löschen")');
  await page.waitForTimeout(600);
  const nachLoeschen = await page.evaluate(v => {
    const pr = window.AppKern.Zustand.projekt;
    const da = id => pr.tueren.find(t => t.id === id);
    const haengen = pr.tueren.filter(t => t.gleichschliessendMit).map(t => t.gleichschliessendMit);
    return { hauptWeg: !da(v.haupt), f1: da(v.f1) && da(v.f1).gleichschliessendMit, f2: da(v.f2) && da(v.f2).gleichschliessendMit,
      verwaist: haengen.filter(id => !da(id)).length, matrixRest: Object.keys(pr.matrix || {}).filter(k => k.indexOf(v.haupt) !== -1).length,
      toast: [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | ') };
  }, verbund);
  p(nachLoeschen.hauptWeg && nachLoeschen.f1 === '' && nachLoeschen.f2 === verbund.f1 && nachLoeschen.verwaist === 0,
    'wird die Haupttür gelöscht, rückt die erste gleichschließende nach - keine Tür hängt in der Luft', JSON.stringify(nachLoeschen));
  p(/hängen jetzt an Tür/.test(nachLoeschen.toast) && nachLoeschen.matrixRest === 0, 'das wird gemeldet, und im Schließplan bleibt nichts von der gelöschten Tür', nachLoeschen.toast);

  console.log('\n== Telefon ==');
  const tel = await oeffnen(browser, { width: 390, height: 800 }, seitenFehler);
  await tel.page.click('button:has-text("Neue Tür"), button[aria-label*="Neue Tür"]');
  await tel.page.waitForSelector('.dialog .tuer-formular');
  for (const k of ['brauchtBeschlag', 'brauchtSchloss']) { await tel.page.click('.dialog .schalter[data-feld="' + k + '"]'); await tel.page.waitForTimeout(120); }
  await tel.page.click('.dialog .alles-zeigen');
  await tel.page.waitForTimeout(200);
  const schmal = await tel.page.evaluate(() => {
    const d = document.querySelector('.dialog');
    const breit = [...d.querySelectorAll('.feld, .schalter, button, summary')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().right > window.innerWidth + 1)
      .map(e => (e.getAttribute('data-feld') || e.textContent.trim().slice(0, 20)));
    const fuss = [...d.querySelectorAll('.fuss button')].map(e => e.getBoundingClientRect());
    const klein = [...d.querySelectorAll('.schalter, summary, .kern button, .fuss button')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 40)
      .map(e => (e.getAttribute('data-feld') || e.textContent.trim().slice(0, 20)) + ' ' + Math.round(e.getBoundingClientRect().height));
    return { breit, klein, fussImBild: fuss.every(r => r.left >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1), quer: document.documentElement.scrollWidth > window.innerWidth + 1 };
  });
  p(schmal.breit.length === 0 && !schmal.quer, 'auf dem Telefon ragt nichts über den Rand', schmal.breit.join(', '));
  p(schmal.fussImBild, 'die Knöpfe zum Speichern bleiben im Bild');
  p(schmal.klein.length === 0, 'Schalter, Zeilen und Knöpfe sind mit dem Finger zu treffen', schmal.klein.join(', '));

  p(seitenFehler.length === 0, 'keine JavaScript-Fehler', seitenFehler.join(' | '));
  await browser.close();
  console.log('\nErgebnis Türformular: ' + ok + ' ok, ' + fehler + ' Fehler');
  process.exit(fehler ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
