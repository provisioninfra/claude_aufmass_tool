<?php
/**
 * grunddateien.php — Aufmaß-Dateien in Google Drive.
 *
 * Zwei Dinge, die zusammengehören:
 *
 *  1. Die GRUNDDATEI. Wird ein neues Kundenprojekt angelegt, meldet die
 *     Büro-Routine es hier an: Stammdaten des Kunden, die Projektnummer
 *     und der Ordner des Projekts in Drive. Der Server vergibt dafür schon
 *     die Kennung des künftigen Aufmaßes und legt im Ordner eine Datei
 *     „….aufmass“ ab. Ein Aufmaß entsteht dadurch noch NICHT - erst wenn
 *     jemand die Datei (oder den Eintrag im Werkzeug) öffnet und bestätigt.
 *     Weil die Kennung feststeht, entsteht auch dann nur ein Aufmaß, wenn
 *     zwei Geräte die Datei öffnen.
 *
 *  2. Die KOPIE. Liegt das Aufmaß auf dem Server, wird nach jedem Speichern
 *     der aktuelle Stand in dieselbe Datei geschrieben. Es bleibt bei einer
 *     Datei: Der Inhalt wird überschrieben, der Link bleibt. Aufmaße, die
 *     nicht aus einer Grunddatei stammen, bekommen ihre Kopie, sobald im
 *     Werkzeug ein Drive-Ordner verknüpft ist.
 *
 * Das Ablegen darf den Abgleich nie aufhalten oder scheitern lassen. Es
 * läuft deshalb nach der Antwort an das Gerät, höchstens alle zwanzig
 * Sekunden je Aufmaß, und bei einem Fehler später erneut. Die Projektdaten
 * selbst werden dabei nie verändert - die Verknüpfung steht in einer
 * eigenen Tabelle.
 */

if (!defined('ABSPATH')) { exit; }

class Aufmass_Grunddateien {

    /** Frühestens so viele Sekunden nach dem letzten Ablegen wird erneut abgelegt. */
    const MINDESTABSTAND = 20;
    /** So lange hält ein Vorgang die Zeile für sich, in Sekunden. Vor dem
     *  Hochladen wird noch einmal um diese Spanne verlängert - das Suchen
     *  eines Ordners über seinen Pfad kann bei einer langsamen Ablage allein
     *  schon länger dauern. */
    const SPERRE = 150;
    /** Höchstens so viele offene Grunddateien nimmt der Server an. */
    const OFFEN_MAX = 300;
    /** Höchstens so viele neue Grunddateien je Person und Stunde. */
    const NEU_JE_STUNDE = 60;
    /** Nach so vielen Fehlversuchen in Folge ruht das Ablegen bis zum nächsten Speichern. */
    const VERSUCHE_MAX = 12;
    /** Wartezeit nach dem n-ten Fehlversuch, in Sekunden. */
    const WARTEZEITEN = array(30, 120, 300, 900, 3600, 10800, 21600, 43200, 86400, 86400, 86400, 86400);
    /** Höchstens so viele offene Grunddateien werden dem Werkzeug genannt. */
    const LISTE_MAX = 200;

    /** Einzeilige Stammdaten mit ihrer größten Länge. */
    const FELDER = array(
        'name' => 200, 'kunde' => 200, 'kundenNr' => 60, 'objekt' => 200, 'strasse' => 200, 'plz' => 12,
        'ort' => 120, 'ansprechpartner' => 160, 'telefon' => 60, 'email' => 190, 'anlagenNr' => 100,
        'bearbeiter' => 120, 'kommission' => 120, 'systemDetail' => 200
    );
    /** Mehrzeilige Stammdaten. */
    const FELDER_LANG = array('bemerkung' => 6000, 'lieferAdresse' => 600);

    private static $nachlauf_angemeldet = false;

    private static function tabelle() { return Aufmass_Datenbank::tabelle('drive'); }

    /**
     * Der Mindestabstand zwischen zwei Ablagen desselben Aufmaßes. Lässt sich
     * in der wp-config.php mit AUFMASS_DRIVE_ABSTAND (Sekunden) verstellen.
     */
    private static function abstand() {
        if (defined('AUFMASS_DRIVE_ABSTAND') && is_numeric(AUFMASS_DRIVE_ABSTAND)) {
            return max(1, min(3600, (int) AUFMASS_DRIVE_ABSTAND));
        }
        return self::MINDESTABSTAND;
    }

    /* ---------------------------------------------------------------- */
    /* Hilfsmittel                                                       */
    /* ---------------------------------------------------------------- */

    /** Datenbankzeit jetzt plus $sekunden. */
    private static function zeit($sekunden = 0) {
        if ($sekunden === 0) { return Aufmass_Datenbank::jetzt(); }
        return gmdate('Y-m-d H:i:s', time() + (int) $sekunden) . '.000000';
    }

    private static function iso($zeit) {
        if (!$zeit) { return ''; }
        return str_replace(' ', 'T', substr((string) $zeit, 0, 26)) . 'Z';
    }

    private static function kurz($text, $laenge) {
        $text = (string) $text;
        return function_exists('mb_substr') ? mb_substr($text, 0, $laenge) : substr($text, 0, $laenge);
    }

    /** Text aus einer Eingabe: nur Skalare, ohne Steuerzeichen, gekürzt. */
    private static function text($wert, $laenge, $mehrzeilig = false) {
        if (!is_scalar($wert) || is_bool($wert)) { return ''; }
        $t = (string) $wert;
        /* Kein gültiges UTF-8 wäre später als JSON nicht mehr zu speichern. */
        if (function_exists('mb_check_encoding') && !mb_check_encoding($t, 'UTF-8')) { return ''; }
        $t = str_replace(array("\r\n", "\r"), "\n", $t);
        $t = $mehrzeilig ? preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/', '', $t)
                         : preg_replace('/[\x00-\x1f\x7f]+/', ' ', $t);
        return self::kurz(trim((string) $t), $laenge);
    }

    private static function zeile($projekt_id) {
        global $wpdb;
        $tab = self::tabelle();
        return $wpdb->get_row($wpdb->prepare("SELECT * FROM $tab WHERE projekt_id = %s", (string) $projekt_id), ARRAY_A);
    }

    private static function ist_projekt_kennung($id) {
        return is_string($id) && (bool) preg_match('/^[A-Za-z0-9_-]{1,64}$/', $id);
    }

    /** Eine neue Kennung in der Form, die auch das Werkzeug vergibt. */
    private static function neue_kennung() {
        return 'prj-' . base_convert((string) (int) round(microtime(true) * 1000), 10, 36) . '-' . substr(bin2hex(random_bytes(8)), 0, 9);
    }

    /** Adresse des Werkzeugs - neben der Kundenseite, die der Server schon kennt. */
    public static function werkzeug_adresse() {
        $seite = Aufmass_Freigaben::seite_pruefen((string) get_option('aufmass_freigabe_seite', ''));
        return preg_replace('#[^/]+\.html$#', '', $seite);
    }

    public static function oeffnen_adresse($projekt_id) {
        return self::werkzeug_adresse() . '#aufmass=' . rawurlencode((string) $projekt_id);
    }

    /* ---------------------------------------------------------------- */
    /* Eingaben prüfen                                                   */
    /* ---------------------------------------------------------------- */

