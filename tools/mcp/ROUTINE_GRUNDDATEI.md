# Regel für die Routine „hero-drive-abgleich“: Aufmaß-Grunddatei

Dieser Text ist als eigener Abschnitt für die Regeldatei der Routine gedacht
(`00_Claude_Wissen/HERO_Drive_Abgleich_Regeln.md`). Er beschreibt, wie für jedes
neue Kundenprojekt eine Grunddatei des Aufmaß-Werkzeugs entsteht.

---

## Aufmaß-Grunddatei für jedes Kundenprojekt

### Ziel

In jedem Projektordner liegt unter `01_Aufmass_Planung` genau **eine** Datei
`<Projektnummer>_<Kunde>_Aufmass.aufmass`. Sie enthält die Kundendaten. Öffnet jemand
die Datei, fragt das Aufmaß-Werkzeug, ob daraus ein neues Aufmaß werden soll. Danach
überschreibt der Server dieselbe Datei bei jedem Abgleich mit dem aktuellen Stand.

Die Datei legt **der Server** ab, nicht die Routine. Die Routine meldet das Projekt
nur an.

### Voraussetzungen (einmalig, macht Jannes)

1. Paket `aufmass-anbindung.zip` aus dem Werkzeug laden (Einstellungen → Zugang für
   Programme und Claude Code) und nach `~/aufmass-anbindung` entpacken. Node.js 18
   oder neuer.
2. Im Werkzeug einen Zugangsschlüssel „lesen und schreiben“ erzeugen, Name
   „HERO-Drive-Abgleich“. Am besten von einem Zugang mit der Rolle Verwaltung, damit
   die Routine auch vorhandene Aufmaße mit ihrem Ordner verknüpfen darf.
3. Den Schlüssel selbst hinterlegen. Claude tippt ihn nicht:
   - als MCP-Server: `claude mcp add aufmass --env AUFMASS_URL=https://www.provision-infra.de --env AUFMASS_SCHLUESSEL=aufm_… -- node ~/aufmass-anbindung/aufmass-mcp.js`
   - oder für die Kommandozeile in einer Datei `~/.aufmass-zugang` (Rechte 600):
     ```
     export AUFMASS_URL=https://www.provision-infra.de
     export AUFMASS_SCHLUESSEL=aufm_…
     ```
4. In WordPress ist Google Drive eingerichtet (EINRICHTUNG.md, Schritt 10).

Prüfen: `. ~/.aufmass-zugang && node ~/aufmass-anbindung/aufmass-cli.js drive`
muss „die Verbindung steht“ melden.

### Wann

In jedem Lauf, **nachdem** die Projektordner angelegt und abgeglichen sind. Für jeden
Projektordner `04_Kunden/<Kunde>/01_Projekte/<Projektnummer>_…/`, in dessen
`01_Aufmass_Planung` **keine** Datei mit der Endung `.aufmass` liegt.

Die Projektnummer ist die HERO-ID am Anfang des Ordnernamens, zum Beispiel `EZS-147`.

### Ablauf je Projekt

**1. Vorab fragen, was schon bekannt ist** (ändert nichts, kostet nichts):

```
. ~/.aufmass-zugang && node ~/aufmass-anbindung/aufmass-cli.js grunddatei-stand EZS-147
```

(als MCP-Werkzeug: `grunddatei_pruefen` mit `kennung`)

| Antwort | Was die Routine tut |
| --- | --- |
| unbekannt | weiter mit Schritt 2 |
| offen, Ordner genannt | nichts. Die Datei kommt von selbst in den Ordner |
| offen, „Ordner in Drive: keiner verknüpft“ | Schritte 2 bis 4. Der Aufruf ergänzt den Ordner |
| übernommen, Kopie liegt in Drive | nichts |
| übernommen, „noch mit keinem Drive-Ordner verknüpft“ | Schritt 5 |
| verworfen | nichts. Nicht neu anlegen |
| gelöscht | nichts |
| mehrere Aufmaße mit dieser Nummer | nichts anlegen. Einmal an Jannes melden |

**2. Kundendaten zusammentragen.** Reihenfolge der Quellen:

1. **HERO ist führend.** Kunde, Kundennummer, Projektanschrift, Ansprechpartner,
   Telefon, E-Mail.
2. **Pipedrive füllt Lücken** und liefert die Verknüpfung: den Deal zum Projekt
   (Pipeline 3 „Neukunden Funnel“) mit Deal-, Organisations- und Personen-Nummer.
   Fehlen in HERO Telefon, E-Mail oder Ansprechpartner, kommen sie aus der Person
   des Deals.
3. **Internet nur zur Kontrolle und für Lücken:** Firmierung mit Rechtsform,
   Anschrift und Postleitzahl aus dem Impressum der Firmenwebsite. Nur übernehmen,
   wenn Name **und** Ort eindeutig zum HERO-Kunden passen. Privatkunden werden nicht
   im Internet gesucht.

Grundsätze:

- HERO-Angaben werden nie überschrieben. Weicht eine andere Quelle ab, steht das in
  `bemerkung`, zum Beispiel: „Impressum nennt Hausnummer 12a, HERO 12.“
- Was keine Quelle sicher hergibt, bleibt leer. Nichts raten.
- Keine Zugangsdaten, keine Schlüssel in die Angaben.

