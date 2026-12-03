/* Zylinderangaben in beiden Plänen (Browser): Spalten im Kreuzschließplan
 * mit Schalter, rotes „?“ und Zähler für fehlende Angaben, Bearbeiten per
 * Klick mit sofortiger Wirkung im Europlan, verschiedene Längen als eigene
 * Europlan-Zeilen, Bestellübersicht, Filter, Kompakt, Großansicht, Spalten
 * verschieben neben den Zylinderspalten und die Kundenseite (nur lesen). */
const path = require('path');
const { starte, ersteProjektOeffnen, istUmgebungsGeraeusch } = require('./browser.js');
const { baueTestprojekt, einstellungen } = require('./fixture.js');
const SEITE = 'file://' + path.join(__dirname, '..', 'src', 'index.html');
const DLG = '.dialog-hinter:last-of-type .dialog';

let ok = 0, fehler = 0;
function pruefe(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i !== undefined ? '\n         -> ' + String(i).slice(0, 400) : '')); } }

(async () => {
  const browser = await starte();
  const konsole = [];
  try {
    for (const [geraet, vp] of [['Laptop', { width: 1366, height: 900 }], ['Tablet', { width: 820, height: 1180, hasTouch: true }]]) {
      console.log('\n######## ' + geraet + ' ########');
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: !!vp.hasTouch });
      const page = await ctx.newPage();
      page.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push(geraet + ': ' + e.message); });
      page.on('console', m => { if (m.type() === 'error' && !istUmgebungsGeraeusch(m.text(), '')) konsole.push(geraet + ': ' + m.text()); });
      await page.goto(SEITE, { waitUntil: 'load' });
      await page.waitForSelector('header.kopf');
      const pr = baueTestprojekt();
      pr.tueren[1].masseInnen = '';                       /* eine Lücke */
      await page.evaluate(async ([p, e]) => {
        localStorage.removeItem('aufmass.planZylinder'); localStorage.removeItem('aufmass.planDichte'); localStorage.setItem('aufmass.planDarstellung', 'kreuz');
        await window.Store.projektSpeichern(window.Model.migriere(p));
        await window.Store.einstellungenSpeichern(Object.assign({}, e, { letztesProjekt: p.id }));
      }, [pr, einstellungen]);
      await page.reload(); await page.waitForSelector('header.kopf');
      await ersteProjektOeffnen(page);
      await page.evaluate(() => window.App.wechseln('plan'));
      await page.waitForSelector('table.matrix');

      console.log('\n== Kreuzschließplan: Zylinderspalten ==');
      const kopf = await page.$$eval('table.matrix thead th.zyl-kopf', n => n.map(x => x.textContent.trim()));
      pruefe(kopf.join('|') === 'Bauform|Außen|Innen|Ausführung', 'vier Spalten zwischen Tür und Schlüsseln', kopf.join('|'));
      const t0 = pr.tueren[0];
      const z0 = await page.$$eval('table.matrix tbody tr td.zyl-zelle[data-tuer="' + t0.id + '"]', n => n.map(x => x.textContent.trim()));
      const erwartet = await page.evaluate(id => { const M = window.Model, t = window.AppKern.Zustand.projekt.tueren.filter(x => x.id === id)[0]; return [M.bauformKurz(t), t.masseAussen, t.masseInnen]; }, t0.id);
      pruefe(z0[0] === erwartet[0] && z0[1] === String(erwartet[1]) && z0[2] === String(erwartet[2]), 'Bauform und Längen der ersten Tür stehen in ihrer Zeile', z0.join('|') + ' / ' + erwartet.join('|'));
      const fehlt = await page.$$eval('td.zyl-zelle.fehlt', n => n.length);
      pruefe(fehlt >= 1, 'fehlende Angaben sind rot markiert (' + fehlt + ')');
      pruefe(await page.$('td.zyl-zelle.fehlt[data-tuer="' + pr.tueren[1].id + '"][data-zyl="innen"]') !== null, 'die gelöschte Länge innen ist als Lücke markiert');
      const status = await page.textContent('.zyl-status');
      pruefe(/Zylinder (ist|sind) noch ohne vollständige Angaben/.test(status), 'der Zähler über dem Plan nennt die Lücken', status.trim());
      /* Spalten verschieben bleibt richtig: die Kreuze hängen an ihrer Spalte */
      const ersteSpalte = await page.$eval('table.matrix th.spaltenkopf', th => th.getAttribute('data-id'));
      const zelleIndex = await page.$eval('table.matrix tbody tr:not(.gruppenzeile) td.zelle', td => Array.prototype.indexOf.call(td.parentNode.children, td));
      pruefe(zelleIndex === 5, 'die erste Schlüsselzelle steht nach Tür und vier Zylinderzellen', zelleIndex);
      pruefe(await page.$eval('table.matrix tbody tr:not(.gruppenzeile) td.zelle', (td, id) => td.getAttribute('data-spalte') === id, ersteSpalte), 'erste Schlüsselzelle gehört zur ersten Spalte');

      console.log('\n== Bearbeiten per Klick ==');
      await page.click('td.zyl-zelle[data-tuer="' + pr.tueren[1].id + '"][data-zyl="innen"]');
      await page.waitForSelector(DLG + ' .zyl-dialog');
      await page.waitForTimeout(150);
      const fokus = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-zyl-feld'));
      pruefe(fokus === 'innen' || vp.hasTouch, 'der Dialog setzt den Fokus auf das angeklickte Feld (innen)', fokus);
      await page.fill(DLG + ' input[data-zyl-feld="innen"]', '45');
      await page.click(DLG + ' .fuss button:has-text("Übernehmen")');
      await page.waitForTimeout(300);
      const t1 = await page.evaluate(id => window.AppKern.Zustand.projekt.tueren.filter(x => x.id === id)[0].masseInnen, pr.tueren[1].id);
      pruefe(t1 === '45', 'die Länge steht in der Tür', t1);
      pruefe((await page.textContent('td.zyl-zelle[data-tuer="' + pr.tueren[1].id + '"][data-zyl="innen"]')).trim() === '45', 'und sofort im Kreuzschließplan');
      pruefe(await page.$('td.zyl-zelle.fehlt[data-tuer="' + pr.tueren[1].id + '"]') === null, 'die Lücke ist weg');

      console.log('\n== Eine einzelne Tür bekommt keine zweite Länge ==');
      await page.click('td.zyl-zelle[data-tuer="' + pr.tueren[0].id + '"][data-zyl="aussen"]');
      await page.waitForSelector(DLG + ' .zyl-dialog');
      await page.click(DLG + ' button:has-text("+ weitere Länge")');
      await page.waitForTimeout(150);
      pruefe((await page.$$(DLG + ' input[data-zyl-feld="aussen"]')).length === 1, 'bei Stückzahl 1 entsteht keine zweite Längenzeile (die Tür würde sonst doppelt gezählt)');
      await page.click(DLG + ' .fuss button:has-text("Abbrechen")');
      await page.waitForTimeout(150);
      pruefe(await page.evaluate(id => window.AppKern.Zustand.projekt.tueren.find(x => x.id === id).anzahl, pr.tueren[0].id) === 1, 'die Stückzahl bleibt 1');

      console.log('\n== Verschiedene Längen ==');
      const t2 = pr.tueren.filter(x => x.zylinderBauform === 'Doppelzylinder')[0];
      await page.click('td.zyl-zelle[data-tuer="' + t2.id + '"][data-zyl="aussen"]');
      await page.waitForSelector(DLG + ' .zyl-dialog');
      await page.fill(DLG + ' input[data-zyl-feld="stk"]', '3');
      await page.click(DLG + ' button:has-text("+ weitere Länge")');
      await page.waitForTimeout(100);
      const aussenFelder = await page.$$(DLG + ' input[data-zyl-feld="aussen"]');
      const innenFelder = await page.$$(DLG + ' input[data-zyl-feld="innen"]');
      pruefe(aussenFelder.length === 2, 'eine zweite Längenzeile entsteht', aussenFelder.length);
      await aussenFelder[1].fill('40'); await innenFelder[1].fill('45');
      await page.click(DLG + ' .fuss button:has-text("Übernehmen")');
      await page.waitForTimeout(300);
      const t2neu = await page.evaluate(id => { const t = window.AppKern.Zustand.projekt.tueren.filter(x => x.id === id)[0]; return { anzahl: t.anzahl, pos: window.Model.zylinderPositionen(t).map(x => x.stk + 'x' + x.aussen + '/' + x.innen) }; }, t2.id);
      pruefe(t2neu.anzahl === 3 && t2neu.pos.length === 2 && t2neu.pos[1] === '1x40/45', 'zwei Längen mit 2 + 1 Stück, die Tür hat jetzt 3', JSON.stringify(t2neu));
      const aussenText = await page.$eval('td.zyl-zelle[data-tuer="' + t2.id + '"][data-zyl="aussen"]', td => td.innerText.replace(/\s+/g, ' ').trim());
      pruefe(/2× \S+ 1× 40/.test(aussenText), 'im Kreuzschließplan stehen beide Längen untereinander', aussenText);

      console.log('\n== Schalter, Filter, Kompakt, Großansicht ==');
      await page.click('.plan-leiste label:has-text("Zylinderangaben") input');
      await page.waitForTimeout(250);
      pruefe(await page.$('table.matrix th.zyl-kopf') === null, 'Zylinderangaben ausgeschaltet: keine Spalten');
      pruefe(await page.$eval('table.matrix tbody tr:not(.gruppenzeile) td.zelle', td => Array.prototype.indexOf.call(td.parentNode.children, td)) === 1, 'die Schlüsselzellen rücken nach vorn');
      await page.click('.plan-leiste label:has-text("Zylinderangaben") input');
      await page.waitForTimeout(250);
      pruefe(await page.$('table.matrix th.zyl-kopf') !== null, 'wieder eingeschaltet (bleibt gemerkt)');
      const nr = pr.tueren[0].nummer;
      await page.fill('.plan-suche', nr);
      await page.waitForTimeout(100);
      const sichtbar = await page.$$eval('table.matrix tbody tr:not(.gruppenzeile)', n => n.filter(x => !x.classList.contains('gefiltert')).length);
      pruefe(sichtbar === 1, 'der Filter zeigt nur die gesuchte Tür', sichtbar);
      const gruppen = await page.$$eval('table.matrix tbody tr.gruppenzeile', n => n.filter(x => !x.classList.contains('gefiltert')).length);
      pruefe(gruppen === 1, 'und nur ihren Bereich', gruppen);
      await page.fill('.plan-suche', '');
      await page.waitForTimeout(100);
      pruefe((await page.$$eval('table.matrix tbody tr.gefiltert', n => n.length)) === 0, 'Filter leeren zeigt wieder alles');
      await page.click('.plan-leiste label:has-text("Kompakt") input');
      const hoehe = await page.$eval('table.matrix td.zelle', td => td.getBoundingClientRect().height);
      pruefe(await page.$('.plan-block.kompakt') !== null && hoehe <= 34, 'Kompakt: kleinere Zellen (' + Math.round(hoehe) + ' px)');
      await page.click('.plan-leiste label:has-text("Kompakt") input');
      await page.click('.plan-leiste button:has-text("Großansicht")');
      const gross = await page.$eval('.plan-block', b => { const r = b.getBoundingClientRect(); return { gross: b.classList.contains('gross'), w: r.width, h: r.height }; });
      pruefe(gross.gross && gross.w >= vp.width - 2 && gross.h >= vp.height - 2, 'Großansicht füllt den Bildschirm', JSON.stringify(gross));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(100);
      pruefe(await page.$('.plan-block.gross') === null, 'Esc schließt die Großansicht');

      console.log('\n== Europlan: dieselben Angaben, eine Zeile je Länge ==');
      await page.click('.plan-schalter button[data-darstellung="euro"]');
      await page.waitForSelector('table.matrix.europlan');
      const zeilen = await page.$$eval('table.matrix.europlan tbody tr:not(.gruppenzeile)', (n, id) => n.filter(tr => tr.querySelector('td.zyl-zelle[data-tuer="' + id + '"]')).map(tr => [].slice.call(tr.querySelectorAll('td')).map(td => td.textContent.trim())), t2.id);
      pruefe(zeilen.length === 2, 'zwei Zeilen für die Tür mit zwei Längen', zeilen.length);
      if (zeilen.length === 2) {
        pruefe(zeilen[0][3] === '2' && zeilen[1][3] === '1', 'Stk. 2 und 1', zeilen.map(z => z[3]).join(','));
        pruefe(zeilen[1][6] === '40' && zeilen[1][7] === '45', 'die zweite Zeile hat 40/45', zeilen[1].join('|'));
        pruefe(zeilen[0][9] === zeilen[1][9] && zeilen[0][9] !== '', 'beide mit derselben Zyl.Nr.', zeilen.map(z => z[9]).join(','));
      }
      const t1euro = await page.$eval('td.zyl-zelle[data-tuer="' + pr.tueren[1].id + '"][data-zyl="innen"]', td => td.textContent.trim());
      pruefe(t1euro === '45', 'die im Kreuzschließplan eingetragene Länge steht auch im Europlan', t1euro);
      /* Im Europlan bearbeiten wirkt im Kreuzschließplan */
      await page.click('td.zyl-zelle[data-tuer="' + pr.tueren[0].id + '"][data-zyl="bauform"]');
      await page.waitForSelector(DLG + ' .zyl-dialog');
      await page.selectOption(DLG + ' select[data-zyl-feld="bauform"]', 'Halbzylinder');
      await page.click(DLG + ' .fuss button:has-text("Übernehmen")');
      await page.waitForTimeout(300);
      pruefe((await page.textContent('table.matrix.europlan td.zyl-zelle[data-tuer="' + pr.tueren[0].id + '"][data-zyl="bauform"]')).trim() === 'HZ', 'Bauform im Europlan geändert: HZ');
      pruefe((await page.textContent('table.matrix.europlan td.zyl-zelle[data-tuer="' + pr.tueren[0].id + '"][data-zyl="innen"]')).trim() === '–', 'beim Halbzylinder entfällt die Länge innen');
      /* Eine Person-Spalte, deren X über eine Gruppe kommt: Antippen ändert nichts und sagt, wo */
      const gruppenFall = await page.evaluate(() => {
        const p = window.AppKern.Zustand.projekt, M = window.Model;
        const hm = p.schliessungen.find(s => s.art === 'mitarbeiter' && M.mitarbeiterVon(p, s.mitarbeiterId) && /Özdemir/.test(M.mitarbeiterVon(p, s.mitarbeiterId).name));
        const edv = p.schliessungen.find(s => s.art === 'gruppe');
        if (!hm || !edv) return null;
        M.mitarbeiterVon(p, hm.mitarbeiterId).gruppen.push(edv.gruppeId);
        const tuer = p.tueren.find(t => M.istBerechtigt(M.getBerechtigung(p, t.id, edv.id)) && M.getBerechtigung(p, t.id, hm.id) === 'nein');
        window.App.zeichnen();
        return tuer ? { hm: hm.id, tuer: tuer.id, raum: tuer.bezeichnung } : null;
      });
      if (gruppenFall) {
        await page.waitForSelector('table.matrix.europlan');
        const koepfe = await page.$$eval('table.matrix.europlan th.spaltenkopf', n => n.map(x => x.getAttribute('data-spalte')));
        const sp = koepfe.indexOf(gruppenFall.hm);
        const zellen = await page.$$('table.matrix.europlan tbody tr:has(td.raum:text-is("' + gruppenFall.raum + '")) td.zelle');
        if (sp >= 0 && zellen[sp]) {
          const vorher = await zellen[sp].textContent();
          await zellen[sp].click();
          await page.waitForTimeout(300);
          const eigen = await page.evaluate(f => window.AppKern.Zustand.projekt.matrix[f.tuer + '|' + f.hm] || 'nein', gruppenFall);
          pruefe(vorher === 'X' && eigen === 'nein' && /über/.test(await page.textContent('#toast-bereich')), 'X über die Gruppe: Antippen ändert nichts und nennt die Gruppe', vorher + ' / ' + eigen);
        }
      }
      const nrBreite = await page.$eval('table.matrix.europlan tbody td.links.nr', td => ({ pos: getComputedStyle(td).position, voll: td.scrollWidth <= td.clientWidth + 1 }));
      pruefe(nrBreite.pos === 'sticky', 'Tür.Nr. bleibt beim Rollen nach rechts stehen', JSON.stringify(nrBreite));
      const bestellung = await page.textContent('.karte.bestellung');
      pruefe(/Bestellübersicht/.test(bestellung) && /40/.test(bestellung) && /Schlüssel/.test(bestellung), 'die Bestellübersicht steht unter dem Europlan');
      const bestZeile = await page.$$eval('.karte.bestellung table tbody tr', n => n.map(tr => tr.textContent));
      pruefe(bestZeile.some(x => /HZ/.test(x)), 'und zeigt die geänderte Bauform', bestZeile.length);
      await page.click('.plan-schalter button[data-darstellung="kreuz"]');
      await page.waitForSelector('table.matrix:not(.europlan)');
      pruefe((await page.textContent('td.zyl-zelle[data-tuer="' + pr.tueren[0].id + '"][data-zyl="bauform"]')).trim() === 'HZ', 'und im Kreuzschließplan ebenso');
      pruefe(await page.$('.karte.bestellung') !== null, 'die Bestellübersicht steht auch unter dem Kreuzschließplan');

      console.log('\n== Lücken nacheinander ergänzen ==');
      await page.evaluate(() => { const p = window.AppKern.Zustand.projekt; p.tueren[3].zylinderBauform = ''; p.tueren[4].masseAussen = ''; window.App.zeichnen(); });
      await page.waitForSelector('.zyl-status.fehlt');
      const vorher = await page.$$eval('td.zyl-zelle.fehlt', n => new Set(n.map(x => x.getAttribute('data-tuer'))).size);
      await page.click('.zyl-status button:has-text("Nacheinander ergänzen")');
      await page.waitForSelector(DLG + ' .zyl-dialog');
      const knopf = await page.textContent(DLG + ' .fuss button.haupt');
      pruefe(/nächste|Übernehmen/.test(knopf), 'der Durchgang öffnet die erste Lücke', knopf);
      for (let i = 0; i < vorher; i++) {
        if (!(await page.$(DLG + ' .zyl-dialog'))) break;
        const bf = await page.$(DLG + ' select[data-zyl-feld="bauform"]');
        if (bf && !(await bf.inputValue())) await bf.selectOption('Doppelzylinder');
        for (const seite of ['aussen', 'innen']) {
          for (const f of await page.$$(DLG + ' input[data-zyl-feld="' + seite + '"]:not([disabled])')) { if (!(await f.inputValue())) await f.fill('35'); }
        }
        const kn = await page.$(DLG + ' select[data-zyl-feld="knaufseite"]');
        if (kn && !(await kn.inputValue())) await kn.selectOption({ index: 1 });
        await page.click(DLG + ' .fuss button.haupt');
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(300);
      pruefe(await page.$('.zyl-status.ok') !== null && await page.$('td.zyl-zelle.fehlt') === null, 'nach dem Durchgang ist der Plan bestellfertig', await page.textContent('.zyl-status').catch(() => ''));
      await ctx.close();
    }

    console.log('\n== Kundenseite: Zylinder nur zum Lesen ==');
    const ctx2 = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const seite = await ctx2.newPage();
    seite.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push('Kundenseite: ' + e.message); });
    await seite.goto(SEITE, { waitUntil: 'load' });
    await seite.waitForSelector('header.kopf');
    const link = await seite.evaluate(p => {
      const pr = window.Model.migriere(p);
      const daten = window.Freigabe.erstellen(pr, { freigegebeneSchliessungen: [pr.schliessungen[0].id], rechte: { m: 0, g: 0, s: 0 } });
      return location.href.replace(/index\.html.*$/, 'freigabe.html') + '#plan=' + window.Freigabe.alsAnker(daten);
    }, baueTestprojekt());
    if (link) {
      await seite.goto(link, { waitUntil: 'load' });
      await seite.waitForSelector('td.tuername');
      const zyl = await seite.$$eval('td.tuername .zyl', n => n.map(x => x.textContent));
      pruefe(zyl.length > 0 && zyl.some(x => /\d+\/\d+/.test(x)), 'die Kundenseite zeigt Bauform und Längen je Tür', zyl.slice(0, 3).join(' | '));
      pruefe(await seite.$('td.tuername .zyl input, td.tuername .zyl button') === null, 'und bietet dafür kein Eingabefeld');
    } else {
      pruefe(false, 'Freigabe-Link erzeugen');
    }
    await ctx2.close();
  } catch (e) {
    pruefe(false, 'Ablauf ohne Ausnahme', e.stack);
  } finally {
    pruefe(!konsole.length, 'keine JavaScript-Fehler', konsole.join('\n'));
    await browser.close();
    console.log('\nErgebnis Zylinder (Pläne): ' + ok + ' ok, ' + fehler + ' Fehler');
    process.exit(fehler ? 1 : 0);
  }
})();
