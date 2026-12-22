<?php
/**
 * drive-attrappe.php — Eine Attrappe von Google Drive für Prüfläufe.
 *
 * Bildet die wenigen Wege nach, die der Server benutzt: die Anmeldung
 * eines Dienstkontos (mit geprüfter Unterschrift), das Lesen einer
 * geteilten Ablage, die Suche nach Ordnern und Dateien, das Anlegen und
 * Überschreiben einer Datei (in einem Stück und in zwei Schritten) und
 * den Papierkorb. Wie bei Google gilt: ohne gültigen Zugang 401, ohne
 * Mitgliedschaft in der Ablage 404, ohne das nötige Recht 403.
 *
 * Der Zustand liegt im Speicher oder - für den Betrieb als kleiner Server
 * (fake-drive.php) - in einer JSON-Datei, in die ein Prüflauf hineinsehen
 * kann: welche Dateien es gibt, was in ihnen steht, was angefragt wurde.
 */
class Drive_Attrappe {
    const BEREICH = 'https://www.googleapis.com/auth/drive';
    const ORDNER = 'application/vnd.google-apps.folder';

    public $z;
    private $datei;

    public function __construct($datei = '') {
        $this->datei = $datei;
        $this->z = array(
            'konto' => '', 'oeffentlich' => '', 'zugaenge' => array(), 'rolle' => 'writer',
            'ablagen' => array(), 'dateien' => array(), 'sitzungen' => array(),
            'protokoll' => array(), 'stoerungen' => array(), 'zaehler' => 0, 'basis' => ''
        );
        if ($datei !== '' && is_file($datei)) {
            $d = json_decode((string) file_get_contents($datei), true);
            if (is_array($d)) { $this->z = array_merge($this->z, $d); }
        }
    }

