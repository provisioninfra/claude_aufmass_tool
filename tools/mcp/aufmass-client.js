/* =============================================================================
 * aufmass-client.js — Zugriff auf die Schnittstelle des Aufmaß-Abgleichs
 *
 * Für Programme ohne Browser: ein Zugangsschlüssel (im Werkzeug unter
 * Einstellungen erzeugt) weist die Anfragen aus. Keine Abhängigkeiten,
 * Node 18 oder neuer (fetch ist eingebaut).
 *
 * Das Herzstück ist aendern(): lesen, ändern, mit der gelesenen Version
 * speichern. Hat in der Zwischenzeit jemand anderes gespeichert, antwortet
 * der Server mit 409 und seinem Stand; dann wird dreiseitig zusammengeführt
 * (dieselbe Logik wie im Werkzeug, zusammenfuehren.js) und erneut
 * gespeichert. Nur ein echter Konflikt - dieselbe Angabe, zwei verschiedene
 * neue Werte - bricht ab und nennt die Stellen.
 *
 * Änderungen über dieselbe Verbindung (ein MCP-Server) laufen je Aufmaß
 * nacheinander - parallele Werkzeugaufrufe vergeben so keine Türnummer
 * doppelt. Gespeichert wird der Serverstand mit genau den geänderten
 * Angaben: Felder, die diese Fassung nicht kennt (aus einem neueren
 * Werkzeug), bleiben erhalten.
 * ========================================================================== */
'use strict';
const path = require('path');
const fs = require('fs');

/* Im Paket liegen die Bausteine des Werkzeugs unter lib/, im Quellbaum unter src/js/. */
const LIB = fs.existsSync(path.join(__dirname, 'lib', 'model.js'))
  ? path.join(__dirname, 'lib')
  : path.join(__dirname, '..', '..', 'src', 'js');
const K = require(path.join(LIB, 'catalog.js'));
const M = require(path.join(LIB, 'model.js'));
const Z = require(path.join(LIB, 'zusammenfuehren.js'));

const WEG = '/wp-json/aufmass/v1';
const FASSUNG = '1.8.0';

class AufmassFehler extends Error {
  constructor(meldung, status, code, daten) { super(meldung); this.status = status || 0; this.code = code || ''; this.daten = daten || null; }
}

function ohneBilddaten(daten) {
  const kopie = JSON.parse(JSON.stringify(daten));
  (kopie.tueren || []).forEach(t => (t.fotos || []).forEach(f => { if (f) f.dataUrl = ''; }));
  return kopie;
}

const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const istObjekt = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/* Die Änderung (alt → neu, beide nach migriere) auf die Rohdaten des Servers
   legen: Unverändertes bleibt wie auf dem Server, unbekannte Felder bleiben,
   Listen mit Kennungen (Türen, Spalten …) werden Eintrag für Eintrag
   abgeglichen. */
function ueberlagern(roh, alt, neu) {
  if (gleich(alt, neu)) return roh === undefined ? neu : roh;
  if (istObjekt(roh) && istObjekt(alt) && istObjekt(neu)) {
    const aus = {};
    Object.keys(roh).forEach(k => { if (!(k in alt)) aus[k] = roh[k]; });
    Object.keys(neu).forEach(k => { aus[k] = (k in alt) ? ueberlagern(roh[k], alt[k], neu[k]) : neu[k]; });
    return aus;
  }
  if (Array.isArray(roh) && Array.isArray(alt) && Array.isArray(neu) && neu.every(x => istObjekt(x) && x.id)) {
    const nachId = (l) => { const m = new Map(); l.forEach(x => { if (istObjekt(x) && x.id) m.set(x.id, x); }); return m; };
    const r = nachId(roh), a = nachId(alt);
    return neu.map(x => (r.has(x.id) && a.has(x.id)) ? ueberlagern(r.get(x.id), a.get(x.id), x) : x);
  }
  return neu;
}

/* Schreibvorgänge je Aufmaß nacheinander - parallele Werkzeugaufrufe würden
   sonst dieselbe nächste Türnummer oder dasselbe Kürzel vergeben. */
function nacheinander(warteschlangen, schluessel, aufgabe) {
  const vorher = warteschlangen.get(schluessel) || Promise.resolve();
  const lauf = vorher.then(aufgabe, aufgabe);
  const ende = lauf.then(() => {}, () => {});
  warteschlangen.set(schluessel, ende);
  ende.then(() => { if (warteschlangen.get(schluessel) === ende) warteschlangen.delete(schluessel); });
  return lauf;
}

