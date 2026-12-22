# Aufmaß-Tool für Schließanlagen und Zutrittslösungen

Werkzeug zur Aufnahme von Türaufmaßen beim Kunden vor Ort und zur Erstellung
des Schließplans im Büro. Läuft vollständig im Browser – ohne Installation
und ohne Internetverbindung.

Es gibt es in zwei Fassungen:

* **Einzeldatei** (`dist/aufmass-tool.html`) – eine Datei, Doppelklick,
  fertig. Kein Server, keine Anmeldung. Alle Daten bleiben auf dem Gerät.
* **Gemeinsame Fassung** (`dist/aufmasstool/`) – auf dem eigenen Webserver,
  mit Anmeldung über das Google-Konto der Organisation. Alle Aufmaße stehen
  auf allen Geräten zur Verfügung und gleichen sich von selbst ab – auch
  diese Fassung arbeitet ohne Netz weiter und holt später nach.
  Einrichtung: [INSTALLATION.md](INSTALLATION.md) (Schritt für Schritt für alle Teile)
  und [server/EINRICHTUNG.md](server/EINRICHTUNG.md) (Hintergründe)

## Was das Werkzeug kann

* **Aufmaß vor Ort** – alle für Schließanlagen relevanten Angaben je Tür,
  inklusive Fotos direkt aus der iPad-Kamera
* **Gliederung** nach Standort → Gebäude → Etage/Bereich; die Reihenfolge
  bestimmt die Gruppierung in allen PDF-Ausgaben. Ein Antippen öffnet den
  Bereich: dort stehen nur dessen Türen, und eine neue Tür ist ihm bereits
  zugeordnet
* **Schlankes Türformular** – eine Seite mit dem Nötigsten: Lage, Bauteile
  und zu jedem gewählten Bauteil Bauform, Ausführung und Maße. Alles Weitere
  liegt in zugeklappten Zeilen darunter, *Alle Angaben* öffnet sie auf einmal.
  Pflichtangaben sind gekennzeichnet, blockieren aber nichts. Jede neue Tür
  beginnt leer, auch nach *Speichern & nächste*
* **Vollständig mit dem Apple Pencil bedienbar** – feste Maße als Auswahl,
  Stückzahlen über – und +, und jedes Schreibfeld nimmt Handschrift an
* **Kreuzschließplan** – Zutrittsmatrix Türen × Spalten, direkt auf dem
  Aufmaß aufbauend. Eine Spalte ist eine Gruppe des Kunden (alle Mitglieder
  berechtigt), ein einzelner Mitarbeiter oder eine Schließung mit Rang im
  Plan; die Mitarbeiter- und Gruppenlisten stehen unter der Matrix. Spalten
  lassen sich mit einem langen Druck auf den Kopf greifen und verschieben
* **Europlan** – derselbe Plan in der Schreibweise der Hersteller, per
  Umschalter neben dem Kreuzschließplan: Zylinder mit Zyl.Nr., Stk., ESL,
  Bauform, Länge außen und innen und Ausführung, Schlüssel als Spalten mit
  X, I, Z, M und O. Der Europlan verdichtet: Personen mit eigener Tür
  werden Eigenschlüssel, gemeinsame Türen stehen in automatischen
  Gruppenspalten, gleichschließende Türen werden vorgeschlagen. Beide Ansichten sind bearbeitbar und immer synchron;
  gleichschließende Türen tragen dieselbe Zyl.Nr. wie ihre Haupttür
* **Zylinderangaben als Bestellgrundlage** – Bauform, Längen und
  Ausführung als Spalten in beiden Plänen, per Klick bearbeitbar, fehlende
  Angaben rot markiert, verschiedene Längen bei baugleichen Türen, darunter
  die Bestellübersicht (Zylinder nach Bauform und Länge, Schlüssel,
  Eigenschlüssel). Filter, Kompakt-Ansicht und Großansicht für große Pläne
* **PDF-Ausgaben** auf Knopfdruck: Türliste (kompakt und ausführlich),
  Kreuzschließplan, Europlan, Materialliste, Prüfprotokoll
* **Projektdatei** zum Austausch zwischen iPad und Büro-Rechner
* **Gemeinsame Ablage** (nur in der Fassung für den eigenen Webserver) –
  alle Aufmaße auf allen Geräten, Zuständigkeiten je Aufmaß, Zusammenführen
  bei gleichzeitiger Arbeit; der Pipedrive-Schlüssel liegt dann einmal auf
  dem Server statt auf jedem Gerät
* **Kundenfreigabe** – der Kunde setzt im Browser Kreuze und legt, wenn der
  Link es erlaubt, neue Mitarbeiter an (jeder mit eigener Spalte). Er sendet eine Rückmeldung oder gibt den Plan **verbindlich
  frei**; ein fertiger Plan lässt sich ihm auch nachträglich zur Freigabe
  vorlegen. Nach der Freigabe ist der Link für ihn gesperrt, das Werkzeug
  bleibt änderbar und zeigt den Vermerk. Mit gemeinsamer Ablage ist das ein
  kurzer Link; die Rückmeldung wartet im Werkzeug und wird erst nach Prüfung
  übernommen. Ohne Server kommt sie als Rückschlüssel zurück
* **Tür einsprechen** (mit gemeinsamer Ablage und OpenAI-Schlüssel auf dem
  Server) – alle Angaben zu einer Tür in einem Stück sprechen. Das Werkzeug
  nimmt auf, der Server lässt bei OpenAI erkennen und den Feldern zuordnen,
  das Formular zeigt je Feld einen Vorschlag. Übernommen wird nur, was
  bestätigt ist
* **Schnittstelle für Programme und Claude Code** (mit gemeinsamer Ablage) –
  ein persönlicher Zugangsschlüssel aus den Einstellungen ersetzt die
  Browser-Anmeldung. Der mitgelieferte MCP-Server lässt Claude Code Aufmaße
  lesen, anlegen und ändern, Türen und Gliederung pflegen, Kreuze setzen,
  PDF-Berichte erzeugen und die Bestellübersicht auslesen (Stückzahlen, offene
  Punkte, Kundenfreigabe - nur lesend); dazu Kommandozeile und Bibliothek für eigene Skripte
  (siehe `server/API.md`)

In der Einzeldatei verbleiben alle Daten auf dem jeweiligen Gerät; es findet
keinerlei Datenübertragung statt. In der gemeinsamen Fassung werden die
Aufmaße mit dem **eigenen** Server abgeglichen – an Dritte geht nichts außer
der Anmeldung bei Google – und, wenn eingerichtet, die Tonaufnahme eines
Diktats an OpenAI (siehe „Tür einsprechen“).

## Aufbau der Türangaben

Jede Angabe wird **genau einmal** erfasst. Was sich aus einer anderen Angabe
ergibt, wird nicht erneut gefragt:

### Die Schließanlage gilt für das ganze Projekt

Unter *Stammdaten → Schließanlage* wird einmal festgelegt:

* **Art der Anlage**: Mechanik, Elektronik oder Hybrid
* **das System** je Technologie (bei Hybrid beide)

