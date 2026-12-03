/* Zylinderangaben als Bestellgrundlage (Modell): Positionen je Länge,
 * Kurztexte für die Planspalten, fehlende Angaben, Europlan-Zeilen je Länge,
 * Bestellübersicht, Materialliste, Pflichtfelder, Kundenfreigabe und die
 * Bereinigung beim Einlesen. */
require('../src/js/catalog.js');
const M = require('../src/js/model.js');
const E = require('../src/js/europlan.js');
require('../src/js/freigabe.js');
const F = globalThis.Freigabe;
const { baueTestprojekt } = require('./fixture.js');

let ok = 0, fehler = 0;
function pruefe(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i !== undefined ? '\n         -> ' + String(i).slice(0, 400) : '')); } }
const J = x => JSON.stringify(x);

console.log('\n== Positionen je Länge ==');
const t = M.neueTuer({ nummer: '7', bezeichnung: 'Büro', zylinderBauform: 'Doppelzylinder', masseAussen: '31', masseInnen: '36', anzahl: 3 });
pruefe(J(M.zylinderPositionen(t).map(x => [x.stk, x.aussen, x.innen])) === '[[3,"31","36"]]', 'ohne Liste: eine Position mit der Stückzahl der Tür', J(M.zylinderPositionen(t)));
pruefe(!M.hatMehrerePositionen(t), 'eine Länge ist keine Aufteilung');
pruefe(M.zylinderPositionenSetzen(t, [{ stk: 2, aussen: '31', innen: '36' }, { stk: 1, aussen: '36', innen: '41' }]) === true, 'zwei Längen setzen');
pruefe(t.anzahl === 3 && t.masseAussen === '31' && t.masseInnen === '36' && t.zylinderPositionen.length === 2, 'Stückzahl = Summe, erste Länge in den Türfeldern', J(t));
pruefe(M.zylinderKurzText(t) === 'DZ 2× 31/36 + 1× 36/41', 'Kurztext mit beiden Längen', M.zylinderKurzText(t));
t.masseAussen = '30';
pruefe(M.zylinderPositionen(t)[0].aussen === '30', 'die Türfelder gelten für die erste Position (Türformular)', J(M.zylinderPositionen(t)));
t.anzahl = 2;
pruefe(J(M.zylinderPositionen(t).map(x => x.stk)) === '[1,1]', 'weniger Türen: die erste Position gibt ab, die Summe bleibt die Stückzahl', J(M.zylinderPositionen(t)));
t.anzahl = 1;
pruefe(M.zylinderPositionen(t).length === 1 && M.zylinderPositionen(t)[0].stk === 1, 'eine Tür: nur noch eine Position');
t.anzahl = 5;
pruefe(J(M.zylinderPositionen(t).map(x => x.stk)) === '[4,1]', 'mehr Türen: die erste Position nimmt den Rest', J(M.zylinderPositionen(t)));
M.zylinderPositionenSetzen(t, [{ stk: 2, aussen: '31', innen: '36' }, { stk: 3, aussen: '31', innen: '36' }]);
pruefe(t.zylinderPositionen.length === 0 && t.anzahl === 5, 'gleiche Längen werden zusammengefasst - keine Aufteilung mehr', J(t.zylinderPositionen));
pruefe(M.zylinderPositionenSetzen(t, [{ stk: 0, aussen: '31' }]) === false, 'ohne Stückzahl wird nichts gesetzt');
pruefe(M.produktcode(null, M.neueTuer({ zylinderBauform: 'Doppelzylinder', masseAussen: '31', masseInnen: '36' }), { aussen: '40', innen: '45' }) === 'DZ 40/45', 'Type je Position');