    /** Die Projektnummer aus dem Büro (z. B. „EZS-147“). '' wenn leer, null wenn unbrauchbar. */
    public static function kennung_pruefen($wert) {
        $t = self::text($wert, 80);
        if ($t === '') { return ''; }
        if (!preg_match('/^[\p{L}\p{N}][\p{L}\p{N} ._\/#-]{0,59}$/u', $t)) { return null; }
        return $t;
    }

    /** Nur bekannte Stammdatenfelder, als Text, in ihrer Länge begrenzt. */
    public static function stammdaten_pruefen($roh) {
        if (!is_array($roh)) {
            return new WP_Error('stammdaten_fehlen', 'Es wurden keine Stammdaten übergeben (stammdaten: { kunde, objekt, … }).', array('status' => 400));
        }
        $unbekannt = array();
        $aus = array();
        foreach ($roh as $feld => $wert) {
            if (isset(self::FELDER[$feld])) { $t = self::text($wert, self::FELDER[$feld]); }
            elseif (isset(self::FELDER_LANG[$feld])) { $t = self::text($wert, self::FELDER_LANG[$feld], true); }
            elseif ($feld === 'aufmassDatum') { $t = (is_string($wert) && preg_match('/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/', $wert)) ? $wert : ''; }
            elseif ($feld === 'anlagenart') { $t = in_array($wert, array('mechanik', 'elektronik', 'hybrid'), true) ? $wert : ''; }
            else { $unbekannt[] = self::kurz(preg_replace('/[^A-Za-z0-9_]/', '', (string) $feld), 40); continue; }
            if ($t !== '') { $aus[$feld] = $t; }
        }
        if (count($unbekannt)) {
            return new WP_Error('stammdaten_unbekannt',
                'Unbekannte Stammdatenfelder: ' . implode(', ', array_slice($unbekannt, 0, 10)) . '. Erlaubt: '
                . implode(', ', array_merge(array_keys(self::FELDER), array_keys(self::FELDER_LANG), array('aufmassDatum', 'anlagenart'))) . '.',
                array('status' => 400));
        }
        if (empty($aus['kunde']) && empty($aus['objekt'])) {
            return new WP_Error('stammdaten_fehlen', 'Mindestens der Kunde oder das Objekt muss genannt sein.', array('status' => 400));
        }
        return $aus;
    }

    /** Verknüpfung zu Pipedrive: nur Kennungen und der Link, nie Zugangsdaten. */
    public static function pipedrive_pruefen($roh) {
        if (!is_array($roh)) { return null; }
        $zahl = function ($w) { return (is_scalar($w) && preg_match('/^[0-9]{1,12}$/', (string) $w) && (int) $w > 0) ? (int) $w : null; };
        $deal = $zahl(isset($roh['dealId']) ? $roh['dealId'] : null);
        if ($deal === null) { return null; }
        $host = isset($roh['host']) && is_string($roh['host']) ? strtolower(trim(preg_replace('#^https?://#i', '', $roh['host']), " /")) : '';
        if (!preg_match('/^[a-z0-9][a-z0-9-]{0,60}\.pipedrive\.com$/', $host)) { $host = ''; }
        return array(
            'dealId' => $deal,
            'orgId' => $zahl(isset($roh['orgId']) ? $roh['orgId'] : null),
            'personId' => $zahl(isset($roh['personId']) ? $roh['personId'] : null),
            'pipelineId' => $zahl(isset($roh['pipelineId']) ? $roh['pipelineId'] : null),
            'dealTitel' => self::text(isset($roh['dealTitel']) ? $roh['dealTitel'] : '', 200),
            'host' => $host,
            'dealLink' => $host !== '' ? 'https://' . $host . '/deal/' . $deal : '',
            'uebernommen' => gmdate('Y-m-d\TH:i:s\Z')
        );
    }

    /** Das Grundgerüst eines Aufmaßes, wie es das Werkzeug beim Einlesen vervollständigt. */
    private static function projekt_aus($projekt_id, $stamm, $pipedrive) {
        $jetzt = gmdate('Y-m-d\TH:i:s\Z');
        $p = array('id' => $projekt_id);
        $p['name'] = !empty($stamm['name']) ? $stamm['name'] : (!empty($stamm['kunde']) ? $stamm['kunde'] : $stamm['objekt']);
        foreach ($stamm as $feld => $wert) { $p[$feld] = $wert; }
        $p['pipedrive'] = $pipedrive;
        $p['erstellt'] = $jetzt;
        $p['geaendert'] = $jetzt;
        foreach (array('standorte', 'tueren', 'schliessungen', 'mitarbeiter', 'gruppen') as $liste) { $p[$liste] = array(); }
        $p['matrix'] = new stdClass();
        return $p;
    }

    /** Vorgabe für den Dateinamen: Projektnummer und Kunde, ohne Umlaute und Leerzeichen. */
    public static function dateiname_aus($daten, $kennung) {
        $teile = array();
        foreach (array($kennung, is_array($daten) && isset($daten['kunde']) ? $daten['kunde'] : '') as $t) {
            $t = strtr((string) $t, array('ä' => 'ae', 'ö' => 'oe', 'ü' => 'ue', 'Ä' => 'Ae', 'Ö' => 'Oe', 'Ü' => 'Ue', 'ß' => 'ss'));
            $t = trim(preg_replace('/[^A-Za-z0-9-]+/', '_', $t), '_');
            if ($t !== '') { $teile[] = substr($t, 0, 60); }
        }
        $teile[] = 'Aufmass';
        return Aufmass_Drive::dateiname(implode('_', $teile));
    }

    /**
     * Der Inhalt der Datei. Dieselbe Form wie eine aus dem Werkzeug
     * exportierte Projektdatei - jede Fassung des Werkzeugs kann sie über
     * „Projekt importieren“ lesen. Vorangestellt ein Hinweis für Menschen,
     * die die Datei in Drive öffnen.
     */
    public static function datei_inhalt($art, $projekt_id, $daten, $angaben = array()) {
        if (!is_array($daten)) { return false; }
        $daten = Aufmass_Projekte::objekte_wahren(Aufmass_Projekte::codes_entfernen(Aufmass_Projekte::fotos_entladen($daten)));
        $daten['id'] = (string) $projekt_id;
        $huelle = array(
            'hinweis' => 'Aufmaß-Datei. Öffnen mit dem Aufmaß-Werkzeug: per Doppelklick auf einem Rechner, auf dem das Werkzeug installiert ist, sonst im Werkzeug über „Projekt importieren“ oder über die Adresse unter „oeffnen“. '
                . ($art === 'grunddatei'
                    ? 'Dies ist die Grunddatei eines neuen Kundenprojekts: Sie enthält die Stammdaten. Beim Öffnen fragt das Werkzeug, ob daraus ein Aufmaß angelegt werden soll.'
                    : 'Dies ist der Stand des Aufmaßes vom letzten Abgleich. Die Datei wird bei jedem Abgleich überschrieben; Änderungen an der Datei selbst gehen verloren. Fotos sind nicht enthalten, sie liegen in der gemeinsamen Ablage des Werkzeugs.'),
            'oeffnen' => self::oeffnen_adresse($projekt_id),
            'typ' => 'schliessanlagen-aufmass',
            'version' => 1,
            'datei' => array(
                'art' => $art === 'grunddatei' ? 'grunddatei' : 'stand',
                'projektId' => (string) $projekt_id,
                'kennung' => isset($angaben['kennung']) ? (string) $angaben['kennung'] : '',
                'stand' => isset($angaben['version']) ? (int) $angaben['version'] : 0,
                'geaendertAm' => isset($angaben['geaendertAm']) ? (string) $angaben['geaendertAm'] : '',
                'geaendertVon' => isset($angaben['geaendertVon']) ? (string) $angaben['geaendertVon'] : '',
                'abgelegtAm' => Aufmass_Datenbank::marke()
            ),
            'exportiert' => gmdate('Y-m-d\TH:i:s\Z'),
            'einstellungen' => null,
            'projekt' => $daten
        );
        $json = json_encode($huelle, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR);
        if (!is_string($json) || $json === '') { return false; }
        /* Kleine Dateien lesbar umbrochen - wer sie in Drive ansieht, findet den Hinweis sofort. */
        if (strlen($json) < 600000) {
            $schoen = json_encode($huelle, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR | JSON_PRETTY_PRINT);
            if (is_string($schoen) && $schoen !== '') { $json = $schoen; }
        }
        return $json;
    }