An der einzelnen Tür wird das System **nicht erneut gewählt**. Nur bei einer
Hybridanlage steht dort noch eine Frage: ob diese Tür mechanisch oder
elektronisch ausgeführt wird. Das zugehörige System ergibt sich daraus
(`Model.tuerSystemId`).

Für den Ausnahmefall gibt es je Tür das Feld *Besonderheit zu dieser Tür* —
etwa für ein Fremdfabrikat im Bestand. Es bleibt leer, solange nichts abweicht.

| Angabe | Wo sie erfasst wird | Was daraus folgt |
|---|---|---|
| Art der Anlage und System | *Stammdaten → Schließanlage* | gilt für alle Türen; die Technologie folgt daraus |
| Ausführung der Tür | nur bei Hybridanlage im Abschnitt *Anlage* | bestimmt, welches der beiden Systeme für diese Tür gilt |
| Zylinder-Bauform | Abschnitt *Bauteile* | Doppelzylinder, Halbzylinder, Knaufzylinder … – ohne Technologie im Namen |
| Zylinder-Ausführung | Abschnitt *Bauteile* | BSZ (beidseitig schließbar), beidseitig elektronisch, Freidreh, Comfort, Anti-Panik, Monitoring, VdS, SKG mit Stufe, Wetterschutz … – jede einzeln anklickbar |
| Beschlag-Optionen | Abschnitt *Bauteile* | BSZ, VdS, SKG mit Stufe; „beidseitig elektronisch“ steht in der Ausführung des Beschlags |
| Knaufseite (vom mech. festen Knauf) | nur bei Bauform „Knaufzylinder" | beim Doppelknaufzylinder ist sie bereits bestimmt |
| Sicherheitsklasse | nur bei Beschlag-Bauform „Schutzbeschlag" | ES0 bis ES3 |

Die Systemkomponenten enthalten nur noch Bauteile, die es sonst nirgends gibt
(Wandleser, Netzwerkknoten, Programmiergeräte). Zylinder, Beschlag und Schloss
werden ausschließlich im Abschnitt *Bauteile* erfasst.

Widersprüche werden **gemeldet statt doppelt abgefragt**: Ein Halbzylinder
mit Innenlänge erzeugt einen Hinweis direkt im Formular und im Prüfprotokoll.
Den Abschnitt *Zutritt und Anforderungen* (Zutrittsseite, bauliche
Anforderungen) gibt es seit Fassung 1.2 nicht mehr – diese Angaben gehören
nicht in das Aufmaß der Schließanlage.

Aufmaße aus der früheren Fassung werden beim Öffnen automatisch überführt:
„Elektronikzylinder Freidreh / Komfort" wird zu Bauform „Doppelknaufzylinder"
plus Ausführung „Freidreh", „Not- und Gefahrenfunktion" zu „BSZ (beidseitig
schließbar)". Trug früher jede Tür ihr eigenes System, wird
daraus die Anlage des Projekts erschlossen (das je Technologie häufigste
System); weicht eine einzelne Tür davon ab, bleibt der Hinweis als
*Besonderheit zu dieser Tür* erhalten. Es gehen keine Angaben verloren.

## Projekt öffnen und schließen

Die Anwendung startet auf der Projektübersicht, **ohne** ein Projekt zu öffnen.
Gearbeitet wird erst nach einem Klick auf *Öffnen*. Der Wechsel zurück zur
Übersicht sichert das Projekt und schließt es wieder. So wird nie
versehentlich im falschen Aufmaß gearbeitet.

## Arbeitsschritte zurücknehmen

Innerhalb eines Projekts steht in der Kopfzeile ein **Zurück-Knopf**, der den
jeweils letzten Arbeitsschritt zurücknimmt – beliebig oft, bis zu
`Verlauf.MAX_SCHRITTE` Schritten. Der Knopf nennt, was zurückgenommen wird,
und zeigt, wie viele Schritte noch möglich sind. Am Rechner wirkt zusätzlich
Strg bzw. Cmd + Z.

Erfasst werden alle Arbeitsschritte: Türen anlegen, ändern, duplizieren und
löschen, Struktur bearbeiten, Schließungen und Berechtigungen, der Blanko-Plan
sowie Eingaben in den Formularen. Laufende Texteingaben werden zu einem
Schritt zusammengefasst, damit nicht jeder Tastendruck einen eigenen erzeugt.

Fotos würden einen solchen Verlauf sprengen. Sie werden deshalb ausgelagert
und je Bild nur einmal gehalten (`src/js/verlauf.js`): 20 Schritte mit einem
200-KB-Foto belegen rund 227 KB statt 4 MB. Beim Schließen des Projekts wird
der Verlauf verworfen.

## Tür einsprechen

Im Türformular steht oben rechts neben „Alle Angaben“ der
Knopf **Einsprechen** (auf dem Telefon nur das Mikrofon). Er erscheint,
sobald der Server einen OpenAI-Schlüssel hat, das Gerät angemeldet ist und
der Browser aufnehmen kann – sonst fehlt er, und das Formular bleibt, wie
es ist.

**Ablauf.** Aufnahme starten, alle Angaben zur Tür in einem Stück
sprechen („Büro Empfang, Halbzylinder 35 10, DIN links, Rosettengarnitur
Drücker Drücker, Dornmaß 55, Wandleser außen, Kabel liegt schon“),
Aufnahme beenden. Das Werkzeug schickt die Aufnahme samt dem Feldschema an
den eigenen Server; der lässt sie bei OpenAI in Text verwandeln und den
Feldern zuordnen (festes JSON-Schema, nur erlaubte Werte, nichts
Erfundenes). Zurück kommt der verstandene Text und je Feld ein Vorschlag:
Angabe, bisheriger Wert, neuer Wert, jeweils mit Haken. Was zu keinem Feld
passte, steht gesondert und wandert auf Wunsch in die Bemerkung. Erst
**Übernehmen** schreibt in die Tür; das Formular zeigt die Felder danach
zum Prüfen. Ein verhörter Text lässt sich im Dialog berichtigen und neu
zuordnen, ohne noch einmal zu sprechen.

**Mehrere Türen am Stück.** Wer in der Aufnahme **„neue Tür“** sagt (auch
„nächste Tür“), beginnt die nächste Tür. Das Werkzeug zerlegt den Text am
Befehl und ordnet jeden Teil für sich zu. Dann wird ohne Rückfrage
eingetragen: der erste Teil in die geöffnete Tür, jeder weitere als neue
Tür im selben Bereich, Gebäude oder Standort, mit eigener laufender Nummer.
Danach zeigt eine Zusammenfassung die angelegten Türen zum Prüfen, und
**„Weiter einsprechen“** öffnet sofort die nächste Tür in diesem Bereich
mit laufendem Diktat – so lassen sich ganze Etagen in einem Zug aufnehmen.
Eine Aufnahme darf fünf Minuten lang sein und höchstens dreißig Türen
enthalten. Was zu keinem Feld passte, steht je Tür in der Bemerkung.

