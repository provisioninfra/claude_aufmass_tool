/* =============================================================================
 * zusammenfuehren.js — Drei-Wege-Vergleich für den Abgleich
 *
 * Zwei Geräte haben dasselbe Aufmaß verändert. Wer gewinnt?
 *
 * Die falsche Antwort wäre "der Letzte". Dann verliert still, wer zuerst
 * gespeichert hat - und bei einem Aufmaß mit vierzig Türen merkt das
 * niemand, bis die Bestellung falsch ist.
 *
 * Die richtige Antwort braucht einen dritten Stand: den letzten, bei dem
 * beide Seiten übereinstimmten (die "Basis"). Damit lässt sich für jede
 * einzelne Angabe sagen, WER sie geändert hat:
 *
 *   - nur ich geändert        -> meine Fassung
 *   - nur die andere Seite    -> deren Fassung
 *   - beide gleich geändert   -> einig, kein Streit
 *   - beide verschieden       -> echter Konflikt, danach wird gefragt
 *
 * In der Praxis arbeiten zwei Personen fast nie an derselben Angabe
 * derselben Tür. Darum läuft fast alles ohne Rückfrage zusammen.
 *
 * Dieses Modul rechnet nur - es kennt weder Netz noch Oberfläche.
 * ========================================================================== */