| Feld | Quelle | Hinweis |
| --- | --- | --- |
| `kennung` | HERO Projektnummer | genau wie in HERO, z. B. `EZS-147` |
| `kunde` | HERO Kunde | Firma mit Rechtsform, bei Privatkunden Vor- und Nachname |
| `kundenNr` | HERO Kundennummer | |
| `objekt` | HERO Projektname | sonst Firma und Ort |
| `strasse`, `plz`, `ort` | HERO Projektanschrift | die Anschrift des Objekts. Leer in HERO: Kundenanschrift |
| `lieferAdresse` | HERO Kundenanschrift | nur wenn sie von der Projektanschrift abweicht |
| `ansprechpartner`, `telefon`, `email` | HERO, sonst Pipedrive | |
| `pipedrive` | Pipedrive-Deal | `dealId`, `orgId`, `personId`, `pipelineId`, `dealTitel`, `host` (die Adresse eures Pipedrive-Kontos, wie sie im Browser steht) |
| `bemerkung` | Routine | Quellen und Abweichungen, kurz |
| `ordner` | Drive | Pfad des Ordners `01_Aufmass_Planung` |

**3. Angaben als Datei schreiben** (UTF-8, außerhalb von Drive, zum Beispiel
`/tmp/aufmass-EZS-147.json`):

```json
{
  "kennung": "EZS-147",
  "kunde": "Chirurgie im Garberscenter",
  "kundenNr": "K-0815",
  "objekt": "Praxis Lüneburg",
  "strasse": "Am Sande 1",
  "plz": "21335",
  "ort": "Lüneburg",
  "ansprechpartner": "Dr. Petra Muster",
  "telefon": "04131 123456",
  "email": "praxis@example.org",
  "bemerkung": "Stammdaten aus HERO. Telefon aus Pipedrive ergänzt. Anschrift mit Impressum abgeglichen.",
  "pipedrive": { "dealId": 4711, "orgId": 12, "personId": 34, "pipelineId": 3,
                 "dealTitel": "Chirurgie Garberscenter", "host": "<euer-konto>.pipedrive.com" },
  "ordner": "04_Kunden/Chirurgie_im_Garberscenter/01_Projekte/EZS-147_Chirurgie_Garberscenter_Lueneburg/01_Aufmass_Planung"
}
```

`ordner` ist der Pfad ab der geteilten Ablage. Der lokale Pfad vom Mac geht auch
(alles ab `…/Geteilte Ablagen/ROOT_ProVision_Infra_Claude/` wird erkannt).

**4. Anmelden:**

```
. ~/.aufmass-zugang && node ~/aufmass-anbindung/aufmass-cli.js grunddatei /tmp/aufmass-EZS-147.json
```

(als MCP-Werkzeug: `grunddatei_anlegen` mit denselben Angaben)

Danach die Angaben-Datei unter `/tmp` löschen.

| Ausgabe | Bedeutung |
| --- | --- |
| „Grunddatei angelegt“ mit Dateiname | fertig. Die Datei liegt im Ordner |
| „Grunddatei angelegt“, „Ordner wird noch gesucht“ | fertig. Der Ordner ist in Drive noch nicht angekommen. Der Server versucht es von selbst weiter |
| „Grunddatei aktualisiert“ | fertig. Es gab sie schon, sie hat den neuen Stand |
| „Nichts geändert“ | fertig. Der Hinweis nennt den Grund |
| Fehler mit HTTP 401 oder 403 | Schlüssel abgelaufen oder widerrufen. Schritt abbrechen, an Jannes melden |
| anderer Fehler | Meldung notieren, im nächsten Lauf erneut. Nach drei Läufen an Jannes melden |

Derselbe Aufruf ist gefahrlos wiederholbar. Mit derselben Projektnummer entsteht nie
eine zweite Datei und nie ein zweites Aufmaß.

**5. Vorhandenes Aufmaß verknüpfen** (nur bei „noch mit keinem Drive-Ordner
verknüpft“). Die `projektId` steht in der Antwort aus Schritt 1:

```
. ~/.aufmass-zugang && node ~/aufmass-anbindung/aufmass-cli.js werkzeug drive_ordner_verknuepfen '{"projektId":"prj-…","ordner":"04_Kunden/…/01_Aufmass_Planung"}'
```

**6. Protokoll.** Eine Zeile je Projekt ins Laufprotokoll: Projektnummer, Ergebnis,
Dateiname. Die Ausgabe nennt außerdem eine Adresse „Im Werkzeug öffnen“. Sie darf in
die Meldung zum neuen Projekt, zum Beispiel in Slack. Wer sie antippt, landet direkt
bei der Rückfrage im Werkzeug.

### Was die Routine nie tut

- `.aufmass`-Dateien selbst anlegen, ändern, kopieren, verschieben oder löschen.
- `.aufmass`-Dateien nach HERO hochladen. Für `drive-hero-upload` gilt: Diese Endung
  wird übersprungen.
- Für ein neues Kundenprojekt `projekt_anlegen` aufrufen. Das Aufmaß entsteht erst,
  wenn ein Mensch die Datei öffnet und bestätigt.
- Eine verworfene Grunddatei neu anlegen. Nur wenn Jannes es ausdrücklich sagt, mit
  `"erneut": true` in den Angaben.
- Den Zugangsschlüssel ausgeben, in Dateien in Drive schreiben oder in Meldungen
  nennen.