**Was das Modell weiß.** Das Feldschema entsteht aus dem Katalog
(`Diktat.felder`): Name, Art, Frage, erlaubte Werte und Synonyme („Rosette
= Rosettengarnitur“, „Not- und Gefahrenfunktion = BSZ“). Eigene
Listeneinträge und Systeme aus den Einstellungen gehören dazu und werden
der Erkennung als Fachwörter mitgegeben. Zwei Längen beim Zylinder gelten
als außen und innen; ein genanntes Bauteil gilt als gebraucht; eine
SKG-Stufe setzt den SKG-Chip; ein Nacharbeitstext schaltet die Nacharbeit
ein. Bemerkungen werden ergänzt, nie überschrieben.

**Grenzen und Kosten.** Höchstens drei Minuten je Aufnahme und 10 MB; je
Person zwölf Diktate je Minute und 400 je Tag. Eine Tür kostet bei OpenAI
unter einem Cent. Zahlen wie 30/35 sollten im Vorschlag kurz geprüft
werden – genau dafür ist er da. Ohne Netz gibt es keinen Knopf; die
Einzeldatei ohne Server kennt das Einsprechen nicht.

**Datenschutz.** Nur die Aufnahme und das Feldschema verlassen den
eigenen Server, nie Kundenname, Adresse oder Schließplan. Der Server legt
weder Aufnahme noch Text noch Ergebnis ab. Der OpenAI-Schlüssel liegt
verschlüsselt in WordPress und erreicht kein Gerät. Die Einrichtung steht
in `server/EINRICHTUNG.md`, Schritt 8.

## Pipedrive-Anbindung

Unter *Einstellungen → Pipedrive* wird ein Zugriffsschlüssel (API-Token)
hinterlegt und die Pipeline gewählt, aus der Aufmaße entstehen sollen.
Danach erscheint in der Projektübersicht *Aus Pipedrive*: Das Werkzeug listet
die offenen Deals, und ein Tippen legt daraus ein Aufmaß an. Übernommen
werden Firmenname und Adresse der Organisation sowie Name, Telefon und E-Mail
des Ansprechpartners; Deal und Organisation bleiben im Projekt verknüpft
(`projekt.pipedrive`), samt Link zurück zum Deal.

**Das Werkzeug liest ausschließlich.** Es stellt nur GET-Abfragen und
verändert in Pipedrive nichts.

### Wann ein Aufmaß entsteht

Angeboten wird ein Deal genau dann, wenn alle vier Bedingungen zutreffen
(`Pipedrive.istZuUebernehmen`):

1. Er steht in der festgelegten **Pipeline** (z. B. Neukunden Funnel),
2. in der festgelegten **Phase** (z. B. Workshop / Aufmaß v.O.),
3. sein Status ist **offen** (weder gewonnen noch verloren),
4. und es liegt **noch kein Aufmaß** zu diesem Deal vor.

Ob der Deal dort neu angelegt oder hineingeschoben wurde, spielt keine
Rolle – maßgeblich ist, wo er jetzt steht. Damit ist derselbe Fall abgedeckt,
den eine spätere Automatik über einen Webhook behandeln würde: Die Regel ist
eine Funktion ohne Seiteneffekte und lässt sich unverändert weiterverwenden.

Deals, zu denen bereits ein Aufmaß besteht, erscheinen nicht in der Liste,
sondern aufklappbar darunter – von dort lässt sich das vorhandene Aufmaß
öffnen oder bewusst ein weiteres anlegen.

### Wenn kein Deal angeboten wird

Für diesen Fall gibt es einen Prüfbericht: *Einstellungen → Pipedrive →
Deals prüfen*, und derselbe Bericht auch im Dialog *Aus Pipedrive*, sobald
dort nichts zur Übernahme steht. Er liest die offenen Deals **ohne**
Pipeline- und Phasenfilter und zeigt zu jedem, in welcher Pipeline und Phase
er tatsächlich steht und woran die Regel scheitert. Damit wird die häufigste
Ursache sofort sichtbar: Der Deal steht in einer anderen Phase als
eingestellt, oder die gespeicherte Phase gehört gar nicht mehr zur
gespeicherten Pipeline. Der Bericht lässt sich als Text kopieren und
weitergeben; er enthält den Zugriffsschlüssel nicht.

Die Eingrenzung auf Pipeline und Phase wird zusätzlich im Werkzeug selbst
nachgeprüft. Sollte die Schnittstelle einen Filter einmal nicht beachten,
werden trotzdem nur passende Deals angeboten — und der Prüfbericht weist
auf die Abweichung hin.

### Zum Zugriffsschlüssel

Ein Pipedrive-API-Token gilt mit allen Rechten des Benutzerkontos und lässt
sich dort **nicht** auf reines Lesen beschränken. Er verbleibt ausschließlich
im Speicher des jeweiligen Geräts. `tests/test-pipedrive.js` weist nach, dass
er weder in ein Projekt, noch in eine Exportdatei, noch in einen Freigabe-Link
gelangt und nur im Kopf der Abfrage übergeben wird — nie in der Adresse, wo er
in Protokollen stehen bliebe. Geht ein Gerät verloren, ist der Token in
Pipedrive zurückzuziehen.

### Grenze: keine Automatik ohne Dienst

Ein Aufmaß entsteht, wenn Sie einen Deal auswählen — **nicht von selbst**,
sobald in Pipedrive ein Deal angelegt oder in die Phase geschoben wird. Der
Weg ist: *Projekte → Aus Pipedrive → Deal antippen*. Dafür müsste ein Webhook-Empfänger
dauerhaft laufen; eine Browser-Anwendung existiert nur, solange sie geöffnet
ist. Die Übernahme ist deshalb als reine Abbildung ohne Seiteneffekte gebaut
(`Pipedrive.aufProjektAbbilden`): Ein späterer Dienst kann dieselbe Funktion
mit denselben Daten verwenden, ohne dass etwas neu geschrieben werden muss.

Ob Pipedrive Abfragen unmittelbar aus dem Browser zulässt, hängt an dessen
CORS-Freigabe. Lehnt es ab, meldet das Werkzeug das verständlich; die übrigen
Funktionen bleiben davon unberührt. In diesem Fall wäre ein kleiner
Zwischendienst nötig.

## Matrix vom Kunden ausfüllen lassen

Unter *Schließplan → Kundenfreigabe* entsteht ein Link, den der Kunde im
Browser öffnet. Er sieht den vollständigen Plan samt Mitarbeitern und
Gruppen, kann aber nur die Felder anklicken, die zuvor freigegeben wurden –
alle übrigen sind schraffiert und gesperrt. Freigeben lässt sich spaltenweise,
wahlweise beschränkt auf noch leere Felder. Ein Tippen setzt ein Kreuz, ein
zweites nimmt es weg. **Je Link wird außerdem festgelegt, ob der Kunde neue
Mitarbeiter anlegen darf**: Name und Anzahl Schlüssel, danach steht die
Person als eigene Spalte im Plan und der Kunde kreuzt ihre Türen an.
Vorhandene Mitarbeiter und Gruppen sieht er nur. Hinweis und Rückmeldefrist
werden mitgegeben.

