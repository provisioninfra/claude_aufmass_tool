<?php
/**
 * drive.php — Zugang zu Google Drive über ein Dienstkonto.
 *
 * Der Server legt Aufmaß-Dateien in der geteilten Ablage der Firma ab: die
 * Grunddatei eines neuen Kundenprojekts und danach bei jedem Abgleich den
 * aktuellen Stand (siehe grunddateien.php). Dafür meldet er sich bei Google
 * als Dienstkonto an - ein Konto ohne Kennwort und ohne Postfach, das nur
 * in die eine geteilte Ablage eingeladen ist. Es sieht nichts anderes.
 *
 * Der Schlüssel des Dienstkontos (eine JSON-Datei aus der Google-Cloud-
 * Konsole) liegt verschlüsselt in den Einstellungen (verschluesselung.php)
 * und verlässt den Server nie. Aus ihm entsteht alle knapp 60 Minuten ein
 * kurzlebiger Zugang; auch der wird nur verschlüsselt zwischengespeichert.
 *
 * Angesprochen werden ausschließlich zwei feste Adressen von Google. Ein
 * Ordner wird nur angenommen, wenn er in der eingestellten geteilten Ablage
 * liegt - ein Link auf einen beliebigen anderen Ort wird abgewiesen.
 */

if (!defined('ABSPATH')) { exit; }

class Aufmass_Drive {

    const API = 'https://www.googleapis.com';
    const AUSWEIS_ADRESSE = 'https://oauth2.googleapis.com/token';
    const BEREICH = 'https://www.googleapis.com/auth/drive';
    const ORDNER_TYP = 'application/vnd.google-apps.folder';
    const DATEI_TYP = 'application/json';
    /** Bis zu dieser Größe geht eine Datei in einem Stück hoch, darüber in zwei Schritten. */
    const EINFACH_MAX = 4500000;
    /** So lange gilt ein zwischengespeicherter Zugang (Google gibt 60 Minuten). */
    const ZUGANG_SEKUNDEN = 3000;
    /** Merkmal an der Datei, an dem sie wiedergefunden wird. */
    const MERKMAL = 'aufmassProjekt';

    /* ---------------------------------------------------------------- */
    /* Einrichtung                                                       */
    /* ---------------------------------------------------------------- */

