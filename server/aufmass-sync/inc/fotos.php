<?php
/**
 * fotos.php — Fotos als eigene Dateien.
 *
 * Fotos sind der mit Abstand größte Teil eines Aufmaßes. Lägen sie mit in
 * den Projektdaten, müsste bei jeder kleinen Änderung an einer Tür das
 * gesamte Bildmaterial durch PHP und in die Datenbank geschoben werden -
 * bei gedeckeltem Speicher und gedeckelter Laufzeit auf einem geteilten
 * Webspace geht das schief.
 *
 * Darum: Die Projektdaten enthalten nur die Kennung des Fotos, die Bytes
 * liegen als Datei. Jedes Foto wird genau einmal übertragen.
 *
 * Die Dateien liegen in einem eigenen Ordner unterhalb von uploads, der
 * gegen direkten Zugriff gesperrt ist: Ein Foto zeigt eine fremde Tür und
 * manchmal den eingebauten Zylinder - das geht niemanden etwas an, der
 * zufällig die Adresse errät.
 */

if (!defined('ABSPATH')) { exit; }

class Aufmass_Fotos {

    const GROESSE_MAX = 12582912;   /* 12 MiB je Foto */
    const ERLAUBT = array('image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp');

    public static function ordner() {
        $auf = wp_upload_dir();
        return trailingslashit($auf['basedir']) . 'aufmass-fotos';
    }

