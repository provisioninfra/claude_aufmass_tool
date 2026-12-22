/**
 * drive.js — Aufmaß-Dateien aus Google Drive öffnen, Drive-Ordner verknüpfen.
 *
 * Für jedes neue Kundenprojekt legt das Büro eine Grunddatei „….aufmass“
 * in den Projektordner in Google Drive (siehe server/…/grunddateien.php).
 * Sie enthält die Stammdaten und die Kennung des künftigen Aufmaßes. Hier
 * wird daraus ein Aufmaß - aber erst, wenn jemand die Datei öffnet und
 * bestätigt:
 *
 *   - per Doppelklick auf einem Rechner, auf dem das Werkzeug installiert ist,
 *   - über den Link in der Datei (…#aufmass=<Kennung>),
 *   - über „Projekt importieren“,
 *   - oder aus der Liste „Vorbereitete Aufmaße“ in der Projektübersicht.
 *
 * Alle vier Wege enden an derselben Stelle (oeffnen): Liegt das Aufmaß
 * schon auf diesem Gerät, wird es geöffnet. Liegt es auf dem Server, wird
 * es geholt. Sonst kommt die Rückfrage „Als neues Aufmaß anlegen?“.
 *
 * Weil die Kennung in der Datei steht, entsteht auch dann nur EIN Aufmaß,
 * wenn zwei Geräte dieselbe Datei öffnen - das zweite gleicht mit dem
 * ersten ab.
 *
 * Nur in der Fassung mit Abgleich vorhanden.
 */
