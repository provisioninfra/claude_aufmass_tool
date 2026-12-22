# Schnittstelle des Aufmaß-Werkzeugs

Das Plugin „Aufmaß-Abgleich“ stellt unter `/wp-json/aufmass/v1/` eine
REST-Schnittstelle bereit. Das Werkzeug im Browser nutzt sie für den Abgleich;
seit Fassung 1.4.0 können auch Programme ohne Browser damit arbeiten, mit
einem **Zugangsschlüssel** statt einer Anmeldung. Für Claude Code liegt ein
fertiger MCP-Server bei (siehe unten), der nichts anderes tut, als diese
Schnittstelle zu benutzen.

## 1. Ausweisen

Zwei Wege führen zur Schnittstelle:

| Weg | Für wen | Wie |
| --- | --- | --- |
| **Browsersitzung** | das Werkzeug | `POST /anmelden` mit Google-ID-Token → Cookie `aufmass_sitzung` (HttpOnly, SameSite=Strict). Schreibende Anfragen tragen zusätzlich das Kopffeld `X-Aufmass-Abgleich: 1`. |
| **Zugangsschlüssel** | Programme, Claude Code | Kopffeld `Authorization: Bearer aufm_…` oder `X-Aufmass-Schluessel: aufm_…`. Kein Cookie, kein Abgleich-Kopffeld. |

Ein Zugangsschlüssel hat die Form `aufm_<16 Hex-Zeichen Kennung>_<48 Zeichen Geheimnis>`.
Er wird im Werkzeug unter **Einstellungen → Zugang für Programme und Claude Code**
erzeugt und dort genau einmal angezeigt. Der Server speichert nur einen SHA-256-Prüfwert.

Jeder Schlüssel gehört einer Person und trägt:

- **Rechte:** `lesen` (alle GET-Anfragen) oder `schreiben` (zusätzlich PUT, DELETE, POST
  auf Aufmaße, Fotos, Zuständige, Freigaben). Was die Person im Werkzeug nicht dürfte,
  darf der Schlüssel auch nicht - etwa ein Aufmaß ändern, für das sie nicht zuständig ist.
- **Gültigkeit:** Vorgabe ein Jahr, höchstens zwei Jahre.
- **Grenze:** höchstens 20 gültige Schlüssel je Person.

Schlüssel verwalten kann nur eine Browsersitzung, nie ein Schlüssel (`403 nur_sitzung`).
Wird ein Zugang gesperrt oder gelöscht, erlöschen alle seine Schlüssel.

Fehlerantworten beim Ausweisen mit Schlüssel:

| HTTP | `code` | Bedeutung |
| --- | --- | --- |
| 401 | `schluessel_ungueltig` | unbekannt oder falsches Geheimnis |
| 401 | `schluessel_widerrufen` | widerrufen |
| 401 | `schluessel_abgelaufen` | Gültigkeit vorbei |
| 401 | `gesperrt` | Zugang der Person gesperrt |
| 403 | `nur_lesen` | Schreibversuch mit Leseschlüssel |
| 403 | `nur_sitzung` | Schlüsselverwaltung mit Schlüssel |
| 429 | `zu_viele` | mehr als 30 falsche Schlüssel aus einer Herkunft in zehn Minuten |

## 2. Endpunkte

Alle Antworten sind JSON. Fehler kommen als `{ "code": "…", "message": "…", "data": { "status": … } }`
(WordPress-Form). `{id}` ist die Aufmaß-Kennung `prj-…`.

### Allgemein

| Methode und Weg | Rechte | Antwort |
| --- | --- | --- |
| `GET /start` | öffentlich | `{ eingerichtet, clientId, domaene, angemeldet, benutzer, marke }` - nur, was die Anmeldeseite braucht |
| `POST /anmelden` | Sitzung | Google-ID-Token im Körper `{ token }` → Cookie |
| `POST /abmelden` | Sitzung | beendet die Sitzung |
| `GET /ich` | lesen | `{ benutzer, marke, zugang, schluessel, version, … }` samt den eingerichteten Anbindungen. `zugang` ist `sitzung` oder `schluessel`; `schluessel` beschreibt den verwendeten Schlüssel (Name, Rechte, Gültigkeit), nie das Geheimnis |
| `GET /benutzer` | lesen | alle aktiven Zugänge `{ benutzer: [ { id, name, email, rolle } ] }` |