console.log('\n== Längen mit Punkt oder Komma ==');
{
  const q = M.neuesProjekt('Komma');
  q.tueren.push(M.neueTuer({ nummer: '1', zylinderBauform: 'Doppelzylinder', masseAussen: '27,5', masseInnen: '30' }));
  q.tueren.push(M.neueTuer({ nummer: '2', zylinderBauform: 'Doppelzylinder', masseAussen: '27.5', masseInnen: '30' }));
  const posK = M.materialliste(q).systeme[0].positionen.filter(x => x.gruppe === 'Zylinder');
  pruefe(posK.length === 1 && posK[0].menge === 2 && posK[0].felder.gesamtlaenge === '57,5', '27.5 und 27,5 sind eine Position, Gesamtlänge 57,5', J(posK.map(x => [x.menge, x.mass, x.felder.gesamtlaenge])));
  const bz = E.bestellung(q).zylinder;
  pruefe(bz.length === 1 && bz[0].stk === 2 && bz[0].aussen === '27,5', 'ebenso in der Bestellübersicht', J(bz.map(g => [g.stk, g.aussen])));
  pruefe(M.massText(57.5) === '57,5' && M.massWert(31) === '31' && M.massWert('27.5') === '27,5', 'Zahlen werden mit Komma geschrieben');
}

console.log('\n== Kurztexte und Lücken ==');
const hz = M.neueTuer({ zylinderBauform: 'Halbzylinder', masseAussen: '30', zylinderAusfuehrung: ['SKG', 'BSZ (beidseitig schließbar)', 'gleichschließend'], zylinderSkgStufe: 'SKG **' });
pruefe(M.bauformKurz(hz) === 'HZ' && M.laengenText(hz) === '30/–', 'Halbzylinder: HZ, innen ohne Länge', M.laengenText(hz));
pruefe(M.ausfuehrungText(hz) === 'SKG **, BSZ', 'Ausführung kurz, SKG mit Stufe, ohne „gleichschließend“', M.ausfuehrungText(hz));
pruefe(J(M.zylinderLuecken(hz)) === '[]', 'Halbzylinder mit Länge außen ist vollständig', J(M.zylinderLuecken(hz)));
const kz = M.neueTuer({ zylinderBauform: 'Knaufzylinder', masseAussen: '30' });
pruefe(J(M.zylinderLuecken(kz)) === '["innen","knaufseite"]', 'Knaufzylinder: Länge innen und Knaufseite fehlen', J(M.zylinderLuecken(kz)));
kz.zylinderKnaufseite = 'Knauf innen';
pruefe(M.ausfuehrungText(kz) === 'Knauf innen', 'Knaufseite steht in der Ausführung');
const leer = M.neueTuer({});
pruefe(M.zylinderLuecken(leer).indexOf('bauform') !== -1, 'ohne Bauform fehlt die Bauform', J(M.zylinderLuecken(leer)));
const bkz = M.neueTuer({ zylinderBauform: 'Briefkastenzylinder' });
pruefe(J(M.zylinderLuecken(bkz)) === '[]' && M.laengenText(bkz) === '', 'Briefkastenzylinder braucht keine Länge');
const ohne = M.neueTuer({ brauchtZylinder: false });
pruefe(J(M.zylinderLuecken(ohne)) === '[]' && M.zylinderKurzText(ohne) === '' && M.bauformKurz(ohne) === '', 'Tür ohne Zylinder: keine Lücken, kein Text');
const zwei = M.neueTuer({ zylinderBauform: 'Doppelzylinder', masseAussen: '31', masseInnen: '36', anzahl: 2, zylinderPositionen: [{ stk: 1, aussen: '31', innen: '36' }, { stk: 1, aussen: '', innen: '41' }] });
pruefe(M.zylinderLuecken(zwei).indexOf('aussen') !== -1, 'eine weitere Länge ohne Außenmaß ist eine Lücke', J(M.zylinderLuecken(zwei)));
const pfl = M.pflichtfelder({ anlagenart: 'mechanik', standorte: [], tueren: [zwei] }, zwei).filter(x => x.schluessel === 'zylinderPositionen');
pruefe(pfl.length === 1 && pfl[0].fehlt === true, 'Pflichtfelder: Längen der weiteren Zylinder fehlen', J(pfl));