    /* ---------------------------------------------------------------- */
    /* Auskunft                                                          */
    /* ---------------------------------------------------------------- */

    /** Eine Zeile so, wie sie nach außen gegeben wird. */
    private static function beschreiben($z) {
        $ordner = Aufmass_Drive::ist_kennung((string) $z['ordner_id'])
            ? array('id' => $z['ordner_id'], 'name' => (string) $z['ordner_name'], 'link' => Aufmass_Drive::ordner_link($z['ordner_id'])) : null;
        $datei = Aufmass_Drive::ist_kennung((string) $z['datei_id'])
            ? array('id' => $z['datei_id'], 'name' => (string) $z['datei_name'], 'link' => Aufmass_Drive::datei_link($z['datei_id'])) : null;
        return array(
            'projektId' => $z['projekt_id'],
            'kennung' => (string) $z['kennung'],
            'status' => (string) $z['vorlage_status'],
            'oeffnen' => self::oeffnen_adresse($z['projekt_id']),
            'ordner' => $ordner,
            /* Ein Ordner, der noch gesucht wird (Pfad oder Link, noch nicht in Drive gefunden) */
            'ordnerAngabe' => $ordner ? '' : (string) $z['ordner_pfad'],
            'datei' => $datei,
            'standVersion' => (int) $z['stand_version'],
            'standAm' => self::iso($z['stand_am']),
            'wartet' => !empty($z['faellig_am']),
            'fehler' => (string) $z['fehler']
        );
    }

    private static function projekt_da($projekt_id) {
        global $wpdb;
        $pt = Aufmass_Datenbank::tabelle('projekte');
        $z = $wpdb->get_row($wpdb->prepare("SELECT id, geloescht FROM $pt WHERE id = %s", (string) $projekt_id), ARRAY_A);
        if (!$z) { return ''; }
        return (int) $z['geloescht'] === 1 ? 'geloescht' : 'da';
    }

    /** Für den Abgleich: alle Grunddateien, aus denen noch kein Aufmaß geworden ist. */
    public static function liste_offen() {
        global $wpdb;
        $tab = self::tabelle();
        /* Grunddateien mit Projektnummer zuerst: Sie kommen aus dem Büro und
           dürfen nicht hinter namenlosen Einträgen aus der Liste fallen. */
        $zeilen = $wpdb->get_results("SELECT * FROM $tab WHERE vorlage_status = 'offen' ORDER BY (CASE WHEN kennung = '' THEN 1 ELSE 0 END) ASC, angelegt_am DESC LIMIT " . (int) self::LISTE_MAX, ARRAY_A);
        $aus = array();
        foreach (($zeilen ?: array()) as $z) {
            $d = json_decode((string) $z['vorlage'], true);
            if (!is_array($d)) { continue; }
            $feld = function ($k) use ($d) { return isset($d[$k]) && is_string($d[$k]) ? $d[$k] : ''; };
            $aus[] = array(
                'projektId' => $z['projekt_id'],
                'kennung' => (string) $z['kennung'],
                'kunde' => $feld('kunde'), 'objekt' => $feld('objekt'),
                'strasse' => $feld('strasse'), 'plz' => $feld('plz'), 'ort' => $feld('ort'),
                'ansprechpartner' => $feld('ansprechpartner'), 'anlagenNr' => $feld('anlagenNr'),
                'angelegtAm' => self::iso($z['angelegt_am']),
                'inDrive' => Aufmass_Drive::ist_kennung((string) $z['datei_id'])
            );
        }
        return $aus;
    }

    /** Eine Grunddatei samt ihrem Inhalt - für das Öffnen über den Link oder die Liste. */
    public static function holen($projekt_id) {
        $z = self::ist_projekt_kennung($projekt_id) ? self::zeile($projekt_id) : null;
        $da = self::ist_projekt_kennung($projekt_id) ? self::projekt_da($projekt_id) : '';
        if (!$z && $da === '') {
            return new WP_Error('unbekannt', 'Unter dieser Kennung gibt es weder ein Aufmaß noch eine Grunddatei.', array('status' => 404));
        }
        $aus = array(
            'projektId' => (string) $projekt_id,
            /* Gibt es das Aufmaß schon auf dem Server? Dann wird es abgeglichen statt neu angelegt. */
            'aufmass' => $da,
            'eintrag' => $z ? self::beschreiben($z) : null,
            'projekt' => null
        );
        if ($z && $z['vorlage_status'] === 'offen' && $da === '') {
            $d = json_decode((string) $z['vorlage'], true);
            if (is_array($d)) {
                $d['id'] = $z['projekt_id'];
                $aus['projekt'] = Aufmass_Projekte::objekte_wahren($d);
            }
        }
        return $aus;
    }

    /** Für die Stammdaten im Werkzeug: Wo liegt die Kopie dieses Aufmaßes? */
    public static function status($projekt_id) {
        $z = self::zeile($projekt_id);
        $aus = array(
            'eingerichtet' => Aufmass_Drive::eingerichtet(),
            'abgeglichen' => self::projekt_da($projekt_id) === 'da',
            'verknuepft' => false,
            'kennung' => $z ? (string) $z['kennung'] : ''
        );
        if ($z && ($z['ordner_id'] !== '' || $z['ordner_pfad'] !== '')) {
            $aus = array_merge($aus, self::beschreiben($z));
            $aus['verknuepft'] = true;
        }
        return $aus;
    }