### Aufmaße

| Methode und Weg | Rechte | Antwort |
| --- | --- | --- |
| `GET /projekte` | lesen | `{ marke, projekte: [ { id, kunde, objekt, anlagenNr, version, geaendertAm, geaendertVon, geloescht, zustaendige } ], antworten }` |
| `GET /projekte/{id}` | lesen | `{ id, version, geaendertAm, geaendertVon, geloescht, zustaendige, daten }` - `daten` ist das vollständige Aufmaß ohne Bilddaten. Die Matrix `daten.matrix` führt je `tuerId|spaltenId` einen der Werte `ja`, `zeit`, `temp`, `sperr`, `plan` (vorgeplant); Türen tragen `gleichschliessendMit` (Kennung der Haupttür) und `produktcode` |
| `PUT /projekte/{id}` | schreiben, zuständig | Körper `{ daten, basisVersion }`. Stimmt `basisVersion` mit der Version auf dem Server überein, wird gespeichert und die neue Fassung zurückgegeben. Sonst **409 `konflikt`** mit `data.server` = Serverstand zum Zusammenführen. `basisVersion: 0` legt ein neues Aufmaß an. `daten` ist immer das **ganze** Aufmaß: Fehlt die Türliste, kommt **400 `daten_unvollstaendig`** (seit 1.9.0). `daten.id` setzt der Server auf die Kennung im Weg |
| `DELETE /projekte/{id}?basisVersion=7` | schreiben, zuständig | legt das Aufmaß in den Papierkorb (`geloescht`). Mit `basisVersion` nur, wenn sich seither nichts geändert hat, sonst **409 `konflikt`**. Programme sollten sie immer angeben |
| `PUT /projekte/{id}/zustaendige` | schreiben, zuständig | Körper `{ benutzer: [ids] }` |
| `GET /projekte/{id}/fotos` | lesen | `{ fotos: [...] }` - Kennungen der Fotos, die für dieses Aufmaß auf dem Server liegen |
| `GET /fotos/{fotoId}` | lesen | das Bild (JPEG/PNG/WebP) |
| `PUT /fotos/{fotoId}?projekt={id}` | schreiben, zuständig | Körper: das Bild selbst (JPEG, PNG oder WebP, geprüft am Inhalt), `Content-Type: image/jpeg` o. ä. |

Ein Foto, das im gespeicherten Aufmaß nicht mehr vorkommt, bleibt noch 30 Tage auf dem
Server. Kommt es in dieser Zeit wieder vor, ist es sofort wieder da (seit 1.9.0).
Der Code eines Freigabe-Links steht nie in `daten`; der Server entfernt ihn.

**Zusammenführen bei 409:** Programme sollen das Aufmaß lesen, ändern und mit der
gelesenen Version speichern. Kommt 409, führt man Basis (gelesener Stand), eigene
Änderung und Serverstand dreiseitig zusammen und speichert mit der Serverversion erneut.
`aufmass-client.js` tut genau das (`aendern()`), mit derselben Logik wie das Werkzeug
(`zusammenfuehren.js`). Nur dieselbe Angabe mit zwei verschiedenen neuen Werten ist ein
echter Konflikt und bricht ab.

### Zugangsschlüssel (nur Browsersitzung)

| Methode und Weg | Antwort |
| --- | --- |
| `GET /schluessel` | `{ schluessel: [ { id, name, rechte, erstelltAm, gueltigBis, zuletztAm, abgelaufen } ] }` - die eigenen Schlüssel, ohne Geheimnis |
| `POST /schluessel` | Körper `{ name, rechte: "lesen"\|"schreiben", tage }` → `{ schluessel: "aufm_…", eintrag }`. Das Geheimnis kommt nur in dieser Antwort vor |
| `DELETE /schluessel/{kennung}` | widerruft; eigene Schlüssel immer, fremde nur die Verwaltung (`404` unbekannt, `403` fremd) |