Der Kunde hat zwei Knöpfe: **„Rückmeldung senden“** und **„Rückmeldung
senden und Plan freigeben“**. Die Freigabe ist verbindlich – sie schließt die
Abstimmung ab, und die Seite sagt ihm, dass Änderungen danach nur noch gegen
Mehraufwand möglich sind. Ist der Plan fertig, lässt er sich dem Kunden über
*Kundenfreigabe → Plan zur verbindlichen Freigabe vorlegen* (oder über einen
bestehenden Link mit „Zur Freigabe vorlegen“) zur **nachträglichen Freigabe**
vorlegen: Er sieht den aktuellen Stand ohne Bearbeitung und klickt auf „Plan
verbindlich freigeben“. Nach einer Freigabe ist der Link für den Kunden
gesperrt; das Werkzeug bleibt änderbar und zeigt im Schließplan und im PDF den
Vermerk – mit Warnung, sobald der Plan seit der Freigabe geändert wurde.

**Mit gemeinsamer Ablage** (Fassung für den eigenen Webserver, angemeldet)
entsteht ein kurzer Link wie `https://www.provision-infra.de/f/k7m2p9x4qa`.
Die Rückmeldung – oder die Freigabe – liegt dann auf dem Server; Ersteller
und Zuständige bekommen eine E-Mail, und jedes zuständige Gerät zeigt sie in
der Kopfzeile und im Schließplan. Ein Bericht nennt jede Abweichung (Tür,
Spalte, bisher → neu, neue oder geänderte Mitarbeiter und Gruppen, neue
Spalten, die Freigabe, Anmerkung des Kunden). **Erst „Übernehmen" ändert das
Aufmaß**; „Verwerfen" legt die Rückmeldung ab. Der Server nimmt nur an, was
der Link erlaubt hat – andere Felder, Listen ohne Recht oder erfundene
Kennungen weisen die ganze Rückmeldung ab –, drosselt das Raten von Codes und
löscht erledigte Freigaben nach 180 Tagen. Jeder Link läuft ab (Vorgabe 30
Tage) und lässt sich zurückziehen. Einzelheiten in `server/EINRICHTUNG.md`.

**Ohne Server** (Einzeldatei) kommt die Rückmeldung als Datei oder als
Textschlüssel zurück und wird unter *Schließplan → Rückmeldung* eingelesen.
Übernommen wird ausschließlich, was für diesen Link freigegeben war; eine
veränderte Rückmeldung kann keine gesperrten Berechtigungen setzen und keine
Listen ändern, für die kein Recht eingeräumt war. Eine verbindliche Freigabe
gibt es nur über die gemeinsame Ablage. Die Übernahme lässt sich über den
Zurück-Knopf rückgängig machen.

**Es gibt dafür keinen Server.** Die Plandaten stehen im Anker (`#`) der
Adresse – dieser Teil einer Adresse wird von Browsern niemals an einen Server
gesendet. Die Aufmaßdaten verlassen damit weder Ihr Gerät noch das des Kunden.
Zwei Dinge folgen daraus:

* Der Link ist lang (bei rund 150 Feldern etwa 4.000 Zeichen, bei 3.400
  Feldern etwa 18.000). Die Anwendung warnt, wenn er sehr lang wird; er lässt
  sich dann auch als Datei versenden.
* Der Rückweg ist nicht automatisch: Der Kunde sendet Datei oder Schlüssel
  zurück. Die Rückmeldung enthält nur die Abweichungen und bleibt kurz.
* Die Anwendung muss dafür über eine Web-Adresse laufen (siehe iPad-Abschnitt);
  aus einer lokal geöffneten Datei heraus weist der Dialog darauf hin.

Links und Rückmeldungen aus Fassungen vor 1.2 werden nicht mehr angenommen –
sie wurden mit einem anderen Datenmodell erzeugt. Bitte neue Links erzeugen.

## Bedienung auf der Baustelle

Das Werkzeug ist auf die Bedienung mit einer Hand bzw. einem Finger ausgelegt.
`tests/test-bedienung.js` misst das nach und lässt keine Abweichung durch:

* jedes Bedienelement ist mindestens 44 px hoch
* Eingabefelder haben mindestens 16 px Schrift – darunter zoomt iOS beim
  Antippen in das Feld hinein
* die häufigste Aktion je Ansicht liegt als schwebender Knopf im unteren
  Fünftel (Daumenzone)
* die Aktionen im Formular stehen unten und bleiben beim Blättern sichtbar
* auf dem Telefon wandert die Navigation an den unteren Rand
* Matrixzellen sind 48 × 48 px groß

Das unter *Einstellungen* hinterlegte Logo erscheint auch in der Kopfzeile der
Anwendung, zusammen mit dem Firmennamen.

## Schließplan als Blanko-Plan

Unter *Schließplan → Blanko-Plan erzeugen* entsteht die Arbeitsgrundlage:
ein Generalhauptschlüssel, der an allen Türen berechtigt ist, und auf Wunsch
je Gruppe und je Mitarbeiter eine noch leere Spalte. Mehr ist nicht
voreingestellt – alle weiteren Schließungen und Gruppen benennen Sie selbst.
Vorab wird angezeigt, wie viele Spalten entstehen; vorhandene Spalten
bleiben erhalten oder werden auf Wunsch vorher entfernt.

## Türen je Bereich erfassen

In der Gliederung öffnet ein Antippen den jeweiligen Standort, das Gebäude
oder den Bereich. Dort stehen nur dessen Türen – nach Unterbereich gruppiert,
einschließlich der Türen in den Unterbereichen – sowie Kacheln zum
Weiterklicken. *+ Neue Tür hier* legt die Tür an, der Bereich ist bereits
eingetragen. *← Zurück zur Struktur* führt in die Gliederung zurück.

Wer stattdessen in der Türliste nach einem Bereich filtert, bekommt neue
Türen ebenfalls gleich diesem Bereich zugeordnet – derselbe Gedanke, zweiter
Weg.

## Gliederung wiederherstellen

Verweisen Türen auf Bereiche, die es in der Gliederung nicht mehr gibt,
meldet die Strukturansicht das oben mit der Zahl der betroffenen Türen.
Beim Löschen über die Oberfläche passiert das nicht (dabei werden die
Türen abgehängt), sondern nur, wenn die Gliederung auf anderem Weg
verloren ging, etwa durch einen Abgleich. Die Türen selbst sind dann
vollständig. Zwei Wege zurück:

* **Bereiche wiederherstellen** (Knopf im Hinweis) legt die fehlenden
  Bereiche unter denselben Kennungen neu an, unter einem Standort und
  einem Gebäude, die als „wiederhergestellt“ gekennzeichnet sind. Alle
  Türen hängen sofort wieder an ihrem Bereich; die Einträge werden dann
  nur noch umbenannt. Nennen alle Türen eines Bereichs dieselbe Etage,
  heißt er gleich so.
* **Nur Gliederung übernehmen:** Liegt eine Sicherung von vorher vor
  (Export des Projekts, „Alle Projekte sichern“ oder die Projektdaten aus
  einer Datenbanksicherung des Servers), wird sie auf der Projektübersicht
  über *Projekt importieren* eingelesen. Bei gleicher Kennung bietet das
  Werkzeug „Nur Gliederung übernehmen“ an: Es ergänzt nur die Standorte,
  Gebäude und Bereiche, die fehlen, setzt wiederhergestellte Platzhalter
  auf Name und Platz aus der Sicherung zurück und lässt Türen und alles
  andere unangetastet.