    /**
     * Was ist zu einer Projektnummer schon bekannt? Für die Büro-Routine,
     * bevor sie Kundendaten zusammensucht: Gibt es die Grunddatei schon,
     * ist daraus ein Aufmaß geworden, wurde sie verworfen - oder trägt ein
     * von Hand angelegtes Aufmaß diese Nummer als Anlagen-Nr.?
     * Dieselbe Reihenfolge wie in anlegen().
     */
    public static function nach_kennung($wert) {
        global $wpdb;
        $kennung = self::kennung_pruefen($wert);
        if ($kennung === null || $kennung === '') {
            return new WP_Error('kennung_ungueltig', 'Die Projektnummer (kennung) fehlt oder enthält unerlaubte Zeichen.', array('status' => 400));
        }
        $tab = self::tabelle();
        $z = $wpdb->get_row($wpdb->prepare(
            "SELECT * FROM $tab WHERE kennung = %s AND vorlage_status <> '' ORDER BY angelegt_am ASC LIMIT 1", $kennung), ARRAY_A);
        if ($z) {
            return array_merge(self::beschreiben($z), array(
                'bekannt' => true,
                'aufmass' => self::projekt_da($z['projekt_id']),
                'verknuepft' => ($z['ordner_id'] !== '' || $z['ordner_pfad'] !== ''),
                'mehrere' => false));
        }
        $pt = Aufmass_Datenbank::tabelle('projekte');
        $bekannt = $wpdb->get_col($wpdb->prepare(
            "SELECT id FROM $pt WHERE geloescht = 0 AND LOWER(anlagen_nr) = %s LIMIT 3", strtolower($kennung)));
        if (count($bekannt ?: array()) > 0) {
            $zeile = self::zeile($bekannt[0]);
            $aus = $zeile ? self::beschreiben($zeile) : array('projektId' => $bekannt[0], 'oeffnen' => self::oeffnen_adresse($bekannt[0]),
                'ordner' => null, 'ordnerAngabe' => '', 'datei' => null, 'standVersion' => 0, 'standAm' => '', 'wartet' => false, 'fehler' => '');
            return array_merge($aus, array(
                'kennung' => $kennung, 'status' => 'uebernommen', 'bekannt' => true, 'aufmass' => 'da',
                'verknuepft' => (bool) ($zeile && ($zeile['ordner_id'] !== '' || $zeile['ordner_pfad'] !== '')),
                'mehrere' => count($bekannt) > 1));
        }
        return array('bekannt' => false, 'kennung' => $kennung);
    }

    /** Für die Einstellungsseite: Zahlen und die letzten Fehler. */
    public static function uebersicht() {
        global $wpdb;
        $tab = self::tabelle();
        $fehler = $wpdb->get_results("SELECT projekt_id, kennung, ordner_name, ordner_pfad, fehler, versuche, faellig_am FROM $tab WHERE fehler <> '' ORDER BY geaendert_am DESC LIMIT 10", ARRAY_A);
        return array(
            'verknuepft' => (int) $wpdb->get_var("SELECT COUNT(*) FROM $tab WHERE ordner_id <> ''"),
            'offen' => (int) $wpdb->get_var("SELECT COUNT(*) FROM $tab WHERE vorlage_status = 'offen'"),
            'wartend' => (int) $wpdb->get_var("SELECT COUNT(*) FROM $tab WHERE faellig_am IS NOT NULL"),
            'fehler' => $fehler ?: array()
        );
    }

    /* ---------------------------------------------------------------- */
    /* Grunddatei anlegen                                                */
    /* ---------------------------------------------------------------- */