Unbekannte Rechte fallen auf `lesen` zurück, zu lange Namen werden gekürzt, zu lange
Gültigkeiten auf zwei Jahre begrenzt.

### Aufmaß-Dateien in Google Drive

Der Server legt für Kundenprojekte eine Datei `….aufmass` in den Projektordner der
geteilten Ablage und überschreibt sie bei jedem Abgleich (siehe EINRICHTUNG.md, Schritt 10).
Die Datei trägt die künftige Aufmaß-Kennung; das Aufmaß selbst entsteht erst, wenn ein
Gerät die Datei öffnet und speichert.

| Methode und Weg | Rechte | Antwort |
| --- | --- | --- |
| `GET /drive` | lesen | `{ eingerichtet, konto, ablage, fehler }` - prüft die Verbindung zur geteilten Ablage |
| `GET /drive/grunddateien` | lesen | `{ grunddateien: [ { projektId, kennung, kunde, objekt, strasse, plz, ort, ansprechpartner, anlagenNr, angelegtAm, inDrive } ] }` - nur offene |
| `GET /drive/grunddateien?kennung=EZS-147` | lesen | `{ bekannt, kennung, projektId, status, aufmass, verknuepft, mehrere, ordner, datei, … }` - was zu einer Projektnummer bekannt ist; `{ bekannt: false, kennung }`, wenn nichts |
| `POST /drive/grunddateien` | schreiben | Körper `{ kennung, stammdaten: { kunde, objekt, strasse, plz, ort, ansprechpartner, telefon, email, kundenNr, lieferAdresse, bemerkung, anlagenart, bearbeiter, kommission, … }, pipedrive: { dealId, orgId, personId, pipelineId, dealTitel, host }, ordner, dateiname, erneut }` → `{ projektId, kennung, status, oeffnen, ordner, ordnerAngabe, datei, standVersion, standAm, wartet, fehler, neu, aktualisiert, hinweis }`. Mit derselben `kennung` wiederholbar: Eine offene Grunddatei wird aktualisiert, ein vorhandenes Aufmaß bleibt unberührt, eine verworfene wird nur mit `erneut: true` wieder geöffnet |
| `GET /drive/grunddateien/{id}` | lesen | `{ projektId, aufmass: ""\|"da"\|"geloescht", eintrag, projekt }` - `projekt` (der Inhalt der Grunddatei) nur, solange sie offen ist und es kein Aufmaß gibt |
| `DELETE /drive/grunddateien/{id}` | schreiben | verwirft eine offene Grunddatei → `{ ok, dateiEntfernt }`; `409 uebernommen`, wenn daraus schon ein Aufmaß geworden ist |
| `GET /projekte/{id}/drive` | lesen | `{ eingerichtet, abgeglichen, verknuepft, kennung, ordner, datei, standVersion, standAm, wartet, fehler }` |
| `PUT /projekte/{id}/drive` | schreiben, zuständig | Körper `{ ordner }` - verknüpft das Aufmaß mit einem Ordner und legt sofort ab |
| `POST /projekte/{id}/drive` | schreiben, zuständig | legt den aktuellen Stand sofort ab |
| `DELETE /projekte/{id}/drive` | schreiben, zuständig | löst die Verknüpfung; die Datei bleibt in Drive liegen |

`ordner` ist ein Link auf einen Drive-Ordner, dessen Kennung oder ein Pfad ab der geteilten
Ablage (`04_Kunden/…/01_Aufmass_Planung`; auch ein lokaler Pfad, der
`Geteilte Ablagen/<Ablage>/…` enthält). Ordner außerhalb der eingestellten Ablage werden
abgewiesen. Gibt es den Ordner noch nicht, merkt sich der Server den Pfad und versucht es
erneut (`wartet: true`, `ordnerAngabe`).

