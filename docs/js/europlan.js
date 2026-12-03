/* =============================================================================
 * europlan.js — Der Schließplan in der Schreibweise der Hersteller
 *
 * Der Kreuzschließplan (model.js: Spalten × Türen, Werte ja/zeit/temp/sperr/
 * plan) bleibt die einzige Wahrheit. Der Europlan ist eine zweite Sicht
 * darauf, wie sie EVVA, Winkhaus und die Fachhändler im Bestellformular
 * verwenden:
 *
 *   X  übergeordneter Schlüssel (Spalte) sperrt diesen Zylinder (Zeile)
 *   I  Einzelschließung: der Eigenschlüssel dieser Tür gehört zur Gruppe der Spalte
 *   Z  Zentralzylinder: alle Eigenschlüssel der Gruppe sperren ihn
 *   M  Mitschließung: ein Zylinder mit eigenem Schlüssel, den die Gruppe mitsperrt
 *   O  vorgeplant (Reserve): vorbereitet, sperrt noch nicht
 *
 * Zuordnung zum Werkzeug: Schließungen und nicht faltbare Mitarbeiter sind
 * X-Spalten, Gruppen sind I/Z/M-Spalten. Ein Mitarbeiter ist „Inhaber“ einer
 * Schließung, wenn seine eigene Spalte genau diese eine Schließung sperrt;
 * sein I steht an der Haupttür in jeder Gruppenspalte, der er angehört, seine
 * Medienzahl ist die ESL (Eigenschlüssel-Stückzahl). Eigenschlüssel ohne
 * Person sind Einzelschließungen (EZ) und erscheinen nur als ESL.
 *
 * Gleichschließend: Mitläufer tragen dieselbe Zylindernummer wie die Haupttür
 * (so bezeichnet das EVVA-Formular eine Schließung) und zeigen nie ein I - der
 * Eigenschlüssel wird an der Haupttür geführt.
 *
 * Steht ein Mitarbeiter als eigene X-Spalte im Plan (mehr als eine Tür, oder
 * seine Tür wird auch von seiner Gruppe gesperrt), zeigt seine Spalte alles,
 * was sein Schlüssel sperrt: die eigenen Kreuze UND die Zentralzylinder (Z/M)
 * seiner Gruppen. Sonst bestellte der Hersteller einen Schlüssel ohne Haustür.
 * ========================================================================== */
