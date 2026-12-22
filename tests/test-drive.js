/* Aufmaß-Dateien in Google Drive: der ganze Weg im echten Browser.
 *
 * Das Büro meldet ein Kundenprojekt an -> im Projektordner liegt eine
 * Grunddatei -> ein Gerät öffnet sie, wird gefragt, bestätigt -> das
 * Aufmaß entsteht mit den Kundendaten -> bei jedem Abgleich wird dieselbe
 * Datei mit dem aktuellen Stand überschrieben.
 *
 * Gegen den echten PHP-Code, mit einer Attrappe von Google Drive als
 * zweitem Prozess (server/tests/fake-drive.php). */
const path = require('path'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const { spawn, execFileSync, spawnSync } = require('child_process');
const { starte, istUmgebungsGeraeusch } = require('./browser.js');

const W = path.join(__dirname, '..');
const HAFEN = 9950 + (process.pid % 250);
const HAFEN_DRIVE = HAFEN + 251;
const BASIS = 'http://127.0.0.1:' + HAFEN;
const API = BASIS + '/wp-json/aufmass/v1';
const ARBEIT = fs.mkdtempSync(path.join(os.tmpdir(), 'aufmass-drive-'));
const ARGS = ['--no-sandbox','--disable-component-update','--disable-background-networking',
  '--no-first-run','--disable-sync','--disable-default-apps','--metrics-recording-only'];

let ok = 0, fehler = 0;
function p(b, t, i) { if (b) { ok++; console.log('  OK   ' + t); } else { fehler++; console.log('  FEHL ' + t + (i !== undefined && i !== '' ? '\n         -> ' + (typeof i === 'string' ? i : JSON.stringify(i)) : '')); } }
const warte = ms => new Promise(r => setTimeout(r, ms));
/* Mit AUFMASS_BILDER=<Ordner> legt die Reihe Bilder der neuen Ansichten ab (zum Ansehen, nicht zum Prüfen). */
const BILDER = process.env.AUFMASS_BILDER || '';
const bild = async (seite, name) => { if (BILDER) { fs.mkdirSync(BILDER, { recursive: true }); await seite.screenshot({ path: path.join(BILDER, name + '.png') }); } };

/* --- Anmeldung der Geräte (Google-Ausweis, selbst unterschrieben) --- */
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
const CLIENT = '555-drive.apps.googleusercontent.com', DOMAENE = 'provision-infra.de';
function b64(r) { return Buffer.from(r).toString('base64url'); }
function ausweis(sub, name) {
  const kopf = b64(JSON.stringify({ alg: 'RS256', kid: 'dr-1', typ: 'JWT' }));
  const inhalt = b64(JSON.stringify({ iss: 'https://accounts.google.com', aud: CLIENT, sub,
    email: sub + '@' + DOMAENE, email_verified: true, hd: DOMAENE, name,
    iat: Math.floor(Date.now() / 1000) - 10, exp: Math.floor(Date.now() / 1000) + 3600, nonce: Math.random().toString(36).slice(2) }));
  return kopf + '.' + inhalt + '.' + crypto.sign('RSA-SHA256', Buffer.from(kopf + '.' + inhalt), privateKey).toString('base64url');
}

/* --- Das Dienstkonto und die Drive-Attrappe --- */
const dienst = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KONTO = 'aufmass-ablage@provision-pruef.iam.gserviceaccount.com';
const SCHLUESSELDATEI = JSON.stringify({ type: 'service_account', project_id: 'provision-pruef', private_key_id: 'k1',
  private_key: dienst.privateKey.export({ type: 'pkcs8', format: 'pem' }), client_email: KONTO, token_uri: 'https://oauth2.googleapis.com/token' });
const ABLAGE = '0AM5nPHhN6aPNUk9PVA';
const PFAD = '04_Kunden/Chirurgie_im_Garberscenter/01_Projekte/EZS-147_Chirurgie_Garberscenter_Lueneburg/01_Aufmass_Planung';
const PFAD_SPAETER = '04_Kunden/Neukunde_GmbH/01_Projekte/EZS-150_Neukunde_Hamburg/01_Aufmass_Planung';
const DRIVE_DATEI = path.join(ARBEIT, 'drive.json');
const ATTRAPPE = path.join(W, 'server/tests/drive-attrappe.php');
const CLI = path.join(W, 'tools/mcp/aufmass-cli.js');

/* Die Attrappe von außen lesen und verändern - mit derselben Sperre, die sie selbst nimmt. */
function drive(code) {
  const aus = execFileSync('php', ['-r',
    'require ' + JSON.stringify(ATTRAPPE) + ';'
    + '$s = fopen(' + JSON.stringify(DRIVE_DATEI + '.sperre') + ', "c"); flock($s, LOCK_EX);'
    + '$d = new Drive_Attrappe(' + JSON.stringify(DRIVE_DATEI) + ');'
    + '$aus = (function ($d) { ' + code + ' })($d);'
    + '$d->sichern(); flock($s, LOCK_UN); echo json_encode($aus);'], { encoding: 'utf8' });
  return aus ? JSON.parse(aus) : null;
}
const ORDNER = drive('$d->z["konto"] = ' + JSON.stringify(KONTO) + '; $d->z["oeffentlich"] = ' + JSON.stringify(dienst.publicKey.export({ type: 'spki', format: 'pem' })) + ';'
  + '$d->ablage("ROOT_ProVision_Infra_Claude", true, ' + JSON.stringify(ABLAGE) + ');'
  + 'return array("planung" => $d->pfad(' + JSON.stringify(ABLAGE) + ', ' + JSON.stringify(PFAD) + '),'
  + '"hand" => $d->pfad(' + JSON.stringify(ABLAGE) + ', "04_Kunden/Handwerk_Nord/01_Projekte/EZS-090_Handwerk_Nord/01_Aufmass_Planung"));');
function dateienIn(ordner) { return drive('return $d->dateien_in(' + JSON.stringify(ordner) + ');'); }

const OPT = path.join(ARBEIT, 'opt.json');
fs.writeFileSync(OPT, JSON.stringify({
  aufmass_client_id: CLIENT, aufmass_domaene: DOMAENE,
  aufmass_geheimnis: crypto.randomBytes(32).toString('hex'),
  aufmass_drive_ablage: ABLAGE,
  aufmass_google_schluessel_sicherung: { keys: [{ kty: 'RSA', kid: 'dr-1', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }] }
}));
/* Den Schlüssel so hinterlegen, wie es die Einstellungsseite täte: geprüft und verschlüsselt. */
execFileSync('php', ['-r', 'require ' + JSON.stringify(path.join(W, 'server/tests/wp-attrappe.php')) + ';'
  + '$e = Aufmass_Drive::schluessel_setzen(' + JSON.stringify(SCHLUESSELDATEI) + ');'
  + 'if ($e !== true) { fwrite(STDERR, "schluessel_setzen fehlgeschlagen"); exit(1); }'],
  { env: Object.assign({}, process.env, { AUFMASS_TEST_OPT: OPT }) });
const gespeichert = fs.readFileSync(OPT, 'utf8');

const STAMM = { kunde: 'Chirurgie im Garberscenter', objekt: 'Praxis Lüneburg', strasse: 'Am Sande 1', plz: '21335', ort: 'Lüneburg',
  ansprechpartner: 'Dr. Petra Muster', telefon: '04131 123456', email: 'praxis@example.org', kundenNr: 'K-0815' };
const PD = { dealId: 4711, orgId: 12, personId: 34, pipelineId: 3, dealTitel: 'Chirurgie Garberscenter', host: 'provisioninfra.pipedrive.com' };

(async () => {
  const umgebung = Object.assign({}, process.env, {
    AUFMASS_TEST_DB: path.join(ARBEIT, 'd.sqlite'), AUFMASS_TEST_OPT: OPT,
    AUFMASS_TEST_UPLOADS: path.join(ARBEIT, 'up'), AUFMASS_TEST_HOME: BASIS,
    AUFMASS_TEST_DRIVE: 'http://127.0.0.1:' + HAFEN_DRIVE, AUFMASS_TEST_DRIVE_ABSTAND: '2',
    AUFMASS_TEST_DRIVE_DATEI: DRIVE_DATEI
  });
  const server = spawn('php', ['-S', '127.0.0.1:' + HAFEN, path.join(W, 'server/tests/mini-server.php')], { env: umgebung, stdio: ['ignore', 'ignore', 'pipe'] });
  const attrappe = spawn('php', ['-S', '127.0.0.1:' + HAFEN_DRIVE, path.join(W, 'server/tests/fake-drive.php')], { env: umgebung, stdio: ['ignore', 'ignore', 'pipe'] });
  let serverFehler = '';
  [server, attrappe].forEach(s => s.stderr.on('data', d => { const t = String(d); if (/Fatal|Parse error|Warning|Notice|Deprecated/.test(t)) serverFehler += t; }));
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(API + '/start')).ok && (await fetch('http://127.0.0.1:' + HAFEN_DRIVE + '/drive/v3/drives/x')).status === 401) break; } catch (e) {}
    await warte(150);
  }

  const browser = await starte({ args: ARGS });
  const konsole = [];
  async function geraet(sub, name, adresse) {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 900 } });
    const seite = await ctx.newPage();
    seite.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push(sub + ' PAGEERROR: ' + e.message); });
    seite.on('console', m => {
      if (m.type() !== 'error') return;
      const wo = m.location() ? m.location().url : '';
      /* Abgewiesene Anfragen (4xx) meldet der Browser selbst - die gehören zu den Prüfungen. */
      if (/Failed to load resource/.test(m.text())) return;
      if (!istUmgebungsGeraeusch(m.text(), wo)) konsole.push(sub + ': ' + m.text());
    });
    await seite.goto(adresse || (BASIS + '/index.html'), { waitUntil: 'load' });
    await seite.waitForSelector('header.kopf', { timeout: 10000 });
    if (sub) {
      await seite.evaluate(t => window.Abgleich.anmelden(t), ausweis(sub, name));
      await seite.waitForTimeout(700);
      await seite.evaluate(() => window.App.zeichnen());
      await seite.waitForTimeout(250);
    }
    return { ctx, seite };
  }
  /* Eine Anfrage, wie sie die Büro-Routine über ihren Zugangsschlüssel stellt - hier über die Sitzung des Geräts. */
  const anfrage = (seite, methode, weg, json) => seite.evaluate(async a => {
    const r = await fetch('/wp-json/aufmass/v1' + a.weg, { method: a.methode, credentials: 'same-origin',
      headers: Object.assign({ 'X-Aufmass-Abgleich': '1' }, a.json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      body: a.json !== undefined ? JSON.stringify(a.json) : undefined });
    let d = null; try { d = await r.json(); } catch (e) {}
    return { status: r.status, d };
  }, { methode, weg, json });
  const abgleich = async seite => { await seite.evaluate(() => window.Abgleich.jetzt()); await seite.waitForTimeout(250); };
  const projekteLokal = seite => seite.evaluate(() => window.Store.alleProjekte().then(l => l.map(x => ({ id: x.id, kunde: x.kunde, tueren: x.tueren.length }))));
  const toasts = seite => seite.evaluate(() => Array.from(document.querySelectorAll('#toast-bereich > *')).map(x => x.textContent).join(' | '));
  const dateiOeffnen = (seite, inhalt, name) => seite.evaluate(a => window.DriveUI.dateiAnnehmen(new File([a.inhalt], a.name, { type: 'application/json' })), { inhalt, name: name || 'x.aufmass' });
  const zuProjekten = async seite => {
    if (await seite.evaluate(() => !!window.AppKern.Zustand.projekt)) { await seite.click('nav.reiter button:has-text("Projekte")'); await seite.waitForTimeout(400); }
    else { await seite.evaluate(() => { window.AppKern.Zustand.ansicht = 'projekte'; window.App.zeichnen(); }); await seite.waitForTimeout(250); }
  };

  try {
    console.log('\n== Einrichtung ==');
    p(gespeichert.indexOf('PRIVATE KEY') === -1 && gespeichert.indexOf(KONTO) === -1, 'der Schlüssel des Dienstkontos steht nur verschlüsselt in den Einstellungen');
    const startOhne = await (await fetch(API + '/start')).json();
    p(startOhne.drive === undefined, 'ohne Anmeldung verrät der Start nichts über Google Drive', startOhne);
    p((await fetch(API + '/drive')).status === 401 && (await fetch(API + '/drive/grunddateien')).status === 401, 'ohne Anmeldung sind die Drive-Wege zu');
    const ohneAnmeldung = await fetch(API + '/drive/grunddateien', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Aufmass-Abgleich': '1' }, body: '{"kennung":"EZS-1","stammdaten":{"kunde":"Fremd"}}' });
    p(ohneAnmeldung.status === 401, 'und Schreiben erst recht', String(ohneAnmeldung.status));

    const A = await geraet('u-anna', 'Anna Aufmaß');
    p(await A.seite.evaluate(() => window.Abgleich.zustand().drive === true), 'angemeldet weiß das Werkzeug: Der Server legt in Google Drive ab');
    const einr = await anfrage(A.seite, 'GET', '/drive');
    p(einr.status === 200 && einr.d.eingerichtet === true && einr.d.ablage === 'ROOT_ProVision_Infra_Claude' && einr.d.konto === KONTO && einr.d.fehler === '',
      'die Verbindung zur geteilten Ablage steht', einr.d);
    p(JSON.stringify(einr.d).indexOf('PRIVATE') === -1 && JSON.stringify(einr.d).indexOf('ya29') === -1, 'ohne Schlüssel oder Zugang in der Antwort');
    p((await A.seite.$$('.vorbereitet')).length === 0, 'noch gibt es keine vorbereiteten Aufmaße');

    console.log('\n== Das Büro meldet ein neues Kundenprojekt an ==');
    const g = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-147', stammdaten: STAMM, pipedrive: PD, ordner: PFAD });
    p(g.status === 200 && g.d.neu === true && g.d.status === 'offen' && g.d.datei && g.d.fehler === '', 'die Grunddatei entsteht und liegt in Drive', g.d);
    const ID = g.d.projektId;
    p(g.d.oeffnen === BASIS + '/aufmasstool/#aufmass=' + ID, 'die Antwort nennt die Adresse zum Öffnen', g.d.oeffnen);
    let liegt = dateienIn(ORDNER.planung);
    p(liegt.length === 1 && liegt[0].name === 'EZS-147_Chirurgie_im_Garberscenter_Aufmass.aufmass', 'im Projektordner liegt genau eine Datei', liegt.map(x => x.name));
    const DATEI = liegt[0].id;
    const GRUNDTEXT = liegt[0].inhalt;
    const grund = JSON.parse(GRUNDTEXT);
    p(grund.datei.art === 'grunddatei' && grund.projekt.id === ID && grund.projekt.kunde === STAMM.kunde, 'mit den Kundendaten als Grunddatei');
    const serverProjekt = await anfrage(A.seite, 'GET', '/projekte/' + ID);
    p(serverProjekt.status === 404, 'ein Aufmaß gibt es auf dem Server dadurch noch nicht', String(serverProjekt.status));
    await abgleich(A.seite);
    await A.seite.waitForSelector('.vorbereitet', { timeout: 5000 });
    const karte = await A.seite.textContent('.vorbereitet');
    p(/Vorbereitete Aufmaße/.test(karte) && /Chirurgie im Garberscenter/.test(karte) && /Projekt EZS-147/.test(karte) && /21335 Lüneburg/.test(karte),
      'das Gerät zeigt es unter „Vorbereitete Aufmaße“ - ohne Neuladen', karte.slice(0, 160));
    p((await projekteLokal(A.seite)).length === 0 && (await A.seite.$$('.projekt-karte')).length === 0, 'als Projekt gibt es das Aufmaß auch auf dem Gerät noch nicht');
    await bild(A.seite, '1-vorbereitet');

    console.log('\n== Die Datei wird geöffnet: Rückfrage ==');
    await dateiOeffnen(A.seite, GRUNDTEXT, liegt[0].name);
    await A.seite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 6000 });
    const frage = await A.seite.textContent('.dialog');
    p(/Chirurgie im Garberscenter/.test(frage) && /Praxis Lüneburg/.test(frage) && /Am Sande 1, 21335 Lüneburg/.test(frage) && /Dr\. Petra Muster/.test(frage),
      'das Werkzeug fragt nach und zeigt die Kundendaten', frage.slice(0, 200));
    p(/EZS-147/.test(frage) && /Deal 4711/.test(frage), 'samt Projektnummer und Pipedrive-Deal');
    await bild(A.seite, '2-rueckfrage');
    p((await projekteLokal(A.seite)).length === 0, 'vor der Bestätigung ist nichts angelegt');
    await A.seite.click('.dialog button:has-text("Abbrechen")');
    await A.seite.waitForTimeout(300);
    p((await projekteLokal(A.seite)).length === 0 && (await A.seite.$$('.vorbereitet-zeile')).length === 1 && !(await A.seite.evaluate(() => !!window.AppKern.Zustand.projekt)),
      '„Abbrechen“ legt nichts an, das vorbereitete Aufmaß bleibt stehen');

    console.log('\n== Bestätigt: Das Aufmaß entsteht ==');
    await dateiOeffnen(A.seite, GRUNDTEXT, liegt[0].name);
    await A.seite.waitForSelector('.dialog button:has-text("Als neues Aufmaß anlegen")', { timeout: 6000 });
    await A.seite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await A.seite.waitForSelector('main h1:has-text("Projekt-Stammdaten")', { timeout: 6000 });
    const offen = await A.seite.evaluate(() => { const q = window.AppKern.Zustand.projekt; return q && { id: q.id, kunde: q.kunde, objekt: q.objekt, strasse: q.strasse, plz: q.plz, ort: q.ort,
      ap: q.ansprechpartner, tel: q.telefon, mail: q.email, nr: q.anlagenNr, kn: q.kundenNr, pd: q.pipedrive && q.pipedrive.dealId, datum: q.aufmassDatum, tueren: q.tueren.length, ansicht: window.AppKern.Zustand.ansicht }; });
    p(offen && offen.id === ID, 'es trägt die Kennung aus der Datei', offen);
    p(offen.kunde === STAMM.kunde && offen.objekt === STAMM.objekt && offen.strasse === STAMM.strasse && offen.plz === STAMM.plz && offen.ort === STAMM.ort
      && offen.ap === STAMM.ansprechpartner && offen.tel === STAMM.telefon && offen.mail === STAMM.email && offen.kn === STAMM.kundenNr, 'alle Kundendaten sind übernommen', offen);
    p(offen.nr === 'EZS-147' && offen.pd === 4711, 'Projektnummer und Pipedrive-Verknüpfung ebenfalls');
    p(offen.datum === new Date().toISOString().slice(0, 10) || /^\d{4}-\d{2}-\d{2}$/.test(offen.datum), 'das Aufmaßdatum ist der Tag der Übernahme', offen.datum);
    p(offen.ansicht === 'stammdaten' && offen.tueren === 0, 'es öffnet sich bei den Stammdaten, bereit für die erste Tür');
    const stammText = await A.seite.textContent('main.inhalt');
    p(/Verknüpft mit Pipedrive/.test(stammText) && /Deal-Nr\. 4711/.test(stammText), 'die Stammdaten zeigen die Verknüpfung zu Pipedrive');
    p(await A.seite.inputValue('main input >> nth=0') !== undefined && /Chirurgie im Garberscenter/.test(await A.seite.textContent('header.kopf')), 'die Kopfzeile nennt den Kunden');
    await abgleich(A.seite); await warte(600); await abgleich(A.seite);
    const aufServer = await anfrage(A.seite, 'GET', '/projekte/' + ID);
    p(aufServer.status === 200 && aufServer.d.version >= 1 && aufServer.d.daten.kunde === STAMM.kunde, 'nach dem Abgleich liegt das Aufmaß auf dem Server', String(aufServer.status));
    p(await A.seite.evaluate(() => window.Abgleich.zustand().grunddateien.length === 0), 'aus der Liste der vorbereiteten Aufmaße ist es verschwunden');
    const nochmal = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-147', stammdaten: { kunde: 'Überschreiber' }, ordner: PFAD });
    p(nochmal.d.projektId === ID && nochmal.d.neu === false && /bereits ein Aufmaß/.test(nochmal.d.hinweis), 'meldet das Büro dasselbe Projekt erneut, ändert sich nichts', nochmal.d.hinweis);

    console.log('\n== Kopie bei jedem Abgleich ==');
    let stand = null;
    for (let i = 0; i < 20; i++) {
      await warte(500); await abgleich(A.seite);
      stand = JSON.parse(dateienIn(ORDNER.planung)[0].inhalt);
      if (stand.datei.art === 'stand') break;
    }
    liegt = dateienIn(ORDNER.planung);
    p(stand.datei.art === 'stand' && stand.datei.stand >= 1 && stand.projekt.id === ID, 'kurz nach dem Abgleich steht in der Datei der Stand des Aufmaßes', stand.datei);
    p(liegt.length === 1 && liegt[0].id === DATEI, 'es ist dieselbe Datei - überschrieben, keine zweite', liegt.map(x => x.id));
    /* Eine Tür über die Oberfläche anlegen und sichern */
    await A.seite.evaluate(() => { const A2 = window.AppKern, q = A2.Zustand.projekt; const t = window.Model.neueTuer(); t.bezeichnung = 'Haupteingang'; t.nummer = '001'; q.tueren.push(t); q.bemerkung = 'Zugang über den Hof'; return A2.speichern(); });
    let mitTuer = null;
    for (let i = 0; i < 24; i++) {
      await warte(500); await abgleich(A.seite);
      mitTuer = JSON.parse(dateienIn(ORDNER.planung)[0].inhalt);
      if (mitTuer.projekt.tueren.length === 1) break;
    }
    liegt = dateienIn(ORDNER.planung);
    p(mitTuer.projekt.tueren.length === 1 && mitTuer.projekt.tueren[0].bezeichnung === 'Haupteingang' && mitTuer.projekt.bemerkung === 'Zugang über den Hof',
      'eine neue Tür und eine Bemerkung stehen nach dem nächsten Abgleich in der Datei', mitTuer.datei);
    p(mitTuer.datei.stand > stand.datei.stand && mitTuer.datei.geaendertVon === 'Anna Aufmaß', 'mit höherem Stand und dem Namen der Bearbeiterin', mitTuer.datei);
    p(liegt.length === 1 && liegt[0].id === DATEI && liegt[0].fassungen >= 3, 'weiter in der einen Datei', liegt.length);

    console.log('\n== Stammdaten: Ablage in Google Drive ==');
    await A.seite.evaluate(() => { window.AppKern.Zustand.ansicht = 'stammdaten'; window.App.zeichnen(); });
    await A.seite.waitForSelector('.drive-ablage dl', { timeout: 6000 });
    const ablage = await A.seite.textContent('.drive-ablage');
    p(/Ablage in Google Drive/.test(ablage) && /01_Aufmass_Planung/.test(ablage) && /EZS-147_Chirurgie_im_Garberscenter_Aufmass\.aufmass/.test(ablage) && /Stand \d+/.test(ablage),
      'die Karte nennt Ordner, Datei und den abgelegten Stand', ablage.slice(0, 220));
    const links = await A.seite.$$eval('.drive-ablage a', l => l.map(a => ({ href: a.href, ziel: a.target, rel: a.rel })));
    p(links.length === 2 && links[0].href === 'https://drive.google.com/drive/folders/' + ORDNER.planung && links[1].href === 'https://drive.google.com/file/d/' + DATEI + '/view'
      && links.every(l => l.ziel === '_blank' && /noopener/.test(l.rel)), 'mit Links zu Ordner und Datei in Drive', links);
    await A.seite.locator('.drive-ablage').scrollIntoViewIfNeeded();
    await bild(A.seite, '3-ablage-verknuepft');
    const vorher = dateienIn(ORDNER.planung)[0].fassungen;
    await A.seite.click('.drive-ablage button:has-text("Jetzt ablegen")');
    await A.seite.waitForFunction(() => /liegt in Google Drive/.test(document.getElementById('toast-bereich') ? document.getElementById('toast-bereich').textContent : ''), null, { timeout: 8000 });
    p(dateienIn(ORDNER.planung)[0].fassungen === vorher + 1, '„Jetzt ablegen“ schreibt den Stand sofort');

    console.log('\n== Ein zweites Gerät öffnet dieselbe Datei ==');
    const B = await geraet('u-bernd', 'Bernd Büro');
    await warte(500);
    p((await projekteLokal(B.seite)).some(x => x.id === ID), 'das Aufmaß ist über den Abgleich schon da');
    await dateiOeffnen(B.seite, GRUNDTEXT, 'alt.aufmass');
    await B.seite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, ID, { timeout: 6000 });
    p((await B.seite.$$('.dialog-hinter')).length === 0, 'die alte Grunddatei öffnet einfach das vorhandene Aufmaß - ohne Rückfrage');
    p((await projekteLokal(B.seite)).filter(x => x.kunde === STAMM.kunde).length === 1 && (await B.seite.evaluate(() => window.AppKern.Zustand.projekt.tueren.length)) === 1,
      'es gibt weiter nur ein Aufmaß, mit der Tür vom ersten Gerät');
    p(/liegt schon auf diesem Gerät/.test(await toasts(B.seite)), 'mit einer kurzen Meldung dazu', await toasts(B.seite));
    /* Das Aufmaß liegt auf dem Server, aber (noch) nicht auf dem Gerät */
    await B.seite.evaluate(async id => { window.Abgleich.stopp(); window.AppKern.Zustand.projekt = null; window.AppKern.Zustand.ansicht = 'projekte';
      await window.Store.projektLoeschen(id); await window.Store.abgleichLoeschen(id); window.App.zeichnen(); }, ID);
    p(!(await projekteLokal(B.seite)).some(x => x.id === ID), '(Vorbereitung: auf dem zweiten Gerät liegt es nicht mehr)');
    await dateiOeffnen(B.seite, GRUNDTEXT, 'alt.aufmass');
    await B.seite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, ID, { timeout: 8000 });
    p((await B.seite.$$('.dialog-hinter')).length === 0 && (await B.seite.evaluate(() => window.AppKern.Zustand.projekt.tueren.length)) === 1,
      'liegt es nur auf dem Server, wird es von dort geholt statt aus der alten Datei neu angelegt');
    p(/vom Server geholt/.test(await toasts(B.seite)), 'und das wird gesagt', await toasts(B.seite));
    const vorHolen = (await anfrage(B.seite, 'GET', '/projekte/' + ID)).d;
    await warte(900);
    const nachHolen = (await anfrage(B.seite, 'GET', '/projekte/' + ID)).d;
    p(nachHolen.version === vorHolen.version, 'auf dem Server entsteht dadurch keine neue Fassung',
      { vor: vorHolen.version, nach: nachHolen.version, von: nachHolen.geaendertVon,
        unterschied: Object.keys(nachHolen.daten).filter(k => JSON.stringify(nachHolen.daten[k]) !== JSON.stringify(vorHolen.daten[k])) });
    /* Wer nicht zuständig ist, ändert die Ablage nicht */
    await B.seite.evaluate(() => { window.AppKern.Zustand.ansicht = 'stammdaten'; window.App.zeichnen(); });
    await B.seite.waitForSelector('.drive-ablage dl', { timeout: 6000 });
    await B.seite.click('.drive-ablage button:has-text("Jetzt ablegen")');
    await B.seite.waitForFunction(() => /zuständig/.test(document.getElementById('toast-bereich') ? document.getElementById('toast-bereich').textContent : ''), null, { timeout: 8000 });
    p(true, 'wer für das Aufmaß nicht zuständig ist, bekommt das beim Ablegen gesagt');
    const fremd = await anfrage(B.seite, 'PUT', '/projekte/' + ID + '/drive', { ordner: ORDNER.hand });
    p(fremd.status === 403 && (await anfrage(B.seite, 'GET', '/projekte/' + ID + '/drive')).d.ordner.id === ORDNER.planung, 'und kann den Ordner nicht umhängen', String(fremd.status));
    p((await anfrage(B.seite, 'DELETE', '/projekte/' + ID + '/drive')).status === 403, 'auch nicht lösen');

    console.log('\n== Der Link aus der Datei ==');
    const g2 = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-150', stammdaten: { kunde: 'Neukunde GmbH', ort: 'Hamburg', plz: '20095' }, ordner: PFAD_SPAETER });
    p(g2.status === 200 && g2.d.neu === true && g2.d.datei === null && g2.d.wartet === true && /noch nicht/.test(g2.d.hinweis),
      'ein zweites Projekt, dessen Ordner noch nicht in Drive angekommen ist: Die Grunddatei wartet', g2.d.hinweis);
    const ID2 = g2.d.projektId;
    const C = await browser.newContext({ viewport: { width: 1180, height: 900 } });
    const cSeite = await C.newPage();
    cSeite.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push('C PAGEERROR: ' + e.message); });
    await cSeite.goto(BASIS + '/index.html#aufmass=' + ID2, { waitUntil: 'load' });
    await cSeite.waitForSelector('header.kopf', { timeout: 10000 });
    await cSeite.waitForTimeout(900);
    p(await cSeite.evaluate(() => location.hash === ''), 'der Anhang der Adresse wird gleich entfernt', await cSeite.evaluate(() => location.href));
    p((await cSeite.$$('.dialog-hinter')).length === 0, 'vor der Anmeldung wird nichts gefragt');
    await cSeite.evaluate(t => window.Abgleich.anmelden(t), ausweis('u-clara', 'Clara Chefin'));
    await cSeite.evaluate(() => window.App.zeichnen());
    await cSeite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 8000 });
    const frage2 = await cSeite.textContent('.dialog');
    p(/Neukunde GmbH/.test(frage2) && /20095 Hamburg/.test(frage2) && /EZS-150/.test(frage2), 'nach der Anmeldung kommt die Rückfrage mit den Daten vom Server', frage2.slice(0, 160));
    await cSeite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await cSeite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, ID2, { timeout: 6000 });
    p(await cSeite.evaluate(() => window.AppKern.Zustand.projekt.kunde === 'Neukunde GmbH' && window.AppKern.Zustand.projekt.anlagenNr === 'EZS-150'), 'das Aufmaß entsteht mit Kennung und Daten');
    await cSeite.reload({ waitUntil: 'load' });
    await cSeite.waitForSelector('header.kopf', { timeout: 10000 });
    await cSeite.waitForTimeout(1200);
    p((await cSeite.$$('.dialog-hinter')).length === 0 && (await projekteLokal(cSeite)).filter(x => x.id === ID2).length === 1, 'nach einem Neuladen kommt die Frage nicht wieder, das Aufmaß ist einmal da');
    /* Ein Link auf etwas, das es nicht gibt */
    await cSeite.evaluate(() => { location.hash = '#aufmass=prj-gibtesnicht'; });
    await cSeite.waitForFunction(() => /kein Aufmaß/.test(document.getElementById('toast-bereich') ? document.getElementById('toast-bereich').textContent : ''), null, { timeout: 8000 });
    p((await cSeite.$$('.dialog-hinter')).length === 0 && (await projekteLokal(cSeite)).length >= 1, 'ein Link auf eine unbekannte Kennung legt nichts an und sagt das');
    p(await cSeite.evaluate(() => window.DriveUI.kennungAusAdresse('https://x/#aufmass=../../etc') === '' && window.DriveUI.kennungAusAdresse('https://x/#aufmass=prj-1&x=1') === ''
      && window.DriveUI.kennungAusAdresse('https://x/index.html#aufmass=prj-abc_1') === 'prj-abc_1'), 'als Kennung gilt nur, was wie eine aussieht');

    console.log('\n== Der Ordner kommt später ==');
    await abgleich(cSeite); await warte(500); await abgleich(cSeite);
    await cSeite.evaluate(() => { window.AppKern.Zustand.ansicht = 'projekte'; window.App.zeichnen(); });
    await cSeite.click('.projekt-karte:has-text("Neukunde GmbH") button:has-text("Öffnen")');
    await cSeite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, ID2, { timeout: 6000 });
    await cSeite.click('nav.reiter button:has-text("Stammdaten")');
    await cSeite.waitForSelector('.drive-ablage dl', { timeout: 6000 });
    const sucht = await cSeite.textContent('.drive-ablage');
    await cSeite.locator('.drive-ablage').scrollIntoViewIfNeeded();
    await bild(cSeite, '6-ablage-sucht');
    p(/wird noch gesucht/.test(sucht) && /Neukunde_GmbH/.test(sucht) && /noch nicht abgelegt/.test(sucht) && /Zuletzt nicht abgelegt/.test(sucht), 'die Karte sagt, dass der Ordner noch gesucht wird', sucht.slice(0, 260));
    const ORDNER2 = drive('return $d->pfad(' + JSON.stringify(ABLAGE) + ', ' + JSON.stringify(PFAD_SPAETER) + ');');
    await cSeite.click('.drive-ablage button:has-text("Jetzt ablegen")');
    await cSeite.waitForSelector('.drive-ablage a', { timeout: 8000 });
    liegt = dateienIn(ORDNER2);
    p(liegt.length === 1 && liegt[0].name === 'EZS-150_Neukunde_GmbH_Aufmass.aufmass' && JSON.parse(liegt[0].inhalt).datei.art === 'stand',
      'ist der Ordner da, liegt die Datei nach „Jetzt ablegen“ drin - gleich mit dem Stand des Aufmaßes', liegt.map(x => x.name));

    console.log('\n== Aus der Liste anlegen und verwerfen ==');
    const g3 = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-160', stammdaten: { kunde: 'Listenkunde AG', objekt: 'Zentrale' } });
    const g4 = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-161', stammdaten: { kunde: 'Absage & Co' } });
    p(g3.d.neu && g4.d.neu && /kein Drive-Ordner/.test(g3.d.hinweis), 'zwei weitere Grunddateien ohne Ordner');
    await zuProjekten(A.seite);
    await abgleich(A.seite);
    await A.seite.waitForSelector('.vorbereitet-zeile:has-text("Listenkunde AG")', { timeout: 6000 });
    p((await A.seite.$$('.vorbereitet-zeile')).length === 2, 'beide stehen in der Liste - das übernommene und das auf dem anderen Gerät angelegte nicht', await A.seite.textContent('.vorbereitet'));
    await A.seite.click('.vorbereitet-zeile:has-text("Listenkunde AG") button:has-text("Anlegen")');
    await A.seite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 6000 });
    await A.seite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await A.seite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, g3.d.projektId, { timeout: 6000 });
    p(await A.seite.evaluate(() => window.AppKern.Zustand.projekt.kunde === 'Listenkunde AG' && window.AppKern.Zustand.projekt.objekt === 'Zentrale'), '„Anlegen“ in der Liste führt über dieselbe Rückfrage zum Aufmaß');
    await zuProjekten(A.seite);
    p((await A.seite.$$('.vorbereitet-zeile')).length === 1 && /Absage & Co/.test(await A.seite.textContent('.vorbereitet')), 'danach steht es nicht mehr in der Liste - schon vor dem nächsten Abgleich');
    await A.seite.click('.vorbereitet-zeile:has-text("Absage & Co") button:has-text("Verwerfen")');
    await A.seite.waitForSelector('.dialog:has-text("Vorbereitetes Aufmaß verwerfen?")', { timeout: 6000 });
    await A.seite.click('.dialog button.gefahr:has-text("Verwerfen")');
    await A.seite.waitForFunction(() => document.querySelectorAll('.vorbereitet-zeile').length === 0, null, { timeout: 6000 });
    p((await anfrage(A.seite, 'GET', '/drive/grunddateien')).d.grunddateien.every(x => x.projektId !== g4.d.projektId), '„Verwerfen“ nimmt es auf dem Server aus der Liste');
    const wieder = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-161', stammdaten: { kunde: 'Absage & Co' } });
    p(wieder.d.status === 'verworfen' && wieder.d.neu === false, 'das Büro legt es danach nicht von selbst wieder an', wieder.d.hinweis);
    p((await projekteLokal(A.seite)).every(x => x.kunde !== 'Absage & Co'), 'ein Aufmaß ist daraus nicht geworden');

    console.log('\n== Ein vorhandenes Aufmaß von Hand verknüpfen ==');
    await A.seite.click('button:has-text("+ Neues Aufmaß")');
    await A.seite.waitForSelector('.dialog input');
    await A.seite.fill('.dialog input', 'Handwerk Nord');
    await A.seite.keyboard.press('Enter');
    await A.seite.waitForSelector('main h1:has-text("Projekt-Stammdaten")', { timeout: 6000 });
    const HAND = await A.seite.evaluate(() => window.AppKern.Zustand.projekt.id);
    await abgleich(A.seite); await warte(700); await abgleich(A.seite);
    await A.seite.evaluate(() => window.App.zeichnen());
    await A.seite.waitForSelector('.drive-ablage .drive-eingabe input', { timeout: 6000 });
    p(/Mit einem verknüpften Ordner/.test(await A.seite.textContent('.drive-ablage')), 'ein von Hand angelegtes Aufmaß bietet an, einen Ordner zu verknüpfen');
    await A.seite.locator('.drive-ablage').scrollIntoViewIfNeeded();
    await bild(A.seite, '4-ablage-offen');
    await A.seite.fill('.drive-ablage .drive-eingabe input', 'https://example.com/irgendwo');
    await A.seite.click('.drive-ablage button:has-text("Verknüpfen")');
    await A.seite.waitForFunction(() => /kein Link auf einen Ordner in Google Drive/.test(document.getElementById('toast-bereich') ? document.getElementById('toast-bereich').textContent : ''), null, { timeout: 8000 });
    p((await anfrage(A.seite, 'GET', '/projekte/' + HAND + '/drive')).d.verknuepft === false, 'ein Link, der nicht zu Drive führt, wird abgewiesen');
    await A.seite.fill('.drive-ablage .drive-eingabe input', 'https://drive.google.com/drive/u/0/folders/' + ORDNER.hand);
    await A.seite.keyboard.press('Enter');
    await A.seite.waitForSelector('.drive-ablage a', { timeout: 8000 });
    liegt = dateienIn(ORDNER.hand);
    p(liegt.length === 1 && liegt[0].name === 'Handwerk_Nord_Aufmass.aufmass' && JSON.parse(liegt[0].inhalt).projekt.id === HAND, 'mit dem Link des Ordners verknüpft: Die Datei liegt sofort drin', liegt.map(x => x.name));
    p(/Zuletzt abgelegt/.test(await A.seite.textContent('.drive-ablage')), 'die Karte zeigt den neuen Stand');
    await A.seite.evaluate(() => { const A2 = window.AppKern; A2.Zustand.projekt.ort = 'Kiel'; return A2.speichern(); });
    let hand = null;
    for (let i = 0; i < 24; i++) { await warte(500); await abgleich(A.seite); hand = JSON.parse(dateienIn(ORDNER.hand)[0].inhalt); if (hand.projekt.ort === 'Kiel') break; }
    p(hand.projekt.ort === 'Kiel' && dateienIn(ORDNER.hand).length === 1, 'auch hier folgt die Datei jedem Abgleich');
    await A.seite.click('.drive-ablage button:has-text("Verknüpfung lösen")');
    await A.seite.waitForSelector('.dialog:has-text("Verknüpfung lösen?")');
    await A.seite.click('.dialog button.gefahr:has-text("Lösen")');
    await A.seite.waitForSelector('.drive-ablage .drive-eingabe input', { timeout: 6000 });
    p((await anfrage(A.seite, 'GET', '/projekte/' + HAND + '/drive')).d.verknuepft === false && dateienIn(ORDNER.hand).length === 1, 'die Verknüpfung lässt sich lösen, die Datei bleibt liegen');

    console.log('\n== Importieren statt Doppelklick (iPad, Telefon) ==');
    await zuProjekten(A.seite);
    await A.seite.click('button:has-text("Projekt importieren")');
    await A.seite.waitForSelector('.dialog:has-text("Projekt importieren")');
    p(await A.seite.locator('.dialog button:has-text("Datei auswählen")').isVisible(), 'der Importdialog hat einen sichtbaren Knopf zum Auswählen der Datei');
    await bild(A.seite, '5-import');
    const [waehler] = await Promise.all([A.seite.waitForEvent('filechooser', { timeout: 5000 }), A.seite.click('.dialog button:has-text("Datei auswählen")')]);
    p(!!waehler, 'der das Auswahlfenster des Geräts öffnet');
    const g5 = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-170', stammdaten: { kunde: 'Importkunde KG', strasse: 'Hafenstraße 5' }, ordner: 'https://drive.google.com/drive/folders/' + ORDNER.hand });
    const importDatei = path.join(ARBEIT, 'EZS-170_Importkunde_KG_Aufmass.aufmass');
    fs.writeFileSync(importDatei, dateienIn(ORDNER.hand).filter(x => /EZS-170/.test(x.name))[0].inhalt);
    await waehler.setFiles(importDatei);
    await A.seite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 6000 });
    p(/Importkunde KG/.test(await A.seite.textContent('.dialog')) && (await A.seite.$$('.dialog-hinter')).length === 1, 'eine .aufmass-Datei führt auch über den Import zur Rückfrage');
    await A.seite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await A.seite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, g5.d.projektId, { timeout: 6000 });
    p(await A.seite.evaluate(() => window.AppKern.Zustand.projekt.strasse === 'Hafenstraße 5'), 'und zum Aufmaß mit den Kundendaten');
    await zuProjekten(A.seite);
    await A.seite.click('button:has-text("Projekt importieren")');
    p((await A.seite.getAttribute('.dialog input[type=file]', 'accept')).indexOf('.aufmass') !== -1, 'das Auswahlfenster bietet .aufmass-Dateien an');
    await A.seite.click('.dialog button:has-text("Alle Dateien anzeigen")').catch(() => {});
    p((await A.seite.getAttribute('.dialog input[type=file]', 'accept')) === null, '„Alle Dateien anzeigen“ hebt die Einschränkung auf (für Geräte, die die Endung nicht kennen)');
    /* Eine gewöhnliche exportierte Projektdatei geht weiter den alten Weg */
    const exportDatei = path.join(ARBEIT, 'export.json');
    fs.writeFileSync(exportDatei, JSON.stringify({ typ: 'schliessanlagen-aufmass', version: 1, projekt: { id: 'prj-export-1', name: 'Exportiert', kunde: 'Exportiert GmbH',
      standorte: [], tueren: [], schliessungen: [], mitarbeiter: [], gruppen: [], matrix: {} } }));
    await A.seite.setInputFiles('.dialog input[type=file]', exportDatei);
    await A.seite.waitForFunction(() => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === 'prj-export-1', null, { timeout: 6000 });
    p(/Projekt importiert/.test(await toasts(A.seite)), 'eine exportierte .json-Datei wird wie bisher ohne Rückfrage importiert');

    console.log('\n== Doppelklick auf die Datei (installiertes Werkzeug) ==');
    const manifest = JSON.parse(fs.readFileSync(path.join(W, 'src/manifest.webmanifest'), 'utf8'));
    const griff = (manifest.file_handlers || [])[0] || {};
    p(griff.action === './index.html' && Object.keys(griff.accept || {}).length === 1 && JSON.stringify(Object.values(griff.accept)[0]) === '[".aufmass"]',
      'das Werkzeug meldet sich beim Rechner für Dateien mit der Endung .aufmass an', griff);
    p(manifest.launch_handler && manifest.launch_handler.client_mode.indexOf('focus-existing') === 0, 'ein laufendes Werkzeug wird nach vorn geholt statt ein zweites geöffnet');
    const g6 = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-180', stammdaten: { kunde: 'Doppelklick OHG', ort: 'Bremen' } });
    const g7 = await anfrage(A.seite, 'POST', '/drive/grunddateien', { kennung: 'EZS-181', stammdaten: { kunde: 'Zweiter Klick UG' } });
    const vorlage6 = (await anfrage(A.seite, 'GET', '/drive/grunddateien/' + g6.d.projektId)).d;
    const dateiText6 = JSON.stringify({ typ: 'schliessanlagen-aufmass', version: 1, datei: { art: 'grunddatei', projektId: g6.d.projektId, kennung: 'EZS-180' }, projekt: vorlage6.projekt });
    const F = await browser.newContext({ viewport: { width: 1180, height: 900 } });
    /* So übergibt der Rechner die Datei an ein installiertes Werkzeug: über die launchQueue. */
    await F.addInitScript(() => {
      Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(fn) { window.__uebergabe = fn; } } });
    });
    const fSeite = await F.newPage();
    fSeite.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push('F PAGEERROR: ' + e.message); });
    await fSeite.goto(BASIS + '/index.html', { waitUntil: 'load' });
    await fSeite.waitForSelector('header.kopf', { timeout: 10000 });
    p(await fSeite.evaluate(() => typeof window.__uebergabe === 'function'), 'das Werkzeug nimmt Dateien vom Rechner entgegen');
    /* Die Datei kommt, bevor jemand angemeldet ist - wie beim Start per Doppelklick */
    await fSeite.evaluate(t => window.__uebergabe({ files: [{ getFile: async () => new File([t], 'EZS-180_Doppelklick_OHG_Aufmass.aufmass') }] }), dateiText6);
    await fSeite.waitForTimeout(700);
    p((await fSeite.$$('.dialog-hinter')).length === 0, 'auf der Anmeldeseite wartet die Datei');
    await fSeite.evaluate(t => window.Abgleich.anmelden(t), ausweis('u-frieda', 'Frieda Feld'));
    await fSeite.evaluate(() => window.App.zeichnen());
    await fSeite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 8000 });
    p(/Doppelklick OHG/.test(await fSeite.textContent('.dialog')) && /EZS-180/.test(await fSeite.textContent('.dialog')), 'nach der Anmeldung kommt die Rückfrage zu genau dieser Datei');
    await fSeite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await fSeite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, g6.d.projektId, { timeout: 6000 });
    p(await fSeite.evaluate(() => window.AppKern.Zustand.projekt.kunde === 'Doppelklick OHG' && window.AppKern.Zustand.projekt.ort === 'Bremen' && window.AppKern.Zustand.ansicht === 'stammdaten'),
      'bestätigt: Das Aufmaß ist angelegt, die Stammdaten sind offen');
    /* Das Werkzeug läuft schon, ein angeklickter Link kommt als Übergabe an */
    await fSeite.evaluate(a => window.__uebergabe({ files: [], targetURL: a }), BASIS + '/index.html#aufmass=' + g7.d.projektId);
    await fSeite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 8000 });
    p(/Zweiter Klick UG/.test(await fSeite.textContent('.dialog')), 'ein Link, der im laufenden Werkzeug ankommt, führt ebenfalls zur Rückfrage');
    await fSeite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await fSeite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, g7.d.projektId, { timeout: 6000 });
    p((await projekteLokal(fSeite)).filter(x => x.id === g6.d.projektId || x.id === g7.d.projektId).length === 2, 'das zuvor geöffnete Aufmaß wurde dabei gesichert und geschlossen, beide sind da');
    /* Zweimal dieselbe Datei kurz hintereinander: eine Rückfrage, kein zweites Aufmaß */
    await fSeite.evaluate(t => { const u = { files: [{ getFile: async () => new File([t], 'a.aufmass') }] }; window.__uebergabe(u); window.__uebergabe(u); }, dateiText6);
    await fSeite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, g6.d.projektId, { timeout: 6000 });
    await fSeite.waitForTimeout(600);
    p((await fSeite.$$('.dialog-hinter')).length === 0 && (await projekteLokal(fSeite)).filter(x => x.id === g6.d.projektId).length === 1, 'dieselbe Datei doppelt übergeben: Das vorhandene Aufmaß öffnet sich, es bleibt bei einem');
    await abgleich(fSeite); await warte(700); await abgleich(fSeite);
    p((await anfrage(fSeite, 'GET', '/drive/grunddateien')).d.grunddateien.every(x => x.projektId !== g6.d.projektId && x.projektId !== g7.d.projektId), 'nach dem Abgleich gelten beide als übernommen');

    console.log('\n== Ohne Server: Die Datei genügt ==');
    const D = await browser.newContext({ viewport: { width: 1180, height: 900 } });
    await D.route('**/wp-json/**', r => r.abort());
    const dSeite = await D.newPage();
    dSeite.on('pageerror', e => { if (!istUmgebungsGeraeusch(e.message, e.stack)) konsole.push('D PAGEERROR: ' + e.message); });
    await dSeite.goto(BASIS + '/index.html', { waitUntil: 'load' });
    await dSeite.waitForSelector('header.kopf', { timeout: 10000 });
    await dSeite.waitForTimeout(600);
    const standText = dateienIn(ORDNER.planung)[0].inhalt;
    await dateiOeffnen(dSeite, standText, 'stand.aufmass');
    await dSeite.waitForSelector('.dialog:has-text("Aufmaß aus der Datei anlegen?")', { timeout: 6000 });
    const frage3 = await dSeite.textContent('.dialog');
    p(/Stand eines Aufmaßes/.test(frage3) && /1 Tür\b/.test(frage3) && /Chirurgie im Garberscenter/.test(frage3), 'ohne Verbindung fragt das Werkzeug, ob es den Stand aus der Datei anlegen soll', frage3.slice(0, 200));
    await dSeite.click('.dialog button:has-text("Aufmaß anlegen")');
    await dSeite.waitForFunction(id => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === id, ID, { timeout: 6000 });
    p(await dSeite.evaluate(() => window.AppKern.Zustand.projekt.tueren.length === 1 && window.AppKern.Zustand.projekt.tueren[0].bezeichnung === 'Haupteingang' && window.AppKern.Zustand.ansicht === 'tueren'),
      'das Aufmaß entsteht mit seiner Tür - unter derselben Kennung, damit ein späterer Abgleich zusammenführt');

    console.log('\n== Schräge Dateien ==');
    const E = await geraet('u-anna', 'Anna Aufmaß');
    const vorE = (await projekteLokal(E.seite)).length;
    const schraeg = async (inhalt, muster, was) => {
      await E.seite.evaluate(() => { const t = document.getElementById('toast-bereich'); if (t) t.innerHTML = ''; });
      await dateiOeffnen(E.seite, inhalt, 'boese.aufmass');
      await E.seite.waitForFunction(m => new RegExp(m).test(document.getElementById('toast-bereich') ? document.getElementById('toast-bereich').textContent : ''), muster, { timeout: 6000 }).catch(() => {});
      p(new RegExp(muster).test(await toasts(E.seite)) && (await E.seite.$$('.dialog-hinter')).length === 0 && (await projekteLokal(E.seite)).length === vorE, was, await toasts(E.seite));
    };
    await schraeg('kein json', 'keine gültige Aufmaß-Datei', 'Unsinn wird als solcher gemeldet');
    await schraeg(JSON.stringify({ typ: 'etwas-anderes', projekt: {} }), 'enthält kein Aufmaß', 'eine fremde JSON-Datei ebenso');
    await schraeg(JSON.stringify({ typ: 'schliessanlagen-aufmass', datei: { art: 'grunddatei', projektId: 'prj-a' }, projekt: { id: 'prj-b', tueren: [] } }), 'widersprüchlich', 'eine Datei, deren Kennungen sich widersprechen, wird nicht geöffnet');
    await schraeg(JSON.stringify({ typ: 'schliessanlagen-aufmass', datei: { art: 'grunddatei' }, projekt: { id: '../../etc/passwd', tueren: [] } }), 'keine gültige Kennung', 'eine Datei mit einer unbrauchbaren Kennung auch nicht');
    await schraeg(JSON.stringify({ typ: 'schliessanlagen-aufmass', datei: { art: 'grunddatei' }, projekt: { id: 12345, tueren: [] } }), 'keine gültige Kennung', 'und eine mit einer Zahl als Kennung');
    /* HTML in den Kundendaten bleibt Text */
    await dateiOeffnen(E.seite, JSON.stringify({ typ: 'schliessanlagen-aufmass', datei: { art: 'grunddatei', projektId: 'prj-xss-1', kennung: '<b>X</b>' },
      projekt: { id: 'prj-xss-1', kunde: '<img src=x onerror="window.__xss=1">', objekt: '<script>window.__xss=2</script>', tueren: [],
        pipedrive: { dealId: 5, dealTitel: '<i>t</i>', dealLink: 'javascript:alert(1)' } } }), 'xss.aufmass');
    await E.seite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 6000 });
    p(await E.seite.evaluate(() => window.__xss === undefined && document.querySelectorAll('.dialog img, .dialog script, .dialog b, .dialog i').length === 0)
      && /<img src=x/.test(await E.seite.textContent('.dialog')), 'HTML in den Kundendaten wird als Text gezeigt, nicht ausgeführt');
    await E.seite.click('.dialog button:has-text("Als neues Aufmaß anlegen")');
    await E.seite.waitForFunction(() => window.AppKern.Zustand.projekt && window.AppKern.Zustand.projekt.id === 'prj-xss-1', null, { timeout: 6000 });
    await E.seite.waitForTimeout(400);
    p(await E.seite.evaluate(() => window.__xss === undefined && document.querySelectorAll('main a[href^="javascript"]').length === 0), 'auch nach dem Anlegen wird nichts ausgeführt, ein gefälschter Pipedrive-Link wird nicht zum Link');

    console.log('\n== Die Büro-Routine: Anbindung mit Zugangsschlüssel ==');
    const k1 = await anfrage(A.seite, 'POST', '/schluessel', { name: 'HERO-Drive-Abgleich', rechte: 'schreiben', tage: 30 });
    const k2 = await anfrage(A.seite, 'POST', '/schluessel', { name: 'Nur lesen', rechte: 'lesen' });
    const SCHREIB = k1.d && k1.d.schluessel, LESE = k2.d && k2.d.schluessel;
    p(k1.status === 200 && /^aufm_/.test(SCHREIB || '') && /^aufm_/.test(LESE || ''), 'für die Routine gibt es einen Zugangsschlüssel', String(k1.status));
    const cli = (args, schluessel) => spawnSync(process.execPath, [CLI].concat(args),
      { env: Object.assign({}, process.env, { AUFMASS_URL: BASIS, AUFMASS_SCHLUESSEL: schluessel || SCHREIB }), encoding: 'utf8' });
    const c0 = cli(['drive']);
    p(c0.status === 0 && /Google Drive ist eingerichtet/.test(c0.stdout) && /ROOT_ProVision_Infra_Claude/.test(c0.stdout) && /die Verbindung steht/.test(c0.stdout),
      'aufmass-cli drive: Die Verbindung zur geteilten Ablage steht', c0.stdout + c0.stderr);
    const PFAD_CLI = '04_Kunden/Mueller_Soehne/01_Projekte/EZS-200_Mueller_Soehne_Hamburg/01_Aufmass_Planung';
    const ORDNER_CLI = drive('return $d->pfad(' + JSON.stringify(ABLAGE) + ', ' + JSON.stringify(PFAD_CLI) + ');');
    const KUNDE_CLI = 'Müller & Söhne "Nord" GmbH';
    const angaben = { kennung: 'EZS-200', kunde: KUNDE_CLI, objekt: "Werkstatt 'Am Hafen'", strasse: 'Große Elbstraße 12', plz: '22767', ort: 'Hamburg',
      ansprechpartner: 'Jörg Müller', telefon: '+49 40 123456', email: 'j.mueller@example.org', kundenNr: 'K-2000',
      bemerkung: 'Stammdaten aus HERO.\nTelefon aus Pipedrive ergänzt.', anlagenart: 'mechanik',
      pipedrive: { dealId: 815, orgId: 7, personId: 9, pipelineId: 3, dealTitel: 'Müller Schließanlage', host: 'provisioninfra.pipedrive.com' },
      /* So nennt die Routine den Ordner: wie er auf dem Mac liegt */
      ordner: '/Users/buero/Library/CloudStorage/GoogleDrive-buero@example.org/Geteilte Ablagen/ROOT_ProVision_Infra_Claude/' + PFAD_CLI };
    const angabenDatei = path.join(ARBEIT, 'ezs-200.json');
    fs.writeFileSync(angabenDatei, JSON.stringify(angaben, null, 2));
    const c1 = cli(['grunddatei', angabenDatei]);
    p(c1.status === 0 && /Grunddatei angelegt: Projekt EZS-200/.test(c1.stdout) && /EZS-200_Mueller_Soehne_Nord_GmbH_Aufmass\.aufmass/.test(c1.stdout) && /#aufmass=prj-/.test(c1.stdout),
      'aufmass-cli grunddatei <datei.json> legt die Grunddatei an und nennt Datei und Adresse', c1.stdout + c1.stderr);
    const ID_CLI = (/projektId (prj-[A-Za-z0-9_-]+)/.exec(c1.stdout) || [])[1];
    liegt = dateienIn(ORDNER_CLI);
    const inhaltCli = liegt.length ? JSON.parse(liegt[0].inhalt) : { projekt: {} };
    p(liegt.length === 1 && inhaltCli.projekt.id === ID_CLI && inhaltCli.projekt.kunde === KUNDE_CLI && inhaltCli.projekt.objekt === "Werkstatt 'Am Hafen'"
      && inhaltCli.projekt.bemerkung === 'Stammdaten aus HERO.\nTelefon aus Pipedrive ergänzt.' && inhaltCli.projekt.anlagenNr === 'EZS-200' && inhaltCli.projekt.pipedrive.dealId === 815,
      'sie liegt im Projektordner - mit Umlauten, Anführungszeichen und Zeilenumbruch unversehrt', liegt.map(x => x.name));
    angaben.telefon = '+49 40 999999';
    fs.writeFileSync(angabenDatei, JSON.stringify(angaben));
    const c2 = cli(['werkzeug', 'grunddatei_anlegen', '@' + angabenDatei]);
    liegt = dateienIn(ORDNER_CLI);
    p(c2.status === 0 && /Grunddatei aktualisiert/.test(c2.stdout) && c2.stdout.indexOf(ID_CLI) !== -1 && liegt.length === 1 && JSON.parse(liegt[0].inhalt).projekt.telefon === '+49 40 999999',
      'derselbe Aufruf noch einmal: dieselbe Datei, neuer Stand, nichts Zweites', c2.stdout + c2.stderr);
    const c3 = cli(['grunddateien']);
    p(c3.status === 0 && c3.stdout.indexOf(ID_CLI) !== -1 && /Projekt EZS-200/.test(c3.stdout) && /liegt in Drive/.test(c3.stdout), 'aufmass-cli grunddateien zeigt sie', c3.stdout + c3.stderr);
    const s1 = cli(['grunddatei-stand', 'EZS-200'], LESE);
    p(s1.status === 0 && /Projekt EZS-200: offen/.test(s1.stdout) && s1.stdout.indexOf(ID_CLI) !== -1 && /Nichts zu tun/.test(s1.stdout), 'aufmass-cli grunddatei-stand: offen, nichts zu tun', s1.stdout + s1.stderr);
    const s2 = cli(['grunddatei-stand', 'EZS-147']);
    p(s2.status === 0 && /Projekt EZS-147: übernommen/.test(s2.stdout) && /01_Aufmass_Planung/.test(s2.stdout) && /Nichts zu tun/.test(s2.stdout), 'ein übernommenes Projekt: Es gibt das Aufmaß, die Kopie liegt in Drive', s2.stdout + s2.stderr);
    const s3 = cli(['grunddatei-stand', 'EZS-999']);
    p(s3.status === 0 && /unbekannt/.test(s3.stdout) && /grunddatei_anlegen/.test(s3.stdout), 'eine unbekannte Projektnummer: Jetzt ist die Grunddatei anzulegen', s3.stdout + s3.stderr);
    const s4 = cli(['grunddatei-stand', 'EZS-161']);
    p(s4.status === 0 && /verworfen/.test(s4.stdout) && /nicht von selbst neu anlegen/.test(s4.stdout), 'ein verworfenes Projekt: nicht neu anlegen', s4.stdout + s4.stderr);
    const s5 = cli(['grunddatei-stand', 'EZS 1; DROP']);
    p(s5.status === 1 && /unerlaubte Zeichen/.test(s5.stderr), 'eine unbrauchbare Projektnummer wird abgewiesen', s5.stderr);
    const c4 = cli(['grunddatei', angabenDatei], LESE);
    p(c4.status === 1 && /nur lesen/.test(c4.stderr) && /HTTP 403/.test(c4.stderr), 'ein Schlüssel, der nur lesen darf, legt nichts an', c4.stderr);
    p(cli(['grunddateien'], LESE).status === 0, 'lesen darf er');
    const c5 = cli(['werkzeug', 'grunddatei_anlegen', JSON.stringify({ kennung: 'EZS-201' })]);
    p(c5.status === 1 && /kunde/.test(c5.stderr), 'ohne Kunde und Objekt: klare Absage', c5.stderr);
    const c6 = cli(['werkzeug', 'grunddatei_anlegen', JSON.stringify({ kennung: 'EZS-201', kunde: 'X', pipedrive: { dealId: 1, api_token: 'geheim' } })]);
    p(c6.status === 1 && /api_token/.test(c6.stderr), 'Zugangsdaten für Pipedrive nimmt die Anbindung nicht an', c6.stderr);
    const c7 = cli(['werkzeug', 'grunddatei_anlegen', JSON.stringify({ kennung: 'EZS-201', kunde: 'X', ordner: 'https://example.com/ordner' })]);
    p(c7.status === 1 && /weder ein Link auf einen Drive-Ordner/.test(c7.stderr) && !(await anfrage(A.seite, 'GET', '/drive/grunddateien')).d.grunddateien.some(x => x.kennung === 'EZS-201'),
      'ein Ordner, der nicht in Drive liegt, wird abgewiesen - es entsteht nichts', c7.stderr);
    const c8 = cli(['grunddatei', path.join(ARBEIT, 'gibt-es-nicht.json')]);
    p(c8.status === 1 && /gibt es nicht/.test(c8.stderr), 'eine fehlende Angaben-Datei wird gemeldet', c8.stderr);
    const c9 = cli(['drive', ID]);
    p(c9.status === 0 && /Projekt EZS-147/.test(c9.stdout) && /01_Aufmass_Planung/.test(c9.stdout) && /Stand \d+ des Aufmaßes/.test(c9.stdout), 'aufmass-cli drive <projektId> zeigt, wo die Kopie liegt', c9.stdout + c9.stderr);
    const c10 = cli(['werkzeug', 'drive_ordner_verknuepfen', JSON.stringify({ projektId: HAND, ordner: '04_Kunden/Handwerk_Nord/01_Projekte/EZS-090_Handwerk_Nord/01_Aufmass_Planung' })]);
    p(c10.status === 0 && /Verknüpft/.test(c10.stdout) && /Handwerk_Nord_Aufmass\.aufmass/.test(c10.stdout) && dateienIn(ORDNER.hand).filter(x => /^Handwerk_Nord/.test(x.name)).length === 1,
      'ein vorhandenes Aufmaß lässt sich über die Anbindung mit seinem Ordner verknüpfen - in die Datei, die dort schon liegt', c10.stdout + c10.stderr);
    const c11 = cli(['werkzeug', 'drive_jetzt_ablegen', JSON.stringify({ projektId: HAND })]);
    p(c11.status === 0 && /Abgelegt/.test(c11.stdout) && /Zuletzt abgelegt/.test(c11.stdout), 'und sofort ablegen', c11.stdout + c11.stderr);
    /* Vom Büro bis ins Werkzeug: Die per Anbindung angelegte Grunddatei öffnen */
    await zuProjekten(A.seite);
    await A.seite.evaluate(id => window.DriveUI.oeffnen({ id }), ID_CLI);
    await A.seite.waitForSelector('.dialog:has-text("Als neues Aufmaß anlegen?")', { timeout: 8000 });
    const frageCli = await A.seite.textContent('.dialog');
    p(frageCli.indexOf(KUNDE_CLI) !== -1 && /Große Elbstraße 12, 22767 Hamburg/.test(frageCli) && /\+49 40 999999/.test(frageCli) && /Deal 815/.test(frageCli),
      'im Werkzeug kommt genau das an, was die Routine gemeldet hat', frageCli.slice(0, 220));
    await A.seite.click('.dialog button:has-text("Abbrechen")');
    await A.seite.waitForTimeout(250);
    const c12 = cli(['werkzeug', 'grunddatei_verwerfen', JSON.stringify({ kennung: 'ezs-200' })]);
    p(c12.status === 0 && /verworfen/.test(c12.stdout), 'verwerfen geht auch über die Projektnummer', c12.stdout + c12.stderr);
    const c13 = cli(['grunddatei', angabenDatei]);
    p(c13.status === 0 && /Nichts geändert/.test(c13.stdout) && /verworfen/.test(c13.stdout) && /erneut: true/.test(c13.stdout), 'danach legt die Routine sie nicht von selbst wieder an', c13.stdout + c13.stderr);
    angaben.erneut = true;
    fs.writeFileSync(angabenDatei, JSON.stringify(angaben));
    const c14 = cli(['grunddatei', angabenDatei]);
    p(c14.status === 0 && /Grunddatei aktualisiert/.test(c14.stdout) && /offen/.test(c14.stdout), 'nur ausdrücklich (erneut: true)', c14.stdout + c14.stderr);
    const alleAusgaben = [c0, c1, c2, c3, c4, c9, c10, c11, c14].map(c => c.stdout + c.stderr).join('\n');
    p(alleAusgaben.indexOf(SCHREIB) === -1 && alleAusgaben.indexOf('PRIVATE') === -1, 'in keiner Ausgabe der Anbindung steht ein Schlüssel');

    console.log('\n== Nichts Geheimes, keine Fehler ==');
    const antworten = JSON.stringify([await anfrage(A.seite, 'GET', '/start'), await anfrage(A.seite, 'GET', '/drive'), await anfrage(A.seite, 'GET', '/projekte/' + ID + '/drive'),
      await anfrage(A.seite, 'GET', '/drive/grunddateien'), await anfrage(A.seite, 'GET', '/drive/grunddateien/' + ID), await anfrage(A.seite, 'GET', '/projekte')]);
    p(antworten.indexOf('PRIVATE') === -1 && antworten.indexOf('ya29') === -1, 'in keiner Antwort des Servers steht Schlüssel oder Zugang');
    const zustand = fs.readFileSync(DRIVE_DATEI, 'utf8');
    const protokoll = JSON.parse(zustand).protokoll;
    p(protokoll.filter(z => /^POST \/token/.test(z)).length <= 3, 'für alle Ablagen hat sich der Server nur wenige Male bei Google angemeldet', protokoll.filter(z => /^POST \/token/.test(z)).length);
    p(dateienIn(ORDNER.planung).length === 1, 'im ersten Projektordner liegt nach allem weiter genau eine Datei');
    p(konsole.length === 0, 'keine Fehler in der Konsole der Geräte', konsole.slice(0, 5));
    p(serverFehler === '', 'keine PHP-Fehler oder -Warnungen auf dem Server', serverFehler.slice(0, 600));
  } catch (e) {
    fehler++;
    console.log('  FEHL Abbruch: ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : e));
    if (serverFehler) console.log('  Server: ' + serverFehler.slice(0, 800));
  } finally {
    await browser.close();
    server.kill(); attrappe.kill();
    try { fs.rmSync(ARBEIT, { recursive: true, force: true }); } catch (e) {}
  }
  console.log('\n' + (fehler ? 'FEHLGESCHLAGEN' : 'Alle bestanden') + ': ' + ok + ' ok, ' + fehler + ' Fehler');
  process.exit(fehler ? 1 : 0);
})();