Die Datei ist JSON: `{ hinweis, oeffnen, typ: "schliessanlagen-aufmass", version, datei: { art:
"grunddatei"|"stand", projektId, kennung, stand, geaendertAm, geaendertVon, abgelegtAm },
projekt }` - ohne Bilddaten. `oeffnen` ist die Adresse `…/aufmasstool/#aufmass=<projektId>`.

`GET /start` und `GET /projekte` nennen Angemeldeten zusätzlich `drive` (eingerichtet oder
nicht); `GET /projekte` führt in `grunddateien` die offenen Grunddateien mit.

Grenzen (seit 1.9.0): höchstens 300 offene Grunddateien (**409 `zu_viele_offen`**) und 60
neue je Person und Stunde; `GET /drive` höchstens 20-mal je Person und Minute
(**429 `zu_viele`**).

### Weitere

- `GET /pipedrive/{weg}` - lesender Durchgriff auf Pipedrive (Positivliste), für Angemeldete
- `POST /diktat` - Tür einsprechen (Tonaufnahme → Felder), für Angemeldete
- `GET|POST /freigaben`, `/freigaben/{code}/…` - Kundenfreigabe (siehe EINRICHTUNG.md); die
  Aktionen `uebernommen`, `verwerfen`, `zurueckziehen`, `vorlegen` verlangen Schreibrecht
  und Zuständigkeit

## 3. Beispiele

```
# Wer bin ich, was darf der Schlüssel?
curl -H "Authorization: Bearer aufm_…" https://www.provision-infra.de/wp-json/aufmass/v1/ich

# Alle Aufmaße
curl -H "Authorization: Bearer aufm_…" https://www.provision-infra.de/wp-json/aufmass/v1/projekte

# Ein Aufmaß lesen
curl -H "Authorization: Bearer aufm_…" https://www.provision-infra.de/wp-json/aufmass/v1/projekte/prj-…

# Ändern: daten anpassen und mit der gelesenen Version speichern
curl -X PUT -H "Authorization: Bearer aufm_…" -H "Content-Type: application/json" \
  --data @aufmass.json https://www.provision-infra.de/wp-json/aufmass/v1/projekte/prj-…
# aufmass.json: { "daten": { … }, "basisVersion": 7 }
```

## 4. Claude Code anbinden

Das Paket `aufmass-anbindung.zip` (im Werkzeug unter Einstellungen zum Herunterladen,
im Quelltext unter `tools/mcp/`, gebaut nach `dist/aufmass-anbindung/`) enthält:

- `aufmass-mcp.js` - MCP-Server über stdio (JSON-RPC 2.0, Zeile für Zeile), ohne Abhängigkeiten
- `aufmass-cli.js` - Kommandozeile
- `aufmass-client.js` - Bibliothek für Node.js
- `lib/` - Katalog, Modell, Zusammenführen, PDF-Writer und Berichte des Werkzeugs

Einrichten mit einem Befehl:

```
claude mcp add aufmass \
  --env AUFMASS_URL=https://www.provision-infra.de \
  --env AUFMASS_SCHLUESSEL=aufm_… \
  -- node ~/aufmass-anbindung/aufmass-mcp.js
```

Der Server meldet 25 Werkzeuge (seit 1.5.0 liest `schliessplan_lesen` mit `darstellung: "euro"` den Europlan, `berechtigung_setzen` kennt `plan` (vorgeplant) und `tuer_aendern` setzt `gleichschliessendMit` per Türnummer): `zugang_pruefen`, `projekte_auflisten`, `projekt_lesen`,
`projekt_anlegen`, `stammdaten_aendern`, `gliederung_lesen`, `gliederung_anlegen`,
`tueren_auflisten`, `tuer_lesen`, `tuer_anlegen`, `tuer_aendern`, `tuer_loeschen`,
`schliessplan_lesen`, `bestellung_lesen` (seit 1.9.1), `spalte_anlegen`, `berechtigung_setzen`, `bericht_erzeugen`,
`katalog_lesen` und seit 1.8.0 für Google Drive `grunddatei_pruefen`, `grunddatei_anlegen`,
`grunddateien_auflisten`, `grunddatei_verwerfen`, `drive_status`, `drive_ordner_verknuepfen`,
`drive_jetzt_ablegen`. Türfelder werden gegen das Modell geprüft (unbekannte Felder und
Status werden abgewiesen, Werte außerhalb der Auswahllisten mit Hinweis übernommen),
Türen lassen sich über Nummer oder Kennung, Bereiche über Name oder Kennung, Spalten
über Kürzel oder Kennung ansprechen. `bericht_erzeugen` schreibt die PDF in den
Arbeitsordner oder nach `AUFMASS_AUSGABE`.