    /**
     * Meldet ein neues Kundenprojekt an. Mit derselben Projektnummer
     * (kennung) erneut aufgerufen, entsteht nichts Zweites: Eine offene
     * Grunddatei wird auf den neuen Stand gebracht; gibt es schon ein
     * Aufmaß dazu, bleibt alles, wie es ist.
     */
    public static function anlegen($eingabe, $benutzer) {
        global $wpdb;
        if (!$benutzer) { return new WP_Error('nicht_angemeldet', 'Nicht angemeldet.', array('status' => 401)); }
        if (!is_array($eingabe)) {
            return new WP_Error('daten_fehlen', 'Es wurden keine Angaben übergeben.', array('status' => 400));
        }
        $stamm = self::stammdaten_pruefen(isset($eingabe['stammdaten']) ? $eingabe['stammdaten'] : null);
        if (is_wp_error($stamm)) { return $stamm; }
        $kennung = self::kennung_pruefen(isset($eingabe['kennung']) ? $eingabe['kennung'] : '');
        if ($kennung === null) {
            return new WP_Error('kennung_ungueltig', 'Die Projektnummer (kennung) darf nur Buchstaben, Ziffern, Leerzeichen und . _ / # - enthalten, höchstens 60 Zeichen.', array('status' => 400));
        }
        /* Im Büro steht die Projektnummer im Feld Anlagen-Nr. - so findet man das Aufmaß wieder. */
        if ($kennung !== '' && empty($stamm['anlagenNr'])) { $stamm['anlagenNr'] = self::kurz($kennung, 100); }
        $pipedrive = self::pipedrive_pruefen(isset($eingabe['pipedrive']) ? $eingabe['pipedrive'] : null);
        $ordner = self::text(isset($eingabe['ordner']) ? $eingabe['ordner'] : '', 1000);
        if ($ordner !== '' && Aufmass_Drive::kennung_aus($ordner) === '' && (preg_match('#^https?://#i', $ordner) || Aufmass_Drive::pfad_teile($ordner) === null)) {
            return new WP_Error('ordner_ungueltig', 'Der Ordner ist weder ein Link auf einen Drive-Ordner noch ein Pfad ab der geteilten Ablage (z. B. 04_Kunden/Muster_GmbH/01_Projekte/EZS-147_Muster/01_Aufmass_Planung).', array('status' => 400));
        }
        $dateiname = self::text(isset($eingabe['dateiname']) ? $eingabe['dateiname'] : '', 180);
        if ($dateiname !== '') { $dateiname = Aufmass_Drive::dateiname($dateiname); }

        $tab = self::tabelle();
        $jetzt = self::zeit();
        $merkmale = array('neu' => false, 'aktualisiert' => false, 'hinweis' => '');
        $projekt_id = '';

        if ($kennung !== '') {
            $z = $wpdb->get_row($wpdb->prepare(
                "SELECT * FROM $tab WHERE kennung = %s AND vorlage_status <> '' ORDER BY angelegt_am ASC LIMIT 1", $kennung), ARRAY_A);
            if ($z && $z['vorlage_status'] === 'uebernommen') {
                return array_merge(self::beschreiben($z), $merkmale, array(
                    'hinweis' => self::projekt_da($z['projekt_id']) === 'geloescht'
                        ? 'Das Aufmaß zu ' . $kennung . ' wurde im Werkzeug gelöscht und liegt dort noch im Papierkorb. Es wurde nichts geändert.'
                        : 'Zu ' . $kennung . ' gibt es bereits ein Aufmaß. Es wurde nichts geändert.'));
            }
            if ($z && $z['vorlage_status'] === 'verworfen' && empty($eingabe['erneut'])) {
                return array_merge(self::beschreiben($z), $merkmale, array(
                    'hinweis' => 'Die Grunddatei zu ' . $kennung . ' wurde im Werkzeug verworfen und wird nicht von selbst neu angelegt (mit erneut: true ausdrücklich möglich).'));
            }
            if ($z) {
                /* Offen (oder ausdrücklich erneut): auf den neuen Stand bringen */
                $projekt_id = $z['projekt_id'];
                $aendern = array(
                    'vorlage' => wp_json_encode(self::projekt_aus($projekt_id, $stamm, $pipedrive)),
                    'vorlage_status' => 'offen',
                    'auftrag' => (int) $z['auftrag'] + 1,
                    'versuche' => 0,
                    'geaendert_am' => $jetzt
                );
                if ($dateiname !== '' && $z['datei_id'] === '') { $aendern['datei_name'] = $dateiname; }
                if ($ordner !== '' && $ordner !== $z['ordner_pfad'] && Aufmass_Drive::kennung_aus($ordner) !== $z['ordner_id']) {
                    /* Ein anderer Ordner als bisher: neu suchen, neue Datei dort */
                    $aendern['ordner_pfad'] = $ordner;
                    $aendern['ordner_id'] = '';
                    $aendern['ordner_name'] = '';
                    $aendern['datei_id'] = '';
                }
                $hat_ordner = ($ordner !== '' || $z['ordner_id'] !== '' || $z['ordner_pfad'] !== '');
                if ($hat_ordner) { $aendern['faellig_am'] = $jetzt; }
                $wpdb->update($tab, $aendern, array('projekt_id' => $projekt_id));
                $merkmale['aktualisiert'] = true;
            } else {
                /* Ein Aufmaß, das von Hand angelegt wurde und diese Projektnummer trägt? */
                $pt = Aufmass_Datenbank::tabelle('projekte');
                $bekannt = $wpdb->get_col($wpdb->prepare(
                    "SELECT id FROM $pt WHERE geloescht = 0 AND LOWER(anlagen_nr) = %s LIMIT 3", strtolower($kennung)));
                if (count($bekannt ?: array()) > 0) {
                    $aus = array('projektId' => $bekannt[0], 'kennung' => $kennung, 'status' => 'uebernommen',
                        'oeffnen' => self::oeffnen_adresse($bekannt[0]), 'ordner' => null, 'ordnerAngabe' => '', 'datei' => null,
                        'standVersion' => 0, 'standAm' => '', 'wartet' => false, 'fehler' => '');
                    $hinweis = 'Zu ' . $kennung . ' gibt es bereits ' . (count($bekannt) > 1 ? 'mehrere Aufmaße' : 'ein Aufmaß') . ' (Anlagen-Nr.). Es wurde keine Grunddatei angelegt.';
                    /* Genau eines, ein Ordner ist genannt, und noch keine Kopie eingerichtet:
                       dann bekommt dieses Aufmaß seine Kopie in diesem Ordner. */
                    if (count($bekannt) === 1 && $ordner !== '' && Aufmass_Drive::eingerichtet()) {
                        $vorhanden = self::zeile($bekannt[0]);
                        if ((!$vorhanden || ($vorhanden['ordner_id'] === '' && $vorhanden['ordner_pfad'] === '')) && Aufmass_Projekte::darf_pruefen($bekannt[0], $benutzer)) {
                            $v = self::verknuepfen($bekannt[0], $ordner, $benutzer, $dateiname);
                            if (!is_wp_error($v)) {
                                $aus = array_merge($aus, $v);
                                $hinweis .= ' Das vorhandene Aufmaß legt seine Kopie jetzt in diesem Ordner ab.';
                            } else {
                                $hinweis .= ' Der Ordner ließ sich nicht verknüpfen: ' . $v->get_error_message();
                            }
                        }
                    }
                    return array_merge($aus, $merkmale, array('hinweis' => $hinweis));
                }
            }
        }

        if ($projekt_id === '') {
            /* Eine neue Zeile. Ohne Grenze könnte ein Programm mit einem
               Schreibschlüssel (oder ein Fehler in einer Routine) beliebig
               viele anlegen: Die echten fielen aus der Liste der Geräte, und
               jede Zeile stünde mit ihren Versuchen in der Warteschlange vor
               den Kopien der Aufmaße. */
            $offen = (int) $wpdb->get_var("SELECT COUNT(*) FROM $tab WHERE vorlage_status = 'offen'");
            if ($offen >= self::OFFEN_MAX) {
                return new WP_Error('zu_viele_offen',
                    'Es liegen bereits ' . $offen . ' offene Grunddateien vor. Bitte zuerst im Werkzeug übernehmen oder verwerfen.',
                    array('status' => 409));
            }
            if (!Aufmass_Drossel::zaehlen_fuer('grunddatei-neu-' . (string) $benutzer['id'], self::NEU_JE_STUNDE, 3600)) {
                return Aufmass_Drossel::zu_viele();
            }
            $projekt_id = self::neue_kennung();
            $ok = $wpdb->insert($tab, array(
                'projekt_id' => $projekt_id,
                'kennung' => (string) $kennung,
                'vorlage' => wp_json_encode(self::projekt_aus($projekt_id, $stamm, $pipedrive)),
                'vorlage_status' => 'offen',
                'ordner_id' => '', 'ordner_name' => '', 'ordner_pfad' => $ordner,
                'datei_id' => '', 'datei_name' => $dateiname,
                'stand_version' => 0, 'stand_am' => null,
                'auftrag' => 1, 'faellig_am' => $ordner !== '' ? $jetzt : null,
                'versuche' => 0, 'fehler' => '', 'sperre_bis' => null,
                'angelegt_am' => $jetzt, 'angelegt_von' => (string) $benutzer['id'], 'geaendert_am' => $jetzt
            ));
            if ($ok === false) {
                return new WP_Error('db_fehler', 'Die Grunddatei ließ sich nicht anlegen (Datenbankfehler).', array('status' => 500));
            }
            $merkmale['neu'] = true;
            /* Zwei gleichzeitige Meldungen derselben Projektnummer: Es bleibt die ältere. */
            if ($kennung !== '') {
                $erste = $wpdb->get_var($wpdb->prepare(
                    "SELECT projekt_id FROM $tab WHERE kennung = %s AND vorlage_status <> '' ORDER BY angelegt_am ASC, projekt_id ASC LIMIT 1", $kennung));
                if ($erste && $erste !== $projekt_id) {
                    $wpdb->delete($tab, array('projekt_id' => $projekt_id));
                    $projekt_id = $erste;
                    $merkmale['neu'] = false;
                }
            }
        }

        /* Gleich versuchen, die Datei abzulegen - so erfährt der Aufrufer sofort, ob sie liegt. */
        $z = self::zeile($projekt_id);
        if ($z && !empty($z['faellig_am'])) {
            if (!Aufmass_Drive::eingerichtet()) {
                $merkmale['hinweis'] = 'Die Grunddatei steht im Werkzeug bereit. In Drive liegt noch keine Datei, weil Google Drive auf dem Server nicht eingerichtet ist.';
            } else {
                $e = self::eine_abarbeiten($projekt_id);
                if (is_wp_error($e)) {
                    $merkmale['hinweis'] = 'Die Grunddatei steht im Werkzeug bereit. In Drive liegt sie noch nicht: ' . $e->get_error_message() . ' Der Server versucht es von selbst erneut.';
                }
            }
            $z = self::zeile($projekt_id);
        } elseif ($z && $z['ordner_id'] === '' && $z['ordner_pfad'] === '') {
            $merkmale['hinweis'] = 'Die Grunddatei steht im Werkzeug bereit. Es wurde kein Drive-Ordner genannt, deshalb liegt in Drive keine Datei.';
        }
        return array_merge(self::beschreiben($z), $merkmale);
    }

    /** Eine offene Grunddatei verwerfen - aus ihr soll kein Aufmaß werden. */
    public static function verwerfen($projekt_id, $benutzer) {
        global $wpdb;
        if (!$benutzer) { return new WP_Error('nicht_angemeldet', 'Nicht angemeldet.', array('status' => 401)); }
        $z = self::ist_projekt_kennung($projekt_id) ? self::zeile($projekt_id) : null;
        if (!$z || $z['vorlage_status'] === '') {
            return new WP_Error('unbekannt', 'Diese Grunddatei gibt es nicht.', array('status' => 404));
        }
        if ($z['vorlage_status'] === 'verworfen') { return array('ok' => true); }
        if ($z['vorlage_status'] !== 'offen' || self::projekt_da($projekt_id) !== '') {
            return new WP_Error('uebernommen', 'Aus dieser Grunddatei ist bereits ein Aufmaß geworden. Sie lässt sich nicht mehr verwerfen.', array('status' => 409));
        }
        $aendern = array('vorlage_status' => 'verworfen', 'vorlage' => null, 'faellig_am' => null, 'fehler' => '', 'geaendert_am' => self::zeit());
        /* Die Datei in Drive verschwindet, wenn das Dienstkonto das darf; sonst bleibt sie liegen. */
        if ($z['datei_id'] !== '' && Aufmass_Drive::eingerichtet() && Aufmass_Drive::datei_wegwerfen($z['datei_id'])) {
            $aendern['datei_id'] = '';
        }
        $wpdb->update(self::tabelle(), $aendern, array('projekt_id' => $projekt_id));
        return array('ok' => true, 'dateiEntfernt' => isset($aendern['datei_id']));
    }