## Erscheinungsbild

Farben und Formen sind von **provision-infra.de** abgenommen. Die Werte sind
aus Bildschirmaufnahmen der Website ausgelesen, nicht geschätzt:

| Rolle | Wert | Verwendung |
|---|---|---|
| Hausfarbe (Gold) | `#fcc91d` | gefüllte Hauptaktionen, gewählte Zustände |
| Schrift darauf | `#0a1637` | dunkles Navy auf Gold |
| Seitengrund | `#02092b` | Grundfläche der dunklen Darstellung |
| Karte | `#0a1637` | Inhaltskarten |
| Karte, zweite Ebene | `#131f40` | verschachtelte Karten, Leisten |

Dazu die Formensprache der Website: Knöpfe als **Pillen**, Karten mit 16 px
Rundung, kräftige Überschriften mit enger Laufweite.

**Gold trägt die Hauptaktion, nie die Fließschrift.** Auf Weiß erreicht Gold
nur 1,6:1 Kontrast und wäre nicht zu lesen. Für Schrift, Linien und den
aktiven Reiter gilt deshalb `--akzent`: in der dunklen Darstellung ebenfalls
Gold (wie auf der Website), in der hellen das Marken-Navy `#14306e`.

### Hell, dunkel oder wie das Gerät

*Einstellungen → Erscheinungsbild*. Vorbelegt ist **dunkel** – das ist der
Auftritt der Website. Bei Sonne auf der Baustelle ist die helle Darstellung
oft besser abzulesen; sie ist ebenso markengetreu (Navy-Schrift, goldene
Hauptaktion). Die Wahl wird vor dem ersten Bild angewandt, damit beim Start
nichts aufblitzt.

Die **Kundenfreigabe-Seite** trägt dasselbe Erscheinungsbild, folgt aber dem
Gerät des Kunden – sie hat keine Einstellungen.

Die **PDF-Ausgaben** bleiben davon unberührt: Gedruckt wird auf Weiß, mit
Marken-Navy für Überschriften und Linien und einem schmalen goldenen Streifen
unter dem Seitenkopf.

### Zur Schrift

Die Website nutzt eine geometrische Grotesk. Das Werkzeug lädt bewusst
**keine Schrift aus dem Netz** – es muss ohne Verbindung starten, und der
Build weist jeden externen Verweis zurück. Verwendet wird deshalb die
nächstliegende Schrift, die auf jedem iPad und Mac bereitliegt:
*Avenir Next*, mit Segoe UI und der Systemschrift als Rückfall. Soll die
echte Hausschrift verwendet werden, müssen die Schriftdateien (`.woff2`)
beiliegen; sie werden dann in die Datei eingebettet.

`tests/test-erscheinungsbild.js` prüft mit 40 Nachweisen, dass die gemessenen
Hausfarben in der Gestaltung stehen, jede Schriftfarbe in beiden
Darstellungen den Kontrast nach WCAG AA erreicht, die Wahl den Neustart
überlebt und Gold auf Papier nicht als Schriftfarbe auftaucht.

## Bedienung mit dem Apple Pencil

**Handschrift wird von iPadOS umgesetzt, nicht von diesem Werkzeug.** Apples
„Kritzeln“ (Scribble) wandelt Geschriebenes in jedem Textfeld in Druckschrift
um; einzuschalten unter *Einstellungen → Apple Pencil → Kritzeln*. Safari
bietet keine Schnittstelle an, über die eine Webseite selbst Handschrift
erkennen könnte – die `HandwritingRecognition`-API gibt es nur in Chrome und
auf ChromeOS. Das Werkzeug kann also nur dafür sorgen, dass Kritzeln überall
funktioniert, und genau das tut es:

* **Kein einziges `<input type="number">` mehr.** In ein Zahlenfeld schreibt
  Kritzeln nicht hinein. Alle 13 früheren Zahlenfelder sind Textfelder mit
  Zifferntastatur – gleiche Eingabe, aber beschreibbar.
* **Kein Feld baut sich während der Eingabe neu auf.** Das hätte die
  Schrifterkennung mitten im Wort abgebrochen. Die Gesamtlänge des Zylinders
  und die Widerspruchshinweise werden an Ort und Stelle fortgeschrieben.
  `tests/test-stift.js` schreibt in jedes sichtbare Feld jeder Ansicht und
  jedes Dialogs und prüft, dass es danach noch steht und den Fokus hat.
* **Stiftmodus** (*Einstellungen → Apple Pencil*): größere Schreibflächen,
  56 px je Zeile, Bemerkungsfelder 120 px. Vorbelegt; im Büro abschaltbar.

## Feste Größen werden ausgewählt, nicht getippt

Überall, wo es ein übliches Raster gibt, steht eine Auswahl bereit. Jede hat
zusätzlich *anderes Maß …* – kein Wert ist dadurch ausgeschlossen, und ein
Komma wird angenommen (27,5).

| Angabe | Raster |
|---|---|
| Zylinderlänge außen/innen, Bestandslänge | 10 · 27,5 · 30 … 120 mm |
| Dornmaß | 25 … 120 mm |
| Entfernung | 72 · 74 · 78 · 88 · 92 · 94 mm |
| Vierkant / Nuss | 7 · 8 · 8,5 · 9 · 10 mm |
| Türblattstärke | 38 … 100 mm |
| Profilbreite | 40 … 120 mm |
| Stulpbreite / Stulplänge / Riegelausschluss | eigene Raster |
| Verriegelungspunkte | 1 · 2 · 3 · 5 · 7 |
| Türbreite / Türhöhe | DIN 18101 und gängige Rohrrahmenmaße |

Stückzahlen – baugleiche Türen, vorhandene Schlüssel, Medien je Person –
werden über **– und +** gestellt. Das Feld dazwischen bleibt beschreibbar,
damit auch 48 schnell gesetzt ist; ein noch nicht erfasster Zähler bleibt
leer, denn „0 Schlüssel“ wäre eine Aussage und „noch nicht erfasst“ etwas
anderes.

Getippt oder geschrieben werden muss damit nur noch, was wirklich frei ist:
Türnummer, Bezeichnung, Namen, Fabrikat und Bemerkungen.

Eine Auswahl verliert dabei nie einen Wert: Steht ein gespeicherter Eintrag
nicht (mehr) in der Liste – etwa aus einem alten Aufmaß –, wird er mit
aufgenommen und als *(aus dem Bestand)* gekennzeichnet, statt beim nächsten
Speichern zu verschwinden.

## Türformular

Beim Anlegen zeigt das Formular nur, was die Tür wirklich braucht:

1. **Lage:** Bezeichnung / Raum, Standort / Gebäude / Bereich, Etage.
2. **Bauteile:** Zylinder, Beschlag, Schloss, Wandleser und weitere.
3. **Je gewähltem Bauteil** eine Zeile mit Bauform, Ausführung bzw.
   Bestückung und den Maßen. Nicht gewählte Bauteile erscheinen nicht.
4. **Foto, Bemerkung und Nacharbeit.**