function verbinden(optionen) {
  optionen = optionen || {};
  const basis = String(optionen.url || process.env.AUFMASS_URL || '').trim().replace(/\/+$/, '');
  const schluessel = String(optionen.schluessel || process.env.AUFMASS_SCHLUESSEL || '').trim();
  if (!/^https?:\/\/[^/\s]+/.test(basis)) {
    throw new AufmassFehler('AUFMASS_URL fehlt oder ist keine Adresse - erwartet wird die Adresse der WordPress-Website, z. B. https://www.provision-infra.de');
  }
  /* Der Schlüssel geht nur verschlüsselt über das Netz; http nur zum eigenen Rechner. */
  if (/^http:/i.test(basis) && !/^http:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/i.test(basis)) {
    throw new AufmassFehler('AUFMASS_URL muss mit https:// beginnen - über http würde der Zugangsschlüssel unverschlüsselt übertragen.');
  }
  if (!/^aufm_[0-9a-f]{16}_[A-Za-z0-9_-]{40,64}$/.test(schluessel)) {
    throw new AufmassFehler('AUFMASS_SCHLUESSEL fehlt oder hat nicht die Form aufm_… - der Schlüssel wird im Werkzeug unter Einstellungen erzeugt.');
  }
  const zeitgrenze = optionen.zeit || 60000;
  const warteschlangen = new Map();

  async function anfrage(weg, o) {
    o = o || {};
    const kopf = { Authorization: 'Bearer ' + schluessel, 'X-Aufmass-Schluessel': schluessel, Accept: 'application/json' };
    if (o.json !== undefined) kopf['Content-Type'] = 'application/json';
    let antwort;
    try {
      antwort = await fetch(basis + WEG + weg, {
        method: o.methode || 'GET', headers: kopf,
        body: o.json !== undefined ? JSON.stringify(o.json) : o.koerper,
        signal: AbortSignal.timeout(o.zeit || zeitgrenze), redirect: 'manual'
      });
    } catch (f) {
      throw new AufmassFehler('Der Server ' + basis + ' ist nicht erreichbar: ' + (f && f.message ? f.message : f), 0, 'netz');
    }
    if (antwort.status >= 300 && antwort.status < 400) {
      let ziel = '';
      try { ziel = new URL(antwort.headers.get('location') || '', basis).origin; } catch (e) { ziel = ''; }
      throw new AufmassFehler('Der Server leitet weiter' + (ziel ? ' nach ' + ziel : '') + '. Der Schlüssel wird nicht mitgeschickt - bitte AUFMASS_URL auf die Adresse setzen, unter der die Website antwortet' + (ziel ? ' (' + ziel + ')' : '') + '.', antwort.status, 'weiterleitung');
    }
    if (o.roh) {
      if (!antwort.ok) throw new AufmassFehler('Der Server antwortete mit ' + antwort.status + '.', antwort.status);
      return Buffer.from(await antwort.arrayBuffer());
    }
    const text = await antwort.text();
    let d = null;
    try { d = text ? JSON.parse(text) : null; } catch (e) { d = null; }
    if (!antwort.ok) {
      const meldung = (d && d.message) || ('Der Server antwortete mit ' + antwort.status + (text && !d ? ' - keine JSON-Antwort. Stimmt AUFMASS_URL (WordPress-Adresse ohne /aufmasstool)?' : '.'));
      throw new AufmassFehler(meldung, antwort.status, d && d.code, d && d.data);
    }
    return d;
  }

  /* --- Lesen --------------------------------------------------------- */
  const ich = () => anfrage('/ich');
  const projekte = async () => { const d = await anfrage('/projekte'); return (d && d.projekte) || []; };
  const projekt = (id) => anfrage('/projekte/' + encodeURIComponent(id));
  const fotoBytes = (id) => anfrage('/fotos/' + encodeURIComponent(id), { roh: true });

  /* Bilddaten nachladen - für PDFs mit Fotos. Fehlende Bilder werden übersprungen. */
  async function fotosLaden(daten) {
    for (const t of (daten.tueren || [])) {
      for (const f of (t.fotos || [])) {
        if (!f || !f.id || f.dataUrl) continue;
        try { f.dataUrl = 'data:image/jpeg;base64,' + (await fotoBytes(f.id)).toString('base64'); } catch (e) { /* ohne Bild weiter */ }
      }
    }
    return daten;
  }

  /* --- Schreiben ----------------------------------------------------- */
  const speichern = (id, daten, basisVersion) =>
    anfrage('/projekte/' + encodeURIComponent(id), { methode: 'PUT', json: { daten: ohneBilddaten(daten), basisVersion: basisVersion || 0 } });

  async function anlegen(vorgabe) {
    const p = M.migriere(Object.assign(M.neuesProjekt((vorgabe && (vorgabe.kunde || vorgabe.name)) || 'Neues Aufmaß'), vorgabe || {}));
    const antwort = await speichern(p.id, p, 0);
    return { id: p.id, antwort };
  }

  /**
   * Lesen, ändern, speichern - mit Zusammenführung bei 409.
   * fn(daten, voll) darf die Daten an Ort und Stelle ändern (auch asynchron)
   * und gibt ein Ergebnis zurück, das durchgereicht wird. Ein gelöschtes
   * Aufmaß wird nicht geändert (es käme sonst still zurück), außer
   * optionen.wiederherstellen ist gesetzt.
   */
  function aendern(id, fn, optionen) {
    const wiederherstellen = !!(optionen && optionen.wiederherstellen);
    const kopie = (x) => JSON.parse(JSON.stringify(x));
    const geloescht = () => new AufmassFehler('Das Aufmaß ' + id + ' wurde gelöscht und wird deshalb nicht geändert (eine Änderung würde es still zurückholen).', 409, 'geloescht');
    return nacheinander(warteschlangen, id, async () => {
      const voll = await projekt(id);
      if (!voll || !voll.daten) throw new AufmassFehler('Das Aufmaß ' + id + ' gibt es nicht.', 404, 'unbekannt');
      if (voll.geloescht && !wiederherstellen) throw geloescht();
      /* Alle Stände gleich eingelesen (migriere), damit eine Zahl 3 gegen
         den Text "3" nicht als Änderung zählt; gespeichert wird aber auf
         den Rohdaten des Servers (ueberlagern). */
      let roh = kopie(voll.daten);
      let rohEingelesen = M.migriere(kopie(voll.daten));
      let ausgang = M.migriere(kopie(voll.daten));
      let meins = M.migriere(kopie(voll.daten));
      meins.id = id;
      const ergebnis = await fn(meins, voll);
      let version = voll.version;
      for (let versuch = 0; ; versuch++) {
        try {
          const antwort = await speichern(id, ueberlagern(roh, rohEingelesen, meins), version);
          return { antwort, ergebnis, version: antwort && antwort.version };
        } catch (f) {
          const server = f && f.daten && f.daten.server;
          if (f.status !== 409 || !server || !server.daten || versuch >= 3) throw f;
          if (server.geloescht && !wiederherstellen) throw geloescht();
          const serverEingelesen = M.migriere(kopie(server.daten));
          const e = Z.projekte(ausgang, meins, serverEingelesen);
          if (e.konflikte.length) {
            const stellen = e.konflikte.slice(0, 8).map(k => k.gegenstand + ' / ' + k.feldName).join('; ');
            throw new AufmassFehler('Konflikt: Dieselben Angaben wurden inzwischen von anderer Stelle geändert (' + stellen + '). Bitte das Aufmaß neu lesen und die Änderung erneut vornehmen.', 409, 'konflikt', { konflikte: e.konflikte });
          }
          meins = e.ergebnis; meins.id = id;
          ausgang = serverEingelesen;
          roh = kopie(server.daten);
          rohEingelesen = M.migriere(kopie(server.daten));
          version = server.version;
        }
      }
    });
  }

  /* --- Aufmaß-Dateien in Google Drive -------------------------------- */
  const driveWeg = (id) => '/projekte/' + encodeURIComponent(id) + '/drive';
  const drive = {
    /** Ist Google Drive auf dem Server eingerichtet, und steht die Verbindung? */
    einrichtung: () => anfrage('/drive'),
    /** Grunddateien, aus denen noch kein Aufmaß geworden ist. */
    grunddateien: async () => { const d = await anfrage('/drive/grunddateien'); return (d && d.grunddateien) || []; },
    /** Ein neues Kundenprojekt anmelden. Mit derselben kennung gefahrlos wiederholbar. */
    grunddateiAnlegen: (angaben) => anfrage('/drive/grunddateien', { methode: 'POST', json: angaben || {} }),
    grunddatei: (id) => anfrage('/drive/grunddateien/' + encodeURIComponent(id)),
    /** Was ist zu einer Projektnummer schon bekannt? { bekannt, status, aufmass, verknuepft, … } */
    nachKennung: (kennung) => anfrage('/drive/grunddateien?kennung=' + encodeURIComponent(kennung)),
    grunddateiVerwerfen: (id) => anfrage('/drive/grunddateien/' + encodeURIComponent(id), { methode: 'DELETE' }),
    /** Die Kopie eines Aufmaßes in seinem Drive-Ordner. */
    stand: (id) => anfrage(driveWeg(id)),
    verknuepfen: (id, ordner) => anfrage(driveWeg(id), { methode: 'PUT', json: { ordner: String(ordner || '') } }),
    ablegen: (id) => anfrage(driveWeg(id), { methode: 'POST', json: {} }),
    loesen: (id) => anfrage(driveWeg(id), { methode: 'DELETE' })
  };

  return { basis, anfrage, ich, projekte, projekt, fotoBytes, fotosLaden, speichern, anlegen, aendern, ohneBilddaten, drive };
}

module.exports = { verbinden, ohneBilddaten, ueberlagern, AufmassFehler, LIB, WEG, FASSUNG, Model: M, Katalog: K, Zusammenfuehren: Z };
