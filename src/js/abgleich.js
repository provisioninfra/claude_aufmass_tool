/* =============================================================================
 * abgleich.js — Gemeinsame Ablage für alle Geräte
 *
 * Grundsatz: Die Ablage auf dem Gerät bleibt die führende. Das Werkzeug
 * arbeitet unverändert weiter, wenn kein Netz da ist - im Keller, in der
 * Tiefgarage, im Neubau. Der Abgleich läuft nebenher und holt nach, sobald
 * wieder Empfang da ist. Er darf das Speichern niemals aufhalten und nie
 * eine Fehlermeldung in den Weg stellen.
 *
 * Je Projekt merkt sich das Gerät drei Dinge (siehe store.js):
 *   version    - die zuletzt vom Server bestätigte Fassung
 *   basis      - der Stand, bei dem beide Seiten zuletzt übereinstimmten
 *   schmutzig  - hier liegt etwas, das noch nicht gesendet wurde
 *
 * Aus Basis, eigenem Stand und Serverstand entsteht bei Bedarf der
 * Drei-Wege-Vergleich (siehe zusammenfuehren.js).
 * ========================================================================== */
(function (global) {
  'use strict';

  var Store = global.Store;
  var Z = global.Zusammenfuehren;

  var WEG = '/wp-json/aufmass/v1';
  var KOPFFELD = 'X-Aufmass-Abgleich';
  var TAKT_NORMAL = 15000;      /* regelmäßig nachsehen */
  var TAKT_RUHE = 60000;        /* wenn das Fenster im Hintergrund liegt */
  var TAKT_FEHLER = 60000;      /* nach einem Fehler nicht hämmern */
  var VERZUG_SENDEN = 2500;     /* nach einer Änderung kurz sammeln */
  /* Eine Anfrage, auf die nie eine Antwort kommt (Funkloch mitten in der
     Übertragung, ein hängender Server), hielte sonst den ganzen Abgleich
     an - bis zum Neuladen: Der nächste Takt wartet, solange einer läuft. */
  var FRIST_HOLEN = 60000;
  var FRIST_SENDEN = 180000;    /* Fotos über eine schwache Verbindung brauchen Zeit */

  var zustand = {
    eingerichtet: false,
    erreichbar: null,        /* null = noch nicht versucht */
    angemeldet: false,
    benutzer: null,
    clientId: '',
    domaene: '',
    /* Liegt ein Pipedrive-Schlüssel auf dem Server? Dann läuft die
       Pipedrive-Anbindung dort, und dieses Gerät braucht keinen. */
    pipedrive: false,
    pipedriveHost: '',
    /* Bietet der Server das Einsprechen an (OpenAI-Schlüssel hinterlegt)? */
    diktat: false,
    serverVersion: '',       /* Fassung des Plugins - nennt der Server nur Angemeldeten */
    laeuft: false,
    offen: 0,                /* noch nicht gesendete Projekte */
    letzterAbgleich: null,
    letzterFehler: '',
    konflikte: [],           /* [{ projektId, name, konflikte, ergebnis, server }] */
    /* Rückmeldungen von Kunden, die auf die Prüfung durch diese Person
       warten. Der Server liefert sie mit jedem Abgleich vollständig mit;
       übernommen wird erst nach ausdrücklicher Bestätigung. */
    antworten: [],           /* [{ code, projektId, kunde, objekt, antwortNr, antwortName, antwortAm, antwort, ... }] */
    /* Kann der Server Aufmaß-Dateien in Google Drive ablegen? */
    drive: false,
    /* Grunddateien neuer Kundenprojekte, aus denen noch kein Aufmaß geworden
       ist - ebenfalls mit jedem Abgleich vollständig (siehe drive.js). */
    grunddateien: [],        /* [{ projektId, kennung, kunde, objekt, strasse, plz, ort, ansprechpartner, angelegtAm }] */
    /* Neue Aufmaße eines anderen Kontos, die auf diesem Gerät noch nicht
       gesendet sind und deshalb zurückgehalten werden (siehe kontoMerken). */
    gehalten: []             /* [{ id, name }] - name: wer zuletzt daran gearbeitet hat */
  };

  var marke = '';
  var basisUrl = '';
  var uhr = null, sendeUhr = null;
  var fehlerZeit = 0;             /* Zeitpunkt des letzten gescheiterten Laufs - danach nur alle TAKT_FEHLER erneut */
  var beiAenderung = null;
  var amLaufen = false;

  /* ---------------------------------------------------------------- */
  /* Kontowechsel auf einem gemeinsamen Gerät                          */
  /* ---------------------------------------------------------------- */
  /* Wer ein Aufmaß zum ersten Mal sendet, wird drüben sein einziger
     Zuständiger. Arbeitet jemand ohne Netz, meldet sich ab, und meldet sich
     dann ein Kollege auf demselben Gerät an, ginge das neue Aufmaß unter
     dem Namen des Kollegen hinaus - und der Urheber käme von seinen anderen
     Geräten nicht mehr daran. Deshalb merkt sich das Gerät, welches Konto
     zuletzt angemeldet war, und hält dessen noch nie gesendete Aufmaße
     zurück, bis es sich wieder anmeldet oder der Kollege sie ausdrücklich
     übernimmt. Aufmaße, die schon drüben liegen, brauchen das nicht: Dort
     prüft der Server selbst, wer ändern darf. */
  var LS_KONTO = 'aufmass.abgleich.konto';          /* { id, name } */
  var LS_GEHALTEN = 'aufmass.abgleich.gehalten';    /* { <projektId>: { id, name } } */
  function merkerLesen(schluessel) {
    try {
      var roh = global.localStorage && global.localStorage.getItem(schluessel);
      var wert = roh ? JSON.parse(roh) : null;
      return (wert && typeof wert === 'object' && !Array.isArray(wert)) ? wert : null;
    } catch (e) { return null; }
  }
  function merkerSchreiben(schluessel, wert) {
    try { if (global.localStorage) { global.localStorage.setItem(schluessel, JSON.stringify(wert)); } } catch (e) { /* dann ohne */ }
  }
  /* Kennungen sind frei wählbar - auch „constructor“ wäre eine. Deshalb
     zählt nur, was der Merker selbst trägt, nicht was jedes Objekt erbt. */
  function hatEigen(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function gehalteneLesen() {
    var roh = merkerLesen(LS_GEHALTEN) || {}, aus = Object.create(null);
    Object.keys(roh).forEach(function (id) {
      if (roh[id] && typeof roh[id] === 'object') { aus[id] = { id: String(roh[id].id || ''), name: String(roh[id].name || '') }; }
    });
    return aus;
  }
  function gehalteneSchreiben(g) {
    merkerSchreiben(LS_GEHALTEN, g);
    zustand.gehalten = Object.keys(g).map(function (id) { return { id: id, name: String((g[id] && g[id].name) || '') }; });
  }
  function kontoMerken(benutzer) {
    if (!benutzer || !benutzer.id) { return Promise.resolve(); }
    var vorher = merkerLesen(LS_KONTO);
    var g = gehalteneLesen();
    /* Was dieses Konto selbst hat liegen lassen, geht jetzt hinaus - und
       wird unten nicht gleich wieder dem Konto dazwischen zugeschrieben. */
    var eigene = Object.create(null);
    Object.keys(g).forEach(function (id) { if (g[id].id === String(benutzer.id)) { eigene[id] = true; delete g[id]; } });
    merkerSchreiben(LS_KONTO, { id: String(benutzer.id), name: String(benutzer.name || '') });
    if (!vorher || !vorher.id || String(vorher.id) === String(benutzer.id)) { gehalteneSchreiben(g); return Promise.resolve(); }
    return Store.abgleichAlle().then(function (saetze) {
      var neu = 0;
      (saetze || []).forEach(function (x) {
        if (x && x.schmutzig && !x.geloescht && !x.version && !hatEigen(g, x.id) && !hatEigen(eigene, x.id)) {
          g[x.id] = { id: String(vorher.id), name: String(vorher.name || '') };
          neu++;
        }
      });
      gehalteneSchreiben(g);
      var Kern = global.AppKern;
      if (neu && Kern && Kern.toast) {
        Kern.toast((neu === 1 ? 'Ein neues Aufmaß' : neu + ' neue Aufmaße') + ' von ' + (vorher.name || 'dem vorherigen Konto') +
          (neu === 1 ? ' liegt' : ' liegen') + ' noch ungesendet auf diesem Gerät und ' + (neu === 1 ? 'wird' : 'werden') +
          ' nicht unter Ihrem Namen gesendet. Mehr dazu im Abgleich-Fenster.', 'fehler');
      }
    }).catch(function () { gehalteneSchreiben(g); });
  }
  gehalteneSchreiben(gehalteneLesen());
  /** Die zurückgehaltenen Aufmaße ausdrücklich unter dem eigenen Namen senden. */
  function gehalteneFreigeben() {
    gehalteneSchreiben({});
    melden();
    return jetzt();
  }
  function nichtMehrHalten(id) {
    var g = gehalteneLesen();
    if (!hatEigen(g, id)) { return; }
    delete g[id];
    gehalteneSchreiben(g);
  }

  /* ---------------------------------------------------------------- */
  /* Anfragen                                                          */
  /* ---------------------------------------------------------------- */
  function anfrage(weg, optionen) {
    optionen = optionen || {};
    var kopf = {};
    kopf[KOPFFELD] = '1';
    if (optionen.json !== undefined) { kopf['Content-Type'] = 'application/json'; }
    if (optionen.typ) { kopf['Content-Type'] = optionen.typ; }

    var sendet = optionen.json !== undefined || !!optionen.koerper;
    var steuerung = null, fristUhr = null, abgelaufen = false;
    if (!optionen.signal && typeof global.AbortController === 'function') {
      steuerung = new global.AbortController();
      fristUhr = setTimeout(function () {
        abgelaufen = true;
        try { steuerung.abort(); } catch (e) { /* dann eben nicht */ }
      }, optionen.frist || (sendet ? FRIST_SENDEN : FRIST_HOLEN));
    }
    function fristEnde() { if (fristUhr) { clearTimeout(fristUhr); fristUhr = null; } }

    return fetch(basisUrl + WEG + weg, {
      method: optionen.methode || 'GET',
      credentials: 'same-origin',
      headers: kopf,
      body: optionen.json !== undefined ? JSON.stringify(optionen.json) : (optionen.koerper || undefined),
      signal: optionen.signal || (steuerung ? steuerung.signal : undefined)
    }).then(function (antwort) {
      if (optionen.roh) {
        if (!antwort.ok) { return fehlerAus(antwort); }
        return antwort.blob();
      }
      return antwort.text().then(function (text) {
        var daten = null;
        try { daten = text ? JSON.parse(text) : null; } catch (e) { daten = null; }
        if (!antwort.ok) {
          var f = new Error((daten && daten.message) || ('Der Server antwortete mit ' + antwort.status + '.'));
          f.status = antwort.status;
          f.code = daten && daten.code;
          f.daten = daten && daten.data;
          throw f;
        }
        return daten;
      });
    }).then(function (ergebnis) { fristEnde(); return ergebnis; }, function (f) {
      fristEnde();
      /* Ohne Status: Das zählt wie „kein Netz“ - der nächste Takt versucht es erneut. */
      if (abgelaufen) { throw new Error('Der Server hat nicht rechtzeitig geantwortet.'); }
      throw f;
    });
  }
  function fehlerAus(antwort) {
    var f = new Error('Der Server antwortete mit ' + antwort.status + '.');
    f.status = antwort.status;
    throw f;
  }

  /* ---------------------------------------------------------------- */
  /* Einrichten und Anmeldung                                          */
  /* ---------------------------------------------------------------- */
  function einrichten(optionen) {
    optionen = optionen || {};
    basisUrl = (optionen.basisUrl || '').replace(/\/+$/, '');
    beiAenderung = optionen.beiAenderung || null;

    /* Wird die Datei lokal geöffnet (Doppelklick, file://), gibt es keinen
     * Server, den man fragen könnte. Dann wird gar nicht erst angefragt:
     * Der Browser würde die Anfrage ohnehin abweisen und dabei eine
     * Fehlermeldung in die Entwicklerkonsole schreiben, die wie ein
     * Defekt aussieht - es ist aber der vorgesehene Fall. */
    if (!/^https?:/i.test(basisUrl)) {
      zustand.eingerichtet = false;
      zustand.erreichbar = false;
      zustand.angemeldet = false;
      zustand.letzterFehler = '';
      melden();
      return Promise.resolve(zustand);
    }

    return anfrage('/start').then(function (d) {
      zustand.eingerichtet = !!(d && d.eingerichtet);
      zustand.clientId = (d && d.clientId) || '';
      zustand.domaene = (d && d.domaene) || '';
      zustand.erreichbar = true;
      /* Der Server sagt in derselben Antwort, ob dieses Gerät angemeldet
         ist - eine zweite, absehbar abgewiesene Anfrage erübrigt sich. */
      zustand.angemeldet = !!(d && d.angemeldet);
      zustand.benutzer = (d && d.benutzer) || null;
      zustand.serverVersion = (d && d.version) || '';
      pipedriveMerken(d);
      diktatMerken(d);
      driveMerken(d);
      melden();
      return (zustand.angemeldet ? kontoMerken(zustand.benutzer) : Promise.resolve()).then(function () {
        melden();
        return zustand;
      });
    }).catch(function (f) {
      /* Kein Server erreichbar: Das Werkzeug läuft trotzdem weiter. */
      zustand.erreichbar = false;
      zustand.letzterFehler = f && f.message ? f.message : 'Der Abgleich ist nicht erreichbar.';
      melden();
      return zustand;
    });
  }

  /* Der Server sagt bei jedem Abgleich mit, ob Pipedrive dort eingerichtet
     ist. So wirkt ein in WordPress hinterlegter Schlüssel auf allen Geräten,
     ohne dass jemand das Werkzeug neu laden müsste. */
  function pipedriveMerken(d) {
    if (!d || d.pipedrive === undefined) { return; }
    var neu = !!d.pipedrive, host = d.pipedriveHost || '';
    if (neu !== zustand.pipedrive || host !== zustand.pipedriveHost) {
      zustand.pipedrive = neu;
      zustand.pipedriveHost = host;
      melden();
    }
  }

  /* Ebenso das Einsprechen: Ein in WordPress hinterlegter OpenAI-Schlüssel
     schaltet den Knopf im Türformular auf allen Geräten frei. */
  function diktatMerken(d) {
    if (!d || d.diktat === undefined) { return; }
    var neu = !!d.diktat;
    if (neu !== zustand.diktat) { zustand.diktat = neu; melden(); }
  }

  /** Tür einsprechen: Aufnahme oder Text samt Feldschema an den Server. */
  function diktat(formular, signal) {
    return anfrage('/diktat', { methode: 'POST', koerper: formular, signal: signal });
  }

  /* Wartende Kundenrückmeldungen kommen bei jedem Abgleich vollständig
     mit. Gemeldet wird nur, wenn sich etwas geändert hat - sonst zuckte
     die Oberfläche alle fünfzehn Sekunden. */
  function antwortenMerken(d) {
    if (!d || d.antworten === undefined) { return; }
    var neu = Array.isArray(d.antworten) ? d.antworten.filter(function (a) { return a && a.code; }) : [];
    function kurz(a) { return a.code + ':' + a.antwortNr; }
    var vorher = zustand.antworten.map(kurz).join(','), nachher = neu.map(kurz).join(',');
    zustand.antworten = neu;
    if (vorher !== nachher) { melden(); }
  }

  /* Google Drive: ob der Server dort ablegen kann, und welche Grunddateien
     darauf warten, geöffnet zu werden. Gemeldet wird nur bei einer Änderung. */
  function grunddateiKurz(g) {
    return [g.projektId, g.kennung, g.kunde, g.objekt, g.plz, g.ort].join('|');
  }
  function driveMerken(d) {
    if (!d) { return; }
    var geaendert = false;
    if (d.drive !== undefined && !!d.drive !== zustand.drive) { zustand.drive = !!d.drive; geaendert = true; }
    if (d.grunddateien !== undefined) {
      var neu = Array.isArray(d.grunddateien)
        ? d.grunddateien.filter(function (g) { return g && typeof g.projektId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(g.projektId); })
        : [];
      if (zustand.grunddateien.map(grunddateiKurz).join('\n') !== neu.map(grunddateiKurz).join('\n')) { geaendert = true; }
      zustand.grunddateien = neu;
    }
    if (geaendert) { melden(); }
  }

  /** Eine Grunddatei samt Inhalt - und ob es das Aufmaß dazu schon gibt. */
  function grunddateiHolen(id) {
    return anfrage('/drive/grunddateien/' + encodeURIComponent(id));
  }
  /** Aus dieser Grunddatei ist hier ein Aufmaß geworden: aus der Liste nehmen, bevor der Server es bestätigt. */
  function grunddateiErledigt(id) {
    var vorher = zustand.grunddateien.length;
    zustand.grunddateien = zustand.grunddateien.filter(function (g) { return g.projektId !== id; });
    if (zustand.grunddateien.length !== vorher) { melden(); }
  }
  function grunddateiVerwerfen(id) {
    return anfrage('/drive/grunddateien/' + encodeURIComponent(id), { methode: 'DELETE' })
      .then(function (d) { grunddateiErledigt(id); return d; });
  }
  /* Die Kopie eines Aufmaßes in seinem Drive-Ordner */
  function driveLesen(id) { return anfrage('/projekte/' + encodeURIComponent(id) + '/drive'); }
  function driveVerknuepfen(id, ordner) {
    return anfrage('/projekte/' + encodeURIComponent(id) + '/drive', { methode: 'PUT', json: { ordner: String(ordner || '') } });
  }
  function driveAblegen(id) { return anfrage('/projekte/' + encodeURIComponent(id) + '/drive', { methode: 'POST', json: {} }); }
  function driveLoesen(id) { return anfrage('/projekte/' + encodeURIComponent(id) + '/drive', { methode: 'DELETE' }); }

  /**
   * Ein einzelnes Aufmaß sofort vom Server holen - auf demselben Weg, den
   * der Abgleich nimmt. Für das Öffnen einer Aufmaß-Datei, deren Aufmaß es
   * auf dem Server schon gibt.
   */
  function projektHolen(id) {
    return eintragVerarbeiten({ id: id, version: -1, geloescht: false })
      .then(function () { return offeneZaehlen(); })
      .then(function () { melden(); });
  }

  function anmelden(googleToken) {
    return anfrage('/anmelden', { methode: 'POST', json: { token: googleToken } })
      .then(function (d) {
        zustand.angemeldet = true;
        zustand.benutzer = d.benutzer;
        zustand.letzterFehler = '';
        melden();
        return kontoMerken(d.benutzer);
      }).then(function () {
        /* Beim ersten Anmelden alles holen, was es gibt. */
        marke = '';
        return jetzt();
      });
  }

  function abmelden() {
    return anfrage('/abmelden', { methode: 'POST' }).catch(function () { /* egal */ })
      .then(function () {
        zustand.angemeldet = false;
        zustand.benutzer = null;
        zustand.antworten = [];
        zustand.grunddateien = [];
        /* Offene Rückfragen gehören zum Konto: Sie zeigen Inhalte vom Server.
           Nach der nächsten Anmeldung entstehen sie beim Abgleich neu. */
        zustand.konflikte = [];
        stopp();
        melden();
      });
  }

  /* --- Gerät leeren ------------------------------------------------------- */
  /* Abmelden allein lässt die Aufmaße auf dem Gerät - sie sollen auch ohne
     Netz da sein. Wird das Gerät abgegeben oder verliehen, können sie mit
     weg. Entfernt wird nur, was nachweislich vollständig drüben liegt: kein
     ungesendeter Stand, keine Eingabe im offenen Aufmaß, kein Foto, das der
     Server nicht hat. Alles andere bleibt - lieber ein Rest auf dem Gerät als
     verlorene Arbeit. Liefert { entfernt, geblieben }. */
  function ruhigWarten(rest) {
    if (!amLaufen || rest <= 0) { return Promise.resolve(); }
    return new Promise(function (r) { setTimeout(r, 200); }).then(function () { return ruhigWarten(rest - 200); });
  }
  function liegtDrueben(p, satz) {
    if (!satz || !satz.version || satz.schmutzig || satz.geloescht || offenUngesichert(p.id)) { return Promise.resolve(false); }
    var bilder = fotoListe(p).filter(function (x) { return x.foto.dataUrl; });
    if (!bilder.length) { return Promise.resolve(true); }
    return anfrage('/projekte/' + encodeURIComponent(p.id) + '/fotos').then(function (d) {
      var dort = Object.create(null);
      ((d && d.fotos) || []).forEach(function (id) { dort[id] = true; });
      return bilder.every(function (x) { return dort[x.foto.id]; });
    }).catch(function () { return false; });
  }
  function abmeldenUndLeeren() {
    if (!zustand.angemeldet) { return Promise.resolve({ entfernt: 0, geblieben: 0 }); }
    var weg = [], geblieben = 0;
    return jetzt().catch(function () { /* dann bleibt das Ungesendete hier */ })
      .then(function () { stopp(); return ruhigWarten(20000); })
      .then(function () { return Promise.all([Store.alleProjekte(), Store.abgleichAlle()]); })
      .then(function (r) {
        var saetze = Object.create(null);
        (r[1] || []).forEach(function (x) { if (x && x.id) { saetze[x.id] = x; } });
        var reihe = Promise.resolve();
        (r[0] || []).forEach(function (p) {
          reihe = reihe.then(function () { return liegtDrueben(p, saetze[p.id]); })
            .then(function (ja) { if (ja) { weg.push(p.id); } else { geblieben++; } });
        });
        return reihe;
      })
      .then(abmelden)
      .then(function () {
        var Kern = global.AppKern;
        var offen = Kern && Kern.Zustand && Kern.Zustand.projekt;
        /* Erst schließen, dann löschen - sonst speicherte das offene Aufmaß
           sich mit der nächsten Eingabe wieder ein. */
        if (offen && weg.indexOf(offen.id) !== -1) { offenesSchliessen(offen.id, null); }
        var reihe = Promise.resolve();
        weg.forEach(function (id) {
          reihe = reihe.then(function () { return Store.projektLoeschen(id); }).then(function () { return Store.abgleichLoeschen(id); });
        });
        return reihe;
      })
      .then(function () {
        marke = '';   /* die nächste Anmeldung holt wieder alles */
        return { entfernt: weg.length, geblieben: geblieben };
      });
  }

  function benutzerListe() {
    return anfrage('/benutzer').then(function (d) { return (d && d.benutzer) || []; })
      .catch(function () { return []; });
  }

  /* ---------------------------------------------------------------- */
  /* Der Abgleich                                                      */
  /* ---------------------------------------------------------------- */
  function jetzt() {
    if (amLaufen) { return Promise.resolve(zustand); }
    if (!zustand.angemeldet) { return Promise.resolve(zustand); }
    if (global.navigator && global.navigator.onLine === false) {
      zustand.erreichbar = false; melden(); return Promise.resolve(zustand);
    }
    amLaufen = true;
    zustand.laeuft = true;
    melden();

    return holen()
      .then(senden, function (f) {
        /* Ein Aufmaß, das sich nicht holen ließ, darf das Senden aller
           anderen nicht aufhalten - nur ohne Anmeldung oder Netz geht nichts.
           Ein Fehler an einem einzelnen Eintrag trägt die Marke vomEintrag:
           Er kann auch von hier stammen (die Datenbank nimmt einen Stand
           nicht an) und hat dann keinen Status, obwohl das Netz steht. */
        if (!f || f.status === 401 || (!f.status && !f.vomEintrag)) { throw f; }
        return senden().then(function () { throw f; });
      })
      .then(function () { return fotosNachholenLauf(); })
      .then(function () {
        zustand.erreichbar = true;
        zustand.letzterFehler = '';
        fehlerZeit = 0;
        zustand.letzterAbgleich = new Date().toISOString();
      })
      .catch(function (f) {
        /* Ein Fehler an einem einzelnen Eintrag sagt nichts über das Netz:
           Kam er bis hierher, ist das Senden danach gelungen. */
        zustand.erreichbar = !!(f && (f.status || f.vomEintrag));
        fehlerZeit = Date.now();
        zustand.letzterFehler = (f && f.message) || 'Der Abgleich ist gescheitert.';
        if (f && f.status === 401) { zustand.angemeldet = false; zustand.benutzer = null; zustand.antworten = []; zustand.grunddateien = []; }
      })
      .then(function () {
        amLaufen = false;
        zustand.laeuft = false;
        return offeneZaehlen();
      })
      .then(function () { melden(); return zustand; });
  }

  /* --- Was gibt es Neues? --- */
  function holen() {
    return anfrage('/projekte?seit=' + encodeURIComponent(marke)).then(function (d) {
      pipedriveMerken(d);
      diktatMerken(d);
      antwortenMerken(d);
      driveMerken(d);
      var reihe = Promise.resolve(), gescheitert = null;
      (d.projekte || []).forEach(function (eintrag) {
        reihe = reihe.then(function () {
          return Promise.resolve().then(function () { return eintragVerarbeiten(eintrag); })
            .catch(function (f) {
              if (f && typeof f === 'object') { f.vomEintrag = true; }
              gescheitert = f;
            });
        });
      });
      return reihe.then(function () {
        /* Die Marke rückt nur vor, wenn alles durch ist - ein gescheiterter
           Eintrag kommt beim nächsten Takt wieder, die anderen sind schon da. */
        if (gescheitert) { throw gescheitert; }
        marke = d.marke || marke;
      });
    });
  }

  /* Das gerade geöffnete Aufmaß, falls es dieses ist. Es ist der frischeste
     eigene Stand: Eine Eingabe, die noch nicht gesichert wurde, liegt nur
     dort. In Prüfläufen ohne Oberfläche gibt es das nicht. */
  function offenesProjekt(id) {
    var Kern = global.AppKern;
    var q = Kern && Kern.Zustand && Kern.Zustand.projekt;
    return (q && q.id === id) ? q : null;
  }
  function offenUngesichert(id) {
    var Kern = global.AppKern;
    return !!(offenesProjekt(id) && Kern.Zustand && (Kern.Zustand.ungesichert || Kern.Zustand.speichertGerade));
  }

  /* Ein Stand vom Server wird nur übernommen, wenn er ein ganzes Aufmaß
     ist. Ein leerer oder halber Stand (eine beschädigte Zeile, ein
     Programm, das nur einen Ausschnitt gespeichert hat) gälte beim
     Zusammenführen sonst als „alles gelöscht“ - und ginge so zurück an den
     Server und an jedes andere Gerät. */
  function serverstandBrauchbar(voll) {
    var d = voll && voll.daten;
    return !!(d && typeof d === 'object' && !Array.isArray(d) && Array.isArray(d.tueren));
  }
  var beschaedigtGemeldet = {};
  function beschaedigtMelden(id, mitEigenem) {
    if (beschaedigtGemeldet[id]) { return; }
    beschaedigtGemeldet[id] = true;
    var Kern = global.AppKern;
    if (!Kern || !Kern.toast) { return; }
    Kern.toast(mitEigenem
      ? 'Ein Aufmaß lag in der gemeinsamen Ablage unvollständig vor. Es wurde nicht übernommen; der vollständige Stand dieses Geräts ersetzt es mit dem nächsten Senden.'
      : 'Ein Aufmaß in der gemeinsamen Ablage ist unvollständig und wurde hier nicht übernommen.', 'fehler');
  }

  /* Das geöffnete Aufmaß schließen, weil es nicht mehr da ist. Sonst würde
     die nächste Eingabe es als neues Aufmaß wiederbeleben. */
  function offenesSchliessen(id, wo) {
    var Kern = global.AppKern;
    if (!Kern || !Kern.Zustand || !Kern.Zustand.projekt || Kern.Zustand.projekt.id !== id) { return false; }
    var name = Kern.Zustand.projekt.kunde || Kern.Zustand.projekt.objekt || Kern.Zustand.projekt.name || 'Das Aufmaß';
    if (typeof Kern.alleDialogeSchliessen === 'function') { try { Kern.alleDialogeSchliessen(); } catch (e0) {} }
    Kern.Zustand.projekt = null;
    Kern.Zustand.ungesichert = false;
    Kern.Zustand.ansicht = 'projekte';
    if (global.Verlauf && global.Verlauf.beenden) { try { global.Verlauf.beenden(); } catch (e) {} }
    if (global.App && global.App.zeichnen) { try { global.App.zeichnen(); } catch (e2) {} }
    if (wo && Kern.toast) { Kern.toast('„' + name + '“ wurde ' + wo + ' gelöscht und hier geschlossen.', 'fehler'); }
    return true;
  }

  /* Ein Aufmaß von diesem Gerät nehmen, weil es drüben gelöscht wurde. */
  function lokalEntfernen(id, vorhanden) {
    return (vorhanden ? Store.projektLoeschen(id) : Promise.resolve())
      .then(function () { return Store.abgleichLoeschen(id); })
      .then(function () { offenesSchliessen(id, 'auf einem anderen Gerät'); });
  }

  /* ---------------------------------------------------------------- */
  /* Dasselbe Aufmaß in zwei Fenstern                                   */
  /* ---------------------------------------------------------------- */
  /* Ein anderes Fenster dieses Browsers hat gespeichert oder gelöscht
     (store.js sagt Bescheid). Hat dieses Fenster dasselbe Aufmaß geöffnet,
     zieht es den Stand nach - sonst schriebe seine nächste Speicherung den
     alten Arbeitsspeicher über die Arbeit des anderen Fensters, und der
     Abgleich sendete das auch noch als eigene Änderung. */
  var fensterGewarnt = {};
  function andereStelle(d) {
    if (!d || !d.id) { return Promise.resolve(); }
    if (d.art === 'geloescht') { offenesSchliessen(d.id, 'in einem anderen Fenster'); return Promise.resolve(); }
    if (d.art !== 'gespeichert' || !offenesProjekt(d.id)) { return Promise.resolve(); }
    var Kern = global.AppKern;
    if (!fensterGewarnt[d.id] && Kern && Kern.toast) {
      fensterGewarnt[d.id] = true;
      Kern.toast('Dieses Aufmaß ist in einem weiteren Fenster geöffnet. Änderungen von dort werden hier übernommen. ' +
        'Bitte möglichst nur in einem Fenster daran arbeiten.', 'info');
    }
    return Promise.all([Store.projektLaden(d.id), Store.abgleichLesen(d.id)]).then(function (r) {
      var db = r[0], offen = offenesProjekt(d.id);
      if (!db || !offen) { return; }
      /* Nichts Ungesichertes hier: Der Stand der Datenbank gilt. */
      if (!offenUngesichert(d.id)) {
        if (vergleichsText(offen) !== vergleichsText(db)) { speicherUebernehmen(offen, db, false); }
        return;
      }
      /* In beiden Fenstern wurde gerade gearbeitet: zusammenführen. Als
         gemeinsamer Ausgangspunkt dient der letzte abgeglichene Stand; wo
         beide dieselbe Angabe verschieden haben, bleibt die von hier. */
      var hier = JSON.parse(JSON.stringify(offen));
      var e = Z.projekte(eingelesen(r[1] && r[1].basis), eingelesen(hier), eingelesen(db));
      var fertig = Z.anwenden(e.ergebnis, e.konflikte, {});
      if (global.Model && global.Model.migriere) {
        try { fertig = global.Model.migriere(fertig); } catch (x) { /* dann unbereinigt */ }
      }
      fertig.id = d.id;
      speicherUebernehmen(offen, fertig, true);
    }).catch(function () { /* dann beim nächsten Speichern */ });
  }
  if (Store && typeof Store.beiAndererStelle === 'function') { Store.beiAndererStelle(andereStelle); }

  /* Je Aufmaß einmal je Sitzung: Es wurde drüben gelöscht, hier liegt aber
     noch ungesendete Arbeit - das Senden holt es zurück. */
  var geloeschtGemeldet = {};
  function druebenGeloeschtMelden(id, hier) {
    if (geloeschtGemeldet[id]) { return; }
    geloeschtGemeldet[id] = true;
    var Kern = global.AppKern;
    var name = (hier && (hier.kunde || hier.objekt || hier.name)) || 'Ein Aufmaß';
    if (Kern && Kern.toast) {
      Kern.toast('„' + name + '“ wurde auf einem anderen Gerät gelöscht. Hier liegen noch ungesendete Änderungen - ' +
        'mit dem Senden wird es deshalb wiederhergestellt. Soll es gelöscht bleiben, bitte hier erneut löschen.', 'fehler');
    }
  }

  /* Türnummern, die in einem Stand mehrfach vorkommen. */
  function doppelteNummern(p) {
    var gesehen = {}, doppelt = {};
    ((p && p.tueren) || []).forEach(function (t) {
      var n = String((t && t.nummer) || '').trim();
      if (!n) { return; }
      if (gesehen[n]) { doppelt[n] = true; }
      gesehen[n] = true;
    });
    return Object.keys(doppelt);
  }
  /* Haben zwei Geräte gleichzeitig eine Tür angelegt, tragen beide dieselbe
     Nummer - und die Türnummer ist die Zylindernummer. Das fällt sonst erst
     in der Plausibilitätsprüfung auf. */
  function doppelteNummernMelden(hier, server, ergebnis) {
    var vorher = {};
    doppelteNummern(hier).concat(doppelteNummern(server)).forEach(function (n) { vorher[n] = true; });
    var neu = doppelteNummern(ergebnis).filter(function (n) { return !vorher[n]; });
    var Kern = global.AppKern;
    if (!neu.length || !Kern || !Kern.toast) { return; }
    Kern.toast('Nach dem Abgleich ' + (neu.length === 1 ? 'ist die Türnummer ' + neu[0] : 'sind die Türnummern ' + neu.slice(0, 4).join(', ')) +
      ' doppelt vergeben: Auf zwei Geräten wurde gleichzeitig eine Tür angelegt. Bitte eine der beiden umnummerieren.', 'fehler');
  }

  function eintragVerarbeiten(eintrag) {
    return Promise.all([Store.projektLaden(eintrag.id), Store.abgleichLesen(eintrag.id)])
      .then(function (beides) {
        var hier = beides[0], satz = beides[1];

        /* Auf dem Server gelöscht */
        if (eintrag.geloescht) {
          /* Hier liegt noch ungesendete Arbeit: nicht wegwerfen. (Ein eigener
             Grabstein ist keine Arbeit - der ist damit erledigt; ebenso ein
             Satz, der nur noch auf seine Fotos wartet.) Das Senden stellt
             das Aufmaß drüben wieder her - das wird gesagt, nicht verschwiegen. */
          if (satz && satz.schmutzig && !satz.geloescht && !satz.nurFotos) {
            /* Vorgemerkt heißt nicht geändert: Wer nur gespeichert hat, ohne
               etwas zu ändern, hat nichts, was das Löschen aufwiegt. */
            var stand = offenesProjekt(eintrag.id) || hier;
            if (stand && vergleichsText(stand) !== vergleichsText(satz.basis || {})) {
              druebenGeloeschtMelden(eintrag.id, hier);
              return;
            }
          }
          return lokalEntfernen(eintrag.id, !!hier);
        }
        /* Hier gelöscht, drüben noch nicht angekommen: nicht wiederbeleben */
        if (satz && satz.geloescht) { return; }

        /* Schon auf dem Stand */
        if (satz && satz.version === eintrag.version && !satz.schmutzig) { return; }
        if (satz && satz.version === eintrag.version && satz.schmutzig) { return; }  /* wird gesendet */

        /* Vollständig holen */
        return anfrage('/projekte/' + encodeURIComponent(eintrag.id)).then(function (voll) {
          /* Die Anfrage hat gedauert. In der Zeit kann hier gespeichert, das
             Aufmaß geschlossen oder gelöscht worden sein - entschieden wird
             deshalb mit dem Stand von JETZT, nicht mit dem von vor der
             Anfrage. Sonst gälte eine eben gesicherte Eingabe als „nichts
             Ungesendetes“, und der Serverstand überschriebe sie spurlos. */
          return Promise.all([Store.projektLaden(eintrag.id), Store.abgleichLesen(eintrag.id)]).then(function (frisch) {
            hier = frisch[0];
            satz = frisch[1];
            if (satz && satz.geloescht) { return; }   /* inzwischen hier gelöscht */
            if (!serverstandBrauchbar(voll)) {
              /* Nichts übernehmen. Liegt hier ein vollständiger Stand, wird er
                 zum Senden vorgemerkt - auf der Version des Servers, damit er
                 den unvollständigen dort ersetzt. */
              beschaedigtMelden(eintrag.id, !!hier);
              if (!hier) { return; }
              return satzSchreiben(eintrag.id, (voll && voll.version) || eintrag.version || 0, satz ? satz.basis : null, true);
            }
            /* Abgelegt wird unter der Kennung, unter der gefragt wurde - nie
               unter einer, die im Inhalt steht: Die könnte die eines ganz
               anderen Aufmaßes sein, das dieses Gerät dann überschriebe. */
            voll.daten.id = eintrag.id;
            if (!hier) {
              /* Ganz neu für dieses Gerät */
              return Store.projektSpeichern(voll.daten, { vomAbgleich: true }).then(function () {
                return satzSchreiben(eintrag.id, voll.version, voll.daten, false);
              }).then(function () { return fotosHolen(eintrag.id, voll.daten); })
                .then(function () { return offenesMitziehen(eintrag.id); });
            }
            /* Eine Eingabe, die gerade erst gemacht und noch nicht gesichert
               wurde, zählt als eigene Arbeit - auch wenn die Datenbank noch
               nichts davon weiß. Sonst würde der Serverstand die Datenbank
               überschreiben, der Autosave kurz darauf den alten Speicherstand
               zurückschreiben, und die fremde Änderung wäre ohne Rückfrage
               verloren. Der Prüflauf im Browser hat genau das gezeigt. */
            var ungesendet = (satz && satz.schmutzig) || offenUngesichert(eintrag.id);
            /* Ein geöffnetes Aufmaß nimmt immer den Zusammenführungsweg -
               auch ohne eigene Änderungen. Der Direktweg schreibt erst die
               Datenbank und zieht dann den Speicher nach; wird genau in
               dieser Lücke getippt, bliebe der Speicher auf dem alten Stand
               und der Autosave schriebe ihn über den Serverstand zurück.
               Die Zusammenführung arbeitet dagegen mit dem Speicherstand und
               bringt das Ergebnis in einem Zug hinein. */
            if (!ungesendet && !offenesProjekt(eintrag.id)) {
              /* Hier liegt nichts Ungesendetes: Serverstand übernehmen. Die Bilder,
                 die hier schon liegen, kommen mit - sonst wären bis zum Nachladen
                 alle Fotos leer und jedes würde erneut geholt. */
              bilddatenUebernehmen(voll.daten, hier);
              return Store.projektSpeichern(voll.daten, { vomAbgleich: true }).then(function () {
                return satzSchreiben(eintrag.id, voll.version, voll.daten, false);
              }).then(function () {
                /* Wurde das Aufmaß in der Zwischenzeit geöffnet (die Entscheidung oben
                   fiel vor dem Schreiben), hat der Speicher womöglich den alten Stand
                   samt neuer Eingabe: dann zusammenführen statt überspringen. */
                var jetztOffen = offenesProjekt(eintrag.id);
                if (jetztOffen) { return zusammenfuehren(JSON.parse(JSON.stringify(jetztOffen)), satz || { basis: null, version: 0 }, voll); }
                return fotosHolen(eintrag.id, voll.daten).then(function () { return offenesMitziehen(eintrag.id); });
              });
            }
            /* Beide Seiten haben gearbeitet: gegen den frischesten eigenen Stand */
            var offen = offenesProjekt(eintrag.id);
            var lokal = offen ? JSON.parse(JSON.stringify(offen)) : hier;
            return zusammenfuehren(lokal, satz || { basis: null, version: 0 }, voll);
          });
        });
      });
  }

  /* Vor dem Zusammenführen alle drei Stände gleich einlesen: Sonst zählt
     etwa eine Zahl 3 gegen den Text "3" als Änderung und wird zum Konflikt. */
  function eingelesen(p) {
    if (!p || !Object.keys(p).length || !global.Model || !global.Model.migriere) { return p || {}; }
    return global.Model.migriere(JSON.parse(JSON.stringify(p)));
  }

  function zusammenfuehren(hier, satz, voll) {
    /* Ist das Aufmaß geöffnet, zählt der Speicher in genau diesem
       Augenblick - nicht eine Kopie, die vor einer Anfrage ans Netz
       gezogen wurde. Zwischen dieser Kopie, der Zusammenführung und der
       Übernahme in den Speicher wartet nichts: So kann keine Eingabe
       dazwischenrutschen, die im Ergebnis fehlte und beim Übernehmen
       zurückgedreht würde. */
    if (!serverstandBrauchbar(voll)) {
      beschaedigtMelden(hier.id, true);
      return satzSchreiben(hier.id, (voll && voll.version) || satz.version || 0, satz.basis, true);
    }
    voll.daten.id = hier.id;
    var offen = offenesProjekt(hier.id);
    if (offen) { hier = JSON.parse(JSON.stringify(offen)); }
    var e = Z.projekte(eingelesen(satz.basis), eingelesen(hier), eingelesen(voll.daten));
    if (e.konflikte.length) {
      konfliktMerken(hier, e, voll, satz.basis || {});
      return;
    }
    /* Das Ergebnis durch dieselbe Überführung schicken wie jeden geladenen
       Stand. Zwei für sich saubere Stände können zusammen etwas ergeben,
       das es so nicht geben darf: ein Kreuz zu einer Tür, die die andere
       Seite gelöscht hat, oder ein „gleichschließend mit“ auf eine Tür, die
       es nicht mehr gibt. Sonst ginge das so an den Server und würde erst
       beim nächsten Öffnen bereinigt. */
    if (global.Model && global.Model.migriere) {
      try { e.ergebnis = global.Model.migriere(e.ergebnis); } catch (x) { /* dann unbereinigt */ }
    }
    doppelteNummernMelden(hier, voll.daten, e.ergebnis);
    /* Sauber zusammengeführt: lokal sichern und zum Senden vormerken.
     *
     * Als Basis gilt ab jetzt der Serverstand, gegen den zusammengeführt
     * wurde - nicht mehr die alte Basis. Sonst sähen die eben übernommenen
     * fremden Änderungen beim nächsten Vergleich wie eigene aus, und wenn
     * die andere Seite dieselbe Angabe gleich noch einmal ändert, gäbe es
     * eine Rückfrage zu etwas, das man nie angefasst hat. Der Prüflauf mit
     * zwei Geräten hat genau das gezeigt. */
    e.ergebnis.id = hier.id;
    /* Gab es hier gar keine eigene Arbeit (nur ein geöffnetes Aufmaß), ist
       das Ergebnis der Serverstand - dann gibt es nichts zu senden. */
    var meinText = vergleichsText(hier);
    var eigeneArbeit = meinText !== vergleichsText(satz.basis || {}) && meinText !== vergleichsText(voll.daten);
    /* Zuerst der Speicher - sofort, auch mitten in einer Eingabe. Was im
       Aufmaß steht, war in der Kopie und steckt im Ergebnis; was gerade
       erst getippt wird und noch nicht im Aufmaß steht (eine Tür im
       Formular), bleibt unberührt. Bliebe der Speicher hier zurück, weil
       gerade getippt wird, schriebe die nächste Speicherung den alten
       Speicherstand über die Datenbank und dann über den Server: Die
       fremden Änderungen - etwa eine eben auf dem anderen Gerät angelegte
       Gliederung - wären überall weg, als wären sie hier gelöscht worden.
       Genau das ist passiert. */
    /* Drüben gelöscht (das erfährt das Senden als Konflikt): Ohne eigene
       Arbeit bleibt es gelöscht - auch hier. Sonst läge auf diesem Gerät ein
       gewöhnlich aussehendes Aufmaß, das auf dem Server im Papierkorb ist,
       und die nächste Eingabe holte es zurück. Mit eigener Arbeit wird es
       wiederhergestellt, und das wird gesagt. */
    if (voll.geloescht && !eigeneArbeit) { return lokalEntfernen(hier.id, true); }
    if (voll.geloescht) { druebenGeloeschtMelden(hier.id, hier); }
    if (offen) { speicherUebernehmen(offen, e.ergebnis, eigeneArbeit); }
    return Store.projektSpeichern(e.ergebnis, { vomAbgleich: true }).then(function () {
      /* Wartete der Satz nur noch auf seine Fotos, wartet er weiter. */
      return satzSchreiben(hier.id, voll.version, voll.daten, eigeneArbeit || !!satz.nurFotos, '', !eigeneArbeit && !!satz.nurFotos);
    }).then(function () { return fotosHolen(hier.id, voll.daten); });
  }

  /* Zwei Stände inhaltlich vergleichen: ohne Bilddaten (die Basis trägt nie
     welche), ohne den Zeitstempel des Speicherns und nach derselben
     Überführung - sonst sähe jedes Foto und jedes nachgetragene Vorgabefeld
     wie eigene Arbeit aus, und zwei Geräte mit demselben offenen Aufmaß
     schöben sich den Stand endlos hin und her. */
  function vergleichsText(p) {
    var kopie;
    try { kopie = ohneBilddaten(global.Model.migriere(JSON.parse(JSON.stringify(p || {})))); }
    catch (e) { kopie = ohneBilddaten(JSON.parse(JSON.stringify(p || {}))); }
    delete kopie.geaendert;
    delete kopie.schemaVersion;
    return JSON.stringify(kopie);
  }
  /* Bilddaten aus einem vorhandenen Stand in einen Serverstand übernehmen (nach Fotokennung). */
  function bilddatenUebernehmen(ziel, quelle) {
    if (!ziel || !quelle) { return ziel; }
    var bilder = {};
    fotoListe(quelle).forEach(function (x) { if (x.foto.dataUrl) { bilder[x.foto.id] = x.foto.dataUrl; } });
    fotosEintragen(ziel, bilder);
    return ziel;
  }

  function konfliktMerken(hier, e, voll, basis) {
    var vorhanden = -1;
    zustand.konflikte.forEach(function (x, i) { if (x.projektId === hier.id) { vorhanden = i; } });
    var satz = {
      projektId: hier.id,
      name: hier.kunde || hier.name || 'Aufmaß',
      konflikte: e.konflikte,
      ergebnis: e.ergebnis,
      basis: basis || {},
      serverVersion: voll.version,
      serverDaten: voll.daten,
      wer: voll.geaendertVon || 'eine andere Stelle'
    };
    if (vorhanden >= 0) { zustand.konflikte[vorhanden] = satz; }
    else { zustand.konflikte.push(satz); }
    melden();
  }

  /** Die Entscheidungen des Benutzers übernehmen und senden. */
  function konfliktAufloesen(projektId, wahl) {
    var satz = null;
    zustand.konflikte.forEach(function (x) { if (x.projektId === projektId) { satz = x; } });
    if (!satz) { return Promise.resolve(false); }

    var fertig;
    var offen = offenesProjekt(projektId);
    var vorbereitet;
    if (offen) {
      /* Seit der Rückfrage wurde womöglich weitergearbeitet. Deshalb noch
         einmal gegen den Speicher von jetzt zusammenführen, die
         Entscheidungen darauf anwenden und sofort übernehmen - ohne
         Wartezeit dazwischen. Eine Angabe, über die erst seitdem Streit
         entstand, bleibt in der eigenen Fassung. */
      var frisch = JSON.parse(JSON.stringify(offen));
      var e = Z.projekte(eingelesen(satz.basis), eingelesen(frisch), eingelesen(satz.serverDaten));
      fertig = Z.anwenden(e.ergebnis, e.konflikte, wahl || {});
      fertig.id = projektId;
      speicherUebernehmen(offen, fertig, true);
      vorbereitet = Promise.resolve();
    } else {
      /* Nicht geöffnet: Die Datenbank hat den Stand von jetzt - auch Eingaben
         zwischen der letzten Rückfrage und dem Schließen. Dagegen auflösen,
         nicht gegen das Ergebnis des letzten Takts. */
      vorbereitet = Store.projektLaden(projektId).then(function (ausDb) {
        var e2 = Z.projekte(eingelesen(satz.basis), eingelesen(ausDb || satz.ergebnis), eingelesen(satz.serverDaten));
        fertig = Z.anwenden(e2.ergebnis, e2.konflikte, wahl || {});
        fertig.id = projektId;
      });
    }
    return vorbereitet.then(function () { return Store.projektSpeichern(fertig, { vomAbgleich: true }); })
      .then(function () {
        /* Als Basis gilt jetzt der Serverstand: Darauf baut das Senden auf. */
        return satzSchreiben(projektId, satz.serverVersion, satz.serverDaten, true);
      })
      .then(function () {
        zustand.konflikte = zustand.konflikte.filter(function (x) { return x.projektId !== projektId; });
        melden();
        /* War das Aufmaß beim Auflösen nicht geöffnet, wurde es womöglich
           seither geöffnet: dann jetzt nachziehen. Ein geöffnetes hat die
           Entscheidung schon oben bekommen. */
        if (!offen) { return offenesMitziehen(projektId, true, fertig); }
      })
      .then(function () { return jetzt(); })
      .then(function () { return true; });
  }

  /* --- Was muss hier weg? --- */
  function senden() {
    return Store.abgleichAlle().then(function (saetze) {
      var reihe = Promise.resolve(), gescheitert = null, abbruch = false;
      var gehalten = gehalteneLesen();
      (saetze || []).filter(function (s) { return s && s.schmutzig && !hatEigen(gehalten, s.id); }).forEach(function (s) {
        reihe = reihe.then(function () {
          if (abbruch) { return; }
          return Promise.resolve().then(function () { return s.geloescht ? loeschungSenden(s.id) : einesSenden(s); })
            .catch(function (f) {
              /* Ohne Netz oder ohne Anmeldung scheitert auch jedes weitere. */
              if (!f || !f.status || f.status === 401) { abbruch = true; gescheitert = f; return; }
              /* Alles andere betrifft dieses eine Aufmaß (zu groß, vom Server
                 nicht lesbar, ein Fehler dort): Die übrigen gehen trotzdem
                 raus. Vorher blieb hinter einem solchen Aufmaß alles liegen -
                 bei jedem Durchgang wieder. */
              if (!gescheitert) { gescheitert = f; }
              return sendefehlerMerken(s, f);
            });
        });
      });
      return reihe.then(function () { if (gescheitert) { throw gescheitert; } });
    });
  }

  /* Die Meldung nennt das Aufmaß beim Namen; eine Ablehnung durch den
     Server bleibt außerdem am Satz stehen. */
  function sendefehlerMerken(s, f) {
    return Store.projektLaden(s.id).then(function (p) {
      var name = (p && (p.kunde || p.objekt || p.name)) || 'Ein Aufmaß';
      try { f.message = '„' + name + '“ ließ sich nicht senden: ' + f.message; } catch (e) {}
      if (!(f.status >= 400 && f.status < 500)) { return; }
      return Store.abgleichLesen(s.id).then(function (jetzt) {
        if (!jetzt || jetzt.geloescht) { return; }
        jetzt.fehler = String(f.message || '');
        return Store.abgleichSchreiben(jetzt);
      });
    }).catch(function () { /* die Meldung ist Beiwerk */ });
  }

  /* Ein lokal gelöschtes Aufmaß drüben löschen. Scheitert es am Netz,
     bleibt der Grabstein liegen und es wird beim nächsten Durchgang
     erneut versucht - wie bei jeder anderen Änderung. */
  function loeschungSenden(id) {
    return Store.abgleichLesen(id).then(function (satz) {
      /* Mit der Version, die hier gelöscht wurde: Hat inzwischen jemand anderes
         gespeichert, löscht der Server nicht über dessen Arbeit hinweg. */
      var version = satz && satz.version ? '?basisVersion=' + encodeURIComponent(satz.version) : '';
      return anfrage('/projekte/' + encodeURIComponent(id) + version, { methode: 'DELETE' });
    })
      .then(function () { return Store.abgleichLoeschen(id); })
      .catch(function (f) {
        /* Drüben nie angekommen: dort gibt es nichts zu löschen. */
        if (f && f.status === 404) { return Store.abgleichLoeschen(id); }
        /* Drüben inzwischen geändert: nicht gelöscht - das Aufmaß kommt mit
           der fremden Änderung zurück, und man sieht es. */
        if (f && f.status === 409) {
          return Store.abgleichLoeschen(id).then(function () { return zurueckholen(id); }).then(function () {
            var Kern = global.AppKern;
            if (Kern && Kern.toast) { Kern.toast('Ein gelöschtes Aufmaß wurde inzwischen auf einem anderen Gerät geändert und deshalb nicht gelöscht. Es ist wieder da.', 'fehler'); }
            if (global.App && global.App.zeichnen) { try { global.App.zeichnen(); } catch (e) {} }
          });
        }
        /* Nicht erlaubt - nur Zuständige dürfen löschen. Dann kommt das
           Aufmaß hierher ZURÜCK, und zwar sofort: Sonst wäre es auf diesem
           Gerät weg und auf allen anderen da, und tauchte irgendwann still
           wieder auf. So sieht man gleich, dass man es nicht löschen darf. */
        if (f && f.status === 403) {
          return Store.abgleichLoeschen(id).then(function () { return zurueckholen(id); });
        }
        throw f;   /* Netz: beim nächsten Durchgang erneut */
      });
  }

  /* Den Serverstand eines Aufmaßes wiederherstellen (samt Fotos). */
  function zurueckholen(id) {
    return Promise.all([anfrage('/projekte/' + encodeURIComponent(id)), Store.projektLaden(id)]).then(function (beides) {
      var voll = beides[0];
      if (!voll || !voll.daten || voll.geloescht) { return; }
      if (!serverstandBrauchbar(voll)) { return; }
      voll.daten.id = id;
      bilddatenUebernehmen(voll.daten, beides[1]);
      return Store.projektSpeichern(voll.daten, { vomAbgleich: true })
        .then(function () { return satzSchreiben(id, voll.version, voll.daten, false); })
        .then(function () { return fotosHolen(id, voll.daten); });
    }).catch(function () { /* dann beim nächsten Abholen */ });
  }

  function einesSenden(satz) {
    /* Für dieses Projekt steht eine Frage offen: erst klären lassen. */
    var fraglich = zustand.konflikte.some(function (x) { return x.projektId === satz.id; });
    if (fraglich) { return Promise.resolve(); }

    /* Für ein geöffnetes Aufmaß zählt der Speicher, nicht die Datenbank:
       Dort steht die neueste Eingabe, gesichert oder noch nicht. */
    var offen = offenesProjekt(satz.id);
    return (offen ? Promise.resolve(JSON.parse(JSON.stringify(offen))) : Store.projektLaden(satz.id)).then(function (projekt) {
      /* Kein Projekt mehr, aber auch kein Grabstein: Altlast, aufräumen */
      if (!projekt) { return Store.abgleichLoeschen(satz.id); }

      /* Das Aufmaß selbst ist schon drüben, nur seine Fotos fehlen noch
         (siehe unten): dann nur die Fotos - ohne das Aufmaß ein zweites Mal
         zu speichern und alle anderen Geräte dafür zu wecken. */
      if (satz.nurFotos && satz.version) {
        return fotosSenden(satz.id, projekt).then(function () {
          return Store.abgleichLesen(satz.id).then(function (jetzt) {
            if (!jetzt || jetzt.geloescht || !jetzt.nurFotos || jetzt.zuletzt !== satz.zuletzt) { return; }
            return satzSchreiben(satz.id, jetzt.version, jetzt.basis, false);
          });
        });
      }

      /* Erst das Aufmaß, dann die Fotos - nicht umgekehrt.
       *
       * Ein Foto gehört immer zu einem Aufmaß, und der Server nimmt nur
       * Fotos zu einem Aufmaß an, das er kennt. Ein neu angelegtes Aufmaß
       * mit Fotos (der Normalfall vor Ort) muss also zuerst ankommen. */
      return anfrage('/projekte/' + encodeURIComponent(satz.id), {
        methode: 'PUT',
        json: { daten: ohneBilddaten(projekt), basisVersion: satz.version || 0 }
      }).then(function (antwort) {
        /* Das Aufmaß ist angekommen. Scheitert jetzt ein Foto (Netz weg,
           Server überlastet), muss das Gerät es beim nächsten Durchgang
           erneut versuchen. Vorher blieb der Satz dann auf der alten Version
           stehen, der nächste Durchgang hielt den Serverstand für fremde
           Arbeit, fand „nichts Eigenes“ und hakte ab - das Foto wurde nie
           mehr gesendet, und kein Gerät außer diesem bekam es je zu sehen. */
        return fotosSenden(satz.id, projekt).then(function () { return null; }, function (f) {
          return f || new Error('Ein Foto ließ sich nicht übertragen.');
        }).then(function (fotoFehler) { return { antwort: antwort, fotoFehler: fotoFehler }; });
      }).then(function (r) {
        var antwort = r.antwort;
        /* Während der Übertragung kann weitergearbeitet oder gelöscht worden
           sein: den Satz neu lesen, statt ihn mit dem alten zu überschreiben. */
        return Store.abgleichLesen(satz.id).then(function (jetzt) {
          if (jetzt && jetzt.geloescht) {
            /* Gelöscht, während gesendet wurde: Der Grabstein gilt für den
               eben gesendeten Stand. */
            jetzt.version = antwort.version;
            return Store.abgleichSchreiben(jetzt);
          }
          if (!jetzt) {
            return Store.projektLaden(satz.id).then(function (da) {
              if (da) { return satzSchreiben(satz.id, antwort.version, ohneBilddaten(projekt), true); }
              return Store.abgleichSchreiben({ id: satz.id, version: antwort.version, basis: null, schmutzig: true,
                geloescht: true, fehler: '', zuletzt: new Date().toISOString() });
            });
          }
          /* Seit dem Lesen gespeichert: bleibt zum Senden vorgemerkt */
          var weiter = jetzt.zuletzt !== satz.zuletzt;
          /* Fehlen nur die Fotos, bleibt der Satz ebenfalls vorgemerkt - mit
             der NEUEN Version und dem Vermerk, dass nur sie ausstehen. */
          return satzSchreiben(satz.id, antwort.version, ohneBilddaten(projekt), weiter || !!r.fotoFehler, '', !weiter && !!r.fotoFehler);
        }).then(function () {
          if (r.fotoFehler) { try { r.fotoFehler.vomFoto = true; } catch (e) {} throw r.fotoFehler; }
        });
      }).catch(function (f) {
        if (f && f.vomFoto) { throw f; }
        if (f && f.status === 409 && f.daten && f.daten.server) {
          /* In der Zwischenzeit hat jemand anderes gespeichert - außer, das
             Aufmaß wurde hier inzwischen gelöscht: dann nicht wiederbeleben. */
          return Promise.all([Store.abgleichLesen(satz.id), Store.projektLaden(satz.id)]).then(function (r) {
            var jetzt = r[0], da = r[1];
            if (jetzt && jetzt.geloescht) { return; }
            if (!jetzt && !da && !offenesProjekt(satz.id)) { return; }   /* gelöscht und schon erledigt */
            return zusammenfuehren(projekt, satz, f.daten.server);
          });
        }
        if (f && f.status === 403) {
          return satzSchreiben(satz.id, satz.version, satz.basis, true, f.message);
        }
        throw f;
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /* Fotos                                                             */
  /* ---------------------------------------------------------------- */
  function fotoListe(projekt) {
    var aus = [];
    ((projekt && Array.isArray(projekt.tueren)) ? projekt.tueren : []).forEach(function (t) {
      ((t && Array.isArray(t.fotos)) ? t.fotos : []).forEach(function (f) { if (f && f.id) { aus.push({ foto: f, tuerId: t.id }); } });
    });
    return aus;
  }

  function ohneBilddaten(projekt) {
    var kopie = JSON.parse(JSON.stringify(projekt));
    (Array.isArray(kopie.tueren) ? kopie.tueren : []).forEach(function (t) {
      ((t && Array.isArray(t.fotos)) ? t.fotos : []).forEach(function (f) { if (f) { f.dataUrl = ''; } });
    });
    return kopie;
  }

  function fotosSenden(projektId, projekt) {
    var hier = fotoListe(projekt).filter(function (x) { return x.foto.dataUrl; });
    if (!hier.length) { return Promise.resolve(); }

    return anfrage('/projekte/' + encodeURIComponent(projektId) + '/fotos')
      .catch(function () { return { fotos: [] }; })
      .then(function (d) {
        var dort = {};
        ((d && d.fotos) || []).forEach(function (id) { dort[id] = true; });
        var reihe = Promise.resolve();
        hier.filter(function (x) { return !dort[x.foto.id]; }).forEach(function (x) {
          reihe = reihe.then(function () { return einFotoSenden(projektId, x); });
        });
        return reihe;
      });
  }

  function einFotoSenden(projektId, x) {
    var teile = /^data:([^;]+);base64,(.*)$/.exec(x.foto.dataUrl || '');
    if (!teile) { return Promise.resolve(); }
    var roh = atob(teile[2]);
    var bytes = new Uint8Array(roh.length);
    for (var i = 0; i < roh.length; i++) { bytes[i] = roh.charCodeAt(i); }
    return anfrage('/fotos/' + encodeURIComponent(x.foto.id)
        + '?projekt=' + encodeURIComponent(projektId) + '&tuer=' + encodeURIComponent(x.tuerId || ''), {
      methode: 'PUT', typ: teile[1], koerper: bytes
    }).catch(function (f) {
      /* Ein einzelnes Foto darf den ganzen Abgleich nicht aufhalten: Lehnt
         der Server es ab (zu groß, falsches Format), hilft kein zweiter
         Versuch. Verschwiegen wird es aber nicht - sonst hielte man das Foto
         für gesichert, während es nur auf diesem Gerät liegt. */
      if (f && f.status && f.status < 500 && f.status !== 401) { fotoAbgelehntMelden(x, f); return null; }
      throw f;
    });
  }

  var fotoAbgelehnt = {};
  function fotoAbgelehntMelden(x, f) {
    var id = x && x.foto && x.foto.id;
    if (!id || fotoAbgelehnt[id]) { return; }
    fotoAbgelehnt[id] = true;
    var Kern = global.AppKern;
    if (Kern && Kern.toast) {
      Kern.toast('Ein Foto wurde von der gemeinsamen Ablage nicht angenommen und liegt nur auf diesem Gerät: ' +
        ((f && f.message) || 'unbekannter Grund'), 'fehler');
    }
  }

  var fotosNachholen = {};   /* projektId -> { zeit, versuche } */
  function fotosNachholenLauf() {
    var jetztMs = Date.now(), reihe = Promise.resolve();
    Object.keys(fotosNachholen).forEach(function (id) {
      /* Die ersten Male beim nächsten Takt, danach höchstens einmal je Minute */
      var x = fotosNachholen[id];
      if (x.versuche >= 3 && jetztMs - x.zeit < 60000) { return; }
      if (x.versuche >= 50) { delete fotosNachholen[id]; return; }
      reihe = reihe.then(function () { return fotosHolen(id).catch(function () {}); });
    });
    return reihe;
  }

  function fotosHolen(projektId, daten) {
    return Store.projektLaden(projektId).then(function (projekt) {
      if (!projekt) { return; }
      var fehlend = fotoListe(projekt).filter(function (x) { return !x.foto.dataUrl; });
      if (!fehlend.length) { return; }

      var geholt = {};
      var reihe = Promise.resolve();
      fehlend.forEach(function (x) {
        reihe = reihe.then(function () {
          return anfrage('/fotos/' + encodeURIComponent(x.foto.id), { roh: true })
            .then(function (blob) { return blobAlsDataUrl(blob); })
            .then(function (url) { geholt[x.foto.id] = url; })
            .catch(function () { /* Foto fehlt serverseitig: Eintrag bleibt ohne Bild */ });
        });
      });
      return reihe.then(function () {
        /* Ein Foto, das drüben (noch) fehlt - etwa weil es nach der Version
           hochgeladen wurde -, wird bei den nächsten Takten erneut versucht. */
        if (fehlend.some(function (x) { return !geholt[x.foto.id]; })) {
          var vorher = fotosNachholen[projektId];
          fotosNachholen[projektId] = { zeit: Date.now(), versuche: vorher ? vorher.versuche + 1 : 1 };
        } else { delete fotosNachholen[projektId]; }
        if (!Object.keys(geholt).length) { return; }
        /* Der Download dauert; in der Zeit kann ein Autosave gelaufen sein.
           Deshalb erst jetzt den Stand aus der Datenbank nehmen und nur die
           Bilddaten nachtragen - und dasselbe im Speicher, falls das Aufmaß
           gerade offen ist. */
        return Store.projektLaden(projektId).then(function (frisch) {
          if (!frisch) { return; }
          fotosEintragen(frisch, geholt);
          var Kern = global.AppKern;
          if (Kern && Kern.Zustand && Kern.Zustand.projekt && Kern.Zustand.projekt.id === projektId) {
            fotosEintragen(Kern.Zustand.projekt, geholt);
            if (!Kern.Zustand.ungesichert && global.App && global.App.zeichnen) {
              try { global.App.zeichnen(); } catch (e) {}
            }
          }
          return Store.projektSpeichern(frisch, { vomAbgleich: true });
        });
      });
    });
  }

  function fotosEintragen(projekt, geholt) {
    fotoListe(projekt).forEach(function (x) {
      if (!x.foto.dataUrl && geholt[x.foto.id]) { x.foto.dataUrl = geholt[x.foto.id]; }
    });
  }

  function blobAlsDataUrl(blob) {
    return new Promise(function (fertig, schief) {
      var leser = new FileReader();
      leser.onload = function () { fertig(leser.result); };
      leser.onerror = schief;
      leser.readAsDataURL(blob);
    });
  }

  /* ----------------------------------------------------------------
   * Ein gerade geöffnetes Aufmaß mitziehen
   *
   * Der Abgleich schreibt in die Datenbank. Ist dasselbe Aufmaß aber
   * gerade geöffnet, hält die Oberfläche eine eigene Fassung im Speicher.
   * Würde die nicht mitgezogen, sähe man weiter den alten Stand - und die
   * nächste Speicherung würde das Zusammengeführte wieder überschreiben.
   *
   * Die Übernahme geschieht AN ORT UND STELLE: Die Oberfläche hält auch
   * Verweise auf einzelne Türen (ein offener Türdialog zum Beispiel).
   * Würde das Projekt als Ganzes ersetzt, zeigten diese Verweise ins
   * Leere und Eingaben liefen ins Nichts.
   * ---------------------------------------------------------------- */
  /* Schlüssel, die nie aus Daten kommen dürfen: Sie würden nicht in das
     Objekt, sondern in dessen Bauplan schreiben. (Bewusst als Vergleich,
     nicht als Nachschlagetabelle: In einem Objekt-Literal setzt
     "__proto__:" den Bauplan, statt einen Eintrag anzulegen.) */
  function schluesselErlaubt(k) { return k !== '__proto__' && k !== 'constructor' && k !== 'prototype'; }

  function inPlatzUebernehmen(ziel, quelle) {
    if (!ziel || !quelle || typeof ziel !== 'object' || typeof quelle !== 'object') { return; }
    Object.keys(ziel).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(quelle, k)) { delete ziel[k]; }
    });
    Object.keys(quelle).forEach(function (k) {
      if (!schluesselErlaubt(k)) { return; }
      var q = quelle[k], z = ziel[k];
      if (Array.isArray(q) && Array.isArray(z) && q.length && q[0] && q[0].id) {
        var bekannt = {};
        z.forEach(function (x) { if (x && x.id) { bekannt[x.id] = x; } });
        var neueFolge = q.map(function (x) {
          if (x && x.id && bekannt[x.id]) { inPlatzUebernehmen(bekannt[x.id], x); return bekannt[x.id]; }
          return x;
        });
        z.length = 0;
        neueFolge.forEach(function (x) { z.push(x); });
        return;
      }
      if (q && typeof q === 'object' && !Array.isArray(q) && z && typeof z === 'object' && !Array.isArray(z)) {
        inPlatzUebernehmen(z, q);
        return;
      }
      ziel[k] = q;
    });
  }

  /**
   * @param erzwingen  auch bei ungesicherter Eingabe übernehmen - nur dann,
   *                   wenn 'daten' diese Eingabe bereits enthält (Ergebnis
   *                   einer Zusammenführung mit dem Speicherstand)
   * @param daten      der zu übernehmende Stand; fehlt er, die Datenbank
   */
  function offenesMitziehen(id, erzwingen, daten) {
    var Kern = global.AppKern;
    if (!Kern || !Kern.Zustand || !Kern.Zustand.projekt) { return Promise.resolve(); }
    if (Kern.Zustand.projekt.id !== id) { return Promise.resolve(); }
    /* Nicht mitten in eine laufende Eingabe hineinschreiben - außer das
       Ergebnis enthält sie schon. */
    if (!erzwingen && (Kern.Zustand.ungesichert || Kern.Zustand.speichertGerade)) { return Promise.resolve(); }
    return (daten ? Promise.resolve(daten) : Store.projektLaden(id)).then(function (frisch) {
      if (!frisch) { return; }
      speicherUebernehmen(Kern.Zustand.projekt, frisch, erzwingen);
    });
  }

  /* Einen Stand in das geöffnete Aufmaß übernehmen - an Ort und Stelle,
     ohne Wartezeit. Wer das aufruft, hat 'daten' aus dem Speicher von
     eben abgeleitet; dazwischen darf nichts gewartet haben. */
  function speicherUebernehmen(ziel, daten, geaendert) {
    var Kern = global.AppKern;
    inPlatzUebernehmen(ziel, daten);
    /* Der Verlauf beginnt neu: Seine Stände stammen von vor der
       Zusammenführung. Ein „Zurück“ dorthin nähme fremde Änderungen
       zurück - und sendete das als eigene Arbeit an den Server. */
    if (global.Verlauf && global.Verlauf.beginnen) {
      try { global.Verlauf.beginnen(ziel); } catch (e) {}
    }
    /* Was jetzt im Speicher steht, muss auch in die Datenbank - der
       nächste Autosave erledigt das. */
    if (geaendert && Kern && typeof Kern.alsGeaendertMarkieren === 'function') {
      try { Kern.alsGeaendertMarkieren(); } catch (e) {}
    }
    if (global.App && global.App.zeichnen) {
      try { global.App.zeichnen(); } catch (e) {}
    }
  }

  /* ---------------------------------------------------------------- */
  /* Zustand und Takt                                                  */
  /* ---------------------------------------------------------------- */
  function satzSchreiben(id, version, basis, schmutzig, fehler, nurFotos) {
    return Store.abgleichSchreiben({
      id: id,
      /* Das Aufmaß ist drüben, nur Fotos stehen noch aus (siehe einesSenden) */
      nurFotos: !!(schmutzig && nurFotos),
      version: version || 0,
      /* Die Basis trägt nie Bilddaten: Sie dient nur dem Vergleich, und
         mit Fotos wüchse sie auf viele Megabyte je Aufmaß. Wer hier einen
         Stand mit frisch übernommenen Bildern hereinreicht, bekommt ihn
         deshalb abgespeckt abgelegt. */
      basis: basis ? ohneBilddaten(basis) : null,
      schmutzig: !!schmutzig,
      fehler: fehler || '',
      zuletzt: new Date().toISOString()
    });
  }

  /** Vom Werkzeug nach jedem Speichern aufzurufen. */
  function projektGeaendert(projekt) {
    if (!projekt || !projekt.id) { return Promise.resolve(); }
    /* Wer angemeldet an einem zurückgehaltenen Aufmaß weiterarbeitet,
       übernimmt es damit: Seine Arbeit soll nicht liegen bleiben. */
    if (zustand.angemeldet) { nichtMehrHalten(projekt.id); }
    return Store.abgleichLesen(projekt.id).then(function (satz) {
      return Store.abgleichSchreiben({
        id: projekt.id,
        version: satz ? satz.version : 0,
        basis: satz ? satz.basis : null,
        schmutzig: true,
        fehler: '',
        zuletzt: new Date().toISOString()
      });
    }).then(function () {
      return offeneZaehlen();
    }).then(function () {
      melden();
      if (!zustand.angemeldet) { return; }
      if (sendeUhr) { clearTimeout(sendeUhr); }
      sendeUhr = setTimeout(function () { sendeUhr = null; jetzt(); }, VERZUG_SENDEN);
    });
  }

  /**
   * Ein lokal gelöschtes Projekt auch drüben löschen.
   *
   * Zuerst wird ein Grabstein abgelegt, dann gesendet. Ohne Netz bleibt
   * der Grabstein liegen und geht mit dem nächsten Durchgang raus. Vorher
   * ging die Löschung ohne Netz verloren - und das Aufmaß kam beim
   * nächsten Abgleich sogar zurück. Der Prüflauf mit zwei Geräten hat es
   * gezeigt.
   */
  function projektGeloescht(id) {
    nichtMehrHalten(id);
    return Store.abgleichLesen(id).then(function (satz) {
      /* Nie auf dem Server gewesen: drüben gibt es nichts zu löschen */
      if (!satz || !satz.version) { return Store.abgleichLoeschen(id).then(function () { return false; }); }
      return Store.abgleichSchreiben({
        id: id, version: satz.version, basis: null, schmutzig: true, geloescht: true,
        fehler: '', zuletzt: new Date().toISOString()
      }).then(function () { return true; });
    }).then(function (offen) {
      if (!offen || !zustand.angemeldet) { return; }
      return loeschungSenden(id).catch(function () { /* bleibt als Grabstein liegen */ });
    }).then(function () { return offeneZaehlen(); })
      .then(function () { melden(); });
  }

  function offeneZaehlen() {
    return Store.abgleichAlle().then(function (s) {
      zustand.offen = (s || []).filter(function (x) { return x && x.schmutzig; }).length;
      return zustand.offen;
    });
  }

  /**
   * Wer ist für dieses Aufmaß zuständig?
   *
   * Gefragt wird nur, wenn das Aufmaß überhaupt schon auf dem Server
   * liegt. Sonst gäbe es eine Fehlantwort auf eine Frage, deren Antwort
   * man schon kennt: Es ist eben noch nicht abgeglichen.
   */
  function zustaendigeLesen(projektId) {
    return Store.abgleichLesen(projektId).then(function (satz) {
      if (!satz || !satz.version) {
        return { abgeglichen: false, zustaendige: [] };
      }
      return anfrage('/projekte/' + encodeURIComponent(projektId)).then(function (d) {
        return { abgeglichen: true, zustaendige: (d && d.zustaendige) || [] };
      });
    }).catch(function () { return { abgeglichen: false, zustaendige: [] }; });
  }

  function zustaendigeSetzen(projektId, benutzerIds) {
    return anfrage('/projekte/' + encodeURIComponent(projektId) + '/zustaendige', {
      methode: 'PUT', json: { benutzer: benutzerIds }
    });
  }

  /* ----------------------------------------------------------------
   * Kundenfreigabe über Kurzlink
   *
   * Die Freigabe liegt auf dem Server (siehe server/.../freigaben.php);
   * der Kunde bekommt nur den Code. Seine Rückmeldung wartet dort und
   * kommt mit dem Abgleich hierher - übernommen wird sie erst, wenn ein
   * Zuständiger den Bericht gesehen und bestätigt hat.
   * ---------------------------------------------------------------- */
  function freigabeErstellen(projektId, daten, seite, optionen) {
    return anfrage('/freigaben', { methode: 'POST', json: { projektId: projektId, daten: daten, seite: seite || '',
      vorlegen: !!(optionen && optionen.vorlegen) } });
  }
  /* Den aktuellen Plan über einen bestehenden Link zur verbindlichen
     Freigabe vorlegen: Der Kunde sieht dann den neuen Stand ohne
     Bearbeitung und kann ihn freigeben. */
  function freigabeVorlegen(code, daten) {
    return anfrage('/freigaben/' + encodeURIComponent(code) + '/vorlegen', { methode: 'POST', json: { daten: daten } })
      .then(function (d) { return d && d.freigabe; });
  }

  function freigabenListe(projektId) {
    return anfrage('/freigaben?projekt=' + encodeURIComponent(projektId))
      .then(function (d) { return (d && d.freigaben) || []; });
  }

  /* --- Zugangsschlüssel für Programme und Claude Code -------------------
   * Nur in einer angemeldeten Browsersitzung; der Server gibt das Geheimnis
   * genau einmal heraus, danach steht nur noch der Eintrag in der Liste. */
  function schluesselListe() {
    return anfrage('/schluessel').then(function (d) { return (d && d.schluessel) || []; });
  }

  function schluesselErzeugen(name, rechte, tage) {
    return anfrage('/schluessel', { methode: 'POST', json: { name: name || '', rechte: rechte || 'lesen', tage: tage || 0 } });
  }

  function schluesselWiderrufen(id) {
    return anfrage('/schluessel/' + encodeURIComponent(id), { methode: 'DELETE' });
  }

  function freigabeZurueckziehen(code) {
    return anfrage('/freigaben/' + encodeURIComponent(code) + '/zurueckziehen', { methode: 'POST', json: {} })
      .then(function (d) { return d && d.freigabe; });
  }

  function antwortFinden(code) {
    var aus = null;
    zustand.antworten.forEach(function (a) { if (a.code === code) { aus = a; } });
    return aus;
  }

  function antwortenFuer(projektId) {
    return zustand.antworten.filter(function (a) { return a.projektId === projektId; });
  }

  function antwortEntfernen(code) {
    zustand.antworten = zustand.antworten.filter(function (a) { return a.code !== code; });
    melden();
  }

  /* Der frischeste eigene Stand als Kopie: das geöffnete Aufmaß, sonst
     die Datenbank. Null, wenn das Aufmaß hier (noch) nicht liegt. */
  function projektKopie(id) {
    var offen = offenesProjekt(id);
    if (offen) { return Promise.resolve(JSON.parse(JSON.stringify(offen))); }
    return Store.projektLaden(id).then(function (p) { return p ? JSON.parse(JSON.stringify(p)) : null; });
  }

  function nichtDa() {
    return new Error('Das Aufmaß liegt auf diesem Gerät noch nicht vor. Bitte kurz warten, bis der Abgleich es geholt hat.');
  }


  /** Was würde die Übernahme ändern? Ein Bericht, ohne etwas zu ändern. */
  function antwortVorschau(code) {
    var eintrag = antwortFinden(code);
    if (!eintrag) { return Promise.reject(new Error('Diese Rückmeldung liegt nicht mehr vor.')); }
    return projektKopie(eintrag.projektId).then(function (kopie) {
      if (!kopie) { throw nichtDa(); }
      var bericht = global.Freigabe.antwortUebernehmen(kopie, eintrag.antwort || {}, { serverGeprueft: true, code: code });
      return { eintrag: eintrag, bericht: bericht, projekt: kopie };
    });
  }

  /**
   * Übernehmen - in dieser Reihenfolge:
   *  1. hier auf einer Kopie eintragen (zeigt, ob die Antwort passt)
   *  2. drüben als übernommen markieren (lehnt ab, wenn jemand schneller
   *     war oder der Kunde inzwischen erneut übertragen hat)
   *  3. erst dann die Kopie zum eigenen Stand machen und speichern
   * Scheitert Schritt 2, bleibt hier alles unverändert.
   */
  function antwortUebernehmen(code) {
    var eintrag = antwortFinden(code);
    if (!eintrag) { return Promise.reject(new Error('Diese Rückmeldung liegt nicht mehr vor.')); }
    var Kern = global.AppKern;
    return projektKopie(eintrag.projektId).then(function (kopie) {
      if (!kopie) { throw nichtDa(); }
      var bericht = global.Freigabe.antwortUebernehmen(kopie, eintrag.antwort || {}, { serverGeprueft: true, code: code });
      return anfrage('/freigaben/' + encodeURIComponent(code) + '/uebernommen',
          { methode: 'POST', json: { antwortNr: eintrag.antwortNr } })
        .catch(function (f) {
          /* Nicht mehr offen: Der nächste Abgleich bringt den neuen Stand. */
          if (f && f.status === 409) { antwortEntfernen(code); setTimeout(jetzt, 0); }
          throw f;
        })
        .then(function () {
          antwortEntfernen(code);
          /* Während der Anfrage kann der Abgleich einen fremden Stand ins
             Aufmaß gebracht haben: die Antwort auf den Stand von jetzt
             anwenden, statt die alte Kopie zurückzuschreiben. */
          return projektKopie(eintrag.projektId);
        })
        .then(function (frisch) {
          if (frisch) {
            kopie = frisch;
            bericht = global.Freigabe.antwortUebernehmen(kopie, eintrag.antwort || {}, { serverGeprueft: true, code: code });
          }
          var offen = offenesProjekt(eintrag.projektId);
          if (offen) {
            if (Kern && typeof Kern.schrittMerken === 'function') {
              try { Kern.schrittMerken('Kundenrückmeldung übernommen'); } catch (e) {}
            }
            inPlatzUebernehmen(offen, kopie);
            if (Kern && typeof Kern.alsGeaendertMarkieren === 'function') {
              try { Kern.alsGeaendertMarkieren(); } catch (e) {}
            }
            if (global.App && global.App.zeichnen) { try { global.App.zeichnen(); } catch (e) {} }
            return (Kern && typeof Kern.speichern === 'function') ? Kern.speichern() : Promise.resolve();
          }
          /* Nicht geöffnet: in die Datenbank - das meldet sich von selbst
             beim Abgleich und geht mit dem nächsten Durchgang raus. */
          return Store.projektSpeichern(kopie);
        })
        .then(function () { return bericht; });
    });
  }

  /** Geprüft und NICHT übernommen. */
  function antwortVerwerfen(code) {
    var eintrag = antwortFinden(code);
    if (!eintrag) { return Promise.resolve(false); }
    return anfrage('/freigaben/' + encodeURIComponent(code) + '/verwerfen',
        { methode: 'POST', json: { antwortNr: eintrag.antwortNr } })
      .catch(function (f) {
        if (f && f.status === 409) { antwortEntfernen(code); setTimeout(jetzt, 0); }
        throw f;
      })
      .then(function () { antwortEntfernen(code); return true; });
  }

  /* Einmal angelegt und wiederverwendet: Würde bei jedem start() ein
     neuer Empfänger angemeldet, liefen nach mehrfachem Ab- und Anmelden
     mehrere Abgleiche gleichzeitig los. */
  function beiNetzAn() { jetzt(); }
  function beiNetzAus() { zustand.erreichbar = false; melden(); }
  var empfaengerAngemeldet = false;

  function start() {
    stopp();
    uhr = setInterval(function () {
      if (!zustand.angemeldet) { return; }
      var ruht = global.document && global.document.hidden;
      if (ruht && Math.random() > TAKT_NORMAL / TAKT_RUHE) { return; }   /* im Hintergrund seltener (im Mittel alle TAKT_RUHE) */
      /* Nach einem Fehler (Server nicht erreichbar, 5xx) nicht hämmern: erst nach TAKT_FEHLER wieder */
      if (fehlerZeit && Date.now() - fehlerZeit < TAKT_FEHLER) { return; }
      jetzt();
    }, TAKT_NORMAL);
    if (global.addEventListener && !empfaengerAngemeldet) {
      global.addEventListener('online', beiNetzAn);
      global.addEventListener('offline', beiNetzAus);
      empfaengerAngemeldet = true;
    }
    return jetzt();
  }

  function stopp() {
    if (uhr) { clearInterval(uhr); uhr = null; }
    if (sendeUhr) { clearTimeout(sendeUhr); sendeUhr = null; }
  }

  function melden() { if (beiAenderung) { try { beiAenderung(zustand); } catch (e) {} } }

  global.Abgleich = {
    einrichten: einrichten,
    anmelden: anmelden,
    abmelden: abmelden,
    abmeldenUndLeeren: abmeldenUndLeeren,
    benutzerListe: benutzerListe,
    start: start,
    stopp: stopp,
    jetzt: jetzt,
    projektGeaendert: projektGeaendert,
    projektGeloescht: projektGeloescht,
    konfliktAufloesen: konfliktAufloesen,
    gehalteneFreigeben: gehalteneFreigeben,
    zustaendigeLesen: zustaendigeLesen,
    zustaendigeSetzen: zustaendigeSetzen,
    freigabeErstellen: freigabeErstellen,
    freigabenListe: freigabenListe,
    freigabeZurueckziehen: freigabeZurueckziehen,
    freigabeVorlegen: freigabeVorlegen,
    schluesselListe: schluesselListe,
    schluesselErzeugen: schluesselErzeugen,
    schluesselWiderrufen: schluesselWiderrufen,
    antwortenFuer: antwortenFuer,
    antwortVorschau: antwortVorschau,
    antwortUebernehmen: antwortUebernehmen,
    antwortVerwerfen: antwortVerwerfen,
    diktat: diktat,
    grunddateiHolen: grunddateiHolen,
    grunddateiErledigt: grunddateiErledigt,
    grunddateiVerwerfen: grunddateiVerwerfen,
    driveLesen: driveLesen,
    driveVerknuepfen: driveVerknuepfen,
    driveAblegen: driveAblegen,
    driveLoesen: driveLoesen,
    projektHolen: projektHolen,
    zustand: function () { return zustand; },
    basis: function () { return basisUrl; },
    /* für Tests */
    _intern: { ohneBilddaten: ohneBilddaten, fotoListe: fotoListe,
               inPlatzUebernehmen: inPlatzUebernehmen,
               holen: holen, senden: senden,
               markeSetzen: function (m) { marke = m; }, markeLesen: function () { return marke; },
               fristenSetzen: function (holen, senden) { FRIST_HOLEN = holen; FRIST_SENDEN = senden; } }
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = global.Abgleich; }
})(typeof window !== 'undefined' ? window : globalThis);