Alles andere liegt darunter in zugeklappten Zeilen: *Mehr zur Tür*, *Mehr
zum Zylinder*, *Mehr zum Beschlag*, *Mehr zum Schloss*, *Elektronik und
Vernetzung*, *Türdaten*, *Bestand / Altanlage*. Steht dort schon etwas, nennt
die Zeile die Anzahl, und beim Bearbeiten ist sie bereits offen. **Alle
Angaben** klappt alles auf einmal auf. Es ist kein Feld weggefallen.

## Pflichtangaben an der Tür

Pflicht ist, was für die Bestellung zwingend gebraucht wird. Welche Angaben
das sind, hängt davon ab, welche Bauteile die Tür hat:

| Gilt wann | Pflicht |
|---|---|
| immer | Bezeichnung/Raum · Standort/Gebäude/Bereich · mindestens ein Bauteil · bei Hybridanlage: mechanisch oder elektronisch |
| Zylinder | Art (Bauform) · Länge außen · Länge innen · Knaufseite beim Knaufzylinder · Zutrittsseite |
| Beschlag | Bauform · Ausführung · Bestückung · Dornmaß · Entfernung · Vierkant/Nuss · Türblattstärke · DIN-Richtung |
| Schloss | Bauform · Funktion · Dornmaß · Entfernung · DIN-Richtung |

Stromversorgung und Vernetzung sind bewusst **keine** Pflichtangaben – auch
nicht beim Wandleser oder beim elektronischen Beschlag. Vor Ort ist oft noch
nicht geklärt, woher der Strom kommt; das wird später mit der Technik
abgestimmt. Die Felder bleiben im Formular, zählen aber nicht als fehlend.

Die Liste denkt mit: Beim Briefkastenzylinder wird keine Länge verlangt, beim
Halbzylinder nur die Außenlänge, beim Stoßgriff kein Dornmaß. Die Längen
werden erst verlangt, wenn die Bauform feststeht – vorher ist nicht
entscheidbar, ob es überhaupt welche gibt.

**Gesperrt wird nichts.** Vor Ort ist ein Maß nicht immer zu bekommen; die Tür
lässt sich jederzeit speichern. Sie erhält dann den Status *Klärung nötig*,
wird in der Türliste gekennzeichnet und steht im Prüfprotokoll. Sobald alle
Angaben vorliegen, springt der Status auf *Aufgemessen*. Wer den Status selbst
wählt, behält ihn – die automatische Führung lässt sich im Formular
wiederherstellen.

Einsteckschloss-Details, Türmaße, Zarge und Kabelweg sind ausdrücklich
freiwillig und nie Pflicht.

## Mitarbeiter und Gruppen im Schließplan

Unter der Matrix steht die Karte **Mitarbeiter und Gruppen** – die eine
Stelle, an der Namen gepflegt werden. Der Ablauf ist bewusst in drei
Schritten gehalten:

1. **Mitarbeiter nacheinander anlegen.** „+ Mitarbeiter“ öffnet den Dialog
   mit Name, Funktion und Medien. „Anlegen“ schließt ihn; „Anlegen & neuer
   Mitarbeiter“ (auch Enter im Namensfeld) legt an und öffnet gleich den
   nächsten, leeren Dialog. Beim Anlegen gibt es keine Gruppenauswahl.
2. **Gruppen nacheinander anlegen.** „+ Gruppe“ fragt nur den Namen (frei,
   etwa Verwaltung, Reinigung, EDV) und ob die Gruppe eine Spalte im Plan
   bekommt. „Anlegen“ oder „Anlegen & neue Gruppe“ – wie bei den
   Mitarbeitern. Beim Anlegen gibt es keine Mitgliederauswahl.
3. **Zuordnen, sobald beides da ist.** In der Gruppe (Chip antippen) werden
   die Mitglieder angetippt, beim angelegten Mitarbeiter („Bearbeiten“) seine
   Gruppen – mehrere Gruppen sind möglich, und beides wirkt in beide
   Richtungen. Solange es noch keine Gruppen beziehungsweise Mitarbeiter
   gibt, steht an der Stelle ein Hinweis statt der Auswahl.

Eine Spalte im Plan ist entweder

* eine **Gruppe** – alle Mitglieder sind über diese Spalte berechtigt,
* ein **Mitarbeiter** – für Berechtigungen, die nur er bekommt, oder
* eine **Schließung** mit Rang im Plan (GHS, HS, GS, UGS, EZ, extern), bei
  der die Träger aus der Mitarbeiterliste gewählt werden; ohne benannten
  Träger stehen Art und Anzahl der Medien direkt an der Spalte (etwa zwei
  Generalhauptschlüssel im Tresor).

**Die Medien werden je Mitarbeiter geführt** – mehrere Arten gleichzeitig,
etwa ein Transponder und ein Smartphone. Daraus ergeben sich die Stückzahlen
in Spaltenkopf, Legende und Materialliste. Steht jemand einzeln *und* über
seine Gruppe im Plan, erscheint ein Hinweis; gezählt wird er trotzdem nur
einmal. Spalten lassen sich mit einem zwei Sekunden langen Druck auf den
Spaltenkopf greifen und samt Kreuzen nach links oder rechts ziehen.

Aufmaße aus Fassung 1.1 werden beim Öffnen überführt: Die Personen je
Schließung werden zur Mitarbeiterliste, benannte Gruppen zu Gruppen mit
Mitgliedern, von Hand gezählte Medien bleiben an der Spalte. Es gehen keine
Angaben verloren.

## Materialliste als Bestellgrundlage

Die Liste ist nach Gewerk (Schließanlage / Türtechnik), darin nach Technik
(Mechanik / Elektronik), darin nach Hersteller und schließlich nach
Bauteilart gegliedert. **Jede Bauteilart hat eigene Maßspalten**, weil jede
über andere Maße bestellt wird:

| Bauteilart | Spalten |
|---|---|
| Zylinder | Länge außen · Länge innen · Gesamtlänge · Knaufseite |
| Beschlag | Bestückung · Türblattstärke · Dornmaß · Entfernung · Nuss · DIN |
| Schloss | Funktion · Dornmaß · Entfernung · DIN · Stulp · Falle · Riegel/Punkte/Norm |

Dazu je Zeile **Art.-Nr.** und **Preis** als Leerspalten zum Ausfüllen beim
Lieferanten – das Werkzeug erfindet keine Artikelnummern. Die Türnummern je
Position sind im Export zuschaltbar, standardmäßig aus, damit die Maßspalten
Platz haben.

Die Identmedien aus dem Schließplan stehen **je Mitarbeiter genau einmal**
– mit Funktion, Gruppen, den Spalten, über die er berechtigt ist, und der
**Art des Mediums** samt Anzahl (Schlüssel, Transponder, Karte …; die
Auswahl ergibt sich aus den Systemen des Projekts). Dazu die Schließungen
ohne benannten Träger mit ihrer eigenen Liste und je Art eine Summe. Fehlt
die Art, steht dort ausdrücklich „– offen –“ statt einer Lücke.

Unter *Stammdaten → Bestellangaben* lassen sich Kommission/Bestellzeichen und
eine abweichende Lieferadresse pflegen. Beides erscheint am Ende der
Materialliste; was bereits im Dokumentenkopf steht (Kunde, Objekt, Adresse,
Ansprechpartner, Anlagen-Nr., System), wird dort nicht wiederholt.