    /* ---------------------------------------------------------------- */
    /* Ordner eines vorhandenen Aufmaßes                                 */
    /* ---------------------------------------------------------------- */

    /** Verknüpft ein Aufmaß mit einem Ordner und legt die Kopie gleich ab. */
    public static function verknuepfen($projekt_id, $angabe, $benutzer, $dateiname = '') {
        global $wpdb;
        if (!Aufmass_Drive::eingerichtet()) {
            return new WP_Error('drive_nicht_eingerichtet', 'Google Drive ist auf dem Server nicht eingerichtet.', array('status' => 503));
        }
        $darf = Aufmass_Projekte::darf_aendern($projekt_id, $benutzer);
        if (is_wp_error($darf)) { return $darf; }
        $angabe = self::text($angabe, 1000);
        if ($angabe === '') {
            return new WP_Error('ordner_ungueltig', 'Bitte den Link des Ordners aus Google Drive einfügen.', array('status' => 400));
        }
        $o = Aufmass_Drive::ordner_aufloesen($angabe);
        if (is_wp_error($o)) { return $o; }

        $tab = self::tabelle();
        $jetzt = self::zeit();
        $z = self::zeile($projekt_id);
        if ($z) {
            $aendern = array('ordner_id' => $o['id'], 'ordner_name' => self::kurz($o['name'], 255), 'ordner_pfad' => '',
                'auftrag' => (int) $z['auftrag'] + 1, 'faellig_am' => $jetzt, 'versuche' => 0, 'fehler' => '', 'geaendert_am' => $jetzt);
            /* Ein anderer Ordner: Dort entsteht eine neue Datei, die bisherige bleibt, wo sie ist. */
            if ($z['ordner_id'] !== $o['id']) { $aendern['datei_id'] = ''; $aendern['stand_version'] = 0; }
            if ($dateiname !== '' && ($z['datei_id'] === '' || isset($aendern['datei_id']))) { $aendern['datei_name'] = Aufmass_Drive::dateiname($dateiname); }
            if ($z['vorlage_status'] === 'offen') { $aendern['vorlage_status'] = 'uebernommen'; $aendern['vorlage'] = null; }
            $wpdb->update($tab, $aendern, array('projekt_id' => $projekt_id));
        } else {
            $ok = $wpdb->insert($tab, array(
                'projekt_id' => (string) $projekt_id, 'kennung' => '', 'vorlage' => null, 'vorlage_status' => '',
                'ordner_id' => $o['id'], 'ordner_name' => self::kurz($o['name'], 255), 'ordner_pfad' => '',
                'datei_id' => '', 'datei_name' => $dateiname !== '' ? Aufmass_Drive::dateiname($dateiname) : '',
                'stand_version' => 0, 'stand_am' => null, 'auftrag' => 1, 'faellig_am' => $jetzt,
                'versuche' => 0, 'fehler' => '', 'sperre_bis' => null,
                'angelegt_am' => $jetzt, 'angelegt_von' => (string) $benutzer['id'], 'geaendert_am' => $jetzt));
            if ($ok === false && !self::zeile($projekt_id)) {
                return new WP_Error('db_fehler', 'Die Verknüpfung ließ sich nicht ablegen (Datenbankfehler).', array('status' => 500));
            }
        }
        /* Sofort ablegen - wer verknüpft, will sehen, dass es klappt. Ein Fehler
           hier hebt die Verknüpfung nicht auf; er steht dann im Stand. */
        self::eine_abarbeiten($projekt_id);
        return self::status($projekt_id);
    }

    /** Hebt die Verknüpfung auf. Die Datei in Drive bleibt liegen. */
    public static function loesen($projekt_id, $benutzer) {
        global $wpdb;
        $darf = Aufmass_Projekte::darf_aendern($projekt_id, $benutzer);
        if (is_wp_error($darf)) { return $darf; }
        $z = self::zeile($projekt_id);
        if ($z) {
            if ($z['kennung'] !== '' || $z['vorlage_status'] !== '') {
                /* Die Zeile merkt sich weiter, dass es zu dieser Projektnummer ein Aufmaß gibt. */
                $wpdb->update(self::tabelle(), array('ordner_id' => '', 'ordner_name' => '', 'ordner_pfad' => '', 'datei_id' => '',
                    'stand_version' => 0, 'stand_am' => null, 'faellig_am' => null, 'fehler' => '', 'versuche' => 0,
                    'geaendert_am' => self::zeit()), array('projekt_id' => $projekt_id));
            } else {
                $wpdb->delete(self::tabelle(), array('projekt_id' => $projekt_id));
            }
        }
        return self::status($projekt_id);
    }

    /** „Jetzt ablegen“ aus dem Werkzeug. */
    public static function jetzt_ablegen($projekt_id, $benutzer) {
        global $wpdb;
        if (!Aufmass_Drive::eingerichtet()) {
            return new WP_Error('drive_nicht_eingerichtet', 'Google Drive ist auf dem Server nicht eingerichtet.', array('status' => 503));
        }
        $darf = Aufmass_Projekte::darf_aendern($projekt_id, $benutzer);
        if (is_wp_error($darf)) { return $darf; }
        $z = self::zeile($projekt_id);
        if (!$z || ($z['ordner_id'] === '' && $z['ordner_pfad'] === '')) {
            return new WP_Error('nicht_verknuepft', 'Für dieses Aufmaß ist noch kein Drive-Ordner verknüpft.', array('status' => 409));
        }
        $wpdb->update(self::tabelle(), array('versuche' => 0), array('projekt_id' => $projekt_id));
        $e = self::eine_abarbeiten($projekt_id);
        if (is_wp_error($e) && $e->get_error_code() !== 'drive_belegt') { return $e; }
        return self::status($projekt_id);
    }

    /* ---------------------------------------------------------------- */
    /* Nach dem Speichern eines Aufmaßes                                 */
    /* ---------------------------------------------------------------- */