(function (global) {
  'use strict';

  var A = global.AppKern, M = global.Model, Store = global.Store, Abgleich = global.Abgleich;
  var el = A.el, Zustand = A.Zustand;

  var KENNUNG = /^[A-Za-z0-9_-]{1,64}$/;
  var DRIVE_LINK = /^https:\/\/drive\.google\.com\//;

  var wartend = [];          /* Aufträge, die noch nicht an der Reihe waren */
  var bereit = false;        /* erst wenn feststeht, ob dieses Gerät angemeldet ist */
  var beschaeftigt = false;
  var laeufer = null;

  function zeichnen() { if (global.App && global.App.zeichnen) { global.App.zeichnen(); } }
  function text(w, laenge) { return typeof w === 'string' ? w.slice(0, laenge || 300) : ''; }
  function fehlerText(f, sonst) {
    if (f && !f.status && !f.nichtGespeichert) { return 'Keine Verbindung zum Server. Bitte später erneut versuchen.'; }
    return (f && f.message) || sonst;
  }
  function datum(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) { return ''; }
    try { return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }

  /* ---------------------------------------------------------------- */
  /* Eine Datei lesen                                                  */
  /* ---------------------------------------------------------------- */

  /**
   * Liest den Text einer Aufmaß-Datei aus Drive. Gibt einen Auftrag für
   * oeffnen() zurück - oder null, wenn es eine gewöhnliche Projektdatei
   * ohne die Angaben einer Drive-Datei ist (die geht den Weg des Imports).
   * Wirft bei einer Datei, die keine Aufmaß-Datei ist.
   */
  function dateiLesen(inhalt) {
    var roh;
    try { roh = JSON.parse(inhalt); }
    catch (e) { throw new Error('Die Datei ist keine gültige Aufmaß-Datei.'); }
    if (!roh || roh.typ !== 'schliessanlagen-aufmass' || !roh.projekt || typeof roh.projekt !== 'object' || Array.isArray(roh.projekt)) {
      if (roh && (roh.typ === 'schliessanlagen-aufmass-sicherung' || Array.isArray(roh.tueren))) { return null; }
      throw new Error('Die Datei enthält kein Aufmaß.');
    }
    var d = roh.datei;
    if (!d || typeof d !== 'object' || Array.isArray(d)) { return null; }
    var id = typeof roh.projekt.id === 'string' ? roh.projekt.id : '';
    if (!KENNUNG.test(id)) { throw new Error('Die Aufmaß-Datei nennt keine gültige Kennung.'); }
    if (typeof d.projektId === 'string' && d.projektId !== id) {
      throw new Error('Die Aufmaß-Datei ist in sich widersprüchlich und wird nicht geöffnet.');
    }
    var projekt = M.migriere(roh.projekt);
    projekt.id = id;
    return {
      id: id,
      projekt: projekt,
      art: d.art === 'grunddatei' ? 'grunddatei' : 'stand',
      kennung: text(d.kennung, 100),
      stand: typeof d.stand === 'number' && isFinite(d.stand) ? d.stand : 0,
      geaendertAm: text(d.geaendertAm, 40)
    };
  }

  function dateiAnnehmen(datei) {
    if (!datei) { return; }
    if (datei.size > Store.IMPORT_MAX) {
      A.toast('Die Datei ist zu groß für eine Aufmaß-Datei.', 'fehler');
      return;
    }
    var lesen = typeof datei.text === 'function'
      ? datei.text()
      : new Promise(function (resolve, reject) {
          var leser = new FileReader();
          leser.onerror = function () { reject(new Error('Die Datei konnte nicht gelesen werden.')); };
          leser.onload = function () { resolve(String(leser.result)); };
          leser.readAsText(datei);
        });
    lesen.then(function (inhalt) {
      var auftrag = dateiLesen(inhalt);
      if (auftrag) { oeffnen(auftrag); return; }
      /* Eine gewöhnliche Projektdatei oder Sicherung: Dafür gibt es den Import
         mit seinen Rückfragen (überschreiben, Kopie, nur Gliederung). */
      A.toast('Das ist eine exportierte Projektdatei. Bitte über „Projekt importieren“ einlesen.', 'warn');
    }).catch(function (f) {
      A.toast((f && f.message) || 'Die Datei konnte nicht gelesen werden.', 'fehler');
    });
  }

  /* ---------------------------------------------------------------- */
  /* Warteschlange                                                     */
  /* ---------------------------------------------------------------- */

  /** Nimmt einen Auftrag an: { id, projekt?, art?, kennung?, stand?, geaendertAm? }. */
  function oeffnen(auftrag) {
    if (!auftrag || !KENNUNG.test(String(auftrag.id || ''))) { return; }
    /* Derselbe Auftrag doppelt (Datei UND Link beim selben Start): einmal genügt. */
    for (var i = 0; i < wartend.length; i++) {
      if (wartend[i].id === auftrag.id) {
        if (auftrag.projekt && !wartend[i].projekt) { wartend[i] = auftrag; }
        return;
      }
    }
    wartend.push(auftrag);
    if (bereit && global.AbgleichUI && global.AbgleichUI.brauchtAnmeldung()) {
      A.toast('Nach der Anmeldung wird das Aufmaß geöffnet.', 'ok');
    }
    anstossen();
  }

  function anstossen() {
    if (!laeufer) { laeufer = setInterval(schritt, 400); }
    schritt();
  }

  function schritt() {
    if (!wartend.length) {
      if (laeufer) { clearInterval(laeufer); laeufer = null; }
      return;
    }
    if (!bereit || beschaeftigt) { return; }
    /* Auf der Anmeldeseite warten: Danach steht fest, ob der Server gefragt werden kann. */
    if (global.AbgleichUI && global.AbgleichUI.brauchtAnmeldung()) { return; }
    /* Kein Dialog über einem Dialog - eine laufende Eingabe geht vor. */
    if (document.querySelector('.dialog-hinter')) { return; }
    var auftrag = wartend.shift();
    beschaeftigt = true;
    Promise.resolve().then(function () { return verarbeiten(auftrag); })
      .catch(function (f) { A.toast(fehlerText(f, 'Das Aufmaß ließ sich nicht öffnen.'), 'fehler'); })
      .then(function () { beschaeftigt = false; });
  }

  /* ---------------------------------------------------------------- */
  /* Der Ablauf                                                        */
  /* ---------------------------------------------------------------- */

  function verarbeiten(a) {
    return Store.projektLaden(a.id).then(function (lokal) {
      if (lokal) {
        return projektZeigen(lokal, 'Dieses Aufmaß liegt schon auf diesem Gerät.');
      }
      var z = Abgleich.zustand();
      if (!z.angemeldet) {
        if (a.projekt) { return fragen(a, ''); }
        A.toast('Zum Öffnen dieses Aufmaßes bitte zuerst anmelden.', 'fehler');
        return;
      }
      return Abgleich.grunddateiHolen(a.id).then(function (r) {
        if (r && r.aufmass === 'da') { return vomServerHolen(a); }
        if (r && r.aufmass === 'geloescht') {
          return hinweisDialog('Aufmaß gelöscht',
            'Dieses Aufmaß wurde im Werkzeug gelöscht. Es wird deshalb nicht wieder angelegt.');
        }
        if (r && r.projekt && typeof r.projekt === 'object') {
          /* Der Server hat den frischesten Stand der Grunddatei - eine Datei
             aus Drive kann einen Abgleich der Büro-Routine älter sein. */
          var frisch = M.migriere(r.projekt);
          frisch.id = a.id;
          return fragen({ id: a.id, projekt: frisch, art: 'grunddatei',
            kennung: (r.eintrag && text(r.eintrag.kennung, 100)) || a.kennung || '' }, '');
        }
        if (a.projekt) {
          return fragen(a, r && r.eintrag && r.eintrag.status === 'verworfen'
            ? 'Diese Grunddatei wurde im Werkzeug bereits verworfen.' : '');
        }
        A.toast('Zu diesem Link gibt es kein vorbereitetes Aufmaß mehr.', 'fehler');
      }, function (f) {
        if (f && f.status === 404) {
          if (a.projekt) { return fragen(a, ''); }
          A.toast('Zu diesem Link gibt es kein Aufmaß.', 'fehler');
          return;
        }
        if (a.projekt) {
          return fragen(a, 'Der Server ist gerade nicht erreichbar. Das Aufmaß wird aus der Datei angelegt und beim nächsten Abgleich zusammengeführt.');
        }
        throw f;
      });
    });
  }

  /* Das Aufmaß gibt es schon auf dem Server: holen statt neu anlegen. */
  function vomServerHolen(a) {
    return Abgleich.projektHolen(a.id)
      .then(function () { return Store.projektLaden(a.id); })
      .then(function (p) {
        if (!p) {
          A.toast('Das Aufmaß liegt auf dem Server, ließ sich aber gerade nicht laden. Bitte den Abgleich abwarten und erneut öffnen.', 'fehler');
          return;
        }
        return projektZeigen(p, 'Dieses Aufmaß gibt es bereits. Es wurde vom Server geholt.');
      });
  }

  function projektZeigen(gespeichert, meldung) {
    if (Zustand.projekt && Zustand.projekt.id === gespeichert.id) {
      A.toast('Dieses Aufmaß ist bereits geöffnet.', 'ok');
      return Promise.resolve();
    }
    return (Zustand.projekt ? A.projektSchliessen() : Promise.resolve()).then(function () {
      var geladen = M.migriere(gespeichert);
      geladen.id = gespeichert.id;
      A.projektOeffnenIntern(geladen, geladen.tueren.length ? 'tueren' : 'stammdaten');
      zeichnen();
      A.toast(meldung, 'ok');
    });
  }

  function hinweisDialog(titel, inhalt) {
    return new Promise(function (resolve) {
      A.dialogOeffnen({
        titel: titel, klein: true,
        inhalt: el('p', { text: inhalt, style: { margin: '0', fontSize: '14.5px', lineHeight: '1.5' } }),
        knoepfe: [{ fuellen: true }, { text: 'Schließen', klasse: 'haupt' }],
        beimSchliessen: function () { resolve(); }
      });
    });
  }

  /** Die Angaben eines Aufmaßes als kleine Liste. */
  function angabenListe(p, kennung) {
    var zeilen = [
      ['Kunde', p.kunde],
      ['Objekt', p.objekt],
      ['Anschrift', [p.strasse, [p.plz, p.ort].filter(Boolean).join(' ')].filter(Boolean).join(', ')],
      ['Ansprechpartner', p.ansprechpartner],
      ['Telefon', p.telefon],
      ['E-Mail', p.email],
      ['Kunden-Nr.', p.kundenNr],
      ['Projekt-Nr.', kennung || p.anlagenNr],
      ['Pipedrive', p.pipedrive && p.pipedrive.dealId
        ? ('Deal ' + p.pipedrive.dealId + (p.pipedrive.dealTitel ? ' · ' + p.pipedrive.dealTitel : '')) : '']
    ].filter(function (z) { return z[1] !== undefined && z[1] !== null && String(z[1]).trim() !== ''; });
    var liste = el('dl', { class: 'grund-daten' });
    zeilen.forEach(function (z) {
      liste.appendChild(el('dt', { text: z[0] }));
      liste.appendChild(el('dd', { text: String(z[1]) }));
    });
    return liste;
  }

  /** Die Rückfrage. Legt nur nach ausdrücklicher Bestätigung an. */
  function fragen(a, zusatz) {
    var p = a.projekt;
    var grund = a.art === 'grunddatei';
    var einleitung = grund
      ? 'Für dieses Kundenprojekt liegen die Stammdaten bereit. Soll daraus auf diesem Gerät ein neues Aufmaß angelegt werden?'
      : ('Diese Datei enthält den Stand eines Aufmaßes' + (datum(a.geaendertAm) ? ' vom ' + datum(a.geaendertAm) : '')
          + ' mit ' + p.tueren.length + (p.tueren.length === 1 ? ' Tür' : ' Türen')
          + '. Auf diesem Gerät liegt es noch nicht. Soll es angelegt werden?');
    return new Promise(function (resolve) {
      A.dialogOeffnen({
        titel: grund ? 'Als neues Aufmaß anlegen?' : 'Aufmaß aus der Datei anlegen?',
        klein: true,
        inhalt: el('div', { class: 'grund-frage' }, [
          el('p', { style: { marginTop: '0' }, text: einleitung }),
          angabenListe(p, a.kennung),
          zusatz ? el('div', { class: 'meldung warn', text: zusatz }) : null,
          grund ? el('p', { class: 'zart', text: 'Die Angaben werden übernommen und lassen sich danach wie gewohnt ändern.' }) : null
        ]),
        knoepfe: [
          { text: 'Abbrechen', wert: false },
          { fuellen: true },
          { text: grund ? 'Als neues Aufmaß anlegen' : 'Aufmaß anlegen', klasse: 'haupt', wert: true }
        ],
        beimSchliessen: function (w) { resolve(w === true); }
      });
    }).then(function (ja) {
      if (!ja) { return; }
      return anlegen(a);
    });
  }

  function anlegen(a) {
    var p = M.migriere(a.projekt);
    p.id = a.id;
    if (!p.name || p.name === 'Neues Aufmaß') { p.name = p.kunde || p.objekt || 'Neues Aufmaß'; }
    if (!p.bearbeiter && Zustand.einstellungen && Zustand.einstellungen.standardBearbeiter) {
      p.bearbeiter = Zustand.einstellungen.standardBearbeiter;
    }
    return (Zustand.projekt ? A.projektSchliessen() : Promise.resolve())
      .then(function () {
        /* Zwischen Rückfrage und Bestätigung kann der Abgleich das Aufmaß
           gebracht haben (ein zweites Gerät war schneller): dann dieses öffnen. */
        return Store.projektLaden(a.id);
      })
      .then(function (inzwischen) {
        if (inzwischen) { return projektZeigen(inzwischen, 'Dieses Aufmaß wurde inzwischen von einem anderen Gerät angelegt.'); }
        return Store.projektSpeichern(p).then(function () {
          A.projektOeffnenIntern(p, a.art === 'grunddatei' || !p.tueren.length ? 'stammdaten' : 'tueren');
          Abgleich.grunddateiErledigt(a.id);
          zeichnen();
          A.toast(a.art === 'grunddatei'
            ? 'Aufmaß angelegt. Die Kundendaten sind übernommen.'
            : 'Aufmaß aus der Datei angelegt: ' + p.tueren.length + (p.tueren.length === 1 ? ' Tür.' : ' Türen.'), 'ok');
          if (Abgleich.zustand().angemeldet) { Abgleich.jetzt(); }
        });
      })
      .catch(function (f) {
        A.toast(f && f.nichtGespeichert
          ? 'Das geöffnete Aufmaß ließ sich nicht sichern. Deshalb wurde kein neues angelegt.'
          : ((f && f.message) || 'Das Aufmaß ließ sich nicht anlegen.'), 'fehler');
        zeichnen();
      });
  }

  /* ---------------------------------------------------------------- */
  /* Vorbereitete Aufmaße in der Projektübersicht                      */
  /* ---------------------------------------------------------------- */

  function vorbereiteteFuellen(bereich) {
    var z = Abgleich.zustand();
    var liste = (z.angemeldet && Array.isArray(z.grunddateien)) ? z.grunddateien : [];
    var zeichen = liste.map(function (g) { return g.projektId + '|' + (g.kunde || '') + '|' + (g.objekt || '') + '|' + (g.kennung || ''); }).join('\n');
    if (bereich.getAttribute('data-stand') === zeichen && bereich.getAttribute('data-gefuellt') === '1') { return; }
    bereich.setAttribute('data-stand', zeichen);
    bereich.setAttribute('data-gefuellt', '1');
    if (!liste.length) { A.leeren(bereich); return; }
    /* Was auf diesem Gerät schon angelegt, aber noch nicht abgeglichen ist, steht hier nicht mehr. */
    Promise.all(liste.map(function (g) { return Store.projektLaden(g.projektId).catch(function () { return null; }); }))
      .then(function (lokale) {
        if (bereich.getAttribute('data-stand') !== zeichen) { return; }   /* inzwischen überholt */
        var offen = liste.filter(function (g, i) { return !lokale[i]; });
        A.leeren(bereich);
        if (!offen.length) { return; }
        var karte = el('div', { class: 'karte vorbereitet' });
        karte.appendChild(el('h2', { style: { marginTop: '0' }, text: 'Vorbereitete Aufmaße' }));
        karte.appendChild(el('p', { class: 'hinweis', text:
          'Für diese Kundenprojekte hat das Büro die Stammdaten schon eingetragen. „Anlegen“ macht daraus ein Aufmaß auf diesem Gerät.' }));
        offen.forEach(function (g) {
          var zeile2 = [g.objekt, [g.plz, g.ort].filter(Boolean).join(' '), g.kennung ? 'Projekt ' + g.kennung : '']
            .filter(Boolean).join('  ·  ');
          karte.appendChild(el('div', { class: 'vorbereitet-zeile' }, [
            el('div', { class: 'fuellen' }, [
              el('div', { class: 'titel', text: g.kunde || g.objekt || 'Ohne Namen' }),
              zeile2 ? el('div', { class: 'zart', text: zeile2 }) : null
            ]),
            el('button', { class: 'haupt klein', text: 'Anlegen',
              onclick: function () { oeffnen({ id: g.projektId }); } }),
            el('button', { class: 'klein', text: 'Verwerfen',
              onclick: function () { verwerfen(g); } })
          ]));
        });
        bereich.appendChild(karte);
      });
  }

  /** Für ansichtProjekte: ein Bereich, der sich bei jedem Abgleich selbst nachführt. */
  function vorbereiteteBereich() {
    var bereich = el('div', { class: 'vorbereitet-bereich' });
    vorbereiteteFuellen(bereich);
    return bereich;
  }

  /** Von der Abgleich-Oberfläche gerufen, wenn sich der Stand geändert hat. */
  function aktualisieren() {
    var bereich = document.querySelector('.vorbereitet-bereich');
    if (bereich) { vorbereiteteFuellen(bereich); }
  }

  function verwerfen(g) {
    A.bestaetigen('Vorbereitetes Aufmaß verwerfen?',
      '„' + (g.kunde || g.objekt || 'Ohne Namen') + '“' + (g.kennung ? ' (Projekt ' + g.kennung + ')' : '')
      + ' verschwindet auf allen Geräten aus dieser Liste. Ein Aufmaß wird nicht angelegt.', 'Verwerfen')
      .then(function (ja) {
        if (!ja) { return; }
        return Abgleich.grunddateiVerwerfen(g.projektId).then(function () {
          A.toast('Verworfen.', 'ok');
          aktualisieren();
        });
      })
      .catch(function (f) { A.toast(fehlerText(f, 'Das Verwerfen ist gescheitert.'), 'fehler'); });
  }

  /* ---------------------------------------------------------------- */
  /* Stammdaten: Ablage in Google Drive                                */
  /* ---------------------------------------------------------------- */

  function driveLink(adresse, beschriftung) {
    if (!DRIVE_LINK.test(adresse || '')) { return el('span', { text: beschriftung }); }
    return el('a', { href: adresse, target: '_blank', rel: 'noopener noreferrer', text: beschriftung + ' ↗' });
  }

  function ablageKarte(projekt) {
    var z = Abgleich.zustand();
    if (!z.angemeldet || !z.drive) { return null; }

    var karte = el('div', { class: 'karte drive-ablage' });
    karte.appendChild(el('h2', { style: { marginTop: '0' }, text: 'Ablage in Google Drive' }));
    var bereich = el('div');
    karte.appendChild(bereich);

    function laden() {
      A.leeren(bereich);
      bereich.appendChild(el('p', { class: 'zart', text: 'Wird geladen …' }));
      Abgleich.driveLesen(projekt.id).then(zeigen).catch(function () {
        A.leeren(bereich);
        bereich.appendChild(el('p', { class: 'zart', text: 'Der Stand der Ablage ist gerade nicht abrufbar.' }));
      });
    }

    function eingabeZeile(knopfText) {
      var eingabe = el('input', { type: 'url', placeholder: 'https://drive.google.com/drive/folders/…',
        autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Link des Ordners in Google Drive' });
      var knopf = el('button', { class: 'haupt', text: knopfText, onclick: function () {
        var wert = eingabe.value.trim();
        if (!wert) { A.toast('Bitte den Link des Ordners aus Google Drive einfügen.', 'fehler'); eingabe.focus(); return; }
        knopf.disabled = true;
        Abgleich.driveVerknuepfen(projekt.id, wert).then(function (s) {
          A.toast(s && s.fehler ? 'Verknüpft. Die Datei ließ sich aber noch nicht ablegen.' : 'Verknüpft. Die Datei liegt im Ordner.', s && s.fehler ? 'warn' : 'ok');
          zeigen(s);
        }).catch(function (f) {
          knopf.disabled = false;
          A.toast(fehlerText(f, 'Der Ordner ließ sich nicht verknüpfen.'), 'fehler');
        });
      } });
      eingabe.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); knopf.click(); } });
      return el('div', { class: 'drive-eingabe' }, [eingabe, knopf]);
    }

    function zeigen(s) {
      A.leeren(bereich);
      if (!s || !s.abgeglichen) {
        bereich.appendChild(el('p', { class: 'hinweis', text:
          'Dieses Aufmaß ist noch nicht abgeglichen. Sobald es auf dem Server liegt, lässt sich hier ein Ordner in Google Drive verknüpfen.' }));
        return;
      }
      if (!s.verknuepft) {
        bereich.appendChild(el('p', { class: 'hinweis', text:
          'Mit einem verknüpften Ordner legt der Server bei jedem Abgleich den aktuellen Stand dieses Aufmaßes als Datei dort ab – immer in dieselbe Datei. '
          + 'Dazu in Google Drive den Projektordner öffnen (zum Beispiel „01_Aufmass_Planung“) und die Adresse aus der Adresszeile hier einfügen.' }));
        bereich.appendChild(eingabeZeile('Verknüpfen'));
        return;
      }
      var liste = el('dl', { class: 'grund-daten' });
      liste.appendChild(el('dt', { text: 'Ordner' }));
      liste.appendChild(el('dd', {}, s.ordner
        ? driveLink(s.ordner.link, s.ordner.name || 'Ordner')
        : el('span', { text: 'wird noch gesucht: ' + (s.ordnerAngabe || '') })));
      liste.appendChild(el('dt', { text: 'Datei' }));
      liste.appendChild(el('dd', {}, s.datei
        ? driveLink(s.datei.link, s.datei.name || 'Aufmaß-Datei')
        : el('span', { text: 'noch nicht abgelegt' })));
      liste.appendChild(el('dt', { text: 'Zuletzt abgelegt' }));
      liste.appendChild(el('dd', { text: s.standAm
        ? (datum(s.standAm) + (s.standVersion ? '  ·  Stand ' + s.standVersion : '  ·  Grunddatei')
            + (s.wartet ? (s.fehler ? '  ·  der neue Stand steht noch aus' : '  ·  der neue Stand folgt gleich') : ''))
        : (s.fehler ? 'noch nie  ·  der Server versucht es von selbst erneut' : (s.wartet ? 'wird gleich abgelegt' : 'noch nie')) }));
      bereich.appendChild(liste);
      if (s.fehler) {
        bereich.appendChild(el('div', { class: 'meldung warn', text: 'Zuletzt nicht abgelegt: ' + s.fehler }));
      }
      var wechsel = el('div', { class: 'versteckt' }, [
        el('p', { class: 'hinweis', text: 'Im neuen Ordner entsteht eine neue Datei. Die bisherige bleibt im alten Ordner liegen.' }),
        eingabeZeile('Ordner wechseln')
      ]);
      bereich.appendChild(el('div', { class: 'knopfleiste', style: { marginTop: '10px' } }, [
        el('button', { class: 'klein', text: 'Jetzt ablegen', onclick: function (e) {
          var knopf = e.currentTarget;
          knopf.disabled = true;
          Abgleich.driveAblegen(projekt.id).then(function (neu) {
            A.toast(neu && neu.fehler ? 'Die Datei ließ sich nicht ablegen.' : 'Der aktuelle Stand liegt in Google Drive.', neu && neu.fehler ? 'fehler' : 'ok');
            zeigen(neu);
          }).catch(function (f) {
            knopf.disabled = false;
            A.toast(fehlerText(f, 'Die Datei ließ sich nicht ablegen.'), 'fehler');
          });
        } }),
        el('button', { class: 'klein', text: 'Anderen Ordner wählen', onclick: function () { wechsel.classList.toggle('versteckt'); } }),
        el('button', { class: 'klein gefahr', text: 'Verknüpfung lösen', onclick: function () {
          A.bestaetigen('Verknüpfung lösen?',
            'Der Stand dieses Aufmaßes wird dann nicht mehr in Google Drive abgelegt. Die vorhandene Datei bleibt dort liegen.', 'Lösen')
            .then(function (ja) {
              if (!ja) { return; }
              return Abgleich.driveLoesen(projekt.id).then(function (neu) { A.toast('Verknüpfung gelöst.', 'ok'); zeigen(neu); });
            })
            .catch(function (f) { A.toast(fehlerText(f, 'Die Verknüpfung ließ sich nicht lösen.'), 'fehler'); });
        } })
      ]));
      bereich.appendChild(wechsel);
    }

    laden();
    return karte;
  }

  /* ---------------------------------------------------------------- */
  /* Einstiege: Link, Doppelklick auf die Datei                        */
  /* ---------------------------------------------------------------- */

  /** Liest „#aufmass=<Kennung>“ aus einer Adresse. '' wenn nicht vorhanden. */
  function kennungAusAdresse(adresse) {
    var t = /#aufmass=([A-Za-z0-9_-]{1,64})$/.exec(String(adresse || ''));
    return t ? t[1] : '';
  }

  function linkPruefen() {
    var id = kennungAusAdresse(global.location.hash);
    if (!id) { return; }
    /* Der Anhang hat seinen Zweck erfüllt: Bei einem Neuladen soll die Frage nicht wiederkommen. */
    try { global.history.replaceState(null, '', global.location.pathname + global.location.search); } catch (e) { /* egal */ }
    oeffnen({ id: id });
  }

  /* Ist das Werkzeug installiert, übergibt der Rechner beim Doppelklick auf
     eine .aufmass-Datei die Datei an diese Stelle (siehe manifest.webmanifest). */
  if (global.launchQueue && typeof global.launchQueue.setConsumer === 'function') {
    global.launchQueue.setConsumer(function (start) {
      if (start && start.files && start.files.length) {
        if (start.files.length > 1) { A.toast('Es wird nur die erste der gewählten Dateien geöffnet.', 'warn'); }
        Promise.resolve(start.files[0].getFile()).then(dateiAnnehmen)
          .catch(function () { A.toast('Die Datei konnte nicht gelesen werden.', 'fehler'); });
        return;
      }
      /* Läuft das Werkzeug schon, kommt ein angeklickter Link hier an statt als neues Fenster. */
      var id = start && start.targetURL ? kennungAusAdresse(start.targetURL) : '';
      if (id) { oeffnen({ id: id }); }
    });
  }
  global.addEventListener('hashchange', linkPruefen);
  linkPruefen();

  /** Von main.js gerufen, sobald feststeht, ob dieses Gerät angemeldet ist. */
  function starten() {
    bereit = true;
    if (wartend.length) { anstossen(); }
  }

  global.DriveUI = {
    starten: starten,
    oeffnen: oeffnen,
    dateiLesen: dateiLesen,
    dateiAnnehmen: dateiAnnehmen,
    vorbereiteteBereich: vorbereiteteBereich,
    aktualisieren: aktualisieren,
    ablageKarte: ablageKarte,
    kennungAusAdresse: kennungAusAdresse
  };
})(window);