Gleiche Bauteile werden zusammengefasst, bei unterschiedlichem Maß oder
unterschiedlicher Ausführung aber getrennt gehalten – die Zeile ohne Zusatz
wird dann ausdrücklich als *Standardausführung* benannt, damit zwei ähnliche
Zeilen nicht wie eine Doppelung wirken. Zwei Beschläge, die sich nur in der
DIN-Richtung unterscheiden, bleiben zwei Artikel.

`tests/test-exportlisten.js` prüft mit 32 Nachweisen, dass keine Position
doppelt erscheint, kein Bauteil über zwei Wege in die Liste gelangt, die
Mengen mit dem Aufmaß übereinstimmen und die Spalten im erzeugten Dokument
tatsächlich stehen.

## Unterstützte Systeme

**Elektronik:** EVVA AirKey · EVVA Xesar · SimonsVoss MobileKey ·
SimonsVoss System 3060 · SimonsVoss System AX · Keyota · Nuki

**Mechanik (EVVA):** 4KS · 3KS plus · MCS · ICS · EPS · Dual · A5 · FPS ·
AirKey kombiniert

Fehlende Varianten lassen sich unter *Einstellungen → Eigene Katalogeinträge*
ergänzen; die Komponentenlisten der Systeme sind bewusst als Arbeitsgrundlage
angelegt und im Quelltext (`src/js/catalog.js`) an den eigenen Lieferumfang
anpassbar.

## Nutzung

### Die Einzeldatei — der einfachste Weg

`dist/aufmass-tool.html` enthält das gesamte Programm. Sie lässt sich auf
jedem Weg öffnen und braucht keine Einrichtung:

* per Doppelklick vom Rechner
* aus einem Ordner heraus auf jedem Gerät
* auf eine Website gelegt und über deren Adresse aufgerufen
* per `<iframe>` in eine bestehende Seite eingebettet

In allen vier Fällen geprüft (`tests/test-ueberall.js`): keine Netzanfrage,
Daten bleiben nach dem Neuladen erhalten, PDF-Erzeugung funktioniert.

### Auf dem iPad (vor Ort)

Zwei Wege, beide voll offline-fähig:

1. **Als App vom Server:** Seite in Safari öffnen → Teilen-Symbol →
   *Zum Home-Bildschirm*. Die Anwendung startet danach wie eine App und
   funktioniert ohne Netz (Service Worker legt sie im Gerät ab).
2. **Als Einzeldatei:** `dist/aufmass-tool.html` in *Dateien* ablegen und von
   dort öffnen. Diese Datei enthält das gesamte Programm und braucht nichts
   weiter.

### Am Rechner (Büro)

`src/index.html` im Browser öffnen, oder `dist/aufmass-tool.html` per
Doppelklick. Für die gehostete Fassung:

```
npm start        # lokaler Webserver auf http://localhost:8080
```

### Dateiausgabe

Die Anwendung erkennt selbst, wie sie ausgeliefert wird, und wählt den
passenden Weg für PDF- und Projektdateien:

* lokal geöffnet oder von einem Webserver → üblicher Browser-Download
* in einer eingebetteten Umgebung, die eigene Downloads unterbindet →
  die dort bereitgestellte Speicherfunktion (der Betrachter bestätigt
  Dateiname und Größe)

### Datenaustausch iPad ↔ Büro

*Export → Projekt exportieren* erzeugt eine `.json`-Datei. Diese per AirDrop,
Mail oder Cloud auf das andere Gerät bringen und dort über
*Projekte → Projekt importieren* einlesen. Ohne Fotos wird die Datei
deutlich kleiner.

*Export → Alle Projekte sichern* schreibt sämtliche Aufmaße des Geräts in
eine Datei. Dieselbe Stelle *Projekt importieren* liest sie wieder ein,
etwa auf einem neuen iPad; bereits vorhandene Aufmaße werden nur auf
Nachfrage überschrieben, sonst als Kopie daneben gelegt.

## Aufbau

```
src/
  index.html              Einstiegsseite
  css/app.css             Gestaltung (Touch-tauglich, heller und dunkler Modus)
  js/catalog.js           Fachlicher Stammdaten-Katalog (Systeme, Zylinder, …)
  js/model.js             Datenmodell, Migration, Plausibilitätsprüfung
  js/europlan.js          Europlan: Faltung des Kreuzplans (X/I/Z/M/O), Bearbeitung, Bestellübersicht
  js/pdf.js               Eigener PDF-Writer (ohne Fremdbibliothek)
  js/reports.js           Die vier PDF-Ausgaben
  js/store.js             Speicherung (IndexedDB), Export/Import, Fotos
  js/verlauf.js           Rücknahme von Arbeitsschritten
  js/freigabe.js          Kundenfreigabe der Matrix (Kodierung)
  js/pipedrive.js         Pipedrive-Anbindung (ausschließlich lesend)
  freigabe.html           Seite, die der Kunde über den Link öffnet
                          (Kurzlink über den Server oder Daten im Anker)
  js/app.js               Grundgerüst der Oberfläche, Autospeicherung
  js/views-*.js           Die einzelnen Ansichten (views-europlan.js: die Europlan-Ansicht)
  js/main.js              Navigation und Start
  sw.js                   Offline-Bereitstellung
tools/build.js            Erzeugt die eigenständige Einzeldatei
tools/build-artifact.js   Erzeugt die Fassung für die gehostete Veröffentlichung
tools/build-anbindung.js  Erzeugt das Paket für Claude Code und eigene Programme
tools/mcp/                MCP-Server, Kommandozeile und Bibliothek (Zugangsschlüssel statt Anmeldung)
server/aufmass-sync/      WordPress-Plugin der gemeinsamen Ablage (Schnittstelle: server/API.md)
tests/                    Testreihen (siehe unten)
dist/aufmass-tool.html    Eigenständige Fassung (aus `npm run build`)
dist/aufmass-anbindung.zip  Anbindung für Claude Code (liegt auch im Ordner für den Webserver)
```

### Schnittstelle und Claude Code

Die gemeinsame Ablage ist eine REST-Schnittstelle (`/wp-json/aufmass/v1/`).
Programme weisen sich mit einem **Zugangsschlüssel** aus, den jede angemeldete
Person im Werkzeug unter *Einstellungen → Zugang für Programme und Claude Code*
erzeugt – nur lesen oder lesen und schreiben, mit Ablaufdatum, jederzeit
widerrufbar, im Namen der Person. Für Claude Code genügt ein Befehl:

```
claude mcp add aufmass --env AUFMASS_URL=https://www.provision-infra.de \
  --env AUFMASS_SCHLUESSEL=aufm_… -- node ~/aufmass-anbindung/aufmass-mcp.js
```

Der MCP-Server (`tools/mcp/aufmass-mcp.js`, ohne Abhängigkeiten) bietet 17
Werkzeuge: Aufmaße auflisten, lesen und anlegen, Stammdaten, Gliederung, Türen
(mit Prüfung der Felder gegen den Katalog), Schließplan und Berechtigungen,
PDF-Berichte, Katalog. Jede Änderung speichert mit der gelesenen Version und
führt bei 409 dreiseitig zusammen – wie zwischen zwei Geräten. Einzelheiten:
`server/API.md`.

