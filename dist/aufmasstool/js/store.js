/* =============================================================================
 * store.js — Persistenz (IndexedDB mit localStorage-Rückfallebene),
 *            Export/Import und Bildverarbeitung.
 *
 * Die Ablage auf dem Gerät ist und bleibt die führende: Das Werkzeug
 * arbeitet vollständig ohne Netz. Ist der Abgleich eingerichtet (siehe
 * abgleich.js), wird zusätzlich mit dem Server abgeglichen - aber erst,
 * nachdem hier gespeichert wurde, und nie als Voraussetzung dafür.
 * ========================================================================== */
(function (global) {
  'use strict';

  var DB_NAME = 'aufmass-tool';
  var DB_VERSION = 2;
  var STORE_PROJEKTE = 'projekte';
  var STORE_META = 'meta';
  /* Was der Abgleich je Projekt wissen muss: zuletzt bestätigte Version,
     der zuletzt abgeglichene Stand (für den Drei-Wege-Vergleich) und ob
     noch etwas zu senden ist. Bewusst getrennt vom Projekt selbst - diese
     Angaben gehören weder in einen Export noch auf den Server. */
  var STORE_ABGLEICH = 'abgleich';
  var LS_PRAEFIX = 'aufmass.';

  var db = null;
  var nutztFallback = false;

  /* --- IndexedDB öffnen ---------------------------------------------------- */
  /* Gleichzeitige Aufrufe warten auf dasselbe Öffnen (samt Übernahme der
     Reste aus dem einfachen Speicher, siehe unten). */
  var oeffnenLaeuft = null;
  function oeffnen() {
    if (db) return Promise.resolve(db);
    if (nutztFallback) return Promise.resolve(null);
    if (!oeffnenLaeuft) {
      oeffnenLaeuft = oeffnenRoh().then(function (d) { oeffnenLaeuft = null; return d; });
    }
    return oeffnenLaeuft;
  }

  /* Hing die Datenbank bei einem früheren Start, wurde in dieser Sitzung im
     einfachen Speicher (localStorage) gearbeitet. Diese Aufmaße holt der
     nächste normale Start in die Datenbank - sonst wären sie unsichtbar. */
  function rueckfallUebernehmen(d) {
    var schluessel = [];
    try {
      for (var i = 0; i < global.localStorage.length; i++) {
        var k = global.localStorage.key(i);
        if (k && (k.indexOf(LS_PRAEFIX + 'projekt.') === 0 || k.indexOf(LS_PRAEFIX + 'abgleich.') === 0)) schluessel.push(k);
      }
    } catch (e) { return Promise.resolve(); }
    if (!schluessel.length) return Promise.resolve();
    return new Promise(function (fertig) {
      var t;
      try { t = d.transaction([STORE_PROJEKTE, STORE_ABGLEICH], 'readwrite'); } catch (e) { return fertig(); }
      /* Je Aufmaß gehören Stand und Abgleichsatz zusammen - sie werden
         gemeinsam beurteilt, nicht jeder für sich. */
      var nachId = {};
      schluessel.forEach(function (k) {
        var wert = lsLesen(k, null);
        if (!wert || typeof wert !== 'object' || typeof wert.id !== 'string' || !wert.id) return;
        var art = k.indexOf(LS_PRAEFIX + 'projekt.') === 0 ? 'projekt' : 'satz';
        if (!Object.prototype.hasOwnProperty.call(nachId, wert.id)) nachId[wert.id] = {};
        nachId[wert.id][art] = wert;
      });
      var projekte = t.objectStore(STORE_PROJEKTE), saetze = t.objectStore(STORE_ABGLEICH);
      Object.keys(nachId).forEach(function (id) {
        var neu = nachId[id];
        var a = projekte.get(id);
        a.onsuccess = function () {
          var b = saetze.get(id);
          b.onsuccess = function () {
            var altP = a.result, altS = b.result;
            /* In der Datenbank liegt ungesendete Arbeit an diesem Aufmaß. Der
               Notspeicher hat es in der gestörten Sitzung höchstens frisch vom
               Server geholt - sein Stand ist jünger, kennt diese Arbeit aber
               nicht. Die Datenbank bleibt deshalb, wie sie ist. Wurde auch im
               Notspeicher daran gearbeitet, kommt dessen Stand als eigenes
               Aufmaß daneben: Verloren geht keiner von beiden. */
            if (altP && altS && altS.schmutzig && !altS.geloescht) {
              if (neu.projekt && neu.satz && neu.satz.schmutzig && !neu.satz.geloescht) {
                var daneben = neu.projekt;
                daneben.id = 'prj-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
                daneben.name = String(daneben.name || daneben.kunde || 'Aufmaß') + ' (aus dem Notspeicher)';
                projekte.put(daneben);
                saetze.put({ id: daneben.id, version: 0, basis: null, schmutzig: true, fehler: '', zuletzt: new Date().toISOString() });
              }
              return;
            }
            if (neu.projekt && (!altP || String(neu.projekt.geaendert || '') > String(altP.geaendert || ''))) projekte.put(neu.projekt);
            if (neu.satz && (!altS || String(neu.satz.zuletzt || '') > String(altS.zuletzt || ''))) saetze.put(neu.satz);
          };
        };
      });
      t.oncomplete = function () {
        schluessel.forEach(function (k) { try { global.localStorage.removeItem(k); } catch (e) {} });
        fertig();
      };
      t.onabort = function () { fertig(); };
    });
  }

  function oeffnenRoh() {
    return new Promise(function (resolve) {
      if (db) return resolve(db);
      /* Einmal Rückfall, immer Rückfall - und zwar sofort: Sonst öffnete jeder
         weitere Aufruf die Datenbank erneut, und gelänge das nun, käme nie
         eine Antwort (siehe onsuccess). Beim Start laufen zwei Aufrufe
         parallel; der zweite hing dann für immer. */
      if (nutztFallback) return resolve(null);
      if (!global.indexedDB) { nutztFallback = true; return resolve(null); }
      var anfrage, gilt = false;
      try { anfrage = global.indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { nutztFallback = true; return resolve(null); }

      anfrage.onupgradeneeded = function (e) {
        var d = e.target.result;
        if (!d.objectStoreNames.contains(STORE_PROJEKTE)) {
          d.createObjectStore(STORE_PROJEKTE, { keyPath: 'id' });
        }
        if (!d.objectStoreNames.contains(STORE_META)) {
          d.createObjectStore(STORE_META, { keyPath: 'schluessel' });
        }
        if (!d.objectStoreNames.contains(STORE_ABGLEICH)) {
          d.createObjectStore(STORE_ABGLEICH, { keyPath: 'id' });
        }
      };
      anfrage.onsuccess = function (e) {
        /* Kam die Antwort erst nach dem Rückfall, bleibt es beim Rückfall:
           Sonst lägen die inzwischen gespeicherten Projekte im einfachen
           Speicher und verschwänden aus der Liste, sobald die Datenbank
           doch noch antwortet. Die Entscheidung wird nie nachträglich
           gekippt. */
        if (nutztFallback) { try { e.target.result.close(); } catch (e2) {} return resolve(null); }
        var d = e.target.result;
        /* Schließt der Browser die Verbindung (Hintergrund, Speicherdruck) oder
           will ein anderer Tab eine neuere Fassung, wird beim nächsten Zugriff
           neu geöffnet, statt dauerhaft „connection is closing“ zu werfen. */
        d.onclose = function () { if (db === d) db = null; };
        d.onversionchange = function () { try { d.close(); } catch (e3) {} if (db === d) db = null; };
        gilt = true;
        rueckfallUebernehmen(d).then(function () {
          if (nutztFallback) { try { d.close(); } catch (e4) {} return resolve(null); }
          db = d;
          resolve(d);
        });
      };
      anfrage.onerror = function () {
        /* Bei privatem Modus in Safari kann IndexedDB blockiert sein. */
        nutztFallback = true; resolve(null);
      };
      /* Ein zweiter Tab mit alter Fassung hält die Datenbank fest: dann
         ebenfalls der einfache Speicher, statt endlos zu warten. */
      anfrage.onblocked = function () { if (!gilt) { nutztFallback = true; resolve(null); } };
      /* Safari im privaten Modus blockiert gelegentlich ohne Event */
      setTimeout(function () { if (!gilt && !nutztFallback) { nutztFallback = true; resolve(null); } }, 3000);
    });
  }

  function tx(store, modus) {
    return db.transaction(store, modus).objectStore(store);
  }
  /* Schreiben gilt erst, wenn die Transaktion abgeschlossen ist: Ist der
     Speicher voll, bricht der Browser sie erst beim Abschluss ab - die
     Anfrage selbst meldete vorher schon Erfolg. */
  function schreiben(store, wirken) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(store, 'readwrite');
      var anfrage = wirken(t.objectStore(store));
      t.oncomplete = function () { resolve(anfrage ? anfrage.result : undefined); };
      t.onabort = function () {
        var f = t.error || (anfrage && anfrage.error);
        reject((f && f.name === 'QuotaExceededError')
          ? new Error('Speicher voll. Bitte Fotos reduzieren oder Projekte exportieren und löschen.')
          : (f || new Error('Speichern abgebrochen.')));
      };
    });
  }
  function alsPromise(anfrage) {
    return new Promise(function (resolve, reject) {
      anfrage.onsuccess = function () { resolve(anfrage.result); };
      anfrage.onerror = function () { reject(anfrage.error); };
    });
  }

  /* --- localStorage-Rückfallebene ----------------------------------------- */
  function lsSchluesselListe() {
    var out = [];
    for (var i = 0; i < global.localStorage.length; i++) {
      var k = global.localStorage.key(i);
      if (k && k.indexOf(LS_PRAEFIX + 'projekt.') === 0) out.push(k);
    }
    return out;
  }

  /* --- Projekte ------------------------------------------------------------ */
  function alleProjekte() {
    return oeffnen().then(function (d) {
      if (!d) {
        return lsSchluesselListe().map(function (k) {
          try { return JSON.parse(global.localStorage.getItem(k)); } catch (e) { return null; }
        }).filter(Boolean);
      }
      return alsPromise(tx(STORE_PROJEKTE, 'readonly').getAll());
    }).then(function (liste) {
      return (liste || []).sort(function (a, b) {
        return String(b.geaendert || '').localeCompare(String(a.geaendert || ''));
      });
    });
  }

  /* Ein Eintrag aus dem localStorage-Ersatz. Ein kaputter Eintrag (etwa
     halb geschrieben, weil der Speicher voll war) darf das Werkzeug nicht
     zum Stillstand bringen - er zählt als "nicht vorhanden". */
  function lsLesen(schluessel, sonst) {
    try {
      var roh = global.localStorage.getItem(schluessel);
      return roh ? JSON.parse(roh) : sonst;
    } catch (e) { return sonst; }
  }

  function projektLaden(id) {
    return oeffnen().then(function (d) {
      if (!d) {
        return lsLesen(LS_PRAEFIX + 'projekt.' + id, null);
      }
      return alsPromise(tx(STORE_PROJEKTE, 'readonly').get(id));
    });
  }

  /* Jede Speicherung meldet sich beim Abgleich - und zwar HIER, an der
   * einen Stelle, durch die alle Wege laufen. Hinge die Meldung an den
   * Aufrufern, würde sie beim nächsten neuen Weg (Import, Kopie, Übernahme
   * aus Pipedrive) vergessen, und das Aufmaß bliebe still auf dem Gerät.
   *
   * Speichert der Abgleich selbst etwas, das er gerade empfangen hat, wird
   * nicht gemeldet: Sonst schickte das Gerät sofort zurück, was es eben
   * bekommen hat. */
  /* --- Mehrere Fenster desselben Browsers --------------------------------- */
  /* Alle Fenster teilen sich die Datenbank, aber jedes hat das geöffnete
     Aufmaß für sich im Arbeitsspeicher. Speichert eines, wissen die anderen
     nichts davon - und schrieben beim nächsten eigenen Speichern ihren
     alten Stand darüber. Deshalb sagt jedes Fenster den anderen Bescheid;
     was die daraus machen, steht in abgleich.js (andereStelle). */
  var FENSTER = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var kanal = null, beiAndererStelle = null;
  try {
    if (typeof global.BroadcastChannel === 'function') {
      kanal = new global.BroadcastChannel('aufmass-tool-speicher');
      kanal.onmessage = function (e) {
        var d = e && e.data;
        if (!d || typeof d !== 'object' || d.von === FENSTER || typeof d.id !== 'string' || !beiAndererStelle) return;
        try { beiAndererStelle({ art: String(d.art || ''), id: d.id }); } catch (x) { /* nie im Weg stehen */ }
      };
    }
  } catch (e) { kanal = null; }
  function anderenSagen(art, id) {
    if (!kanal || !id) return;
    try { kanal.postMessage({ art: art, id: String(id), von: FENSTER }); } catch (e) { /* dann ohne */ }
  }

  function projektSpeichern(projekt, optionen) {
    projekt.geaendert = new Date().toISOString();
    return oeffnen().then(function (d) {
      if (!d) {
        try {
          global.localStorage.setItem(LS_PRAEFIX + 'projekt.' + projekt.id, JSON.stringify(projekt));
        } catch (e) {
          return Promise.reject(new Error('Speicher voll. Bitte Fotos reduzieren oder Projekte exportieren und löschen.'));
        }
        return projekt;
      }
      return schreiben(STORE_PROJEKTE, function (s) { return s.put(projekt); }).then(function () { return projekt; });
    }).then(function (gespeichert) {
      anderenSagen('gespeichert', gespeichert && gespeichert.id);
      if (global.Abgleich && !(optionen && optionen.vomAbgleich)) {
        try { global.Abgleich.projektGeaendert(gespeichert); } catch (e) { /* nie im Weg stehen */ }
      }
      return gespeichert;
    });
  }

  function projektLoeschen(id) {
    return oeffnen().then(function (d) {
      if (!d) { global.localStorage.removeItem(LS_PRAEFIX + 'projekt.' + id); return true; }
      return schreiben(STORE_PROJEKTE, function (s) { return s.delete(id); }).then(function () { return true; });
    }).then(function (ok) { anderenSagen('geloescht', id); return ok; });
  }

  /* --- Abgleichstände ------------------------------------------------------ */
  /* Je Projekt ein Satz: { id, version, basis, schmutzig, zuletzt, fehler }
     'basis' ist der Stand, auf dem beide Seiten zuletzt übereinstimmten.
     Ohne ihn ließe sich bei einem Konflikt nicht unterscheiden, wer was
     geändert hat - und man müsste raten. */
  function abgleichLesen(id) {
    return oeffnen().then(function (d) {
      if (!d) {
        return lsLesen(LS_PRAEFIX + 'abgleich.' + id, null);
      }
      return alsPromise(tx(STORE_ABGLEICH, 'readonly').get(id));
    }).catch(function () { return null; });
  }

  function abgleichSchreiben(satz) {
    if (!satz || !satz.id) return Promise.resolve(null);
    return oeffnen().then(function (d) {
      if (!d) {
        try { global.localStorage.setItem(LS_PRAEFIX + 'abgleich.' + satz.id, JSON.stringify(satz)); }
        catch (e) { /* Der Abgleich darf das Speichern nie blockieren */ }
        return satz;
      }
      return schreiben(STORE_ABGLEICH, function (s) { return s.put(satz); }).then(function () { return satz; });
    }).catch(function () { return satz; });
  }

  function abgleichAlle() {
    return oeffnen().then(function (d) {
      if (!d) {
        var aus = [];
        for (var i = 0; i < global.localStorage.length; i++) {
          var k = global.localStorage.key(i);
          if (k && k.indexOf(LS_PRAEFIX + 'abgleich.') === 0) {
            try { aus.push(JSON.parse(global.localStorage.getItem(k))); } catch (e) {}
          }
        }
        return aus.filter(Boolean);
      }
      return alsPromise(tx(STORE_ABGLEICH, 'readonly').getAll());
    }).catch(function () { return []; });
  }

  function abgleichLoeschen(id) {
    return oeffnen().then(function (d) {
      if (!d) { global.localStorage.removeItem(LS_PRAEFIX + 'abgleich.' + id); return true; }
      return schreiben(STORE_ABGLEICH, function (s) { return s.delete(id); }).then(function () { return true; });
    }).catch(function () { return false; });
  }

  /* --- Einstellungen (Firmenkopf, Logo, eigene Systeme) -------------------- */
  var EINSTELLUNGEN_STANDARD = {
    firma: '',
    firmaZusatz: '',
    firmaTelefon: '',
    firmaEmail: '',
    /* Adresse der im Internet erreichbaren Kundenseite (freigabe.html). Nur
       nötig, wenn das Werkzeug als lokale Datei läuft: Der lange Freigabe-Link
       führt dann dorthin statt auf eine Datei, die der Kunde nicht hat. */
    freigabeSeite: '',
    logoDataUrl: '',
    standardBearbeiter: '',
    eigeneSysteme: [],
    eigeneZylinderarten: [],
    eigeneBeschlagarten: [],
    eigeneSchlossarten: [],
    /* Pipedrive: Der Schlüssel verbleibt auf diesem Gerät und wird weder
     * exportiert noch in Projekte oder Freigabe-Links geschrieben. */
    pipedriveToken: '',
    pipedriveHost: '',
    pipedrivePipelineId: '',
    pipedrivePipelineName: '',
    pipedrivePhaseId: '',
    pipedrivePhaseName: '',
    fotoQualitaet: 0.72,
    fotoMaxKante: 1280,
    /* Stiftmodus: größere Schreibflächen für Apple Pencil und Handschrift.
     * Vor Ort die Regel, deshalb vorbelegt; im Büro abschaltbar, dort ist
     * eine kompakte Ansicht angenehmer. */
    stiftModus: true,
    /* 'dunkel' entspricht dem Erscheinungsbild der Website, 'hell' ist bei
     * Sonne auf der Baustelle besser lesbar, 'geraet' folgt dem iPad. */
    erscheinungsbild: 'dunkel',
    letztesProjekt: ''
  };

  function einstellungenLaden() {
    return oeffnen().then(function (d) {
      if (!d) {
        return lsLesen(LS_PRAEFIX + 'einstellungen', {});
      }
      return alsPromise(tx(STORE_META, 'readonly').get('einstellungen')).then(function (e) {
        return e ? e.wert : {};
      });
    }).then(function (gespeichert) {
      /* Die Listen der Vorlage werden kopiert, nie geteilt: Sonst schriebe
         „Eintrag hinzufügen“ in die Vorlage selbst, und „Zurücksetzen“
         brächte die Einträge nicht mehr weg. */
      var vorlage = einstellungenStandard();
      var out = {};
      Object.keys(vorlage).forEach(function (k) {
        out[k] = (gespeichert && gespeichert[k] !== undefined) ? gespeichert[k] : vorlage[k];
      });
      return out;
    }).catch(function () { return einstellungenStandard(); });
  }

  function einstellungenStandard() { return JSON.parse(JSON.stringify(EINSTELLUNGEN_STANDARD)); }

  function einstellungenSpeichern(werte) {
    return oeffnen().then(function (d) {
      if (!d) {
        try { global.localStorage.setItem(LS_PRAEFIX + 'einstellungen', JSON.stringify(werte)); }
        catch (e) { return Promise.reject(new Error('Die Einstellungen ließen sich nicht ablegen (Speicher voll oder gesperrt).')); }
        return werte;
      }
      return schreiben(STORE_META, function (s) { return s.put({ schluessel: 'einstellungen', wert: werte }); })
        .then(function () { return werte; });
    });
  }

  /* --- Export / Import ----------------------------------------------------- */
  function exportDaten(projekt, einstellungen, mitFotos) {
    var kopie = JSON.parse(JSON.stringify(projekt));
    if (mitFotos === false) {
      kopie.tueren.forEach(function (t) { t.fotos = []; });
    }
    return {
      typ: 'schliessanlagen-aufmass',
      version: 1,
      exportiert: new Date().toISOString(),
      /* Ausdrücklich nur diese vier Angaben: Zugangsdaten und Schlüssel
         dürfen eine Projektdatei niemals verlassen. */
      einstellungen: einstellungen ? {
        firma: einstellungen.firma, firmaZusatz: einstellungen.firmaZusatz,
        firmaTelefon: einstellungen.firmaTelefon, firmaEmail: einstellungen.firmaEmail
      } : null,
      projekt: kopie
    };
  }

  function exportDateiname(projekt) {
    var basis = (projekt.kunde || projekt.name || 'Aufmass')
      .replace(/[^\wäöüÄÖÜß \-]/g, '').trim().replace(/\s+/g, '-');
    return basis + '_Aufmass_' + (global.Model ? global.Model.heute() : '') + '.json';
  }

  /* Liest eine exportierte Datei und gibt ein migriertes Projekt zurück. */
  /* Größte Datei, die der Import überhaupt liest (Fotos eingerechnet). */
  var IMPORT_MAX = 64 * 1024 * 1024;

  /* Die Kennung des Aufmaßes ist Schlüssel im Speicher und Teil der Adresse
     beim Abgleich. Eine, die der Server nicht annimmt, wird beim Einlesen
     ersetzt - sonst ließe sich das Aufmaß nie abgleichen. */
  function eingelesen(roh) {
    var p = global.Model.migriere(roh);
    if (!global.Model.kennungSicher(p.id)) p.id = global.Model.uid('prj');
    return p;
  }

  function importParsen(text) {
    var daten;
    try { daten = JSON.parse(text); }
    catch (e) { throw new Error('Die Datei ist keine gültige JSON-Datei.'); }

    /* „Alle Projekte sichern“ schreibt mehrere Projekte in eine Datei -
       die muss sich auch wieder einlesen lassen, gerade im Ernstfall. */
    if (daten && daten.typ === 'schliessanlagen-aufmass-sicherung' && Array.isArray(daten.projekte)) {
      var projekte = daten.projekte.filter(function (x) { return x && Array.isArray(x.tueren); })
        .map(eingelesen);
      if (!projekte.length) throw new Error('Die Sicherung enthält kein Aufmaß-Projekt.');
      return { projekt: projekte[0], projekte: projekte, sicherung: true, einstellungen: null };
    }

    var projekt = null;
    if (daten && daten.typ === 'schliessanlagen-aufmass' && daten.projekt) projekt = daten.projekt;
    else if (daten && Array.isArray(daten.tueren)) projekt = daten;          /* blankes Projekt */
    else throw new Error('Die Datei enthält kein Aufmaß-Projekt.');

    var migriert = eingelesen(projekt);
    return { projekt: migriert, projekte: [migriert], sicherung: false, einstellungen: daten.einstellungen || null };
  }

  /* Vergibt neue IDs, damit ein Import ein bestehendes Projekt nicht überschreibt. */
  function projektKlonen(projekt, neuerName) {
    var kopie = JSON.parse(JSON.stringify(projekt));
    var M = global.Model;
    var idMap = Object.create(null);
    kopie.id = M.uid('prj');
    kopie.name = neuerName || (kopie.name + ' (Kopie)');
    kopie.erstellt = new Date().toISOString();
    kopie.geaendert = kopie.erstellt;

    kopie.standorte.forEach(function (k) { idMap[k.id] = M.uid('str'); });
    kopie.standorte.forEach(function (k) {
      k.id = idMap[k.id];
      if (k.parentId) k.parentId = idMap[k.parentId] || null;
    });
    var tuerMap = Object.create(null), schlMap = Object.create(null);
    kopie.tueren.forEach(function (t) {
      tuerMap[t.id] = M.uid('tur'); t.id = tuerMap[t.id];
      if (t.strukturId) t.strukturId = idMap[t.strukturId] || null;
      /* Fotos bekommen eigene Kennungen: Auf dem Server gehört ein Foto zu
         genau einem Aufmaß - sonst verschwände es mit dem Original. */
      (t.fotos || []).forEach(function (f) { if (f && f.id) f.id = M.uid('foto'); });
    });
    /* Gleichschließend verweist auf eine Tür - auf die neue Kennung umstellen */
    kopie.tueren.forEach(function (t) {
      if (t.gleichschliessendMit) t.gleichschliessendMit = tuerMap[t.gleichschliessendMit] || '';
    });
    kopie.schliessungen.forEach(function (s) { schlMap[s.id] = M.uid('sch'); s.id = schlMap[s.id]; });

    var neueMatrix = {};
    Object.keys(kopie.matrix).forEach(function (key) {
      var teile = key.split('|');
      var nt = tuerMap[teile[0]], ns = schlMap[teile[1]];
      if (nt && ns) neueMatrix[nt + '|' + ns] = kopie.matrix[key];
    });
    kopie.matrix = neueMatrix;
    return kopie;
  }

  /* --- Dateiausgabe -------------------------------------------------------
   * Zwei Wege, je nachdem wie die Anwendung ausgeliefert wird:
   *  - lokal geöffnet oder von einem Webserver: klassischer Download-Link
   *  - in einer eingebetteten Umgebung, die eigene Downloads unterbindet:
   *    die dort bereitgestellte Speicherfunktion
   * ---------------------------------------------------------------------- */
  var speicherFunktion;          // undefined = noch nicht geprüft, null = nicht vorhanden

  function ausgabeVorbereiten() {
    if (speicherFunktion !== undefined) return Promise.resolve(speicherFunktion);
    if (!global.claude || typeof global.claude.use !== 'function') {
      speicherFunktion = null;
      return Promise.resolve(null);
    }
    return global.claude.use('downloads').then(function (d) {
      speicherFunktion = (d && typeof d.save === 'function') ? d : null;
      return speicherFunktion;
    }).catch(function () { speicherFunktion = null; return null; });
  }

  /* Gibt ein Promise auf 'gespeichert' | 'abgelehnt' zurück bzw. wird
   * mit einer verständlichen Meldung abgelehnt. */
  function dateiHerunterladen(inhalt, dateiname, mimeTyp) {
    var blob = (inhalt instanceof Blob) ? inhalt
      : new Blob([inhalt], { type: mimeTyp || 'application/json' });

    return ausgabeVorbereiten().then(function (speichern) {
      if (speichern) {
        return speichern.save({ filename: dateiname, data: blob })
          .then(function () { return 'gespeichert'; })
          .catch(function (fehler) {
            var code = fehler && fehler.code;
            if (code === 'declined') return 'abgelehnt';
            if (code === 'rate_limited') {
              throw new Error('Es ist bereits eine Abfrage offen. Bitte kurz warten und erneut versuchen.');
            }
            if (code === 'too_large') {
              throw new Error('Die Datei ist zu groß. Bitte den Export ohne Fotos wählen.');
            }
            throw new Error('Speichern nicht möglich (' + (code || 'unbekannt') + ').');
          });
      }
      /* Klassischer Weg */
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = dateiname; a.rel = 'noopener';
      document.body.appendChild(a); a.click();
      setTimeout(function () {
        if (a.parentNode) a.parentNode.removeChild(a);
        URL.revokeObjectURL(url);
      }, 4000);
      return 'gespeichert';
    });
  }

  /* --- Fotos: verkleinern und als JPEG ablegen ----------------------------
   * Der PDF-Writer bettet JPEG direkt ein, deshalb wird hier immer nach
   * JPEG konvertiert - unabhängig davon, was die Kamera liefert (auch HEIC,
   * sofern der Browser es dekodieren kann).
   * ---------------------------------------------------------------------- */
  function fotoVerarbeiten(datei, maxKante, qualitaet) {
    maxKante = maxKante || 1280;
    qualitaet = qualitaet || 0.72;
    return new Promise(function (resolve, reject) {
      if (!datei) return reject(new Error('Keine Datei übergeben.'));
      if (datei.size > 40 * 1024 * 1024) return reject(new Error('Die Bilddatei ist zu groß (über 40 MB).'));
      var leser = new FileReader();
      leser.onerror = function () { reject(new Error('Die Datei konnte nicht gelesen werden.')); };
      leser.onload = function () {
        var bild = new Image();
        bild.onerror = function () {
          reject(new Error('Das Bildformat wird von diesem Browser nicht unterstützt. Bitte als JPEG aufnehmen.'));
        };
        bild.onload = function () {
          var b = bild.naturalWidth, h = bild.naturalHeight;
          if (!b || !h) return reject(new Error('Das Bild hat keine lesbaren Abmessungen.'));
          var faktor = Math.min(1, maxKante / Math.max(b, h));
          var zb = Math.max(1, Math.round(b * faktor)), zh = Math.max(1, Math.round(h * faktor));
          var c = document.createElement('canvas');
          c.width = zb; c.height = zh;
          var g = c.getContext('2d');
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, zb, zh);   /* Transparenz -> weiß */
          g.drawImage(bild, 0, 0, zb, zh);
          var dataUrl;
          try { dataUrl = c.toDataURL('image/jpeg', qualitaet); }
          catch (e) { return reject(new Error('Das Bild konnte nicht umgewandelt werden.')); }
          resolve({
            id: global.Model.uid('foto'),
            dataUrl: dataUrl,
            breite: zb, hoehe: zh,
            groesse: Math.round(dataUrl.length * 0.75),
            beschriftung: '',
            erstellt: new Date().toISOString()
          });
        };
        bild.src = leser.result;
      };
      leser.readAsDataURL(datei);
    });
  }

  /* --- Speicherbedarf abschätzen ------------------------------------------- */
  function speicherInfo() {
    if (navigator.storage && navigator.storage.estimate) {
      return navigator.storage.estimate().then(function (e) {
        return { benutzt: e.usage || 0, verfuegbar: e.quota || 0, unterstuetzt: true };
      }).catch(function () { return { unterstuetzt: false }; });
    }
    return Promise.resolve({ unterstuetzt: false });
  }

  function projektGroesse(projekt) {
    try { return JSON.stringify(projekt).length; } catch (e) { return 0; }
  }

  global.Store = {
    IMPORT_MAX: IMPORT_MAX,
    oeffnen: oeffnen,
    alleProjekte: alleProjekte,
    projektLaden: projektLaden,
    projektSpeichern: projektSpeichern,
    projektLoeschen: projektLoeschen,
    abgleichLesen: abgleichLesen,
    abgleichSchreiben: abgleichSchreiben,
    abgleichAlle: abgleichAlle,
    abgleichLoeschen: abgleichLoeschen,
    einstellungenLaden: einstellungenLaden,
    einstellungenSpeichern: einstellungenSpeichern,
    EINSTELLUNGEN_STANDARD: EINSTELLUNGEN_STANDARD,
    einstellungenStandard: einstellungenStandard,
    exportDaten: exportDaten,
    exportDateiname: exportDateiname,
    importParsen: importParsen,
    projektKlonen: projektKlonen,
    dateiHerunterladen: dateiHerunterladen,
    ausgabeVorbereiten: ausgabeVorbereiten,
    fotoVerarbeiten: fotoVerarbeiten,
    speicherInfo: speicherInfo,
    projektGroesse: projektGroesse,
    nutztFallback: function () { return nutztFallback; },
    /* Ein anderes Fenster hat ein Aufmaß gespeichert oder gelöscht */
    beiAndererStelle: function (fn) { beiAndererStelle = (typeof fn === 'function') ? fn : null; }
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = global.Store; }
})(typeof window !== 'undefined' ? window : globalThis);