(function (global) {
  'use strict';

  /* Listen, deren Einträge über ihre id zusammengeführt werden. */
  var LISTEN = {
    tueren: { name: 'Tür', bezeichnung: function (t) { return t.nummer || t.bezeichnung || 'ohne Nummer'; },
              unterlisten: ['fotos'] },
    schliessungen: { name: 'Schließung', bezeichnung: function (s) { return s.kuerzel || s.bezeichnung || 'ohne Kürzel'; },
                     unterlisten: ['personen'] },
    standorte: { name: 'Gliederung', bezeichnung: function (k) { return k.name || 'ohne Namen'; },
                 unterlisten: [] },
    freigabenLokal: { name: 'Freigabe', bezeichnung: function (f) { return f.erstellt || 'Freigabe'; },
                      unterlisten: [] },
    freigabeAntworten: { name: 'Rückmeldung', bezeichnung: function (f) { return f.am || 'Rückmeldung'; },
                         unterlisten: [] },
    mitarbeiter: { name: 'Mitarbeiter', bezeichnung: function (m) { return m.name || 'ohne Namen'; },
                   unterlisten: [] },
    gruppen: { name: 'Gruppe', bezeichnung: function (g) { return g.name || 'ohne Namen'; },
               unterlisten: [] }
  };

  /* Verständliche Namen für die Angaben, über die gestritten werden kann. */
  var FELDNAMEN = {
    nummer: 'Tür-Nr.', bezeichnung: 'Bezeichnung / Raum', kategorie: 'Türkategorie',
    gleichschliessendMit: 'Gleichschließend mit', produktcode: 'Type / Produktcode', oberflaeche: 'Oberfläche', eigenschluesselVorgeplant: 'Eigenschlüssel vorgeplant',
    strukturId: 'Standort / Bereich', etage: 'Etage', anzahl: 'Anzahl baugleicher Türen',
    status: 'Status', notiz: 'Bemerkung', nacharbeit: 'Nacharbeit', nacharbeitText: 'Nacharbeit',
    masseAussen: 'Zylinderlänge außen', masseInnen: 'Zylinderlänge innen', zylinderPositionen: 'Zylinderlängen je Stück',
    zylinderBauform: 'Zylinder-Bauform', zylinderAusfuehrung: 'Zylinder-Ausführung',
    zylinderKnaufseite: 'Knaufseite',
    beschlagBauform: 'Beschlag-Bauform', beschlagSicherheit: 'Beschlag-Sicherheit',
    beschlagBestueckung: 'Beschlag-Bestückung',
    schlossBauform: 'Schloss-Bauform', schlossFunktion: 'Schloss-Funktion',
    schlossStulpform: 'Stulpform', schlossStulpbreite: 'Stulpbreite', schlossStulplaenge: 'Stulplänge',
    schlossFallenart: 'Fallenart', schlossVerriegelungspunkte: 'Verriegelungspunkte',
    schlossNorm: 'Schloss-Norm', schlossRiegelausschluss: 'Riegelausschluss',
    tuerblattstaerke: 'Türblattstärke', dornmass: 'Dornmaß', entfernung: 'Entfernung',
    vierkant: 'Nuss / Vierkant', profilbreite: 'Profilbreite',
    tuerbreite: 'Türbreite', tuerhoehe: 'Türhöhe', tuerAnschlag: 'Türanschlag',
    tuermaterial: 'Türmaterial', dinRichtung: 'DIN-Richtung', oeffnungsrichtung: 'Öffnungsrichtung',
    zutrittsseite: 'Zutrittsseite', tueranforderungen: 'Bauliche Anforderungen',
    brauchtZylinder: 'Zylinder nötig', brauchtBeschlag: 'Beschlag nötig',
    brauchtSchloss: 'Schloss nötig', brauchtWandleser: 'Wandleser nötig',
    tuerTechnologie: 'Ausführung', systemNotiz: 'Hinweis zum System',
    elFunkabdeckung: 'Funkabdeckung', elStromversorgung: 'Stromversorgung',
    elVernetzung: 'Vernetzung', elTuerueberwachung: 'Türüberwachung',
    elKabeluebergang: 'Kabelübergang', elLeitungsweg: 'Leitungsweg',
    elTueroeffnerBestand: 'Türöffner im Bestand',
    bestandFabrikat: 'Fabrikat im Bestand', bestandZylinderart: 'Zylinderart im Bestand',
    bestandLaenge: 'Länge im Bestand', bestandLaengeAussen: 'Bestandslänge außen',
    bestandLaengeInnen: 'Bestandslänge innen', bestandAnzahlSchluessel: 'Anzahl Schlüssel',
    bestandBemerkung: 'Bemerkung zum Bestand',
    kunde: 'Kunde', objekt: 'Objekt', kundenNr: 'Kunden-Nr.', anlagenNr: 'Anlagen-Nr.',
    strasse: 'Straße', plz: 'PLZ', ort: 'Ort', ansprechpartner: 'Ansprechpartner',
    telefon: 'Telefon', email: 'E-Mail', bearbeiter: 'Bearbeiter', datum: 'Aufmaßdatum',
    anlagenart: 'Art der Anlage', systemMechanik: 'Mechanisches System',
    systemElektronik: 'Elektronisches System', systemDetail: 'Detail zur Anlage',
    bemerkung: 'Bemerkung', kommission: 'Kommission', lieferAdresse: 'Lieferadresse',
    kuerzel: 'Kürzel', art: 'Art der Spalte', traeger: 'Träger', medien: 'Medien',
    gruppen: 'Gruppen', gruppeId: 'Gruppe', mitarbeiterId: 'Mitarbeiter', freigabe: 'Freigabe des Kunden',
    name: 'Name', funktion: 'Funktion / Abteilung', typ: 'Rang im Plan',
    sort: 'Reihenfolge', parentId: 'übergeordnet', ebene: 'Ebene',
    beschriftung: 'Bildunterschrift'
  };

  /* Angaben, die das Gerät selbst führt und über die nie gestritten wird. */
  var EGAL = { geaendert: true, schemaVersion: true };

  /* Schlüssel, die nie aus Daten in ein Objekt gelangen dürfen: Sie
     würden nicht das Objekt, sondern seinen Bauplan verändern. (Als
     Vergleich, nicht als Nachschlagetabelle: In einem Objekt-Literal
     setzt "__proto__:" den Bauplan, statt einen Eintrag anzulegen.) */
  function schluesselErlaubt(k) { return k !== '__proto__' && k !== 'constructor' && k !== 'prototype'; }
  /* Ein Eintrag ohne Bilddaten - die Basis trägt nie welche */
  function ohneBild(x) {
    return x === undefined ? x : JSON.parse(JSON.stringify(x, function (k, v) { return k === 'dataUrl' ? '' : v; }));
  }
  function schluesselVon(objekte) {
    var alle = {};
    objekte.forEach(function (o) {
      Object.keys(o || {}).forEach(function (k) {
        if (schluesselErlaubt(k)) { alle[k] = true; }
      });
    });
    return Object.keys(alle);
  }

  function feldName(schluessel) {
    if (FELDNAMEN[schluessel]) { return FELDNAMEN[schluessel]; }
    /* Aus "schlossIrgendwas" wird "Schloss irgendwas" - besser als nichts. */
    var text = String(schluessel).replace(/([A-Z])/g, ' $1').toLowerCase().trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /* --- Vergleichen --------------------------------------------------------- */
  function norm(wert) {
    if (wert === null || wert === undefined) { return ''; }
    return wert;
  }
  function gleich(a, b) {
    a = norm(a); b = norm(b);
    if (a === b) { return true; }
    if (typeof a === 'object' || typeof b === 'object') {
      try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; }
    }
    return false;
  }
  function nachId(liste) {
    var aus = Object.create(null);
    (liste || []).forEach(function (x) { if (x && x.id) { aus[x.id] = x; } });
    return aus;
  }
  function kopie(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

  /* =========================================================================
   * Der Kern: ein einzelner Wert aus drei Ständen
   * ====================================================================== */
  function dreiWege(basis, meins, server) {
    var bm = gleich(basis, meins), bs = gleich(basis, server);
    if (bm && bs) { return { wert: norm(server), herkunft: 'gleich' }; }
    if (bm) { return { wert: norm(server), herkunft: 'fremd' }; }
    if (bs) { return { wert: norm(meins), herkunft: 'meins' }; }
    if (gleich(meins, server)) { return { wert: norm(meins), herkunft: 'einig' }; }
    return { wert: norm(meins), herkunft: 'streit' };
  }

  /* Felder eines Datensatzes zusammenführen. */
  function satz(basis, meins, server, zusammenhang, konflikte, bericht, unterlisten) {
    var b = basis || {}, m = meins || {}, s = server || {};
    var ergebnis = {};
    var schluessel = schluesselVon([b, m, s]);

    schluessel.forEach(function (k) {
      if (EGAL[k]) { ergebnis[k] = norm(m[k] !== undefined ? m[k] : s[k]); return; }

      /* Unterlisten (Fotos, Personen) nach id zusammenführen statt als
         Ganzes zu vergleichen - sonst stritte man über eine Liste, nur
         weil beide Seiten je ein Foto ergänzt haben. */
      if (unterlisten && unterlisten.indexOf(k) !== -1) {
        ergebnis[k] = liste(b[k], m[k], s[k], zusammenhang, k, konflikte, bericht);
        return;
      }

      var e = dreiWege(b[k], m[k], s[k]);
      if (e.herkunft === 'streit') {
        konflikte.push({
          id: zusammenhang.pfad + ':' + k,
          bereich: zusammenhang.bereich,
          gegenstand: zusammenhang.bezeichnung,
          feld: k,
          feldName: feldName(k),
          meins: m[k],
          server: s[k]
        });
        ergebnis[k] = norm(m[k]);      /* vorläufig meine Fassung */
      } else {
        ergebnis[k] = e.wert;
        if (e.herkunft === 'meins') { bericht.meine++; }
        if (e.herkunft === 'fremd') { bericht.fremde++; }
      }
    });
    return ergebnis;
  }

  /* Türen und Spalten tragen ihre Kreuze nicht selbst, sie stehen im Plan.
     Wer an einer Tür nur ein Kreuz gesetzt hat, hat sie trotzdem bearbeitet:
     Löscht die andere Seite sie, ist das eine Frage an den Benutzer - sonst
     verschwände die Arbeit ohne ein Wort. */
  var MIT_KREUZEN = { tueren: true, schliessungen: true };
  function kreuzeAnders(zusammenhang, schluessel, seite, id) {
    return !!(MIT_KREUZEN[schluessel] && zusammenhang.kreuze && zusammenhang.kreuze[seite][id]);
  }
  /* Welche Türen und Spalten haben auf dieser Seite andere Kreuze als in der
     Basis? Kreuze, die nur mit einer dort gelöschten Tür oder Spalte
     verschwunden sind, zählen nicht. */
  function geaenderteKreuze(basis, seite) {
    var aus = Object.create(null);
    var b = (basis && basis.matrix) || {}, x = (seite && seite.matrix) || {};
    var tueren = nachId(seite && seite.tueren), spalten = nachId(seite && seite.schliessungen);
    schluesselVon([b, x]).forEach(function (k) {
      if (norm(b[k]) === norm(x[k])) { return; }
      var teile = k.split('|');
      if (!tueren[teile[0]] || !spalten[teile[1]]) { return; }
      aus[teile[0]] = true; aus[teile[1]] = true;
    });
    return aus;
  }

  /* Eine Liste von Datensätzen mit id zusammenführen. */
  function liste(basis, meins, server, zusammenhang, schluessel, konflikte, bericht) {
    var b = nachId(basis), m = nachId(meins), s = nachId(server);
    var ids = {};
    [basis, meins, server].forEach(function (l) {
      (l || []).forEach(function (x) { if (x && x.id) { ids[x.id] = true; } });
    });

    /* Reihenfolge: zuerst wie auf dem Server (der gemeinsame Bezug),
       danach, was nur hier dazugekommen ist. So landen beide Geräte nach
       einem Durchgang bei derselben Reihenfolge. */
    var folge = [];
    (server || []).forEach(function (x) { if (x && x.id && ids[x.id]) { folge.push(x.id); } });
    (meins || []).forEach(function (x) {
      if (x && x.id && ids[x.id] && folge.indexOf(x.id) === -1) { folge.push(x.id); }
    });
    (basis || []).forEach(function (x) {
      if (x && x.id && ids[x.id] && folge.indexOf(x.id) === -1) { folge.push(x.id); }
    });

    var aus = [];
    folge.forEach(function (id) {
      var inB = !!b[id], inM = !!m[id], inS = !!s[id];

      /* Neu auf einer Seite -> übernehmen, darüber gibt es nichts zu streiten */
      if (!inB && inM && !inS) { aus.push(kopie(m[id])); bericht.meine++; return; }
      if (!inB && !inM && inS) { aus.push(kopie(s[id])); bericht.fremde++; return; }

      /* Auf beiden Seiten entfernt */
      if (inB && !inM && !inS) { bericht.entfernt++; return; }

      /* Auf einer Seite entfernt */
      if (inB && !inM && inS) {
        if (gleich(ohneBild(b[id]), ohneBild(s[id])) && !kreuzeAnders(zusammenhang, schluessel, 'server', id)) {
          bericht.entfernt++; return;   /* drüben unverändert -> weg (Bilddaten zählen nicht: die Basis hat keine) */
        }
        if (zusammenhang.bleibt && MIT_KREUZEN[schluessel]) { zusammenhang.bleibt[id] = 'server'; }
        konflikte.push(geloeschtKonflikt(zusammenhang, schluessel, id, null, s[id]));
        aus.push(kopie(s[id]));
        return;
      }
      if (inB && inM && !inS) {
        if (gleich(ohneBild(b[id]), ohneBild(m[id])) && !kreuzeAnders(zusammenhang, schluessel, 'meins', id)) {
          bericht.entfernt++; return;   /* hier unverändert -> weg */
        }
        if (zusammenhang.bleibt && MIT_KREUZEN[schluessel]) { zusammenhang.bleibt[id] = 'meins'; }
        konflikte.push(geloeschtKonflikt(zusammenhang, schluessel, id, m[id], null));
        aus.push(kopie(m[id]));
        return;
      }

      /* Auf beiden Seiten vorhanden: Feld für Feld */
      var kennung = beschreiben(schluessel, m[id] || s[id] || b[id], id);
      var unten = {
        bereich: kennung.bereich,
        bezeichnung: kennung.text,
        pfad: zusammenhang.pfad + '/' + schluessel + '/' + id
      };
      aus.push(satz(b[id], m[id], s[id], unten, konflikte, bericht,
        LISTEN[schluessel] ? LISTEN[schluessel].unterlisten : []));
    });
    return aus;
  }

  function beschreiben(schluessel, eintrag, id) {
    var k = LISTEN[schluessel];
    if (k) { return { bereich: k.name, text: k.bezeichnung(eintrag || {}) }; }
    if (schluessel === 'fotos') { return { bereich: 'Foto', text: (eintrag && eintrag.beschriftung) || 'ohne Unterschrift' }; }
    if (schluessel === 'personen') { return { bereich: 'Person', text: (eintrag && eintrag.name) || 'ohne Namen' }; }
    return { bereich: schluessel, text: String(id).slice(0, 12) };
  }

  function geloeschtKonflikt(zusammenhang, schluessel, id, meins, server) {
    var kennung = beschreiben(schluessel, meins || server, id);
    return {
      id: zusammenhang.pfad + '/' + schluessel + '/' + id + ':__geloescht',
      bereich: kennung.bereich,
      gegenstand: kennung.text,
      feld: '__geloescht',
      feldName: meins ? 'auf der anderen Seite gelöscht' : 'hier gelöscht',
      geloescht: true,
      meinsGeloescht: !meins,
      serverGeloescht: !server,
      meins: meins ? kennung.text + ' (geändert)' : '(gelöscht)',
      server: server ? kennung.text + ' (geändert)' : '(gelöscht)'
    };
  }

  /* =========================================================================
   * Zwei Fassungen eines Aufmaßes zusammenführen
   * ====================================================================== */
  function projekte(basis, meins, server) {
    var konflikte = [];
    var bericht = { meine: 0, fremde: 0, entfernt: 0 };
    var b = basis || {}, m = meins || {}, s = server || {};
    var ergebnis = {};

    var schluessel = schluesselVon([b, m, s]);

    var oben = { bereich: 'Aufmaß', bezeichnung: m.kunde || s.kunde || 'Aufmaß', pfad: 'projekt',
      kreuze: { meins: geaenderteKreuze(b, m), server: geaenderteKreuze(b, s) },
      bleibt: Object.create(null) };   /* einseitig gelöscht, aber strittig: id -> Seite, die sie noch hat */
    /* Der Plan kommt zuletzt: Er richtet sich danach, welche Türen und Spalten bleiben. */
    schluessel = schluessel.filter(function (k) { return k !== 'matrix'; })
      .concat(schluessel.indexOf('matrix') === -1 ? [] : ['matrix']);

    schluessel.forEach(function (k) {
      if (EGAL[k]) { ergebnis[k] = norm(m[k] !== undefined ? m[k] : s[k]); return; }

      if (LISTEN[k]) {
        ergebnis[k] = liste(b[k], m[k], s[k], oben, k, konflikte, bericht);
        return;
      }
      if (k === 'matrix') {
        ergebnis[k] = matrix(b[k], m[k], s[k], konflikte, bericht, oben.bleibt);
        return;
      }
      /* Zuordnungen der Kundenkennungen: beide Seiten vereinigen - ein Streit
         darüber wäre keinem zu erklären, und jede Zuordnung ist für sich richtig. */
      /* Europlan: Namen der Zentralgruppen und abgelehnte Vorschläge -
         beide Seiten zusammen, bei gleichem Eintrag gilt dieses Gerät */
      if (k === 'europlanNamen') {
        /* je Spalte drei Wege: Was ein Gerät geändert oder gelöscht hat, gilt;
           haben beide geändert, gilt dieses Gerät - außer es hat nur gelöscht */
        var obj = function (q) { return (q && typeof q === 'object' && !Array.isArray(q)) ? q : {}; };
        var bb = obj(b[k]), mm = obj(m[k]), ss = obj(s[k]), namen = {};
        var text = function (v) { return v && typeof v === 'object' ? JSON.stringify({ name: String(v.name || ''), nummer: String(v.nummer || '') }) : ''; };
        Object.keys(Object.assign({}, bb, mm, ss)).forEach(function (kk) {
          if (!schluesselErlaubt(kk)) { return; }
          var wb = text(bb[kk]), wm = text(mm[kk]), ws = text(ss[kk]);
          /* hier zurückgesetzt, dort umbenannt: der neue Name geht nicht verloren */
          var w = (wm !== wb && !(wm === '' && ws !== wb)) ? wm : ws;
          if (w) { namen[kk] = JSON.parse(w); }
        });
        ergebnis[k] = namen;
        return;
      }
      if (k === 'europlanVorschlaegeAus') {
        var aus = [];
        [s[k], m[k]].forEach(function (q) { (Array.isArray(q) ? q : []).forEach(function (x) { if (typeof x === 'string' && aus.indexOf(x) === -1) { aus.push(x); } }); });
        ergebnis[k] = aus;
        return;
      }
      if (k === 'kundenKennungen') {
        var vereinigt = {};
        [s[k], m[k]].forEach(function (q) {
          if (!q || typeof q !== 'object' || Array.isArray(q)) { return; }
          Object.keys(q).forEach(function (kk) { if (schluesselErlaubt(kk) && typeof q[kk] === 'string') { vereinigt[kk] = q[kk]; } });
        });
        ergebnis[k] = vereinigt;
        return;
      }
      var e = dreiWege(b[k], m[k], s[k]);
      if (e.herkunft === 'streit') {
        konflikte.push({
          id: 'projekt:' + k, bereich: 'Aufmaß', gegenstand: 'Stammdaten',
          feld: k, feldName: feldName(k), meins: m[k], server: s[k]
        });
        ergebnis[k] = norm(m[k]);
      } else {
        ergebnis[k] = e.wert;
        if (e.herkunft === 'meins') { bericht.meine++; }
        if (e.herkunft === 'fremd') { bericht.fremde++; }
      }
    });

    /* Die id bleibt immer die des Aufmaßes */
    ergebnis.id = m.id || s.id || b.id;
    return { ergebnis: ergebnis, konflikte: konflikte, bericht: bericht };
  }

  /* Der Kreuzschließplan ist eine Zuordnung Schlüssel -> Wert. */
  function matrix(basis, meins, server, konflikte, bericht, bleibt) {
    var streitig = bleibt || {};
    var b = basis || {}, m = meins || {}, s = server || {};
    var aus = {};
    var schluessel = schluesselVon([b, m, s]);

    schluessel.forEach(function (k) {
      /* Tür oder Spalte ist auf einer Seite gelöscht, bleibt aber vorerst:
         Dann gelten die Kreuze der Seite, die sie noch hat. Der Drei-Wege-
         Vergleich hielte ihr Fehlen sonst für „Kreuz entfernt“, und die
         behaltene Tür stünde ohne ihre Berechtigungen da. */
      var teile = k.split('|'), seite = streitig[teile[0]] || streitig[teile[1]];
      if (seite) {
        var wert = seite === 'server' ? s[k] : m[k];
        if (norm(wert) !== '') { aus[k] = wert; }
        return;
      }
      var e = dreiWege(b[k], m[k], s[k]);
      if (e.herkunft === 'streit') {
        konflikte.push({
          id: 'matrix:' + k, bereich: 'Schließplan', gegenstand: 'Berechtigung',
          feld: k, feldName: 'Kreuz im Plan', matrix: true,
          meins: m[k], server: s[k]
        });
        if (norm(m[k]) !== '') { aus[k] = m[k]; }
      } else {
        if (norm(e.wert) !== '') { aus[k] = e.wert; }
        if (e.herkunft === 'meins') { bericht.meine++; }
        if (e.herkunft === 'fremd') { bericht.fremde++; }
      }
    });
    return aus;
  }

  /* =========================================================================
   * Entscheidungen des Benutzers nachtragen
   * ====================================================================== */
  function anwenden(ergebnis, konflikte, wahl) {
    var aus = kopie(ergebnis);
    (konflikte || []).forEach(function (k) {
      var seite = (wahl || {})[k.id] === 'server' ? 'server' : 'meins';
      if (k.geloescht) {
        /* Gelöscht gegen geändert: Das Ergebnis führt den Eintrag vorerst
           weiter. Entscheidet sich der Benutzer für die Seite, die ihn
           gelöscht hat, fliegt er jetzt heraus - samt seinen Kreuzen. */
        if ((seite === 'server' && k.serverGeloescht) || (seite === 'meins' && k.meinsGeloescht)) { entfernen(aus, k.id); }
        return;
      }
      if (seite !== 'server') { return; }   /* meine Fassung steht schon */
      setzen(aus, k, k.server);
    });
    return aus;
  }

  /* Einen Listeneintrag nach seinem Konfliktpfad entfernen:
     projekt/<liste>/<id>[/<unterliste>/<id>]:__geloescht */
  function entfernen(projekt, konfliktId) {
    var teile = String(konfliktId).split(':')[0].split('/');
    var stelle = projekt, i = 1;
    while (i + 1 < teile.length) {
      var listenName = teile[i], id = teile[i + 1];
      if (!Array.isArray(stelle[listenName])) { return; }
      if (i + 2 >= teile.length) {
        stelle[listenName] = stelle[listenName].filter(function (x) { return !(x && x.id === id); });
        if (stelle === projekt && (listenName === 'tueren' || listenName === 'schliessungen') && projekt.matrix) {
          Object.keys(projekt.matrix).forEach(function (key) {
            var p = key.split('|');
            if (p[0] === id || p[1] === id) { delete projekt.matrix[key]; }
          });
        }
        return;
      }
      var ziel = null;
      stelle[listenName].forEach(function (x) { if (x && x.id === id) { ziel = x; } });
      if (!ziel) { return; }
      stelle = ziel; i += 2;
    }
  }

  function setzen(projekt, konflikt, wert) {
    if (konflikt.matrix) {
      if (norm(wert) === '') { delete projekt.matrix[konflikt.feld]; }
      else { projekt.matrix[konflikt.feld] = wert; }
      return;
    }
    if (konflikt.geloescht) { return; }   /* wird eigens behandelt */

    var teile = String(konflikt.id).split(':')[0].split('/');
    if (teile.length === 1) { projekt[konflikt.feld] = norm(wert); return; }

    /* projekt/<liste>/<id>[/<unterliste>/<id>] */
    var stelle = projekt, i = 1;
    while (i < teile.length) {
      var listenName = teile[i], id = teile[i + 1];
      var ziel = null;
      (stelle[listenName] || []).forEach(function (x) { if (x && x.id === id) { ziel = x; } });
      if (!ziel) { return; }
      stelle = ziel; i += 2;
    }
    stelle[konflikt.feld] = norm(wert);
  }

  global.Zusammenfuehren = {
    projekte: projekte,
    anwenden: anwenden,
    feldName: feldName,
    dreiWege: dreiWege,
    gleich: gleich
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = global.Zusammenfuehren; }
})(typeof window !== 'undefined' ? window : globalThis);
