/* Speichern unter Druck: eine Eingabe während einer laufenden Speicherung,
 * Strg+Z bei offenem Türdialog und eine fremde Änderung an derselben Tür,
 * während ihr Dialog offen ist. Jeder Fall hat früher Daten verloren. */
const path = require('path');
const { starte, ersteProjektOeffnen } = require('./browser.js');
const { baueTestprojekt, einstellungen } = require('./fixture.js');
const SEITE = 'file://' + path.join(__dirname, '..', 'src', 'index.html');

let ok = 0, fehler = 0;
function p(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i ? '\n         -> ' + i : '')); } }

(async () => {
  const projekt = baueTestprojekt();
  const browser = await starte();
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 900 } });
  const page = await ctx.newPage();
  const seitenFehler = [];
  page.on('pageerror', e => seitenFehler.push(e.message));

  await page.goto(SEITE, { waitUntil: 'load' });
  await page.waitForSelector('header.kopf');
  await page.evaluate(async ([pr, e]) => {
    await window.Store.projektSpeichern(pr);
    await window.Store.einstellungenSpeichern(e);
  }, [projekt, Object.assign({}, einstellungen, { letztesProjekt: projekt.id })]);
  await page.reload({ waitUntil: 'load' });
  await ersteProjektOeffnen(page, 8000);
  await page.waitForSelector('.tuer-zeile', { timeout: 8000 });

  console.log('\n== Eingabe während einer laufenden Speicherung ==');
  const r1 = await page.evaluate(async () => {
    const K = window.AppKern, S = window.Store;
    const echt = S.projektSpeichern;
    /* Eine langsame Datenbank nachstellen (fotoreiches Projekt auf dem iPad) */
    S.projektSpeichern = function (pr, o) {
      return new Promise(r => setTimeout(r, 900)).then(() => echt.call(S, pr, o));
    };
    K.Zustand.projekt.kunde = 'Eingabe A';
    const erste = K.speichern();
    await new Promise(r => setTimeout(r, 100));
    K.Zustand.projekt.kunde = 'Eingabe B';
    K.alsGeaendertMarkieren();                 /* Autosave trifft auf die laufende Speicherung */
    await erste;
    await new Promise(r => setTimeout(r, 2600));
    S.projektSpeichern = echt;
    const db = await S.projektLaden(K.Zustand.projekt.id);
    return { db: db.kunde, speicher: K.Zustand.projekt.kunde, ungesichert: K.Zustand.ungesichert,
             status: (document.querySelector('#speicher-status') || {}).textContent || '' };
  });
  p(r1.db === 'Eingabe B', 'die Eingabe während der Speicherung steht danach in der Datenbank', JSON.stringify(r1));
  p(r1.ungesichert === false, 'und der Status „Gespeichert“ stimmt', JSON.stringify(r1));

  console.log('\n== Strg+Z bei offenem Türdialog ==');
  const vorher = await page.evaluate(() => window.AppKern.Zustand.projekt.tueren.length);
  /* Der schwebende Knopf ist oben verborgen, solange „+ Neue Tür“ im Kopf steht */
  await page.click('main button:has-text("+ Neue Tür")');
  await page.waitForSelector('.dialog');
  await page.fill('.dialog [data-feld="bezeichnung"] input', 'Testtür Zurück');
  await page.click('.dialog .alles-zeigen');
  await page.waitForTimeout(250);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(250);
  p(!!(await page.$('.dialog')), 'der Dialog bleibt offen');
  await page.click('.dialog button:has-text("Tür speichern")');
  await page.waitForTimeout(1000);
  const r2 = await page.evaluate(async () => {
    const K = window.AppKern;
    const db = await window.Store.projektLaden(K.Zustand.projekt.id);
    return { speicher: K.Zustand.projekt.tueren.some(t => t.bezeichnung === 'Testtür Zurück'),
             db: db.tueren.some(t => t.bezeichnung === 'Testtür Zurück'),
             anzahl: K.Zustand.projekt.tueren.length };
  });
  p(r2.speicher && r2.db && r2.anzahl === vorher + 1, 'die Tür ist trotz Strg+Z gespeichert', JSON.stringify(r2));

  console.log('\n== Fremde Änderung an der Tür, während ihr Dialog offen ist ==');
  await page.locator('.tuer-zeile').first().click();
  await page.waitForSelector('.dialog');
  const nr = (await page.textContent('.dialog .kopf h2')).replace('Tür bearbeiten:', '').trim();
  /* „Gerät B“ ergänzt derweil eine Bemerkung - der Abgleich zieht sie in das Projekt */
  const tuerId = await page.evaluate(nummer => {
    const t = window.AppKern.Zustand.projekt.tueren.find(x => x.nummer === nummer);
    t.bemerkung = 'Von Gerät B ergänzt';
    return t.id;
  }, nr);
  await page.fill('.dialog [data-feld="bezeichnung"] input', 'Bezeichnung von Gerät A');
  await page.click('.dialog button:has-text("Änderungen übernehmen")');
  await page.waitForTimeout(1000);
  const r3 = await page.evaluate(id => {
    const t = window.AppKern.Zustand.projekt.tueren.find(x => x.id === id);
    return { bez: t.bezeichnung, bem: t.bemerkung };
  }, tuerId);
  p(r3.bez === 'Bezeichnung von Gerät A', 'die eigene Änderung ist übernommen', JSON.stringify(r3));
  p(r3.bem === 'Von Gerät B ergänzt', 'die fremde Änderung an einem anderen Feld bleibt erhalten', JSON.stringify(r3));

  console.log('\n== Notspeicher: Stand aus einer gestörten Sitzung ==');
  {
    /* War die Datenbank in einer Sitzung nicht erreichbar, lag die Arbeit im
       einfachen Browserspeicher. Beim nächsten Start kommt sie zurück in die
       Datenbank - ohne dort ungesendete Arbeit zu überschreiben. */
    const c2 = await browser.newContext({ viewport: { width: 1180, height: 900 } });
    const s2 = await c2.newPage();
    s2.on('pageerror', e => seitenFehler.push('Notspeicher: ' + e.message));
    await s2.goto(SEITE, { waitUntil: 'load' });
    await s2.waitForSelector('header.kopf');
    await s2.evaluate(async () => {
      const M = window.Model, S = window.Store;
      const bau = (id, kunde, ort) => { const pr = M.neuesProjekt(kunde); pr.id = id; pr.kunde = kunde; pr.ort = ort; return pr; };
      for (const [id, kunde] of [['prj-nota', 'A in der Datenbank'], ['prj-notb', 'B in der Datenbank'], ['prj-notc', 'C in der Datenbank']]) {
        await S.projektSpeichern(bau(id, kunde, 'Datenbank'), { vomAbgleich: true });
      }
      const frueher = '2026-01-01T00:00:00.000Z', spaeter = '2099-01-01T00:00:00.000Z';
      await S.abgleichSchreiben({ id: 'prj-nota', version: 3, basis: null, schmutzig: true, fehler: '', zuletzt: frueher });
      await S.abgleichSchreiben({ id: 'prj-notb', version: 3, basis: null, schmutzig: true, fehler: '', zuletzt: frueher });
      await S.abgleichSchreiben({ id: 'prj-notc', version: 3, basis: null, schmutzig: false, fehler: '', zuletzt: frueher });
      const not = (id, kunde, satz) => {
        const pr = bau(id, kunde, 'Notspeicher'); pr.geaendert = spaeter;
        localStorage.setItem('aufmass.projekt.' + id, JSON.stringify(pr));
        localStorage.setItem('aufmass.abgleich.' + id, JSON.stringify(Object.assign({ id, basis: null, fehler: '', zuletzt: spaeter }, satz)));
      };
      not('prj-nota', 'A frisch vom Server', { version: 4, schmutzig: false });
      not('prj-notb', 'B im Notspeicher bearbeitet', { version: 3, schmutzig: true });
      not('prj-notc', 'C frisch vom Server', { version: 4, schmutzig: false });
      not('prj-notd', 'D nur im Notspeicher', { version: 0, schmutzig: true });
    });
    await s2.reload({ waitUntil: 'load' });
    await s2.waitForSelector('header.kopf');
    const n = await s2.evaluate(async () => {
      const S = window.Store;
      const projekte = {}, saetze = {};
      (await S.alleProjekte()).forEach(x => { projekte[x.id] = { kunde: x.kunde, ort: x.ort, name: x.name }; });
      (await S.abgleichAlle()).forEach(x => { saetze[x.id] = { v: x.version, s: x.schmutzig }; });
      return { projekte, saetze, rest: Object.keys(localStorage).filter(k => /^aufmass\.(projekt|abgleich)\./.test(k)), not: S.nutztFallback() };
    });
    p(n.not === false && n.rest.length === 0, 'die Datenbank läuft wieder, der Notspeicher ist geleert', JSON.stringify(n.rest));
    p(n.projekte['prj-nota'] && n.projekte['prj-nota'].ort === 'Datenbank' && n.saetze['prj-nota'].s === true && n.saetze['prj-nota'].v === 3,
      'ungesendete Arbeit in der Datenbank bleibt - ein jüngerer Stand vom Server überschreibt sie nicht', JSON.stringify([n.projekte['prj-nota'], n.saetze['prj-nota']]));
    p(n.projekte['prj-notc'] && n.projekte['prj-notc'].ort === 'Notspeicher' && n.saetze['prj-notc'].v === 4 && n.saetze['prj-notc'].s === false,
      'liegt nichts Ungesendetes in der Datenbank, gilt der jüngere Stand', JSON.stringify([n.projekte['prj-notc'], n.saetze['prj-notc']]));
    const daneben = Object.keys(n.projekte).filter(id => /aus dem Notspeicher/.test(n.projekte[id].name || ''));
    p(n.projekte['prj-notb'] && n.projekte['prj-notb'].ort === 'Datenbank' && daneben.length === 1 && n.projekte[daneben[0]].kunde === 'B im Notspeicher bearbeitet',
      'wurde an beiden Stellen gearbeitet, bleiben beide Stände - der zweite als eigenes Aufmaß', JSON.stringify(n.projekte));
    p(daneben.length === 1 && /^prj-/.test(daneben[0]) && n.saetze[daneben[0]] && n.saetze[daneben[0]].s === true && n.saetze[daneben[0]].v === 0,
      'und das zweite ist zum Senden vorgemerkt', JSON.stringify(n.saetze[daneben[0]]));
    p(n.projekte['prj-notd'] && n.projekte['prj-notd'].ort === 'Notspeicher' && n.saetze['prj-notd'].s === true, 'ein Aufmaß, das nur im Notspeicher lag, ist übernommen');
    p(Object.keys(n.projekte).length === 5, 'es sind genau fünf Aufmaße', Object.keys(n.projekte).join(', '));
    await c2.close();
  }

  p(seitenFehler.length === 0, 'keine JavaScript-Fehler', seitenFehler.join(' | '));
  await browser.close();
  console.log('\nErgebnis Speichern: ' + ok + ' ok, ' + fehler + ' Fehler');
  process.exit(fehler ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