    /**
     * Vom Speichern aufgerufen, wenn es gelungen ist. Merkt nur vor, dass
     * der neue Stand abzulegen ist - das eigentliche Ablegen läuft nach der
     * Antwort an das Gerät. Darf nie einen Fehler nach außen tragen.
     */
    public static function nach_speichern($projekt_id) {
        global $wpdb;
        try {
            $z = self::zeile($projekt_id);
            if (!$z) { return; }
            $jetzt = self::zeit();
            $aendern = array('geaendert_am' => $jetzt);
            /* Aus der Grunddatei ist ein Aufmaß geworden */
            if ($z['vorlage_status'] === 'offen' || $z['vorlage_status'] === 'verworfen') {
                $aendern['vorlage_status'] = 'uebernommen';
                $aendern['vorlage'] = null;
            }
            $wpdb->update(self::tabelle(), $aendern, array('projekt_id' => $projekt_id));
            if ($z['ordner_id'] !== '' || $z['ordner_pfad'] !== '') {
                /* Nicht häufiger als alle MINDESTABSTAND Sekunden */
                $frueh = $jetzt;
                if (!empty($z['stand_am'])) {
                    $nach = gmdate('Y-m-d H:i:s', strtotime(substr((string) $z['stand_am'], 0, 19) . ' UTC') + self::abstand()) . '.000000';
                    if ($nach > $frueh) { $frueh = $nach; }
                }
                /* Auftrag hochzählen und Fälligkeit setzen in EINEM Schritt.
                   Zwischen einem Lesen und einem Schreiben könnte ein eben
                   fertig gewordener Ablage-Lauf die Fälligkeit löschen - der
                   neue Stand bliebe dann unbemerkt liegen, bis wieder jemand
                   speichert. Ruhte das Ablegen nach zu vielen Fehlversuchen,
                   fängt es jetzt neu an (versuche steht VOR faellig_am: so
                   sieht die Bedingung in jeder Datenbank den alten Wert). */
                $tab = self::tabelle();
                $wpdb->query($wpdb->prepare(
                    "UPDATE $tab SET auftrag = auftrag + 1,
                        versuche = CASE WHEN faellig_am IS NULL AND versuche >= %d THEN 0 ELSE versuche END,
                        faellig_am = COALESCE(faellig_am, %s)
                     WHERE projekt_id = %s",
                    self::VERSUCHE_MAX, $frueh, (string) $projekt_id));
                self::nachlauf_anmelden();
            }
        } catch (Throwable $e) {
            /* Das Aufmaß ist gespeichert - die Kopie darf daran nichts ändern. */
        }
    }

    /**
     * Ein Aufmaß wurde endgültig entfernt: Die Verknüpfung geht mit, die
     * Datei in Drive bleibt. Trug es eine Projektnummer aus dem Büro, bleibt
     * ein Vermerk „verworfen“ - sonst legte die Büro-Routine beim nächsten
     * Lauf dieselbe Grunddatei wieder an, obwohl das Aufmaß bewusst gelöscht wurde.
     */
    public static function projekt_entfernt($projekt_id) {
        global $wpdb;
        $z = self::zeile($projekt_id);
        if (!$z) { return; }
        if ((string) $z['kennung'] === '') {
            $wpdb->delete(self::tabelle(), array('projekt_id' => (string) $projekt_id));
            return;
        }
        $wpdb->update(self::tabelle(), array('vorlage_status' => 'verworfen', 'vorlage' => null,
            'ordner_id' => '', 'ordner_name' => '', 'ordner_pfad' => '', 'datei_id' => '', 'datei_name' => '',
            'stand_version' => 0, 'stand_am' => null, 'faellig_am' => null, 'versuche' => 0, 'fehler' => '',
            'geaendert_am' => self::zeit()), array('projekt_id' => (string) $projekt_id));
    }

    /* ---------------------------------------------------------------- */
    /* Ablegen                                                           */
    /* ---------------------------------------------------------------- */

    /**
     * Nach der Antwort an das Gerät abarbeiten, was fällig ist. Wo PHP die
     * Antwort vorab abschließen kann (FastCGI), merkt das Gerät davon
     * nichts; sonst wartet höchstens eine Hintergrundanfrage kurz länger.
     */
    public static function nachlauf_anmelden() {
        if (self::$nachlauf_angemeldet) { return; }
        self::$nachlauf_angemeldet = true;
        register_shutdown_function(array(__CLASS__, 'nachlauf'));
    }

    public static function nachlauf() {
        try {
            if (!Aufmass_Drive::eingerichtet()) { return; }
            if (!self::etwas_faellig()) { return; }
            if (function_exists('fastcgi_finish_request')) { @fastcgi_finish_request(); }
            elseif (function_exists('litespeed_finish_request')) { @litespeed_finish_request(); }
            if (function_exists('ignore_user_abort')) { @ignore_user_abort(true); }
            self::abarbeiten(2, 15);
        } catch (Throwable $e) {
            /* nie im Weg stehen */
        }
    }

    private static function etwas_faellig() {
        global $wpdb;
        $tab = self::tabelle();
        return (bool) $wpdb->get_var($wpdb->prepare(
            "SELECT projekt_id FROM $tab WHERE faellig_am IS NOT NULL AND faellig_am <= %s LIMIT 1", self::zeit()));
    }