    public static function ablage_vorbereiten() {
        $ordner = self::ordner();
        if (!file_exists($ordner)) { wp_mkdir_p($ordner); }

        /* Gegen direkten Zugriff sperren. Apache liest .htaccess; bei
           nginx greift das nicht, deshalb liegen die Dateien zusätzlich
           unter einem nicht erratbaren Namen (siehe dateiname()). */
        $ht = $ordner . '/.htaccess';
        if (!file_exists($ht)) {
            file_put_contents($ht, "Require all denied\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
        }
        $index = $ordner . '/index.html';
        if (!file_exists($index)) { file_put_contents($index, ''); }
    }

    /**
     * Der Dateiname enthält einen Zufallsteil. Damit ist eine Datei auch
     * dann nicht zu erraten, wenn der Webserver den Ordner doch ausliefert.
     */
    private static function dateiname($id, $endung) {
        return substr(preg_replace('/[^A-Za-z0-9_-]/', '', (string) $id), 0, 40)
            . '-' . bin2hex(random_bytes(8)) . '.' . $endung;
    }

    public static function speichern($id, $projekt_id, $tuer_id, $bytes, $mime, $benutzer) {
        global $wpdb;

        /* Nur der Typ selbst zählt: Ein Browser oder Proxy hängt gern
           „; charset=…“ an - das ist kein anderes Format. */
        $mime = strtolower(trim((string) strtok((string) $mime, ';')));
        if (!isset(self::ERLAUBT[$mime])) {
            return new WP_Error('falsches_format',
                'Nur JPEG, PNG oder WebP. Empfangen: ' . $mime, array('status' => 415));
        }
        $laenge = strlen($bytes);
        if ($laenge === 0) {
            return new WP_Error('leer', 'Das Foto enthält keine Daten.', array('status' => 400));
        }
        if ($laenge > self::GROESSE_MAX) {
            return new WP_Error('zu_gross',
                'Das Foto ist zu groß (' . size_format($laenge) . ').', array('status' => 413));
        }
        /* Nicht dem angegebenen Typ glauben, sondern in die Datei sehen. */
        $erkannt = self::typ_erkennen($bytes);
        if ($erkannt !== $mime) {
            return new WP_Error('falscher_inhalt',
                'Der Inhalt passt nicht zum angegebenen Format.', array('status' => 415));
        }

        $tab = Aufmass_Datenbank::tabelle('fotos');
        $vorhanden = $wpdb->get_row($wpdb->prepare("SELECT * FROM $tab WHERE id = %s", $id), ARRAY_A);
        if ($vorhanden) {
            /* Dieselbe Kennung in einem anderen Aufmaß: nicht still als
               „schon da“ melden - sonst bliebe das Foto beim fremden Aufmaß
               registriert und verschwände mit dessen Aufräumen. */
            if ((string) $vorhanden['projekt_id'] !== (string) $projekt_id) {
                return new WP_Error('fremdes_foto',
                    'Ein Foto mit dieser Kennung gehört zu einem anderen Aufmaß.', array('status' => 409));
            }
            /* Ein Foto ändert sich nicht. Zweiter Versuch = schon da. */
            return self::beschreiben($vorhanden);
        }

        self::ablage_vorbereiten();
        $datei = self::dateiname($id, self::ERLAUBT[$mime]);
        $ziel = self::ordner() . '/' . $datei;
        if (file_put_contents($ziel, $bytes) === false) {
            return new WP_Error('nicht_gespeichert',
                'Das Foto ließ sich nicht ablegen. Bitte den Speicherplatz prüfen.',
                array('status' => 500));
        }

        $eingetragen = $wpdb->insert($tab, array(
            'id' => $id,
            'projekt_id' => $projekt_id,
            'tuer_id' => (string) $tuer_id,
            'datei' => $datei,
            'mime' => $mime,
            'groesse' => $laenge,
            'erstellt_am' => Aufmass_Datenbank::jetzt(),
            'hochgeladen_von' => $benutzer['id']
        ));
        if ($eingetragen === false) {
            /* Zwei Geräte haben dasselbe Foto gleichzeitig hochgeladen: Die
               Zeile des anderen gilt, die eigene Datei wäre eine Waise. */
            @unlink($ziel);
            $andere = $wpdb->get_row($wpdb->prepare("SELECT * FROM $tab WHERE id = %s", $id), ARRAY_A);
            if ($andere) { return self::beschreiben($andere); }
            return new WP_Error('nicht_gespeichert',
                'Das Foto ließ sich nicht eintragen. Bitte erneut versuchen.',
                array('status' => 500));
        }
        return self::beschreiben($wpdb->get_row($wpdb->prepare("SELECT * FROM $tab WHERE id = %s", $id), ARRAY_A));
    }

    public static function holen($id) {
        global $wpdb;
        $tab = Aufmass_Datenbank::tabelle('fotos');
        $z = $wpdb->get_row($wpdb->prepare("SELECT * FROM $tab WHERE id = %s", $id), ARRAY_A);
        if (!$z) { return null; }
        $pfad = self::ordner() . '/' . $z['datei'];
        if (!file_exists($pfad)) { return null; }
        return array('mime' => $z['mime'], 'pfad' => $pfad, 'groesse' => (int) $z['groesse']);
    }

    /** Welche Fotos eines Aufmaßes liegen hier schon? */
    public static function vorhandene($projekt_id) {
        global $wpdb;
        $tab = Aufmass_Datenbank::tabelle('fotos');
        return $wpdb->get_col($wpdb->prepare("SELECT id FROM $tab WHERE projekt_id = %s", $projekt_id)) ?: array();
    }

    public static function loeschen($id) {
        global $wpdb;
        $tab = Aufmass_Datenbank::tabelle('fotos');
        $z = $wpdb->get_row($wpdb->prepare("SELECT * FROM $tab WHERE id = %s", $id), ARRAY_A);
        if (!$z) { return false; }
        $pfad = self::ordner() . '/' . $z['datei'];
        if (file_exists($pfad)) { @unlink($pfad); }
        $wpdb->delete($tab, array('id' => $id));
        return true;
    }

    /** So viele Tage bleibt ein Foto liegen, das in seinem Aufmaß nicht mehr vorkommt. */
    const SCHONFRIST_TAGE = 30;

    /**
     * Fotos vormerken, die im gespeicherten Aufmaß nicht mehr vorkommen.
     * Wird nach dem Speichern eines Aufmaßes aufgerufen - nur für dieses
     * Aufmaß.
     *
     * Entfernt wird hier NICHTS. Das Aufmaß selbst hat einen Papierkorb und
     * einen Versionsabgleich; ein Foto dagegen wäre mit einem einzigen
     * fehlerhaften Speichern (ein Programm, das die Fotoliste weglässt, oder
     * ein Gerät, dessen Stand das eben hochgeladene Foto noch nicht kennt)
     * unwiederbringlich weg. Deshalb bekommt es nur einen Vermerk mit dem
     * Zeitpunkt. Kommt es in einem späteren Stand wieder vor, fällt der
     * Vermerk weg; erst nach der Schonfrist räumt die tägliche Aufgabe auf.
     */
    public static function verwaiste_aufraeumen($projekt_id, $daten) {
        global $wpdb;
        $gebraucht = array();
        foreach ((isset($daten['tueren']) && is_array($daten['tueren']) ? $daten['tueren'] : array()) as $tuer) {
            foreach ((isset($tuer['fotos']) && is_array($tuer['fotos']) ? $tuer['fotos'] : array()) as $foto) {
                if (is_array($foto) && !empty($foto['id']) && is_scalar($foto['id'])) { $gebraucht[(string) $foto['id']] = true; }
            }
        }
        $tab = Aufmass_Datenbank::tabelle('fotos');
        $zeilen = $wpdb->get_results($wpdb->prepare("SELECT id, verwaist_am FROM $tab WHERE projekt_id = %s", $projekt_id), ARRAY_A);
        $jetzt = Aufmass_Datenbank::jetzt();
        $neu = 0;
        foreach (($zeilen ?: array()) as $z) {
            $da = isset($gebraucht[(string) $z['id']]);
            if ($da && !empty($z['verwaist_am'])) {
                $wpdb->update($tab, array('verwaist_am' => null), array('id' => $z['id']));
            } elseif (!$da && empty($z['verwaist_am'])) {
                $wpdb->update($tab, array('verwaist_am' => $jetzt), array('id' => $z['id']));
                $neu++;
            }
        }
        return $neu;
    }

    /** Täglich: Fotos endgültig entfernen, deren Schonfrist abgelaufen ist. */
    public static function verwaiste_loeschen($tage = null) {
        global $wpdb;
        $tage = $tage === null ? self::SCHONFRIST_TAGE : (int) $tage;
        $tab = Aufmass_Datenbank::tabelle('fotos');
        $grenze = gmdate('Y-m-d H:i:s', time() - $tage * 86400) . '.000000';
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT id FROM $tab WHERE verwaist_am IS NOT NULL AND verwaist_am < %s", $grenze));
        foreach (($ids ?: array()) as $id) { self::loeschen($id); }
        return count($ids ?: array());
    }

    private static function beschreiben($z) {
        return array('id' => $z['id'], 'groesse' => (int) $z['groesse'], 'mime' => $z['mime'],
            'vorhanden' => true);
    }

    /** Format am Dateianfang erkennen, nicht am behaupteten Typ. */
    public static function typ_erkennen($bytes) {
        if (strncmp($bytes, "\xFF\xD8\xFF", 3) === 0) { return 'image/jpeg'; }
        if (strncmp($bytes, "\x89PNG\r\n\x1a\n", 8) === 0) { return 'image/png'; }
        if (strncmp($bytes, 'RIFF', 4) === 0 && substr($bytes, 8, 4) === 'WEBP') { return 'image/webp'; }
        return '';
    }
}
