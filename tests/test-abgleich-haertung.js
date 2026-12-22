/* Abgleich unter widrigen Umständen.
 *
 * Die anderen Abgleich-Reihen prüfen den geraden Weg und das Zusammenführen.
 * Hier geht es um das, was im Alltag dazwischenkommt:
 *
 *   - ein Foto geht nach gelungenem Speichern nicht durch
 *   - ein einzelnes Aufmaß lässt sich nicht senden oder nicht holen
 *   - während des Holens wird hier gespeichert
 *   - das Aufmaß wurde drüben gelöscht
 *   - der Stand vom Server ist unvollständig oder trägt eine fremde Kennung
 *   - auf einem gemeinsamen Gerät meldet sich ein anderes Konto an
 *   - dasselbe Aufmaß ist in zwei Fenstern geöffnet
 *   - der Server antwortet nicht mehr
 *   - das Gerät wird beim Abmelden geleert
 *
 * Geprüft gegen den echten PHP-Serverteil (server/tests/mini-server.php);
 * die Störungen werden zwischen Gerät und Server eingeschoben. */
const path = require('path');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');
const { spawn } = require('child_process');

const W = path.join(__dirname, '..');
const HAFEN = 9100 + (process.pid % 300);
const BASIS = 'http://127.0.0.1:' + HAFEN;
const ARBEIT = fs.mkdtempSync(path.join(os.tmpdir(), 'aufmass-haertung-'));

let ok = 0, fehler = 0;
function p(b, t, i) { if (b) { ok++; } else { fehler++; console.log('  FEHL  ' + t + (i !== undefined ? '\n          -> ' + i : '')); } }

/* --- Google-Schlüssel und Ausweise (wie in test-abgleich.js) ------------ */
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
const CLIENT = '111222-pruef.apps.googleusercontent.com';
const DOMAENE = 'provision-infra.de';
function b64(roh) { return Buffer.from(roh).toString('base64url'); }
function ausweis(sub, name) {
  const kopf = b64(JSON.stringify({ alg: 'RS256', kid: 'test-1', typ: 'JWT' }));
  const inhalt = b64(JSON.stringify({
    iss: 'https://accounts.google.com', aud: CLIENT, sub: sub,
    email: sub + '@' + DOMAENE, email_verified: true, hd: DOMAENE, name: name,
    iat: Math.floor(Date.now() / 1000) - 10, exp: Math.floor(Date.now() / 1000) + 3600, nonce: Math.random().toString(36).slice(2)
  }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(kopf + '.' + inhalt), privateKey);
  return kopf + '.' + inhalt + '.' + sig.toString('base64url');
}
const OPT = path.join(ARBEIT, 'optionen.json');
fs.writeFileSync(OPT, JSON.stringify({
  aufmass_client_id: CLIENT,
  aufmass_domaene: DOMAENE,
  aufmass_google_schluessel_sicherung: { keys: [{ kty: 'RSA', kid: 'test-1', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }] }
}));

const kopie = x => (x === undefined || x === null) ? null : JSON.parse(JSON.stringify(x));

/* --- Ein Gerät ----------------------------------------------------------
 * speicher: gemeinsame Datenbank für zwei Fenster desselben Browsers.
 * haken.vor(methode, weg): vor der Anfrage - gibt eine Antwort zurück, die
 *   statt der des Servers gilt, oder 'netzfehler'.
 * haken.nach(methode, weg, antwort): nach der Antwort - kann sie ersetzen. */
function geraetBauen(name, opt) {
  opt = opt || {};
  const sp = opt.speicher || { projekte: {}, saetze: {}, fenster: [] };
  const kekse = {}, merker = {}, meldungen = [], haken = { vor: null, nach: null };
  let netz = true, beiAndererStelle = null, sandkasten;
  const anfragen = [];

  function anderenSagen(art, id) {
    sp.fenster.forEach(f => { if (f !== fenster && f.empfang) { f.wartet.push(Promise.resolve().then(() => f.empfang({ art, id }))); } });
  }
  const fenster = { empfang: null, wartet: [] };
  sp.fenster.push(fenster);

  const Store = {
    projektLaden: id => Promise.resolve(kopie(sp.projekte[id])),
    projektSpeichern: (pr, o) => {
      if (opt.speichernScheitert && o && o.vomAbgleich && opt.speichernScheitert(pr)) {
        return Promise.reject(new Error('DataError: Der Stand lässt sich hier nicht ablegen.'));
      }
      pr.geaendert = new Date().toISOString();
      sp.projekte[pr.id] = kopie(pr);
      anderenSagen('gespeichert', pr.id);
      return Promise.resolve(pr);
    },
    projektLoeschen: id => { delete sp.projekte[id]; anderenSagen('geloescht', id); return Promise.resolve(true); },
    alleProjekte: () => Promise.resolve(Object.values(sp.projekte).map(kopie)),
    abgleichLesen: id => Promise.resolve(kopie(sp.saetze[id])),
    abgleichSchreiben: s => { sp.saetze[s.id] = kopie(s); return Promise.resolve(s); },
    abgleichAlle: () => Promise.resolve(Object.values(sp.saetze).map(kopie)),
    abgleichLoeschen: id => { delete sp.saetze[id]; return Promise.resolve(true); },
    beiAndererStelle: fn => { beiAndererStelle = fn; fenster.empfang = d => (beiAndererStelle ? beiAndererStelle(d) : null); }
  };

  /* Wie der Browser: Bricht die Seite die Anfrage ab, endet auch das Warten. */
  function mitAbbruch(versprechen, signal) {
    if (!signal) { return versprechen; }
    return Promise.race([versprechen, new Promise((ja, nein) => {
      signal.addEventListener('abort', () => { const f = new Error('The operation was aborted.'); f.name = 'AbortError'; nein(f); });
    })]);
  }
  async function meinFetch(url, optionen) {
    optionen = optionen || {};
    const methode = optionen.method || 'GET';
    const weg = String(url).replace(BASIS + '/wp-json/aufmass/v1', '');
    anfragen.push(methode + ' ' + weg);
    if (!netz) { throw new TypeError('fetch failed'); }
    if (haken.vor) {
      const statt = await mitAbbruch(Promise.resolve(haken.vor(methode, weg, optionen)), optionen.signal);
      if (statt === 'netzfehler') { throw new TypeError('fetch failed'); }
      if (statt) { return statt; }
    }
    const kopf = Object.assign({}, optionen.headers || {});
    const keks = Object.entries(kekse).map(([k, v]) => k + '=' + v).join('; ');
    if (keks) { kopf['Cookie'] = keks; }
    let antwort = await fetch(url, { method: methode, headers: kopf, body: optionen.body, signal: optionen.signal });
    (antwort.headers.getSetCookie ? antwort.headers.getSetCookie() : []).forEach(z => {
      const erstes = z.split(';')[0], i = erstes.indexOf('=');
      if (i > 0) {
        const n = erstes.slice(0, i), w = erstes.slice(i + 1);
        if (w === '' || /expires=Thu, 01 Jan 1970/i.test(z)) { delete kekse[n]; } else { kekse[n] = w; }
      }
    });
    if (haken.nach) {
      const statt = await haken.nach(methode, weg, antwort);
      if (statt) { antwort = statt; }
    }
    return antwort;
  }

  class FileReaderErsatz {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(ab => {
        this.result = 'data:' + (blob.type || 'image/jpeg') + ';base64,' + Buffer.from(ab).toString('base64');
        if (this.onload) { this.onload(); }
      }).catch(e => { if (this.onerror) { this.onerror(e); } });
    }
  }

  const AppKern = {
    Zustand: { projekt: null, ungesichert: false, speichertGerade: false, ansicht: 'tueren' },
    toast: t => meldungen.push(String(t)),
    alsGeaendertMarkieren() { AppKern.Zustand.ungesichert = true; },
    alleDialogeSchliessen() {}
  };
  sandkasten = {
    Store, AppKern, App: { zeichnen() {} }, Verlauf: { beginnen() {}, beenden() {} },
    localStorage: {
      getItem: k => (k in merker ? merker[k] : null),
      setItem: (k, v) => { merker[k] = String(v); },
      removeItem: k => { delete merker[k]; }
    },
    console, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: meinFetch, AbortController, FileReader: FileReaderErsatz, Blob, Uint8Array, Promise, JSON, Math, Date, Error, RegExp,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    navigator: { get onLine() { return netz; } }, document: { hidden: false }, addEventListener: () => {},
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isFinite, String, Object, Array, Number, Boolean
  };
  sandkasten.globalThis = sandkasten;
  vm.createContext(sandkasten);
  ['catalog.js', 'model.js', 'zusammenfuehren.js', 'abgleich.js'].forEach(d =>
    vm.runInContext(fs.readFileSync(path.join(W, 'src/js', d), 'utf8'), sandkasten, { filename: d }));

  const G = {
    name, Store, sp, projekte: sp.projekte, saetze: sp.saetze, AppKern, meldungen, haken, anfragen, merker,
    A: sandkasten.Abgleich, M: sandkasten.Model,
    netzAus: () => { netz = false; }, netzAn: () => { netz = true; },
    /* Ein Aufmaß in die Datenbank schreiben und dem Abgleich melden - wie Store.projektSpeichern */
    async sichern(pr) { await Store.projektSpeichern(pr); await G.A.projektGeaendert(pr); },
    async oeffnen(id) { AppKern.Zustand.projekt = await Store.projektLaden(id); AppKern.Zustand.ungesichert = false; AppKern.Zustand.ansicht = 'tueren'; return AppKern.Zustand.projekt; },
    offen: () => AppKern.Zustand.projekt,
    /* Wie App.speichern: den Arbeitsspeicher in die Datenbank */
    async speichern() { const pr = AppKern.Zustand.projekt; await Store.projektSpeichern(pr); await G.A.projektGeaendert(pr); AppKern.Zustand.ungesichert = false; },
    /* Abwarten, bis die Nachricht eines anderen Fensters verarbeitet ist */
    async fensterRuhe() { while (fenster.wartet.length) { await fenster.wartet.shift(); } await new Promise(r => setTimeout(r, 5)); },
    async anmelden(sub, anzeigename) { await G.A.einrichten({ basisUrl: BASIS }); await G.A.anmelden(ausweis(sub, anzeigename)); }
  };
  return G;
}