(function (global) {
  'use strict';
  var M = global.Model, K = global.Katalog;

  var ZEICHEN = ['X', 'I', 'Z', 'M', 'O'];
  var ZEICHEN_TEXT = {
    X: 'sperrt (Schlüssel der Spalte sperrt diesen Zylinder)',
    I: 'Eigenschlüssel dieser Tür gehört zur Gruppe',
    Z: 'Zentralzylinder: alle Schlüssel der Gruppe sperren',
    M: 'Mitschließung: die Gruppe sperrt diesen Zylinder mit eigenem Schlüssel mit',
    O: 'vorgeplant (Reserve): vorbereitet, sperrt noch nicht'
  };

  function istGruppe(s) { return s && s.art === 'gruppe'; }

  /* --- Analyse: Eigenschlüssel, Zentralgruppen, Vorschläge ----------------
   *
   * Im Kreuzschließplan hat jede Person (und jede Einzelschließung) eine
   * Spalte. Im Europlan stehen dagegen nur die übergeordneten Schlüssel und
   * die Gruppen als Spalten; der Schlüssel einer Person ist der
   * Eigenschlüssel (ESL) ihrer Tür. So wird gefaltet:
   *
   * 1. Kandidaten sind Personen-Spalten und Einzelschließungen (EZ).
   * 2. Eine Tür gehört einem Kandidaten allein, wenn kein anderer Kandidat
   *    sie öffnet (übergeordnete Schlüssel zählen nicht). Hat ein Kandidat
   *    genau eine solche Tür, ist das seine Tür: er wird dort ESL.
   *    Mehrere eigene Türen (Hausmeister) - er bleibt eine Spalte.
   * 3. Seine übrigen Türen öffnen auch andere: Das sind Zentralzylinder.
   *    Türen, die von denselben Eigenschlüsseln geöffnet werden, bilden eine
   *    automatische Gruppenspalte - Z an diesen Türen, I an den Türen der
   *    Mitglieder. Was eine angelegte Gruppe der Person schon sperrt, steht
   *    dort und nicht noch einmal.
   * 4. Nicht gefaltet wird, wo der Europlan es nicht ausdrücken kann:
   *    vorgeplante oder gesperrte Felder, zeitlich begrenzte oder befristete
   *    Berechtigungen an gemeinsamen Türen, eine eigene Tür, die auch die
   *    eigene Gruppe sperrt.
   * 5. Öffnet ein Schlüssel als einziger mehrere Türen mit genau denselben
   *    Schlüsseln (Wohnung 3 und Keller 3), sind die Zylinder nach EVVA
   *    gleichschließend: Das wird vorgeschlagen, nicht still angenommen. */
  function kurzHash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) { h = ((h << 5) + h + text.charCodeAt(i)) | 0; }
    return (h >>> 0).toString(36);
  }
  function analyse(p) {
    M.spaltenAngleichen(p);
    var spalten = M.spaltenSortiert(p);
    var tueren = (p.tueren || []).filter(Boolean);
    var basisVon = Object.create(null), basen = [], basisIds = Object.create(null);
    tueren.forEach(function (t) {
      var b = M.basisTuer(p, t) || t;
      basisVon[t.id] = b;
      if (!basisIds[b.id]) { basisIds[b.id] = true; basen.push(b); }
    });
    function wert(b, s) { return M.getBerechtigung(p, b.id, s.id); }

    var gruppenSpalten = spalten.filter(istGruppe);
    var inhaber = Object.create(null);        /* basisId -> [{ m, spalte, gruppen }] - gefaltete Personen (ESL an dieser Tür) */
    var eigentuemer = Object.create(null);    /* basisId -> [{ m, spalte, gruppen }] - Personen, denen diese Tür allein gehört */
    var heimVon = Object.create(null);        /* Spaltenkennung einer Person -> ihre Tür (Haupttür) */
    var gefaltet = Object.create(null);       /* Spaltenkennung -> true, wenn die Spalte im Europlan nicht erscheint */
    var gefaltetArt = Object.create(null);    /* Spaltenkennung -> 'einzel' (nur die eigene Tür) | 'zentral' (dazu Zentralzylinder) */
    var ezJeBasis = Object.create(null);      /* basisId -> [gefaltete Einzelschließungen] */
    var faltJeHeim = Object.create(null);     /* basisId -> [gefaltete Schlüssel { s, m, heim, geteilt }] */
    var hinweise = [], vorschlaege = [];

    /* 1. Kandidaten und wer welche Tür öffnet */
    var kandidaten = spalten.filter(function (s) {
      if (s.art === 'mitarbeiter') return !!M.mitarbeiterVon(p, s.mitarbeiterId);
      return s.art === 'schliessung' && s.typ === 'ez';
    });
    var info = Object.create(null), oeffner = Object.create(null);
    kandidaten.forEach(function (s) {
      var m = s.art === 'mitarbeiter' ? M.mitarbeiterVon(p, s.mitarbeiterId) : null;
      var ber = basen.filter(function (b) { return M.istBerechtigt(wert(b, s)); });
      var sonst = basen.filter(function (b) { var w = wert(b, s); return w === 'plan' || w === 'sperr'; });
      var gruppen = m ? gruppenSpalten.filter(function (g) { return (m.gruppen || []).indexOf(g.gruppeId) !== -1; }) : [];
      info[s.id] = { m: m, ber: ber, sonst: sonst, gruppen: gruppen, name: m ? (m.name || s.kuerzel) : (s.bezeichnung || s.kuerzel || 'Einzelschließung') };
      ber.forEach(function (b) { (oeffner[b.id] = oeffner[b.id] || []).push(s); });
    });
    var ausgeblendet = Array.isArray(p.europlanVorschlaegeAus) ? p.europlanVorschlaegeAus : [];

    /* 2. bis 4.: falten, wo es geht
       Die eigene Tür eines Schlüssels ist die Tür, die er mit den wenigsten
       anderen Schlüsseln teilt - eindeutig. Teilen sich mehrere Schlüssel
       diese Tür (Ehepaar, gemeinsames Büro), haben alle dieselbe eigene Tür:
       ESL ist dann die Summe. Wer eine Tür mit einem Schlüssel teilt, der
       anderswo zu Hause ist oder nicht gefaltet werden kann, bleibt Spalte. */
    var faltbar = [], ohneTuer = [];
    var setVon = function (b) { return oeffner[b.id].map(function (x) { return x.id; }).sort().join(','); };
    var stand = Object.create(null);   /* s.id -> { heim, eigen, geteilt, grund } */
    kandidaten.forEach(function (s) {
      var i = info[s.id], st = { heim: null, eigen: [], geteilt: [], grund: '' };
      stand[s.id] = st;
      if (!i.ber.length) { st.grund = i.sonst.length ? 'sonst' : 'leer'; return; }
      var kleinst = Math.min.apply(null, i.ber.map(function (b) { return oeffner[b.id].length; }));
      var kleinste = i.ber.filter(function (b) { return oeffner[b.id].length === kleinst; });
      var gleicheMenge = kleinste.every(function (b) { return setVon(b) === setVon(kleinste[0]); });
      st.eigen = gleicheMenge ? kleinste : [];
      if (kleinste.length !== 1) { st.grund = gleicheMenge ? 'mehrere' : 'unklar'; return; }
      var heim = kleinste[0];
      st.heim = heim;
      /* Ohne Zylinder gibt es keine Zeile im Bestellformular - ein ESL dort
         ginge verloren. Der Schlüssel bleibt Spalte. */
      if (heim.brauchtZylinder === false) { st.grund = 'ohneZylinder'; return; }
      if (i.sonst.length) { st.grund = 'sonst'; return; }
      if (i.gruppen.some(function (g) { return wert(heim, g) !== 'nein'; })) { st.grund = 'konflikt'; return; }
      st.geteilt = i.ber.filter(function (b) {
        return b.id !== heim.id && !i.gruppen.some(function (g) { return M.istBerechtigt(wert(b, g)); });
      });
      if (st.geteilt.some(function (b) { return wert(b, s) !== 'ja'; })) { st.grund = 'zeit'; return; }
      st.ok = true;
    });
    /* Wer die eigene Tür mit anderen teilt: alle müssen dort zu Hause und
       faltbar sein - und dieselben weiteren Türen öffnen. Ein I steht an der
       Tür und gilt für jeden Eigenschlüssel dort; öffnete nur einer der
       beiden die Haustür, bekäme sie im Europlan der andere mit. */
    var signatur = function (k) {
      var sk = stand[k.id], ik = info[k.id];
      return sk.geteilt.map(function (b) { return b.id; }).sort().join(',') + '|' + ik.gruppen.map(function (g) { return g.id; }).sort().join(',');
    };
    var geaendert = true;
    while (geaendert) {
      geaendert = false;
      kandidaten.forEach(function (s) {
        var st = stand[s.id];
        if (!st.ok) return;
        var fremd = oeffner[st.heim.id].filter(function (k) { var sk = stand[k.id]; return sk.heim && sk.heim.id === st.heim.id && !sk.ok; });
        if (fremd.length) { st.ok = false; st.grund = 'geteilt'; st.mit = fremd; geaendert = true; return; }
        var anders = oeffner[st.heim.id].filter(function (k) { var sk = stand[k.id]; return k.id !== s.id && sk.ok && sk.heim.id === st.heim.id && signatur(k) !== signatur(s); });
        if (anders.length) { st.ok = false; st.grund = 'ungleich'; st.mit = anders; geaendert = true; }
      });
    }
    kandidaten.forEach(function (s) {
      var i = info[s.id], st = stand[s.id];
      if (st.heim && i.m) {
        heimVon[s.id] = st.heim;
        (eigentuemer[st.heim.id] = eigentuemer[st.heim.id] || []).push({ m: i.m, spalte: s, gruppen: i.gruppen });
      }
      if (st.ok) {
        gefaltet[s.id] = true;
        gefaltetArt[s.id] = st.geteilt.length ? 'zentral' : 'einzel';
        if (i.m) (inhaber[st.heim.id] = inhaber[st.heim.id] || []).push({ m: i.m, spalte: s, gruppen: i.gruppen });
        else (ezJeBasis[st.heim.id] = ezJeBasis[st.heim.id] || []).push(s);
        var f = { s: s, m: i.m, name: i.name, heim: st.heim, geteilt: st.geteilt };
        faltbar.push(f);
        (faltJeHeim[st.heim.id] = faltJeHeim[st.heim.id] || []).push(f);
        return;
      }
      /* Nicht gefaltet: warum? */
      if (st.grund === 'leer') {
        if (i.m) hinweise.push('Die Spalte „' + i.name + '“ hat keine einzige Berechtigung - sie steht leer im Plan.');
      } else if (st.grund === 'sonst') {
        hinweise.push('„' + i.name + '“ hat vorgeplante oder gesperrte Felder - sein Schlüssel steht als eigene Spalte im Plan.');
      } else if (st.grund === 'konflikt') {
        hinweise.push('„' + i.name + '“: Die eigene Tür wird auch von seiner Gruppe gesperrt - er steht deshalb als eigene Spalte im Plan, mit allem, was seine Gruppe sperrt.');
      } else if (st.grund === 'zeit') {
        hinweise.push('„' + i.name + '“ hat an einer gemeinsamen Tür eine zeitlich begrenzte oder befristete Berechtigung - sein Schlüssel steht als eigene Spalte im Plan.');
      } else if (st.grund === 'geteilt') {
        hinweise.push('„' + i.name + '“ teilt ' + (st.heim.bezeichnung || st.heim.nummer) + ' mit ' + st.mit.map(function (k) { return info[k.id] ? info[k.id].name : (k.kuerzel || k.bezeichnung); }).join(', ') +
          ', dessen Schlüssel woanders hingehört - sein Schlüssel steht als eigene Spalte im Plan.');
      } else if (st.grund === 'ohneZylinder') {
        hinweise.push('„' + i.name + '“: Seine Tür ' + (st.heim.bezeichnung || st.heim.nummer) + ' hat keinen Zylinder - sein Schlüssel steht als eigene Spalte im Plan.');
      } else if (st.grund === 'ungleich') {
        hinweise.push('„' + i.name + '“ teilt ' + (st.heim.bezeichnung || st.heim.nummer) + ' mit ' + st.mit.map(function (k) { return info[k.id].name; }).join(', ') +
          ', öffnet aber andere weitere Türen - beide Schlüssel stehen als eigene Spalten im Plan.');
      } else if (st.grund === 'mehrere') {
        var eigen = st.eigen;
        if (eigen.length <= 3) {
          /* 5. Zwei oder drei eigene Türen (Wohnung und Keller): gleichschließend?
             Nur, wenn der eigene Schlüssel sie gleich öffnet. Unterscheiden sich
             übergeordnete Schlüssel, nennt der Vorschlag die Folge - beim
             Gleichschließen werden die Kreuze vereinigt. */
          var gleich = eigen.every(function (b) { return wert(b, s) === wert(eigen[0], s); });
          var schluessel = eigen.map(function (b) { return b.id; }).sort().join(',');
          if (gleich && ausgeblendet.indexOf(schluessel) === -1 && !vorschlaege.some(function (v) { return v.schluessel === schluessel; })) {
            var folgen = [];
            spalten.forEach(function (x) {
              if (x.id === s.id) return;
              var offen = eigen.filter(function (b) { return wert(b, x) !== 'nein'; });
              if (!offen.length || offen.length === eigen.length) return;
              eigen.forEach(function (b) {
                if (wert(b, x) === 'nein') folgen.push((x.kuerzel || x.bezeichnung || 'Spalte') + ' öffnet dann auch ' + (b.bezeichnung || b.nummer));
              });
            });
            vorschlaege.push({ schluessel: schluessel, spalteId: s.id, name: i.name, tueren: eigen, folgen: folgen });
          } else if (!gleich) {
            hinweise.push('„' + i.name + '“ öffnet ' + eigen.map(function (b) { return b.bezeichnung || b.nummer; }).join(' und ') + ' als einziger, aber nicht gleich (z. B. eine befristet) - sein Schlüssel steht als eigene Spalte im Plan.');
          }
        } else {
          hinweise.push('„' + i.name + '“ öffnet ' + eigen.length + ' Türen als einziger - sein Schlüssel steht als eigene Spalte im Plan (wie ein Hausmeisterschlüssel).');
        }
      }
      /* Ein reiner Schlüssel ohne eigene Tür: gleiche werden unten zusammengefasst */
      if ((st.grund === 'unklar' || st.grund === 'mehrere' || st.grund === 'geteilt') && !i.sonst.length && !i.gruppen.length &&
          i.ber.every(function (b) { return wert(b, s) === 'ja'; })) {
        ohneTuer.push({ s: s, m: i.m, name: i.name, ber: i.ber });
      }
    });

    /* 3. Zentralgruppen: Türen mit denselben Eigenschlüsseln */
    var jeTuer = Object.create(null);
    faltbar.forEach(function (f) { f.geteilt.forEach(function (b) { (jeTuer[b.id] = jeTuer[b.id] || []).push(f); }); });
    var autoGruppen = [], nachMitgliedern = Object.create(null);
    basen.forEach(function (b) {
      var fs = jeTuer[b.id];
      if (!fs) return;
      var key = fs.map(function (f) { return f.s.id; }).sort().join(',');
      var g = nachMitgliedern[key];
      if (!g) {
        g = nachMitgliedern[key] = { id: 'auto-' + kurzHash(key), mitglieder: fs.slice(), zentral: [] };
        autoGruppen.push(g);
      }
      g.zentral.push(b);
    });
    /* Öffnen die Mitglieder mehrerer Gruppen zusammen eine Tür (die Haustür
       für Verwaltung und Technik), steht sie mit Z in jeder dieser Gruppen -
       keine eigene Spalte dafür. Größte zuerst, damit auch geschachtelte
       Gruppen aufgehen. */
    var mengeVon = function (g) { return g.mitglieder.map(function (f) { return f.s.id; }); };
    autoGruppen.slice().sort(function (x, y) { return y.mitglieder.length - x.mitglieder.length; }).forEach(function (g) {
      var ids = mengeVon(g);
      var teile = autoGruppen.filter(function (h) {
        if (h === g) return false;
        var hi = mengeVon(h);
        return hi.length < ids.length && hi.every(function (id) { return ids.indexOf(id) !== -1; });
      });
      if (teile.length < 2) return;
      var abgedeckt = Object.create(null);
      teile.forEach(function (h) { mengeVon(h).forEach(function (id) { abgedeckt[id] = true; }); });
      if (!ids.every(function (id) { return abgedeckt[id]; })) return;
      teile.forEach(function (h) { g.zentral.forEach(function (b) { if (h.zentral.indexOf(b) === -1) h.zentral.push(b); }); });
      autoGruppen.splice(autoGruppen.indexOf(g), 1);
    });
    autoGruppen.forEach(function (g) { g.zentral.sort(function (x, y) { return basen.indexOf(x) - basen.indexOf(y); }); });
    /* Gleiche Schlüssel ohne eigene Tür (z. B. mehrere Reinigungskräfte mit
       denselben Kreuzen): eine Spalte, Menge = alle ihre Schlüssel */
    var nachTueren = Object.create(null), gleicheReihe = [];
    ohneTuer.forEach(function (o) {
      var key = o.ber.map(function (b) { return b.id; }).join(',');
      if (!nachTueren[key]) { nachTueren[key] = []; gleicheReihe.push(key); }
      nachTueren[key].push(o);
    });
    gleicheReihe.forEach(function (key) {
      var liste = nachTueren[key];
      if (liste.length < 2) return;
      var g = { id: 'auto-' + kurzHash('gleich:' + liste.map(function (o) { return o.s.id; }).sort().join(',')), gleich: true,
                mitglieder: liste.map(function (o) { return { s: o.s, m: o.m, name: o.name, heim: null, geteilt: o.ber }; }),
                zentral: liste[0].ber.slice() };
      liste.forEach(function (o) { gefaltet[o.s.id] = true; gefaltetArt[o.s.id] = 'gleich'; });
      autoGruppen.push(g);
    });
    autoGruppen.forEach(function (g) {
      g.menge = g.gleich ? g.mitglieder.reduce(function (sum, f) {
        return sum + (f.m ? M.mitarbeiterMedienAnzahl(f.m) : M.medienAnzahl(p, f.s));
      }, 0) : 0;
    });
    /* Namen: gespeichert (vom Anwender geändert) oder aus den Türen; Nummern Z1, Z2 … */
    var namen = (p.europlanNamen && typeof p.europlanNamen === 'object') ? p.europlanNamen : {};
    var vergeben = Object.create(null);
    spalten.forEach(function (s) { if (s.kuerzel) vergeben[String(s.kuerzel).toUpperCase()] = true; });
    autoGruppen.forEach(function (g) { var n = namen[g.id]; if (n && n.nummer) vergeben[String(n.nummer).toUpperCase()] = true; });
    var lfd = 1;
    autoGruppen.forEach(function (g) {
      var n = namen[g.id] || {};
      var tuerNamen = g.gleich ? g.mitglieder.map(function (f) { return f.name; }) : g.zentral.map(function (b) { return b.bezeichnung || b.nummer || '?'; });
      g.vorschlagName = tuerNamen.slice(0, 3).join(', ') + (tuerNamen.length > 3 ? ' …' : '');
      g.name = String(n.name || '').trim() || g.vorschlagName;
      var nummer = String(n.nummer || '').trim();
      if (!nummer) {
        while (vergeben['Z' + lfd]) lfd++;
        nummer = 'Z' + lfd; vergeben[nummer] = true;
      }
      g.nummer = nummer;
    });

    return { spalten: spalten, tueren: tueren, basen: basen, basisVon: basisVon, gruppenSpalten: gruppenSpalten,
             inhaber: inhaber, eigentuemer: eigentuemer, heimVon: heimVon, gefaltet: gefaltet, gefaltetArt: gefaltetArt,
             ezJeBasis: ezJeBasis, faltJeHeim: faltJeHeim, faltbar: faltbar, autoGruppen: autoGruppen, vorschlaege: vorschlaege,
             hinweise: hinweise, wert: wert };
  }

  /* Hat ein Mitarbeiter eine eigene Spalte im Plan? */
  function eigeneSpalte(p, m) {
    return (p.schliessungen || []).filter(function (s) { return s.art === 'mitarbeiter' && s.mitarbeiterId === m.id; })[0] || null;
  }

  /* Was sperrt der Schlüssel eines Mitarbeiters an einer Tür? Die eigene Spalte
     und die Spalten seiner Gruppen zusammen: berechtigt, wenn eine es ist;
     vorgeplant, wenn eine es ist und keine berechtigt; sonst der eigene Wert. */
  function schluesselWert(p, a, m, eigene, t) {
    var werte = [];
    if (eigene) werte.push(M.getBerechtigung(p, t.id, eigene.id));
    a.gruppenSpalten.forEach(function (g) { if ((m.gruppen || []).indexOf(g.gruppeId) !== -1) werte.push(M.getBerechtigung(p, t.id, g.id)); });
    var beste = werte[0] || 'nein';
    werte.forEach(function (w) {
      if (M.istBerechtigt(w)) { if (!M.istBerechtigt(beste)) beste = w; }
      else if (w === 'plan' && !M.istBerechtigt(beste)) beste = 'plan';
    });
    return beste;
  }

  /* Menge einer Gruppenspalte: die Medien der Mitglieder ohne eigene Spalte -
   * sie bekommen reine Gruppenschlüssel (sperren nur Z und M der Gruppe). */
  function gruppenMenge(p, g) {
    var mitglieder = M.gruppenMitglieder(p, g.gruppeId);
    if (!mitglieder.length) return M.medienBereinigen(g.medien).reduce(function (sum, x) { return sum + x.anzahl; }, 0);
    /* Ein Schlüssel ist genau eine Spalte: Wer in mehreren Gruppen ist, steht
       im Europlan mit eigener Spalte und zählt hier nicht mit. */
    return mitglieder.filter(function (m) { return !eigeneSpalte(p, m) && gruppenSpaltenVon(p, m).length < 2; })
      .reduce(function (sum, m) { return sum + M.mitarbeiterMedienAnzahl(m); }, 0);
  }
  function gruppenSpaltenVon(p, m) {
    return (p.schliessungen || []).filter(function (s) { return s.art === 'gruppe' && (m.gruppen || []).indexOf(s.gruppeId) !== -1; });
  }

  function eslVon(p, a, basis) {
    var summe = 0, da = false;
    (a.inhaber[basis.id] || []).forEach(function (i) { summe += M.mitarbeiterMedienAnzahl(i.m); da = true; });
    (a.ezJeBasis[basis.id] || []).forEach(function (s) { summe += M.medienAnzahl(p, s); da = true; });
    if (da) return summe;
    return basis.eigenschluesselVorgeplant ? 0 : null;
  }

  function schlNrEindeutig(p, spalten) {
    var zahl = Object.create(null);
    spalten.forEach(function (sp) { var k = String(sp.schlNr || '').toUpperCase(); if (k) zahl[k] = (zahl[k] || 0) + 1; });
    var vergeben = Object.create(null);
    spalten.forEach(function (sp) {
      var k = String(sp.schlNr || '').toUpperCase();
      if (k && zahl[k] > 1 && sp.spalte && sp.spalte.kuerzel && String(sp.spalte.kuerzel).toUpperCase() !== k) sp.schlNr = sp.spalte.kuerzel;
    });
    spalten.forEach(function (sp) {
      var basis = String(sp.schlNr || ''), k = basis.toUpperCase(), n = 0;
      if (!k) return;
      while (vergeben[k]) { n++; k = (basis + anhang(n)).toUpperCase(); }
      if (n) sp.schlNr = basis + anhang(n);
      vergeben[k] = true;
    });
    return spalten;
  }
  /* a … z, aa, ab … : Jede Zahl gibt einen anderen Anhang. Vorher blieb
     es ab der 27. gleichen Nummer bei „z“, und die Schleife lief endlos
     (Bestellformular und Schließplan-PDF hingen). */
  function anhang(n) {
    var s = '';
    while (n > 0) { n--; s = String.fromCharCode(97 + n % 26) + s; n = Math.floor(n / 26); }
    return s;
  }

  /* --- Der Europlan ------------------------------------------------------- */
  function europlan(p) {
    var a = analyse(p);
    var spalten = a.spalten.filter(function (s) { return !a.gefaltet[s.id]; }).map(function (s) {
      var gruppe = istGruppe(s);
      var heim = a.heimVon[s.id];
      return {
        id: s.id, spalte: s, art: gruppe ? 'gruppe' : 'schluessel',
        schlNr: (heim && M.zylinderNummer(p, heim)) || s.kuerzel || '', funktion: s.bezeichnung || '',
        menge: gruppe ? gruppenMenge(p, s) : M.medienAnzahl(p, s),
        mitglieder: gruppe ? M.gruppenMitglieder(p, s.gruppeId) : M.spaltenMitglieder(p, s)
      };
    });
    /* Zwei Schlüssel mit derselben Schl.Nr. hält der Hersteller für einen:
       Die Türnummer als Schl.Nr. bekommt nur, wer sie allein hätte. */
    schlNrEindeutig(p, spalten);
    /* Personen ohne eigene Spalte in mehreren Gruppen: Ihr Schlüssel öffnet
       die Türen aller ihrer Gruppen - das ist ein eigener Schlüssel, also
       eine eigene Spalte (sonst stünde er in jeder Gruppe einmal). */
    var virtuelle = (p.mitarbeiter || []).filter(function (m) { return !eigeneSpalte(p, m) && gruppenSpaltenVon(p, m).length >= 2; }).map(function (m) {
      var id = 'ma:' + m.id;
      return { id: id, art: 'schluessel', virtuell: true, mitarbeiter: m,
               spalte: { id: id, art: 'mitarbeiter', virtuell: true, mitarbeiterId: m.id, kuerzel: M.kuerzelAus(m.name || ''), bezeichnung: m.name || '' },
               schlNr: M.kuerzelAus(m.name || ''), funktion: m.name || '', menge: M.mitarbeiterMedienAnzahl(m), mitglieder: [m] };
    });
    if (virtuelle.length) {
      var ersteGruppe = -1;
      spalten.forEach(function (sp, i) { if (ersteGruppe === -1 && sp.art === 'gruppe') ersteGruppe = i; });
      var vor = ersteGruppe === -1 ? spalten.length : ersteGruppe;
      spalten = spalten.slice(0, vor).concat(virtuelle).concat(spalten.slice(vor));
    }
    /* Zentralgruppen: hinter der letzten angelegten Gruppe, sonst am Ende */
    var autoSpalten = a.autoGruppen.map(function (g) {
      return {
        id: g.id, auto: g, art: 'gruppe',
        spalte: { id: g.id, art: 'gruppe', auto: true, kuerzel: g.nummer, bezeichnung: g.name },
        schlNr: g.nummer, funktion: g.name, menge: g.menge || 0,
        mitglieder: g.mitglieder.map(function (f) { return f.m || { name: f.name }; })
      };
    });
    if (autoSpalten.length) {
      var nachGruppe = -1;
      spalten.forEach(function (sp, i) { if (sp.art === 'gruppe') nachGruppe = i; });
      var stelle = nachGruppe === -1 ? spalten.length : nachGruppe + 1;
      spalten = spalten.slice(0, stelle).concat(autoSpalten).concat(spalten.slice(stelle));
    }
    schlNrEindeutig(p, spalten);
    var zeilen = [];
    M.tuerenGruppiert(p).forEach(function (g) {
      g.tueren.forEach(function (t) {
        var basis = a.basisVon[t.id] || t;
        var mitlaeufer = basis.id !== t.id;
        var inh = a.inhaber[basis.id] || [];
        var zellen = Object.create(null);
        spalten.forEach(function (sp) {
          if (sp.auto) {
            var zentral = sp.auto.zentral.some(function (b) { return b.id === basis.id; });
            /* Hat die Tür selbst Eigenschlüssel, sperrt die Gruppe sie mit: M */
            zellen[sp.id] = zentral ? ((a.faltJeHeim[basis.id] || []).length || (a.ezJeBasis[basis.id] || []).length ? 'M' : 'Z')
              : (!mitlaeufer && sp.auto.mitglieder.some(function (f) { return f.heim && f.heim.id === basis.id; }) ? 'I' : '');
            return;
          }
          var w = M.getBerechtigung(p, t.id, sp.id), z = '';
          /* Eigene Spalte eines Gruppenmitglieds: sein Schlüssel sperrt auch die
             Zentralzylinder seiner Gruppen - die Spalte muss sie zeigen */
          if (sp.spalte.art === 'mitarbeiter') {
            var mitarbeiter = M.mitarbeiterVon(p, sp.spalte.mitarbeiterId);
            if (mitarbeiter) w = schluesselWert(p, a, mitarbeiter, sp.spalte, t);
          }
          if (sp.art === 'gruppe') {
            if (M.istBerechtigt(w)) z = (inh.length || (a.ezJeBasis[basis.id] || []).length) ? 'M' : 'Z';
            else if (w === 'plan') z = 'O';
            else if (!mitlaeufer && inh.some(function (i) { return i.gruppen.some(function (gg) { return gg.id === sp.id; }); })) z = 'I';
          } else {
            if (M.istBerechtigt(w)) z = 'X';
            else if (w === 'plan') z = 'O';
          }
          zellen[sp.id] = z;
        });
        positionsZeilen(p, t, zeilen, {
          tuer: t, basis: basis, mitlaeufer: mitlaeufer, bereich: g.titel,
          zylNr: M.zylinderNummer(p, t),
          esl: mitlaeufer ? null : eslVon(p, a, basis),
          inhaber: inh, eigenschluessel: a.ezJeBasis[basis.id] || [],
          zellen: zellen
        });
      });
    });
    return { spalten: spalten, zeilen: zeilen, hinweise: a.hinweise, vorschlaege: a.vorschlaege, autoGruppen: a.autoGruppen, analyse: a };
  }

  /* Eine Tür, deren Zylinder verschiedene Längen brauchen, steht mit einer
   * Zeile je Länge im Plan: dieselbe Zyl.Nr. (gleichschließend), dieselben
   * Zeichen, eigene Stückzahl und eigener Type. Die Eigenschlüssel (ESL)
   * stehen nur in der ersten Zeile - sie werden einmal bestellt. */
  function positionsZeilen(p, t, zeilen, gemeinsam) {
    var positionen = M.zylinderPositionen(t);
    positionen.forEach(function (pos, i) {
      var zeile = {};
      Object.keys(gemeinsam).forEach(function (k) { zeile[k] = gemeinsam[k]; });
      zeile.stk = pos.stk;
      zeile.position = pos;
      zeile.teil = i > 0;
      zeile.teile = positionen.length;
      if (i > 0) zeile.esl = null;
      zeile.produktcode = M.produktcode(p, t, pos);
      zeile.bauform = M.bauformKurz(t);
      zeile.laenge = M.laengenText(t, pos);
      zeile.aussen = pos.aussen; zeile.innen = pos.innen;
      zeile.ausfuehrung = M.ausfuehrungText(t);
      zeile.ohneZylinder = t.brauchtZylinder === false;
      zeilen.push(zeile);
    });
  }

  /* --- Bestellübersicht ------------------------------------------------------
   * Zylinder zusammengefasst nach System, Bauform, Länge und Ausführung, mit
   * den Türen, an die sie gehören; dazu die Schlüssel je Spalte mit Menge und
   * die Eigenschlüssel je Zyl.Nr. Grundlage ist der Europlan - so stimmen
   * Plan und Bestellung immer überein. */
  function bestellung(p) {
    var plan = europlan(p);
    var gruppen = Object.create(null), reihe = [];
    var luecken = [];
    plan.zeilen.forEach(function (z) {
      var t = z.tuer;
      if (t.brauchtZylinder === false) return;
      if (!z.teil) {
        var fehlt = M.zylinderLuecken(t);
        if (fehlt.length) luecken.push({ tuer: t, fehlt: fehlt });
      }
      var sysId = M.tuerSystemId ? M.tuerSystemId(p, t) : '';
      var system = sysId ? ((K && K.systemLabel && K.systemLabel(sysId)) || sysId) : '';
      var schluessel = [system, z.bauform, z.aussen, z.innen, z.ausfuehrung].join('|');
      var g = gruppen[schluessel];
      if (!g) {
        g = gruppen[schluessel] = { system: system, bauform: z.bauform, bauformLang: t.zylinderBauform || '', aussen: z.aussen || '', innen: z.innen || '',
          laenge: z.laenge || '', ausfuehrung: z.ausfuehrung || '', stk: 0, tueren: [], unvollstaendig: false,
          brauchtAussen: M.zylinderBrauchtLaenge(t, 'aussen'), brauchtInnen: M.zylinderBrauchtLaenge(t, 'innen') };
        reihe.push(g);
      }
      g.stk += z.stk;
      var nr = t.nummer || t.bezeichnung || '?';
      if (g.tueren.indexOf(nr) === -1) g.tueren.push(nr);
      if (!z.bauform || (M.zylinderBrauchtLaenge(t, 'aussen') && !z.aussen) || (M.zylinderBrauchtLaenge(t, 'innen') && !z.innen)) g.unvollstaendig = true;
    });
    function zahl(v) { var n = parseFloat(String(v || '').replace(',', '.')); return isFinite(n) ? n : 9999; }
    reihe.sort(function (a, b) {
      return String(a.system).localeCompare(String(b.system), 'de') || (a.unvollstaendig - b.unvollstaendig) ||
        String(a.bauform).localeCompare(String(b.bauform), 'de') || (zahl(a.aussen) - zahl(b.aussen)) || (zahl(a.innen) - zahl(b.innen)) ||
        String(a.ausfuehrung).localeCompare(String(b.ausfuehrung), 'de');
    });
    var schluessel = plan.spalten.map(function (sp) {
      return { schlNr: sp.schlNr || '', funktion: sp.funktion || '', menge: sp.menge || 0, art: sp.art };
    });
    var eigene = [];
    plan.zeilen.forEach(function (z) {
      if (z.teil || z.mitlaeufer || z.esl === null || z.esl === undefined) return;
      eigene.push({ zylNr: z.zylNr, tuer: z.tuer.nummer || z.tuer.bezeichnung || '', raum: z.tuer.bezeichnung || '', menge: z.esl,
                    inhaber: (z.inhaber || []).map(function (i) { return i.m.name; }).join(', ') });
    });
    var summe = function (liste) { return liste.reduce(function (s, x) { return s + (x.stk !== undefined ? x.stk : x.menge || 0); }, 0); };
    return {
      zylinder: reihe, schluessel: schluessel, eigenschluessel: eigene, luecken: luecken,
      summeZylinder: summe(reihe), summeSchluessel: schluessel.reduce(function (s, x) { return s + x.menge; }, 0) + eigene.reduce(function (s, x) { return s + x.menge; }, 0),
      plan: plan
    };
  }

  /* --- Der Kreuzschließplan als Schlüsselliste („oldschool“) ---------------
   * Jeder Schlüssel eine Spalte, Gruppen aufgelöst in die Schlüssel ihrer
   * Mitglieder. X, wo der Schlüssel tatsächlich sperrt. */
  function kreuzplan(p) {
    var a = analyse(p);
    var spalten = [];
    a.spalten.forEach(function (s) {
      var direkt = (s.art === 'schliessung' && a.gefaltetArt[s.id] !== 'einzel')
        || (s.art === 'gruppe' && !M.gruppenMitglieder(p, s.gruppeId).length)          /* Gruppe ohne Mitglieder: ein Gruppenschlüssel */
        || (s.art === 'mitarbeiter' && !M.mitarbeiterVon(p, s.mitarbeiterId));          /* Mitarbeiter gelöscht, Spalte bewusst behalten */
      if (direkt) {
        spalten.push({ id: s.id, spalte: s, art: 'schluessel', schlNr: s.kuerzel || '', funktion: s.bezeichnung || '',
                       menge: M.medienAnzahl(p, s), zelle: function (t) { return M.getBerechtigung(p, t.id, s.id); } });
      }
    });
    (p.mitarbeiter || []).forEach(function (m) {
      var eigene = eigeneSpalte(p, m);
      var gruppenSp = a.gruppenSpalten.filter(function (g) { return (m.gruppen || []).indexOf(g.gruppeId) !== -1; });
      if (!eigene && !gruppenSp.length) return;    /* bekommt nichts */
      var heimTuer = eigene ? (a.heimVon[eigene.id] || null) : null;
      spalten.push({
        id: 'ma:' + m.id, mitarbeiter: m, art: 'schluessel',
        schlNr: (heimTuer && M.zylinderNummer(p, heimTuer)) || (eigene && eigene.kuerzel) || M.kuerzelAus(m.name || ''),
        funktion: m.name || '', menge: M.mitarbeiterMedienAnzahl(m),
        zelle: function (t) { return schluesselWert(p, a, m, eigene, t); }
      });
    });
    schlNrEindeutig(p, spalten);
    var zeilen = [];
    M.tuerenGruppiert(p).forEach(function (g) {
      g.tueren.forEach(function (t) {
        var basis = a.basisVon[t.id] || t, mitlaeufer = basis.id !== t.id;
        var zellen = Object.create(null);
        spalten.forEach(function (sp) {
          var w = sp.zelle(t);
          zellen[sp.id] = M.istBerechtigt(w) ? 'X' : (w === 'plan' ? 'O' : '');
        });
        var ez = (a.ezJeBasis[basis.id] || []).filter(function (s) { return a.gefaltetArt[s.id] === 'einzel'; });
        var esl = mitlaeufer ? null : (ez.length ? ez.reduce(function (sum, s) { return sum + M.medienAnzahl(p, s); }, 0) : (basis.eigenschluesselVorgeplant ? 0 : null));
        positionsZeilen(p, t, zeilen, { tuer: t, basis: basis, mitlaeufer: mitlaeufer, bereich: g.titel, zylNr: M.zylinderNummer(p, t),
                      esl: esl, zellen: zellen });
      });
    });
    return { spalten: spalten, zeilen: zeilen, hinweise: a.hinweise, analyse: a };
  }

  /* --- Bearbeiten im Europlan --------------------------------------------- */
  /* Welche Zeichen sind in dieser Zelle möglich? */
  function moeglicheZeichen(p, tuerId, spalteId) {
    if (/^ma:/.test(String(spalteId))) return ['', 'X', 'O'];
    if (/^auto-/.test(String(spalteId))) {
      var tt = M.tuerVon(p, tuerId);
      if (!tt) return [];
      var aa = analyse(p), bb = M.basisTuer(p, tt) || tt;
      var gg = aa.autoGruppen.filter(function (x) { return x.id === spalteId; })[0];
      if (!gg) return [];
      if (gg.gleich) return ['', 'Z'];
      /* Hat die Tür eigene Schlüssel, sperrt die Gruppe sie mit (M) */
      var eigene = (aa.faltJeHeim[bb.id] || []).length || (aa.ezJeBasis[bb.id] || []).length;
      var zm = eigene ? 'M' : 'Z';
      if (M.istMitlaeufer(p, tt) || gg.zentral.some(function (b) { return b.id === bb.id; })) return ['', zm];
      return (aa.faltJeHeim[bb.id] || []).length ? ['', 'I', 'M'] : ['', 'Z'];
    }
    var s = (p.schliessungen || []).filter(function (x) { return x.id === spalteId; })[0];
    var t = M.tuerVon(p, tuerId);
    if (!s || !t) return [];
    if (!istGruppe(s)) return ['', 'X', 'O'];
    /* Sperrt die Gruppe diese Tür, steht da M, wenn die Tür einen Eigenschlüssel
       hat, der nicht zu dieser Gruppe gehört (oder eine Einzelschließung) -
       sonst Z. Ein Inhaber aus dieser Gruppe bekommt dann eine eigene Spalte. */
    var zm = gruppeSperrt(p, t, s);
    return M.istMitlaeufer(p, t) ? ['', zm, 'O'] : ['', 'I', zm, 'O'];
  }

  /* Welches Zeichen zeigt eine Gruppenspalte, wenn die Gruppe diese Tür sperrt? */
  function gruppeSperrt(p, t, s) {
    var a = analyse(p);
    var basis = M.basisTuer(p, t) || t;
    var fremdeInhaber = (a.eigentuemer[basis.id] || []).filter(function (i) { return (i.m.gruppen || []).indexOf(s.gruppeId) === -1; });
    var ez = a.ezJeBasis[basis.id] || [];
    return (fremdeInhaber.length || ez.length) ? 'M' : 'Z';
  }

  /**
   * Zeichen einer Zelle setzen. Rückgabe { ok, braucht, text }:
   * braucht === 'inhaber' heißt: Für ein I an einer Tür ohne Inhaber muss
   * ein Mitarbeiter angelegt werden - optionen.inhaber = { name, anzahl, typ }.
   */
  function zelleSetzen(p, tuerId, spalteId, zeichen, optionen) {
    optionen = optionen || {};
    if (/^auto-/.test(String(spalteId))) return zentralZelleSetzen(p, tuerId, spalteId, zeichen);
    if (/^ma:/.test(String(spalteId))) {
      /* Person ohne eigene Spalte: Ein X oder O bekommt sie in einer eigenen
         Spalte; was über ihre Gruppen kommt, ändert man in der Gruppe. */
      var ma = M.mitarbeiterVon(p, String(spalteId).slice(3)), tu = M.tuerVon(p, tuerId);
      if (!ma || !tu) return { ok: false, text: 'Tür oder Person nicht gefunden.' };
      var zz = String(zeichen || '').toUpperCase();
      var gruppen = gruppenSpaltenVon(p, ma).filter(function (g) { return M.istBerechtigt(M.getBerechtigung(p, tu.id, g.id)); });
      if (!zz && gruppen.length) return { ok: false, text: ma.name + ' öffnet diese Tür über ' + gruppen.map(function (g) { return g.bezeichnung || g.kuerzel; }).join(', ') + ' - bitte dort ändern.' };
      var eigen = eigeneSpalte(p, ma) || M.spalteFuer(p, 'mitarbeiter', ma.id);
      M.berechtigungSetzenVerbund(p, tu.id, eigen.id, zz === 'X' ? 'ja' : (zz === 'O' ? 'plan' : 'nein'));
      return { ok: true, hinweis: ma.name + ' hat dafür eine eigene Spalte im Kreuzschließplan bekommen.' };
    }
    var s = (p.schliessungen || []).filter(function (x) { return x.id === spalteId; })[0];
    var t = M.tuerVon(p, tuerId);
    if (!s || !t) return { ok: false, text: 'Tür oder Spalte nicht gefunden.' };
    zeichen = String(zeichen || '').toUpperCase();
    if (!istGruppe(s)) {
      M.berechtigungSetzenVerbund(p, t.id, s.id, zeichen === 'X' ? 'ja' : (zeichen === 'O' ? 'plan' : 'nein'));
      return { ok: true };
    }
    var basis = M.basisTuer(p, t) || t;
    var a = analyse(p);
    var inh = a.eigentuemer[basis.id] || [];
    if (zeichen === 'Z' || zeichen === 'M') {
      M.berechtigungSetzenVerbund(p, t.id, s.id, 'ja');
      /* Inhaber, die dieser Gruppe angehören, würden I und Z in einer Zelle
         brauchen. Sie bleiben in der Gruppe (ihr Schlüssel sperrt weiter die
         Zentralzylinder) und stehen als eigene Spalte im Plan - die zeigt
         dann alles, was ihr Schlüssel sperrt. Vorher verließen sie die Gruppe
         und verloren still die Haustür. */
      var eigeneInhaber = inh.filter(function (i) { return (i.m.gruppen || []).indexOf(s.gruppeId) !== -1; });
      if (eigeneInhaber.length) {
        return { ok: true, hinweis: eigeneInhaber.map(function (i) { return i.m.name; }).join(', ') +
          ' behält den Eigenschlüssel und steht jetzt als eigene Spalte im Plan - mit allem, was die Gruppe sperrt. Die Gruppe sperrt diese Tür mit (' + gruppeSperrt(p, t, s) + ').' };
      }
      return { ok: true };
    }
    if (zeichen === 'O') { M.berechtigungSetzenVerbund(p, t.id, s.id, 'plan'); return { ok: true }; }
    if (zeichen === 'I') {
      if (basis.id !== t.id) return { ok: false, text: 'Der Eigenschlüssel wird an der Haupttür ' + (basis.nummer || '') + ' geführt.' };
      if (!inh.length && !optionen.inhaber) return { ok: false, braucht: 'inhaber' };
      M.berechtigungSetzenVerbund(p, t.id, s.id, 'nein');
      if (inh.length) {
        inh.forEach(function (i) { if ((i.m.gruppen || []).indexOf(s.gruppeId) === -1) i.m.gruppen.push(s.gruppeId); });
        return { ok: true };
      }
      inhaberAnlegen(p, t, s.gruppeId, optionen.inhaber);
      return { ok: true };
    }
    /* leer */
    var jetzt = M.getBerechtigung(p, t.id, s.id);
    if (jetzt !== 'nein') { M.berechtigungSetzenVerbund(p, t.id, s.id, 'nein'); return { ok: true }; }
    /* Nur wer dort mit I stand (gefaltet und in dieser Gruppe), verlässt sie */
    (a.inhaber[basis.id] || []).forEach(function (i) {
      if (i.gruppen.some(function (g) { return g.id === s.id; })) i.m.gruppen = (i.m.gruppen || []).filter(function (g) { return g !== s.gruppeId; });
    });
    return { ok: true };
  }

  /* Zelle einer Zentralgruppe: Sie besteht aus den Kreuzen ihrer Mitglieder
   * im Kreuzschließplan. Z setzt das Kreuz bei allen Mitgliedern, leer nimmt
   * es weg; I nimmt den Eigenschlüssel der Tür in die Gruppe auf (Kreuze an
   * allen Zentralzylindern der Gruppe), leer an einer I-Tür nimmt ihn heraus. */
  function zentralZelleSetzen(p, tuerId, spalteId, zeichen) {
    var t = M.tuerVon(p, tuerId);
    var a = analyse(p);
    var g = a.autoGruppen.filter(function (x) { return x.id === spalteId; })[0];
    if (!t || !g) return { ok: false, text: 'Tür oder Spalte nicht gefunden.' };
    zeichen = String(zeichen || '').toUpperCase();
    var basis = M.basisTuer(p, t) || t;
    function alle(b, wert) { g.mitglieder.forEach(function (f) { M.berechtigungSetzenVerbund(p, b.id, f.s.id, wert); }); }
    var istZentral = g.zentral.some(function (b) { return b.id === basis.id; });
    var mitglied = g.mitglieder.filter(function (f) { return f.heim && f.heim.id === basis.id; });
    if (zeichen === 'Z' || zeichen === 'M') {
      alle(basis, 'ja');
      return { ok: true };
    }
    if (zeichen === 'I') {
      if (g.gleich) return { ok: false, text: 'Diese Spalte fasst gleiche Schlüssel ohne eigene Tür zusammen - hier gibt es kein I.' };
      var neu = (a.faltJeHeim[basis.id] || []).filter(function (f) { return !g.mitglieder.some(function (x) { return x.s.id === f.s.id; }); });
      if (!neu.length) return { ok: false, text: 'An dieser Tür gibt es keinen Eigenschlüssel, der in die Gruppe kommen könnte. Legen Sie die Person im Kreuzschließplan an.' };
      neu.forEach(function (f) { g.zentral.forEach(function (b) { M.berechtigungSetzenVerbund(p, b.id, f.s.id, 'ja'); }); });
      return { ok: true };
    }
    if (istZentral) { alle(basis, 'nein'); return { ok: true }; }
    if (mitglied.length) {
      mitglied.forEach(function (f) { g.zentral.forEach(function (b) { M.berechtigungSetzenVerbund(p, b.id, f.s.id, 'nein'); }); });
      return { ok: true, hinweis: mitglied.map(function (f) { return f.name; }).join(', ') + ' öffnet die Türen dieser Gruppe nicht mehr.' };
    }
    return { ok: true };
  }

  /* Name und Schl.Nr. einer Zentralgruppe ändern (leer = wie vorgeschlagen) */
  function zentralBenennen(p, spalteId, name, nummer) {
    if (!/^auto-[a-z0-9]+$/.test(String(spalteId))) return false;
    if (!p.europlanNamen || typeof p.europlanNamen !== 'object' || Array.isArray(p.europlanNamen)) p.europlanNamen = {};
    name = String(name || '').trim().slice(0, 80); nummer = String(nummer || '').trim().slice(0, 10);
    if (!name && !nummer) delete p.europlanNamen[spalteId];
    else p.europlanNamen[spalteId] = { name: name, nummer: nummer };
    return true;
  }

  /* Vorschlag „gleichschließend“ übernehmen oder nicht mehr zeigen */
  function vorschlagUebernehmen(p, schluessel) {
    var ids = String(schluessel || '').split(',').filter(Boolean);
    var tueren = ids.map(function (id) { return M.tuerVon(p, id); }).filter(Boolean);
    if (tueren.length < 2) return false;
    /* Die Tür, die im Plan zuerst steht, wird Haupttür */
    var reihe = (p.tueren || []).filter(function (t) { return ids.indexOf(t.id) !== -1; });
    var haupt = reihe[0];
    var ok = true;
    reihe.slice(1).forEach(function (t) { if (!M.gleichschliessendSetzen(p, t.id, haupt.id)) ok = false; });
    return ok;
  }
  function vorschlagAusblenden(p, schluessel) {
    if (!Array.isArray(p.europlanVorschlaegeAus)) p.europlanVorschlaegeAus = [];
    if (p.europlanVorschlaegeAus.indexOf(schluessel) === -1) p.europlanVorschlaegeAus.push(String(schluessel).slice(0, 400));
    return true;
  }

  /* Inhaber des Eigenschlüssels einer Tür anlegen: Mitarbeiter mit Medien,
   * Gruppenzugehörigkeit, eigener Spalte und Berechtigung an der Schließung. */
  function inhaberAnlegen(p, tuer, gruppeId, angaben) {
    angaben = angaben || {};
    var basis = M.basisTuer(p, tuer) || tuer;
    var anzahl = parseInt(angaben.anzahl, 10);
    if (!isFinite(anzahl) || anzahl < 1) anzahl = 1;
    var m = M.neuerMitarbeiter({
      name: String(angaben.name || ('Inhaber ' + (basis.nummer || basis.bezeichnung || ''))).trim(),
      funktion: String(angaben.funktion || ''),
      gruppen: gruppeId ? [gruppeId] : [],
      medien: [{ typ: String(angaben.typ || ''), anzahl: anzahl }]
    });
    p.mitarbeiter.push(m);
    var s = M.spalteFuer(p, 'mitarbeiter', m.id);
    s.kuerzel = M.kuerzelEindeutig(p, String(basis.nummer || '').trim() || s.kuerzel, s.id);
    M.berechtigungSetzenVerbund(p, basis.id, s.id, 'ja');
    return m;
  }

  /* ESL (Eigenschlüssel-Stückzahl) einer Tür setzen. null = kein Eigenschlüssel,
   * 0 = vorgeplant. Gibt es Inhaber, wird ihre Medienzahl gesetzt (bei mehreren
   * der erste, oder optionen.mitarbeiterId); sonst eine Einzelschließung (EZ). */
  function eslSetzen(p, tuerId, anzahl, optionen) {
    optionen = optionen || {};
    var t = M.tuerVon(p, tuerId);
    if (!t) return { ok: false };
    var basis = M.basisTuer(p, t) || t;
    var a = analyse(p);
    var inh = a.eigentuemer[basis.id] || [], ez = a.ezJeBasis[basis.id] || [];
    var n = anzahl === null || anzahl === undefined || anzahl === '' ? null : parseInt(anzahl, 10);
    if (n !== null && !isFinite(n)) return { ok: false, text: 'Die Stückzahl muss eine Zahl sein.' };
    if (n !== null) n = Math.max(0, Math.min(999, n));
    if (inh.length + ez.length > 1 && !optionen.mitarbeiterId) {
      return { ok: false, text: 'Mehrere Schlüsselquellen an dieser Tür (' + inh.map(function (i) { return i.m.name; }).concat(ez.map(function (s) { return s.kuerzel; })).join(', ') + ') - bitte die Stückzahl beim jeweiligen Mitarbeiter oder bei der Schließung ändern.' };
    }
    var typ = String(optionen.typ || (ez[0] && ez[0].medien[0] && ez[0].medien[0].typ) || '');
    basis.eigenschluesselVorgeplant = false;
    if (inh.length) {
      var ziel = inh.filter(function (i) { return i.m.id === optionen.mitarbeiterId; })[0] || inh[0];
      if (n === null) { return { ok: false, text: 'Der Eigenschlüssel gehört ' + ziel.m.name + ' - Inhaber in der Mitarbeiterliste entfernen.' }; }
      if (n === 0) { return { ok: false, text: 'Mit Inhaber ist mindestens ein Schlüssel nötig.' }; }
      var da = M.medienBereinigen(ziel.m.medien);
      /* Weitere Medienarten bleiben erhalten; der erste Eintrag trägt den Rest */
      var andere = da.slice(1), summeAndere = andere.reduce(function (sum, x) { return sum + x.anzahl; }, 0);
      while (andere.length && summeAndere >= n) { var weg = andere.pop(); summeAndere -= weg.anzahl; }
      ziel.m.medien = [{ typ: da[0] ? da[0].typ : typ, anzahl: Math.max(1, n - summeAndere) }].concat(andere);
      return { ok: true };
    }
    if ((n === null || n === 0) && ez.some(function (s) { return a.gefaltetArt[s.id] === 'zentral'; })) {
      return { ok: false, text: 'Die Einzelschließung ' + ez.map(function (s) { return s.kuerzel || s.bezeichnung; }).join(', ') + ' öffnet noch weitere Türen - bitte im Kreuzschließplan entfernen.' };
    }
    if (n === null || n === 0) {
      ez.forEach(function (s) { p.schliessungen = p.schliessungen.filter(function (x) { return x.id !== s.id; }); });
      M.matrixAufraeumen(p);
      basis.eigenschluesselVorgeplant = (n === 0);
      return { ok: true };
    }
    /* Eine Einzelschließung, die nur diese Tür öffnet, gibt es vielleicht
       schon (nicht gefaltet) - dann sie nehmen statt eine zweite anzulegen */
    var s = ez[0] || (p.schliessungen || []).filter(function (x) {
      return x.typ === 'ez' && x.art === 'schliessung' && p.tueren.every(function (t2) {
        var w = M.getBerechtigung(p, t2.id, x.id);
        return (M.basisTuer(p, t2) || t2).id === basis.id ? true : w === 'nein';
      }) && M.istBerechtigt(M.getBerechtigung(p, basis.id, x.id));
    })[0];
    if (!s) {
      var sort = (p.schliessungen || []).reduce(function (max, x) { return Math.max(max, (x.sort || 0) + 1); }, 0);
      s = M.neueSchliessung({ typ: 'ez', kuerzel: M.kuerzelEindeutig(p, String(basis.nummer || 'EZ').trim()), bezeichnung: 'Eigenschlüssel ' + (basis.bezeichnung || basis.nummer || ''), sort: sort });
      p.schliessungen.push(s);
      M.berechtigungSetzenVerbund(p, basis.id, s.id, 'ja');
    }
    s.medien = [{ typ: typ, anzahl: n }];
    return { ok: true };
  }

  /* Neue Tür für den Plan - mit laufender Nummer, Raum und Bereich */
  function tuerAnlegen(p, angaben) {
    angaben = angaben || {};
    var t = M.neueTuer({
      nummer: String(angaben.nummer || M.naechsteLaufendeNummer(p)).trim(),
      bezeichnung: String(angaben.bezeichnung || '').trim(),
      strukturId: angaben.strukturId || null,
      anzahl: parseInt(angaben.anzahl, 10) > 0 ? parseInt(angaben.anzahl, 10) : 1,
      status: 'offen'
    });
    if (M.statusAusPruefung) M.statusAusPruefung(p, t);
    p.tueren.push(t);
    return t;
  }

  /* --- EVVA-Bestellformular: Zellen des Blattes „Plan“ ---------------------
   * Zeile 1 Funktion, 2 Menge, 3 Schl.Nr (ab Spalte H); Zeile 4 Kopf der
   * Zylindertabelle; ab Zeile 5 die Zylinder. Genau das Layout der Vorlage. */
  var SPALTEN_MAX = 95;      /* H bis CX */
  function spaltenName(n) { var s = ''; while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }
  function mehrzeilig() { return Array.prototype.slice.call(arguments).filter(function (x) { return x !== undefined && x !== null && String(x).trim() !== ''; }).join('\n'); }
  /* Zeilenhöhe in Punkt für einen umbrechenden Text: je Zeile etwa so viele
     Zeichen wie die Spalte breit ist (Excel-Einheit), 12,75 pt je Zeile. */
  function hoeheFuer(text, spaltenBreite, mindest, hoechstens) {
    var zeilen = 0;
    String(text || '').split('\n').forEach(function (z) { zeilen += Math.max(1, Math.ceil(z.length / Math.max(1, spaltenBreite))); });
    return Math.min(hoechstens, Math.max(mindest, Math.round(zeilen * 12.75 + 3)));
  }

  function evvaBlatt(p, einstellungen, art) {
    einstellungen = einstellungen || {};
    var plan = art === 'kreuz' ? kreuzplan(p) : europlan(p);
    var spalten = plan.spalten.slice(0, SPALTEN_MAX);
    var warnungen = plan.hinweise.slice();
    if (plan.spalten.length > SPALTEN_MAX) warnungen.push('Das Formular fasst ' + SPALTEN_MAX + ' Schlüsselspalten; ' + (plan.spalten.length - SPALTEN_MAX) + ' weitere wurden nicht übernommen.');
    var systemName = p.systemMechanik ? ((K && K.systemLabel && K.systemLabel(p.systemMechanik)) || p.systemMechanik) : '';
    var besteller = mehrzeilig(einstellungen.firma, einstellungen.firmaZusatz, einstellungen.strasse, [einstellungen.plz, einstellungen.ort].filter(Boolean).join(' '));
    var besitzer = mehrzeilig(p.kunde, p.ansprechpartner, p.strasse, [p.plz, p.ort].filter(Boolean).join(' '));
    var datum = p.aufmassDatum ? String(p.aufmassDatum).split('-').reverse().join('.') : '';
    var z = {};
    z.G1 = { v: 'Funktion', s: 'fett' };
    z.B2 = { v: 'Besteller', s: 'fett' }; z.C2 = { v: besteller, s: 'umbruch' };
    z.D2 = { v: 'Anlage: ', s: 'fett' }; z.F2 = { v: String(p.anlagenNr || '') }; z.G2 = { v: 'Menge', s: 'fett' };
    z.B3 = { v: 'Besitzer', s: 'fett' }; z.C3 = { v: besitzer, s: 'umbruch' };
    z.D3 = { v: 'System:\nOberfläche:\nDatum:\nObjekt:', s: 'umbruch' };
    z.F3 = { v: [systemName, p.oberflaeche, datum, p.objekt].map(function (x) { return x === null || x === undefined ? '' : String(x); }).join('\n'), s: 'umbruch' };
    z.G3 = { v: 'Schl.Nr', s: 'fett' };
    ['ZP', 'Tür.Nr.', 'Raumbezeichnung', 'Stk.', 'ESL', 'Type (Produktcode)', 'Zyl.Nr.'].forEach(function (k, i) {
      z[spaltenName(i + 1) + '4'] = { v: k, s: 'kopf' };
    });
    /* Die Schlüsselspalten sind 2,1 Zeichen schmal: Funktion und Schl.Nr
       stehen senkrecht (wie in der EVVA-Vorlage), die Menge in Schrift 8
       auf Zellbreite verkleinert. */
    var schlGekuerzt = [];
    spalten.forEach(function (sp, i) {
      var c = spaltenName(8 + i);
      z[c + '1'] = { v: String(sp.funktion || ''), s: 'senkrecht' };
      if (sp.menge > 0) z[c + '2'] = { v: sp.menge, s: 'zahlKlein' };
      var schlNr = String(sp.schlNr || '');
      if (schlNr.length > 10) schlGekuerzt.push('„' + schlNr + '“ → „' + schlNr.slice(0, 10) + '“ (' + (sp.funktion || c) + ')');
      z[c + '3'] = { v: schlNr.slice(0, 10), s: 'senkrechtFett' };
    });
    if (schlGekuerzt.length) warnungen.push('Schl.Nr. auf 10 Zeichen gekürzt: ' + schlGekuerzt.slice(0, 6).join('; ') + (schlGekuerzt.length > 6 ? '; …' : '') + '.');
    var ohneZylinder = plan.zeilen.filter(function (zeile) { return zeile.tuer.brauchtZylinder === false; });
    if (ohneZylinder.length) warnungen.push(ohneZylinder.length + (ohneZylinder.length === 1 ? ' Tür ohne Zylinderbedarf wurde' : ' Türen ohne Zylinderbedarf wurden') + ' nicht als Bestellzeile übernommen (' + ohneZylinder.slice(0, 5).map(function (zeile) { return zeile.tuer.nummer || zeile.tuer.bezeichnung; }).join(', ') + (ohneZylinder.length > 5 ? ', …' : '') + ').');
    var zeilen = plan.zeilen.filter(function (zeile) { return zeile.tuer.brauchtZylinder !== false; });
    var gekuerzt = [];
    function kuerzen(text, max, was, tuer) { text = String(text || ''); if (text.length <= max) return text; gekuerzt.push(was + ' „' + text + '“ (' + (tuer.nummer || tuer.bezeichnung) + ')'); return text.slice(0, max); }
    function zylKuerzen(zylNr, tuer) {
      zylNr = String(zylNr || ''); if (zylNr.length <= 10) return zylNr;
      var m = /^(.*?)(\.\d+)$/.exec(zylNr);
      var kurz = m ? m[1].slice(0, Math.max(1, 10 - m[2].length)) + m[2] : zylNr.slice(0, 10);
      gekuerzt.push('Zyl.Nr. „' + zylNr + '“ → „' + kurz + '“ (' + (tuer.nummer || tuer.bezeichnung) + ')');
      return kurz;
    }
    /* Ohne Türnummer gibt es keine Zylindernummer: Die Zelle bleibt leer,
       die Warnung nennt die Zeilen, damit die Nummer nachgetragen wird. */
    var ohneZylNr = [];
    zeilen.slice(0, 500).forEach(function (zeile, i) {
      var r = 5 + i;
      if (!String(zeile.zylNr || '').trim()) ohneZylNr.push(r);
      z['A' + r] = { v: i + 1 };
      z['B' + r] = { v: kuerzen(zeile.tuer.nummer, 10, 'Tür.Nr.', zeile.tuer) };
      z['C' + r] = { v: kuerzen(zeile.tuer.bezeichnung, 20, 'Raumbezeichnung', zeile.tuer) };
      z['D' + r] = { v: zeile.stk };
      if (zeile.esl !== null && zeile.esl !== undefined) z['E' + r] = { v: zeile.esl };
      if (zeile.produktcode) z['F' + r] = { v: zeile.produktcode };
      z['G' + r] = { v: zylKuerzen(zeile.zylNr, zeile.tuer) };
      spalten.forEach(function (sp, j) {
        var zeichen = zeile.zellen[sp.id];
        if (zeichen) z[spaltenName(8 + j) + r] = { v: zeichen, s: 'mitte' };
      });
    });
    for (var leer = zeilen.length; leer < 500; leer++) z['A' + (5 + leer)] = { v: leer + 1 };
    if (zeilen.length > 500) warnungen.push('Das Formular fasst 500 Zylinderzeilen; ' + (zeilen.length - 500) + ' weitere wurden nicht übernommen.');
    if (ohneZylNr.length) warnungen.push((ohneZylNr.length === 1 ? 'Eine Tür ohne Türnummer hat keine Zyl.Nr. (Zeile ' : ohneZylNr.length + ' Türen ohne Türnummer haben keine Zyl.Nr. (Zeilen ') + ohneZylNr.slice(0, 8).join(', ') + (ohneZylNr.length > 8 ? ', …' : '') + '); bitte die Türnummern nachtragen.');
    if (gekuerzt.length) warnungen.push('Auf die Längen des Formulars gekürzt: ' + gekuerzt.slice(0, 6).join('; ') + (gekuerzt.length > 6 ? '; …' : '') + '.');
    /* Zeilenhöhen: Zeile 1 nach dem längsten Funktionsnamen (senkrecht, Schrift 8,
       etwa 4,6 pt je Zeichen), Zeilen 2 und 3 nach dem Umbruch von Besteller,
       Besitzer und Anlagedaten. Die Vorlage gibt die Mindesthöhen vor. Nach
       oben sind die Höhen begrenzt: Die Zeilen 1 bis 4 wiederholen sich auf
       jeder Druckseite und müssen zusammen deutlich unter einer Seite bleiben. */
    var laengsteFunktion = spalten.reduce(function (m, sp) { return Math.max(m, String(sp.funktion || '').length); }, 0);
    var hoehen = {
      1: Math.max(84, Math.min(130, Math.round(laengsteFunktion * 4.6 + 10))),
      2: hoeheFuer(besteller, 18.7, 49.5, 90),
      3: Math.max(hoeheFuer(besitzer, 18.7, 60, 100), hoeheFuer(z.F3.v, 16.7, 60, 100)),
      4: 10.8
    };
    return { zellen: z, warnungen: warnungen, anzahlSpalten: spalten.length, anzahlZeilen: Math.min(zeilen.length, 500), hoehen: hoehen, plan: plan };
  }

  /* Vollständige Arbeitsmappe im EVVA-Layout (für xlsx.js) */
  function evvaMappe(p, einstellungen, art) {
    var blatt = evvaBlatt(p, einstellungen, art);
    var breiten = { A: 3.5, B: 8.1, C: 18.7, D: 4.0, E: 6.7, F: 16.7, G: 8.9, CY: 11.6 };
    for (var i = 8; i < 8 + SPALTEN_MAX; i++) breiten[spaltenName(i)] = 2.1;
    var vorlagen = {
      A1: { v: 'Mustereinträge', s: 'fett' }, B1: { v: 'System\nDatum\nObjekt', s: 'fettUmbruch' }, C1: { v: 'Anlage', s: 'fett' }, D1: { v: 'Besteller', s: 'fett' }, E1: { v: 'Besitzer', s: 'fett' },
      B2: { v: '4KS\nNI\n1.2.2017\nHauptbahnhof', s: 'muster' }, C2: { v: '171MU', s: 'muster' }, D2: { v: 'Firma MusterMax\nMax Mustermann\n3100 St.Pölten', s: 'muster' }, E2: { v: 'Wohnhaus\nEVVA GmbH\n1120 Wien\nWienerbergstraße 59-65', s: 'muster' },
      A6: { v: 'erlaubte Werte', s: 'fett' }, B6: { v: 'mögliche Zeichen Zylindernummer', s: 'fett' }, C6: { v: 'mögliche Zeichen Schlüsselnummer', s: 'fett' }, D6: { v: 'mögliche Zeichen Sperrkombination', s: 'fett' },
      B7: { v: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.-', s: 'muster' }, C7: { v: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.-', s: 'muster' }, D7: { v: 'XOZIMxozim', s: 'muster' },
      A10: { v: 'Längen', s: 'fett' }, B10: { v: 'Maximale Länge Türnummer', s: 'fett' }, C10: { v: 'Maximale Länge Schlüsselnummer', s: 'fett' }, D10: { v: 'Maximale Länge Zylindernummer', s: 'fett' }, E10: { v: 'Maximale Länge Raumbezeichnung', s: 'fett' },
      B11: { v: 10, s: 'muster' }, C11: { v: 10, s: 'muster' }, D11: { v: 10, s: 'muster' }, E11: { v: 20, s: 'muster' }
    };
    /* Druck: Tür- und Schlüsselbezeichnung auf jeder Seite wiederholen, nur
       den belegten Bereich drucken (mindestens 10 Zeilen für Nachträge von
       Hand), Querformat auf eine Seitenbreite. */
    var letzteSpalte = spaltenName(Math.max(8, 7 + blatt.anzahlSpalten));
    var letzteZeile = 4 + Math.max(10, blatt.anzahlZeilen);
    return {
      blaetter: [
        { name: 'Plan', zellen: blatt.zellen, breiten: breiten, hoehen: blatt.hoehen,
          verbund: ['D2:E2', 'D3:E3'], fixierung: { spalten: 7, zeilen: 4 },
          druck: { titel: '$A:$G,$1:$4', bereich: '$A$1:$' + letzteSpalte + '$' + letzteZeile, quer: true, einpassen: true },
          validierungen: [
            { bereich: 'H2:CX' + 2, typ: 'whole', op: 'greaterThanOrEqual', f1: '0', fehler: 'Hier die Anzahl der Schlüssel (als ganze Zahl) eintragen' },
            { bereich: 'H3:CX3', typ: 'textLength', op: 'lessThanOrEqual', f1: 'maxSlNr', fehler: 'Maximal 10 Zeichen!' },
            { bereich: 'H5:CX504', typ: 'list', f1: '"X,O,Z,I,M"', fehler: 'Erlaubt sind nur X, O, Z, I und M (Sperrkombination).' },
            { bereich: 'D5:D504', typ: 'whole', op: 'greaterThanOrEqual', f1: '0', fehler: 'Bestellmenge für Zylinder angeben!' },
            { bereich: 'E5:E504', typ: 'whole', op: 'greaterThanOrEqual', f1: '0', hinweis: 'Wenn "0" Stück ESL bestellt werden, wird die Sperrfunktion für den Eigenschlüssel im Zylinder vorgesehen.\n\nWenn dieses Feld leer gelassen wird gibt es für diesen Zylinder keinen Eigenschlüssel. Nur Zahlenwerte erlaubt!' },
            { bereich: 'B5:B504', typ: 'textLength', op: 'lessThanOrEqual', f1: 'maxTNr', fehler: 'Hier sind nur 10 Zeichen möglich' },
            { bereich: 'C5:C504', typ: 'textLength', op: 'lessThanOrEqual', f1: 'maxRaum', fehler: 'Hier sind nur 20 Zeichen möglich!' },
            { bereich: 'G5:G504', typ: 'textLength', op: 'lessThanOrEqual', f1: 'maxZylNr', fehler: 'Maximal 10 Zeichen!' }
          ] },
        { name: 'Vorlagen', zellen: vorlagen, breiten: { A: 3.3, B: 69.3, D: 34.5, E: 34.4, F: 11.4 }, hoehen: { 1: 39.6, 2: 52.8, 6: 37.5, 7: 37.5, 10: 22.5 },
          verbund: ['A1:A2', 'A6:A7', 'A10:A11'], versteckt: true },
        bestellBlatt(p)
      ],
      namen: { maxRaum: 'Vorlagen!$E$11', maxSlNr: 'Vorlagen!$C$11', maxTNr: 'Vorlagen!$B$11', maxZylNr: 'Vorlagen!$D$11',
               MusterAn: 'Vorlagen!$C$2', MusterBesitzer: 'Vorlagen!$E$2', MusterBesteller: 'Vorlagen!$D$2', MusterSDO: 'Vorlagen!$B$2',
               SlNrmgl: 'Vorlagen!$C$7', Sperrmgl: 'Vorlagen!$D$7', ZylNrmgl: 'Vorlagen!$B$7' },
      warnungen: blatt.warnungen, anzahlSpalten: blatt.anzahlSpalten, anzahlZeilen: blatt.anzahlZeilen
    };
  }

  /* Blatt „Bestellung“: Zylinder nach Bauform und Länge, Schlüssel je
     Spalte, Eigenschlüssel je Zyl.Nr. - die Summen zum Bestellformular */
  function bestellBlatt(p) {
    var b = bestellung(p);
    var z = {}, r = 1;
    function setze(spalte, wert, stil) { if (wert === '' || wert === null || wert === undefined) return; z[spalte + r] = stil ? { v: wert, s: stil } : { v: wert }; }
    setze('A', 'Bestellübersicht ' + (p.kunde || p.name || ''), 'fett'); r++;
    setze('A', b.summeZylinder + ' Zylinder, ' + b.summeSchluessel + ' Schlüssel'); r += 2;
    if (b.luecken.length) {
      setze('A', 'Unvollständig: ' + b.luecken.map(function (l) { return l.tuer.nummer || l.tuer.bezeichnung; }).join(', '), 'fett'); r += 2;
    }
    setze('A', 'Zylinder', 'fett'); r++;
    ['Stk.', 'System', 'Bauform', 'Außen', 'Innen', 'Ausführung', 'Türen'].forEach(function (k, i) { setze(spaltenName(i + 1), k, 'kopf'); });
    r++;
    b.zylinder.forEach(function (g) {
      setze('A', g.stk); setze('B', g.system); setze('C', g.bauformLang || g.bauform || '?');
      var a = parseFloat(String(g.aussen).replace(',', '.')), i = parseFloat(String(g.innen).replace(',', '.'));
      setze('D', g.aussen ? (isFinite(a) && /^[\d.,]+$/.test(g.aussen) ? a : g.aussen) : (g.brauchtAussen ? '?' : '–'));
      setze('E', g.innen ? (isFinite(i) && /^[\d.,]+$/.test(g.innen) ? i : g.innen) : (g.brauchtInnen ? '?' : '–'));
      setze('F', g.ausfuehrung); setze('G', g.tueren.join(', '));
      r++;
    });
    r++;
    var schl = b.schluessel.filter(function (s) { return s.menge > 0; });
    if (schl.length) {
      setze('A', 'Schlüssel', 'fett'); r++;
      ['Menge', 'Schl.Nr', 'Funktion'].forEach(function (k, i) { setze(spaltenName(i + 1), k, 'kopf'); });
      r++;
      schl.forEach(function (s) { setze('A', s.menge); setze('B', s.schlNr); setze('C', s.funktion); r++; });
      r++;
    }
    if (b.eigenschluessel.length) {
      setze('A', 'Eigenschlüssel (ESL)', 'fett'); r++;
      ['Menge', 'Zyl.Nr.', 'Tür', 'Inhaber'].forEach(function (k, i) { setze(spaltenName(i + 1), k, 'kopf'); });
      r++;
      b.eigenschluessel.forEach(function (x) { setze('A', x.menge); setze('B', x.zylNr); setze('C', x.raum || x.tuer); setze('D', x.inhaber); r++; });
    }
    return { name: 'Bestellung', zellen: z, breiten: { A: 8, B: 16, C: 24, D: 9, E: 9, F: 30, G: 50 } };
  }

  /* Dateiname: wie die PDFs, aber .xlsx */
  function dateiName(p, art) {
    var basis = global.Reports && global.Reports.dateiName ? global.Reports.dateiName(p, art === 'kreuz' ? 'Kreuzschliessplan-EVVA' : 'Europlan-EVVA') : 'Schliessplan.pdf';
    return basis.replace(/\.pdf$/i, '.xlsx');
  }

  /* Lesbare Tabelle (für MCP, Tests und Prüfungen) */
  function alsText(plan) {
    var kopf = ['Zyl.Nr', 'Tür', 'ESL'].concat(plan.spalten.map(function (s) { return s.schlNr || '?'; }));
    var reihen = [kopf];
    plan.zeilen.forEach(function (z) {
      reihen.push([z.zylNr, (z.tuer.nummer || '') + ' ' + (z.tuer.bezeichnung || ''), z.esl === null ? '' : String(z.esl)]
        .concat(plan.spalten.map(function (s) { return z.zellen[s.id] || '·'; })));
    });
    var breiten = kopf.map(function (_, i) { return Math.max.apply(null, reihen.map(function (r) { return String(r[i] || '').length; })); });
    return reihen.map(function (r) { return r.map(function (x, i) { return String(x || '').padEnd(breiten[i]); }).join('  ').trimEnd(); }).join('\n');
  }

  global.Europlan = {
    ZEICHEN: ZEICHEN, ZEICHEN_TEXT: ZEICHEN_TEXT, SPALTEN_MAX: SPALTEN_MAX,
    analyse: analyse, europlan: europlan, kreuzplan: kreuzplan,
    moeglicheZeichen: moeglicheZeichen, zelleSetzen: zelleSetzen, inhaberAnlegen: inhaberAnlegen,
    eslSetzen: eslSetzen, tuerAnlegen: tuerAnlegen, gruppenMenge: gruppenMenge, eigeneSpalte: eigeneSpalte, bestellung: bestellung,
    zentralBenennen: zentralBenennen, vorschlagUebernehmen: vorschlagUebernehmen, vorschlagAusblenden: vorschlagAusblenden,
    evvaBlatt: evvaBlatt, evvaMappe: evvaMappe, dateiName: dateiName, alsText: alsText, spaltenName: spaltenName
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = global.Europlan; }
})(typeof window !== 'undefined' ? window : globalThis);
