/* =============================================================================
 * model.js — Datenmodell, Migration und Validierung
 * ========================================================================== */
(function (global) {
  'use strict';

  var SCHEMA_VERSION = 1;

  /* Der Katalog wird an mehreren Stellen gebraucht (Bezeichnungen, abgeleitete
   * Technologie). Zugriff über eine Funktion, damit die Ladereihenfolge der
   * Dateien keine Rolle spielt. */
  function kat() { return global.Katalog || null; }

  function uid(prefix) {
    return (prefix || 'id') + '-' +
      Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 9);
  }

  function heute() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* --- Projekt ----------------------------------------------------------- */
  function neuesProjekt(name) {
    return {
      id: uid('prj'),
      schemaVersion: SCHEMA_VERSION,
      name: name || 'Neues Aufmaß',
      kunde: '',
      kundenNr: '',
      objekt: '',
      strasse: '',
      plz: '',
      ort: '',
      ansprechpartner: '',
      telefon: '',
      email: '',
      anlagenNr: '',
      bearbeiter: '',

      /* --- Schließsystem der Anlage --------------------------------------
       * Gilt für das gesamte Projekt. Nur bei der Anlagenart "hybrid" wird
       * je Tür entschieden, welches der beiden Systeme zum Einsatz kommt. */
      anlagenart: '',             // 'mechanik' | 'elektronik' | 'hybrid'
      systemMechanik: '',         // bei 'mechanik' und 'hybrid'
      systemElektronik: '',       // bei 'elektronik' und 'hybrid'
      systemDetail: '',           // Freitext zur Anlage
      oberflaeche: '',            // Oberfläche der Zylinder (z. B. NI, MS) - Kopf des Europlans

      aufmassDatum: heute(),
      bemerkung: '',

      /* --- Angaben, die allein für die Bestellung gebraucht werden -------
       * Die Lieferadresse wird nur geführt, wenn sie von der Objektadresse
       * abweicht - sonst stünde dieselbe Anschrift zweimal im Dokument. */
      lieferAdresse: '',
      kommission: '',             // Bestellzeichen / Kommission des Lieferanten
      /* Verknüpfung zu Pipedrive, sofern das Projekt von dort stammt.
       * Enthält nur Kennungen und den Link - niemals Zugangsdaten. */
      pipedrive: null,
      /* Ohne Server erzeugte Freigabe-Links: je Link, welche Felder und
       * Schließungen freigegeben waren. Damit wird eine Rückmeldung beim
       * Einlesen gegen die Freigabe geprüft - wie es der Server tut. */
      freigabenLokal: [],
      /* Was der Kunde über Freigabe-Links neu angelegt hat: seine vorläufige
       * Kennung („neu-…“) -> die Kennung im Aufmaß. Damit legt dieselbe
       * Rückmeldung, zweimal eingelesen oder vom Kunden nachgebessert, nichts
       * doppelt an. Dazu die Kennzeichen bereits übernommener Rückmeldungen. */
      kundenKennungen: {},
      europlanNamen: {},          // Name und Schl.Nr. automatischer Zentralgruppen im Europlan, vom Anwender geändert
      europlanVorschlaegeAus: [], // abgelehnte Vorschläge „gleichschließend“ (Türkennungen, mit Komma)
      freigabeAntworten: [],
      /* Mitarbeiter und Gruppen des Kunden. Die Spalten des Plans beziehen
       * sich darauf: eine Gruppe (alle Mitglieder), ein einzelner
       * Mitarbeiter oder eine Schließung (Schlüssel) mit benannten Trägern. */
      mitarbeiter: [],
      gruppen: [],
      /* Verbindliche Freigabe des Plans durch den Kunden (nur über den Server):
       * { am, name, funktion, code, art, stand } - 'stand' ist der Prüfwert des
       * Plans zum Zeitpunkt der Freigabe, damit spätere Änderungen auffallen. */
      freigabe: null,

      erstellt: new Date().toISOString(),
      geaendert: new Date().toISOString(),
      standorte: [],      // Struktur: Standort > Gebäude > Etage/Abteilung
      tueren: [],
      schliessungen: [],  // Spalten des Kreuzschließplans
      matrix: {}          // "tuerId|schliessungId" -> BerechtigungsId
    };
  }

  /* =========================================================================
   * Welches System gilt für eine bestimmte Tür?
   * ======================================================================
   * Bei einer reinen Anlage ergibt es sich unmittelbar aus dem Projekt.
   * Bei einer Hybridanlage entscheidet die Angabe an der Tür.
   */
  function tuerSystemId(projekt, tuer) {
    if (!projekt) return '';
    if (projekt.anlagenart === 'mechanik') return projekt.systemMechanik || '';
    if (projekt.anlagenart === 'elektronik') return projekt.systemElektronik || '';
    if (projekt.anlagenart === 'hybrid') {
      if (tuer && tuer.tuerTechnologie === 'mechanik') return projekt.systemMechanik || '';
      if (tuer && tuer.tuerTechnologie === 'elektronik') return projekt.systemElektronik || '';
      return '';   /* an dieser Tür noch nicht entschieden */
    }
    return '';
  }

  /* Technologie dieser Tür: bei reinen Anlagen aus der Anlagenart,
   * bei Hybrid aus der Entscheidung an der Tür. */
  function tuerTechnologie(projekt, tuer) {
    if (!projekt) return '';
    if (projekt.anlagenart === 'hybrid') return (tuer && tuer.tuerTechnologie) || '';
    return projekt.anlagenart || '';
  }

  function istTuerElektronisch(projekt, tuer) {
    return tuerTechnologie(projekt, tuer) === 'elektronik';
  }

  /* Ist die Anlage überhaupt schon festgelegt? */
  function anlageVollstaendig(projekt) {
    if (!projekt || !projekt.anlagenart) return false;
    if (projekt.anlagenart === 'mechanik') return !!projekt.systemMechanik;
    if (projekt.anlagenart === 'elektronik') return !!projekt.systemElektronik;
    if (projekt.anlagenart === 'hybrid') return !!projekt.systemMechanik && !!projekt.systemElektronik;
    return false;
  }

  /* --- Struktur ----------------------------------------------------------
   * Bewusst flach mit Parent-Referenz: einfacher zu serialisieren, zu
   * sortieren und in Listen/PDF zu gruppieren als ein echter Baum.
   * ebene: 'standort' | 'gebaeude' | 'bereich'
   * -------------------------------------------------------------------- */
  function neuerStrukturknoten(ebene, name, parentId) {
    return {
      id: uid('str'),
      ebene: ebene,
      name: name || '',
      parentId: parentId || null,
      bemerkung: '',
      sort: 0
    };
  }

  /* Anzahl einer Tür: ganze Zahl ab 1. Nachkommastellen, negative und
     leere Werte kommen nur von außen (Import, Abgleich) und werden hier
     geglättet, damit Summen und Berichte stimmen. */
  function anzahlNormieren(wert) {
    var n = parseInt(wert, 10);
    return (isFinite(n) && n >= 1) ? n : 1;
  }

  /* --- Tür ---------------------------------------------------------------- */
  function neueTuer(vorgabe) {
    var t = {
      id: uid('tur'),
      nummer: '',                 // Türnummer / Kurzbezeichnung, z.B. "EG.01"
      bezeichnung: '',            // Raumname, z.B. "Büro Geschäftsleitung"
      strukturId: null,           // Referenz auf Strukturknoten (tiefste Ebene)
      etage: '',                  // freies Etagenfeld, falls keine Struktur gepflegt
      kategorie: '',
      anzahl: 1,                  // identische Türen zusammenfassen
      status: 'aufgemessen',      // beim Anlegen gilt die Tür als aufgemessen
      statusVonHand: false,       // true, sobald der Status selbst gewählt wurde

      /* --- System ---
       * Das System steht im Projekt. Hier wird nur bei einer Hybridanlage
       * entschieden, ob diese Tür mechanisch oder elektronisch ausgeführt
       * wird; bei reinen Anlagen ergibt sich alles aus dem Projekt. */
      tuerTechnologie: '',        // nur bei Hybridanlage: 'mechanik' | 'elektronik'
      systemNotiz: '',            // Abweichung oder Besonderheit zu dieser Tür

      /* --- Bauteilbedarf ---
       * Jede Angabe wird genau einmal erfasst. Die Technologie steckt im
       * System, nicht noch einmal in der Bauform. */
      brauchtZylinder: true,
      brauchtBeschlag: false,
      brauchtSchloss: false,
      brauchtWandleser: false,

      zylinderBauform: '',        // genau eine Bauform
      zylinderAusfuehrung: [],    // Zusatzfunktionen, mehrere möglich
      zylinderKnaufseite: '',     // nur bei Knaufzylinder
      zylinderSkgStufe: '',       // nur, wenn die Ausführung „SKG“ gewählt ist
      gleichschliessendMit: '',   // Kennung der Tür, mit der diese Tür gleichschließend ist ('' = eigene Schließung)
      produktcode: '',            // Type / Produktcode für den Europlan; leer = aus den Zylinderangaben gebildet
      zylinderPositionen: [],     // nur bei verschiedenen Längen: [{ stk, aussen, innen }], die erste gilt für masseAussen/-Innen
      eigenschluesselVorgeplant: false, // Eigenschlüssel vorgeplant, aber keine Schlüssel bestellt (ESL 0)

      beschlagBauform: '',
      beschlagBestueckung: '',
      beschlagSicherheit: '',     // nur bei Schutzbeschlag
      beschlagAusfuehrung: '',    // mechanisch oder elektronisch, ein-/beidseitig
      beschlagOptionen: [],       // BSZ, VdS, SKG - mehrere möglich
      beschlagSkgStufe: '',       // nur, wenn „SKG“ gewählt ist

      schlossBauform: '',
      schlossFunktion: '',

      /* --- Einsteckschloss im Detail (freiwillig) ---
       * Beim Bestellen eines Einsteckschlosses entscheidend, beim Aufmaß
       * vor Ort aber nicht immer zu ermitteln. Daher nie Pflicht. */
      schlossStulpform: '',
      schlossStulpbreite: '',
      schlossStulplaenge: '',
      schlossFallenart: '',           // stand früher in der Liste der Funktionen
      schlossRiegelausschluss: '',
      schlossVerriegelungspunkte: '',
      schlossNorm: '',

      komponenten: [],            // nur Bauteile, die sonst nirgends erfasst sind

      /* --- Maße --- */
      masseAussen: '',            // Zylinderlänge außen (mm)
      masseInnen: '',             // Zylinderlänge innen (mm)
      tuerblattstaerke: '',
      dornmass: '',
      entfernung: '',             // PZ-Entfernung Drücker->Zylinder
      vierkant: '',
      profilbreite: '',
      bohrbild: '',
      stulpmass: '',
      tuermaterial: '',
      dinRichtung: '',
      oeffnungsrichtung: '',
      masseBemerkung: '',

      /* --- Türmaße (freiwillig) --- */
      tuerbreite: '',
      tuerhoehe: '',
      tuerAnschlag: '',               // gefälzt / stumpf einschlagend

      /* --- Bestand (Altanlage) --- */
      bestandFabrikat: '',
      bestandZylinderart: '',
      bestandLaengeAussen: '',    // getrennt, damit beides auswählbar ist
      bestandLaengeInnen: '',
      bestandLaenge: '',          // früherer Sammeltext, z. B. "30/35"
      bestandAnzahlSchluessel: '',
      bestandBemerkung: '',

      /* --- Elektronik --- */
      elFunkabdeckung: '',        // gut / mittel / schlecht / nicht geprüft
      elStromversorgung: '',      // Batterie / 12V / PoE / vorhanden
      elVernetzung: '',           // offline / virtuelles Netzwerk / online
      elTuerueberwachung: false,
      elBemerkung: '',

      /* --- Strom und Kabel an der Tür (freiwillig) ---
       * Entscheidet bei elektronischen Beschlägen und Motorschlössern,
       * ob zusätzlich verlegt werden muss. */
      elKabeluebergang: '',
      elTueroeffnerBestand: false,
      elLeitungsweg: '',

      /* --- Notizen / Mängel --- */
      notiz: '',
      nacharbeit: false,
      nacharbeitText: '',

      /* --- Medien --- */
      fotos: [],                  // [{id, dataUrl, beschriftung, erstellt}]

      erstellt: new Date().toISOString(),
      geaendert: new Date().toISOString()
    };
    if (vorgabe) { for (var k in vorgabe) { if (Object.prototype.hasOwnProperty.call(vorgabe, k)) t[k] = vorgabe[k]; } }
    t.anzahl = anzahlNormieren(t.anzahl);
    return t;
  }

  /* Nächste laufende Türnummer eines Projekts. Gezählt wird bei 001
   * beginnend; vorhandene rein numerische Nummern werden berücksichtigt,
   * damit nach dem Löschen keine Nummer doppelt vergeben wird. */
  function naechsteLaufendeNummer(projekt) {
    var hoechste = 0;
    (projekt && projekt.tueren || []).forEach(function (t) {
      var treffer = /^0*(\d{1,6})$/.exec(String(t.nummer || '').trim());
      if (treffer) {
        var n = parseInt(treffer[1], 10);
        if (n > hoechste) hoechste = n;
      }
    });
    var naechste = String(hoechste + 1);
    while (naechste.length < 3) naechste = '0' + naechste;
    return naechste;
  }

  /* --- Schließung (Spalte im Kreuzschließplan) ----------------------------
   * Drei Arten von Spalten:
   *   'gruppe'       - eine Gruppe des Kunden; alle Mitglieder sind berechtigt
   *   'mitarbeiter'  - ein einzelner Mitarbeiter
   *   'schliessung'  - eine Schließung bzw. ein Schlüssel mit Rang im Plan
   *                    (GHS, HS ...); wer ihn bekommt, steht in 'traeger'
   * Die Bezeichnung wird bei Gruppen und Mitarbeitern aus deren Namen
   * geführt (spaltenAngleichen), damit Listen, PDF und Freigabe nichts
   * nachschlagen müssen. */
  function neueSchliessung(vorgabe) {
    var s = {
      id: uid('sch'),
      art: 'schliessung',        // 'schliessung' | 'gruppe' | 'mitarbeiter'
      gruppeId: '',              // bei art 'gruppe'
      mitarbeiterId: '',         // bei art 'mitarbeiter'
      kuerzel: '',
      bezeichnung: '',
      typ: '',                   // Rang im Plan (GHS, HS, GS, UGS, EZ, extern) - nur bei 'schliessung'
      traeger: [],               // Kennungen der Mitarbeiter, die diesen Schlüssel bekommen (nur 'schliessung')
      medien: [],                // [{ typ, anzahl }] - nur, wenn keine Träger benannt sind
      bemerkung: '',
      sort: 0
    };
    if (vorgabe) { for (var k in vorgabe) { if (Object.prototype.hasOwnProperty.call(vorgabe, k)) s[k] = vorgabe[k]; } }
    if (!s.art) s.art = 'schliessung';
    if (!Array.isArray(s.traeger)) s.traeger = [];
    s.medien = medienBereinigen(s.medien);
    return s;
  }

  /* Person einer Schließung aus einer früheren Fassung - nur noch für die
   * Überführung gebraucht. */
  function neuePerson(vorgabe) {
    var x = { id: uid('per'), name: '', funktion: '', anzahlMedien: 1 };
    if (vorgabe) { for (var k in vorgabe) { if (Object.prototype.hasOwnProperty.call(vorgabe, k)) x[k] = vorgabe[k]; } }
    return x;
  }

  /* --- Mitarbeiter und Gruppen des Kunden --------------------------------- */
  function neuerMitarbeiter(vorgabe) {
    var m = {
      id: uid('ma'),
      name: '',                  // Vorname Nachname in einem Feld
      funktion: '',              // aus früheren Fassungen; wird gezeigt, aber nicht mehr abgefragt
      gruppen: [],               // Kennungen der Gruppen - mehrere möglich
      medien: []                 // [{ typ, anzahl }] - was dieser Mitarbeiter bekommt
    };
    if (vorgabe) { for (var k in vorgabe) { if (Object.prototype.hasOwnProperty.call(vorgabe, k)) m[k] = vorgabe[k]; } }
    if (!Array.isArray(m.gruppen)) m.gruppen = [];
    m.gruppen = m.gruppen.filter(function (x) { return typeof x === 'string' && x; });
    m.medien = medienBereinigen(m.medien);
    return m;
  }

  function neueGruppe(vorgabe) {
    var g = { id: uid('grp'), name: '' };
    if (vorgabe) { for (var k in vorgabe) { if (Object.prototype.hasOwnProperty.call(vorgabe, k)) g[k] = vorgabe[k]; } }
    return g;
  }

  /* Eine Medienliste in die feste Form [{ typ, anzahl }] bringen. Gleiche
   * Arten werden zusammengezogen, Unbrauchbares fällt heraus. */
  function medienBereinigen(liste) {
    if (!Array.isArray(liste)) return [];
    var aus = [];
    liste.forEach(function (x) {
      if (x === null || x === undefined) return;
      var typ = '', anzahl = 1;
      if (Array.isArray(x)) { typ = x[0]; anzahl = x[1]; }
      else if (typeof x === 'object') { typ = x.typ; anzahl = x.anzahl; }
      else if (typeof x === 'string') { typ = x; }
      else return;
      typ = String(typ === undefined || typ === null ? '' : typ).trim().slice(0, 60);
      var n = parseInt(anzahl, 10);
      if (!isFinite(n) || n < 1) n = 1;
      if (n > 999) n = 999;
      var da = aus.filter(function (y) { return y.typ === typ; })[0];
      if (da) da.anzahl = Math.min(999, da.anzahl + n); else aus.push({ typ: typ, anzahl: n });
    });
    return aus;
  }

  /* Anzahl Medien eines Mitarbeiters: die Summe seiner Einträge. Ohne
   * Eintrag gilt ein Medium - wer im Plan steht, braucht eines. */
  function mitarbeiterMedienAnzahl(m) {
    var liste = medienBereinigen(m && m.medien);
    if (!liste.length) return 1;
    return liste.reduce(function (sum, x) { return sum + x.anzahl; }, 0);
  }

  function mitarbeiterVon(projekt, id) {
    if (!id || !projekt) return null;
    return (projekt.mitarbeiter || []).filter(function (m) { return m && m.id === id; })[0] || null;
  }
  function gruppeVon(projekt, id) {
    if (!id || !projekt) return null;
    return (projekt.gruppen || []).filter(function (g) { return g && g.id === id; })[0] || null;
  }
  function gruppenMitglieder(projekt, gruppeId) {
    if (!gruppeId) return [];
    return (projekt.mitarbeiter || []).filter(function (m) {
      return m && Array.isArray(m.gruppen) && m.gruppen.indexOf(gruppeId) !== -1;
    });
  }

  /* Wer steht hinter einer Spalte? Bei einer Gruppe ihre Mitglieder, bei
   * einem Mitarbeiter er selbst, bei einer Schließung ihre Träger. */
  function spaltenMitglieder(projekt, s) {
    if (!s || !projekt) return [];
    if (s.art === 'gruppe') return gruppenMitglieder(projekt, s.gruppeId);
    if (s.art === 'mitarbeiter') { var m = mitarbeiterVon(projekt, s.mitarbeiterId); return m ? [m] : []; }
    return (s.traeger || []).map(function (id) { return mitarbeiterVon(projekt, id); }).filter(Boolean);
  }

  /* Anzahl Medien einer Spalte: die Summe über die Mitarbeiter dahinter.
   * Eine Schließung ohne benannte Träger zählt ihre eigene Medienliste. */
  function medienAnzahl(projekt, s) {
    if (!s) return 0;
    var leute = spaltenMitglieder(projekt, s);
    if (leute.length) {
      return leute.reduce(function (sum, m) { return sum + mitarbeiterMedienAnzahl(m); }, 0);
    }
    /* Ohne Mitglieder dahinter zählt die eigene Liste - auch bei einer
       Gruppe, deren Mitglieder (noch) nicht namentlich bekannt sind. */
    return medienBereinigen(s.medien).reduce(function (sum, x) { return sum + x.anzahl; }, 0);
  }

  /* Kurztext zum Träger einer Spalte - für Spaltenköpfe, Listen und PDF */
  function traegerText(projekt, s) {
    if (!s) return '';
    var leute = spaltenMitglieder(projekt, s);
    if (s.art === 'gruppe') {
      return 'Gruppe' + (leute.length
        ? ' · ' + leute.length + (leute.length === 1 ? ' Mitglied' : ' Mitglieder')
        : ' · ohne Mitglieder');
    }
    if (s.art === 'mitarbeiter') return leute.length ? leute[0].name : 'Mitarbeiter nicht mehr vorhanden';
    if (!leute.length) return '';
    if (leute.length <= 2) return leute.map(function (m) { return m.name; }).join(', ');
    return leute[0].name + ' und ' + (leute.length - 1) + ' weitere';
  }

  /* Was für eine Spalte ist das? - als lesbares Wort */
  function spaltenArtText(s) {
    if (!s) return '';
    if (s.art === 'gruppe') return 'Gruppe';
    if (s.art === 'mitarbeiter') return 'Mitarbeiter';
    var K2 = kat();
    var t = K2 && K2.SCHLIESSUNG_TYPEN ? K2.SCHLIESSUNG_TYPEN.filter(function (x) { return x.id === s.typ; })[0] : null;
    return t ? t.label : 'Schließung';
  }

  /* Bezeichnung der Spalten aus Gruppen- und Mitarbeiternamen nachführen.
   * Verwaiste Verweise (Gruppe oder Mitarbeiter gelöscht) behalten ihren
   * letzten Namen. */
  function spaltenAngleichen(projekt) {
    (projekt.schliessungen || []).forEach(function (s) {
      if (!s) return;
      if (s.art === 'gruppe') {
        var g = gruppeVon(projekt, s.gruppeId);
        if (g && g.name) s.bezeichnung = g.name;
      } else if (s.art === 'mitarbeiter') {
        var m = mitarbeiterVon(projekt, s.mitarbeiterId);
        if (m && m.name) s.bezeichnung = m.name;
      }
    });
    return projekt;
  }

  function spaltenSortiert(projekt) {
    return (projekt.schliessungen || []).slice().sort(function (a, b) {
      return ((a.sort || 0) - (b.sort || 0)) ||
             String(a.kuerzel || '').localeCompare(String(b.kuerzel || ''), 'de', { numeric: true });
    });
  }

  /* Welche Spalten berechtigen einen Mitarbeiter? */
  function spaltenVonMitarbeiter(projekt, mitarbeiterId) {
    return spaltenSortiert(projekt).filter(function (s) {
      return spaltenMitglieder(projekt, s).some(function (m) { return m.id === mitarbeiterId; });
    });
  }

  /* Mitarbeiter, die über mehr als eine Spalte berechtigt sind - etwa
   * einzeln und zusätzlich über ihre Gruppe. Das ist erlaubt, aber ein
   * Hinweis wert; Medien gibt es trotzdem nur einmal je Mitarbeiter. */
  function doppelteMitarbeiter(projekt) {
    var aus = [];
    (projekt.mitarbeiter || []).forEach(function (m) {
      var spalten = spaltenVonMitarbeiter(projekt, m.id);
      if (spalten.length > 1) aus.push({ mitarbeiter: m, spalten: spalten });
    });
    return aus;
  }

  /* Mitarbeiter, die in keiner Spalte stehen - sie bekommen (noch) kein Medium */
  function mitarbeiterOhneSpalte(projekt) {
    return (projekt.mitarbeiter || []).filter(function (m) {
      return spaltenVonMitarbeiter(projekt, m.id).length === 0;
    });
  }

  /* Spalte eines Mitarbeiters bzw. einer Gruppe anlegen, falls es sie
   * noch nicht gibt. Gibt die Spalte zurück. */
  function spalteFuer(projekt, art, id) {
    var da = (projekt.schliessungen || []).filter(function (s) {
      return s.art === art && (art === 'gruppe' ? s.gruppeId === id : s.mitarbeiterId === id);
    })[0];
    if (da) return da;
    var sort = (projekt.schliessungen || []).reduce(function (max, s) { return Math.max(max, (s.sort || 0) + 1); }, 0);
    var name = art === 'gruppe' ? (gruppeVon(projekt, id) || {}).name : (mitarbeiterVon(projekt, id) || {}).name;
    var s = neueSchliessung(art === 'gruppe'
      ? { art: 'gruppe', gruppeId: id, sort: sort, kuerzel: kuerzelAus(name), bezeichnung: name || '' }
      : { art: 'mitarbeiter', mitarbeiterId: id, sort: sort, kuerzel: kuerzelAus(name), bezeichnung: name || '' });
    projekt.schliessungen.push(s);
    spaltenAngleichen(projekt);
    return s;
  }

  /* Mitarbeiter löschen: aus allen Trägerlisten nehmen, seine Spalte
   * mitsamt Berechtigungen entfernen. */
  function mitarbeiterLoeschen(projekt, id) {
    projekt.mitarbeiter = (projekt.mitarbeiter || []).filter(function (m) { return m.id !== id; });
    projekt.schliessungen = (projekt.schliessungen || []).filter(function (s) {
      return !(s.art === 'mitarbeiter' && s.mitarbeiterId === id);
    });
    projekt.schliessungen.forEach(function (s) {
      if (Array.isArray(s.traeger)) s.traeger = s.traeger.filter(function (x) { return x !== id; });
    });
    matrixAufraeumen(projekt);
  }

  /* Gruppe löschen: aus allen Mitarbeitern nehmen, ihre Spalte entfernen. */
  function gruppeLoeschen(projekt, id) {
    projekt.gruppen = (projekt.gruppen || []).filter(function (g) { return g.id !== id; });
    (projekt.mitarbeiter || []).forEach(function (m) {
      m.gruppen = (m.gruppen || []).filter(function (x) { return x !== id; });
    });
    projekt.schliessungen = (projekt.schliessungen || []).filter(function (s) {
      return !(s.art === 'gruppe' && s.gruppeId === id);
    });
    matrixAufraeumen(projekt);
  }

  /* Prüfwert über alles, was der Kunde freigibt: Spalten, Berechtigungen,
   * Mitarbeiter, Gruppen und die Türen (Nummer und Bezeichnung) als Zeilen
   * des Plans. Ändert sich danach etwas, weicht der Wert vom bei der
   * Freigabe gemerkten ab. Der Vorsatz „v2:“ trennt ihn von der ersten
   * Fassung ohne Türen: alte Freigaben werden weiter nach ihr verglichen
   * und schlagen nicht grundlos Alarm. */
  function freigabeStand(projekt) {
    var teile = standTeile(projekt);
    (projekt.tueren || []).slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); })
      .forEach(function (t) { teile.push(['T', t.id || '', t.nummer || '', t.bezeichnung || ''].join('|')); });
    return 'v2:' + pruefsumme(teile);
  }
  function freigabeStandV1(projekt) { return pruefsumme(standTeile(projekt)); }
  function pruefsumme(teile) {
    var text = teile.join('\n'), h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    return h.toString(36) + '-' + text.length.toString(36);
  }
  function standTeile(projekt) {
    spaltenAngleichen(projekt);
    var teile = [];
    spaltenSortiert(projekt).forEach(function (s) {
      teile.push([s.art, s.kuerzel || '', s.bezeichnung || '', (s.traeger || []).slice().sort().join('+')].join('|'));
    });
    Object.keys(projekt.matrix || {}).sort().forEach(function (k) { teile.push(k + '=' + projekt.matrix[k]); });
    (projekt.mitarbeiter || []).slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); })
      .forEach(function (m) {
        teile.push(['M', m.name || '', (m.gruppen || []).slice().sort().join('+'),
          medienBereinigen(m.medien).map(function (x) { return x.typ + 'x' + x.anzahl; }).join('+')].join('|'));
      });
    (projekt.gruppen || []).slice().sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); })
      .forEach(function (g) { teile.push('G|' + (g.name || '')); });
    return teile;
  }

  /* Hat sich der Plan seit der verbindlichen Freigabe geändert? */
  function seitFreigabeGeaendert(projekt) {
    if (!projekt || !projekt.freigabe || !projekt.freigabe.stand) return false;
    var gemerkt = String(projekt.freigabe.stand);
    if (gemerkt.indexOf('v2:') === 0) return freigabeStand(projekt) !== gemerkt;
    return freigabeStandV1(projekt) !== gemerkt;
  }

  /* Welche Identmedien kommen in diesem Projekt überhaupt in Frage?
   * Sie ergeben sich aus den gewählten Systemen - ein AirKey-Projekt
   * braucht keine Auswahl über SimonsVoss-Transponder. */
  function identmedienAuswahl(projekt, extraSysteme) {
    var K2 = kat();
    if (!K2) return [];
    var aus = [], gesehen = Object.create(null);
    [projekt && projekt.systemMechanik, projekt && projekt.systemElektronik]
      .filter(Boolean).forEach(function (sid) {
        var sys = K2.systemById(sid, extraSysteme);
        ((sys && sys.identmedien) || []).forEach(function (m) {
          if (gesehen[m]) return;
          gesehen[m] = true; aus.push(m);
        });
      });
    return aus;
  }

  /* --- Matrix-Zugriff ----------------------------------------------------- */
  function matrixKey(tuerId, schliessungId) { return tuerId + '|' + schliessungId; }

  /* Die Matrix ist ein Objekt mit Schlüsseln „tuerId|schliessungId“. Nach dem
   * Weg über den Server (PHP) kommt ein leeres Objekt als leere Liste zurück;
   * in eine Liste eingetragene Berechtigungen gingen beim nächsten Speichern
   * als JSON verloren. Deshalb wird hier immer ein echtes Objekt daraus. */
  function objektAusArray(wert) {
    if (!wert || typeof wert !== 'object') return {};
    if (!Array.isArray(wert)) return wert;
    var aus = {};
    Object.keys(wert).forEach(function (k) { if (!/^\d+$/.test(k) && wert[k] !== undefined) aus[k] = wert[k]; });
    return aus;
  }

  function getBerechtigung(projekt, tuerId, schliessungId) {
    return projekt.matrix[matrixKey(tuerId, schliessungId)] || 'nein';
  }

  function setBerechtigung(projekt, tuerId, schliessungId, wert) {
    var key = matrixKey(tuerId, schliessungId);
    if (!wert || wert === 'nein') { delete projekt.matrix[key]; }
    else { projekt.matrix[key] = wert; }
    return projekt;
  }

  /* --- Gleichschließung ---------------------------------------------------
   * Türen mit gleicher Schließung hängen an einer Haupttür: Die Zylindernummer
   * ist die Türnummer der Haupttür, die Mitläufer bekommen .1, .2 und so weiter.
   * Ihre Berechtigungen sind immer identisch - das Werkzeug hält sie gleich. */
  function basisTuer(projekt, tuer) {
    var t = typeof tuer === 'string' ? tuerVon(projekt, tuer) : tuer;
    var gesehen = Object.create(null);
    while (t && t.gleichschliessendMit) {
      if (gesehen[t.id]) break;        /* Kreis: hier abbrechen */
      gesehen[t.id] = true;
      var weiter = tuerVon(projekt, t.gleichschliessendMit);
      if (!weiter) break;
      t = weiter;
    }
    return t || null;
  }
  function tuerVon(projekt, id) {
    if (!projekt || !id) return null;
    var liste = projekt.tueren || [];
    for (var i = 0; i < liste.length; i++) { if (liste[i] && liste[i].id === id) return liste[i]; }
    return null;
  }
  /* Alle Türen einer Schließung, die Haupttür zuerst, die Mitläufer in Türreihenfolge. */
  function schliessungsTueren(projekt, tuer) {
    var basis = basisTuer(projekt, tuer);
    if (!basis) return [];
    var aus = [basis];
    (projekt.tueren || []).forEach(function (t) {
      if (t && t.id !== basis.id && basisTuer(projekt, t) === basis) aus.push(t);
    });
    return aus;
  }
  function istMitlaeufer(projekt, tuer) {
    var basis = basisTuer(projekt, tuer);
    return !!(basis && tuer && basis.id !== tuer.id);
  }
  /* Die Zylindernummer bezeichnet die Schließung: Gleichschließende Zylinder
   * (Haupttür und Mitläufer) tragen dieselbe Nummer - so liest sie der
   * Hersteller (im EVVA-Formular haben alle Zylinder mit derselben Zyl.Nr.
   * denselben Schlüssel). Die Nummer ist die Türnummer der Haupttür. */
  function zylinderNummer(projekt, tuer) {
    var basis = basisTuer(projekt, tuer);
    if (!basis) return '';
    /* Ohne Türnummer gibt es keine Zylindernummer. Ein „?“ wäre im
       Bestellformular ein unzulässiges Zeichen. */
    return String(basis.nummer || '').trim();
  }
  /* Tür an eine Schließung hängen (basisId) oder lösen (''). Mitläufer der
   * Tür wandern mit. Kreise sind ausgeschlossen: Die Basis darf nicht zur
   * eigenen Schließung gehören. Die Kreuze der Haupttür werden übernommen. */
  function gleichschliessendSetzen(projekt, tuerId, basisId) {
    var t = tuerVon(projekt, tuerId);
    if (!t) return false;
    if (!basisId) { t.gleichschliessendMit = ''; return true; }
    var basis = basisTuer(projekt, basisId);
    if (!basis || basis.id === t.id) return false;
    /* Gehört die Basis zur Schließung dieser Tür, entstünde ein Kreis */
    var eigene = schliessungsTueren(projekt, t);
    for (var i = 0; i < eigene.length; i++) { if (eigene[i].id === basis.id) return false; }
    /* Was die angehängte Schließung bisher durfte, darf die gemeinsame
       Schließung danach auch: Die Berechtigungen werden vereinigt, damit
       kein Eigenschlüssel und keine Spalte still ihre Kreuze verliert. */
    (projekt.schliessungen || []).forEach(function (s) {
      var bei = getBerechtigung(projekt, t.id, s.id), dort = getBerechtigung(projekt, basis.id, s.id);
      if (bei !== 'nein' && dort === 'nein') setBerechtigung(projekt, basis.id, s.id, bei);
    });
    t.gleichschliessendMit = basis.id;
    gleichschliessungAngleichen(projekt);
    return true;
  }
  /* Welche Zylindernummer bekäme die Tür, hinge sie an dieser Basis? -
     dieselbe Regel wie zylinderNummer (Reihenfolge der Türen im Aufmaß). */
  function zylinderNummerVorschau(projekt, tuer, basisId) {
    var basis = basisTuer(projekt, basisId);
    if (!basis) return '';
    /* Ohne Türnummer gibt es keine Zylindernummer, auch nicht als Vorschau */
    return String(basis.nummer || '').trim();
  }
  /* Ein Kürzel, das es im Plan noch nicht gibt: sonst mit a, b, c … */
  function kuerzelEindeutig(projekt, wunsch, ausnahmeId) {
    var basis = String(wunsch || 'S').trim().slice(0, 12) || 'S';
    var vergeben = Object.create(null);
    (projekt.schliessungen || []).forEach(function (s) { if (s && s.id !== ausnahmeId && s.kuerzel) vergeben[String(s.kuerzel).toLowerCase()] = true; });
    if (!vergeben[basis.toLowerCase()]) return basis;
    var zusatz = 'abcdefghijklmnopqrstuvwxyz';
    for (var i = 0; i < zusatz.length; i++) { var k = basis + zusatz[i]; if (!vergeben[k.toLowerCase()]) return k; }
    return basis + Math.floor(Math.random() * 9000 + 1000);
  }
  /* Verweise prüfen, Kreise lösen und die Kreuze jeder Schließung von der
   * Haupttür auf alle Mitläufer übertragen. */
  function gleichschliessungAngleichen(projekt) {
    var tueren = projekt.tueren || [];
    tueren.forEach(function (t) {
      if (!t) return;
      if (t.gleichschliessendMit && (t.gleichschliessendMit === t.id || !tuerVon(projekt, t.gleichschliessendMit))) t.gleichschliessendMit = '';
    });
    /* Kreise: Wer über seine Kette nicht bei einer Tür ohne Verweis landet, wird gelöst */
    tueren.forEach(function (t) {
      if (!t || !t.gleichschliessendMit) return;
      var gesehen = Object.create(null), x = t;
      while (x && x.gleichschliessendMit) {
        if (gesehen[x.id]) { t.gleichschliessendMit = ''; return; }
        gesehen[x.id] = true;
        x = tuerVon(projekt, x.gleichschliessendMit);
      }
    });
    (projekt.schliessungen || []).forEach(function (s) {
      tueren.forEach(function (t) {
        if (!t || !t.gleichschliessendMit) return;
        var basis = basisTuer(projekt, t);
        if (!basis || basis.id === t.id) return;
        setBerechtigung(projekt, t.id, s.id, getBerechtigung(projekt, basis.id, s.id));
      });
    });
    return projekt;
  }
  /* Eine Tür aus dem Aufmaß nehmen. Hängen gleichschließende Türen an ihr,
   * rückt die erste davon zur Haupttür auf und die übrigen hängen sich an sie:
   * Sonst zerfiele die Schließung still, und aus drei gleichen Zylindern
   * würden drei verschiedene. Zurück kommt die nachgerückte Tür oder null. */
  function tuerEntfernen(projekt, tuerId) {
    var weg = tuerVon(projekt, tuerId);
    if (!weg) return null;
    var erbe = null;
    if (basisTuer(projekt, weg) === weg) {
      var mit = schliessungsTueren(projekt, weg).slice(1);
      if (mit.length) {
        erbe = mit[0];
        erbe.gleichschliessendMit = '';
        mit.slice(1).forEach(function (t) { t.gleichschliessendMit = erbe.id; });
      }
    } else {
      /* Hing noch jemand an diesem Mitläufer statt an der Haupttür, zieht er um */
      (projekt.tueren || []).forEach(function (t) {
        if (t && t.gleichschliessendMit === weg.id) t.gleichschliessendMit = weg.gleichschliessendMit;
      });
    }
    projekt.tueren = projekt.tueren.filter(function (t) { return t !== weg; });
    matrixAufraeumen(projekt);
    gleichschliessungAngleichen(projekt);
    return erbe;
  }
  /* Berechtigung für eine ganze Schließung setzen - Haupttür und Mitläufer. */
  function berechtigungSetzenVerbund(projekt, tuerId, schliessungId, wert) {
    schliessungsTueren(projekt, tuerId).forEach(function (t) { setBerechtigung(projekt, t.id, schliessungId, wert); });
    return projekt;
  }
  /* Zählt ein Wert als Sperrberechtigung? (zeit/temp ja; sperr und plan nein) */
  function istBerechtigt(wert) { return wert === 'ja' || wert === 'zeit' || wert === 'temp'; }

  /* Type / Produktcode einer Tür für den Europlan: von Hand eingetragen oder
   * aus Bauform, Längen und Ausführungen gebildet (z. B. „DZ 31/36 BSZ“). */
  var BAUFORM_KURZ = {
    'Doppelzylinder': 'DZ', 'Halbzylinder': 'HZ', 'Knaufzylinder': 'KZ', 'Doppelknaufzylinder': 'DKZ',
    'Hebelzylinder': 'HEB', 'Möbelzylinder': 'MZ', 'Vorhangschloss / Bügelschloss': 'VHS',
    'Briefkastenzylinder': 'BKZ', 'Schaltzylinder': 'SZ', 'Rundzylinder': 'RZ', 'Blindzylinder': 'BLZ',
    'Motorzylinder EVVA EMZY': 'EMZY'
  };
  /* --- Zylinder als Bestellpositionen -------------------------------------
   * Eine Tür hat „anzahl“ Zylinder derselben Bauform und Ausführung. Meist
   * sind alle gleich lang (masseAussen/masseInnen). Brauchen sie verschiedene
   * Längen, steht in zylinderPositionen je Länge eine Position mit Stückzahl.
   * Die erste Position gilt immer für die Felder masseAussen/masseInnen der
   * Tür; die Stückzahl der Tür bleibt maßgeblich: Die erste Position nimmt,
   * was die übrigen nicht belegen. */
  /* Längen einheitlich mit Komma: „27.5“ und „27,5“ sind derselbe Zylinder -
     sonst stünden sie in Bestellung und Materialliste als zwei Positionen. */
  function massWert(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return isFinite(v) ? String(v).replace('.', ',') : '';
    return typeof v === 'string' ? v.trim().slice(0, 20).replace(/^(\d+)\.(\d+)$/, '$1,$2') : '';
  }
  /* Eine Länge als Zahl in deutscher Schreibweise (57,5) */
  function massText(zahl) { return String(Math.round(zahl * 10) / 10).replace('.', ','); }
  function positionenBereinigen(liste) {
    if (!Array.isArray(liste)) return [];
    var aus = liste.filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); }).slice(0, 50).map(function (x) {
      return { stk: Math.max(1, Math.min(999, parseInt(x.stk, 10) || 1)), aussen: massWert(x.aussen), innen: massWert(x.innen) };
    });
    return aus.length < 2 ? [] : aus;
  }
  function tuerAnzahl(tuer) { return Math.max(1, parseInt(tuer && tuer.anzahl, 10) || 1); }
  function zylinderPositionen(tuer) {
    if (!tuer) return [];
    var anzahl = tuerAnzahl(tuer);
    var erste = { stk: anzahl, aussen: massWert(tuer.masseAussen), innen: massWert(tuer.masseInnen), index: 0 };
    var liste = positionenBereinigen(tuer.zylinderPositionen);
    if (!liste.length || anzahl < 2) return [erste];
    var weitere = liste.slice(1).map(function (x, i) { return { stk: x.stk, aussen: x.aussen, innen: x.innen, index: i + 1 }; });
    /* Die Stückzahl der Tür gilt: Was über sie hinausgeht, fällt von hinten weg */
    var belegt = 0;
    weitere = weitere.filter(function (x) {
      if (belegt + 1 >= anzahl) return false;
      x.stk = Math.min(x.stk, anzahl - 1 - belegt);
      belegt += x.stk;
      return x.stk > 0;
    });
    erste.stk = anzahl - belegt;
    return [erste].concat(weitere);
  }
  function hatMehrerePositionen(tuer) { return zylinderPositionen(tuer).length > 1; }
  /* Positionen setzen (aus dem Plan oder dem Türformular): gleiche Längen
     werden zusammengefasst, die Stückzahl der Tür ist danach die Summe. */
  function zylinderPositionenSetzen(tuer, liste) {
    var zusammen = [];
    (Array.isArray(liste) ? liste : []).forEach(function (x) {
      if (!x) return;
      var stk = Math.max(0, Math.min(999, parseInt(x.stk, 10) || 0));
      if (!stk) return;
      var a = massWert(x.aussen), i = massWert(x.innen);
      var gleich = zusammen.filter(function (y) { return y.aussen === a && y.innen === i; })[0];
      if (gleich) gleich.stk += stk; else zusammen.push({ stk: stk, aussen: a, innen: i });
    });
    if (!zusammen.length) return false;
    tuer.masseAussen = zusammen[0].aussen;
    tuer.masseInnen = zusammen[0].innen;
    tuer.anzahl = Math.min(999, zusammen.reduce(function (s, x) { return s + x.stk; }, 0));
    tuer.zylinderPositionen = zusammen.length > 1 ? zusammen : [];
    return true;
  }
  /* Länge eines Zylinders als Text: „31/36“; Halbzylinder nur außen */
  function laengenText(tuer, pos) {
    pos = pos || zylinderPositionen(tuer)[0] || {};
    var a = massWert(pos.aussen), i = massWert(pos.innen);
    if (!a && !i) return '';
    if (tuer && tuer.zylinderBauform === 'Halbzylinder' && !i) return a + '/–';
    return (a || '?') + '/' + (i || '?');
  }
  function bauformKurz(tuer) {
    if (!tuer || tuer.brauchtZylinder === false) return '';
    var bauform = String(tuer.zylinderBauform || '');
    if (!bauform) return '';
    return BAUFORM_KURZ[bauform] || bauform.replace(/\s*\(.*\)\s*/, '').slice(0, 4).toUpperCase();
  }
  /* Ausführung kurz: Zusatzfunktionen ohne Klammerzusatz, SKG mit Stufe,
     Knaufseite beim Knaufzylinder. „gleichschließend“ steht schon in der
     Zyl.Nr. und zählt hier nicht. */
  function ausfuehrungText(tuer) {
    if (!tuer || tuer.brauchtZylinder === false) return '';
    var teile = [];
    if (tuer.zylinderBauform === 'Knaufzylinder' && tuer.zylinderKnaufseite) teile.push(String(tuer.zylinderKnaufseite));
    (tuer.zylinderAusfuehrung || []).forEach(function (x) {
      var kurz = String(x || '').replace(/\s*\(.*\)\s*/, '').trim();
      if (!kurz || kurz === 'gleichschließend') return;
      if (kurz === 'SKG' && tuer.zylinderSkgStufe) kurz = String(tuer.zylinderSkgStufe);
      teile.push(kurz);
    });
    return teile.join(', ');
  }
  /* Braucht dieser Zylinder Längen? Nicht bei Möbel-, Briefkastenzylinder
     und Vorhangschloss; beim Halbzylinder nur außen. */
  function zylinderBrauchtLaenge(tuer, seite) {
    if (!tuer || tuer.brauchtZylinder === false) return false;
    if (tuer.zylinderBauform && ZYL_OHNE_LAENGE.indexOf(tuer.zylinderBauform) !== -1) return false;
    if (seite === 'innen' && tuer.zylinderBauform === 'Halbzylinder') return false;
    return true;
  }
  /* Was fehlt für die Bestellung? Bauform und Längen jeder Position. */
  function zylinderLuecken(tuer) {
    var fehlt = [];
    if (!tuer || tuer.brauchtZylinder === false) return fehlt;
    if (!tuer.zylinderBauform) fehlt.push('bauform');
    zylinderPositionen(tuer).forEach(function (pos) {
      if (zylinderBrauchtLaenge(tuer, 'aussen') && !pos.aussen && fehlt.indexOf('aussen') === -1) fehlt.push('aussen');
      if (zylinderBrauchtLaenge(tuer, 'innen') && !pos.innen && fehlt.indexOf('innen') === -1) fehlt.push('innen');
    });
    if (tuer.zylinderBauform === 'Knaufzylinder' && !tuer.zylinderKnaufseite) fehlt.push('knaufseite');
    return fehlt;
  }
  /* Eine Zeile für Anzeige und Kundenseite: „DZ 31/36 · Freidreh“ */
  function zylinderKurzText(tuer) {
    if (!tuer || tuer.brauchtZylinder === false) return '';
    var teile = [bauformKurz(tuer)];
    var laengen = zylinderPositionen(tuer).map(function (pos) {
      var l = laengenText(tuer, pos);
      return l && hatMehrerePositionen(tuer) ? pos.stk + '× ' + l : l;
    }).filter(Boolean);
    if (laengen.length) teile.push(laengen.join(' + '));
    var aus = ausfuehrungText(tuer);
    var kopf = teile.filter(Boolean).join(' ');
    return aus ? (kopf ? kopf + ' · ' + aus : aus) : kopf;
  }

  function produktcode(projekt, tuer, position) {
    if (!tuer) return '';
    if (tuer.produktcode) return String(tuer.produktcode);
    if (tuer.brauchtZylinder === false) return '';
    var teile = [];
    var bauform = String(tuer.zylinderBauform || '');
    if (bauform) teile.push(BAUFORM_KURZ[bauform] || bauform.replace(/\s*\(.*\)\s*/, '').slice(0, 4).toUpperCase());
    var pos = position || zylinderPositionen(tuer)[0] || {};
    var a = massWert(pos.aussen), i2 = massWert(pos.innen);
    if (a || i2) teile.push((a || '?') + '/' + (i2 || '?'));
    (tuer.zylinderAusfuehrung || []).forEach(function (x) {
      var kurz = String(x || '').replace(/\s*\(.*\)\s*/, '').trim();
      if (kurz === 'gleichschließend') return;
      if (kurz) teile.push(kurz.length > 12 ? kurz.slice(0, 12) : kurz);
    });
    if (tuer.zylinderKnaufseite) teile.push(String(tuer.zylinderKnaufseite).replace('Knauf ', 'Kn. '));
    return teile.join(' ');
  }

  /* Entfernt Matrixeinträge, deren Tür oder Schließung gelöscht wurde. */
  function matrixAufraeumen(projekt) {
    var tIds = Object.create(null), sIds = Object.create(null), i;
    for (i = 0; i < projekt.tueren.length; i++) { if (projekt.tueren[i] && projekt.tueren[i].id) tIds[projekt.tueren[i].id] = true; }
    for (i = 0; i < projekt.schliessungen.length; i++) { if (projekt.schliessungen[i] && projekt.schliessungen[i].id) sIds[projekt.schliessungen[i].id] = true; }
    var entfernt = 0;
    Object.keys(projekt.matrix).forEach(function (key) {
      var teile = key.split('|');
      if (!tIds[teile[0]] || !sIds[teile[1]]) { delete projekt.matrix[key]; entfernt++; }
    });
    return entfernt;
  }

  /* --- Strukturpfad ------------------------------------------------------- */
  function strukturPfad(projekt, strukturId) {
    var pfad = [], guard = 0;
    var knoten = findeStruktur(projekt, strukturId);
    while (knoten && guard++ < 20) {
      pfad.unshift(knoten);
      knoten = knoten.parentId ? findeStruktur(projekt, knoten.parentId) : null;
    }
    return pfad;
  }

  function strukturPfadText(projekt, strukturId, trenner) {
    return strukturPfad(projekt, strukturId).map(function (k) { return k.name; })
      .join(trenner || ' › ');
  }

  function findeStruktur(projekt, id) {
    if (!id) return null;
    for (var i = 0; i < projekt.standorte.length; i++) {
      if (projekt.standorte[i].id === id) return projekt.standorte[i];
    }
    return null;
  }

  /* Ohne Elternteil heißt: parentId null - oder leer. Die Zusammenführung
   * des Abgleichs schreibt null als leeren Text; mit einem strengen
   * Vergleich fände der Baum danach keine Wurzel mehr, und die Gliederung
   * wäre unsichtbar, obwohl sie vollständig da ist. */
  function kinderVon(projekt, parentId) {
    var eltern = parentId || null;
    return ((projekt && projekt.standorte) || []).filter(function (k) { return k && (k.parentId || null) === eltern; })
      .sort(function (a, b) { return (a.sort - b.sort) || String(a.name || '').localeCompare(String(b.name || ''), 'de'); });
  }

  /* Ein Knoten und alle seine Unterknoten - als Kennungsliste. */
  function knotenMitUnter(projekt, knotenId) {
    var ids = [knotenId], i = 0;
    while (i < ids.length) {
      var aktuell = ids[i++];
      (projekt.standorte || []).forEach(function (k) {
        if (k.parentId === aktuell && ids.indexOf(k.id) === -1) ids.push(k.id);
      });
    }
    return ids;
  }

  /* Alle Türen eines Bereichs einschließlich seiner Unterbereiche, in der
   * Reihenfolge der Gliederung. */
  function tuerenUnter(projekt, knotenId) {
    var ids = knotenMitUnter(projekt, knotenId);
    var ordnung = strukturReihenfolge(projekt);
    return (projekt.tueren || []).filter(function (t) {
      return ids.indexOf(t.strukturId) !== -1;
    }).sort(function (a, b) {
      var oa = ordnung[a.strukturId] || 0, ob = ordnung[b.strukturId] || 0;
      if (oa !== ob) return oa - ob;
      return String(a.nummer || '').localeCompare(String(b.nummer || ''), 'de', { numeric: true }) ||
             String(a.bezeichnung || '').localeCompare(String(b.bezeichnung || ''), 'de');
    });
  }

  /* Löscht Knoten inkl. aller Unterknoten; Türen werden abgehängt (strukturId=null). */
  function loescheStruktur(projekt, id) {
    var zuLoeschen = [id];
    var i = 0;
    while (i < zuLoeschen.length) {
      var aktuell = zuLoeschen[i++];
      projekt.standorte.forEach(function (k) {
        if (k.parentId === aktuell && zuLoeschen.indexOf(k.id) === -1) zuLoeschen.push(k.id);
      });
    }
    projekt.standorte = projekt.standorte.filter(function (k) { return zuLoeschen.indexOf(k.id) === -1; });
    projekt.tueren.forEach(function (t) {
      if (zuLoeschen.indexOf(t.strukturId) !== -1) t.strukturId = null;
    });
    return zuLoeschen.length;
  }

  /* Reihenfolge der Strukturknoten in Baum-Durchlaufreihenfolge (Tiefensuche).
   * Damit erscheint "Erdgeschoss" vor "1. Obergeschoss", sofern der Anwender
   * die Knoten in dieser Reihenfolge angelegt bzw. sortiert hat. */
  function strukturReihenfolge(projekt) {
    var ordnung = Object.create(null), zaehler = 0;
    function lauf(parentId, tiefe) {
      if (tiefe > 10) return;
      kinderVon(projekt, parentId).forEach(function (k) {
        ordnung[k.id] = ++zaehler;
        lauf(k.id, tiefe + 1);
      });
    }
    lauf(null, 0);
    return ordnung;
  }

  /* --- Verwaiste Bereiche -------------------------------------------------
   * Türen, deren Bereich es in der Gliederung nicht mehr gibt. Beim Löschen
   * über die Oberfläche werden Türen abgehängt (strukturId = null); ein
   * solcher Verweis bleibt nur zurück, wenn die Gliederung auf anderem Weg
   * verschwunden ist - etwa durch einen Abgleich, der sie als gelöscht
   * ansah. Die Türen sind dann vollständig, nur ihr Bereich fehlt. */
  function verwaisteBereiche(projekt) {
    var gruppen = [], index = Object.create(null);
    (projekt.tueren || []).forEach(function (t) {
      if (!t || !t.strukturId || findeStruktur(projekt, t.strukturId)) return;
      if (!index[t.strukturId]) {
        index[t.strukturId] = { id: t.strukturId, tueren: [] };
        gruppen.push(index[t.strukturId]);
      }
      index[t.strukturId].tueren.push(t);
    });
    return gruppen;
  }

  var WIEDERHERGESTELLT = ' (wiederhergestellt)';

  /* Ein Platzhalter aus „Bereiche wiederherstellen“ - oder ein Eintrag,
   * der unter einem solchen hängt (ein wiederhergestellter Bereich kann
   * schon umbenannt sein; sein Platz unter dem Platzhalter verrät ihn). */
  function istWiederhergestellt(projekt, k) {
    var guard = 0;
    while (k && guard++ < 20) {
      if (String(k.name || '').indexOf(WIEDERHERGESTELLT) !== -1) return true;
      k = k.parentId ? findeStruktur(projekt, k.parentId) : null;
    }
    return false;
  }

  /* Die fehlenden Bereiche unter denselben Kennungen neu anlegen: Dann
   * hängen die Türen wieder daran, ohne dass eine Tür angefasst wird.
   * Standort und Gebäude darüber sind nicht mehr bekannt; sie entstehen
   * als „wiederhergestellt“ - zum Umbenennen. Gibt die neuen Einträge
   * zurück. */
  function bereicheWiederherstellen(projekt) {
    var verwaist = verwaisteBereiche(projekt);
    if (!verwaist.length) return [];
    if (!Array.isArray(projekt.standorte)) projekt.standorte = [];
    var standort = neuerStrukturknoten('standort', (projekt.objekt || projekt.kunde || 'Standort') + WIEDERHERGESTELLT, null);
    standort.sort = kinderVon(projekt, null).length;
    var gebaeude = neuerStrukturknoten('gebaeude', 'Gebäude' + WIEDERHERGESTELLT, standort.id);
    projekt.standorte.push(standort, gebaeude);
    var neu = [standort, gebaeude];
    verwaist.forEach(function (v, i) {
      /* Nennen alle Türen dieselbe Etage, ist das der beste Name */
      var etagen = v.tueren.map(function (t) { return String(t.etage || '').trim(); });
      var gleich = etagen[0] && etagen.every(function (e) { return e === etagen[0]; });
      var k = neuerStrukturknoten('bereich', gleich ? etagen[0] : ('Bereich ' + (i + 1) + WIEDERHERGESTELLT), gebaeude.id);
      k.id = v.id;          /* dieselbe Kennung - darum finden die Türen ihn wieder */
      k.sort = i;
      projekt.standorte.push(k);
      neu.push(k);
    });
    return neu;
  }

  /* Gliederung aus einer anderen Fassung desselben Aufmaßes übernehmen -
   * etwa aus einer Sicherung von vor dem Verlust. Es kommen nur Einträge
   * hinzu, die hier fehlen (nach Kennung); „wiederhergestellte“
   * Platzhalter bekommen Name und Platz aus der Quelle zurück. Vorhandene
   * Einträge und alle Türen bleiben unangetastet. Gibt die Zahl der
   * übernommenen Einträge zurück. */
  function gliederungUebernehmen(ziel, quelle) {
    if (!Array.isArray(ziel.standorte)) ziel.standorte = [];
    var hier = Object.create(null);
    ziel.standorte.forEach(function (k) { if (k && k.id) hier[k.id] = k; });
    var anzahl = 0;
    ((quelle && quelle.standorte) || []).forEach(function (k) {
      if (!k || !k.id) return;
      var sauber = {
        id: k.id, ebene: k.ebene || 'standort', name: String(k.name || ''),
        parentId: k.parentId || null, bemerkung: String(k.bemerkung || ''),
        sort: typeof k.sort === 'number' ? k.sort : 0
      };
      var da = hier[k.id];
      if (!da) { ziel.standorte.push(sauber); hier[k.id] = sauber; anzahl++; return; }
      if (istWiederhergestellt(ziel, da)) {
        da.name = sauber.name; da.ebene = sauber.ebene; da.parentId = sauber.parentId; da.sort = sauber.sort;
        anzahl++;
      }
    });
    /* Ein Eintrag, dessen Elternteil nirgends steht, wird zum Standort -
       sonst wäre er unsichtbar. */
    ziel.standorte.forEach(function (k) {
      if (k.parentId && !hier[k.parentId]) { k.parentId = null; k.ebene = 'standort'; }
    });
    /* Leere Platzhalter von „Bereiche wiederherstellen“ räumen sich weg */
    var weg = true;
    while (weg) {
      weg = false;
      ziel.standorte.slice().forEach(function (k) {
        if (String(k.name || '').indexOf(WIEDERHERGESTELLT) === -1) return;
        if (kinderVon(ziel, k.id).length || tuerenUnter(ziel, k.id).length) return;
        ziel.standorte.splice(ziel.standorte.indexOf(k), 1); weg = true;
      });
    }
    return anzahl;
  }

  /* --- Türen gruppiert nach Struktur (für Listen & PDF) ------------------- */
  function tuerenGruppiert(projekt) {
    var gruppen = [], index = Object.create(null);
    var ordnung = strukturReihenfolge(projekt);
    projekt.tueren.forEach(function (t) {
      var key = t.strukturId || '__ohne__';
      if (!index[key]) {
        index[key] = {
          key: key,
          titel: t.strukturId ? (strukturPfadText(projekt, t.strukturId) || 'Bereich nicht mehr vorhanden') : 'Ohne Zuordnung',
          tueren: []
        };
        gruppen.push(index[key]);
      }
      index[key].tueren.push(t);
    });
    gruppen.sort(function (a, b) {
      if (a.key === '__ohne__') return 1;
      if (b.key === '__ohne__') return -1;
      var oa = ordnung[a.key], ob = ordnung[b.key];
      if (oa !== undefined && ob !== undefined) return oa - ob;
      return a.titel.localeCompare(b.titel, 'de', { numeric: true });
    });
    gruppen.forEach(function (g) {
      g.tueren.sort(function (a, b) {
        return String(a.nummer || '').localeCompare(String(b.nummer || ''), 'de', { numeric: true }) ||
               String(a.bezeichnung || '').localeCompare(String(b.bezeichnung || ''), 'de');
      });
    });
    return gruppen;
  }

  /* =========================================================================
   * Blanko-Schließplan
   * ======================================================================
   * Voreingestellt gibt es nur den Generalhauptschlüssel - alle weiteren
   * Spalten benennt der Anwender selbst: seine Gruppen und Mitarbeiter.
   * Der Blanko-Plan legt den GHS an (berechtigt an allen Türen) und auf
   * Wunsch je Gruppe und je Mitarbeiter ohne eigene Spalte eine leere
   * Spalte, damit nur noch die Berechtigungen anzutippen sind.
   *
   * optionen: { ghs, proGruppe, proMitarbeiter }
   */
  function blankoSchliessplan(projekt, optionen) {
    optionen = optionen || {};
    var angelegt = 0, berechtigungen = 0;
    var sortZaehler = (projekt.schliessungen || []).reduce(function (max, s) { return Math.max(max, (s.sort || 0) + 1); }, 0);
    function anlegen(vorgabe) {
      var s = neueSchliessung(vorgabe);
      s.sort = sortZaehler++;
      projekt.schliessungen.push(s);
      angelegt++;
      return s;
    }
    if (optionen.ghs !== false && !projekt.schliessungen.some(function (s) { return s.typ === 'ghs'; })) {
      var ghs = anlegen({ kuerzel: 'GHS', bezeichnung: 'Generalhauptschlüssel', typ: 'ghs',
                          medien: [{ typ: '', anzahl: 2 }] });
      projekt.tueren.forEach(function (t) { setBerechtigung(projekt, t.id, ghs.id, 'ja'); berechtigungen++; });
    }
    if (optionen.proGruppe) {
      (projekt.gruppen || []).forEach(function (g) {
        if (projekt.schliessungen.some(function (s) { return s.art === 'gruppe' && s.gruppeId === g.id; })) return;
        anlegen({ art: 'gruppe', gruppeId: g.id, bezeichnung: g.name, kuerzel: kuerzelAus(g.name) });
      });
    }
    if (optionen.proMitarbeiter) {
      (projekt.mitarbeiter || []).forEach(function (m) {
        if (projekt.schliessungen.some(function (s) { return s.art === 'mitarbeiter' && s.mitarbeiterId === m.id; })) return;
        anlegen({ art: 'mitarbeiter', mitarbeiterId: m.id, bezeichnung: m.name, kuerzel: kuerzelAus(m.name) });
      });
    }
    spaltenAngleichen(projekt);
    return { angelegt: angelegt, berechtigungen: berechtigungen };
  }

  /* Aus einem Namen ein kurzes, lesbares Kürzel bilden. */
  function kuerzelAus(name) {
    var t = String(name || '').trim();
    if (!t) return 'X';
    /* Führende Zahl beibehalten: "1. Obergeschoss" -> "1OG" */
    var zahl = /^(\d+)/.exec(t);
    var woerter = t.replace(/[^\wäöüÄÖÜß\s]/g, ' ').split(/\s+/).filter(Boolean);
    var buchstaben = woerter.map(function (w) { return w[0]; }).join('').toUpperCase();
    var kurz = (zahl ? zahl[1] : '') + buchstaben.replace(/^\d+/, '');
    return kurz.slice(0, 5) || 'X';
  }

  /* Wie viele Spalten würde ein Blanko-Plan anlegen? */
  function blankoVorschau(projekt, optionen) {
    optionen = optionen || {};
    var n = 0;
    if (optionen.ghs !== false && !projekt.schliessungen.some(function (s) { return s.typ === 'ghs'; })) n++;
    if (optionen.proGruppe) {
      n += (projekt.gruppen || []).filter(function (g) {
        return !projekt.schliessungen.some(function (s) { return s.art === 'gruppe' && s.gruppeId === g.id; });
      }).length;
    }
    if (optionen.proMitarbeiter) {
      n += (projekt.mitarbeiter || []).filter(function (m) {
        return !projekt.schliessungen.some(function (s) { return s.art === 'mitarbeiter' && s.mitarbeiterId === m.id; });
      }).length;
    }
    return n;
  }

  /* --- Materialliste ------------------------------------------------------
   * Aggregiert über alle Türen: System -> Komponente -> Menge.
   * Zylinder werden zusätzlich nach Länge zusammengefasst.
   * -------------------------------------------------------------------- */
  function materialliste(projekt, extraSysteme) {
    var K = kat();
    /* Ohne Vorfahren: Ein Systemname „__proto__“ träfe sonst den Bauplan aller Objekte */
    var proSystem = Object.create(null);

    function bucket(systemId) {
      if (!proSystem[systemId]) {
        proSystem[systemId] = {
          systemId: systemId,
          label: K ? K.systemLabel(systemId, extraSysteme) : systemId,
          positionen: Object.create(null),
          tueren: 0
        };
      }
      return proSystem[systemId];
    }

    /* Wohin gehört ein Bauteil?
     *   'schliessanlage' - wird beim Schließanlagen-Hersteller bestellt
     *                      (Zylinder, elektronische Beschläge, Wandleser)
     *   'tuertechnik'    - Baubeschlag bzw. Schlosser (Einsteckschlösser,
     *                      rein mechanische Drücker und Beschläge)
     * und ist es mechanisch oder elektronisch? */
    function einordnen(gruppe, tuer) {
      var K2 = kat();
      if (gruppe === 'Zylinder') {
        return { bereich: 'schliessanlage',
                 technik: istTuerElektronisch(projekt, tuer) ? 'elektronik' : 'mechanik' };
      }
      if (gruppe === 'Beschlag') {
        var elektronisch = K2 && K2.beschlagIstElektronisch(tuer);
        return elektronisch
          ? { bereich: 'schliessanlage', technik: 'elektronik' }
          : { bereich: 'tuertechnik', technik: 'mechanik' };
      }
      if (gruppe === 'Schloss') {
        /* Motorschlösser und elektrische Türöffner sind elektrisch angebunden,
           bleiben aber Türtechnik. */
        var el = /Motorschloss|Türöffner|Haftmagnet/i.test(String(tuer.schlossBauform || ''));
        return { bereich: 'tuertechnik', technik: el ? 'elektronik' : 'mechanik' };
      }
      if (gruppe === 'Zutrittsleser') {
        return { bereich: 'schliessanlage', technik: 'elektronik' };
      }
      return { bereich: 'schliessanlage',
               technik: istTuerElektronisch(projekt, tuer) ? 'elektronik' : 'mechanik' };
    }

    /* Eine Position wird über Bezeichnung UND Ausprägung eindeutig
     * bestimmt. Gleiche Bauteile mit unterschiedlichem Maß bleiben damit
     * getrennt, identische werden zusammengefasst - jede Zeile ist genau
     * einmal vorhanden. */
    /* Die Maßangaben werden strukturiert geführt, damit jede Bauteilart in
     * der Bestellliste ihre eigenen Spalten bekommt (Zylinder: Längen,
     * Beschlag: Türstärke/Dornmaß/Entfernung/Nuss/DIN, Schloss: Dornmaß/
     * Entfernung/Stulp). Der lesbare Text bleibt zusätzlich erhalten. */
    function felderText(felder) {
      var aus = [];
      Object.keys(felder || {}).forEach(function (k) {
        var w = felder[k];
        if (w === undefined || w === null || String(w).trim() === '') return;
        aus.push(k + '=' + String(w).trim());
      });
      return aus.sort().join(';');
    }

    function addPos(b, daten) {
      var vorEin = einordnen(daten.gruppe || 'Sonstiges', daten.tuer || {});
      var schluessel = [daten.bezeichnung, daten.mass, daten.ausfuehrung, daten.hinweis,
                        felderText(daten.felder), vorEin.bereich, vorEin.technik]
        .map(function (x) { return String(x || ''); }).join('||');
      if (!b.positionen[schluessel]) {
        var ein = einordnen(daten.gruppe || 'Sonstiges', daten.tuer || {});
        b.positionen[schluessel] = {
          bezeichnung: daten.bezeichnung,
          mass: daten.mass || '',
          ausfuehrung: daten.ausfuehrung || '',
          hinweis: daten.hinweis || '',
          felder: daten.felder || {},
          gruppe: daten.gruppe || 'Sonstiges',
          bereich: ein.bereich,
          technik: ein.technik,
          menge: 0,
          tueren: []
        };
      }
      var pos = b.positionen[schluessel];
      pos.menge += daten.menge;
      if (daten.tuer && pos.tueren.length < 40) {
        var bez = daten.tuer.nummer || daten.tuer.bezeichnung;
        if (bez && pos.tueren.indexOf(bez) === -1) pos.tueren.push(bez);
      } else if (daten.tuer) pos.weitereTueren = (pos.weitereTueren || 0) + 1;
    }

    projekt.tueren.forEach(function (t) {
      var anzahl = parseInt(t.anzahl, 10); if (!anzahl || anzahl < 1) anzahl = 1;
      var sysId = tuerSystemId(projekt, t) || 'nicht-zugeordnet';
      var b = bucket(sysId);
      b.tueren += anzahl;

      /* --- Zylinder --- */
      if (K) {
        var zylText = K.zylinderText(t);
        if (zylText) {
          var zylBasis = t.zylinderBauform;
          if (t.zylinderKnaufseite && t.zylinderBauform === 'Knaufzylinder') {
            zylBasis += ' (' + t.zylinderKnaufseite + ')';
          }
          /* Je Länge eine Position: baugleiche Türen können verschieden
             lange Zylinder brauchen */
          zylinderPositionen(t).forEach(function (pos) {
            var aussen = String(pos.aussen || '').trim();
            var innen = String(pos.innen || '').trim();
            var gesamt = '';
            if (/^\d+([.,]\d+)?$/.test(aussen) && /^\d+([.,]\d+)?$/.test(innen)) {
              /* Auf Zehntel gerundet wie im Formular - sonst stünde „75.30000000000001“ in der Liste */
              gesamt = massText(parseFloat(aussen.replace(',', '.')) + parseFloat(innen.replace(',', '.')));
            }
            addPos(b, {
              gruppe: 'Zylinder',
              bezeichnung: zylBasis,
              mass: (aussen || innen) ? ((aussen || '?') + '/' + (innen || '?') + ' mm') : '',
              ausfuehrung: (t.zylinderAusfuehrung || []).join(', '),
              felder: {
                laengeAussen: aussen,
                laengeInnen: innen,
                gesamtlaenge: gesamt,
                knaufseite: (t.zylinderBauform === 'Knaufzylinder') ? (t.zylinderKnaufseite || '') : ''
              },
              menge: pos.stk, tuer: t
            });
          });
        }

        /* --- Beschlag --- */
        if (t.brauchtBeschlag && t.beschlagBauform) {
          var besBez = t.beschlagBauform;
          if (t.beschlagSicherheit && /Schutzbeschlag/.test(t.beschlagBauform)) {
            besBez += ' ' + t.beschlagSicherheit;
          }
          var besFelder = {
            bestueckung: t.beschlagBestueckung || '',
            tuerblattstaerke: t.tuerblattstaerke || '',
            dornmass: t.dornmass || '',
            entfernung: t.entfernung || '',
            vierkant: t.vierkant || '',
            din: t.dinRichtung || ''
          };
          var besMass = [];
          if (besFelder.bestueckung) besMass.push(besFelder.bestueckung);
          if (besFelder.tuerblattstaerke) besMass.push('TS ' + besFelder.tuerblattstaerke);
          if (besFelder.dornmass) besMass.push('DM ' + besFelder.dornmass);
          if (besFelder.entfernung) besMass.push('E ' + besFelder.entfernung);
          if (besFelder.vierkant) besMass.push('VK ' + besFelder.vierkant);
          if (besFelder.din) besMass.push(besFelder.din);
          addPos(b, {
            gruppe: 'Beschlag',
            bezeichnung: besBez,
            mass: besMass.join(' · '),
            ausfuehrung: t.beschlagAusfuehrung || '',
            felder: besFelder,
            menge: anzahl, tuer: t
          });
        }

        /* --- Schloss --- */
        if (t.brauchtSchloss && t.schlossBauform) {
          var schFelder = {
            dornmass: t.dornmass || '',
            entfernung: t.entfernung || '',
            stulp: [t.schlossStulpform || '', t.schlossStulpbreite ? (t.schlossStulpbreite + ' mm') : '',
                    t.schlossStulplaenge ? ('L ' + t.schlossStulplaenge) : '', t.stulpmass || '']
                   .filter(Boolean).join(' '),
            fallenart: t.schlossFallenart || '',
            riegelausschluss: t.schlossRiegelausschluss || '',
            verriegelungspunkte: t.schlossVerriegelungspunkte || '',
            norm: t.schlossNorm || '',
            din: t.dinRichtung || ''
          };
          var schMass = [];
          if (schFelder.dornmass) schMass.push('DM ' + schFelder.dornmass);
          if (schFelder.entfernung) schMass.push('E ' + schFelder.entfernung);
          if (schFelder.stulp) schMass.push(schFelder.stulp);
          if (schFelder.fallenart) schMass.push(schFelder.fallenart);
          if (schFelder.din) schMass.push(schFelder.din);
          addPos(b, {
            gruppe: 'Schloss',
            bezeichnung: t.schlossBauform,
            mass: schMass.join(' · '),
            ausfuehrung: t.schlossFunktion || '',
            felder: schFelder,
            menge: anzahl, tuer: t
          });
        }

        /* --- Wandleser: aus dem Schalter, nicht aus den Komponenten --- */
        if (t.brauchtWandleser) {
          addPos(b, { gruppe: 'Zutrittsleser', bezeichnung: 'Wandleser / Zutrittsleser',
                      menge: anzahl, tuer: t });
        }

        /* --- Weitere Systemkomponenten --- */
        (t.komponenten || []).forEach(function (komp) {
          addPos(b, { gruppe: 'Systemkomponente', bezeichnung: komp, menge: anzahl, tuer: t });
        });
      }
    });

    var GRUPPEN_REIHENFOLGE = ['Zylinder', 'Beschlag', 'Schloss', 'Zutrittsleser',
                              'Systemkomponente', 'Sonstiges'];

    /* --- Identmedien aus dem Schließplan ---
     * Je Mitarbeiter genau einmal - auch wenn er einzeln UND über seine
     * Gruppe im Plan steht. Dazu die Schließungen ohne benannte Träger
     * (etwa zwei Generalhauptschlüssel im Tresor) mit ihrer eigenen Liste. */
    var medien = [], nachTyp = Object.create(null);
    function typZaehlen(liste) {
      liste.forEach(function (x) { nachTyp[x.typ] = (nachTyp[x.typ] || 0) + x.anzahl; });
    }
    spaltenAngleichen(projekt);
    (projekt.mitarbeiter || []).forEach(function (m) {
      var spalten = spaltenVonMitarbeiter(projekt, m.id);
      if (!spalten.length) return;
      var liste = medienBereinigen(m.medien);
      if (!liste.length) liste = [{ typ: '', anzahl: 1 }];
      typZaehlen(liste);
      medien.push({
        art: 'mitarbeiter',
        name: m.name || '(ohne Namen)',
        funktion: m.funktion || '',
        gruppen: (m.gruppen || []).map(function (id) { var g = gruppeVon(projekt, id); return g ? g.name : ''; }).filter(Boolean),
        spalten: spalten.map(function (s) { return s.kuerzel || s.bezeichnung; }),
        medien: liste,
        medienTyp: liste.map(function (x) { return x.typ; }).filter(Boolean).join(', '),
        menge: liste.reduce(function (sum, x) { return sum + x.anzahl; }, 0)
      });
    });
    spaltenSortiert(projekt).forEach(function (s) {
      if (spaltenMitglieder(projekt, s).length) return;
      var liste = medienBereinigen(s.medien);
      if (!liste.length) return;
      typZaehlen(liste);
      medien.push({
        art: 'schliessung',
        name: ((s.kuerzel ? s.kuerzel + ' ' : '') + (s.bezeichnung || '')).trim(),
        funktion: '', gruppen: [], spalten: [s.kuerzel || s.bezeichnung],
        medien: liste,
        medienTyp: liste.map(function (x) { return x.typ; }).filter(Boolean).join(', '),
        menge: liste.reduce(function (sum, x) { return sum + x.anzahl; }, 0)
      });
    });
    var medienNachTyp = Object.keys(nachTyp).map(function (typ) { return { typ: typ, anzahl: nachTyp[typ] }; })
      .sort(function (a, b) { return (a.typ || '~').localeCompare(b.typ || '~', 'de'); });

    /* Stehen im selben System zwei Positionen mit gleicher Bezeichnung und
     * gleichem Maß, unterscheiden sie sich allein durch die Ausführung. Damit
     * das beim Bestellen nicht wie eine Doppelung aussieht, wird die Zeile
     * ohne Zusatz ausdrücklich als Standardausführung gekennzeichnet. */
    Object.keys(proSystem).forEach(function (sid) {
      var b = proSystem[sid];
      var nachBasis = Object.create(null);
      Object.keys(b.positionen).forEach(function (pk) {
        var pos = b.positionen[pk];
        var basis = pos.bezeichnung + '||' + pos.mass;
        (nachBasis[basis] = nachBasis[basis] || []).push(pos);
      });
      Object.keys(nachBasis).forEach(function (basis) {
        var gruppe = nachBasis[basis];
        if (gruppe.length < 2) return;
        gruppe.forEach(function (pos) {
          if (!pos.ausfuehrung) pos.ausfuehrung = 'Standardausführung';
        });
      });
    });

    var listen = Object.keys(proSystem).map(function (k) {
      var b = proSystem[k];
      var positionen = Object.keys(b.positionen).map(function (pk) { return b.positionen[pk]; });
      positionen.sort(function (a, c) {
        var ga = GRUPPEN_REIHENFOLGE.indexOf(a.gruppe), gc = GRUPPEN_REIHENFOLGE.indexOf(c.gruppe);
        if (ga !== gc) return ga - gc;
        return String(a.bezeichnung || '').localeCompare(String(c.bezeichnung || ''), 'de') ||
               String(a.mass).localeCompare(String(c.mass), 'de', { numeric: true });
      });
      return {
        systemId: b.systemId,
        label: b.systemId === 'nicht-zugeordnet' ? 'Ohne Systemzuordnung' : b.label,
        tueren: b.tueren,
        positionen: positionen,
        summe: positionen.reduce(function (sum, pp) { return sum + pp.menge; }, 0)
      };
    }).sort(function (a, c) { return a.label.localeCompare(c.label, 'de'); });

    /* Gliederung für die Bestellung: erst nach Gewerk, darin nach Technik. */
    var alleP = [];
    listen.forEach(function (sy) {
      sy.positionen.forEach(function (pos) {
        alleP.push({ pos: pos, system: sy.label, systemId: sy.systemId });
      });
    });

    function sammeln(bereich, technik) {
      var treffer = alleP.filter(function (e) {
        return e.pos.bereich === bereich && e.pos.technik === technik;
      });
      /* Nach System gruppieren, damit die Bestellung je Hersteller entsteht */
      var proSys = Object.create(null);
      treffer.forEach(function (e) {
        if (!proSys[e.system]) proSys[e.system] = { label: e.system, systemId: e.systemId, positionen: [] };
        proSys[e.system].positionen.push(e.pos);
      });
      var gruppen = Object.keys(proSys).map(function (k) {
        var g = proSys[k];
        g.summe = g.positionen.reduce(function (sum, x) { return sum + x.menge; }, 0);
        /* Innerhalb einer Systemgruppe nach Bauteilart trennen: jede Art
         * hat andere bestellrelevante Maße und damit andere Spalten. */
        var proArt = Object.create(null);
        g.positionen.forEach(function (pos) {
          var a2 = pos.gruppe || 'Sonstiges';
          if (!proArt[a2]) proArt[a2] = { art: a2, positionen: [], summe: 0 };
          proArt[a2].positionen.push(pos);
          proArt[a2].summe += pos.menge;
        });
        g.arten = Object.keys(proArt).sort(function (a2, c2) {
          return GRUPPEN_REIHENFOLGE.indexOf(a2) - GRUPPEN_REIHENFOLGE.indexOf(c2);
        }).map(function (a2) { return proArt[a2]; });
        return g;
      }).sort(function (a, c) { return a.label.localeCompare(c.label, 'de'); });
      return {
        gruppen: gruppen,
        summe: gruppen.reduce(function (sum, g) { return sum + g.summe; }, 0)
      };
    }

    var gliederung = [
      { id: 'sa-elektronik', bereich: 'schliessanlage', technik: 'elektronik',
        titel: 'Schließanlage – Elektronik',
        hinweis: 'Elektronische Zylinder, Beschläge und Zutrittsleser' },
      { id: 'sa-mechanik', bereich: 'schliessanlage', technik: 'mechanik',
        titel: 'Schließanlage – Mechanik',
        hinweis: 'Mechanische Zylinder' },
      { id: 'tt-elektronik', bereich: 'tuertechnik', technik: 'elektronik',
        titel: 'Türtechnik – Elektrisch',
        hinweis: 'Motorschlösser, elektrische Türöffner, Haftmagnete' },
      { id: 'tt-mechanik', bereich: 'tuertechnik', technik: 'mechanik',
        titel: 'Türtechnik – Mechanik',
        hinweis: 'Einsteckschlösser sowie rein mechanische Drücker und Beschläge' }
    ].map(function (a) {
      var d = sammeln(a.bereich, a.technik);
      a.gruppen = d.gruppen; a.summe = d.summe;
      return a;
    }).filter(function (a) { return a.summe > 0; });

    return {
      systeme: listen,
      gliederung: gliederung,
      medien: medien,
      gesamtStueck: listen.reduce(function (sum, sy) { return sum + sy.summe; }, 0),
      summeSchliessanlage: gliederung.filter(function (a) { return a.bereich === 'schliessanlage'; })
        .reduce(function (s2, a) { return s2 + a.summe; }, 0),
      summeTuertechnik: gliederung.filter(function (a) { return a.bereich === 'tuertechnik'; })
        .reduce(function (s2, a) { return s2 + a.summe; }, 0),
      medienNachTyp: medienNachTyp,
      gesamtMedien: medien.reduce(function (sum, m) { return sum + m.menge; }, 0)
    };
  }

  /* --- Kennzahlen ---------------------------------------------------------- */
  function statistik(projekt) {
    var s = { tueren: 0, tuerenGesamtAnzahl: 0, fotos: 0, nacharbeit: 0, proStatus: Object.create(null), proTechnologie: Object.create(null) };
    projekt.tueren.forEach(function (t) {
      var a = parseInt(t.anzahl, 10); if (!a || a < 1) a = 1;
      s.tueren++;
      s.tuerenGesamtAnzahl += a;
      s.fotos += (t.fotos || []).length;
      if (t.nacharbeit) s.nacharbeit++;
      s.proStatus[t.status] = (s.proStatus[t.status] || 0) + 1;
      var tech = tuerTechnologie(projekt, t) || 'offen';
      s.proTechnologie[tech] = (s.proTechnologie[tech] || 0) + 1;
    });
    s.schliessungen = projekt.schliessungen.length;
    s.mitarbeiter = (projekt.mitarbeiter || []).length;
    s.gruppen = (projekt.gruppen || []).length;
    s.berechtigungen = Object.keys(projekt.matrix).length;
    return s;
  }

  /* =========================================================================
   * Pflichtangaben einer Tür
   * ======================================================================
   * Eine Tür gilt als vollständig, wenn alle Angaben vorliegen, die für die
   * Bestellung zwingend gebraucht werden. Welche das sind, hängt davon ab,
   * welche Bauteile an der Tür überhaupt vorgesehen sind - nach einem
   * Stoßgriff nach dem Dornmaß zu fragen wäre unsinnig.
   *
   * Die Prüfung blockiert nichts: Vor Ort ist ein Maß nicht immer zu
   * bekommen. Eine unvollständige Tür lässt sich speichern, wird aber als
   * solche gekennzeichnet und erscheint in der Liste der offenen Punkte.
   * ====================================================================== */

  /* Bauformen, bei denen die Zylinderlänge nicht zur Bestellung gehört */
  var ZYL_OHNE_LAENGE = ['Vorhangschloss / Bügelschloss', 'Briefkastenzylinder', 'Möbelzylinder'];
  /* Beschlagbauform ohne Drücker: kein Dornmaß, keine Entfernung, kein Vierkant */
  var BESCHLAG_OHNE_DRUECKER = ['Stoßgriff / Ziehgriff'];
  /* Schlossbauformen, bei denen Dornmaß und Entfernung gelten */
  var SCHLOSS_MIT_MASSEN = ['Einsteckschloss', 'Rohrrahmenschloss',
                            'Mehrfachverriegelung', 'Motorschloss'];

  function leer(wert) {
    if (wert === null || wert === undefined) return true;
    return String(wert).trim() === '';
  }

  /* Liefert ALLE Pflichtangaben der Tür, jede mit dem Vermerk, ob sie
   * fehlt. Das Formular braucht beides: welche Felder Pflicht sind (um sie
   * zu kennzeichnen) und welche davon noch offen sind. */
  function pflichtListe(projekt, tuer) {
    var alle = [];
    var t = tuer || {};
    var p = projekt || {};

    function verlangen(schluessel, label, abschnitt) {
      alle.push({ schluessel: schluessel, label: label, abschnitt: abschnitt,
                  fehlt: leer(t[schluessel]) });
    }

    /* --- Immer --- */
    verlangen('bezeichnung', 'Bezeichnung / Raum', 'lage');
    var hatStruktur = (p.standorte || []).length > 0;
    if (hatStruktur) {
      alle.push({ schluessel: 'strukturId', label: 'Standort / Gebäude / Bereich',
                  abschnitt: 'lage', fehlt: !t.strukturId });
    } else {
      verlangen('etage', 'Etage / Bereich', 'lage');
    }
    if (p.anlagenart === 'hybrid') {
      verlangen('tuerTechnologie', 'Ausführung mechanisch oder elektronisch', 'bauteile');
    }
    alle.push({ schluessel: 'bauteile', label: 'mindestens ein Bauteil', abschnitt: 'bauteile',
                fehlt: !t.brauchtZylinder && !t.brauchtBeschlag && !t.brauchtSchloss && !t.brauchtWandleser });

    /* --- Zylinder --- */
    if (t.brauchtZylinder) {
      verlangen('zylinderBauform', 'Art des Zylinders (Bauform)', 'zylinder');
      if (t.zylinderBauform && ZYL_OHNE_LAENGE.indexOf(t.zylinderBauform) === -1) {
        verlangen('masseAussen', 'Länge außen', 'zylinder');
        /* Beim Halbzylinder gibt es innen keine Länge zu bestellen */
        if (t.zylinderBauform !== 'Halbzylinder') {
          verlangen('masseInnen', 'Länge innen', 'zylinder');
        }
        /* Weitere Zylinder mit eigenen Längen brauchen ihre Längen ebenso */
        if (hatMehrerePositionen(t)) {
          alle.push({ schluessel: 'zylinderPositionen', label: 'Längen der weiteren Zylinder', abschnitt: 'zylinder',
                      fehlt: zylinderPositionen(t).slice(1).some(function (pos) {
                        return !pos.aussen || (t.zylinderBauform !== 'Halbzylinder' && !pos.innen);
                      }) });
        }
      }
      if (t.zylinderBauform === 'Knaufzylinder') {
        verlangen('zylinderKnaufseite', 'Knaufseite', 'zylinder');
      }
    }

    /* --- Beschlag --- */
    if (t.brauchtBeschlag) {
      verlangen('beschlagBauform', 'Bauform des Beschlags', 'beschlag');
      verlangen('beschlagAusfuehrung', 'Ausführung (mechanisch / elektronisch)', 'beschlag');
      verlangen('tuerblattstaerke', 'Türblattstärke', 'beschlag');
      var mitDruecker = BESCHLAG_OHNE_DRUECKER.indexOf(t.beschlagBauform || '') === -1;
      if (mitDruecker) {
        verlangen('beschlagBestueckung', 'Bestückung', 'beschlag');
        verlangen('dornmass', 'Dornmaß', 'beschlag');
        verlangen('entfernung', 'Entfernung', 'beschlag');
        verlangen('vierkant', 'Vierkant / Nuss', 'beschlag');
        verlangen('dinRichtung', 'DIN-Richtung', 'beschlag');
      }
    }

    /* --- Schloss --- */
    if (t.brauchtSchloss) {
      verlangen('schlossBauform', 'Bauform des Schlosses', 'schloss');
      if (SCHLOSS_MIT_MASSEN.indexOf(t.schlossBauform || '') !== -1) {
        verlangen('schlossFunktion', 'Funktion des Schlosses', 'schloss');
        verlangen('dornmass', 'Dornmaß', 'schloss');
        verlangen('entfernung', 'Entfernung', 'schloss');
        verlangen('dinRichtung', 'DIN-Richtung', 'schloss');
      }
    }

    /* --- Elektronik ---
     * Stromversorgung und Vernetzung sind bewusst KEINE Pflichtangaben
     * (so festgelegt): Vor Ort ist oft noch nicht geklärt, woher der Strom
     * kommt und wie angebunden wird - das wird später mit der Technik
     * abgestimmt. Die Felder bleiben im Formular, werden aber weder
     * angemahnt noch als fehlend gezählt. */

    /* Dieselbe Angabe kann aus zwei Bauteilen verlangt werden (das Dornmaß
     * gilt für Beschlag und Schloss). Sie wird dann nur einmal geführt. */
    var gesehen = {};
    return alle.filter(function (f) {
      if (gesehen[f.schluessel]) return false;
      gesehen[f.schluessel] = true;
      return true;
    });
  }

  /* Nur die Angaben, die noch fehlen */
  function pflichtfelder(projekt, tuer) {
    return pflichtListe(projekt, tuer).filter(function (f) { return f.fehlt; });
  }

  /* Nachschlagewerk für das Formular: Feldname -> Beschriftung */
  function pflichtSchluessel(projekt, tuer) {
    var aus = {};
    pflichtListe(projekt, tuer).forEach(function (f) { aus[f.schluessel] = f.label; });
    return aus;
  }

  function tuerVollstaendig(projekt, tuer) {
    return pflichtfelder(projekt, tuer).length === 0;
  }

  /* Status aus der Vollständigkeit ableiten.
   * Nur solange der Status nicht selbst gewählt wurde: Eine von Hand
   * gesetzte Freigabe oder Nacharbeit wird nie überschrieben. */
  function statusAusPruefung(projekt, tuer) {
    if (!tuer) return;
    if (tuer.statusVonHand) return tuer.status;
    tuer.status = tuerVollstaendig(projekt, tuer) ? 'aufgemessen' : 'klaerung';
    return tuer.status;
  }

  /* Alle unvollständigen Türen eines Projekts */
  function unvollstaendigeTueren(projekt) {
    return (projekt && projekt.tueren || []).filter(function (t) {
      return pflichtfelder(projekt, t).length > 0;
    });
  }

  /* --- Validierung / Plausibilitätsprüfung -------------------------------- */
  function pruefeProjekt(projekt) {
    var probleme = [];
    var nummern = Object.create(null);

    /* Die Anlage gilt für das gesamte Projekt und wird zuerst geprüft. */
    if (!projekt.anlagenart) {
      probleme.push({ schwere: 'warn', text: 'Für das Projekt ist keine Art der Anlage festgelegt (Mechanik, Elektronik oder Hybrid)' });
    } else if (!anlageVollstaendig(projekt)) {
      probleme.push({ schwere: 'warn', text: 'Für das Projekt fehlt noch die Auswahl des Schließsystems' });
    }

    projekt.tueren.forEach(function (t) {
      var bez = (t.nummer || t.bezeichnung || 'Tür ohne Bezeichnung');
      if (!t.nummer && !t.bezeichnung) {
        probleme.push({ schwere: 'warn', tuerId: t.id, text: 'Tür ohne Nummer und ohne Bezeichnung' });
      }
      if (t.nummer) {
        if (nummern[t.nummer]) {
          probleme.push({ schwere: 'warn', tuerId: t.id, text: 'Türnummer "' + t.nummer + '" ist doppelt vergeben' });
        }
        nummern[t.nummer] = true;
      }
      /* Fehlende Pflichtangaben kommen aus einer einzigen Quelle, damit
       * Formular, Türliste und Prüfprotokoll nie auseinanderlaufen. Sie
       * werden je Tür in einer Zeile gemeldet statt einzeln aufgezählt -
       * sonst erschlägt das Protokoll den Leser. */
      var fehlende = pflichtfelder(projekt, t);
      if (fehlende.length) {
        probleme.push({ schwere: 'warn', tuerId: t.id, art: 'pflicht',
          text: bez + ': ' + fehlende.length + (fehlende.length === 1 ? ' Pflichtangabe fehlt – ' : ' Pflichtangaben fehlen – ') +
                fehlende.map(function (f) { return f.label; }).join(', ') });
      }
      if (t.nacharbeit && !t.nacharbeitText) {
        probleme.push({ schwere: 'info', tuerId: t.id, text: bez + ': Nacharbeit markiert, aber nicht beschrieben' });
      }
    });

    var kuerzel = Object.create(null);
    spaltenAngleichen(projekt);
    projekt.schliessungen.forEach(function (s) {
      var sbez = s.kuerzel || s.bezeichnung || 'Spalte';
      if (!s.kuerzel && !s.bezeichnung) {
        probleme.push({ schwere: 'warn', text: 'Spalte im Schließplan ohne Kürzel und Bezeichnung' });
      }
      if (s.kuerzel) {
        if (kuerzel[s.kuerzel]) probleme.push({ schwere: 'warn', text: 'Kürzel "' + s.kuerzel + '" ist doppelt vergeben' });
        kuerzel[s.kuerzel] = true;
      }
      if (s.art === 'gruppe') {
        if (!gruppeVon(projekt, s.gruppeId)) {
          probleme.push({ schwere: 'warn', text: sbez + ': die Gruppe dieser Spalte gibt es nicht mehr' });
        } else if (!gruppenMitglieder(projekt, s.gruppeId).length) {
          probleme.push({ schwere: 'info', text: sbez + ': Gruppe ohne Mitglieder' });
        }
      } else if (s.art === 'mitarbeiter') {
        if (!mitarbeiterVon(projekt, s.mitarbeiterId)) {
          probleme.push({ schwere: 'warn', text: sbez + ': den Mitarbeiter dieser Spalte gibt es nicht mehr' });
        }
      } else if (!(s.traeger || []).length && !medienBereinigen(s.medien).length) {
        probleme.push({ schwere: 'info', text: sbez + ': noch nicht festgelegt, wer diesen Schlüssel bekommt (Träger oder Anzahl)' });
      }
      if (s.art === 'gruppe' && !gruppenMitglieder(projekt, s.gruppeId).length && medienBereinigen(s.medien).length) {
        /* Gruppe ohne Mitglieder, aber mit Anzahl: in Ordnung, nur ein Hinweis */
      }
    });
    var namen = Object.create(null);
    (projekt.mitarbeiter || []).forEach(function (m) {
      var n = String(m.name || '').trim();
      if (!n) { probleme.push({ schwere: 'warn', text: 'Mitarbeiter ohne Namen' }); return; }
      if (namen[n.toLowerCase()]) {
        probleme.push({ schwere: 'info', text: '"' + n + '" steht zweimal in der Mitarbeiterliste' });
      }
      namen[n.toLowerCase()] = true;
    });
    var offeneArt = (projekt.mitarbeiter || []).filter(function (m) {
      return spaltenVonMitarbeiter(projekt, m.id).length && medienBereinigen(m.medien).some(function (x) { return !x.typ; })
        || (spaltenVonMitarbeiter(projekt, m.id).length && !medienBereinigen(m.medien).length);
    }).length;
    if (offeneArt) {
      probleme.push({ schwere: 'info', text: offeneArt + (offeneArt === 1 ? ' Mitarbeiter ohne' : ' Mitarbeiter ohne') + ' Art des Mediums (Transponder, Karte, Schlüssel …)' });
    }
    doppelteMitarbeiter(projekt).forEach(function (d) {
      probleme.push({ schwere: 'info', text: (d.mitarbeiter.name || 'Mitarbeiter') + ' ist über mehrere Spalten berechtigt: ' +
        d.spalten.map(function (s) { return s.kuerzel || s.bezeichnung; }).join(', ') + ' (Medien werden nur einmal gezählt)' });
    });
    var ohneSpalte = mitarbeiterOhneSpalte(projekt).length;
    if (ohneSpalte) {
      probleme.push({ schwere: 'info', text: ohneSpalte + (ohneSpalte === 1 ? ' Mitarbeiter steht' : ' Mitarbeiter stehen') + ' in keiner Spalte des Plans' });
    }

    if (projekt.tueren.length && projekt.schliessungen.length) {
      projekt.tueren.forEach(function (t) {
        var hat = projekt.schliessungen.some(function (s) {
          return getBerechtigung(projekt, t.id, s.id) !== 'nein';
        });
        if (!hat) {
          probleme.push({ schwere: 'info', tuerId: t.id,
            text: (t.nummer || t.bezeichnung || 'Tür') + ': keine einzige Berechtigung im Schließplan' });
        }
      });
    }

    return probleme;
  }

  /* =========================================================================
   * Überführung älterer Aufmaße auf die getrennten Angaben
   * ======================================================================
   * Früher steckten Bauform, Ausführung und Technologie in einem einzigen
   * Textfeld ("Elektronikzylinder Freidreh / Komfort"). Diese Funktion
   * zerlegt solche Altwerte, damit vorhandene Aufmaße vollständig erhalten
   * bleiben. Sie ist mehrfach anwendbar, ohne Schaden anzurichten.
   * -------------------------------------------------------------------- */

  /* Bauform aus einem alten Zylindertext ableiten */
  var ZYL_BAUFORM_MUSTER = [
    [/doppelknauf/i,                      'Doppelknaufzylinder'],
    [/halbzylinder/i,                     'Halbzylinder'],
    [/knaufzylinder|knauf\s*\//i,         'Knaufzylinder'],
    [/hebelzylinder/i,                    'Hebelzylinder'],
    [/möbelzylinder/i,                    'Möbelzylinder'],
    [/vorhangschloss|bügelschloss/i,      'Vorhangschloss / Bügelschloss'],
    [/briefkasten/i,                      'Briefkastenzylinder'],
    [/schaltzylinder|schaltschloss/i,     'Schaltzylinder'],
    [/rundzylinder/i,                     'Rundzylinder'],
    [/blindzylinder/i,                    'Blindzylinder'],
    [/doppelzylinder/i,                   'Doppelzylinder']
  ];
  var ZYL_AUSFUEHRUNG_MUSTER = [
    [/not-?\s*und\s*gefahren|n\s*\+\s*g/i, 'Not- und Gefahrenfunktion'],
    [/freidreh/i,                             'Freidreh'],
    [/komfort|comfort/i,                      'Comfort'],
    [/anti-?panik/i,                          'Anti-Panik'],
    [/wetterschutz/i,                         'Wetterschutz'],
    [/bohrschutz/i,                           'erhöhter Bohrschutz'],
    [/ziehschutz/i,                           'Ziehschutz'],
    [/gleichschließend/i,                     'gleichschließend']
  ];

  function zylinderZerlegen(alt, ziel) {
    var text = String(alt || '');
    if (!text) return;
    /* Die frühere Sammelbezeichnung war ein einziger Eintrag. Sie wird auf
     * den geläufigeren Fachbegriff abgebildet, statt zwei Eigenschaften zu
     * erfinden, die so nie erfasst wurden. */
    text = text.replace(/Freidreh\s*\/\s*Komfort/gi, 'Freidreh');
    if (/^kein zylinder/i.test(text)) { ziel.brauchtZylinder = false; return; }

    for (var i = 0; i < ZYL_BAUFORM_MUSTER.length; i++) {
      if (ZYL_BAUFORM_MUSTER[i][0].test(text)) { ziel.zylinderBauform = ZYL_BAUFORM_MUSTER[i][1]; break; }
    }
    /* "Elektronikzylinder" ohne nähere Angabe war faktisch ein Doppelknauf */
    if (!ziel.zylinderBauform && /elektronikzylinder|digitaler zylinder/i.test(text)) {
      ziel.zylinderBauform = 'Doppelknaufzylinder';
    }
    if (!Array.isArray(ziel.zylinderAusfuehrung)) ziel.zylinderAusfuehrung = [];
    ZYL_AUSFUEHRUNG_MUSTER.forEach(function (m) {
      if (m[0].test(text) && ziel.zylinderAusfuehrung.indexOf(m[1]) === -1) {
        ziel.zylinderAusfuehrung.push(m[1]);
      }
    });
    /* Die Knaufseite ist nur beim einfachen Knaufzylinder eine offene Frage;
       beim Doppelknaufzylinder steht sie schon in der Bauform. */
    if (ziel.zylinderBauform === 'Knaufzylinder') {
      if (/knauf\s*außen/i.test(text)) ziel.zylinderKnaufseite = 'Knauf außen';
      else if (/knauf\s*innen/i.test(text)) ziel.zylinderKnaufseite = 'Knauf innen';
    }
  }

  function beschlagZerlegen(alt, ziel) {
    var text = String(alt || '');
    if (!text) return;
    if (/^kein beschlag/i.test(text)) { ziel.brauchtBeschlag = false; return; }

    if (/schutzbeschlag/i.test(text)) ziel.beschlagBauform = 'Schutzbeschlag';
    else if (/langschild/i.test(text)) ziel.beschlagBauform = 'Langschildgarnitur';
    else if (/rosetten/i.test(text)) ziel.beschlagBauform = 'Rosettengarnitur';
    else if (/wechselgarnitur/i.test(text)) ziel.beschlagBauform = 'Wechselgarnitur';
    else if (/panik|flucht/i.test(text)) ziel.beschlagBauform = 'Panikbeschlag / Fluchttürbeschlag';
    else if (/stoßgriff|ziehgriff/i.test(text)) ziel.beschlagBauform = 'Stoßgriff / Ziehgriff';
    else if (/elektronisch/i.test(text)) ziel.beschlagBauform = 'Elektronischer Türbeschlag';

    var es = /\bES([0-3])\b/i.exec(text);
    if (es) ziel.beschlagSicherheit = 'ES' + es[1];

    if (/knauf\s*\/\s*drücker/i.test(text)) ziel.beschlagBestueckung = 'Knauf / Drücker';
    else if (/knauf\s*\/\s*knauf/i.test(text)) ziel.beschlagBestueckung = 'Knauf / Knauf';
    else if (/drücker\s*\/\s*drücker/i.test(text)) ziel.beschlagBestueckung = 'Drücker / Drücker';
  }

  function schlossZerlegen(alt, ziel) {
    var text = String(alt || '');
    if (!text) return;

    if (/rohrrahmen/i.test(text)) ziel.schlossBauform = 'Rohrrahmenschloss';
    else if (/mehrfachverriegelung/i.test(text)) ziel.schlossBauform = 'Mehrfachverriegelung';
    else if (/motorschloss/i.test(text)) ziel.schlossBauform = 'Motorschloss';
    else if (/möbelschloss/i.test(text)) ziel.schlossBauform = 'Möbelschloss';
    else if (/türöffner/i.test(text)) ziel.schlossBauform = 'Elektrischer Türöffner';
    else if (/haftmagnet/i.test(text)) ziel.schlossBauform = 'Haftmagnet';
    else if (/einsteckschloss|panikschloss/i.test(text)) ziel.schlossBauform = 'Einsteckschloss';

    /* "Panik Funktion B", aber auch kurz "Panik B" */
    var panik = /(?:Funktion|Panik)\s*([BEDC])\b/i.exec(text);
    if (panik) {
      var zusatz = { B: 'Panik Funktion B (Umschaltfunktion)', E: 'Panik Funktion E (Wechselfunktion)',
                     D: 'Panik Funktion D (Durchgangsfunktion)', C: 'Panik Funktion C' };
      ziel.schlossFunktion = zusatz[panik[1].toUpperCase()] || '';
    } else if (/automatisch/i.test(text)) ziel.schlossFunktion = 'automatisch verriegelnd';
    else if (/selbstverriegelnd/i.test(text)) ziel.schlossFunktion = 'selbstverriegelnd';
    else if (/buntbart/i.test(text)) ziel.schlossFunktion = 'Buntbart';
    else if (/\bPZ\b|profilzylinder/i.test(text)) ziel.schlossFunktion = 'Profilzylinder (PZ)';

    /* Die Rollfalle ist eine Bauart der Falle, keine Funktion des Schlosses.
     * Sie darf deshalb nicht in das Funktionsfeld geschrieben werden - dort
     * stünde sie außerhalb der Auswahlliste. */
    if (/rollfalle/i.test(text) && !ziel.schlossFallenart) ziel.schlossFallenart = 'Rollfalle';
  }

  /* Aus der alten gemischten Liste bleiben nur die Zylinderfunktionen.
   * Zutrittsseite und bauliche Anforderungen werden seit 1.2 nicht mehr
   * erfasst - sie fallen bei der Überführung weg. */
  function zutrittsartenVerteilen(alteListe, ziel) {
    if (!Array.isArray(alteListe) || !alteListe.length) return;
    if (!Array.isArray(ziel.zylinderAusfuehrung)) ziel.zylinderAusfuehrung = [];
    function ausfuehrung(w) { if (ziel.zylinderAusfuehrung.indexOf(w) === -1) ziel.zylinderAusfuehrung.push(w); }
    alteListe.forEach(function (eintrag) {
      var t = String(eintrag);
      if (/freidreh/i.test(t))                        ausfuehrung('Freidreh');
      else if (/comfort|komfort/i.test(t))            ausfuehrung('Comfort');
      else if (/not-?\s*und\s*gefahren|\bBSZ\b/i.test(t)) ausfuehrung('BSZ (beidseitig schließbar)');
    });
  }

  /* Umbenannte Zylinderoptionen aus früheren Fassungen */
  function zylinderOptionenUeberfuehren(t) {
    if (!t || !Array.isArray(t.zylinderAusfuehrung)) return;
    t.zylinderAusfuehrung = t.zylinderAusfuehrung.map(function (x) {
      return /^not-?\s*und\s*gefahrenfunktion$/i.test(String(x)) ? 'BSZ (beidseitig schließbar)' : x;
    }).filter(function (x, i, arr) { return arr.indexOf(x) === i; });
  }

  /* Eine Tür aus einer älteren Fassung überführen. */
  function tuerUeberfuehren(t) {
    if (!t || typeof t !== 'object') return t;

    /* Wandleser standen früher zusätzlich in den Systemkomponenten. Sie
     * werden in den Schalter überführt, damit sie in der Materialliste nicht
     * zweimal erscheinen. */
    if (Array.isArray(t.komponenten)) {
      var vorher = t.komponenten.length;
      t.komponenten = t.komponenten.filter(function (k) {
        return !/wandleser|zutrittsleser/i.test(String(k));
      });
      if (t.komponenten.length < vorher) t.brauchtWandleser = true;
    }

    /* Die frühere Sammelbezeichnung in zwei Ausführungen auflösen */
    if (Array.isArray(t.zylinderAusfuehrung)) {
      var i = t.zylinderAusfuehrung.indexOf('Freidreh / Komfort');
      if (i !== -1) {
        t.zylinderAusfuehrung.splice(i, 1, 'Freidreh');
      }
    }

    /* Die vorhandene Zylinderlänge stand als ein Text da ("30/35"). Getrennt
     * lässt sie sich auswählen statt tippen. Nur eindeutig zerlegbare Werte
     * werden umgeschrieben - alles andere bleibt im alten Feld stehen und
     * ist weiter sichtbar, statt still verloren zu gehen. */
    if (String(t.bestandLaenge || '').trim() && !t.bestandLaengeAussen && !t.bestandLaengeInnen) {
      var teile = /^\s*(\d+(?:[.,]\d+)?)\s*[\/xX\-]\s*(\d+(?:[.,]\d+)?)\s*(?:mm)?\s*$/
        .exec(String(t.bestandLaenge));
      if (teile) {
        t.bestandLaengeAussen = teile[1];
        t.bestandLaengeInnen = teile[2];
        t.bestandLaenge = '';
      }
    }

    /* Die Rollfalle stand früher unter den Schlossfunktionen. Sie ist aber
     * eine Bauart der Falle und keine Funktion des Schlosses - sonst müsste
     * man sich zwischen Panikfunktion und Rollfalle entscheiden, obwohl
     * beides zusammen vorkommt. Sie wandert deshalb zur Fallenart. */
    if (String(t.schlossFunktion || '') === 'Rollfalle') {
      if (!t.schlossFallenart) t.schlossFallenart = 'Rollfalle';
      t.schlossFunktion = '';
    }
    var hatAltfelder = ('zylinderArt' in t) || ('beschlagArt' in t) ||
                       ('schlossArt' in t) || ('zutrittsarten' in t);
    if (!hatAltfelder) return t;   /* die Bereinigungen oben laufen immer */

    if (t.zylinderArt && !t.zylinderBauform) zylinderZerlegen(t.zylinderArt, t);
    if (t.beschlagArt && !t.beschlagBauform) beschlagZerlegen(t.beschlagArt, t);
    if (t.schlossArt  && !t.schlossBauform)  schlossZerlegen(t.schlossArt, t);
    if (Array.isArray(t.zutrittsarten) && !t.zutrittsseite && !(t.tueranforderungen || []).length) {
      zutrittsartenVerteilen(t.zutrittsarten, t);
    }
    /* Altfelder entfernen, damit nichts doppelt geführt wird */
    delete t.zylinderArt; delete t.beschlagArt; delete t.schlossArt;
    delete t.zutrittsarten; delete t.technologie; delete t.identmedien;
    return t;
  }

  /* Aus den Systemen der einzelnen Türen die Anlage des Projekts erschließen.
   * Frühere Fassungen hielten das System an jeder Tür; gesucht wird das je
   * Technologie am häufigsten verwendete. */
  function anlageAusTuerenErschliessen(projekt) {
    if (!projekt || projekt.anlagenart) return projekt;
    var K = kat();
    if (!K || !Array.isArray(projekt.tueren)) return projekt;

    var haeufigkeit = { mechanisch: {}, elektronisch: {} };
    projekt.tueren.forEach(function (t) {
      if (!t || typeof t !== 'object') return;
      var sid = t.systemId;
      if (!sid) return;
      var typ = K.systemTechnologie(sid);
      var topf = (typ === 'mechanisch') ? haeufigkeit.mechanisch
               : (typ === 'elektronisch' || typ === 'hybrid') ? haeufigkeit.elektronisch
               : null;
      if (!topf) return;
      var anzahl = parseInt(t.anzahl, 10) || 1;
      topf[sid] = (topf[sid] || 0) + anzahl;
    });

    function haeufigstes(topf) {
      var beste = '', menge = 0;
      Object.keys(topf).forEach(function (id) {
        if (topf[id] > menge) { menge = topf[id]; beste = id; }
      });
      return beste;
    }
    var mech = haeufigstes(haeufigkeit.mechanisch);
    var elek = haeufigstes(haeufigkeit.elektronisch);

    if (mech && elek) { projekt.anlagenart = 'hybrid'; }
    else if (elek)    { projekt.anlagenart = 'elektronik'; }
    else if (mech)    { projekt.anlagenart = 'mechanik'; }
    projekt.systemMechanik = projekt.systemMechanik || mech;
    projekt.systemElektronik = projekt.systemElektronik || elek;

    /* Bei einer Hybridanlage je Tür festhalten, welche Seite gilt; Türen mit
     * einem abweichenden System behalten den Hinweis als Notiz, damit nichts
     * unbemerkt verloren geht. */
    projekt.tueren.forEach(function (t) {
      if (!t.systemId) { delete t.systemId; delete t.systemDetail; return; }
      var typ = K.systemTechnologie(t.systemId);
      var istElek = (typ === 'elektronisch' || typ === 'hybrid');
      if (projekt.anlagenart === 'hybrid' && !t.tuerTechnologie) {
        t.tuerTechnologie = istElek ? 'elektronik' : 'mechanik';
      }
      var anlagenSystem = istElek ? projekt.systemElektronik : projekt.systemMechanik;
      if (t.systemId !== anlagenSystem) {
        var hinweis = 'Abweichendes System laut früherem Aufmaß: ' + K.systemLabel(t.systemId);
        t.systemNotiz = t.systemNotiz ? (t.systemNotiz + ' · ' + hinweis) : hinweis;
      }
      if (t.systemDetail && !t.systemNotiz) t.systemNotiz = t.systemDetail;
      else if (t.systemDetail) t.systemNotiz += ' · ' + t.systemDetail;
      delete t.systemId; delete t.systemDetail;
    });
    return projekt;
  }

  /* --- Migration / Normalisierung beim Import ------------------------------ */
  /* =========================================================================
   * Überführung einer Schließung aus einer früheren Fassung
   * ======================================================================
   * Früher stand im Feld "Typ" teils der Rang im Plan (GHS, HS ...) und
   * teils, wer das Medium trägt ("Person", "Personengruppe"). Das waren
   * zwei verschiedene Fragen in einem Feld. Jetzt trägt "typ" allein den
   * Rang, "traegerArt" allein den Träger.
   *
   * Aus "Person" bzw. "Personengruppe" wird deshalb kein Rang erfunden -
   * der Rang bleibt offen, die Angabe wandert vollständig zum Träger.
   * Die Freitextfelder "person" und "abteilung" werden zur Personenliste.
   * Mehrfach anwendbar, ohne Schaden anzurichten.
   */
  function schliessungUeberfuehren(s) {
    if (!s || typeof s !== 'object') return s;
    /* Eine Spalte im Format seit 1.2 (art, traeger, medien) hat nichts
       mehr zu überführen - und darf keine alten Felder bekommen. */
    if (s.art === 'gruppe' || s.art === 'mitarbeiter' || Array.isArray(s.traeger) || Array.isArray(s.medien)) return s;

    if (s.typ === 'person') { s.traegerArt = s.traegerArt || 'einzel'; s.typ = ''; }
    if (s.typ === 'gruppe') {
      s.traegerArt = s.traegerArt || 'gruppe';
      if (!s.gruppenName) s.gruppenName = s.abteilung || s.bezeichnung || '';
      s.typ = '';
    }

    if (!Array.isArray(s.personen)) s.personen = [];
    var name = String(s.person || '').trim();
    if (name && !s.personen.some(function (x) { return x && x.name === name; })) {
      s.personen.push(neuePerson({ name: name, funktion: String(s.abteilung || '').trim() }));
      /* Die bisherige Gesamtzahl bleibt maßgeblich: Sie stand für alle
       * Medien dieser Schließung, nicht für diese eine Person. */
      s.medienVonHand = true;
    }
    if (!s.traegerArt) {
      if (s.personen.length) s.traegerArt = 'einzel';
      else if (String(s.abteilung || '').trim()) {
        s.traegerArt = 'gruppe';
        if (!s.gruppenName) s.gruppenName = String(s.abteilung).trim();
      }
    }
    return s;
  }

  /* =========================================================================
   * Überführung des Schließplans aus einer früheren Fassung
   * ======================================================================
   * Bis 1.1 trug jede Schließung ihre eigene Personenliste (Einzelpersonen
   * oder eine Gruppe mit Mitgliedern) und eine Medienart. Seit 1.2 gibt es
   * je Aufmaß EINE Mitarbeiterliste und EINE Gruppenliste; die Spalten
   * verweisen darauf. Aus den alten Angaben entstehen:
   *   - je Gruppenschließung eine Gruppe; ihre Mitglieder werden Mitarbeiter
   *     in dieser Gruppe, die Spalte wird zur Gruppenspalte
   *   - je Einzelperson ein Mitarbeiter; die Spalte bleibt eine Schließung
   *     und führt ihn als Träger (Kürzel und Bezeichnung bleiben erhalten)
   *   - die Medienart der Schließung wird den Personen zugeschrieben
   * Gleiche Namen werden zu einem Mitarbeiter. Mehrfach anwendbar: Ohne die
   * alten Felder passiert nichts.
   */
  function schliessplanUeberfuehren(projekt) {
    if (!projekt || !Array.isArray(projekt.schliessungen)) return projekt;
    if (!Array.isArray(projekt.mitarbeiter)) projekt.mitarbeiter = [];
    if (!Array.isArray(projekt.gruppen)) projekt.gruppen = [];
    var nachName = Object.create(null);
    projekt.mitarbeiter.forEach(function (m) { if (m && m.name) nachName[String(m.name).trim().toLowerCase()] = m; });

    function mitarbeiterAus(person, medienTyp, anzahlVorgabe) {
      var name = String(person.name || '').trim();
      if (!name) return null;
      var m = nachName[name.toLowerCase()];
      var n = parseInt(person.anzahlMedien, 10); if (!n || n < 1) n = 1;
      /* Stand an der Schließung eine von Hand gezählte Gesamtzahl für genau
         eine Person, dann ist das ihre Zahl. */
      if (anzahlVorgabe > n) n = anzahlVorgabe;
      if (!m) {
        m = neuerMitarbeiter({ id: person.id && /^ma-/.test(person.id) ? person.id : uid('ma'),
          name: name, funktion: String(person.funktion || '').trim(),
          medien: [{ typ: medienTyp || '', anzahl: n }] });
        projekt.mitarbeiter.push(m);
        nachName[name.toLowerCase()] = m;
      } else if (!m.funktion && person.funktion) {
        m.funktion = String(person.funktion).trim();
      }
      return m;
    }

    projekt.schliessungen.forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var alt = s.traegerArt !== undefined || s.personen !== undefined || s.gruppenName !== undefined ||
                s.anzahlMedien !== undefined || s.medienTyp !== undefined;
      if (!alt) return;
      var personen = (Array.isArray(s.personen) ? s.personen : []).filter(function (x) { return x && String(x.name || '').trim(); });
      var medienTyp = String(s.medienTyp || '').trim();
      var gesamt = parseInt(s.anzahlMedien, 10);
      var einzelVorgabe = (personen.length === 1 && gesamt > 0) ? gesamt : 0;
      if (!s.art) s.art = 'schliessung';
      if (!Array.isArray(s.traeger)) s.traeger = [];
      if (!Array.isArray(s.medien)) s.medien = [];

      if (s.traegerArt === 'gruppe') {
        var gname = String(s.gruppenName || s.abteilung || s.bezeichnung || s.kuerzel || 'Gruppe').trim();
        var g = projekt.gruppen.filter(function (x) { return x && String(x.name).trim().toLowerCase() === gname.toLowerCase(); })[0];
        if (!g) { g = neueGruppe({ name: gname }); projekt.gruppen.push(g); }
        personen.forEach(function (x) {
          var m = mitarbeiterAus(x, medienTyp, einzelVorgabe);
          if (m && m.gruppen.indexOf(g.id) === -1) m.gruppen.push(g.id);
        });
        s.art = 'gruppe'; s.gruppeId = g.id; s.mitarbeiterId = ''; s.traeger = [];
        /* Eine von Hand eingetragene Gesamtzahl ohne Mitglieder (etwa die
           Reinigungsfirma mit 5 Medien) bleibt als eigene Liste erhalten. */
        if (!personen.length) {
          var n = parseInt(s.anzahlMedien, 10);
          s.medien = n > 0 ? [{ typ: medienTyp, anzahl: n }] : [];
        } else {
          s.medien = [];
        }
        s.typ = '';
      } else {
        s.art = 'schliessung';
        s.traeger = personen.map(function (x) { var m = mitarbeiterAus(x, medienTyp, einzelVorgabe); return m ? m.id : null; })
          .filter(Boolean).filter(function (id, i, arr) { return arr.indexOf(id) === i; });
        if (!s.traeger.length) {
          var n2 = parseInt(s.anzahlMedien, 10);
          s.medien = n2 > 0 ? [{ typ: medienTyp, anzahl: n2 }] : [];
        } else {
          s.medien = [];
        }
      }
      ['traegerArt', 'gruppenName', 'personen', 'anzahlMedien', 'medienTyp', 'medienVonHand', 'person', 'abteilung']
        .forEach(function (k) { delete s[k]; });
    });
    spaltenAngleichen(projekt);
    return projekt;
  }

  /* Bilddaten, wie das Werkzeug sie selbst erzeugt: ein data:-Verweis
     auf JPEG, PNG oder WebP in Base64. Geprüft werden Kopf und der Anfang
     des Inhalts - das reicht, um Fremdes (Text, HTML, SVG) fernzuhalten,
     ohne ein mehrere Megabyte großes Bild zeichenweise zu lesen. */
  function bilddatenGueltig(dataUrl) {
    if (typeof dataUrl !== 'string') return false;
    var treffer = /^data:image\/(jpeg|jpg|png|webp);base64,/i.exec(dataUrl);
    if (!treffer) return false;
    return /^[A-Za-z0-9+\/=]*$/.test(dataUrl.slice(treffer[0].length, treffer[0].length + 4096));
  }

  /* Die Gliederung muss ein Baum sein: Ein Eintrag, dessen Elternteil es
     nicht gibt, wäre unsichtbar; ein Kreis (A unter B, B unter A) ließe
     das Zeichnen des Baums nicht mehr enden. Beides kann nur von außen
     kommen (Import, Abgleich) - und wird hier aufgelöst: Der Eintrag wird
     ein Standort. */
  function gliederungEntwirren(projekt) {
    var liste = projekt.standorte || [];
    var nachId = Object.create(null);
    liste.forEach(function (k) { nachId[k.id] = k; });
    liste.forEach(function (k) {
      if (k.parentId && !nachId[k.parentId]) { k.parentId = null; k.ebene = 'standort'; }
    });
    liste.forEach(function (k) {
      var gesehen = Object.create(null), lauf = k;
      while (lauf && lauf.parentId) {
        if (gesehen[lauf.id] || lauf.parentId === lauf.id) { lauf.parentId = null; lauf.ebene = 'standort'; break; }
        gesehen[lauf.id] = true;
        lauf = nachId[lauf.parentId];
      }
    });
    return projekt;
  }

  /* Werte eines Objekts an die Typen seiner Vorlage angleichen: Textfelder
   * werden Text (Gebilde werden leer), Ja/Nein-Felder werden Ja/Nein, Zahlen
   * bleiben Zahlen (sonst der Vorgabewert). So bringt keine Import-Datei und
   * kein Abgleich Werte ins Aufmaß, mit denen Listen, Sortierungen oder PDFs
   * nicht rechnen. */
  var TEXT_MAX = 20000;
  /* Zeichen, die kein Text sind: halbe Zeichenpaare (ein mittendurch
   * geschnittenes Emoji), U+FFFE und U+FFFF, Steuerzeichen außer Tab und
   * Umbruch. Der Server nimmt ein halbes Paar nicht an - das Aufmaß ließe
   * sich nicht abgleichen -, und eine Tabelle damit gilt als beschädigt. */
  var KEIN_TEXT = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]|[\uFFFE\uFFFF\x00-\x08\x0B\x0C\x0E-\x1F]/g;
  function textSauber(wert, max) {
    var t = wert;
    if (max && t.length > max) t = t.slice(0, max);
    return t.replace(KEIN_TEXT, function (z) { return z.length === 2 ? z : ''; });
  }
  function typenAngleichen(ziel, vorlage, ausnahmen) {
    Object.keys(vorlage).forEach(function (k) {
      if (ausnahmen.indexOf(k) !== -1) return;
      var soll = vorlage[k], ist = ziel[k];
      if (typeof soll === 'string') {
        if (typeof ist !== 'string') ziel[k] = (ist === null || ist === undefined || typeof ist === 'object' || typeof ist === 'function' || (typeof ist === 'number' && !isFinite(ist))) ? '' : String(ist);
        ziel[k] = textSauber(ziel[k], TEXT_MAX);
      } else if (typeof soll === 'boolean') {
        ziel[k] = ist === true || ist === 'true' || ist === 1;
      } else if (typeof soll === 'number') {
        var n = typeof ist === 'number' ? ist : parseFloat(ist);
        ziel[k] = isFinite(n) ? n : soll;
      }
    });
    return ziel;
  }
  /* Nur bekannte Berechtigungswerte bleiben in der Matrix; „nein“ ist kein Eintrag. */
  function matrixWerteBereinigen(projekt) {
    var K2 = kat();
    var erlaubt = Object.create(null);
    ((K2 && K2.BERECHTIGUNG) || []).forEach(function (b) { if (b.id !== 'nein') erlaubt[b.id] = true; });
    Object.keys(projekt.matrix).forEach(function (key) {
      if (!erlaubt[projekt.matrix[key]]) delete projekt.matrix[key];
    });
    return projekt;
  }

  /* Kennungen sind Nachschlageschlüssel in Objekten und Teile von Adressen und
   * Matrixschlüsseln („Tür|Schließung“). Eine Kennung, die wie ein Name des
   * Objekt-Bauplans lautet („constructor“, „__proto__“ …), träfe dort auf
   * eine Funktion statt auf nichts; eine mit „|“, „:“ oder „/“ zerrisse die
   * Zuordnung. Das Werkzeug erzeugt nie solche Kennungen; eine Import-Datei
   * könnte sie mitbringen. Sie werden ersetzt, mitsamt allen Verweisen - und
   * zwar überall gleich: Zwei Geräte, die denselben Stand aufräumen, müssen
   * bei derselben neuen Kennung landen, sonst gälte jede Tür als neu. */
  var VERBOTENE_KENNUNG = Object.create(null);
  Object.getOwnPropertyNames(Object.prototype).concat(['__proto__', 'prototype']).forEach(function (n) { VERBOTENE_KENNUNG[n] = true; });
  var KENNUNG = /^[A-Za-z0-9_-]{1,64}$/;
  function kennungSicher(id) {
    return typeof id === 'string' && KENNUNG.test(id) && !VERBOTENE_KENNUNG[id];
  }
  /* Kurze Prüfsumme eines Textes (zwei unabhängige 32-Bit-Werte) */
  function kennungsSumme(text) {
    var a = 0x811c9dc5, b = 0x1b873593;
    for (var i = 0; i < text.length; i++) {
      var z = text.charCodeAt(i);
      a = Math.imul(a ^ z, 0x01000193) >>> 0;
      b = Math.imul(b ^ z, 0x85ebca6b) >>> 0; b = (b ^ (b >>> 13)) >>> 0;
    }
    return a.toString(36) + b.toString(36);
  }
  function kennungenBereinigen(out) {
    var ersatz = Object.create(null), zahl = 0;
    /* „vergeben“ je Liste: Tragen zwei Einträge dieselbe Kennung, bekommt der
       zweite eine eigene - sonst träfe jede Änderung immer nur den ersten,
       und der Abgleich ließe den zweiten verschwinden. */
    function pruefen(objekt, prefix, vergeben) {
      if (!objekt || typeof objekt !== 'object') return;
      var alt = typeof objekt.id === 'string' ? objekt.id : '';
      if (kennungSicher(alt) && !vergeben[alt]) { vergeben[alt] = true; return; }
      var basis = alt ? prefix + '-' + kennungsSumme(alt) : uid(prefix), neueId = basis, n = 2;
      while (vergeben[neueId]) { neueId = basis + '-' + (n++); }
      if (alt && !kennungSicher(alt) && !ersatz[alt]) ersatz[alt] = neueId;
      objekt.id = neueId;
      vergeben[neueId] = true;
      zahl++;
    }
    function alle(liste, prefix) {
      var vergeben = Object.create(null);
      liste.forEach(function (x) { pruefen(x, prefix, vergeben); });
    }
    alle(out.tueren, 'tur');
    /* Fotos: nur unzulässige Kennungen ersetzen, gleiche nicht trennen - das
       Bild liegt auf dem Server unter seiner Kennung und käme unter einer
       neuen nicht wieder. */
    out.tueren.forEach(function (t) { (t.fotos || []).forEach(function (f) { pruefen(f, 'foto', Object.create(null)); }); });
    alle(out.schliessungen, 'sch');
    alle(out.mitarbeiter, 'ma');
    alle(out.gruppen, 'grp');
    alle(out.standorte, 'str');
    if (!zahl) return out;
    function neu(id) { return (typeof id === 'string' && ersatz[id]) ? ersatz[id] : id; }
    out.tueren.forEach(function (t) { t.gleichschliessendMit = neu(t.gleichschliessendMit); t.strukturId = neu(t.strukturId); });
    out.standorte.forEach(function (k) { k.parentId = neu(k.parentId); });
    out.mitarbeiter.forEach(function (m) { m.gruppen = (m.gruppen || []).map(neu); });
    out.schliessungen.forEach(function (s) { s.gruppeId = neu(s.gruppeId); s.mitarbeiterId = neu(s.mitarbeiterId); s.traeger = (s.traeger || []).map(neu); });
    /* Matrixschlüssel „Tür|Schließung“: Enthielt eine alte Kennung selbst ein
       „|“, wird sie am Anfang oder Ende des Schlüssels wiedererkannt. */
    var alte = Object.keys(ersatz).sort(function (a, b) { return b.length - a.length; });
    function teilen(key) {
      for (var i = 0; i < alte.length; i++) {
        if (key.indexOf(alte[i] + '|') === 0) return [alte[i], key.slice(alte[i].length + 1)];
      }
      for (var j = 0; j < alte.length; j++) {
        var ende = '|' + alte[j];
        if (key.length > ende.length && key.lastIndexOf(ende) === key.length - ende.length) return [key.slice(0, key.length - ende.length), alte[j]];
      }
      var teile = key.split('|');
      return [teile[0], teile[1]];
    }
    var matrix = {};
    Object.keys(out.matrix).forEach(function (key) {
      var teile = teilen(key);
      matrix[neu(teile[0]) + '|' + neu(teile[1])] = out.matrix[key];
    });
    out.matrix = matrix;
    return out;
  }

  function migriere(projekt) {
    var vorlage = neuesProjekt();
    var out = {};
    Object.keys(vorlage).forEach(function (k) {
      out[k] = (projekt && projekt[k] !== undefined) ? projekt[k] : vorlage[k];
    });
    out.schemaVersion = SCHEMA_VERSION;
    typenAngleichen(out, vorlage, ['id', 'schemaVersion', 'pipedrive', 'freigabenLokal', 'kundenKennungen', 'europlanNamen', 'europlanVorschlaegeAus', 'freigabeAntworten', 'mitarbeiter', 'gruppen', 'freigabe', 'standorte', 'tueren', 'schliessungen', 'matrix']);
    /* Der Name eines Schließsystems ist Nachschlageschlüssel (Katalog, Materialliste) */
    ['systemMechanik', 'systemElektronik'].forEach(function (k) { if (VERBOTENE_KENNUNG[out[k]]) out[k] = ''; });
    out.kundenKennungen = (out.kundenKennungen && typeof out.kundenKennungen === 'object' && !Array.isArray(out.kundenKennungen)) ? out.kundenKennungen : {};
    /* Europlan: nur Einträge der Form auto-… → { name, nummer } als Text */
    var namenRoh = (out.europlanNamen && typeof out.europlanNamen === 'object' && !Array.isArray(out.europlanNamen)) ? out.europlanNamen : {};
    out.europlanNamen = {};
    Object.keys(namenRoh).forEach(function (k) {
      var v = namenRoh[k];
      if (!/^auto-[a-z0-9]{1,16}$/.test(k) || !v || typeof v !== 'object') return;
      out.europlanNamen[k] = { name: typeof v.name === 'string' ? textSauber(v.name, 80) : '', nummer: typeof v.nummer === 'string' ? textSauber(v.nummer, 10) : '' };
    });
    out.europlanVorschlaegeAus = (Array.isArray(out.europlanVorschlaegeAus) ? out.europlanVorschlaegeAus : [])
      .filter(function (x) { return typeof x === 'string' && x; }).map(function (x) { return textSauber(x, 400); }).slice(0, 500);
    out.freigabeAntworten = Array.isArray(out.freigabeAntworten) ? out.freigabeAntworten : [];
    out.standorte = Array.isArray(out.standorte) ? out.standorte : [];
    out.tueren = Array.isArray(out.tueren) ? out.tueren : [];
    out.tueren = out.tueren.filter(function (t) { return t && typeof t === 'object' && !Array.isArray(t); });
    out.schliessungen = Array.isArray(out.schliessungen) ? out.schliessungen : [];
    out.freigabenLokal = Array.isArray(out.freigabenLokal) ? out.freigabenLokal : [];
    out.matrix = objektAusArray(out.matrix);

    anlageAusTuerenErschliessen(out);   /* Anlage aus Alttüren erschließen */

    var tuerVorlage = neueTuer();
    var warSchonBekannt = !!(projekt && projekt.schemaVersion);
    out.tueren = out.tueren.map(function (t) {
      tuerUeberfuehren(t);          /* ältere Fassungen zuerst überführen */
      zylinderOptionenUeberfuehren(t);
      var neu = {};
      Object.keys(tuerVorlage).forEach(function (k) {
        neu[k] = (t && t[k] !== undefined) ? t[k] : tuerVorlage[k];
      });
      neu.id = t && typeof t.id === 'string' && t.id ? t.id : uid('tur');
      typenAngleichen(neu, tuerVorlage, ['id', 'strukturId', 'fotos', 'zylinderAusfuehrung', 'beschlagOptionen', 'komponenten', 'zylinderPositionen']);
      neu.zylinderPositionen = positionenBereinigen(neu.zylinderPositionen);
      neu.anzahl = anzahlNormieren(neu.anzahl);
      if (neu.strukturId !== null && typeof neu.strukturId !== 'string') neu.strukturId = null;
      ['zylinderAusfuehrung', 'beschlagOptionen', 'komponenten', 'fotos'].forEach(function (k) {
        if (!Array.isArray(neu[k])) neu[k] = [];
      });
      ['zylinderAusfuehrung', 'beschlagOptionen'].forEach(function (k) {
        neu[k] = neu[k].filter(function (x) { return typeof x === 'string'; }).map(function (x) { return textSauber(x, 200); });
      });
      neu.komponenten = neu.komponenten.filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); }).map(function (x) {
        var k2 = {};
        Object.keys(x).forEach(function (key) { if (!VERBOTENE_KENNUNG[key]) k2[key] = (typeof x[key] === 'string') ? textSauber(x[key], 500) : ((typeof x[key] === 'number' && isFinite(x[key])) || typeof x[key] === 'boolean' ? x[key] : ''); });
        return k2;
      });
      if (typeof neu.gleichschliessendMit !== 'string') neu.gleichschliessendMit = '';
      if (typeof neu.produktcode !== 'string') neu.produktcode = (typeof neu.produktcode === 'number' && isFinite(neu.produktcode)) ? String(neu.produktcode) : '';
      if (neu.produktcode.length > 60) neu.produktcode = neu.produktcode.slice(0, 60);
      neu.eigenschluesselVorgeplant = neu.eigenschluesselVorgeplant === true;
      /* Ein Foto ist ein Eintrag mit Kennung und Bilddaten als JPEG, PNG
         oder WebP - so legt das Werkzeug sie an. Alles andere (eine
         Import-Datei oder ein Abgleich können beliebiges mitbringen) wird
         nicht als Bild geführt: die Bilddaten fallen weg, der Eintrag
         bleibt und holt sich das Bild beim Abgleich erneut. */
      neu.fotos = neu.fotos.filter(function (f) { return f && typeof f === 'object'; }).map(function (f) {
        if (f.dataUrl !== undefined && f.dataUrl !== '' && !bilddatenGueltig(f.dataUrl)) f.dataUrl = '';
        if (f.id !== undefined && typeof f.id !== 'string') f.id = String(f.id);
        return f;
      });
      /* Ein bereits vergebener Status wird nie von der neuen
       * Vollständigkeitsprüfung überschrieben. */
      if (warSchonBekannt && (t && t.statusVonHand === undefined)) neu.statusVonHand = true;
      return neu;
    });

    /* Schließplan: erst die alten Felder auf den Stand von 1.1 bringen,
       dann Personen und Gruppen in die Listen des Aufmaßes überführen,
       zuletzt jede Spalte auf die Vorlage zurechtstutzen. */
    out.schliessungen = out.schliessungen.filter(function (s) { return s && typeof s === 'object'; })
      .map(function (s) { return schliessungUeberfuehren(s); });
    out.mitarbeiter = Array.isArray(out.mitarbeiter) ? out.mitarbeiter : [];
    out.gruppen = Array.isArray(out.gruppen) ? out.gruppen : [];
    schliessplanUeberfuehren(out);
    var schlVorlage = neueSchliessung();
    out.schliessungen = out.schliessungen.map(function (s) {
      var neu = {};
      Object.keys(schlVorlage).forEach(function (k) {
        neu[k] = (s && s[k] !== undefined) ? s[k] : schlVorlage[k];
      });
      neu.id = s && typeof s.id === 'string' && s.id ? s.id : uid('sch');
      typenAngleichen(neu, schlVorlage, ['id', 'traeger', 'medien']);
      if (neu.art !== 'gruppe' && neu.art !== 'mitarbeiter') neu.art = 'schliessung';
      if (!Array.isArray(neu.traeger)) neu.traeger = [];
      neu.medien = medienBereinigen(neu.medien);
      return neu;
    });
    out.mitarbeiter = out.mitarbeiter.filter(function (m) { return m && typeof m === 'object'; })
      .map(function (m) { var neu = neuerMitarbeiter(m); neu.id = (typeof m.id === 'string' && m.id) ? m.id : neu.id; return typenAngleichen(neu, neuerMitarbeiter(), ['id', 'gruppen', 'medien']); });
    out.gruppen = out.gruppen.filter(function (g) { return g && typeof g === 'object'; })
      .map(function (g) { return neueGruppe({ id: (typeof g.id === 'string' && g.id) ? g.id : uid('grp'), name: textSauber(String(g.name || ''), 500) }); });
    /* Verweise auf gelöschte Gruppen und Mitarbeiter aufräumen */
    var gruppenIds = Object.create(null), maIds = Object.create(null);
    out.gruppen.forEach(function (g) { gruppenIds[g.id] = true; });
    out.mitarbeiter.forEach(function (m) { maIds[m.id] = true; });
    out.mitarbeiter.forEach(function (m) { m.gruppen = m.gruppen.filter(function (id) { return gruppenIds[id]; }); });
    out.schliessungen.forEach(function (s) { s.traeger = s.traeger.filter(function (id) { return maIds[id]; }); });
    if (out.freigabe && typeof out.freigabe !== 'object') out.freigabe = null;
    /* Ein leeres Objekt kommt aus PHP als leere Liste zurück - das ist dann keine Freigabe und keine Anbindung. */
    if (Array.isArray(out.freigabe)) out.freigabe = out.freigabe.length ? out.freigabe[0] : null;
    if (Array.isArray(out.pipedrive)) out.pipedrive = null;
    /* Die Pipedrive-Verknüpfung kommt aus dem Werkzeug - oder aus einer Import-Datei.
       Nur Text und Zahlen, und der Link nur als https-Adresse eines Pipedrive-Rechners. */
    if (out.pipedrive && typeof out.pipedrive === 'object') {
      var pd = out.pipedrive, sauber = {};
      ['dealId', 'orgId', 'personId', 'pipelineId'].forEach(function (k) {
        var w = pd[k]; sauber[k] = (typeof w === 'number' && isFinite(w)) ? w : (typeof w === 'string' && /^[0-9]{1,12}$/.test(w) ? parseInt(w, 10) : null);
      });
      sauber.dealTitel = typeof pd.dealTitel === 'string' ? pd.dealTitel.slice(0, 300) : '';
      sauber.host = (typeof pd.host === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.pipedrive\.com$/i.test(pd.host)) ? pd.host.toLowerCase() : '';
      sauber.dealLink = (sauber.host && sauber.dealId) ? ('https://' + sauber.host + '/deal/' + sauber.dealId) : '';
      sauber.uebernommen = typeof pd.uebernommen === 'string' ? pd.uebernommen.slice(0, 40) : '';
      out.pipedrive = sauber.dealId ? sauber : null;
    } else if (out.pipedrive) { out.pipedrive = null; }
    if (typeof out.oberflaeche !== 'string') out.oberflaeche = String(out.oberflaeche || '');
    spaltenAngleichen(out);

    out.standorte = out.standorte.filter(function (k) { return k && k.id; }).map(function (k) {
      return {
        id: String(k.id),
        ebene: (typeof k.ebene === 'string' && k.ebene) || 'standort',
        name: textSauber(String(k.name || ''), 500),
        parentId: k.parentId || null,
        bemerkung: textSauber(String(k.bemerkung || ''), TEXT_MAX),
        sort: typeof k.sort === 'number' ? k.sort : 0
      };
    });
    gliederungEntwirren(out);

    kennungenBereinigen(out);
    matrixAufraeumen(out);
    matrixWerteBereinigen(out);
    gleichschliessungAngleichen(out);
    return out;
  }

  global.Model = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    uid: uid,
    heute: heute,
    neuesProjekt: neuesProjekt,
    neuerStrukturknoten: neuerStrukturknoten,
    neueTuer: neueTuer,
    naechsteLaufendeNummer: naechsteLaufendeNummer,
    neueSchliessung: neueSchliessung,
    neuePerson: neuePerson,
    neuerMitarbeiter: neuerMitarbeiter,
    neueGruppe: neueGruppe,
    medienBereinigen: medienBereinigen,
    mitarbeiterMedienAnzahl: mitarbeiterMedienAnzahl,
    mitarbeiterVon: mitarbeiterVon,
    gruppeVon: gruppeVon,
    gruppenMitglieder: gruppenMitglieder,
    spaltenMitglieder: spaltenMitglieder,
    spaltenSortiert: spaltenSortiert,
    spaltenVonMitarbeiter: spaltenVonMitarbeiter,
    spaltenAngleichen: spaltenAngleichen,
    spaltenArtText: spaltenArtText,
    spalteFuer: spalteFuer,
    mitarbeiterLoeschen: mitarbeiterLoeschen,
    gruppeLoeschen: gruppeLoeschen,
    doppelteMitarbeiter: doppelteMitarbeiter,
    mitarbeiterOhneSpalte: mitarbeiterOhneSpalte,
    medienAnzahl: medienAnzahl,
    traegerText: traegerText,
    freigabeStand: freigabeStand,
    seitFreigabeGeaendert: seitFreigabeGeaendert,
    identmedienAuswahl: identmedienAuswahl,
    pflichtfelder: pflichtfelder,
    pflichtListe: pflichtListe,
    pflichtSchluessel: pflichtSchluessel,
    tuerVollstaendig: tuerVollstaendig,
    statusAusPruefung: statusAusPruefung,
    unvollstaendigeTueren: unvollstaendigeTueren,
    tuerSystemId: tuerSystemId,
    tuerTechnologie: tuerTechnologie,
    istTuerElektronisch: istTuerElektronisch,
    anlageVollstaendig: anlageVollstaendig,
    matrixKey: matrixKey,
    kennungSicher: kennungSicher,
    objektAusArray: objektAusArray,
    getBerechtigung: getBerechtigung,
    setBerechtigung: setBerechtigung,
    matrixAufraeumen: matrixAufraeumen,
    tuerEntfernen: tuerEntfernen,
    textSauber: textSauber,
    tuerVon: tuerVon,
    basisTuer: basisTuer,
    schliessungsTueren: schliessungsTueren,
    istMitlaeufer: istMitlaeufer,
    zylinderNummer: zylinderNummer,
    gleichschliessendSetzen: gleichschliessendSetzen,
    zylinderNummerVorschau: zylinderNummerVorschau,
    kuerzelEindeutig: kuerzelEindeutig,
    gleichschliessungAngleichen: gleichschliessungAngleichen,
    berechtigungSetzenVerbund: berechtigungSetzenVerbund,
    istBerechtigt: istBerechtigt,
    produktcode: produktcode,
    zylinderPositionen: zylinderPositionen, zylinderPositionenSetzen: zylinderPositionenSetzen, hatMehrerePositionen: hatMehrerePositionen,
    laengenText: laengenText, massWert: massWert, massText: massText, bauformKurz: bauformKurz, ausfuehrungText: ausfuehrungText, zylinderBrauchtLaenge: zylinderBrauchtLaenge,
    zylinderLuecken: zylinderLuecken, zylinderKurzText: zylinderKurzText, BAUFORM_KURZ: BAUFORM_KURZ,
    strukturPfad: strukturPfad,
    knotenMitUnter: knotenMitUnter,
    tuerenUnter: tuerenUnter,
    findeStruktur: findeStruktur,
    strukturPfadText: strukturPfadText,
    kinderVon: kinderVon,
    verwaisteBereiche: verwaisteBereiche,
    bereicheWiederherstellen: bereicheWiederherstellen,
    gliederungUebernehmen: gliederungUebernehmen,
    gliederungEntwirren: gliederungEntwirren,
    bilddatenGueltig: bilddatenGueltig,
    loescheStruktur: loescheStruktur,
    strukturReihenfolge: strukturReihenfolge,
    tuerenGruppiert: tuerenGruppiert,
    blankoSchliessplan: blankoSchliessplan,
    blankoVorschau: blankoVorschau,
    kuerzelAus: kuerzelAus,
    materialliste: materialliste,
    statistik: statistik,
    pruefeProjekt: pruefeProjekt,
    tuerUeberfuehren: tuerUeberfuehren,
    schliessungUeberfuehren: schliessungUeberfuehren,
    schliessplanUeberfuehren: schliessplanUeberfuehren,
    zylinderOptionenUeberfuehren: zylinderOptionenUeberfuehren,
    anlageAusTuerenErschliessen: anlageAusTuerenErschliessen,
    migriere: migriere
  };

  if (typeof module !== 'undefined' && module.exports) { module.exports = global.Model; }
})(typeof window !== 'undefined' ? window : globalThis);