const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(300, 7), Buffer.from([0xFF, 0xD9])]);
const BILD = 'data:image/jpeg;base64,' + JPEG.toString('base64');
function antwortJson(status, inhalt) {
  return new Response(JSON.stringify(inhalt), { status, headers: { 'Content-Type': 'application/json' } });
}
function projektBauen(G, kunde, tueren) {
  const pr = G.M.neuesProjekt(kunde);
  pr.kunde = kunde;
  (tueren || ['Eingang']).forEach((b, i) => pr.tueren.push(G.M.neueTuer({ nummer: String(i + 1).padStart(3, '0'), bezeichnung: b })));
  return pr;
}
const bez = pr => ((pr && pr.tueren) || []).map(t => t.bezeichnung).join(', ');

(async () => {
  const server = spawn('php', ['-S', '127.0.0.1:' + HAFEN, '-t', W, path.join(W, 'server/tests/mini-server.php')], {
    env: Object.assign({}, process.env, {
      AUFMASS_TEST_DB: path.join(ARBEIT, 'daten.sqlite'),
      AUFMASS_TEST_OPT: OPT,
      AUFMASS_TEST_UPLOADS: path.join(ARBEIT, 'uploads')
    }),
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let serverFehler = '';
  server.stderr.on('data', d => { const t = String(d); if (/Fatal|Parse error|Warning/.test(t)) { serverFehler += t; } });
  for (let i = 0; i < 60; i++) {
    try { const a = await fetch(BASIS + '/wp-json/aufmass/v1/start'); if (a.ok) { break; } } catch (e) {}
    await new Promise(r => setTimeout(r, 150));
  }

  try {
    const A = geraetBauen('iPad Weber'), B = geraetBauen('Büro Kraus');
    await A.anmelden('u-weber', 'M. Weber');
    await B.anmelden('u-kraus', 'J. Kraus');
    p(A.A.zustand().angemeldet && B.A.zustand().angemeldet, 'beide Geräte sind angemeldet');
    /* Was auf dem Server liegt, sagt ein drittes Gerät, das nur liest */
    const L = geraetBauen('Lesegerät');
    await L.anmelden('u-leser', 'L. Leser');
    const aufServer = async id => { await L.A.jetzt(); return L.Store.projektLaden(id); };

    /* ------------------------------------------------------------------ */
    console.log('\n== Ein Foto geht nach gelungenem Speichern nicht durch ==');
    {
      const pr = projektBauen(A, 'Foto-Prüfung');
      pr.tueren[0].fotos.push({ id: 'foto-a1', beschriftung: 'außen', dataUrl: BILD, erstellt: new Date().toISOString() });
      await A.sichern(pr);
      let fotoVersuche = 0;
      A.haken.vor = (m, weg) => {
        if (m === 'PUT' && /^\/fotos\/foto-a1\?/.test(weg)) { fotoVersuche++; if (fotoVersuche === 1) { return antwortJson(500, { code: 'platte', message: 'Platte voll' }); } }
        return null;
      };
      A.anfragen.length = 0;
      await A.A.jetzt();
      const satz1 = kopie(A.saetze[pr.id]);
      p(satz1 && satz1.version === 1, 'das Aufmaß selbst ist drüben, der Satz kennt die neue Version', JSON.stringify(satz1 && satz1.version));
      p(satz1 && satz1.schmutzig === true && satz1.nurFotos === true, 'es bleibt vorgemerkt - nur noch für die Fotos', JSON.stringify(satz1 && { s: satz1.schmutzig, f: satz1.nurFotos }));
      p(A.A.zustand().offen === 1, 'die Anzeige sagt: eines wartet', A.A.zustand().offen);
      p(/Foto-Prüfung/.test(A.A.zustand().letzterFehler), 'die Meldung nennt das Aufmaß', A.A.zustand().letzterFehler);
      await A.A.jetzt();
      const puts = A.anfragen.filter(x => x === 'PUT /projekte/' + pr.id).length;
      p(fotoVersuche === 2, 'der nächste Durchgang versucht das Foto erneut', fotoVersuche);
      p(puts === 1, 'ohne das Aufmaß ein zweites Mal zu speichern', puts + ' Speicherungen');
      p(A.saetze[pr.id].schmutzig === false && !A.saetze[pr.id].nurFotos && A.A.zustand().offen === 0, 'danach ist nichts mehr offen', JSON.stringify(A.saetze[pr.id]));
      A.haken.vor = null;
      await B.A.jetzt();
      const beiB = await B.Store.projektLaden(pr.id);
      p(beiB && beiB.tueren[0].fotos[0] && /^data:image\/jpeg/.test(beiB.tueren[0].fotos[0].dataUrl || ''), 'das andere Gerät bekommt das Foto mit Bild', beiB && JSON.stringify(beiB.tueren[0].fotos).slice(0, 90));

      /* Fremde Arbeit, während das Foto aussteht: Der Vermerk bleibt */
      const q = projektBauen(A, 'Foto wartet, Kollege ändert');
      q.tueren[0].fotos.push({ id: 'foto-a2', beschriftung: '', dataUrl: BILD, erstellt: new Date().toISOString() });
      await A.sichern(q);
      A.haken.vor = (m, weg) => (m === 'PUT' && /^\/fotos\/foto-a2\?/.test(weg)) ? antwortJson(503, { message: 'gerade nicht' }) : null;
      await A.A.jetzt();
      await A.A.zustaendigeSetzen(q.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      const qb = await B.Store.projektLaden(q.id);
      qb.ort = 'Hamburg';
      await B.sichern(qb); await B.A.jetzt();
      await A.A.jetzt();
      const qa = await A.Store.projektLaden(q.id);
      p(qa.ort === 'Hamburg', 'die Änderung des Kollegen kommt trotzdem an', qa.ort);
      p(A.saetze[q.id].schmutzig === true && A.saetze[q.id].nurFotos === true, 'und das Foto bleibt vorgemerkt', JSON.stringify({ s: A.saetze[q.id].schmutzig, f: A.saetze[q.id].nurFotos }));
      p(qa.tueren[0].fotos[0].dataUrl === BILD, 'das Bild liegt weiter auf dem Gerät');
      A.haken.vor = null;
      await A.A.jetzt();
      p(A.saetze[q.id].schmutzig === false, 'mit dem nächsten Durchgang geht es hinaus', JSON.stringify(A.saetze[q.id].schmutzig));
      /* (Das Gerät des Kollegen hat das Foto schon dreimal vergeblich geholt und
         versucht es erst nach einer Minute wieder - deshalb fragt hier ein drittes.) */
      const qs = await aufServer(q.id);
      p(/^data:image/.test((qs.tueren[0].fotos[0] || {}).dataUrl || ''), 'und liegt dann auf dem Server - ein weiteres Gerät bekommt es mit Bild', JSON.stringify(qs.tueren[0].fotos).slice(0, 120));
    }

    console.log('\n== Der Server lehnt ein Foto ab ==');
    {
      const pr = projektBauen(A, 'Foto abgelehnt');
      pr.tueren[0].fotos.push({ id: 'foto-zu-gross', beschriftung: '', dataUrl: BILD, erstellt: new Date().toISOString() });
      await A.sichern(pr);
      let versuche = 0;
      A.haken.vor = (m, weg) => (m === 'PUT' && /^\/fotos\/foto-zu-gross\?/.test(weg)) ? (versuche++, antwortJson(413, { code: 'zu_gross', message: 'Das Foto ist zu groß.' })) : null;
      A.meldungen.length = 0;
      await A.A.jetzt(); await A.A.jetzt(); await A.A.jetzt();
      p(versuche === 1, 'es wird nicht endlos erneut versucht', versuche);
      p(A.saetze[pr.id].schmutzig === false, 'das Aufmaß gilt als gesendet');
      const m = A.meldungen.filter(t => /nicht angenommen/.test(t));
      p(m.length === 1, 'aber es wird gesagt - genau einmal', JSON.stringify(A.meldungen));
      p(m[0] && /zu groß/.test(m[0]), 'mit dem Grund des Servers', m[0]);
      A.haken.vor = null;
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Ein Aufmaß lässt sich nicht senden - die anderen schon ==');
    {
      const eins = projektBauen(A, 'Stau eins'), zwei = projektBauen(A, 'Stau zwei kaputt'), drei = projektBauen(A, 'Stau drei');
      await A.sichern(eins); await A.sichern(zwei); await A.sichern(drei);
      A.haken.vor = (m, weg) => (m === 'PUT' && weg === '/projekte/' + zwei.id) ? antwortJson(413, { code: 'zu_gross', message: 'Dieses Aufmaß ist zu umfangreich.' }) : null;
      await A.A.jetzt();
      p(A.saetze[eins.id].schmutzig === false && A.saetze[drei.id].schmutzig === false, 'die beiden anderen sind gesendet',
        JSON.stringify([A.saetze[eins.id].schmutzig, A.saetze[drei.id].schmutzig]));
      p(!!(await aufServer(eins.id)) && !!(await aufServer(drei.id)), 'und liegen auf dem Server');
      p(A.saetze[zwei.id].schmutzig === true && A.A.zustand().offen === 1, 'das eine bleibt vorgemerkt', A.A.zustand().offen);
      p(/Stau zwei kaputt/.test(A.A.zustand().letzterFehler) && /zu umfangreich/.test(A.A.zustand().letzterFehler), 'die Meldung nennt es beim Namen', A.A.zustand().letzterFehler);
      p(/zu umfangreich/.test(A.saetze[zwei.id].fehler || ''), 'der Grund steht am Satz', A.saetze[zwei.id].fehler);
      p(A.A.zustand().erreichbar === true, 'die Verbindung gilt weiter als in Ordnung');
      A.haken.vor = null;
      await A.A.jetzt();
      p(A.saetze[zwei.id].schmutzig === false && !A.saetze[zwei.id].fehler, 'ist der Grund weg, geht es hinaus', JSON.stringify(A.saetze[zwei.id]));

      /* Ohne Netz wird nicht jedes einzeln versucht */
      const vier = projektBauen(A, 'Stau vier'), fuenf = projektBauen(A, 'Stau fünf');
      await A.sichern(vier); await A.sichern(fuenf);
      let putVersuche = 0;
      A.haken.vor = (m, weg) => { if (m === 'PUT') { putVersuche++; return 'netzfehler'; } return null; };
      await A.A.jetzt();
      p(putVersuche === 1, 'fällt das Netz aus, endet der Durchgang beim ersten', putVersuche);
      A.haken.vor = null;
      await A.A.jetzt();
      p(A.A.zustand().offen === 0, 'und holt beim nächsten alles nach', A.A.zustand().offen);
    }

    console.log('\n== Ein Aufmaß lässt sich hier nicht ablegen - gesendet wird trotzdem ==');
    {
      const fremd = projektBauen(B, 'Nicht ablegbar');
      await B.sichern(fremd); await B.A.jetzt();
      const C = geraetBauen('Tablet Lager', { speichernScheitert: pr => pr.id === fremd.id });
      await C.anmelden('u-lager', 'L. Lager');
      const eigenes = projektBauen(C, 'Eigenes vom Lager');
      await C.sichern(eigenes);
      await C.A.jetzt();
      p(C.saetze[eigenes.id] && C.saetze[eigenes.id].schmutzig === false, 'das eigene Aufmaß ging trotzdem hinaus', JSON.stringify(C.saetze[eigenes.id]));
      p(!!(await aufServer(eigenes.id)), 'und liegt auf dem Server');
      p(C.A.zustand().erreichbar === true, 'das Gerät hält sich nicht für offline', String(C.A.zustand().erreichbar));
      p(/nicht ablegen/.test(C.A.zustand().letzterFehler), 'der Fehler wird gezeigt', C.A.zustand().letzterFehler);
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Während des Holens wird hier gespeichert ==');
    {
      const pr = projektBauen(A, 'Wettlauf');
      await A.sichern(pr); await A.A.jetzt();
      await A.A.zustaendigeSetzen(pr.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      const pb = await B.Store.projektLaden(pr.id);
      pb.ort = 'Hamburg';
      await B.sichern(pb); await B.A.jetzt();
      /* A holt - und genau während der Anfrage wird auf A eine Tür gesichert */
      let einmal = false;
      A.haken.nach = async (m, weg) => {
        if (m === 'GET' && weg === '/projekte/' + pr.id && !einmal) {
          einmal = true;
          const hier = await A.Store.projektLaden(pr.id);
          hier.tueren.push(A.M.neueTuer({ nummer: '002', bezeichnung: 'NEUE TÜR von A' }));
          await A.sichern(hier);
        }
        return null;
      };
      await A.A.jetzt();
      A.haken.nach = null;
      await A.A.jetzt();
      const pa = await A.Store.projektLaden(pr.id);
      p(einmal, 'die Störung hat stattgefunden');
      p(/NEUE TÜR von A/.test(bez(pa)), 'die eben gesicherte Tür ist noch da', bez(pa));
      p(pa.ort === 'Hamburg', 'und die Änderung des Kollegen ist übernommen', pa.ort);
      const s = await aufServer(pr.id);
      p(/NEUE TÜR von A/.test(bez(s)) && s.ort === 'Hamburg', 'der Server hat beides', bez(s) + ' | ' + s.ort);
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Drüben gelöscht ==');
    {
      /* a) hier liegt nichts Eigenes: Es bleibt gelöscht, auch im geöffneten Zustand */
      const pr = projektBauen(A, 'Wird gelöscht');
      await A.sichern(pr); await A.A.jetzt();
      await A.A.zustaendigeSetzen(pr.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      await B.oeffnen(pr.id);
      await A.Store.projektLoeschen(pr.id); await A.A.projektGeloescht(pr.id);
      B.meldungen.length = 0;
      await B.A.jetzt();
      p(!(await B.Store.projektLaden(pr.id)), 'das Aufmaß ist auch hier weg');
      p(B.offen() === null && B.AppKern.Zustand.ansicht === 'projekte', 'das geöffnete Aufmaß wurde geschlossen', B.AppKern.Zustand.ansicht);
      p(B.meldungen.some(t => /Wird gelöscht/.test(t) && /gelöscht und hier geschlossen/.test(t)), 'und es wird gesagt', JSON.stringify(B.meldungen));

      /* b) nur „angefasst“, nichts geändert: ebenfalls gelöscht, ohne es zurückzuholen */
      const q = projektBauen(A, 'Nur angefasst');
      await A.sichern(q); await A.A.jetzt();
      await A.A.zustaendigeSetzen(q.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      B.netzAus();
      await B.sichern(await B.Store.projektLaden(q.id));   /* gespeichert, aber ohne Änderung */
      await A.Store.projektLoeschen(q.id); await A.A.projektGeloescht(q.id);
      B.netzAn(); B.meldungen.length = 0;
      await B.A.jetzt(); await B.A.jetzt();
      p(!(await B.Store.projektLaden(q.id)) && !B.saetze[q.id], 'ohne echte eigene Arbeit bleibt es gelöscht', JSON.stringify(B.saetze[q.id] || null));
      p(!B.meldungen.some(t => /wiederhergestellt/.test(t)), 'niemand behauptet, es werde wiederhergestellt', JSON.stringify(B.meldungen));
      L.haken.nach = null;
      await L.A.jetzt();
      p(!(await L.Store.projektLaden(q.id)), 'auf dem Server bleibt es im Papierkorb');

      /* c) hier liegt ungesendete Arbeit: wiederherstellen - und es sagen */
      const r = projektBauen(A, 'Gelöscht trotz Arbeit');
      await A.sichern(r); await A.A.jetzt();
      await A.A.zustaendigeSetzen(r.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      B.netzAus();
      const rb = await B.Store.projektLaden(r.id);
      rb.tueren.push(B.M.neueTuer({ nummer: '002', bezeichnung: 'Arbeit vor Ort' }));
      await B.sichern(rb);
      await A.Store.projektLoeschen(r.id); await A.A.projektGeloescht(r.id);
      B.netzAn(); B.meldungen.length = 0;
      await B.A.jetzt(); await B.A.jetzt(); await B.A.jetzt();
      const rb2 = await B.Store.projektLaden(r.id);
      p(rb2 && /Arbeit vor Ort/.test(bez(rb2)), 'die Arbeit vor Ort ist nicht verloren', bez(rb2));
      const rs = await aufServer(r.id);
      p(rs && /Arbeit vor Ort/.test(bez(rs)), 'das Aufmaß ist auf dem Server wiederhergestellt', bez(rs));
      const hinweise = B.meldungen.filter(t => /Gelöscht trotz Arbeit/.test(t) && /wiederhergestellt/.test(t));
      p(hinweise.length === 1, 'und das wird gesagt - einmal', JSON.stringify(B.meldungen));
      await A.A.jetzt();
      p(!!(await A.Store.projektLaden(r.id)), 'es kommt auch beim Löschenden wieder an');
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Der Stand vom Server ist unvollständig oder trägt eine fremde Kennung ==');
    {
      const wichtig = projektBauen(A, 'Wichtiges Aufmaß', ['Eingang', 'Büro', 'Lager']);
      await A.sichern(wichtig); await A.A.jetzt();
      const fremd = projektBauen(B, 'Fremdes Aufmaß', ['Tor']);
      await B.sichern(fremd); await B.A.jetzt();
      /* Der Server liefert das fremde Aufmaß mit der Kennung des wichtigen im Inhalt */
      A.haken.nach = async (m, weg, antwort) => {
        if (m !== 'GET' || weg !== '/projekte/' + fremd.id) { return null; }
        const d = await antwort.json();
        d.daten.id = wichtig.id;
        return antwortJson(200, d);
      };
      await A.A.jetzt();
      A.haken.nach = null;
      const w = await A.Store.projektLaden(wichtig.id), f = await A.Store.projektLaden(fremd.id);
      p(w && w.kunde === 'Wichtiges Aufmaß' && w.tueren.length === 3, 'das eigene Aufmaß ist unberührt', w && (w.kunde + ' / ' + w.tueren.length));
      p(f && f.kunde === 'Fremdes Aufmaß' && f.id === fremd.id, 'das fremde liegt unter der Kennung, unter der gefragt wurde', f && (f.kunde + ' / ' + f.id));
      p(A.saetze[wichtig.id].schmutzig === false, 'und nichts ist zum Senden vorgemerkt');
      const aufS = await aufServer(wichtig.id);
      p(aufS && aufS.kunde === 'Wichtiges Aufmaß', 'auf dem Server steht weiter das richtige', aufS && aufS.kunde);

      /* Ein leerer Stand: nicht übernehmen, den vollständigen von hier zurückschreiben */
      await A.A.zustaendigeSetzen(wichtig.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      const wb = await B.Store.projektLaden(wichtig.id);
      wb.bemerkung = 'Änderung, damit A neu holt';
      await B.sichern(wb); await B.A.jetzt();
      await A.oeffnen(wichtig.id);
      A.meldungen.length = 0;
      for (const leer of [{}, [], null, { kunde: 'ohne Türen' }]) {
        A.A._intern.markeSetzen('');
        A.haken.nach = async (m, weg, antwort) => {
          if (m !== 'GET' || weg !== '/projekte/' + wichtig.id) { return null; }
          const d = await antwort.json();
          d.daten = leer;
          return antwortJson(200, d);
        };
        await A.A.jetzt();
        const jetztDa = await A.Store.projektLaden(wichtig.id);
        p(jetztDa && jetztDa.tueren.length === 3 && jetztDa.kunde === 'Wichtiges Aufmaß', 'Serverstand ' + JSON.stringify(leer) + ': hier bleibt alles erhalten', jetztDa && (jetztDa.kunde + ' / ' + jetztDa.tueren.length));
        p(A.offen() && A.offen().tueren.length === 3, '… auch im geöffneten Aufmaß', A.offen() && A.offen().tueren.length);
      }
      A.haken.nach = null;
      p(A.meldungen.filter(t => /unvollständig/.test(t)).length === 1, 'es wird gesagt - einmal', JSON.stringify(A.meldungen));
      await A.A.jetzt();
      const danach = await aufServer(wichtig.id);
      p(danach && danach.tueren.length === 3, 'der vollständige Stand steht (wieder) auf dem Server', danach && danach.tueren.length);
      A.AppKern.Zustand.projekt = null;

      /* Ein unvollständiges Aufmaß, das es hier noch nicht gibt, wird nicht angelegt */
      const neuB = projektBauen(B, 'Kommt kaputt an');
      await B.sichern(neuB); await B.A.jetzt();
      A.haken.nach = async (m, weg, antwort) => {
        if (m !== 'GET' || weg !== '/projekte/' + neuB.id) { return null; }
        const d = await antwort.json(); d.daten = { kunde: 'halb' };
        return antwortJson(200, d);
      };
      const eigen = projektBauen(A, 'Eigenes daneben');
      await A.sichern(eigen);
      await A.A.jetzt();
      A.haken.nach = null;
      p(!(await A.Store.projektLaden(neuB.id)), 'ein halbes Aufmaß wird hier nicht angelegt');
      p(A.saetze[eigen.id].schmutzig === false, 'und hält das Senden der eigenen nicht auf');
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Zwei Geräte legen gleichzeitig eine Tür an ==');
    {
      const pr = projektBauen(A, 'Gleiche Nummer', ['Eingang']);
      await A.sichern(pr); await A.A.jetzt();
      await A.A.zustaendigeSetzen(pr.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      const pa = await A.Store.projektLaden(pr.id), pb = await B.Store.projektLaden(pr.id);
      pa.tueren.push(A.M.neueTuer({ nummer: '002', bezeichnung: 'Lager (A)' }));
      pb.tueren.push(B.M.neueTuer({ nummer: '002', bezeichnung: 'Büro (B)' }));
      await A.sichern(pa); await A.A.jetzt();
      B.meldungen.length = 0;
      await B.sichern(pb); await B.A.jetzt(); await B.A.jetzt();
      const erg = await B.Store.projektLaden(pr.id);
      p(erg.tueren.length === 3, 'beide Türen bleiben erhalten', bez(erg));
      p(B.meldungen.some(t => /Türnummer 002/.test(t) && /doppelt/.test(t)), 'die doppelte Nummer wird gemeldet', JSON.stringify(B.meldungen));
      B.meldungen.length = 0;
      const nochmal = await B.Store.projektLaden(pr.id);
      nochmal.bemerkung = 'weiter';
      await B.sichern(nochmal); await B.A.jetzt();
      p(!B.meldungen.some(t => /doppelt/.test(t)), 'aber nicht bei jedem Abgleich wieder', JSON.stringify(B.meldungen));
    }

    console.log('\n== Das Ergebnis einer Zusammenführung ist in sich stimmig ==');
    {
      const pr = projektBauen(A, 'Stimmig', ['Eingang', 'Büro']);
      const s = A.M.neueSchliessung ? A.M.neueSchliessung({ kuerzel: 'GHS', bezeichnung: 'General' }) : { id: 'sl-1', kuerzel: 'GHS', bezeichnung: 'General', personen: [] };
      pr.schliessungen.push(s);
      await A.sichern(pr); await A.A.jetzt();
      await A.A.zustaendigeSetzen(pr.id, ['u-weber', 'u-kraus']);
      await B.A.jetzt();
      const pa = await A.Store.projektLaden(pr.id), pb = await B.Store.projektLaden(pr.id);
      const weg = pa.tueren[1].id;
      pa.tueren = pa.tueren.filter(t => t.id !== weg);                 /* A löscht die Tür */
      pb.matrix[weg + '|' + s.id] = 'ja';                              /* B setzt dort ein Kreuz */
      await A.sichern(pa); await A.A.jetzt();
      await B.sichern(pb); await B.A.jetzt(); await B.A.jetzt();
      const erg = await aufServer(pr.id);
      const waisen = Object.keys(erg.matrix || {}).filter(k => !erg.tueren.some(t => t.id === k.split('|')[0]));
      p(B.A.zustand().konflikte.length > 0 || waisen.length === 0, 'kein Kreuz zu einer Tür, die es nicht mehr gibt', JSON.stringify(waisen));
      if (B.A.zustand().konflikte.length) { await B.A.konfliktAufloesen(pr.id, {}); await B.A.jetzt(); }
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Ein gemeinsames Gerät, zwei Konten ==');
    {
      const T = geraetBauen('Tablet Werkstatt');
      await T.anmelden('u-eins', 'Erika Eins');
      T.netzAus();
      const pr = projektBauen(T, 'Offline von Erika');
      await T.sichern(pr);
      await T.A.abmelden();
      T.netzAn(); T.meldungen.length = 0;
      await T.anmelden('u-zwei', 'Zoran Zwei');
      p(T.saetze[pr.id].schmutzig === true && !T.saetze[pr.id].version, 'das neue Aufmaß der Vorgängerin wurde nicht gesendet', JSON.stringify(T.saetze[pr.id]));
      p(!(await aufServer(pr.id)), 'auf dem Server liegt es nicht');
      const g = T.A.zustand().gehalten;
      p(g.length === 1 && g[0].id === pr.id && g[0].name === 'Erika Eins', 'das Gerät weiß, von wem es ist', JSON.stringify(g));
      p(T.meldungen.some(t => /Erika Eins/.test(t) && /nicht unter Ihrem Namen/.test(t)), 'und sagt es dem neuen Konto', JSON.stringify(T.meldungen));
      /* Eigene Arbeit des neuen Kontos geht normal hinaus */
      const eigen = projektBauen(T, 'Von Zoran');
      await T.sichern(eigen); await T.A.jetzt();
      p(T.saetze[eigen.id].schmutzig === false && T.saetze[pr.id].schmutzig === true, 'eigene Aufmaße des neuen Kontos gehen normal hinaus');

      /* Meldet sich die Urheberin wieder an, geht es unter ihrem Namen hinaus */
      await T.A.abmelden();
      await T.anmelden('u-eins', 'Erika Eins');
      p(T.A.zustand().gehalten.length === 0 && T.saetze[pr.id].schmutzig === false, 'nach ihrer Anmeldung ist es gesendet', JSON.stringify(T.saetze[pr.id]));
      const zust = await T.A.zustaendigeLesen(pr.id);
      p(JSON.stringify(zust).indexOf('u-eins') >= 0 && JSON.stringify(zust).indexOf('u-zwei') < 0, 'und sie ist zuständig - nicht der Kollege', JSON.stringify(zust));

      /* Ausdrücklich übernehmen */
      T.netzAus();
      const zweites = projektBauen(T, 'Noch eines von Erika');
      await T.sichern(zweites);
      await T.A.abmelden();
      T.netzAn();
      await T.anmelden('u-zwei', 'Zoran Zwei');
      p(T.A.zustand().gehalten.length === 1, 'wieder zurückgehalten', JSON.stringify(T.A.zustand().gehalten));
      await T.A.gehalteneFreigeben();
      p(T.A.zustand().gehalten.length === 0 && T.saetze[zweites.id].schmutzig === false, '„Unter meinem Namen senden“ schickt es hinaus', JSON.stringify(T.saetze[zweites.id]));
      const zust2 = await T.A.zustaendigeLesen(zweites.id);
      p(JSON.stringify(zust2).indexOf('u-zwei') >= 0, 'dann ist das neue Konto zuständig', JSON.stringify(zust2));

      /* Wer daran weiterarbeitet, übernimmt es */
      await T.A.abmelden();
      await T.anmelden('u-eins', 'Erika Eins');
      T.netzAus();
      const drittes = projektBauen(T, 'Drittes von Erika');
      await T.sichern(drittes);
      await T.A.abmelden();
      T.netzAn();
      await T.anmelden('u-zwei', 'Zoran Zwei');
      p(T.A.zustand().gehalten.length === 1, 'zurückgehalten', JSON.stringify(T.A.zustand().gehalten));
      const weiter = await T.Store.projektLaden(drittes.id);
      weiter.ort = 'Bremen';
      await T.sichern(weiter); await T.A.jetzt();
      p(T.A.zustand().gehalten.length === 0 && T.saetze[drittes.id].schmutzig === false, 'Weiterarbeiten gibt es frei', JSON.stringify(T.saetze[drittes.id]));

      /* Dasselbe Konto nach abgelaufener Sitzung: nichts wird gehalten */
      T.netzAus();
      const viertes = projektBauen(T, 'Sitzung abgelaufen');
      await T.sichern(viertes);
      await T.A.abmelden();
      T.netzAn();
      await T.anmelden('u-zwei', 'Zoran Zwei');
      p(T.A.zustand().gehalten.length === 0 && T.saetze[viertes.id].schmutzig === false, 'dasselbe Konto sendet seine Arbeit nach dem Wiederanmelden', JSON.stringify(T.saetze[viertes.id]));
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Dasselbe Aufmaß in zwei Fenstern ==');
    {
      const sp = { projekte: {}, saetze: {}, fenster: [] };
      const F1 = geraetBauen('Fenster 1', { speicher: sp }), F2 = geraetBauen('Fenster 2', { speicher: sp });
      await F1.anmelden('u-fenster', 'F. Fenster');
      await F2.anmelden('u-fenster', 'F. Fenster');
      const pr = projektBauen(F1, 'Zwei Fenster', ['Eingang']);
      await F1.sichern(pr); await F1.A.jetzt();
      await F1.oeffnen(pr.id); await F2.oeffnen(pr.id);

      /* Fenster 1 legt eine Tür an und speichert */
      F1.offen().tueren.push(F1.M.neueTuer({ nummer: '002', bezeichnung: 'Lager (Fenster 1)' }));
      await F1.speichern(); await F2.fensterRuhe();
      p(/Lager \(Fenster 1\)/.test(bez(F2.offen())), 'Fenster 2 zieht den Stand nach', bez(F2.offen()));
      p(F2.AppKern.Zustand.ungesichert === false, 'ohne selbst etwas speichern zu müssen');
      p(F2.meldungen.some(t => /weiteren Fenster geöffnet/.test(t)), 'und weist auf das zweite Fenster hin', JSON.stringify(F2.meldungen));

      /* Jetzt arbeitet Fenster 2 weiter - auf dem aktuellen Stand */
      F2.offen().tueren.push(F2.M.neueTuer({ nummer: '003', bezeichnung: 'Büro (Fenster 2)' }));
      await F2.speichern(); await F1.fensterRuhe();
      p(sp.projekte[pr.id].tueren.length === 3, 'in der Datenbank stehen alle drei Türen', bez(sp.projekte[pr.id]));
      p(F1.offen().tueren.length === 3, 'und Fenster 1 hat sie auch', bez(F1.offen()));
      await F2.A.jetzt(); await F1.A.jetzt();
      const s = await aufServer(pr.id);
      p(s && s.tueren.length === 3, 'der Server bekommt alle drei', bez(s));

      /* Beide tippen gerade: zusammenführen statt überschreiben */
      F2.offen().ort = 'Kiel'; F2.AppKern.alsGeaendertMarkieren();
      F1.offen().tueren.push(F1.M.neueTuer({ nummer: '004', bezeichnung: 'Keller (Fenster 1)' }));
      await F1.speichern(); await F2.fensterRuhe();
      p(F2.offen().ort === 'Kiel' && /Keller \(Fenster 1\)/.test(bez(F2.offen())), 'Fenster 2 behält seine Eingabe und bekommt die Tür dazu', F2.offen().ort + ' | ' + bez(F2.offen()));
      p(F2.AppKern.Zustand.ungesichert === true, 'und bleibt zum Speichern vorgemerkt');
      await F2.speichern(); await F1.fensterRuhe();
      p(F1.offen().ort === 'Kiel' && F1.offen().tueren.length === 4, 'danach sind beide Fenster gleich', F1.offen().ort + ' | ' + bez(F1.offen()));
      p(F2.meldungen.filter(t => /weiteren Fenster/.test(t)).length === 1, 'der Hinweis kommt je Aufmaß nur einmal');

      /* Ein Fenster löscht: das andere schließt */
      await F1.Store.projektLoeschen(pr.id); await F2.fensterRuhe();
      p(F2.offen() === null && F2.AppKern.Zustand.ansicht === 'projekte', 'löscht ein Fenster, schließt das andere', String(F2.AppKern.Zustand.ansicht));
      p(F2.meldungen.some(t => /in einem anderen Fenster gelöscht/.test(t)), 'mit Hinweis', JSON.stringify(F2.meldungen.slice(-2)));

      /* Ein anderes Aufmaß in Fenster 2: Fenster 1 kümmert das nicht */
      const anderes = projektBauen(F2, 'Anderes Aufmaß');
      const eigenes = projektBauen(F1, 'Eigenes in Fenster 1');
      await F1.sichern(eigenes); await F1.oeffnen(eigenes.id);
      const vorher = JSON.stringify(F1.offen());
      await F2.sichern(anderes); await F1.fensterRuhe();
      p(JSON.stringify(F1.offen()) === vorher, 'ein anderes Aufmaß im zweiten Fenster ändert hier nichts');
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Der Server antwortet nicht mehr ==');
    {
      const H = geraetBauen('Funkloch');
      await H.anmelden('u-funkloch', 'F. Funkloch');
      const pr = projektBauen(H, 'Hängt in der Leitung');
      await H.sichern(pr); await H.A.jetzt();
      H.A._intern.fristenSetzen(200, 400);
      /* die Liste kommt nie */
      H.haken.vor = (m, weg) => (m === 'GET' && /^\/projekte\?seit=/.test(weg)) ? new Promise(() => {}) : null;
      let t0 = Date.now();
      await H.A.jetzt();
      p(Date.now() - t0 < 5000, 'eine Anfrage ohne Antwort endet nach der Frist', (Date.now() - t0) + ' ms');
      p(H.A.zustand().laeuft === false && H.A.zustand().erreichbar === false && /nicht rechtzeitig/.test(H.A.zustand().letzterFehler),
        'der Abgleich ist danach nicht mehr „am Laufen“ und sagt, was war', JSON.stringify({ l: H.A.zustand().laeuft, e: H.A.zustand().erreichbar, f: H.A.zustand().letzterFehler }));
      /* das Speichern kommt nie an */
      const g = await H.Store.projektLaden(pr.id); g.ort = 'Kiel';
      await H.sichern(g);
      H.haken.vor = (m, weg) => (m === 'PUT' && weg === '/projekte/' + pr.id) ? new Promise(() => {}) : null;
      t0 = Date.now();
      await H.A.jetzt();
      p(Date.now() - t0 < 5000 && H.saetze[pr.id].schmutzig === true, 'auch ein Senden ohne Antwort endet - das Aufmaß bleibt vorgemerkt', (Date.now() - t0) + ' ms');
      H.haken.vor = null;
      await H.A.jetzt();
      const drueben = await aufServer(pr.id);
      p(H.saetze[pr.id].schmutzig === false && H.A.zustand().erreichbar === true && drueben && drueben.ort === 'Kiel', 'der nächste Durchgang holt es nach', drueben && drueben.ort);
      H.A._intern.fristenSetzen(60000, 180000);
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Unvollständige Türen und Fotos ==');
    {
      const I = A.A._intern;
      let grund = '';
      let n = -1;
      try {
        n = I.fotoListe({ tueren: [null, 5, 'x', { fotos: 'x' }, { id: 't', fotos: [null, 'x', { id: 'f1' }, {}] }] }).length;
        I.fotoListe(null); I.fotoListe({}); I.fotoListe({ tueren: 'abc' });
        I.ohneBilddaten({ tueren: [null, { fotos: 7 }, { fotos: [null, { id: 'f', dataUrl: 'x' }] }] });
        I.ohneBilddaten({ tueren: 'abc' });
      } catch (e) { grund = e.message; }
      p(grund === '' && n === 1, 'eine Türliste mit Lücken bringt die Fotoliste nicht zum Absturz', grund || String(n));
    }

    /* ------------------------------------------------------------------ */
    console.log('\n== Abmelden und Gerät leeren ==');
    {
      const G = geraetBauen('Leihgerät');
      await G.anmelden('u-leih', 'L. Leih');
      const fertig = projektBauen(G, 'Fertig gesendet', ['Eingang', 'Büro']);
      const mitFoto = projektBauen(G, 'Mit Foto');
      mitFoto.tueren[0].fotos = [{ id: 'foto-leih1', dataUrl: BILD }];
      const offenP = projektBauen(G, 'Gerade offen');
      await G.sichern(fertig); await G.sichern(mitFoto); await G.sichern(offenP); await G.A.jetzt();
      const haengt = projektBauen(G, 'Lässt sich nicht senden');
      const fotoFehlt = projektBauen(G, 'Foto fehlt drüben');
      fotoFehlt.tueren[0].fotos = [{ id: 'foto-leih2', dataUrl: BILD }];
      await G.sichern(haengt); await G.sichern(fotoFehlt);
      G.haken.vor = (m, weg) => {
        if (m === 'PUT' && weg === '/projekte/' + haengt.id) { return antwortJson(413, { code: 'zu_gross', message: 'Dieses Aufmaß ist zu umfangreich.' }); }
        if (m === 'PUT' && /^\/fotos\/foto-leih2\?/.test(weg)) { return antwortJson(413, { code: 'zu_gross', message: 'Das Foto ist zu groß.' }); }
        return null;
      };
      await G.oeffnen(offenP.id);
      G.offen().ort = 'Noch nicht gesichert'; G.AppKern.Zustand.ungesichert = true;
      G.meldungen.length = 0;
      /* Das Gerät kennt auch die Aufmaße der Kollegen aus den Schritten davor */
      const vorher = Object.keys(G.projekte).length;
      const e = await G.A.abmeldenUndLeeren();
      p(e.geblieben === 3 && e.entfernt === vorher - 3 && Object.keys(G.projekte).length === 3, 'was vollständig drüben liegt, geht - drei Aufmaße bleiben', JSON.stringify(e) + ' von ' + vorher);
      p(!G.projekte[fertig.id] && !G.projekte[mitFoto.id] && !G.saetze[fertig.id] && !G.saetze[mitFoto.id], 'die vollständig gesendeten sind vom Gerät - samt Abgleichstand');
      p(!!G.projekte[haengt.id] && G.saetze[haengt.id].schmutzig === true, 'das nicht gesendete bleibt und bleibt vorgemerkt');
      p(!!G.projekte[fotoFehlt.id] && G.projekte[fotoFehlt.id].tueren[0].fotos[0].dataUrl === BILD, 'das Aufmaß, dessen Foto der Server nicht hat, bleibt mit Bild');
      p(!!G.projekte[offenP.id] && G.offen() && G.offen().id === offenP.id && G.offen().ort === 'Noch nicht gesichert', 'das geöffnete Aufmaß mit ungesicherter Eingabe bleibt offen');
      p(G.A.zustand().angemeldet === false && G.A.zustand().konflikte.length === 0, 'das Gerät ist abgemeldet');
      p(!!(await aufServer(fertig.id)) && !!(await aufServer(mitFoto.id)), 'in der gemeinsamen Ablage liegen beide weiter');

      /* Die nächste Anmeldung holt alles zurück */
      G.haken.vor = null;
      await G.anmelden('u-leih', 'L. Leih'); await G.A.jetzt(); await G.A.jetzt();
      p(!!G.projekte[fertig.id] && G.projekte[fertig.id].tueren.length === 2, 'nach der nächsten Anmeldung ist das Aufmaß wieder da', bez(G.projekte[fertig.id]));
      p(!!G.projekte[mitFoto.id] && G.projekte[mitFoto.id].tueren[0].fotos[0].dataUrl === BILD, 'samt Foto');

      /* Jetzt ist alles drüben: Das Gerät wird ganz leer, das offene Aufmaß schließt sich */
      await G.speichern(); await G.A.jetzt();
      /* Ein abgelehntes Foto wird nicht endlos wiederholt - erst mit der nächsten Änderung am Aufmaß */
      p(G.saetze[fotoFehlt.id].schmutzig === false && !(await L.A._intern.holen().then(() => L.Store.projektLaden(fotoFehlt.id))).tueren[0].fotos[0].dataUrl,
        'das abgelehnte Foto liegt weiter nur hier');
      const nochmal = await G.Store.projektLaden(fotoFehlt.id); nochmal.ort = 'Kiel';
      await G.sichern(nochmal); await G.A.jetzt(); await G.A.jetzt();
      const alle = Object.keys(G.projekte).length;
      G.meldungen.length = 0;
      const e2 = await G.A.abmeldenUndLeeren();
      p(e2.geblieben === 0 && e2.entfernt === alle && Object.keys(G.projekte).length === 0 && Object.keys(G.saetze).length === 0, 'ist alles gesendet, bleibt nichts zurück', JSON.stringify(e2) + ' ' + Object.keys(G.projekte).length);
      p(G.offen() === null && G.AppKern.Zustand.ansicht === 'projekte', 'das geöffnete Aufmaß wurde geschlossen', String(G.AppKern.Zustand.ansicht));
      p(!G.meldungen.some(t => /gelöscht/.test(t)), 'ohne zu behaupten, es sei gelöscht worden', JSON.stringify(G.meldungen));
      const dort = await aufServer(offenP.id);
      p(dort && dort.ort === 'Noch nicht gesichert' && !!(await aufServer(haengt.id)), 'und in der Ablage ist alles angekommen', dort && dort.ort);
      const e3 = await G.A.abmeldenUndLeeren();
      p(e3.entfernt === 0 && e3.geblieben === 0, 'ohne Anmeldung geschieht nichts', JSON.stringify(e3));

      /* Ohne Netz: nichts lässt sich bestätigen, also bleibt alles */
      const N = geraetBauen('Ohne Netz');
      await N.anmelden('u-leih', 'L. Leih'); await N.A.jetzt();
      const eigen = projektBauen(N, 'Unterwegs angelegt');
      N.netzAus();
      await N.sichern(eigen);
      const e4 = await N.A.abmeldenUndLeeren();
      N.netzAn();
      p(e4.geblieben >= 2 && !!N.projekte[eigen.id] && N.saetze[eigen.id].schmutzig === true, 'ohne Netz bleibt das unterwegs angelegte Aufmaß erhalten', JSON.stringify(e4));
      p(N.projekte[mitFoto.id] !== undefined, 'und ein Aufmaß mit Foto bleibt, weil sich nicht prüfen lässt, ob das Bild drüben liegt', JSON.stringify(e4));
    }

    p(serverFehler === '', 'der Server hat keine PHP-Fehler gemeldet', serverFehler.slice(0, 400));
  } catch (e) {
    fehler++;
    console.log('  FEHL  Abbruch: ' + (e && e.stack || e));
  } finally {
    server.kill();
    try { fs.rmSync(ARBEIT, { recursive: true, force: true }); } catch (e) {}
  }
  console.log('\nErgebnis Abgleich unter widrigen Umständen: ' + ok + ' ok, ' + fehler + ' Fehler');
  process.exit(fehler ? 1 : 0);
})();