    /** Arbeitet bis zu $hoechstens fällige Zeilen ab, längstens $sekunden. Gibt die Zahl der Versuche zurück. */
    public static function abarbeiten($hoechstens = 5, $sekunden = 20) {
        global $wpdb;
        if (!Aufmass_Drive::eingerichtet()) { return 0; }
        $tab = self::tabelle();
        $ende = microtime(true) + max(1, (int) $sekunden);
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT projekt_id FROM $tab WHERE faellig_am IS NOT NULL AND faellig_am <= %s ORDER BY faellig_am ASC LIMIT %d",
            self::zeit(), max(1, (int) $hoechstens)));
        $n = 0;
        foreach (($ids ?: array()) as $id) {
            if (microtime(true) > $ende) { break; }
            $e = self::eine_abarbeiten($id);
            $n++;
            /* Stimmt mit dem Zugang selbst etwas nicht, trifft es alle - nicht jede Zeile einzeln anrennen lassen. */
            if (is_wp_error($e) && in_array($e->get_error_code(), array('drive_schluessel', 'drive_nicht_eingerichtet', 'drive_api_aus', 'drive_netz'), true)) { break; }
        }
        return $n;
    }

    /**
     * Legt für ein Aufmaß ab, was abzulegen ist: die Grunddatei oder den
     * aktuellen Stand. true, wenn danach alles liegt (oder nichts zu tun
     * war), sonst WP_Error - der Fehler ist dann schon vermerkt, und der
     * nächste Versuch steht fest.
     */
    public static function eine_abarbeiten($projekt_id) {
        global $wpdb;
        if (!Aufmass_Drive::eingerichtet()) {
            return new WP_Error('drive_nicht_eingerichtet', 'Google Drive ist auf dem Server nicht eingerichtet.', array('status' => 503));
        }
        $tab = self::tabelle();
        $jetzt = self::zeit();
        if (!self::zeile($projekt_id)) { return true; }
        /* Nur einer zur selben Zeit: Zwei Geräte gleichen oft im selben Augenblick ab. */
        $frei = $wpdb->query($wpdb->prepare(
            "UPDATE $tab SET sperre_bis = %s WHERE projekt_id = %s AND (sperre_bis IS NULL OR sperre_bis < %s)",
            self::zeit(self::SPERRE), (string) $projekt_id, $jetzt));
        if (!$frei) {
            return new WP_Error('drive_belegt', 'Dieses Aufmaß wird gerade abgelegt.', array('status' => 409));
        }
        $z = self::zeile($projekt_id);
        if (!$z) { return true; }
        $auftrag = (int) $z['auftrag'];
        $aendern = array();
        try {
            $e = self::ablegen($z, $aendern);
        } catch (Throwable $f) {
            $e = new WP_Error('drive_fehler', 'Beim Ablegen ist ein Fehler aufgetreten.', array('status' => 500));
        }
        /* Wurde das Aufmaß WÄHREND des Ablegens an einen anderen Ordner
           gehängt oder gelöst? Dann gilt, was jetzt in der Zeile steht: Das
           Ergebnis dieses Laufs (alte Datei, alter Ordner) darf es nicht
           überschreiben - sonst landete jede weitere Kopie wieder im alten
           Ordner. Der neue Auftrag ist schon vorgemerkt. */
        $heute = self::zeile($projekt_id);
        if (!$heute) { return true; }
        if ((string) $heute['ordner_id'] !== (string) $z['ordner_id'] || (string) $heute['ordner_pfad'] !== (string) $z['ordner_pfad']) {
            $wpdb->update($tab, array('sperre_bis' => null), array('projekt_id' => $projekt_id));
            return true;
        }
        $jetzt = self::zeit();
        $aendern['sperre_bis'] = null;
        $aendern['geaendert_am'] = $jetzt;

        if (is_wp_error($e)) {
            $versuche = (int) $z['versuche'] + 1;
            $aendern['versuche'] = $versuche;
            $aendern['fehler'] = self::kurz($e->get_error_message(), 500);
            if ($versuche >= self::VERSUCHE_MAX) {
                $aendern['faellig_am'] = null;
            } else {
                $warten = self::WARTEZEITEN[min($versuche, count(self::WARTEZEITEN)) - 1];
                $aendern['faellig_am'] = self::zeit($warten);
            }
            $wpdb->update($tab, $aendern, array('projekt_id' => $projekt_id));
            return $e;
        }

        $aendern['versuche'] = 0;
        $aendern['fehler'] = '';
        if ($e === 'abgelegt') { $aendern['stand_am'] = $jetzt; }
        $wpdb->update($tab, $aendern, array('projekt_id' => $projekt_id));
        /* Kam während des Ablegens schon der nächste Stand, bleibt er vorgemerkt. */
        $wpdb->query($wpdb->prepare("UPDATE $tab SET faellig_am = NULL WHERE projekt_id = %s AND auftrag = %d", (string) $projekt_id, $auftrag));
        $wpdb->query($wpdb->prepare("UPDATE $tab SET faellig_am = %s WHERE projekt_id = %s AND auftrag <> %d",
            self::zeit(self::abstand()), (string) $projekt_id, $auftrag));
        return true;
    }

    /** Der eigentliche Vorgang. Was sich an der Zeile ändert, steht danach in $aendern - auch bei einem Fehler. */
    private static function ablegen($z, &$aendern) {
        $projekt_id = (string) $z['projekt_id'];
        $ordner_id = (string) $z['ordner_id'];
        $ordner_frisch = false;
        if ($ordner_id === '') {
            if ((string) $z['ordner_pfad'] === '') { return 'nichts'; }
            $o = Aufmass_Drive::ordner_aufloesen($z['ordner_pfad']);
            if (is_wp_error($o)) { return $o; }
            $ordner_id = $o['id'];
            $ordner_frisch = true;
            $aendern['ordner_id'] = $o['id'];
            $aendern['ordner_name'] = self::kurz($o['name'], 255);
        }

        /* Was liegt vor: das Aufmaß selbst oder noch die Grunddatei? */
        $p = Aufmass_Projekte::laden($projekt_id);
        if ($p && empty($p['geloescht'])) {
            $art = 'stand';
            $daten = $p['daten'];
            $version = (int) $p['version'];
            $angaben = array('kennung' => $z['kennung'], 'version' => $version, 'geaendertAm' => $p['geaendertAm'], 'geaendertVon' => $p['geaendertVon']);
        } elseif (!$p && $z['vorlage_status'] === 'offen') {
            $art = 'grunddatei';
            $daten = json_decode((string) $z['vorlage'], true);
            $version = 0;
            $angaben = array('kennung' => $z['kennung'], 'version' => 0, 'geaendertAm' => self::iso($z['geaendert_am']), 'geaendertVon' => '');
        } else {
            return 'nichts';   /* gelöscht oder verworfen: Die Datei bleibt, wie sie ist. */
        }
        $inhalt = self::datei_inhalt($art, $projekt_id, $daten, $angaben);
        if ($inhalt === false) {
            return new WP_Error('daten_unlesbar', 'Der Stand des Aufmaßes ließ sich nicht als Datei schreiben.', array('status' => 500));
        }
        /* Der Ordner ist gefunden, jetzt kommt das Hochladen: Sperre verlängern,
           damit kein zweiter Lauf dazwischen eine zweite Datei anlegt. */
        global $wpdb;
        $wpdb->update(self::tabelle(), array('sperre_bis' => self::zeit(self::SPERRE)), array('projekt_id' => $projekt_id));
        $name = (string) $z['datei_name'] !== '' ? (string) $z['datei_name'] : self::dateiname_aus($daten, $z['kennung']);

        $ergebnis = null;
        $datei_id = (string) $z['datei_id'];
        if ($datei_id !== '') {
            $ergebnis = Aufmass_Drive::datei_ersetzen($datei_id, $inhalt, $projekt_id);
            if (is_wp_error($ergebnis)) {
                if ($ergebnis->get_error_code() !== 'datei_weg') { return $ergebnis; }
                $ergebnis = null;   /* gelöscht oder im Papierkorb: neu anlegen */
            }
        }
        if ($ergebnis === null) {
            /* Vor dem Anlegen: Gibt es den Ordner noch, und gehört er zur Ablage? */
            if (!$ordner_frisch) {
                $o = Aufmass_Drive::ordner_lesen($ordner_id);
                if (is_wp_error($o)) { return $o; }
            }
            /* Liegt dort schon eine Datei dieses Aufmaßes - etwa nach einer Antwort,
               die unterwegs verloren ging? Dann diese überschreiben statt eine zweite anlegen. */
            $gefunden = Aufmass_Drive::datei_suchen($ordner_id, $projekt_id);
            if (is_wp_error($gefunden)) { return $gefunden; }
            if ($gefunden !== '') {
                $ergebnis = Aufmass_Drive::datei_ersetzen($gefunden, $inhalt, $projekt_id);
                if (is_wp_error($ergebnis)) {
                    if ($ergebnis->get_error_code() !== 'datei_weg') { return $ergebnis; }
                    $ergebnis = null;
                }
            }
            if ($ergebnis === null) {
                $ergebnis = Aufmass_Drive::datei_anlegen($ordner_id, $name, $inhalt, $projekt_id);
                if (is_wp_error($ergebnis)) { return $ergebnis; }
            }
        }
        $aendern['datei_id'] = $ergebnis['id'];
        $aendern['datei_name'] = self::kurz($ergebnis['name'] !== '' ? $ergebnis['name'] : $name, 255);
        $aendern['stand_version'] = $version;
        return 'abgelegt';
    }

    /**
     * Nach einer Änderung an der Einrichtung: Alles, was wegen eines Fehlers
     * ruht oder noch nie abgelegt wurde, kommt wieder an die Reihe.
     */
    public static function alle_neu_ansetzen() {
        global $wpdb;
        $tab = self::tabelle();
        return (int) $wpdb->query($wpdb->prepare(
            "UPDATE $tab SET faellig_am = %s, versuche = 0 WHERE (ordner_id <> '' OR ordner_pfad <> '') AND vorlage_status <> 'verworfen' AND (fehler <> '' OR datei_id = '')",
            self::zeit()));
    }
}