    public function sichern() {
        if ($this->datei === '') { return; }
        file_put_contents($this->datei, json_encode($this->z, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    }

    /* --- Aufbau für einen Prüflauf ---------------------------------- */
    private function neue_id($vor = '1') {
        $this->z['zaehler']++;
        return $vor . 'Attr' . str_pad((string) $this->z['zaehler'], 6, '0', STR_PAD_LEFT) . substr(md5('d' . $this->z['zaehler']), 0, 12);
    }
    public function ablage($name, $mitglied = true, $id = '') {
        if ($id === '') { $id = $this->neue_id('0A'); }
        $this->z['ablagen'][$id] = array('id' => $id, 'name' => $name, 'mitglied' => $mitglied);
        return $id;
    }
    public function ordner($eltern, $name) {
        $id = $this->neue_id();
        $this->z['dateien'][$id] = array('id' => $id, 'name' => $name, 'mimeType' => self::ORDNER, 'parents' => array($eltern),
            'driveId' => $this->ablage_von($eltern), 'trashed' => false, 'appProperties' => array(), 'inhalt' => '', 'fassungen' => 0);
        return $id;
    }
    /** Legt einen Pfad aus Ordnern an und gibt die Kennung des letzten zurück. */
    public function pfad($ablage, $pfad) {
        $eltern = $ablage;
        foreach (explode('/', $pfad) as $teil) {
            $da = '';
            foreach ($this->z['dateien'] as $d) {
                if ($d['mimeType'] === self::ORDNER && $d['name'] === $teil && in_array($eltern, $d['parents'], true) && !$d['trashed']) { $da = $d['id']; break; }
            }
            $eltern = $da !== '' ? $da : $this->ordner($eltern, $teil);
        }
        return $eltern;
    }
    public function datei($eltern, $name, $inhalt = '', $merkmale = array()) {
        $id = $this->neue_id();
        $this->z['dateien'][$id] = array('id' => $id, 'name' => $name, 'mimeType' => 'application/json', 'parents' => array($eltern),
            'driveId' => $this->ablage_von($eltern), 'trashed' => false, 'appProperties' => $merkmale, 'inhalt' => $inhalt, 'fassungen' => 1);
        return $id;
    }
    public function stoerung($muster, $status, $grund = '', $mal = 1) {
        $this->z['stoerungen'][] = array('muster' => $muster, 'status' => $status, 'grund' => $grund, 'mal' => $mal);
    }
    /** Alle Dateien (keine Ordner) in einem Ordner, auch die im Papierkorb, wenn gewünscht. */
    public function dateien_in($ordner, $mit_papierkorb = false) {
        $aus = array();
        foreach ($this->z['dateien'] as $d) {
            if ($d['mimeType'] !== self::ORDNER && in_array($ordner, $d['parents'], true) && ($mit_papierkorb || !$d['trashed'])) { $aus[] = $d; }
        }
        return $aus;
    }
    public function anfragen($muster) {
        $n = 0;
        foreach ($this->z['protokoll'] as $zeile) { if (preg_match($muster, $zeile)) { $n++; } }
        return $n;
    }

    private function ablage_von($id) {
        if (isset($this->z['ablagen'][$id])) { return $id; }
        return isset($this->z['dateien'][$id]) ? $this->z['dateien'][$id]['driveId'] : '';
    }
    private function sichtbar($id) {
        if (!isset($this->z['dateien'][$id])) { return false; }
        $a = $this->z['dateien'][$id]['driveId'];
        return isset($this->z['ablagen'][$a]) && !empty($this->z['ablagen'][$a]['mitglied']);
    }

    /* --- Antworten --------------------------------------------------- */
    private static function json($status, $d, $kopf = array()) {
        return array($status, array_merge(array('content-type' => 'application/json; charset=UTF-8'), $kopf), json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    }
    private static function fehler($status, $grund, $text = '') {
        return self::json($status, array('error' => array('code' => $status, 'message' => $text !== '' ? $text : $grund,
            'errors' => array(array('domain' => 'global', 'reason' => $grund, 'message' => $text !== '' ? $text : $grund)))));
    }
    private function sicht($d, $felder) {
        $alle = array('kind' => 'drive#file', 'id' => $d['id'], 'name' => $d['name'], 'mimeType' => $d['mimeType'],
            'driveId' => $d['driveId'], 'trashed' => $d['trashed'], 'parents' => $d['parents'], 'appProperties' => (object) $d['appProperties']);
        if ($felder === '') { $felder = 'kind,id,name,mimeType'; }
        $aus = array();
        foreach (explode(',', $felder) as $f) { $f = trim($f); if (array_key_exists($f, $alle)) { $aus[$f] = $alle[$f]; } }
        return $aus;
    }

    /* --- Anmeldung des Dienstkontos ---------------------------------- */
    private function anmeldung($koerper) {
        parse_str($koerper, $f);
        if (!isset($f['grant_type']) || $f['grant_type'] !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || empty($f['assertion'])) {
            return self::json(400, array('error' => 'unsupported_grant_type'));
        }
        $t = explode('.', (string) $f['assertion']);
        if (count($t) !== 3) { return self::json(400, array('error' => 'invalid_grant', 'error_description' => 'kein JWT')); }
        $b64 = function ($s) { return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4)); };
        $kopf = json_decode((string) $b64($t[0]), true);
        $inhalt = json_decode((string) $b64($t[1]), true);
        $ab = function ($warum) { return self::json(400, array('error' => 'invalid_grant', 'error_description' => $warum)); };
        if (!is_array($kopf) || !is_array($inhalt)) { return $ab('unlesbar'); }
        if (!isset($kopf['alg']) || $kopf['alg'] !== 'RS256') { return $ab('alg'); }
        if (!isset($inhalt['iss']) || $inhalt['iss'] !== $this->z['konto']) { return $ab('iss'); }
        if (!isset($inhalt['scope']) || $inhalt['scope'] !== self::BEREICH) { return $ab('scope'); }
        if (!isset($inhalt['aud']) || $inhalt['aud'] !== 'https://oauth2.googleapis.com/token') { return $ab('aud'); }
        $jetzt = time();
        if (!isset($inhalt['exp']) || (int) $inhalt['exp'] <= $jetzt || (int) $inhalt['exp'] > $jetzt + 3600) { return $ab('exp'); }
        if (!isset($inhalt['iat']) || (int) $inhalt['iat'] > $jetzt + 5 || (int) $inhalt['iat'] < $jetzt - 600) { return $ab('iat'); }
        if (openssl_verify($t[0] . '.' . $t[1], $b64($t[2]), $this->z['oeffentlich'], OPENSSL_ALGO_SHA256) !== 1) { return $ab('unterschrift'); }
        $zugang = 'ya29.attrappe-' . bin2hex(random_bytes(12));
        $this->z['zugaenge'][] = $zugang;
        return self::json(200, array('access_token' => $zugang, 'expires_in' => 3599, 'token_type' => 'Bearer'));
    }

    /* --- Mehrteiliger Körper ----------------------------------------- */
    private static function teile($typ, $koerper) {
        if (!preg_match('#^multipart/related;\s*boundary=("?)([^";]+)\1#i', $typ, $t)) { return null; }
        $stuecke = explode('--' . $t[2], $koerper);
        if (count($stuecke) < 4) { return null; }
        $aus = array();
        foreach (array($stuecke[1], $stuecke[2]) as $s) {
            $s = preg_replace('/^\r\n/', '', $s);
            $s = preg_replace('/\r\n$/', '', $s);
            $p = strpos($s, "\r\n\r\n");
            if ($p === false) { return null; }
            $aus[] = array(substr($s, 0, $p), substr($s, $p + 4));
        }
        return $aus;
    }

    /* --- Eine Anfrage ------------------------------------------------ */
    /** Antwort: array(Status, Kopffelder, Körper). */
    public function anfrage($methode, $adresse, $kopf, $koerper) {
        $weg = (string) parse_url($adresse, PHP_URL_PATH);
        $frage = array();
        parse_str((string) parse_url($adresse, PHP_URL_QUERY), $frage);
        $k = array();
        foreach ($kopf as $name => $wert) { $k[strtolower($name)] = $wert; }
        $this->z['protokoll'][] = $methode . ' ' . $weg . (count($frage) ? '?' . http_build_query($frage) : '');
        if (count($this->z['protokoll']) > 2000) { array_shift($this->z['protokoll']); }

        foreach ($this->z['stoerungen'] as $i => $s) {
            if ($s['mal'] > 0 && preg_match($s['muster'], $methode . ' ' . $weg)) {
                $this->z['stoerungen'][$i]['mal']--;
                if ($s['status'] === 0) { return array(0, array(), ''); }   /* Netzfehler */
                return self::fehler($s['status'], $s['grund'] !== '' ? $s['grund'] : 'backendError');
            }
        }

        if ($weg === '/token') {
            if ($methode !== 'POST') { return self::json(405, array('error' => 'method')); }
            return $this->anmeldung((string) $koerper);
        }

        $zugang = isset($k['authorization']) && strpos($k['authorization'], 'Bearer ') === 0 ? substr($k['authorization'], 7) : '';
        if ($zugang === '' || !in_array($zugang, $this->z['zugaenge'], true)) { return self::fehler(401, 'authError', 'Invalid Credentials'); }
        $felder = isset($frage['fields']) ? (string) $frage['fields'] : '';
        $alle_ablagen = isset($frage['supportsAllDrives']) && $frage['supportsAllDrives'] === 'true';

        /* Geteilte Ablage */
        if ($methode === 'GET' && preg_match('#^/drive/v3/drives/([A-Za-z0-9_-]+)$#', $weg, $t)) {
            if (!isset($this->z['ablagen'][$t[1]]) || empty($this->z['ablagen'][$t[1]]['mitglied'])) { return self::fehler(404, 'notFound', 'Shared drive not found: ' . $t[1]); }
            return self::json(200, array('id' => $t[1], 'name' => $this->z['ablagen'][$t[1]]['name']));
        }

        /* Suche */
        if ($methode === 'GET' && $weg === '/drive/v3/files') {
            if (!isset($frage['corpora']) || $frage['corpora'] !== 'drive' || empty($frage['driveId'])
                || !isset($frage['includeItemsFromAllDrives']) || $frage['includeItemsFromAllDrives'] !== 'true' || !$alle_ablagen) {
                return self::fehler(400, 'invalid', 'Für eine geteilte Ablage fehlen corpora/driveId/includeItemsFromAllDrives/supportsAllDrives.');
            }
            $ablage = (string) $frage['driveId'];
            if (!isset($this->z['ablagen'][$ablage]) || empty($this->z['ablagen'][$ablage]['mitglied'])) { return self::fehler(404, 'notFound', 'Shared drive not found'); }
            $q = isset($frage['q']) ? (string) $frage['q'] : '';
            $wert = "'((?:[^'\\\\]|\\\\.)*)'";
            $entwerten = function ($s) { return preg_replace('/\\\\(.)/', '$1', $s); };
            $treffer = array();
            if (preg_match("/^$wert in parents and name = $wert and mimeType = $wert and trashed = false$/", $q, $t)) {
                foreach ($this->z['dateien'] as $d) {
                    if ($d['driveId'] === $ablage && !$d['trashed'] && in_array($entwerten($t[1]), $d['parents'], true)
                        && $d['name'] === $entwerten($t[2]) && $d['mimeType'] === $entwerten($t[3])) { $treffer[] = $d; }
                }
            } elseif (preg_match("/^$wert in parents and appProperties has \\{ key=$wert and value=$wert \\} and trashed = false$/", $q, $t)) {
                foreach ($this->z['dateien'] as $d) {
                    if ($d['driveId'] === $ablage && !$d['trashed'] && in_array($entwerten($t[1]), $d['parents'], true)
                        && isset($d['appProperties'][$entwerten($t[2])]) && $d['appProperties'][$entwerten($t[2])] === $entwerten($t[3])) { $treffer[] = $d; }
                }
            } else {
                return self::fehler(400, 'invalid', 'Invalid Value: q = ' . $q);
            }
            $inneres = preg_match('/^files\((.*)\)$/', $felder, $f) ? $f[1] : 'id,name';
            $liste = array();
            foreach ($treffer as $d) { $liste[] = $this->sicht($d, $inneres); }
            return self::json(200, array('files' => $liste));
        }

        /* Zweiter Schritt des Hochladens in zwei Schritten */
        if ($methode === 'PUT' && isset($frage['upload_id']) && preg_match('#^/upload/drive/v3/files(?:/([A-Za-z0-9_-]+))?$#', $weg, $t)) {
            $sid = (string) $frage['upload_id'];
            if (!isset($this->z['sitzungen'][$sid])) { return self::fehler(404, 'notFound', 'Upload session not found'); }
            $s = $this->z['sitzungen'][$sid];
            unset($this->z['sitzungen'][$sid]);
            /* Wie bei Google: die Antwort kommt mit den Standardfeldern - ohne "trashed". */
            return $this->schreiben($s['id'], $s['kopfdaten'], (string) $koerper, '');
        }

        /* Hochladen: neu (POST) oder überschreiben (PATCH) */
        if (($methode === 'POST' || $methode === 'PATCH') && preg_match('#^/upload/drive/v3/files(?:/([A-Za-z0-9_-]+))?$#', $weg, $t)) {
            $id = isset($t[1]) ? $t[1] : '';
            if (($methode === 'POST') !== ($id === '')) { return self::fehler(404, 'notFound'); }
            if (!$alle_ablagen) { return self::fehler(404, 'notFound', 'File not found (supportsAllDrives fehlt).'); }
            $art = isset($frage['uploadType']) ? $frage['uploadType'] : '';
            $typ = isset($k['content-type']) ? $k['content-type'] : '';
            if ($art === 'multipart') {
                $teile = self::teile($typ, (string) $koerper);
                if ($teile === null) { return self::fehler(400, 'badContent', 'Mehrteiliger Körper unlesbar.'); }
                $kopfdaten = json_decode($teile[0][1], true);
                if (!is_array($kopfdaten)) { return self::fehler(400, 'parseError'); }
                if (strlen($teile[1][1]) > 5 * 1024 * 1024) { return self::fehler(413, 'uploadTooLarge'); }
                return $this->schreiben($id, $kopfdaten, $teile[1][1], $felder);
            }
            if ($art === 'resumable') {
                $kopfdaten = json_decode((string) $koerper, true);
                if (!is_array($kopfdaten)) { return self::fehler(400, 'parseError'); }
                $pruefung = $this->schreiben($id, $kopfdaten, null, $felder);
                if ($pruefung[0] !== 200) { return $pruefung; }
                $sid = 'sitz' . bin2hex(random_bytes(8));
                $this->z['sitzungen'][$sid] = array('id' => $id, 'kopfdaten' => $kopfdaten);
                return array(200, array('location' => $this->z['basis'] . '/upload/drive/v3/files' . ($id !== '' ? '/' . $id : '') . '?uploadType=resumable&upload_id=' . $sid), '');
            }
            return self::fehler(400, 'badRequest', 'uploadType');
        }

        /* Angaben einer Datei lesen oder ändern */
        if (preg_match('#^/drive/v3/files/([A-Za-z0-9_-]+)$#', $weg, $t)) {
            if (!$alle_ablagen || !$this->sichtbar($t[1])) { return self::fehler(404, 'notFound', 'File not found: ' . $t[1]); }
            if ($methode === 'GET') { return self::json(200, $this->sicht($this->z['dateien'][$t[1]], $felder)); }
            if ($methode === 'PATCH') {
                $d = json_decode((string) $koerper, true);
                if (!is_array($d)) { return self::fehler(400, 'parseError'); }
                if (array_key_exists('trashed', $d)) {
                    /* In den Papierkorb darf in einer geteilten Ablage erst der Inhaltsmanager. */
                    if ($this->z['rolle'] === 'writer') { return self::fehler(403, 'insufficientFilePermissions', 'The user does not have sufficient permissions for this file.'); }
                    $this->z['dateien'][$t[1]]['trashed'] = (bool) $d['trashed'];
                }
                if (isset($d['name'])) { $this->z['dateien'][$t[1]]['name'] = (string) $d['name']; }
                return self::json(200, $this->sicht($this->z['dateien'][$t[1]], $felder));
            }
        }
        return self::fehler(404, 'notFound', 'Unbekannter Weg: ' . $methode . ' ' . $weg);
    }

    /** Legt an oder überschreibt. $inhalt === null prüft nur, ob es ginge. */
    private function schreiben($id, $kopfdaten, $inhalt, $felder) {
        if ($id === '') {
            $eltern = isset($kopfdaten['parents'][0]) ? (string) $kopfdaten['parents'][0] : '';
            if ($eltern === '' || !$this->sichtbar($eltern) || $this->z['dateien'][$eltern]['mimeType'] !== self::ORDNER) {
                return self::fehler(404, 'notFound', 'File not found: ' . $eltern);
            }
            if (empty($kopfdaten['name'])) { return self::fehler(400, 'required', 'name'); }
            if ($inhalt === null) { return array(200, array(), ''); }
            $neu = $this->neue_id();
            $this->z['dateien'][$neu] = array('id' => $neu, 'name' => (string) $kopfdaten['name'],
                'mimeType' => isset($kopfdaten['mimeType']) ? (string) $kopfdaten['mimeType'] : 'application/octet-stream',
                'parents' => array($eltern), 'driveId' => $this->z['dateien'][$eltern]['driveId'], 'trashed' => false,
                'appProperties' => isset($kopfdaten['appProperties']) && is_array($kopfdaten['appProperties']) ? $kopfdaten['appProperties'] : array(),
                'inhalt' => $inhalt, 'fassungen' => 1);
            return self::json(200, $this->sicht($this->z['dateien'][$neu], $felder));
        }
        if (!$this->sichtbar($id)) { return self::fehler(404, 'notFound', 'File not found: ' . $id); }
        if (isset($kopfdaten['parents'])) { return self::fehler(403, 'fieldNotWritable', 'The resource body includes fields which are not directly writable.'); }
        if ($inhalt === null) { return array(200, array(), ''); }
        $this->z['dateien'][$id]['inhalt'] = $inhalt;
        $this->z['dateien'][$id]['fassungen']++;
        if (isset($kopfdaten['name'])) { $this->z['dateien'][$id]['name'] = (string) $kopfdaten['name']; }
        if (isset($kopfdaten['mimeType'])) { $this->z['dateien'][$id]['mimeType'] = (string) $kopfdaten['mimeType']; }
        if (isset($kopfdaten['appProperties']) && is_array($kopfdaten['appProperties'])) {
            $this->z['dateien'][$id]['appProperties'] = array_merge($this->z['dateien'][$id]['appProperties'], $kopfdaten['appProperties']);
        }
        return self::json(200, $this->sicht($this->z['dateien'][$id], $felder));
    }
}