console.log('\n== Europlan: eine Zeile je Länge ==');
const p = M.migriere(baueTestprojekt());
const tuer = p.tueren.filter(x => x.brauchtZylinder !== false && x.zylinderBauform === 'Doppelzylinder')[0];
tuer.anzahl = 3;
M.zylinderPositionenSetzen(tuer, [{ stk: 2, aussen: '30', innen: '35' }, { stk: 1, aussen: '40', innen: '45' }]);
const plan = E.europlan(p);
const zz = plan.zeilen.filter(z => z.tuer.id === tuer.id);
pruefe(zz.length === 2, 'zwei Zeilen für die Tür', zz.length);
pruefe(zz[0].stk === 2 && zz[1].stk === 1 && zz[0].laenge === '30/35' && zz[1].laenge === '40/45', 'Stückzahl und Länge je Zeile', J(zz.map(z => [z.stk, z.laenge])));
pruefe(zz[0].zylNr === zz[1].zylNr && zz[0].zylNr === M.zylinderNummer(p, tuer), 'beide Zeilen tragen dieselbe Zyl.Nr. (gleichschließend)', zz.map(z => z.zylNr).join(','));
pruefe(J(zz[0].zellen) === J(zz[1].zellen), 'beide Zeilen haben dieselben Zeichen');
pruefe(zz[1].teil === true && zz[1].esl === null, 'die zweite Zeile ist Teil derselben Tür, ohne ESL');
pruefe(zz[0].produktcode !== zz[1].produktcode && /40\/45/.test(zz[1].produktcode), 'Type je Länge', zz.map(z => z.produktcode).join(' | '));
const kp = E.kreuzplan(p).zeilen.filter(z => z.tuer.id === tuer.id);
pruefe(kp.length === 2 && kp[0].stk + kp[1].stk === 3, 'auch die Schlüsselliste (EVVA-Kreuzplan) teilt die Zeile');
const blatt = E.evvaBlatt(p, {}, 'euro');
const zeilenMitTuer = Object.keys(blatt.zellen).filter(k => /^B\d+$/.test(k) && blatt.zellen[k].v === (tuer.nummer || '')).length;
pruefe(zeilenMitTuer === 2, 'im EVVA-Formular zwei Zeilen mit derselben Tür.Nr.', zeilenMitTuer);

console.log('\n== Bestellübersicht ==');
const b = E.bestellung(p);
const summePlan = p.tueren.reduce((s, x) => s + (x.brauchtZylinder === false ? 0 : Math.max(1, parseInt(x.anzahl, 10) || 1)), 0);
pruefe(b.summeZylinder === summePlan, 'Summe der Zylinder = Stückzahlen aller Türen mit Zylinder', b.summeZylinder + ' / ' + summePlan);
const g3035 = b.zylinder.filter(g => g.bauform === 'DZ' && g.aussen === '30' && g.innen === '35' && g.tueren.indexOf(tuer.nummer) !== -1)[0];
const g4045 = b.zylinder.filter(g => g.bauform === 'DZ' && g.aussen === '40' && g.innen === '45' && g.tueren.indexOf(tuer.nummer) !== -1)[0];
pruefe(g3035 && g4045 && g3035.stk >= 2 && g4045.stk >= 1, 'beide Längen der Tür stehen in ihrer Bestellzeile', J(b.zylinder.map(g => [g.stk, g.bauform, g.aussen, g.innen])));
const schluesselSumme = plan.spalten.reduce((s, sp) => s + (sp.menge || 0), 0) + plan.zeilen.reduce((s, z) => s + (!z.teil && !z.mitlaeufer && z.esl ? z.esl : 0), 0);
pruefe(b.summeSchluessel === schluesselSumme, 'Summe der Schlüssel = Menge der Spalten + Eigenschlüssel', b.summeSchluessel + ' / ' + schluesselSumme);
const sortiert = b.zylinder.every((g, i, l) => i === 0 || String(l[i - 1].system).localeCompare(String(g.system), 'de') <= 0);
pruefe(sortiert, 'nach System sortiert');
const ohneBauform = p.tueren.filter(x => x.brauchtZylinder !== false)[0];
const merkeBauform = ohneBauform.zylinderBauform; ohneBauform.zylinderBauform = '';
const b2 = E.bestellung(p);
pruefe(b2.luecken.some(l => l.tuer.id === ohneBauform.id) && b2.zylinder.some(g => g.unvollstaendig && g.tueren.indexOf(ohneBauform.nummer) !== -1), 'eine Tür ohne Bauform steht als Lücke und unvollständige Bestellzeile');
ohneBauform.zylinderBauform = merkeBauform;
const mappe = E.evvaMappe(p, {}, 'euro');
const best = mappe.blaetter.filter(x => x.name === 'Bestellung')[0];
pruefe(mappe.blaetter[0].name === 'Plan' && mappe.blaetter[1].name === 'Vorlagen' && !!best, 'EVVA-Mappe: Blatt „Bestellung“ nach Plan und Vorlagen', mappe.blaetter.map(x => x.name).join(','));
pruefe(best && Object.keys(best.zellen).some(k => best.zellen[k].v === 'Zylinder') && Object.keys(best.zellen).some(k => best.zellen[k].v === 'Schlüssel'), 'das Blatt nennt Zylinder und Schlüssel');