`bestellung_lesen` (`projektId`, `format`: `text` oder `json`, `ab`) stellt die
Bestellung zusammen. Die Felder im JSON:

| Feld | Inhalt |
| --- | --- |
| `bestellreif` | `false`, solange etwas fehlt oder ungeklärt ist |
| `offenePunkte`, `hinweise` | was vorher zu klären ist, was zu beachten ist |
| `freigabe` | Freigabe des Kunden, `planSeitherGeaendert` bei späteren Änderungen; sonst `null` |
| `auftrag` | Kunde, Objekt, Lieferadresse, Kommission, Anlagen-Nr., System, Oberfläche |
| `summen` | Stückzahlen von Zylindern, Schlüsseln und weiteren Bauteilen |
| `zylinder` | Bestellzeilen nach System, Bauform, Länge und Ausführung, mit Türen |
| `schluessel` | Schlüssel und Medien je Spalte des Europlans |
| `weitereBauteile` | Beschläge, Schlösser, Leser, mit einzelnen Maßen |
| `bemerkungen` | Freitext an den Türen |
| `positionen` | dieselben Zylinder je Tür, mit Zyl.Nr. und Eigenschlüsseln |

Leere Felder fehlen in den Zeilen. `fehlt` nennt fehlende Angaben. Bei großen
Anlagen kommen die `positionen` seitenweise: `hinweis` nennt dann das nächste
`ab`. Die Folgeseiten enthalten nur noch `positionen`.

Protokoll: `initialize` (Protokollfassungen 2024-11-05, 2025-03-26, 2025-06-18),
`notifications/initialized`, `ping`, `tools/list`, `tools/call`; `resources/list` und
`prompts/list` antworten leer. Fehler eines Werkzeugs kommen als Textinhalt mit
`isError: true`, nie als Absturz. Meldungen des Servers gehen nur nach stderr.

## 5. Sicherheit

- Der Schlüssel wird mit `random_bytes` erzeugt (64 Bit Kennung, 288 Bit Geheimnis) und als
  SHA-256-Prüfwert gespeichert; die Prüfung vergleicht zeitkonstant (`hash_equals`).
- Falsche Schlüssel zählen je Herkunftsadresse; nach 30 in zehn Minuten antwortet der
  Server mit 429, auch für richtige Schlüssel dieser Herkunft.
- Ein Schlüssel kann weder Schlüssel erzeugen noch widerrufen noch die Zugangsliste des
  Plugins ändern. Die Verwaltung sieht in WordPress je Zugang die Anzahl der Schlüssel
  und kann alle Schlüssel einer Person widerrufen.
- Für Schlüssel entfällt das Kopffeld `X-Aufmass-Abgleich` (es schützt Browsersitzungen vor
  fremden Seiten; ein Schlüssel liegt in keinem Browser). Die optimistische Sperre
  (`basisVersion`) und die Zuständigkeiten gelten für Schlüssel genauso.
- `zuletztAm` wird höchstens stündlich fortgeschrieben; die Liste zeigt es, damit
  vergessene Schlüssel auffallen. Ein täglicher Lauf entfernt widerrufene Schlüssel
  und abgelaufene nach 30 Tagen aus der Tabelle.
- Tests: `tests/test-api.js` (Schlüssel, Rechte, Bibliothek, MCP-Server, Kommandozeile,
  Drossel gegen den echten PHP-Code) und `server/tests/test-schluessel.php`.