### Warum ein eigener PDF-Writer?

Das Aufmaß entsteht im Keller, in der Tiefgarage, im Rohbau – also genau dort,
wo keine Verbindung besteht. Eine über ein CDN nachgeladene PDF-Bibliothek
wäre in dem Moment nicht verfügbar, in dem sie gebraucht wird. `src/js/pdf.js`
erzeugt PDF 1.4 vollständig lokal: Helvetica in WinAnsi-Kodierung (deutsche
Umlaute korrekt), Tabellen mit Seitenumbruch, gedrehte Spaltenköpfe und
JPEG-Einbettung für die Türfotos.

## Tests

```
npm test              # alle Testreihen
npm run test:pdf      # nur PDF-Writer
npm run test:e2e      # nur Browser-Durchlauf
```

Die Testreihen prüfen:

| Reihe | Umfang |
|---|---|
| `test-entdoppelung.js` | kein Begriff steht in zwei Auswahllisten, keine Technologie in der Bauform, Überführung älterer Aufmaße |
| `test-pdf.js` | Textmetrik, WinAnsi-Kodierung, Zeilenumbruch, xref-Offsets, Stream-Längen, JPEG-Parser |
| `test-robustheit.js` | leere und fehlerhafte Projekte, Grenzwerte, 300 Türen × 40 Schließungen, verwaiste Matrixeinträge, Importfehler |
| `test-reports.js` | Erzeugung aller PDF-Ausgaben inklusive Randfälle |
| `test-e2e.js` | vollständiger Durchlauf im echten Browser: Projekt anlegen, Struktur, Türen, Matrix, PDF-Download, Neuladen, Import, iPad- und Telefonbreite |
| `test-bereich-gruppen.js` | Bereich aus der Gliederung öffnen und dort Türen erfassen, Pflichtangaben und ihre Folgen für den Status, freiwillige Felder, Gruppen und Mitarbeiter als Spalten samt Medien je Mitarbeiter |
| `test-exportlisten.js` | Materialliste: keine Doppelungen, Mengen stimmen mit dem Aufmaß überein, eigene Maßspalten je Bauteilart und die Leerspalten im erzeugten Dokument |
| `test-bedienung.js` | Größe aller Bedienelemente (≥ 44 px), Schriftgröße der Eingabefelder (≥ 16 px gegen das Hineinzoomen auf iOS), Daumenzone, kein seitliches Scrollen |
| `test-erscheinungsbild.js` | Hausfarben, Kontraste nach WCAG AA in beiden Darstellungen, Wahl der Darstellung samt Beständigkeit, Kundenseite, Farben auf dem Papier |
| `test-stift.js` | Bedienbarkeit mit dem Apple Pencil: kein Zahlenfeld in irgendeiner Ansicht, feste Maße als Auswahl, Stückzahlen als Zähler, Schreibprobe in jedem Feld jedes Dialogs, Stiftmodus, kein stiller Datenverlust in Auswahllisten |
| `test-standalone.js` | Einzeldatei aus `dist/`: startet per `file://`, stellt nachweislich keine einzige Netzanfrage |
| `test-ueberall.js` | Einzeldatei per Doppelklick, von einer Website und als Einbettung — je mit Datenerhalt nach dem Neuladen |
| `test-offline-pwa.js` | Laden über http, Netz trennen, Neustart ohne Verbindung, Erfassen und PDF-Erzeugung im Offline-Zustand |
| `test-downloads.js` | zweiter Ausgabeweg: Übergabe an eine bereitgestellte Speicherfunktion, Ablehnung durch den Betrachter, Größenfehler |
| `test-personen.js` | Mitarbeiter und Gruppen nacheinander anlegen (Anlegen / Anlegen & neuer …), Zuordnung in beide Richtungen, Spalten und Medienzahlen, Löschen, Träger einer Schließung |
| `test-gliederung.js` | Strukturbaum nach einer Zusammenführung, verwaiste Bereiche erkennen und wiederherstellen, Gliederung aus einer Sicherung übernehmen - ohne eine Tür anzufassen |
| `test-verschieben.js` | Spalten im Schließplan per langem Druck verschieben, mit echten Zeigerereignissen |
| `test-diktat.js` | Tür einsprechen gegen einen echten PHP-Server mit OpenAI-Attrappe: Vorschlag, Berichtigung, Übernahme, Serie mit „neue Tür“, Fehlerpfade |
| `test-abgleich.js` / `test-abgleich-offen.js` | zwei Geräte, ein Aufmaß, echter Serverteil: Zusammenführen, Konflikte, ohne Netz, Fotos - und der Fall, dass eine fremde Änderung eintrifft, während hier getippt wird |
| `test-angriffe.js` | Angriffsproben gegen die Schnittstelle: gefälschte Ausweise, Cookies, Kurzlink-Raten, Drosseln, Fotos mit falschem Inhalt, fehlendes Kopffeld, Riesen- und Tief-JSON, Bauplan-Schlüssel, gleichzeitiges Speichern |
| `test-europlan-modell.js` | Europlan im Modell gegen die vier EVVA-Trainingspläne (HS- und Z-Anlage, je Euro- und Kreuzplan): Faltung in beide Richtungen zellgenau, Bearbeitungsschritte, Gleichschließung, ESL, Produktcode, Bestellübersicht |
| `test-europlan.js` | Europlan im Browser: Umschalten, Bearbeiten mit Wirkung im Kreuzplan und zurück, Inhaber anlegen, Gleichschließung, Bestellübersicht, Europlan-PDF |
| `test-tuerformular.js` | Türformular auf einer Seite: welche Felder je Bauteil sichtbar sind, dass jede Angabe erreichbar bleibt, Zähler an den zugeklappten Zeilen, fehlende Pflichtangaben anspringen, Bearbeiten, Telefonbreite |
| `test-api.js` | Schnittstelle für Programme gegen den echten PHP-Code: Zugangsschlüssel erzeugen, Rechte lesen/schreiben, Widerrufen, Bibliothek mit Zusammenführung bei 409, MCP-Server als Kindprozess (alle Werkzeuge, Fehlerpfade, Leseschlüssel), Bestellübersicht für den Agenten (Summen, Lücken, Freigabe, große Anlagen), Kommandozeile, Drossel |
| `test-haertung.js` | fremde Daten im Werkzeug: Import mit Skript-Namen, Kreisen in der Gliederung, falschen Bilddaten und Bauplan-Schlüsseln; PDF mit bösen Texten; Kundenseite; Riesendatei; Meldungen über Dialogen; Schutzdatei des Ordners |

Die Browser-Tests laufen gegen Chromium über Playwright.

## Hinweis zur fachlichen Verantwortung

Die Plausibilitätsprüfung weist auf fehlende Angaben und auf Widersprüche hin
(etwa Fluchtweg-Kennzeichnung ohne Panikschloss). Sie ersetzt keine fachliche
Prüfung. Zylinderlängen, Beschläge sowie Brandschutz- und
Fluchtweganforderungen sind vor Bestellung gegen die tatsächlichen Türmaße und
die geltenden Vorgaben zu prüfen.
