/* =============================================================================
 * views-europlan.js — Der Schließplan in der Schreibweise der Hersteller
 *
 * Zweite Sicht auf denselben Plan (Modell in europlan.js): Zeilen sind
 * Zylinder mit Zyl.Nr., Stückzahl, ESL und Type, Spalten die übergeordneten
 * Schlüssel (X) und die Gruppen (I/Z/M). Jede Änderung hier schreibt in den
 * Kreuzschließplan - beide Ansichten zeigen immer denselben Stand.
 * ========================================================================== */
(function (global) {
  'use strict';
  var A = global.AppKern, K = global.Katalog, M = global.Model, Store = global.Store;
  var el = A.el, Zustand = A.Zustand;

  function E() { return global.Europlan; }

  var ZEICHEN_KLASSE = { X: 'euro-x', I: 'euro-i', Z: 'euro-z', M: 'euro-m', O: 'euro-o' };

  function merken(beschreibung) { A.schrittMerken(beschreibung); }
  function fertig() { A.alsGeaendertMarkieren(); A.speichern(); }

  /* --- kleine Dialoge ------------------------------------------------------ */
  function zahlDialog(titel, text, wert, optionen, beiWert) {
    optionen = optionen || {};
    var o = { wert: wert === null || wert === undefined ? '' : wert };
    var inhalt = el('div', {}, [
      text ? el('p', { class: 'hinweis', text: text }) : null,
      A.zahlFeld(o, 'wert', optionen.beschriftung || 'Anzahl', { min: optionen.min || 0, max: optionen.max || 999, vorgabe: optionen.vorgabe })
    ]);
    var dlg = A.dialogOeffnen({ titel: titel, inhalt: inhalt, klein: true, knoepfe: [
      optionen.leerText ? { text: optionen.leerText, aktion: function (schliessen) { beiWert(null); schliessen(); return false; } } : null,
      { fuellen: true }, { text: 'Abbrechen' },
      { text: 'Übernehmen', klasse: 'haupt', aktion: function (schliessen) {
        var n = parseInt(o.wert, 10);
        if (!isFinite(n)) { A.toast('Bitte eine Zahl eintragen.', 'fehler'); return false; }
        beiWert(n); schliessen(); return false;
      } }
    ].filter(Boolean) });
    setTimeout(function () { var f = dlg.kasten.querySelector('input'); if (f) { f.focus(); f.select(); } }, 60);
  }

  function textDialog(titel, text, wert, beschriftung, beiWert) {
    var o = { wert: wert || '' };
    var inhalt = el('div', {}, [ text ? el('p', { class: 'hinweis', text: text }) : null, A.textFeld(o, 'wert', beschriftung || 'Text') ]);
    var dlg = A.dialogOeffnen({ titel: titel, inhalt: inhalt, klein: true, knoepfe: [
      { fuellen: true }, { text: 'Abbrechen' },
      { text: 'Übernehmen', klasse: 'haupt', aktion: function (schliessen) { beiWert(String(o.wert || '').trim()); schliessen(); return false; } }
    ] });
    setTimeout(function () { var f = dlg.kasten.querySelector('input'); if (f) { f.focus(); f.select(); } }, 60);
  }

  /* Auswahl aus wenigen Möglichkeiten - große Knöpfe, für den Finger */
  function wahlDialog(titel, text, moeglichkeiten, beiWahl) {
    var liste = el('div', { class: 'wahl-liste' });
    moeglichkeiten.forEach(function (m) {
      liste.appendChild(el('button', { type: 'button', class: 'wahl' + (m.aktiv ? ' aktiv' : '') + (m.klasse ? ' ' + m.klasse : ''), onclick: function () { dlg.schliessen(); beiWahl(m.wert, m); } }, [
        el('b', { text: m.zeichen === '' ? '·' : (m.zeichen !== undefined ? m.zeichen : m.text) }),
        el('span', { text: m.zeichen !== undefined ? m.text : (m.untertitel || '') })
      ]));
    });
    var dlg = A.dialogOeffnen({ titel: titel, inhalt: el('div', {}, [ text ? el('p', { class: 'hinweis', text: text }) : null, liste ]), klein: true, knoepfe: [{ fuellen: true }, { text: 'Abbrechen' }] });
    return dlg;
  }

  /* Inhaber des Eigenschlüssels anlegen: Name, Stückzahl, Art des Mediums */
  function inhaberDialog(p, tuer, beiFertig) {
    var arten = M.identmedienAuswahl(p, (Zustand.einstellungen && Zustand.einstellungen.eigeneSysteme) || []);
    var o = { name: String(tuer.bezeichnung || tuer.nummer || ''), anzahl: 3, typ: arten[0] || '' };
    var inhalt = el('div', {}, [
      el('p', { class: 'hinweis', text: 'Tür ' + (tuer.nummer || '') + ' ' + (tuer.bezeichnung || '') + ' bekommt einen Eigenschlüssel. Wer erhält ihn, und wie viele Stück? Der Inhaber erscheint als Mitarbeiter mit eigener Spalte im Kreuzschließplan.' }),
      el('div', { class: 'raster' }, [
        A.textFeld(o, 'name', 'Inhaber (Name)', { platzhalter: 'z. B. Mieter Wohnung 3', autocapitalize: 'words' }),
        A.zahlFeld(o, 'anzahl', 'Stückzahl Schlüssel (ESL)', { min: 1, max: 999, vorgabe: 3 }),
        arten.length ? A.auswahlFeld(o, 'typ', 'Art des Mediums', arten, { leerText: '– noch offen –' }) : A.textFeld(o, 'typ', 'Art des Mediums', { platzhalter: 'z. B. Schlüssel' })
      ])
    ]);
    var dlg = A.dialogOeffnen({ titel: 'Eigenschlüssel vergeben', inhalt: inhalt, knoepfe: [
      { fuellen: true }, { text: 'Abbrechen' },
      { text: 'Anlegen', klasse: 'haupt', aktion: function (schliessen) {
        if (!String(o.name || '').trim()) { A.toast('Bitte einen Namen eintragen.', 'fehler'); return false; }
        beiFertig({ name: o.name, anzahl: o.anzahl, typ: o.typ }); schliessen(); return false;
      } }
    ] });
    setTimeout(function () { var f = dlg.kasten.querySelector('input'); if (f) { f.focus(); f.select(); } }, 60);
  }

  /* --- Der Umschalter zwischen den beiden Sichten -------------------------- */
  function darstellung() {
    if (!Zustand.planDarstellung) {
      var gemerkt = '';
      try { gemerkt = global.localStorage ? (global.localStorage.getItem('aufmass.planDarstellung') || '') : ''; } catch (e) { gemerkt = ''; }
      Zustand.planDarstellung = gemerkt === 'euro' ? 'euro' : 'kreuz';
    }
    return Zustand.planDarstellung;
  }
  function darstellungSetzen(wert) {
    Zustand.planDarstellung = wert === 'euro' ? 'euro' : 'kreuz';
    try { if (global.localStorage) global.localStorage.setItem('aufmass.planDarstellung', Zustand.planDarstellung); } catch (e) {}
  }
  function schalter(neuZeichnen) {
    var jetzt = darstellung();
    function knopf(wert, text) {
      return el('button', { type: 'button', class: 'segment' + (jetzt === wert ? ' aktiv' : ''), 'aria-pressed': jetzt === wert ? 'true' : 'false',
        'data-darstellung': wert, text: text, onclick: function () { if (darstellung() === wert) return; darstellungSetzen(wert); neuZeichnen(); } });
    }
    return el('div', { class: 'segmente plan-schalter', role: 'group', 'aria-label': 'Darstellung des Schließplans' }, [
      knopf('kreuz', 'Kreuzschließplan'), knopf('euro', 'Europlan')
    ]);
  }

  /* --- Excel im EVVA-Formular --------------------------------------------- */
  function excelExport(art) {
    var p = Zustand.projekt;
    if (!p) { A.toast('Kein Aufmaß geöffnet.', 'fehler'); return; }
    var X = global.XLSX;
    if (!X || !E()) { A.toast('Die Excel-Ausgabe steht in dieser Fassung nicht zur Verfügung.', 'fehler'); return; }
    var mappe, name;
    try {
      mappe = E().evvaMappe(p, Zustand.einstellungen || {}, art);
      mappe.titel = (art === 'kreuz' ? 'Kreuzschließplan ' : 'Europlan ') + (p.kunde || p.name || '');
      name = E().dateiName(p, art);
    } catch (fehler) { console.error(fehler); A.toast('Excel-Ausgabe fehlgeschlagen: ' + fehler.message, 'fehler'); return; }
    Store.dateiHerunterladen(X.alsBlob(mappe), name, X.MIME).then(function (stand) {
      if (stand === 'abgelehnt') { A.toast('Speichern abgebrochen.'); return; }
      A.toast('EVVA-Formular erzeugt: ' + mappe.anzahlZeilen + ' Zylinder, ' + mappe.anzahlSpalten + ' Schlüsselspalten.', 'ok');
      /* Hinweise (Kürzungen, ausgelassene Zeilen) gehören in ein Fenster zum
         Nachlesen, nicht in eine Meldung, die nach Sekunden verschwindet und
         bis dahin den halben Bildschirm deckt. */
      if (mappe.warnungen.length) {
        A.dialogOeffnen({
          titel: 'Hinweise zum EVVA-Formular', klein: true,
          inhalt: el('div', {}, [
            el('p', { class: 'hinweis', style: { marginTop: '0' }, text: 'Die Datei „' + name + '“ wurde gespeichert. Beim Übertragen in das Formular fiel Folgendes auf:' }),
            el('ul', { class: 'hinweisliste' }, mappe.warnungen.map(function (w) { return el('li', { text: w }); }))
          ]),
          knoepfe: [{ fuellen: true }, { text: 'Verstanden', klasse: 'haupt' }]
        });
      }
    }).catch(function (fehler) { A.toast(fehler.message || 'Speichern fehlgeschlagen.', 'fehler'); });
  }

  /* --- Die Ansicht ---------------------------------------------------------- */
  function zeichnen(seite, p, neuZeichnen) {
    var VPers = global.ViewsPersonen, VPlan = global.ViewsPlan;
    var plan = E().europlan(p);

    seite.appendChild(el('p', { class: 'hinweis', text:
      'Der Europlan verdichtet den Kreuzschließplan: Der Schlüssel einer Person mit eigener Tür steht dort als Eigenschlüssel (ESL), ' +
      'Türen, die viele gemeinsam öffnen (Haustür, Müllraum …), stehen als Z in einer Gruppenspalte. Spalten bleiben nur für übergeordnete Schlüssel (X) und Gruppen ' +
      '(I = Eigenschlüssel gehört zur Gruppe, Z = Zentralzylinder, M = Mitschließung, O = vorgeplant). Alles, was Sie hier setzen, steht sofort auch im Kreuzschließplan.' }));

    seite.appendChild(el('div', { class: 'werkzeugleiste links', style: { marginBottom: '12px' } }, [
      el('button', { class: 'haupt', text: '+ Tür / Zylinder', onclick: function () { tuerDialog(p, neuZeichnen); } }),
      el('button', { text: '+ Schlüssel (X-Spalte)', title: 'Übergeordneter Schlüssel: Schließung mit Rang im Plan', onclick: function () { VPlan.schliessungBearbeiten(null, neuZeichnen); } }),
      el('button', { text: '+ Gruppe (I/Z-Spalte)', title: 'Gruppe von Eigenschlüsseln, z. B. alle Mieter', onclick: function () { VPers.gruppeBearbeiten(null, neuZeichnen); } }),
      el('button', { text: 'Excel (EVVA-Formular)', title: 'Europlan als EVVA-Bestellformular (.xlsx)', onclick: function () { excelExport('euro'); } })
    ]));

    var hinweisKnoten = el('div');
    seite.appendChild(hinweisKnoten);
    function hinweiseZeichnen() {
      A.leeren(hinweisKnoten);
      /* Was die Verdichtung gebracht hat: Spalten vorher und nachher */
      var kreuzSpalten = M.spaltenSortiert(p).length;
      var esl = plan.analyse ? Object.keys(plan.analyse.gefaltet).length : 0;
      if (kreuzSpalten) {
        hinweisKnoten.appendChild(el('div', { class: 'euro-verdichtung', id: 'euro-verdichtung' }, [
          el('b', { text: kreuzSpalten + ' Spalten im Kreuzschließplan → ' + plan.spalten.length + ' Spalten im Europlan' }),
          el('span', { class: 'zart', text: esl ? '  ·  ' + esl + (esl === 1 ? ' Schlüssel steht' : ' Schlüssel stehen') + ' als Eigenschlüssel (ESL) an ihrer Tür' +
            (plan.autoGruppen && plan.autoGruppen.length ? ', gemeinsame Türen in ' + plan.autoGruppen.length + (plan.autoGruppen.length === 1 ? ' Gruppenspalte' : ' Gruppenspalten') : '') : '' })
        ]));
      }
      /* Vorschläge: gleichschließende Türen */
      var vs = plan.vorschlaege || [];
      if (vs.length) {
        var kasten = el('div', { class: 'meldung info euro-vorschlaege', id: 'euro-vorschlaege' });
        var inhalt = el('div', { style: { width: '100%' } }, [
          el('b', { text: vs.length === 1 ? 'Vorschlag: gleichschließende Türen' : vs.length + ' Vorschläge: gleichschließende Türen' }),
          el('div', { class: 'zart', style: { margin: '2px 0 8px', fontSize: '13px' }, text: 'Diese Türen öffnet jeweils nur ein Schlüssel. Nach EVVA sind ihre Zylinder dann gleichschließend: dieselbe Zyl.Nr., der Eigenschlüssel steht an der ersten Tür, und der Schlüssel braucht keine eigene Spalte mehr.' })
        ]);
        vs.slice(0, 5).forEach(function (v) {
          inhalt.appendChild(el('div', { class: 'euro-vorschlag', 'data-schluessel': v.schluessel }, [
            el('div', { class: 'fuellen' }, [
              el('div', {}, [el('b', { text: v.tueren.map(function (b) { return b.bezeichnung || b.nummer; }).join(' + ') }), el('span', { class: 'zart', text: '  (Schlüssel: ' + v.name + ')' })]),
              v.folgen && v.folgen.length ? el('div', { class: 'zart', style: { fontSize: '12.5px' }, text: 'Dabei gilt: ' + v.folgen.join('; ') + '.' }) : null
            ]),
            el('button', { type: 'button', class: 'klein haupt', text: 'Übernehmen', onclick: function () {
              aendern('Gleichschließend: ' + v.tueren.map(function (b) { return b.nummer || b.bezeichnung; }).join(' + '), function () { E().vorschlagUebernehmen(p, v.schluessel); });
            } }),
            el('button', { type: 'button', class: 'klein', text: 'Nicht vorschlagen', onclick: function () {
              aendern('Vorschlag ausgeblendet', function () { E().vorschlagAusblenden(p, v.schluessel); });
            } })
          ]));
        });
        if (vs.length > 5) {
          inhalt.appendChild(el('div', { class: 'zart', style: { paddingTop: '6px', borderTop: '1px solid var(--rand-zart)', fontSize: '13px' },
            text: 'und ' + (vs.length - 5) + ' weitere gleicher Art: ' + vs.slice(5, 10).map(function (v) { return v.tueren.map(function (b) { return b.bezeichnung || b.nummer; }).join(' + '); }).join('; ') + (vs.length > 10 ? '; …' : '') + '.' }));
        }
        if (vs.length > 1) {
          inhalt.appendChild(el('div', { class: 'knopfleiste', style: { marginTop: '8px' } }, [
            el('button', { type: 'button', class: 'haupt', id: 'euro-vorschlaege-alle', text: 'Alle ' + vs.length + ' übernehmen', onclick: function () {
              aendern('Gleichschließend: ' + vs.length + ' Vorschläge', function () { vs.forEach(function (v) { E().vorschlagUebernehmen(p, v.schluessel); }); });
              A.toast(vs.length + ' Paare sind jetzt gleichschließend.', 'ok');
            } })
          ]));
        }
        kasten.appendChild(inhalt);
        hinweisKnoten.appendChild(kasten);
      }
      if (plan.hinweise.length) {
        hinweisKnoten.appendChild(el('details', { class: 'meldung info euro-hinweise' }, [
          el('summary', { text: plan.hinweise.length === 1 ? '1 Hinweis zum Europlan' : plan.hinweise.length + ' Hinweise zum Europlan' }),
          el('div', {}, plan.hinweise.map(function (h) { return el('div', { text: '• ' + h }); }))
        ]));
      }
    }
    hinweiseZeichnen();

    if (!p.tueren.length) {
      seite.appendChild(el('div', { class: 'leer' }, [
        el('h3', { text: 'Noch keine Zylinder im Plan' }),
        el('p', { text: 'Legen Sie Türen über „+ Tür / Zylinder“ an oder erfassen Sie sie im Aufmaß. Jede Tür ist eine Zeile des Plans.' })
      ]));
      seite.appendChild(VPers.listenKarte(neuZeichnen));
      return;
    }

    var rahmen = el('div', { class: 'matrix-rahmen europlan-rahmen' });
    var rollLage = { x: 0, y: 0 };
    var lueckenKnoten = el('div');
    var block = el('div', { class: 'plan-block' }, [lueckenKnoten, A.scrollHinweis(rahmen)]);
    seite.appendChild(block);
    var leiste = zylinderLeiste();
    function zylinderLeiste() {
      return planLeiste(block, function () { return rahmen.querySelector('table'); });
    }
    var bestellKnoten = el('div');

    function tabelleZeichnen() {
      plan = E().europlan(p);
      hinweiseZeichnen();
      A.leeren(rahmen);
      rahmen.appendChild(tabelleBauen(plan));
      leiste.filtern();
      rahmen.scrollLeft = rollLage.x; rahmen.scrollTop = rollLage.y;
      A.leeren(lueckenKnoten);
      var lk = lueckenLeiste(p, rahmen, neuZeichnen);
      if (lk) lueckenKnoten.appendChild(lk);
      A.leeren(bestellKnoten);
      bestellKnoten.appendChild(bestellKarte(p));
    }
    function zylinderBearbeiten(t, fokus) {
      rollLage = { x: rahmen.scrollLeft, y: rahmen.scrollTop };
      zylinderDialog(p, t, fokus, function () { tabelleZeichnen(); });
    }
    function aendern(beschreibung, aktion) {
      rollLage = { x: rahmen.scrollLeft, y: rahmen.scrollTop };
      merken(beschreibung);
      var e = aktion();
      fertig();
      tabelleZeichnen();
      return e;
    }

    function tabelleBauen(plan) {
      var tabelle = el('table', { class: 'matrix europlan' });
      A.tastenNavigation(tabelle, 'td.zelle');
      /* Type nur, wenn ein Code von Hand vergeben ist - sonst ergibt er sich
         aus Bauform, Längen und Ausführung, die als eigene Spalten stehen. */
      var mitType = p.tueren.some(function (x) { return x.produktcode; });
      var linke = [
        { k: 'zp', t: 'ZP', tip: 'laufende Zeile' }, { k: 'nr', t: 'Tür.Nr.' }, { k: 'raum', t: 'Raumbezeichnung' },
        { k: 'stk', t: 'Stk.', tip: 'Bestellmenge Zylinder' }, { k: 'esl', t: 'ESL', tip: 'Eigenschlüssel: Stückzahl (leer = kein Eigenschlüssel, 0 = vorgeplant)' }
      ].concat(ZYL_SPALTEN.map(function (s) { return { k: 'zylspalte ' + s.k, t: s.t, tip: s.tip }; }))
       .concat(mitType ? [{ k: 'type', t: 'Type', tip: 'Von Hand vergebener Produktcode' }] : [])
       .concat([{ k: 'zyl', t: 'Zyl.Nr.', tip: 'Zylindernummer = Türnummer der Haupttür; gleichschließende Zylinder tragen dieselbe Nummer' }]);
      var kopf1 = el('tr', { class: 'funktion' }), kopf2 = el('tr', { class: 'menge' }), kopf3 = el('tr', { class: 'schlnr' });
      kopf1.appendChild(el('th', { class: 'ecke', colspan: linke.length, rowspan: 2, text: 'Funktion / Menge / Schl.Nr →' }));
      linke.forEach(function (l) { kopf3.appendChild(el('th', { class: 'links ' + l.k, text: l.t, title: l.tip || '' })); });
      var laengster = plan.spalten.reduce(function (max, s) { return Math.max(max, String(s.funktion || '').length); }, 0);
      tabelle.style.setProperty('--kopfhoehe', Math.min(200, Math.max(70, laengster * 7.2 + 30)) + 'px');
      plan.spalten.forEach(function (sp) {
        var s = sp.spalte;
        var titel = sp.funktion || sp.schlNr || '–';
        kopf1.appendChild(el('th', { class: 'spaltenkopf art-' + s.art + (sp.auto ? ' auto' : ''), 'data-spalte': sp.id,
          title: titel + (sp.auto ? ' · automatisch gebildet aus ' + sp.auto.mitglieder.map(function (f) { return f.name; }).join(', ') + ' · antippen: umbenennen' : ' · antippen: Spalte bearbeiten'), onclick: function () {
            if (sp.auto) { zentralDialog(p, sp, aendern); return; }
            if (sp.virtuell) { A.toast((sp.funktion || 'Diese Person') + ' gehört mehreren Gruppen an und hat keine eigene Spalte im Kreuzschließplan. Ihr Schlüssel öffnet die Türen aller ihrer Gruppen; ändern Sie das in den Gruppen oder unter Mitarbeiter.'); return; }
            if (sp.art === 'gruppe') { var g = M.gruppeVon(p, s.gruppeId); if (g) VPers.gruppeBearbeiten(g, neuZeichnen); }
            else VPlan.schliessungBearbeiten(s, neuZeichnen);
          }, style: { cursor: 'pointer' } }, [
          el('span', { class: 'dreh', text: titel }),
          el('span', { class: 'art', text: sp.auto ? (sp.auto.gleich ? 'gleich' : 'auto') : (sp.art === 'gruppe' ? 'Gruppe' : (s.art === 'mitarbeiter' ? 'Mitarb.' : (s.typ ? String(s.typ).toUpperCase() : ''))) })
        ]));
        kopf2.appendChild(el('th', { class: 'menge', text: sp.menge > 0 ? String(sp.menge) : '', title: sp.art === 'gruppe' ? 'Stück Gruppenschlüssel (Mitglieder ohne eigene Tür)' : 'Stück Schlüssel' }));
        kopf3.appendChild(el('th', { class: 'schlnr', text: sp.schlNr || '', title: 'Schlüsselnummer' }));
      });
      tabelle.appendChild(el('thead', {}, [kopf1, kopf2, kopf3]));

      var koerper = el('tbody');
      var bereich = null, lfd = 0;
      plan.zeilen.forEach(function (z) {
        if (z.bereich !== bereich) {
          bereich = z.bereich;
          koerper.appendChild(el('tr', { class: 'gruppenzeile' }, [el('td', { colspan: linke.length + plan.spalten.length }, el('span', { class: 'gruppen-titel', text: bereich }))]));
        }
        var t = z.tuer; lfd++;
        var zeile = el('tr', { class: (z.mitlaeufer ? 'mitlaeufer' : '') + (z.teil ? ' teil' : ''),
          'data-suche': [t.nummer, t.bezeichnung, z.bereich, z.zylNr].join(' ') });
        zeile.appendChild(el('td', { class: 'links zp', text: String(lfd) }));
        zeile.appendChild(el('td', { class: 'links nr klickbar', text: t.nummer || '—', title: 'Tür bearbeiten', onclick: function () { global.ViewsTueren.tuerBearbeiten(t, neuZeichnen); } }));
        zeile.appendChild(el('td', { class: 'links raum klickbar', text: t.bezeichnung || '', title: 'Tür bearbeiten', onclick: function () { global.ViewsTueren.tuerBearbeiten(t, neuZeichnen); } }));
        zeile.appendChild(el('td', { class: 'links stk klickbar', text: String(z.stk), title: z.teile > 1 ? 'Stückzahl je Länge ändern' : 'Stückzahl ändern', onclick: function () {
          if (z.teile > 1) { zylinderBearbeiten(t, 'stk'); return; }
          zahlDialog('Stückzahl Zylinder', 'Wie viele baugleiche Zylinder für ' + (t.nummer || t.bezeichnung) + '?', z.stk, { min: 1, max: 999, vorgabe: 1 }, function (n) {
            aendern('Stückzahl ' + (t.nummer || t.bezeichnung), function () { t.anzahl = Math.max(1, n || 1); });
          });
        } }));
        var eslText = z.esl === null ? '' : String(z.esl);
        zeile.appendChild(el('td', { class: 'links esl' + (z.mitlaeufer ? '' : ' klickbar'), text: eslText,
          title: z.mitlaeufer ? 'Eigenschlüssel wird an der Haupttür ' + (z.basis.nummer || '') + ' geführt' : (z.inhaber.length ? 'Eigenschlüssel von ' + z.inhaber.map(function (i) { return i.m.name; }).join(', ') : 'Eigenschlüssel ohne Inhaber'),
          onclick: function () { if (!z.mitlaeufer && !z.teil) eslDialog(p, z, aendern); } }));
        zylZellen(p, t, z.position, function (k) { zylinderBearbeiten(t, k); }, { folgeZeile: z.teil }).forEach(function (td) {
          td.classList.add('links'); zeile.appendChild(td);
        });
        if (mitType) {
          zeile.appendChild(el('td', { class: 'links type klickbar', text: t.produktcode ? z.produktcode : '', title: t.produktcode ? 'Von Hand vergebener Produktcode · antippen: ändern' : 'Automatisch aus den Zylinderangaben',
            onclick: function () { zylinderBearbeiten(t, 'produktcode'); } }));
        }
        zeile.appendChild(el('td', { class: 'links zyl klickbar' + (z.mitlaeufer ? ' gleich' : ''), text: z.zylNr,
        title: z.mitlaeufer ? 'Gleichschließend mit Tür ' + (z.basis.nummer || '') + ' (dieselbe Zyl.Nr.) · antippen: Gleichschließung ändern' : 'Gleichschließung festlegen', onclick: function () { zylDialog(p, t, aendern); } }));

        plan.spalten.forEach(function (sp) {
          var zeichen = z.zellen[sp.id] || '';
          var zelle = el('td', { class: 'zelle' + (zeichen ? ' ' + ZEICHEN_KLASSE[zeichen] : ''), text: zeichen, title: (t.nummer || '') + ' / ' + (sp.schlNr || sp.funktion),
            onclick: function () { zelleAntippen(p, z, sp, zeichen, aendern); } });
          zeile.appendChild(zelle);
        });
        koerper.appendChild(zeile);
      });
      tabelle.appendChild(koerper);
      return tabelle;
    }
    tabelleZeichnen();

    var legende = el('div', { class: 'matrix-legende' });
    [['X', 'sperrt'], ['I', 'Eigenschlüssel gehört zur Gruppe'], ['Z', 'Zentralzylinder (alle der Gruppe)'], ['M', 'Mitschließung'], ['O', 'vorgeplant']].forEach(function (x) {
      legende.appendChild(el('span', {}, [el('b', { text: x[0] }), x[1]]));
    });
    legende.appendChild(el('span', { text: 'Z1, Z2 … = automatisch gebildete Gruppen (Spaltenkopf antippen: umbenennen) · Zelle antippen: Zeichen wählen · Zyl.Nr. antippen: gleichschließend · ESL antippen: Eigenschlüssel · Bauform oder Länge antippen: Zylinder bearbeiten · rotes ? = Angabe fehlt' }));
    seite.appendChild(legende);
    seite.appendChild(bestellKnoten);
    seite.appendChild(VPers.listenKarte(neuZeichnen));
  }

  /* --- Zentralgruppe: Name und Schl.Nr. ------------------------------------ */
  function zentralDialog(p, sp, aendern) {
    var g = sp.auto;
    var gespeichert = (p.europlanNamen && p.europlanNamen[sp.id]) || {};
    var o = { name: gespeichert.name || '', nummer: gespeichert.nummer || '' };
    var inhalt = el('div', {}, [
      el('p', { class: 'hinweis', style: { marginTop: '0' }, text: g.gleich
        ? 'Diese Spalte fasst gleiche Schlüssel ohne eigene Tür zusammen: ' + g.mitglieder.map(function (f) { return f.name; }).join(', ') + '. Menge ' + (g.menge || 0) + '.'
        : 'Automatisch gebildet: ' + g.mitglieder.map(function (f) { return f.name; }).join(', ') + ' öffnen gemeinsam ' + g.zentral.map(function (b) { return b.bezeichnung || b.nummer; }).join(', ') + '. Die Spalte folgt den Kreuzen im Kreuzschließplan.' }),
      el('div', { class: 'raster' }, [
        A.textFeld(o, 'name', 'Funktion (Name der Spalte)', { platzhalter: g.vorschlagName, fluechtig: true }),
        A.textFeld(o, 'nummer', 'Schl.Nr.', { platzhalter: g.nummer, fluechtig: true })
      ]),
      el('p', { class: 'zart', style: { fontSize: '13px' }, text: 'Leer lassen = Vorschlag verwenden. Ändern sich die Mitglieder, entsteht eine neue Spalte mit neuem Vorschlag.' })
    ]);
    var dlg = A.dialogOeffnen({ titel: 'Gruppenspalte ' + sp.schlNr, inhalt: inhalt, klein: true, knoepfe: [
      { fuellen: true }, { text: 'Abbrechen' },
      { text: 'Übernehmen', klasse: 'haupt', aktion: function (schliessen) {
        aendern('Gruppenspalte ' + sp.schlNr + ' benannt', function () { E().zentralBenennen(p, sp.id, o.name, o.nummer); });
        schliessen(); return false;
      } }
    ] });
    setTimeout(function () { var f = dlg.kasten.querySelector('input'); if (f) f.focus(); }, 60);
  }

  /* --- Zellen bearbeiten --------------------------------------------------- */
  function zelleAntippen(p, z, sp, zeichen, aendern) {
    var t = z.tuer;
    if (sp.art !== 'gruppe') {
      var folge = ['', 'X', 'O'];
      /* Personen-Spalte: Was über eine Gruppe kommt, ändert man in der Gruppe -
         sonst bliebe das X stehen und dahinter ein verstecktes O. */
      if (sp.spalte.art === 'mitarbeiter') {
        var person = M.mitarbeiterVon(p, sp.spalte.mitarbeiterId);
        var ueber = person ? (p.schliessungen || []).filter(function (g) {
          return g.art === 'gruppe' && (person.gruppen || []).indexOf(g.gruppeId) !== -1 && M.istBerechtigt(M.getBerechtigung(p, t.id, g.id));
        }) : [];
        if (ueber.length) { A.toast((person.name || 'Diese Person') + ' öffnet ' + (t.nummer || t.bezeichnung) + ' über ' + ueber.map(function (g) { return g.bezeichnung || g.kuerzel; }).join(', ') + ' - bitte in der Gruppe ändern.'); return; }
        if (!sp.virtuell) {
          var eigen = M.getBerechtigung(p, t.id, sp.id);
          zeichen = M.istBerechtigt(eigen) ? 'X' : (eigen === 'plan' ? 'O' : '');
        }
      }
      var naechst = folge[(folge.indexOf(zeichen) + 1) % folge.length];
      aendern('Europlan: ' + (t.nummer || t.bezeichnung) + ' / ' + (sp.schlNr || sp.funktion), function () { return E().zelleSetzen(p, t.id, sp.id, naechst); });
      return;
    }
    var moeglich = E().moeglicheZeichen(p, t.id, sp.id);
    if (sp.auto) {
      var texteAuto = {
        '': zeichen === 'I' ? 'Eigenschlüssel aus der Gruppe nehmen (er öffnet die Türen der Gruppe nicht mehr)' : 'die Gruppe sperrt diese Tür nicht',
        Z: 'Zentralzylinder: alle Schlüssel der Gruppe sperren (' + sp.auto.mitglieder.map(function (f) { return f.name; }).slice(0, 4).join(', ') + (sp.auto.mitglieder.length > 4 ? ' …' : '') + ')',
        M: 'Mitschließung: die Gruppe sperrt diese Tür mit eigenem Schlüssel mit',
        I: 'Eigenschlüssel dieser Tür kommt in die Gruppe (öffnet dann alle ihre Z-Türen)'
      };
      wahlDialog((t.nummer || '') + ' ' + (t.bezeichnung || '') + ' × ' + (sp.funktion || sp.schlNr), 'Die Spalte entsteht aus den Kreuzen im Kreuzschließplan - jede Wahl setzt dort die Kreuze der Mitglieder.',
        moeglich.map(function (m) { return { wert: m, zeichen: m, text: texteAuto[m] || '', aktiv: m === zeichen }; }),
        function (wahl) {
          if (wahl === zeichen) return;
          var e = aendern('Europlan: ' + (t.nummer || t.bezeichnung) + ' / ' + (sp.schlNr || sp.funktion), function () { return E().zelleSetzen(p, t.id, sp.id, wahl); });
          if (e && e.ok && e.hinweis) A.toast(e.hinweis, 'ok');
          else if (e && e.ok === false && e.text) A.toast(e.text, 'fehler');
        });
      return;
    }
    var texte = {
      '': z.mitlaeufer ? 'keine Berechtigung der Gruppe' : (zeichen === 'I' ? 'Eigenschlüssel aus der Gruppe nehmen' : 'keine Berechtigung der Gruppe'),
      I: 'Eigenschlüssel dieser Tür gehört zur Gruppe' + (z.inhaber.length ? ' (' + z.inhaber.map(function (i) { return i.m.name; }).join(', ') + ')' : ' – Inhaber wird angelegt'),
      Z: 'Zentralzylinder: alle Schlüssel der Gruppe sperren' + (z.inhaber.some(function (i) { return i.gruppen.some(function (gg) { return gg.id === sp.id; }); }) ? ' - der Inhaber (' + z.inhaber.map(function (i) { return i.m.name; }).join(', ') + ') bekommt eine eigene Spalte' : ''),
      M: 'Mitschließung: die Gruppe sperrt diesen Zylinder mit eigenem Schlüssel zusätzlich mit',
      O: 'vorgeplant (Reserve): vorbereitet, sperrt noch nicht'
    };
    wahlDialog((t.nummer || '') + ' ' + (t.bezeichnung || '') + ' × ' + (sp.funktion || sp.schlNr), z.mitlaeufer ? 'Gleichschließend mit ' + (z.basis.nummer || '') + ': Der Eigenschlüssel wird dort geführt.' : null,
      moeglich.map(function (m) { return { wert: m, zeichen: m, text: texte[m] || '', aktiv: m === zeichen }; }),
      function (wahl) {
        if (wahl === zeichen) return;   /* das Gewählte stand schon da: nichts ändern */
        var e = aendern('Europlan: ' + (t.nummer || t.bezeichnung) + ' / ' + (sp.schlNr || sp.funktion), function () { return E().zelleSetzen(p, t.id, sp.id, wahl); });
        if (e && e.ok && e.hinweis) A.toast(e.hinweis, 'ok');
        if (e && e.braucht === 'inhaber') {
          inhaberDialog(p, t, function (angaben) {
            aendern('Eigenschlüssel ' + (t.nummer || t.bezeichnung), function () { return E().zelleSetzen(p, t.id, sp.id, 'I', { inhaber: angaben }); });
            A.toast('Eigenschlüssel vergeben: ' + angaben.name, 'ok');
          });
        } else if (e && e.ok === false && e.text) {
          A.toast(e.text, 'fehler');
        }
      });
  }

  function eslDialog(p, z, aendern) {
    var t = z.tuer;
    var wer = z.inhaber.length ? ('Inhaber: ' + z.inhaber.map(function (i) { return i.m.name + ' (' + M.mitarbeiterMedienAnzahl(i.m) + '×)'; }).join(', ')) : 'Ohne Inhaber: Der Eigenschlüssel wird als Einzelschließung geführt.';
    zahlDialog('Eigenschlüssel ' + (t.nummer || '') + ' ' + (t.bezeichnung || ''), wer + ' Stückzahl der Eigenschlüssel; 0 heißt vorgeplant ohne Schlüssel.', z.esl, { min: 0, max: 999, vorgabe: 3, beschriftung: 'Stückzahl (ESL)', leerText: z.inhaber.length ? null : 'Kein Eigenschlüssel' }, function (n) {
      var e = aendern('ESL ' + (t.nummer || t.bezeichnung), function () { return E().eslSetzen(p, t.id, n); });
      if (e && e.ok === false && e.text) A.toast(e.text, 'fehler');
    });
  }

  function zylDialog(p, t, aendern) {
    var basis = M.basisTuer(p, t) || t;
    var eigene = M.schliessungsTueren(p, t).map(function (x) { return x.id; });
    var kandidaten = p.tueren.filter(function (x) { return eigene.indexOf(x.id) === -1 && !M.istMitlaeufer(p, x); });
    var moeglichkeiten = [{ wert: '', text: 'Eigene Schließung (Zyl.Nr. ' + (t.nummer || '?') + ')', untertitel: t.gleichschliessendMit ? 'Verbindung lösen' : 'wie bisher', aktiv: !t.gleichschliessendMit }];
    kandidaten.forEach(function (k) {
      moeglichkeiten.push({ wert: k.id, text: 'Gleichschließend mit ' + (k.nummer || '?') + ' ' + (k.bezeichnung || ''), untertitel: 'Zyl.Nr. wird ' + M.zylinderNummerVorschau(p, t, k.id), aktiv: basis.id === k.id && basis.id !== t.id });
    });
    if (!kandidaten.length && !t.gleichschliessendMit) { A.toast('Es gibt keine andere Tür, mit der diese gleichschließend sein könnte.'); return; }
    wahlDialog('Zylindernummer ' + (t.nummer || ''), 'Gleichschließende Türen haben denselben Schlüssel: Ihre Berechtigungen werden automatisch gleich gehalten, und sie tragen dieselbe Zyl.Nr. wie die Haupttür.', moeglichkeiten, function (wahl) {
      aendern('Gleichschließung ' + (t.nummer || t.bezeichnung), function () {
        if (!M.gleichschliessendSetzen(p, t.id, wahl)) A.toast('Diese Verbindung ist nicht möglich.', 'fehler');
      });
    });
  }

  /* Neue Tür für den Plan: Nummer, Raum, Bereich, Stückzahl */
  function tuerDialog(p, neuZeichnen) {
    var VT = global.ViewsTueren;
    var o = { nummer: M.naechsteLaufendeNummer(p), bezeichnung: '', strukturId: '', anzahl: 1 };
    var optionen = VT && VT.strukturOptionen ? VT.strukturOptionen(p) : [];
    var inhalt = el('div', {}, [
      el('p', { class: 'hinweis', text: 'Die Tür entsteht im Aufmaß mit offenen Pflichtangaben; Maße und Bauform tragen Sie später im Türformular nach.' }),
      el('div', { class: 'raster' }, [
        A.textFeld(o, 'nummer', 'Tür.Nr.'),
        A.textFeld(o, 'bezeichnung', 'Raumbezeichnung', { platzhalter: 'z. B. Wohnung 3', autocapitalize: 'sentences' }),
        optionen.length ? A.auswahlFeld(o, 'strukturId', 'Bereich', optionen, { leerText: '– ohne Zuordnung –' }) : null,
        A.zahlFeld(o, 'anzahl', 'Stückzahl', { min: 1, max: 999, vorgabe: 1 })
      ])
    ]);
    var dlg = A.dialogOeffnen({ titel: 'Neue Tür / neuer Zylinder', inhalt: inhalt, knoepfe: [
      { fuellen: true }, { text: 'Abbrechen' },
      { text: 'Anlegen & nächste', klasse: 'weiter', aktion: function (schliessen) { if (!anlegen()) return false; schliessen(); setTimeout(function () { tuerDialog(p, neuZeichnen); }, 60); return false; } },
      { text: 'Anlegen', klasse: 'haupt', aktion: function (schliessen) { if (!anlegen()) return false; schliessen(); return false; } }
    ] });
    function anlegen() {
      if (!String(o.bezeichnung || '').trim() && !String(o.nummer || '').trim()) { A.toast('Bitte Nummer oder Raum eintragen.', 'fehler'); return false; }
      merken('Tür ' + (o.nummer || o.bezeichnung) + ' angelegt');
      E().tuerAnlegen(p, { nummer: o.nummer, bezeichnung: o.bezeichnung, strukturId: o.strukturId || null, anzahl: o.anzahl });
      fertig(); neuZeichnen();
      A.toast('Tür ' + (o.nummer || o.bezeichnung) + ' angelegt.', 'ok');
      return true;
    }
    setTimeout(function () { var f = dlg.kasten.querySelector('input'); if (f) { f.focus(); f.select(); } }, 60);
  }

  /* =========================================================================
   * Zylinderangaben in beiden Plänen
   * Bauform, Länge außen und innen, Ausführung - als eigene Spalten, direkt
   * bearbeitbar. Fehlende Angaben stehen rot mit „?“. Beide Pläne nutzen
   * dieselben Bausteine, damit sie immer gleich aussehen und rechnen.
   * ====================================================================== */
  var ZYL_SPALTEN = [
    { k: 'bauform', t: 'Bauform', tip: 'Bauform des Zylinders (DZ Doppel-, HZ Halb-, KZ Knaufzylinder …)' },
    { k: 'aussen', t: 'Außen', tip: 'Länge außen in mm' },
    { k: 'innen', t: 'Innen', tip: 'Länge innen in mm' },
    { k: 'ausf', t: 'Ausführung', tip: 'Knaufseite und Zusatzfunktionen' }
  ];
  function eigeneListe(schluessel) {
    var e = Zustand.einstellungen || {};
    return Array.isArray(e[schluessel]) ? e[schluessel].filter(function (x) { return typeof x === 'string' && x; }) : [];
  }

  /* Die vier Zellen einer Zeile. pos: eine Position (Europlan) oder null -
     dann stehen alle Längen der Tür untereinander (Kreuzschließplan). */
  function zylZellen(p, t, pos, beiKlick, optionen) {
    optionen = optionen || {};
    var ohne = t.brauchtZylinder === false;
    var positionen = pos ? [pos] : M.zylinderPositionen(t);
    var mehrere = positionen.length > 1;
    var folge = optionen.folgeZeile;     /* zweite Länge derselben Tür im Europlan */
    function zelle(k, inhalt, fehlt, titel) {
      var td = el('td', { class: 'zyl-zelle ' + k + (fehlt ? ' fehlt' : '') + (ohne ? ' ohne' : '') + (folge && (k === 'bauform' || k === 'ausf') ? ' wiederholt' : ''),
        title: titel, 'data-tuer': t.id, 'data-zyl': k, tabindex: '0', role: 'button',
        onclick: function () { beiKlick(k); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); beiKlick(k); } } });
      if (Array.isArray(inhalt)) inhalt.forEach(function (x) { td.appendChild(x); });
      else td.textContent = inhalt;
      return td;
    }
    var name = (t.nummer || '') + ' ' + (t.bezeichnung || '');
    if (ohne) {
      return ZYL_SPALTEN.map(function (s, i) { return zelle(s.k, i === 0 ? '—' : '', false, name + ': kein Zylinder an dieser Tür · antippen zum Ändern'); });
    }
    var bauform = M.bauformKurz(t);
    function laengen(seite) {
      var braucht = M.zylinderBrauchtLaenge(t, seite);
      var fehlt = false;
      var zeilen = positionen.map(function (x) {
        var w = seite === 'aussen' ? x.aussen : x.innen;
        if (!braucht) return '–';
        if (!w) { fehlt = true; return '?'; }
        return w;
      });
      var inhalt = mehrere
        ? positionen.map(function (x, i) { return el('div', { class: 'pos', text: (x.stk + '× ') + zeilen[i] }); })
        : zeilen[0];
      return { inhalt: inhalt, fehlt: fehlt && t.zylinderBauform !== '' ? true : fehlt };
    }
    var a = laengen('aussen'), i2 = laengen('innen');
    var ausf = M.ausfuehrungText(t);
    var knaufFehlt = t.zylinderBauform === 'Knaufzylinder' && !t.zylinderKnaufseite;
    return [
      zelle('bauform', bauform || '?', !bauform, (t.zylinderBauform || 'Bauform fehlt') + ' · ' + name + ' · antippen: Zylinder bearbeiten'),
      zelle('aussen', a.inhalt, a.fehlt, 'Länge außen (mm) · ' + name),
      zelle('innen', i2.inhalt, i2.fehlt, 'Länge innen (mm) · ' + name),
      zelle('ausf', knaufFehlt ? (ausf ? ausf + ', Knaufseite ?' : 'Knaufseite ?') : ausf, knaufFehlt, (ausf || 'keine Zusatzfunktion') + ' · ' + name)
    ];
  }
  function zylKopfZellen(klasse) {
    return ZYL_SPALTEN.map(function (s) { return el('th', { class: 'zyl-kopf ' + s.k + (klasse ? ' ' + klasse : ''), text: s.t, title: s.tip }); });
  }

  /* Zylinder einer Tür bearbeiten: Bauform, Ausführung, Längen je Position.
     Gearbeitet wird auf einer Kopie; erst „Übernehmen“ schreibt in die Tür. */
  function zylinderDialog(p, t, fokus, nachher, optionen) {
    optionen = optionen || {};
    var o = {
      brauchtZylinder: t.brauchtZylinder !== false,
      bauform: t.zylinderBauform || '',
      knaufseite: t.zylinderKnaufseite || '',
      skg: t.zylinderSkgStufe || '',
      produktcode: t.produktcode || '',
      ausf: (t.zylinderAusfuehrung || []).slice(),
      positionen: M.zylinderPositionen(t).map(function (x) { return { stk: x.stk, aussen: x.aussen, innen: x.innen }; })
    };
    var inhalt = el('div', { class: 'zyl-dialog' });
    var bauformen = (K.ZYLINDER_BAUFORM || []).concat(eigeneListe('eigeneZylinderarten'));
    if (o.bauform && bauformen.indexOf(o.bauform) === -1) bauformen.push(o.bauform);
    var ausfListe = (K.ZYLINDER_AUSFUEHRUNG || []).filter(function (x) { return x !== 'gleichschließend'; });
    var laengenVorschlag = K.ZYLINDER_LAENGE || [];

    function feld(beschriftung, knoten, klasse) { return el('div', { class: 'feld' + (klasse ? ' ' + klasse : '') }, [el('label', { text: beschriftung }), knoten]); }
    function auswahl(werte, wert, leer, beiWahl, datenFeld) {
      var s = el('select', { 'data-zyl-feld': datenFeld || '', onchange: function (e) { beiWahl(e.target.value); } });
      s.appendChild(el('option', { value: '', text: leer }));
      werte.forEach(function (w) { s.appendChild(el('option', { value: w, text: w })); });
      s.value = wert || '';
      return s;
    }
    function massEingabe(pos, seite, aktiv) {
      return el('input', { type: 'text', inputmode: 'decimal', value: pos[seite] || '', placeholder: aktiv ? 'mm' : '–', disabled: !aktiv,
        'data-zyl-feld': seite, 'aria-label': seite === 'aussen' ? 'Länge außen in mm' : 'Länge innen in mm', list: 'zyl-laengen',
        oninput: function (e) {
          var roh = String(e.target.value).replace(/[^0-9.,]/g, '');
          if (roh !== e.target.value) e.target.value = roh;
          pos[seite] = roh;
        } });
    }

    function zeichnen() {
      A.leeren(inhalt);
      inhalt.appendChild(el('p', { class: 'hinweis', style: { marginTop: '0' }, text: 'Tür ' + (t.nummer || '') + ' ' + (t.bezeichnung || '') +
        (M.istMitlaeufer(p, t) ? ' · gleichschließend mit ' + (M.basisTuer(p, t).nummer || '') : '') +
        '. Die Angaben stehen sofort in Kreuzschließplan, Europlan, Türliste und Materialliste.' }));
      var schalter = el('label', { class: 'schalter-zeile' }, [
        el('input', { type: 'checkbox', checked: o.brauchtZylinder, onchange: function (e) { o.brauchtZylinder = e.target.checked; zeichnen(); } }),
        el('span', { text: 'Diese Tür bekommt einen Zylinder' })
      ]);
      inhalt.appendChild(schalter);
      if (!o.brauchtZylinder) return;
      var raster = el('div', { class: 'raster' }, [
        feld('Bauform', auswahl(bauformen, o.bauform, '– bitte wählen –', function (w) { o.bauform = w; zeichnen(); }, 'bauform'))
      ]);
      if (o.bauform === 'Knaufzylinder') {
        raster.appendChild(feld('Knaufseite', auswahl(K.KNAUFSEITE || [], o.knaufseite, '– bitte wählen –', function (w) { o.knaufseite = w; }, 'knaufseite')));
      }
      if (o.ausf.indexOf('SKG') !== -1) {
        raster.appendChild(feld('SKG-Stufe', auswahl(K.SKG_STUFE || [], o.skg, '– bitte wählen –', function (w) { o.skg = w; }, 'skg')));
      }
      inhalt.appendChild(raster);

      /* Längen: eine Zeile je Position */
      var mitAussen = M.zylinderBrauchtLaenge({ zylinderBauform: o.bauform }, 'aussen');
      var mitInnen = M.zylinderBrauchtLaenge({ zylinderBauform: o.bauform }, 'innen');
      var tab = el('table', { class: 'zyl-positionen' });
      tab.appendChild(el('thead', {}, el('tr', {}, [el('th', { text: 'Stück' }), el('th', { text: 'Außen (mm)' }), el('th', { text: 'Innen (mm)' }), el('th', { text: 'Gesamt' }), el('th')])));
      var koerper = el('tbody');
      o.positionen.forEach(function (pos, i) {
        var gesamt = el('td', { class: 'zart' });
        function gesamtZeigen() {
          var x = parseFloat(String(pos.aussen || '').replace(',', '.')), y = parseFloat(String(pos.innen || '').replace(',', '.'));
          gesamt.textContent = isFinite(x) && isFinite(y) && mitInnen ? M.massText(x + y) + ' mm' : '';
        }
        var stk = el('input', { type: 'text', inputmode: 'numeric', value: String(pos.stk), 'data-zyl-feld': 'stk', 'aria-label': 'Stückzahl',
          oninput: function (e) { var roh = String(e.target.value).replace(/[^0-9]/g, ''); e.target.value = roh; pos.stk = parseInt(roh, 10) || 0; } });
        var aus = massEingabe(pos, 'aussen', mitAussen), inn = massEingabe(pos, 'innen', mitInnen);
        aus.addEventListener('input', gesamtZeigen); inn.addEventListener('input', gesamtZeigen);
        gesamtZeigen();
        koerper.appendChild(el('tr', {}, [
          el('td', {}, stk), el('td', {}, aus), el('td', {}, inn), gesamt,
          el('td', {}, o.positionen.length > 1 ? el('button', { type: 'button', class: 'klein', text: '✕', title: 'Diese Länge entfernen',
            onclick: function () { o.positionen.splice(i, 1); zeichnen(); } }) : null)
        ]));
      });
      tab.appendChild(koerper);
      var laengenListe = el('datalist', { id: 'zyl-laengen' }, laengenVorschlag.map(function (w) { return el('option', { value: w }); }));
      inhalt.appendChild(el('div', { class: 'feld voll' }, [
        el('label', { text: o.positionen.length > 1 ? 'Längen (verschieden je Zylinder)' : 'Länge' }), tab, laengenListe,
        mitAussen ? el('button', { type: 'button', class: 'klein', style: { marginTop: '6px' }, text: '+ weitere Länge',
          title: 'Für baugleiche Türen, deren Zylinder verschieden lang sind',
          onclick: function () {
            /* Die Stückzahl der Tür bleibt: das neue Stück kommt von einer Länge mit mehreren */
            var quelle = o.positionen.slice().reverse().filter(function (x) { return (parseInt(x.stk, 10) || 0) > 1; })[0];
            if (!quelle) { A.toast('Verschiedene Längen gibt es nur bei mehreren baugleichen Türen - erst die Stückzahl erhöhen.'); return; }
            quelle.stk = (parseInt(quelle.stk, 10) || 0) - 1;
            o.positionen.push({ stk: 1, aussen: '', innen: '' });
            zeichnen();
            var felder = inhalt.querySelectorAll('[data-zyl-feld="aussen"]');
            if (felder.length) felder[felder.length - 1].focus();
          } }) : null
      ]));

      var chips = el('div', { class: 'chips' });
      ausfListe.forEach(function (x) {
        var aktiv = o.ausf.indexOf(x) !== -1;
        chips.appendChild(el('button', { type: 'button', class: 'chip', 'aria-pressed': aktiv ? 'true' : 'false', text: x, onclick: function () {
          var i = o.ausf.indexOf(x);
          if (i === -1) o.ausf.push(x); else o.ausf.splice(i, 1);
          if (x === 'SKG') zeichnen(); else this.setAttribute('aria-pressed', i === -1 ? 'true' : 'false');
        } }));
      });
      inhalt.appendChild(el('div', { class: 'feld voll' }, [el('label', { text: 'Ausführung (nur wenn zutreffend)' }), chips]));
      var automatisch = M.produktcode(p, Object.assign({}, t, { produktcode: '', zylinderBauform: o.bauform, zylinderAusfuehrung: o.ausf, zylinderKnaufseite: o.knaufseite, zylinderSkgStufe: o.skg, masseAussen: (o.positionen[0] || {}).aussen, masseInnen: (o.positionen[0] || {}).innen, zylinderPositionen: [] }));
      inhalt.appendChild(feld('Type / Produktcode (optional)', el('input', { type: 'text', value: o.produktcode, maxlength: '60', 'data-zyl-feld': 'produktcode',
        placeholder: 'leer = automatisch: ' + (automatisch || '–'), oninput: function (e) { o.produktcode = e.target.value; } }), 'voll'));
    }
    zeichnen();

    var dlg = A.dialogOeffnen({ titel: 'Zylinder ' + (t.nummer || t.bezeichnung || ''), inhalt: inhalt, knoepfe: [
      { fuellen: true }, { text: 'Abbrechen' },
      { text: optionen.weiterText || 'Übernehmen', klasse: 'haupt', aktion: function (schliessen) {
        var summe = o.positionen.reduce(function (s, x) { return s + (parseInt(x.stk, 10) || 0); }, 0);
        if (o.brauchtZylinder && summe < 1) { A.toast('Bitte mindestens ein Stück angeben.', 'fehler'); return false; }
        A.schrittMerken('Zylinder ' + (t.nummer || t.bezeichnung));
        t.brauchtZylinder = o.brauchtZylinder;
        if (o.brauchtZylinder) {
          t.zylinderBauform = o.bauform;
          t.zylinderKnaufseite = o.bauform === 'Knaufzylinder' ? o.knaufseite : '';
          var gleich = (t.zylinderAusfuehrung || []).indexOf('gleichschließend') !== -1;
          t.zylinderAusfuehrung = o.ausf.concat(gleich ? ['gleichschließend'] : []);
          t.zylinderSkgStufe = o.ausf.indexOf('SKG') !== -1 ? o.skg : '';
          if (!M.zylinderBrauchtLaenge(t, 'innen')) o.positionen.forEach(function (x) { x.innen = ''; });
          if (!M.zylinderBrauchtLaenge(t, 'aussen')) o.positionen.forEach(function (x) { x.aussen = ''; });
          M.zylinderPositionenSetzen(t, o.positionen);
          t.produktcode = String(o.produktcode || '').trim().slice(0, 60);
        }
        if (!optionen.ohneSpeichern) {
          t.geaendert = new Date().toISOString();
          if (M.statusAusPruefung) M.statusAusPruefung(p, t);
          A.alsGeaendertMarkieren(); A.speichern();
        }
        schliessen();
        if (nachher) nachher(t);
        return false;
      } }
    ] });
    setTimeout(function () {
      var ziel = { bauform: 'bauform', aussen: 'aussen', innen: 'innen', stk: 'stk', produktcode: 'produktcode', ausf: null }[fokus];
      var f = ziel ? dlg.kasten.querySelector('[data-zyl-feld="' + ziel + '"]:not([disabled])') : null;
      if (f) { f.focus(); if (f.select) f.select(); }
    }, 80);
    return dlg;
  }

  /* Hinweis über dem Plan: wie viele Zylinder noch Angaben brauchen, mit
     Sprung zur ersten Lücke und einem Durchgang, der sie nacheinander öffnet. */
  function lueckenLeiste(p, rahmen, neuZeichnen) {
    var offen = p.tueren.filter(function (t) { return M.zylinderLuecken(t).length; });
    if (!offen.length) {
      var alle = p.tueren.filter(function (t) { return t.brauchtZylinder !== false; }).length;
      return alle ? el('div', { class: 'zyl-status ok', text: '✓ Alle ' + alle + ' Zylinder haben Bauform und Längen - der Plan ist bestellfertig.' }) : null;
    }
    var gruppiert = [];
    M.tuerenGruppiert(p).forEach(function (g) { g.tueren.forEach(function (t) { if (offen.indexOf(t) !== -1) gruppiert.push(t); }); });
    function durchgang(i) {
      if (i >= gruppiert.length) { A.toast('Alle Lücken sind durchgegangen.', 'ok'); neuZeichnen(); return; }
      var t = gruppiert[i];
      var fehlt = M.zylinderLuecken(t);
      zylinderDialog(p, t, fehlt[0] === 'bauform' ? 'bauform' : (fehlt[0] === 'innen' ? 'innen' : 'aussen'), function () { durchgang(i + 1); },
        { weiterText: i < gruppiert.length - 1 ? 'Übernehmen & nächste (' + (i + 2) + '/' + gruppiert.length + ')' : 'Übernehmen' });
    }
    return el('div', { class: 'zyl-status fehlt', role: 'status' }, [
      el('span', { class: 'fuellen', text: plural(offen.length, 'Zylinder ist', 'Zylinder sind') + ' noch ohne vollständige Angaben (Bauform, Länge oder Knaufseite).' }),
      el('button', { type: 'button', class: 'klein', text: 'Zur ersten Lücke', onclick: function () {
        var td = rahmen && rahmen.querySelector('td.zyl-zelle.fehlt');
        if (!td) { A.toast('Die Zylinderspalten sind ausgeblendet oder gefiltert.'); return; }
        td.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
        td.classList.add('blinken'); setTimeout(function () { td.classList.remove('blinken'); }, 1600);
        td.focus({ preventScroll: true });
      } }),
      el('button', { type: 'button', class: 'klein haupt', text: 'Nacheinander ergänzen', onclick: function () { durchgang(0); } })
    ]);
  }
  function plural(n, ein, viele) { return n + ' ' + (n === 1 ? ein : viele); }

  /* Bestellübersicht unter dem Plan: Zylinder, Schlüssel, Eigenschlüssel */
  function bestellKarte(p) {
    var b = E().bestellung(p);
    var karte = el('details', { class: 'karte bestellung', open: true });
    karte.appendChild(el('summary', {}, [el('b', { text: 'Bestellübersicht' }),
      el('span', { class: 'zart', text: '  ' + plural(b.summeZylinder, 'Zylinder', 'Zylinder') + ' · ' + plural(b.summeSchluessel, 'Schlüssel', 'Schlüssel') })]));
    if (b.luecken.length) {
      karte.appendChild(el('p', { class: 'meldung warn', text: plural(b.luecken.length, 'Tür hat', 'Türen haben') + ' noch unvollständige Zylinderangaben; diese Positionen sind markiert.' }));
    }
    function tabelle(kopf, reihen, klassen) {
      var tab = el('table', { class: 'liste-tabelle' });
      tab.appendChild(el('thead', {}, el('tr', {}, kopf.map(function (k, i) { return el('th', { class: klassen && klassen[i] || '', text: k }); }))));
      tab.appendChild(el('tbody', {}, reihen));
      return el('div', { class: 'tabelle-rahmen' }, tab);
    }
    var mitSystem = b.zylinder.some(function (z) { return z.system; }) && b.zylinder.some(function (z, i, l) { return z.system !== l[0].system; });
    karte.appendChild(el('h3', { text: 'Zylinder' }));
    if (!b.zylinder.length) karte.appendChild(el('p', { class: 'zart', text: 'Keine Tür braucht einen Zylinder.' }));
    else karte.appendChild(tabelle(['Stk.'].concat(mitSystem ? ['System'] : []).concat(['Bauform', 'Außen', 'Innen', 'Ausführung', 'Türen']),
      b.zylinder.map(function (z) {
        return el('tr', { class: z.unvollstaendig ? 'unvollstaendig' : '' }, [el('td', { class: 'zahl', text: String(z.stk) })]
          .concat(mitSystem ? [el('td', { text: z.system || '–' })] : [])
          .concat([el('td', { text: z.bauform || '?', title: z.bauformLang }),
            el('td', { class: 'zahl', text: z.aussen || (z.brauchtAussen ? '?' : '–') }),
            el('td', { class: 'zahl', text: z.innen || (z.brauchtInnen ? '?' : '–') }), el('td', { text: z.ausfuehrung || '' }), el('td', { class: 'zart', text: z.tueren.join(', ') })]));
      }), ['zahl'].concat(mitSystem ? [''] : []).concat(['', 'zahl', 'zahl'])));
    var schl = b.schluessel.filter(function (s) { return s.menge > 0; });
    karte.appendChild(el('h3', { text: 'Schlüssel' }));
    if (!schl.length && !b.eigenschluessel.length) karte.appendChild(el('p', { class: 'zart', text: 'Noch keine Schlüssel mit Stückzahl im Plan.' }));
    if (schl.length) karte.appendChild(tabelle(['Menge', 'Schl.Nr', 'Funktion'], schl.map(function (s) {
      return el('tr', {}, [el('td', { class: 'zahl', text: String(s.menge) }), el('td', { text: s.schlNr }), el('td', { text: s.funktion })]);
    }), ['zahl']));
    if (b.eigenschluessel.length) {
      karte.appendChild(el('h3', { text: 'Eigenschlüssel (ESL)' }));
      karte.appendChild(tabelle(['Menge', 'Zyl.Nr.', 'Tür', 'Inhaber'], b.eigenschluessel.map(function (x) {
        return el('tr', {}, [el('td', { class: 'zahl', text: String(x.menge) }), el('td', { text: x.zylNr }), el('td', { text: x.raum || x.tuer }), el('td', { class: 'zart', text: x.inhaber })]);
      }), ['zahl']));
    }
    return karte;
  }

  /* --- Weniger scrollen: Filter, Dichte, Großansicht ----------------------- */
  function gemerkt(schluessel, vorgabe) {
    try { var w = global.localStorage ? global.localStorage.getItem(schluessel) : null; return w === null ? vorgabe : w; } catch (e) { return vorgabe; }
  }
  function merkenLokal(schluessel, wert) { try { if (global.localStorage) global.localStorage.setItem(schluessel, wert); } catch (e) {} }
  function zylinderSichtbar() { return gemerkt('aufmass.planZylinder', 'an') !== 'aus'; }

  /* Leiste über einem Plan. tabelleFinden liefert die aktuelle Tabelle
     (der Europlan baut sie bei jeder Änderung neu). */
  function planLeiste(block, tabelleFinden, optionen) {
    optionen = optionen || {};
    var suche = el('input', { type: 'search', class: 'plan-suche', placeholder: 'Türen filtern (Nr., Raum, Bereich)', value: Zustand.planFilter || '',
      'aria-label': 'Türen im Plan filtern', oninput: function (e) { Zustand.planFilter = e.target.value; filtern(); } });
    function filtern() {
      var tab = tabelleFinden();
      if (tab) filterAnwenden(tab, Zustand.planFilter || '');
    }
    var kompakt = gemerkt('aufmass.planDichte', 'normal') === 'kompakt';
    function dichteSetzen() { block.classList.toggle('kompakt', kompakt); }
    dichteSetzen();
    function grossSetzen(an) {
      Zustand.planGross = !!an;
      block.classList.toggle('gross', Zustand.planGross);
      document.body.classList.toggle('plan-gross-offen', Zustand.planGross);
      grossKnopf.textContent = Zustand.planGross ? '✕ Großansicht schließen' : '⤢ Großansicht';
      grossKnopf.setAttribute('aria-pressed', Zustand.planGross ? 'true' : 'false');
    }
    var grossKnopf = el('button', { type: 'button', class: 'klein', onclick: function () { grossSetzen(!Zustand.planGross); } });
    var leiste = el('div', { class: 'plan-leiste' }, [
      suche,
      optionen.zylinderSchalter ? el('label', { class: 'schalter-klein', title: 'Spalten Bauform, Außen, Innen und Ausführung' }, [
        el('input', { type: 'checkbox', checked: zylinderSichtbar(), onchange: function (e) { merkenLokal('aufmass.planZylinder', e.target.checked ? 'an' : 'aus'); optionen.zylinderSchalter(); } }),
        el('span', { text: 'Zylinderangaben' })
      ]) : null,
      el('label', { class: 'schalter-klein', title: 'Kleinere Zellen: mehr Türen und Spalten auf einen Blick' }, [
        el('input', { type: 'checkbox', checked: kompakt, onchange: function (e) { kompakt = e.target.checked; merkenLokal('aufmass.planDichte', kompakt ? 'kompakt' : 'normal'); dichteSetzen(); } }),
        el('span', { text: 'Kompakt' })
      ]),
      grossKnopf
    ]);
    block.insertBefore(leiste, block.firstChild);
    grossSetzen(!!Zustand.planGross);
    if (!planLeiste.tasteAngemeldet) {
      planLeiste.tasteAngemeldet = true;
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || !Zustand.planGross || document.querySelector('.dialog-hinter')) return;
        var offen = document.querySelector('.plan-block.gross');
        Zustand.planGross = false;
        document.body.classList.remove('plan-gross-offen');
        if (offen) {
          offen.classList.remove('gross');
          var k = offen.querySelector('.plan-leiste button[aria-pressed]');
          if (k) { k.textContent = '⤢ Großansicht'; k.setAttribute('aria-pressed', 'false'); }
        }
      });
    }
    return { filtern: filtern };
  }
  function filterAnwenden(tabelle, text) {
    var suche = String(text || '').trim().toLowerCase();
    var zeilen = tabelle.querySelectorAll('tbody tr');
    var gruppe = null, sichtbarInGruppe = false;
    function gruppeAbschliessen() { if (gruppe) gruppe.classList.toggle('gefiltert', !!suche && !sichtbarInGruppe); }
    Array.prototype.forEach.call(zeilen, function (tr) {
      if (tr.classList.contains('gruppenzeile')) {
        gruppeAbschliessen();
        gruppe = tr; sichtbarInGruppe = false;
        return;
      }
      var treffer = !suche || String(tr.getAttribute('data-suche') || '').toLowerCase().indexOf(suche) !== -1;
      tr.classList.toggle('gefiltert', !treffer);
      if (treffer) sichtbarInGruppe = true;
    });
    gruppeAbschliessen();
  }

  global.ViewsEuroplan = { zeichnen: zeichnen, schalter: schalter, darstellung: darstellung, darstellungSetzen: darstellungSetzen, excelExport: excelExport, tuerDialog: tuerDialog,
    zylinder: { zellen: zylZellen, kopfZellen: zylKopfZellen, dialog: zylinderDialog, lueckenLeiste: lueckenLeiste, bestellKarte: bestellKarte,
                planLeiste: planLeiste, filterAnwenden: filterAnwenden, sichtbar: zylinderSichtbar, SPALTEN: ZYL_SPALTEN } };
})(typeof window !== 'undefined' ? window : globalThis);