    /**
     * Prüft die JSON-Datei des Dienstkontos und gibt nur das zurück, was
     * gebraucht wird. Fehler als WP_Error mit einer Meldung für die
     * Einstellungsseite.
     */
    public static function schluessel_pruefen($json) {
        $json = trim((string) $json);
        if ($json === '') { return new WP_Error('drive_schluessel', 'Es wurde kein Schlüssel eingetragen.'); }
        if (strlen($json) > 20000) { return new WP_Error('drive_schluessel', 'Das ist zu lang für eine Schlüsseldatei eines Dienstkontos.'); }
        $d = json_decode($json, true);
        if (!is_array($d)) {
            return new WP_Error('drive_schluessel', 'Das ist keine gültige JSON-Datei. Bitte den gesamten Inhalt der Schlüsseldatei einfügen - von der ersten bis zur letzten Klammer.');
        }
        if (!isset($d['type']) || $d['type'] !== 'service_account') {
            return new WP_Error('drive_schluessel', 'Das ist keine Schlüsseldatei eines Dienstkontos (erwartet wird "type": "service_account").');
        }
        $konto = isset($d['client_email']) && is_string($d['client_email']) ? strtolower(trim($d['client_email'])) : '';
        if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,62}@[a-z0-9][a-z0-9.-]{0,80}\.gserviceaccount\.com$/', $konto)) {
            return new WP_Error('drive_schluessel', 'In der Schlüsseldatei fehlt die Adresse des Dienstkontos (client_email).');
        }
        if (isset($d['token_uri']) && $d['token_uri'] !== self::AUSWEIS_ADRESSE) {
            return new WP_Error('drive_schluessel', 'Die Schlüsseldatei nennt eine unbekannte Anmeldeadresse. Angenommen wird nur ein Schlüssel von Google.');
        }
        $pem = isset($d['private_key']) && is_string($d['private_key']) ? $d['private_key'] : '';
        if (strpos($pem, 'PRIVATE KEY') === false) {
            return new WP_Error('drive_schluessel', 'In der Schlüsseldatei fehlt der private Schlüssel (private_key).');
        }
        if (!function_exists('openssl_sign')) {
            return new WP_Error('drive_schluessel', 'Auf diesem Server fehlt die PHP-Erweiterung openssl. Ohne sie kann sich der Server nicht bei Google ausweisen.');
        }
        $k = openssl_pkey_get_private($pem);
        if ($k === false) {
            return new WP_Error('drive_schluessel', 'Der private Schlüssel in der Datei ist nicht lesbar. Bitte die Datei unverändert einfügen.');
        }
        return array(
            'client_email' => $konto,
            'private_key' => $pem,
            'private_key_id' => isset($d['private_key_id']) && is_string($d['private_key_id']) ? substr(preg_replace('/[^A-Za-z0-9]/', '', $d['private_key_id']), 0, 64) : ''
        );
    }

    /** Hinterlegt den Schlüssel verschlüsselt. Leer entfernt ihn. */
    public static function schluessel_setzen($json) {
        if (trim((string) $json) === '') {
            delete_option('aufmass_drive_schluessel');
            self::zugang_vergessen();
            return true;
        }
        $d = self::schluessel_pruefen($json);
        if (is_wp_error($d)) { return $d; }
        $chiffre = Aufmass_Verschluesselung::verschluesseln(wp_json_encode($d));
        if ($chiffre === null) {
            return new WP_Error('drive_schluessel', 'Der Schlüssel konnte nicht verschlüsselt abgelegt werden (weder sodium noch openssl verfügbar).');
        }
        update_option('aufmass_drive_schluessel', $chiffre, false);
        self::zugang_vergessen();
        return true;
    }

    /** Der Schlüssel im Klartext - nur für die Anmeldung bei Google. Niemals ausgeben. */
    private static function schluessel_lesen() {
        $chiffre = (string) get_option('aufmass_drive_schluessel', '');
        if ($chiffre === '') { return null; }
        $klar = Aufmass_Verschluesselung::entschluesseln($chiffre);
        if ($klar === null) { return null; }
        $d = json_decode($klar, true);
        return (is_array($d) && !empty($d['client_email']) && !empty($d['private_key'])) ? $d : null;
    }

    public static function schluessel_unlesbar() {
        return (string) get_option('aufmass_drive_schluessel', '') !== '' && self::schluessel_lesen() === null;
    }

    /** Die Adresse des Dienstkontos - sie wird in die geteilte Ablage eingeladen. Kein Geheimnis. */
    public static function konto() {
        $d = self::schluessel_lesen();
        return $d ? (string) $d['client_email'] : '';
    }

    /** Kennung der geteilten Ablage, in der die Ordner liegen müssen. */
    public static function ablage() {
        $id = (string) get_option('aufmass_drive_ablage', '');
        return self::ist_kennung($id) ? $id : '';
    }

    public static function eingerichtet() {
        return self::ablage() !== '' && self::schluessel_lesen() !== null;
    }

    public static function ist_kennung($text) {
        return is_string($text) && (bool) preg_match('/^[A-Za-z0-9_-]{10,120}$/', $text);
    }

    /**
     * Liest die Kennung aus dem, was jemand aus Drive kopiert hat: die
     * Adresse eines Ordners (…/folders/<Kennung>), ein Freigabelink
     * (…?id=<Kennung>) oder die Kennung selbst. Sonst ''.
     */
    public static function kennung_aus($angabe) {
        $angabe = trim((string) $angabe);
        if ($angabe === '' || strlen($angabe) > 600) { return ''; }
        if (self::ist_kennung($angabe) && strpos($angabe, '/') === false) { return $angabe; }
        if (!preg_match('#^https://(drive|docs)\.google\.com/#i', $angabe)) { return ''; }
        if (preg_match('#/folders/([A-Za-z0-9_-]{10,120})(?:[/?\#]|$)#', $angabe, $t)) { return $t[1]; }
        if (preg_match('#[?&]id=([A-Za-z0-9_-]{10,120})(?:[&\#]|$)#', $angabe, $t)) { return $t[1]; }
        return '';
    }

    public static function ordner_link($id) {
        return self::ist_kennung($id) ? 'https://drive.google.com/drive/folders/' . $id : '';
    }
    public static function datei_link($id) {
        return self::ist_kennung($id) ? 'https://drive.google.com/file/d/' . $id . '/view' : '';
    }

    /* ---------------------------------------------------------------- */
    /* Adressen (für Prüfläufe umstellbar, sonst fest)                   */
    /* ---------------------------------------------------------------- */

    /* Ein Prüflauf darf Google durch eine Attrappe auf dem eigenen Rechner
       ersetzen - über eine Konstante, die nur in der wp-config.php gesetzt
       werden könnte, nie über eine Einstellung. Alles andere als
       http://127.0.0.1:<Port> wird nicht angenommen. */
    private static function pruefadresse() {
        if (defined('AUFMASS_DRIVE_PRUEFADRESSE') && is_string(AUFMASS_DRIVE_PRUEFADRESSE)
            && preg_match('#^http://127\.0\.0\.1:[0-9]{2,5}$#', AUFMASS_DRIVE_PRUEFADRESSE)) {
            return AUFMASS_DRIVE_PRUEFADRESSE;
        }
        return '';
    }
    private static function api() {
        $p = self::pruefadresse();
        return $p !== '' ? $p : self::API;
    }
    private static function ausweis_adresse() {
        $p = self::pruefadresse();
        return $p !== '' ? $p . '/token' : self::AUSWEIS_ADRESSE;
    }

    /* ---------------------------------------------------------------- */
    /* Anmeldung bei Google                                              */
    /* ---------------------------------------------------------------- */

    private static function zugang_vergessen() { delete_transient('aufmass_drive_zugang'); }

    /**
     * Ein gültiger Zugang (access token) oder WP_Error. Der Server weist
     * sich mit einer selbst unterschriebenen Erklärung aus (RS256); Google
     * prüft die Unterschrift gegen den öffentlichen Teil des Schlüssels.
     */
    private static function zugang($neu = false) {
        if (!$neu) {
            $ablage = get_transient('aufmass_drive_zugang');
            if (is_string($ablage) && $ablage !== '') {
                $klar = Aufmass_Verschluesselung::entschluesseln($ablage);
                if (is_string($klar) && $klar !== '') { return $klar; }
            }
        }
        $s = self::schluessel_lesen();
        if (!$s) {
            return new WP_Error('drive_nicht_eingerichtet', 'Für Google Drive ist kein Dienstkonto hinterlegt.', array('status' => 503));
        }
        $jetzt = time();
        $kopf = array('alg' => 'RS256', 'typ' => 'JWT');
        if (!empty($s['private_key_id'])) { $kopf['kid'] = $s['private_key_id']; }
        $inhalt = array(
            'iss' => $s['client_email'],
            'scope' => self::BEREICH,
            'aud' => self::AUSWEIS_ADRESSE,
            'iat' => $jetzt - 30,   /* ein wenig Luft, falls die Serveruhr vorgeht */
            'exp' => $jetzt + 3000
        );
        $zu_unterschreiben = Aufmass_JWT::b64_verschluesseln(wp_json_encode($kopf)) . '.' . Aufmass_JWT::b64_verschluesseln(wp_json_encode($inhalt));
        $unterschrift = '';
        $k = function_exists('openssl_pkey_get_private') ? openssl_pkey_get_private($s['private_key']) : false;
        if ($k === false || !openssl_sign($zu_unterschreiben, $unterschrift, $k, OPENSSL_ALGO_SHA256)) {
            return new WP_Error('drive_schluessel', 'Mit dem hinterlegten Schlüssel des Dienstkontos lässt sich nicht unterschreiben. Bitte die Schlüsseldatei neu hinterlegen.', array('status' => 503));
        }
        $antwort = wp_remote_post(self::ausweis_adresse(), array(
            'timeout' => 12,
            'redirection' => 0,
            'headers' => array('Content-Type' => 'application/x-www-form-urlencoded', 'Accept' => 'application/json'),
            'body' => 'grant_type=' . rawurlencode('urn:ietf:params:oauth:grant-type:jwt-bearer')
                . '&assertion=' . rawurlencode($zu_unterschreiben . '.' . Aufmass_JWT::b64_verschluesseln($unterschrift))
        ));
        if (is_wp_error($antwort)) {
            return new WP_Error('drive_netz', 'Google ist gerade nicht erreichbar.', array('status' => 502));
        }
        $status = (int) wp_remote_retrieve_response_code($antwort);
        $d = json_decode((string) wp_remote_retrieve_body($antwort), true);
        if ($status !== 200 || !is_array($d) || empty($d['access_token']) || !is_string($d['access_token'])) {
            $grund = (is_array($d) && isset($d['error']) && is_string($d['error'])) ? $d['error'] : '';
            if ($status >= 500 || $status === 429) {
                return new WP_Error('drive_netz', 'Google antwortet gerade nicht (' . $status . ').', array('status' => 502));
            }
            return new WP_Error('drive_schluessel',
                'Google hat den Schlüssel des Dienstkontos abgelehnt'
                . ($grund === 'invalid_grant' ? ' (ungültig oder gelöscht, oder die Serveruhr geht falsch)' : '')
                . '. Bitte in der Google-Cloud-Konsole einen neuen Schlüssel erzeugen und hier hinterlegen.',
                array('status' => 503));
        }
        $dauer = isset($d['expires_in']) ? (int) $d['expires_in'] - 300 : self::ZUGANG_SEKUNDEN;
        if ($dauer > self::ZUGANG_SEKUNDEN) { $dauer = self::ZUGANG_SEKUNDEN; }
        if ($dauer > 60) {
            $chiffre = Aufmass_Verschluesselung::verschluesseln($d['access_token']);
            if ($chiffre !== null) { set_transient('aufmass_drive_zugang', $chiffre, $dauer); }
        }
        return $d['access_token'];
    }

    /* ---------------------------------------------------------------- */
    /* Eine Anfrage an Drive                                             */
    /* ---------------------------------------------------------------- */

    /**
     * $weg beginnt mit /drive/v3/ oder /upload/drive/v3/ - etwas anderes
     * wird nicht gesendet. Antwort: array(status, daten, ort) oder WP_Error
     * bei Netzfehlern und fehlender Einrichtung. Fachliche Fehler (404,
     * 403 …) kommen als Status zurück; der Aufrufer weiß, was sie bedeuten.
     */
    private static function anfrage($methode, $weg, $parameter = array(), $koerper = null, $typ = '', $zeit = 12, $zweiter_versuch = false) {
        if (!preg_match('#^/(upload/)?drive/v3/[A-Za-z0-9_/-]*$#', $weg)) {
            return new WP_Error('drive_weg', 'Unbekannter Weg.', array('status' => 500));
        }
        $zugang = self::zugang($zweiter_versuch);
        if (is_wp_error($zugang)) { return $zugang; }
        $url = self::api() . $weg;
        if ($parameter) { $url .= '?' . http_build_query($parameter, '', '&', PHP_QUERY_RFC3986); }
        $kopf = array('Authorization' => 'Bearer ' . $zugang, 'Accept' => 'application/json');
        if ($typ !== '') { $kopf['Content-Type'] = $typ; }
        $args = array('method' => $methode, 'timeout' => $zeit, 'redirection' => 0, 'headers' => $kopf,
            'user-agent' => 'Aufmass-Abgleich/' . (defined('AUFMASS_VERSION') ? AUFMASS_VERSION : '0'));
        if ($koerper !== null) { $args['body'] = $koerper; }
        $antwort = wp_remote_request($url, $args);
        if (is_wp_error($antwort)) {
            return new WP_Error('drive_netz', 'Google Drive ist gerade nicht erreichbar.', array('status' => 502));
        }
        $status = (int) wp_remote_retrieve_response_code($antwort);
        if ($status === 401 && !$zweiter_versuch) {
            /* Der zwischengespeicherte Zugang gilt nicht mehr: einmal frisch anmelden. */
            self::zugang_vergessen();
            return self::anfrage($methode, $weg, $parameter, $koerper, $typ, $zeit, true);
        }
        $text = (string) wp_remote_retrieve_body($antwort);
        $d = $text !== '' ? json_decode($text, true) : null;
        return array('status' => $status, 'daten' => is_array($d) ? $d : null,
            'ort' => (string) wp_remote_retrieve_header($antwort, 'location'));
    }

    /** Aus einer Fehlantwort von Drive eine Meldung für Menschen. */
    private static function fehler_aus($e, $was) {
        if (is_wp_error($e)) { return $e; }
        $status = (int) $e['status'];
        $grund = '';
        if (is_array($e['daten']) && isset($e['daten']['error']['errors'][0]['reason']) && is_string($e['daten']['error']['errors'][0]['reason'])) {
            $grund = $e['daten']['error']['errors'][0]['reason'];
        }
        if ($status === 401) {
            return new WP_Error('drive_schluessel', 'Google hat die Anmeldung des Dienstkontos abgewiesen.', array('status' => 503));
        }
        if ($status === 403 && in_array($grund, array('accessNotConfigured', 'SERVICE_DISABLED'), true)) {
            return new WP_Error('drive_api_aus', 'Im Google-Cloud-Projekt des Dienstkontos ist die „Google Drive API“ nicht aktiviert.', array('status' => 503));
        }
        if ($status === 403 && in_array($grund, array('userRateLimitExceeded', 'rateLimitExceeded', 'dailyLimitExceeded', 'sharingRateLimitExceeded'), true)) {
            return new WP_Error('drive_netz', 'Google Drive bremst gerade die Anfragen. Es wird später erneut versucht.', array('status' => 502));
        }
        if ($status === 403 && $grund === 'storageQuotaExceeded') {
            return new WP_Error('drive_voll', 'Der Speicher der geteilten Ablage ist voll.', array('status' => 507));
        }
        if ($status === 403) {
            return new WP_Error('drive_kein_recht', $was . ': Dem Dienstkonto fehlt dafür das Recht. In der geteilten Ablage braucht es mindestens die Rolle „Mitbearbeiter“.', array('status' => 403));
        }
        if ($status === 404) {
            return new WP_Error('drive_unbekannt', $was . ': In Drive nicht gefunden. Entweder gibt es das nicht mehr, oder das Dienstkonto ist nicht Mitglied der geteilten Ablage.', array('status' => 404));
        }
        if ($status === 429 || $status >= 500) {
            return new WP_Error('drive_netz', 'Google Drive antwortet gerade nicht (' . $status . '). Es wird später erneut versucht.', array('status' => 502));
        }
        return new WP_Error('drive_fehler', $was . ': Google Drive antwortete mit ' . $status . '.', array('status' => 502));
    }

    /* ---------------------------------------------------------------- */
    /* Ordner                                                            */
    /* ---------------------------------------------------------------- */

    /** Für die Einstellungsseite: Kommt der Server in die geteilte Ablage? */
    public static function verbindung_pruefen() {
        if (self::schluessel_lesen() === null) {
            return new WP_Error('drive_nicht_eingerichtet', 'Es ist kein Schlüssel eines Dienstkontos hinterlegt.');
        }
        $ablage = self::ablage();
        if ($ablage === '') {
            return new WP_Error('drive_nicht_eingerichtet', 'Es ist keine geteilte Ablage eingetragen.');
        }
        $e = self::anfrage('GET', '/drive/v3/drives/' . $ablage, array('fields' => 'id,name'));
        if (is_wp_error($e)) { return $e; }
        if ($e['status'] !== 200 || !is_array($e['daten']) || empty($e['daten']['id'])) {
            if ($e['status'] === 404) {
                return new WP_Error('drive_unbekannt', 'Die geteilte Ablage ist für das Dienstkonto nicht sichtbar. Bitte ' . self::konto()
                    . ' in Google Drive als Mitglied der geteilten Ablage hinzufügen (Rolle „Mitbearbeiter“) und die Kennung der Ablage prüfen.');
            }
            return self::fehler_aus($e, 'Geteilte Ablage');
        }
        return array('id' => (string) $e['daten']['id'], 'name' => isset($e['daten']['name']) ? (string) $e['daten']['name'] : '', 'konto' => self::konto());
    }

    /**
     * Ein Ordner nach Kennung: Es muss ihn geben, er muss ein Ordner sein,
     * nicht im Papierkorb liegen und zur eingestellten geteilten Ablage
     * gehören. Antwort: array(id, name) oder WP_Error.
     */
    public static function ordner_lesen($id) {
        if (!self::ist_kennung($id)) {
            return new WP_Error('ordner_ungueltig', 'Das ist keine Kennung eines Drive-Ordners.', array('status' => 400));
        }
        $ablage = self::ablage();
        if ($id === $ablage) {
            return new WP_Error('ordner_ungueltig', 'Bitte einen Ordner innerhalb der geteilten Ablage wählen, nicht die Ablage selbst.', array('status' => 400));
        }
        $e = self::anfrage('GET', '/drive/v3/files/' . $id, array('supportsAllDrives' => 'true', 'fields' => 'id,name,mimeType,driveId,trashed'));
        if (is_wp_error($e)) { return $e; }
        if ($e['status'] !== 200 || !is_array($e['daten'])) { return self::fehler_aus($e, 'Ordner'); }
        $d = $e['daten'];
        if (!isset($d['mimeType']) || $d['mimeType'] !== self::ORDNER_TYP) {
            return new WP_Error('ordner_ungueltig', 'Der Link führt auf eine Datei, nicht auf einen Ordner. Bitte den Link des Ordners kopieren.', array('status' => 400));
        }
        if (!empty($d['trashed'])) {
            return new WP_Error('ordner_ungueltig', 'Dieser Ordner liegt im Papierkorb von Drive.', array('status' => 400));
        }
        if (!isset($d['driveId']) || $d['driveId'] !== $ablage) {
            return new WP_Error('ordner_fremd', 'Dieser Ordner gehört nicht zur geteilten Ablage der Firma. Abgelegt wird nur dort.', array('status' => 400));
        }
        return array('id' => (string) $d['id'], 'name' => isset($d['name']) ? (string) $d['name'] : '');
    }

    /**
     * Ein Pfad ab der geteilten Ablage, in seine Teile zerlegt - oder null,
     * wenn er keiner ist. Ein Pfad vom eigenen Rechner („…/Geteilte
     * Ablagen/<Ablage>/04_Kunden/…“) wird ab der Ablage gelesen.
     */
    public static function pfad_teile($pfad) {
        $pfad = trim(str_replace('\\', '/', (string) $pfad));
        if ($pfad === '' || strlen($pfad) > 1000) { return null; }
        $teile = array();
        foreach (explode('/', $pfad) as $t) {
            $t = trim($t);
            if ($t === '') { continue; }
            if ($t === '.' || $t === '..' || strlen($t) > 255 || preg_match('/[\x00-\x1f\x7f]/', $t)) { return null; }
            $teile[] = $t;
        }
        foreach (array('Geteilte Ablagen', 'Shared drives', 'Shared Drives') as $marke) {
            $i = array_search($marke, $teile, true);
            if ($i !== false) { $teile = array_slice($teile, $i + 2); break; }
        }
        return (count($teile) && count($teile) <= 12) ? $teile : null;
    }

    /** Der Name der geteilten Ablage - für einen Tag gemerkt. '' wenn nicht abrufbar. */
    public static function ablage_name() {
        $ablage = self::ablage();
        if ($ablage === '') { return ''; }
        $gemerkt = get_transient('aufmass_drive_ablage_name');
        if (is_array($gemerkt) && isset($gemerkt['id'], $gemerkt['name']) && $gemerkt['id'] === $ablage) { return (string) $gemerkt['name']; }
        $e = self::anfrage('GET', '/drive/v3/drives/' . $ablage, array('fields' => 'id,name'));
        if (is_wp_error($e) || $e['status'] !== 200 || !is_array($e['daten']) || !isset($e['daten']['name'])) { return ''; }
        set_transient('aufmass_drive_ablage_name', array('id' => $ablage, 'name' => (string) $e['daten']['name']), 86400);
        return (string) $e['daten']['name'];
    }

    /**
     * Sucht einen Ordner über seinen Pfad ab der geteilten Ablage, etwa
     * „04_Kunden/Muster_GmbH/01_Projekte/EZS-147_…/01_Aufmass_Planung“.
     * Es wird nichts angelegt: Fehlt ein Teil (oder ist er noch nicht in
     * Drive angekommen), heißt der Fehler ordner_fehlt und nennt ihn.
     */
    public static function ordner_aus_pfad($pfad) {
        $teile = self::pfad_teile($pfad);
        if ($teile === null) {
            return new WP_Error('ordner_ungueltig', 'Das ist kein gültiger Ordnerpfad.', array('status' => 400));
        }
        $ablage = self::ablage();
        if ($ablage === '') {
            return new WP_Error('drive_nicht_eingerichtet', 'Es ist keine geteilte Ablage eingetragen.', array('status' => 503));
        }
        /* Wer den Pfad vom eigenen Rechner abliest, nennt oft die Ablage selbst
           als ersten Teil mit. Der gehört nicht dazu - er ist die Wurzel. */
        if (count($teile) > 1 && $teile[0] === self::ablage_name()) { array_shift($teile); }
        $eltern = $ablage;
        $name = '';
        foreach ($teile as $i => $teil) {
            $frage = "'" . $eltern . "' in parents and name = '" . str_replace(array('\\', "'"), array('\\\\', "\\'"), $teil)
                . "' and mimeType = '" . self::ORDNER_TYP . "' and trashed = false";
            $e = self::anfrage('GET', '/drive/v3/files', array(
                'q' => $frage, 'corpora' => 'drive', 'driveId' => $ablage,
                'includeItemsFromAllDrives' => 'true', 'supportsAllDrives' => 'true',
                'fields' => 'files(id,name)', 'pageSize' => 5));
            if (is_wp_error($e)) { return $e; }
            if ($e['status'] !== 200 || !is_array($e['daten'])) { return self::fehler_aus($e, 'Ordner „' . $teil . '“'); }
            $treffer = isset($e['daten']['files']) && is_array($e['daten']['files']) ? $e['daten']['files'] : array();
            if (!count($treffer)) {
                return new WP_Error('ordner_fehlt',
                    'Der Ordner „' . $teil . '“ ist in Drive (noch) nicht vorhanden' . ($i > 0 ? ' unter „' . implode('/', array_slice($teile, 0, $i)) . '“' : '') . '.',
                    array('status' => 404, 'teil' => $teil));
            }
            if (count($treffer) > 1) {
                return new WP_Error('ordner_mehrdeutig',
                    'Den Ordner „' . $teil . '“ gibt es an dieser Stelle mehrfach. Bitte in Drive bereinigen oder den Ordner über seinen Link angeben.',
                    array('status' => 409, 'teil' => $teil));
            }
            if (empty($treffer[0]['id']) || !self::ist_kennung((string) $treffer[0]['id'])) {
                return new WP_Error('drive_fehler', 'Drive lieferte eine unlesbare Antwort.', array('status' => 502));
            }
            $eltern = (string) $treffer[0]['id'];
            $name = isset($treffer[0]['name']) ? (string) $treffer[0]['name'] : $teil;
        }
        return array('id' => $eltern, 'name' => $name);
    }

    /** Link, Kennung oder Pfad - was auch immer angegeben wurde. */
    public static function ordner_aufloesen($angabe) {
        $angabe = trim((string) $angabe);
        $id = self::kennung_aus($angabe);
        if ($id !== '') {
            $o = self::ordner_lesen($id);
            /* Ein einzelnes Wort kann eine Kennung sein - oder der Name eines
               Ordners ganz oben in der Ablage. Kennt Drive die Kennung nicht,
               wird es als Name versucht. */
            if (is_wp_error($o) && $o->get_error_code() === 'drive_unbekannt' && $id === $angabe) {
                $p = self::ordner_aus_pfad($angabe);
                if (!is_wp_error($p)) { return $p; }
            }
            return $o;
        }
        if (preg_match('#^https?://#i', $angabe)) {
            return new WP_Error('ordner_ungueltig', 'Das ist kein Link auf einen Ordner in Google Drive. Bitte in Drive den Ordner öffnen und die Adresse aus der Adresszeile kopieren.', array('status' => 400));
        }
        return self::ordner_aus_pfad($angabe);
    }

    /* ---------------------------------------------------------------- */
    /* Dateien                                                           */
    /* ---------------------------------------------------------------- */

    /** Sucht im Ordner die Datei, die zu diesem Aufmaß gehört. '' wenn keine. */
    public static function datei_suchen($ordner_id, $projekt_id) {
        if (!self::ist_kennung($ordner_id) || !preg_match('/^[A-Za-z0-9_-]{1,64}$/', (string) $projekt_id)) { return ''; }
        $frage = "'" . $ordner_id . "' in parents and appProperties has { key='" . self::MERKMAL . "' and value='" . $projekt_id . "' } and trashed = false";
        $e = self::anfrage('GET', '/drive/v3/files', array(
            'q' => $frage, 'corpora' => 'drive', 'driveId' => self::ablage(),
            'includeItemsFromAllDrives' => 'true', 'supportsAllDrives' => 'true',
            'fields' => 'files(id,name)', 'pageSize' => 5));
        if (is_wp_error($e)) { return $e; }
        if ($e['status'] !== 200 || !is_array($e['daten'])) { return self::fehler_aus($e, 'Suche im Ordner'); }
        $treffer = isset($e['daten']['files']) && is_array($e['daten']['files']) ? $e['daten']['files'] : array();
        return (count($treffer) && !empty($treffer[0]['id']) && self::ist_kennung((string) $treffer[0]['id'])) ? (string) $treffer[0]['id'] : '';
    }

    private static function mehrteilig($kopfdaten, $inhalt) {
        $grenze = 'aufmass' . bin2hex(random_bytes(12));
        $koerper = '--' . $grenze . "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" . wp_json_encode($kopfdaten) . "\r\n"
            . '--' . $grenze . "\r\nContent-Type: " . self::DATEI_TYP . "\r\n\r\n" . $inhalt . "\r\n--" . $grenze . '--';
        return array('multipart/related; boundary=' . $grenze, $koerper);
    }

    /**
     * Inhalt hochladen: klein in einem Stück, groß in zwei Schritten
     * (erst die Angaben, dann der Inhalt an die von Google genannte Adresse).
     */
    private static function hochladen($methode, $weg, $kopfdaten, $inhalt) {
        $felder = 'id,name,trashed,parents';
        if (strlen($inhalt) <= self::EINFACH_MAX) {
            list($typ, $koerper) = self::mehrteilig($kopfdaten, $inhalt);
            return self::anfrage($methode, $weg, array('uploadType' => 'multipart', 'supportsAllDrives' => 'true', 'fields' => $felder), $koerper, $typ, 25);
        }
        $start = self::anfrage($methode, $weg, array('uploadType' => 'resumable', 'supportsAllDrives' => 'true', 'fields' => $felder),
            wp_json_encode($kopfdaten), 'application/json; charset=UTF-8', 15);
        if (is_wp_error($start)) { return $start; }
        if ($start['status'] !== 200 || $start['ort'] === '') { return $start; }
        /* Die Adresse für den Inhalt nennt Google selbst. Angenommen wird sie
           nur, wenn sie auch wirklich zu Google (bzw. zur Attrappe) führt -
           an eine andere Adresse geht der Zugang nicht. */
        $basis = self::api() . '/upload/drive/v3/files';
        if (strpos($start['ort'], $basis) !== 0) {
            return new WP_Error('drive_fehler', 'Drive nannte eine unerwartete Adresse für das Hochladen.', array('status' => 502));
        }
        $zugang = self::zugang();
        if (is_wp_error($zugang)) { return $zugang; }
        $antwort = wp_remote_request($start['ort'], array('method' => 'PUT', 'timeout' => 40, 'redirection' => 0,
            'headers' => array('Authorization' => 'Bearer ' . $zugang, 'Content-Type' => self::DATEI_TYP, 'Accept' => 'application/json'),
            'body' => $inhalt));
        if (is_wp_error($antwort)) {
            return new WP_Error('drive_netz', 'Google Drive ist gerade nicht erreichbar.', array('status' => 502));
        }
        $d = json_decode((string) wp_remote_retrieve_body($antwort), true);
        return array('status' => (int) wp_remote_retrieve_response_code($antwort), 'daten' => is_array($d) ? $d : null, 'ort' => '');
    }

    /** Dateiname ohne Zeichen, die in Drive oder auf einem Rechner stören. */
    public static function dateiname($name) {
        $name = trim(preg_replace('/[\x00-\x1f\x7f\/\\\\:*?"<>|]+/', '_', (string) $name), " .\t");
        if ($name === '') { $name = 'Aufmass'; }
        if (!preg_match('/\.aufmass$/i', $name)) { $name = preg_replace('/\.(json|txt)$/i', '', $name) . '.aufmass'; }
        if (strlen($name) > 180) { $name = self::bytes_kuerzen($name, 172) . '.aufmass'; }
        return $name;
    }

    /** Kürzt auf höchstens $bytes Byte, ohne ein Zeichen in der Mitte zu
     *  zerschneiden - ein halbes „ä“ wäre kein gültiger Text mehr, und die
     *  Datenbank wie auch Google Drive wiesen den Namen ab. */
    private static function bytes_kuerzen($text, $bytes) {
        $text = (string) $text;
        if (function_exists('mb_strcut')) { return mb_strcut($text, 0, $bytes, 'UTF-8'); }
        $k = substr($text, 0, $bytes);
        if (preg_match('/^(?:[\x00-\x7F]|[\xC2-\xDF][\x80-\xBF]|[\xE0-\xEF][\x80-\xBF]{2}|[\xF0-\xF4][\x80-\xBF]{3})*/', $k, $m)) { return $m[0]; }
        return '';
    }

    /** Legt eine neue Datei im Ordner an. Antwort: array(id, name) oder WP_Error. */
    public static function datei_anlegen($ordner_id, $name, $inhalt, $projekt_id) {
        if (!self::ist_kennung($ordner_id)) {
            return new WP_Error('ordner_ungueltig', 'Kein gültiger Ordner.', array('status' => 400));
        }
        $e = self::hochladen('POST', '/upload/drive/v3/files', array(
            'name' => self::dateiname($name), 'parents' => array($ordner_id), 'mimeType' => self::DATEI_TYP,
            'appProperties' => array(self::MERKMAL => (string) $projekt_id)), $inhalt);
        if (is_wp_error($e)) { return $e; }
        if ($e['status'] !== 200 || !is_array($e['daten']) || empty($e['daten']['id']) || !self::ist_kennung((string) $e['daten']['id'])) {
            return self::fehler_aus($e, 'Datei anlegen');
        }
        return array('id' => (string) $e['daten']['id'], 'name' => isset($e['daten']['name']) ? (string) $e['daten']['name'] : self::dateiname($name));
    }

    /**
     * Überschreibt den Inhalt einer vorhandenen Datei - dieselbe Datei,
     * derselbe Link, nur ein neuer Stand. Liegt sie inzwischen im
     * Papierkorb oder gibt es sie nicht mehr, heißt der Fehler datei_weg;
     * dann legt der Aufrufer eine neue an.
     */
    public static function datei_ersetzen($datei_id, $inhalt, $projekt_id) {
        if (!self::ist_kennung($datei_id)) {
            return new WP_Error('datei_weg', 'Keine gültige Datei.', array('status' => 404));
        }
        $e = self::hochladen('PATCH', '/upload/drive/v3/files/' . $datei_id, array(
            'mimeType' => self::DATEI_TYP, 'appProperties' => array(self::MERKMAL => (string) $projekt_id)), $inhalt);
        if (is_wp_error($e)) { return $e; }
        if ($e['status'] === 404) {
            return new WP_Error('datei_weg', 'Die Datei gibt es in Drive nicht mehr.', array('status' => 404));
        }
        if ($e['status'] !== 200 || !is_array($e['daten']) || empty($e['daten']['id'])) {
            return self::fehler_aus($e, 'Datei überschreiben');
        }
        $im_papierkorb = !empty($e['daten']['trashed']);
        if (!array_key_exists('trashed', $e['daten'])) {
            /* Nach dem Hochladen in zwei Schritten antwortet Drive ohne diese
               Angabe. Dann eigens nachsehen - sonst würde auf Dauer in eine
               Datei geschrieben, die im Papierkorb liegt. */
            $n = self::anfrage('GET', '/drive/v3/files/' . $datei_id, array('supportsAllDrives' => 'true', 'fields' => 'id,name,trashed'));
            $im_papierkorb = !is_wp_error($n) && $n['status'] === 200 && is_array($n['daten']) && !empty($n['daten']['trashed']);
        }
        if ($im_papierkorb) {
            return new WP_Error('datei_weg', 'Die Datei liegt im Papierkorb von Drive.', array('status' => 404));
        }
        return array('id' => (string) $e['daten']['id'], 'name' => isset($e['daten']['name']) ? (string) $e['daten']['name'] : '');
    }

    /** In den Papierkorb von Drive legen. Gelingt nur mit der Rolle „Inhaltsmanager“ - sonst bleibt die Datei liegen. */
    public static function datei_wegwerfen($datei_id) {
        if (!self::ist_kennung($datei_id)) { return false; }
        $e = self::anfrage('PATCH', '/drive/v3/files/' . $datei_id, array('supportsAllDrives' => 'true', 'fields' => 'id,trashed'),
            wp_json_encode(array('trashed' => true)), 'application/json; charset=UTF-8');
        return !is_wp_error($e) && $e['status'] === 200;
    }
}