console.log('\n== Materialliste ==');
const ml = M.materialliste(p);
let zylMenge = 0, posMit4045 = false;
(ml.systeme || []).forEach(s => (s.positionen || []).forEach(x => { if (x.gruppe === 'Zylinder') { zylMenge += x.menge; if (/40\/45/.test(x.mass) && x.tueren.indexOf(tuer.nummer) !== -1) posMit4045 = true; } }));
pruefe(posMit4045, 'die zweite Länge erscheint als eigene Position in der Materialliste');
const mitBauform = p.tueren.reduce((s, x) => s + (x.brauchtZylinder === false || !x.zylinderBauform ? 0 : Math.max(1, parseInt(x.anzahl, 10) || 1)), 0);
pruefe(zylMenge === mitBauform, 'die Materialliste zählt alle Zylinder mit Bauform (die Bestellübersicht zusätzlich die ohne, als unvollständig)', zylMenge + ' / ' + mitBauform);

console.log('\n== Kundenfreigabe: Zylinder nur zum Lesen ==');
const daten = F.erstellen(p, { freigegebeneSchliessungen: [], rechte: { m: 0, g: 0, s: 0 } });
const zeileT = daten.t.filter(x => x[0] === tuer.id)[0];
pruefe(zeileT && /DZ 2× 30\/35 \+ 1× 40\/45/.test(zeileT[4]), 'die Freigabe trägt die Zylinderangabe der Tür', zeileT && zeileT[4]);
const ohneZyl = p.tueren.filter(x => x.brauchtZylinder === false)[0];
if (ohneZyl) pruefe(daten.t.filter(x => x[0] === ohneZyl.id)[0].length === 4, 'Tür ohne Zylinder: kein fünfter Eintrag');

console.log('\n== Einlesen fremder Daten ==');
const roh = baueTestprojekt();
roh.tueren[0].anzahl = 4;
roh.tueren[0].zylinderPositionen = [{ stk: 2, aussen: 31, innen: '36' }, { stk: 'x', aussen: {}, innen: '41' }, 'müll', null, [1]];
roh.tueren[1].zylinderPositionen = 'kein Array';
roh.tueren[2].zylinderPositionen = [{ stk: 1, aussen: '30', innen: '30' }];
const mig = M.migriere(roh);
pruefe(J(mig.tueren[0].zylinderPositionen) === J([{ stk: 2, aussen: '31', innen: '36' }, { stk: 1, aussen: '', innen: '41' }]), 'Positionen bereinigt: Zahlen zu Text, Unlesbares fällt weg', J(mig.tueren[0].zylinderPositionen));
pruefe(Array.isArray(mig.tueren[1].zylinderPositionen) && mig.tueren[1].zylinderPositionen.length === 0, 'kein Array wird zur leeren Liste');
pruefe(mig.tueren[2].zylinderPositionen.length === 0, 'eine einzelne Position ist keine Aufteilung');
pruefe(Array.isArray(M.neueTuer().zylinderPositionen), 'neue Türen haben die leere Liste');

console.log('\nErgebnis Zylinder (Modell): ' + ok + ' ok, ' + fehler + ' Fehler');
process.exit(fehler ? 1 : 0);
