<?php
/**
 * mini-server.php — Ein winziger Webserver für den Durchlauf mit zwei Geräten.
 *
 * Er bildet die REST-Wege des Plugins nach und benutzt dabei DIESELBEN
 * Klassen wie im Betrieb (inc/projekte.php, inc/anmeldung.php, …). Damit
 * prüft der Abgleich im Werkzeug nicht gegen eine Nachbildung, sondern
 * gegen die echte Serverlogik.
 *
 * Start:  php -S 127.0.0.1:8188 server/tests/mini-server.php
 */
require_once __DIR__ . '/wp-attrappe.php';

header('Cache-Control: no-store');
$weg = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$art = $_SERVER['REQUEST_METHOD'];
$koerper = file_get_contents('php://input');
$json = json_decode($koerper, true);

function raus($daten, $status = 200) {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($daten, JSON_UNESCAPED_UNICODE);
    exit;
}
function fehler($e) {
    $d = $e->get_error_data();
    $status = isset($d['status']) ? $d['status'] : 400;
    $antwort = array('code' => $e->get_error_code(), 'message' => $e->get_error_message());
    unset($d['status']);
    if (count($d)) { $antwort['data'] = $d; }
    raus($antwort, $status);
}
/* Jede schreibende Anfrage braucht das eigene Kopffeld - wie im Plugin.
   Kommt sie über einen Zugangsschlüssel, zählt statt des Kopffelds die
   Grenze des Schlüssels (lesen / schreiben). */
function kopffeldPruefen() {
    if (Aufmass_Anmeldung::aktueller_benutzer() && Aufmass_Anmeldung::ueber_schluessel()) {
        if (!Aufmass_Anmeldung::schreiben_erlaubt()) {
            raus(array('code' => 'nur_lesen', 'message' => 'Dieser Zugangsschlüssel darf nur lesen.'), 403);
        }
        return;
    }
    if (empty($_SERVER['HTTP_X_AUFMASS_ABGLEICH'])) {
        raus(array('code' => 'kopffeld_fehlt', 'message' => 'Diese Anfrage kam nicht vom Aufmaß-Werkzeug.'), 400);
    }
}
function benutzerOderRaus() {
    $b = Aufmass_Anmeldung::aktueller_benutzer();
    if (!$b) {
        $e = Aufmass_Anmeldung::verlangt();   /* nennt bei einem falschen Schlüssel den Grund */
        if (is_wp_error($e)) { fehler($e); }
        raus(array('code' => 'nicht_angemeldet', 'message' => 'Bitte anmelden.'), 401);
    }
    return $b;
}
/* Nur eine Browsersitzung: zum Verwalten der Schlüssel. */
function sitzungOderRaus() {
    if (empty($_SERVER['HTTP_X_AUFMASS_ABGLEICH'])) {
        raus(array('code' => 'kopffeld_fehlt', 'message' => 'Diese Anfrage kam nicht vom Aufmaß-Werkzeug.'), 400);
    }
    $b = benutzerOderRaus();
    if (Aufmass_Anmeldung::ueber_schluessel()) {
        raus(array('code' => 'nur_sitzung', 'message' => 'Zugangsschlüssel werden nur in einer angemeldeten Browsersitzung verwaltet.'), 403);
    }
    return $b;
}

$basis = '/wp-json/aufmass/v1';
/* Der Kurzlink: wie WordPress ihn über die Umschreibregel bzw. die
   Abfragevariable auflöst - eine Weiterleitung auf die Freigabeseite. */
if (preg_match('#^/f/([A-Za-z0-9]{1,32})/?$#', $weg, $t) || ($weg === '/' && isset($_GET['aufmass_f']))) {
    $code = isset($t[1]) ? $t[1] : $_GET['aufmass_f'];
    $ziel = Aufmass_Freigaben::umleitung_ziel($code);
    if ($ziel === '') { raus(array('message' => 'unbekannter Kurzlink'), 404); }
    http_response_code(302);
    header('Location: ' . $ziel);
    exit;
}
if (strpos($weg, $basis) !== 0) {
    /* Alles außerhalb der Schnittstelle liefert der eingebaute Webserver
       selbst aus - so lässt sich das Werkzeug im Browser prüfen. */
    $datei = __DIR__ . '/../../dist/aufmasstool' . $weg;
    if ($weg === '/' || substr($weg, -1) === '/') { $datei .= 'index.html'; }
    if (is_file($datei)) {
        $endungen = array('html' => 'text/html; charset=utf-8', 'js' => 'text/javascript',
            'css' => 'text/css', 'json' => 'application/json', 'webmanifest' => 'application/manifest+json',
            'svg' => 'image/svg+xml', 'png' => 'image/png', 'txt' => 'text/plain; charset=utf-8');
        $e = strtolower(pathinfo($datei, PATHINFO_EXTENSION));
        header('Content-Type: ' . (isset($endungen[$e]) ? $endungen[$e] : 'application/octet-stream'));
        readfile($datei);
        exit;
    }
    raus(array('message' => 'unbekannter Weg'), 404);
}
$rest = substr($weg, strlen($basis));

if ($rest === '/start' && $art === 'GET') {
    $b = Aufmass_Anmeldung::aktueller_benutzer();
    $aus = array('eingerichtet' => get_option('aufmass_client_id', '') !== '',
        'clientId' => get_option('aufmass_client_id', ''),
        'domaene' => get_option('aufmass_domaene', ''),
        'angemeldet' => !!$b, 'benutzer' => $b,
        'marke' => Aufmass_Datenbank::marke());
    /* Wie im Plugin: Anbindungen und Fassung nur für Angemeldete */
    if ($b) {
        $aus['pipedrive'] = Aufmass_Pipedrive::eingerichtet();
        $aus['pipedriveHost'] = $aus['pipedrive'] ? Aufmass_Pipedrive::host_anzeige() : '';
        $aus['diktat'] = Aufmass_Diktat::eingerichtet();
        $aus['drive'] = Aufmass_Drive::eingerichtet();
        $aus['version'] = '1.9.1-test';
    }
    raus($aus);
}
if (preg_match('#^/pipedrive/(v[12]/[A-Za-z0-9_/]{1,80})$#', $rest, $t) && $art === 'GET') {
    benutzerOderRaus();
    $e = Aufmass_Pipedrive::anfrage($t[1], $_GET);
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if ($rest === '/anmelden' && $art === 'POST') {
    kopffeldPruefen();
    $e = Aufmass_Anmeldung::anmelden(isset($json['token']) ? $json['token'] : '');
    if (is_wp_error($e)) { fehler($e); }
    raus(array('benutzer' => $e['benutzer']));
}
if ($rest === '/abmelden' && $art === 'POST') {
    kopffeldPruefen(); Aufmass_Anmeldung::abmelden(); raus(array('ok' => true));
}
if ($rest === '/ich' && $art === 'GET') {
    $b = benutzerOderRaus();
    raus(array('benutzer' => $b, 'marke' => Aufmass_Datenbank::marke(),
        'zugang' => Aufmass_Anmeldung::ueber_schluessel() ? 'schluessel' : 'sitzung',
        'schluessel' => Aufmass_Anmeldung::schluessel_beschreibung(), 'version' => '1.9.1-test'));
}
/* --- Zugangsschlüssel --- */
if ($rest === '/schluessel' && $art === 'GET') {
    $b = sitzungOderRaus();
    raus(array('schluessel' => Aufmass_Schluessel::liste($b['id'])));
}
if ($rest === '/schluessel' && $art === 'POST') {
    $b = sitzungOderRaus();
    $e = Aufmass_Schluessel::erzeugen($b, isset($json['name']) ? $json['name'] : '',
        isset($json['rechte']) ? $json['rechte'] : '', isset($json['tage']) ? (int) $json['tage'] : 0);
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if (preg_match('#^/schluessel/([0-9a-f]{16})$#', $rest, $t) && $art === 'DELETE') {
    $b = sitzungOderRaus();
    $e = Aufmass_Schluessel::widerrufen($t[1], $b);
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if ($rest === '/benutzer' && $art === 'GET') {
    benutzerOderRaus();
    global $wpdb;
    raus(array('benutzer' => $wpdb->get_results(
        'SELECT id, name, email, rolle FROM wp_aufmass_benutzer WHERE aktiv = 1 ORDER BY name', ARRAY_A)));
}
if ($rest === '/projekte' && $art === 'GET') {
    $b = benutzerOderRaus();
    $d = Aufmass_Projekte::liste(isset($_GET['seit']) ? $_GET['seit'] : '');
    $d['pipedrive'] = Aufmass_Pipedrive::eingerichtet();
    $d['pipedriveHost'] = $d['pipedrive'] ? Aufmass_Pipedrive::host_anzeige() : '';
    $d['diktat'] = Aufmass_Diktat::eingerichtet();
    $d['antworten'] = Aufmass_Freigaben::offene_fuer($b);
    $d['drive'] = Aufmass_Drive::eingerichtet();
    $d['grunddateien'] = Aufmass_Grunddateien::liste_offen();
    Aufmass_Grunddateien::nachlauf_anmelden();
    raus($d);
}
/* --- Aufmaß-Dateien in Google Drive --- */
if ($rest === '/drive' && $art === 'GET') {
    $b = benutzerOderRaus();
    $aus = array('eingerichtet' => Aufmass_Drive::eingerichtet(), 'konto' => Aufmass_Drive::konto(), 'ablage' => '', 'fehler' => '');
    if ($aus['eingerichtet']) {
        /* wie in rest.php: die Prüfung fragt bei Google nach - je Person begrenzt */
        if (!Aufmass_Drossel::zaehlen_fuer('drive-pruefung-' . $b['id'], 20, 60)) { fehler(Aufmass_Drossel::zu_viele()); }
        $e = Aufmass_Drive::verbindung_pruefen();
        if (is_wp_error($e)) { $aus['fehler'] = $e->get_error_message(); } else { $aus['ablage'] = $e['name']; }
    }
    raus($aus);
}
if ($rest === '/drive/grunddateien' && $art === 'GET') {
    benutzerOderRaus();
    if (isset($_GET['kennung']) && is_scalar($_GET['kennung']) && (string) $_GET['kennung'] !== '') {
        $e = Aufmass_Grunddateien::nach_kennung((string) $_GET['kennung']);
        if (is_wp_error($e)) { fehler($e); }
        raus($e);
    }
    raus(array('grunddateien' => Aufmass_Grunddateien::liste_offen()));
}
if ($rest === '/drive/grunddateien' && $art === 'POST') {
    kopffeldPruefen();
    $b = benutzerOderRaus();
    $j = is_array($json) ? $json : array();
    $e = Aufmass_Grunddateien::anlegen(array(
        'kennung' => isset($j['kennung']) ? $j['kennung'] : null,
        'stammdaten' => isset($j['stammdaten']) ? $j['stammdaten'] : null,
        'pipedrive' => isset($j['pipedrive']) ? $j['pipedrive'] : null,
        'ordner' => isset($j['ordner']) ? $j['ordner'] : null,
        'dateiname' => isset($j['dateiname']) ? $j['dateiname'] : null,
        'erneut' => !empty($j['erneut'])), $b);
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if (preg_match('#^/drive/grunddateien/([A-Za-z0-9_-]{1,64})$#', $rest, $t)) {
    if ($art === 'GET') {
        benutzerOderRaus();
        $e = Aufmass_Grunddateien::holen($t[1]);
        if (is_wp_error($e)) { fehler($e); }
        raus($e);
    }
    if ($art === 'DELETE') {
        kopffeldPruefen();
        $e = Aufmass_Grunddateien::verwerfen($t[1], benutzerOderRaus());
        if (is_wp_error($e)) { fehler($e); }
        raus($e);
    }
}
if (preg_match('#^/projekte/([A-Za-z0-9_-]{1,64})/drive$#', $rest, $t)) {
    if ($art === 'GET') {
        benutzerOderRaus();
        raus(Aufmass_Grunddateien::status($t[1]));
    }
    kopffeldPruefen();
    $b = benutzerOderRaus();
    if ($art === 'PUT') { $e = Aufmass_Grunddateien::verknuepfen($t[1], isset($json['ordner']) && is_scalar($json['ordner']) ? (string) $json['ordner'] : '', $b); }
    elseif ($art === 'POST') { $e = Aufmass_Grunddateien::jetzt_ablegen($t[1], $b); }
    elseif ($art === 'DELETE') { $e = Aufmass_Grunddateien::loesen($t[1], $b); }
    else { raus(array('message' => 'unbekannter Weg'), 404); }
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
/* --- Tür einsprechen --- */
if ($rest === '/diktat' && $art === 'POST') {
    kopffeldPruefen();
    $b = benutzerOderRaus();
    $e = Aufmass_Diktat::verarbeiten(array(
        'ton' => isset($_FILES['ton']) ? $_FILES['ton'] : null,
        'text' => isset($_POST['text']) ? $_POST['text'] : '',
        'felder' => isset($_POST['felder']) ? $_POST['felder'] : null,
        'woerter' => isset($_POST['woerter']) ? $_POST['woerter'] : null), $b);
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
/* --- Kundenfreigabe --- */
if ($rest === '/freigaben' && $art === 'GET') {
    /* wie rest.php: mit dem angemeldeten Benutzer - Nicht-Zuständige sehen nur den Stand, keinen Code */
    $b = benutzerOderRaus();
    if (empty($_GET['projekt'])) { raus(array('code' => 'projekt_fehlt', 'message' => 'Für welches Aufmaß?'), 400); }
    raus(array('freigaben' => Aufmass_Freigaben::liste($_GET['projekt'], $b)));
}
if ($rest === '/freigaben' && $art === 'POST') {
    kopffeldPruefen();
    $b = benutzerOderRaus();
    $e = Aufmass_Freigaben::anlegen(isset($json['projektId']) ? $json['projektId'] : '',
        isset($json['daten']) ? $json['daten'] : null, isset($json['seite']) ? $json['seite'] : '', $b,
        !empty($json['vorlegen']));
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if (preg_match('#^/freigaben/([A-Za-z0-9]{6,16})/vorlegen$#', $rest, $t) && $art === 'POST') {
    kopffeldPruefen();
    $b = benutzerOderRaus();
    $e = Aufmass_Freigaben::vorlegen($t[1], isset($json['daten']) ? $json['daten'] : null, $b);
    if (is_wp_error($e)) { fehler($e); }
    raus(array('freigabe' => $e));
}
if (preg_match('#^/freigaben/([A-Za-z0-9]{6,16})/freigeben$#', $rest, $t) && $art === 'POST') {
    kopffeldPruefen();
    if (strlen($koerper) > Aufmass_Freigaben::KOERPER_MAX) {
        raus(array('code' => 'zu_gross', 'message' => 'Die Anfrage ist zu umfangreich.'), 413);
    }
    $e = Aufmass_Freigaben::freigeben($t[1], isset($json['name']) ? $json['name'] : '',
        isset($json['funktion']) ? $json['funktion'] : '', isset($json['anmerkung']) ? $json['anmerkung'] : '');
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if (preg_match('#^/freigaben/([A-Za-z0-9]{6,16})$#', $rest, $t) && $art === 'GET') {
    $e = Aufmass_Freigaben::oeffentlich($t[1]);
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if (preg_match('#^/freigaben/([A-Za-z0-9]{6,16})/antwort$#', $rest, $t) && $art === 'POST') {
    kopffeldPruefen();
    if (strlen($koerper) > Aufmass_Freigaben::KOERPER_MAX) {
        raus(array('code' => 'zu_gross', 'message' => 'Die Rückmeldung ist zu umfangreich.'), 413);
    }
    $e = Aufmass_Freigaben::antwort_annehmen($t[1], isset($json['antwort']) ? $json['antwort'] : null,
        isset($json['name']) ? $json['name'] : '', isset($json['anmerkung']) ? $json['anmerkung'] : '');
    if (is_wp_error($e)) { fehler($e); }
    raus($e);
}
if (preg_match('#^/freigaben/([A-Za-z0-9]{6,16})/(uebernommen|verwerfen|zurueckziehen)$#', $rest, $t) && $art === 'POST') {
    kopffeldPruefen();
    $b = benutzerOderRaus();
    $nr = isset($json['antwortNr']) ? (int) $json['antwortNr'] : 0;
    if ($t[2] === 'uebernommen') { $e = Aufmass_Freigaben::uebernommen_markieren($t[1], $nr, $b); }
    elseif ($t[2] === 'verwerfen') { $e = Aufmass_Freigaben::verwerfen($t[1], $nr, $b); }
    else { $e = Aufmass_Freigaben::zurueckziehen($t[1], $b); }
    if (is_wp_error($e)) { fehler($e); }
    raus(array('freigabe' => $e));
}
if (preg_match('#^/projekte/([A-Za-z0-9_-]{1,64})$#', $rest, $t)) {
    $id = $t[1];
    if ($art === 'GET') {
        benutzerOderRaus();
        $p = Aufmass_Projekte::laden($id);
        if (!$p) { raus(array('code' => 'unbekannt', 'message' => 'Nicht gefunden.'), 404); }
        raus($p);
    }
    if ($art === 'PUT') {
        kopffeldPruefen();
        $b = benutzerOderRaus();
        $e = Aufmass_Projekte::speichern($id, isset($json['daten']) ? $json['daten'] : null,
            isset($json['basisVersion']) ? $json['basisVersion'] : 0, $b);
        if (is_wp_error($e)) { fehler($e); }
        Aufmass_Fotos::verwaiste_aufraeumen($id, isset($json['daten']) ? $json['daten'] : array());
        Aufmass_Grunddateien::nach_speichern($id);
        raus($e);
    }
    if ($art === 'DELETE') {
        kopffeldPruefen();
        $e = Aufmass_Projekte::loeschen($id, benutzerOderRaus());
        if (is_wp_error($e)) { fehler($e); }
        raus($e);
    }
}
if (preg_match('#^/projekte/([A-Za-z0-9_-]{1,64})/zustaendige$#', $rest, $t) && $art === 'PUT') {
    kopffeldPruefen();
    $e = Aufmass_Projekte::zustaendige_setzen($t[1],
        isset($json['benutzer']) ? $json['benutzer'] : array(), benutzerOderRaus());
    if (is_wp_error($e)) { fehler($e); }
    raus(array('zustaendige' => $e));
}
if (preg_match('#^/projekte/([A-Za-z0-9_-]{1,64})/fotos$#', $rest, $t) && $art === 'GET') {
    benutzerOderRaus();
    raus(array('fotos' => Aufmass_Fotos::vorhandene($t[1])));
}
if (preg_match('#^/fotos/([A-Za-z0-9_-]{1,64})$#', $rest, $t)) {
    $id = $t[1];
    if ($art === 'GET') {
        benutzerOderRaus();
        $f = Aufmass_Fotos::holen($id);
        if (!$f) { raus(array('code' => 'unbekannt', 'message' => 'Foto nicht gefunden.'), 404); }
        http_response_code(200);
        /* Dieselben Kopfzeilen wie Aufmass_Rest::foto_holen im Plugin */
        header('Content-Type: ' . $f['mime']);
        header('Content-Length: ' . $f['groesse']);
        header('X-Content-Type-Options: nosniff');
        header('Content-Disposition: inline');
        readfile($f['pfad']);
        exit;
    }
    if ($art === 'PUT') {
        kopffeldPruefen();
        $b = benutzerOderRaus();
        $projekt = isset($_GET['projekt']) ? $_GET['projekt'] : '';
        $darf = Aufmass_Projekte::darf_aendern($projekt, $b);
        if (is_wp_error($darf)) { fehler($darf); }
        $e = Aufmass_Fotos::speichern($id, $projekt, isset($_GET['tuer']) ? $_GET['tuer'] : '',
            $koerper, isset($_SERVER['CONTENT_TYPE']) ? $_SERVER['CONTENT_TYPE'] : 'image/jpeg', $b);
        if (is_wp_error($e)) { fehler($e); }
        raus($e);
    }
}
raus(array('message' => 'unbekannter Weg: ' . $art . ' ' . $rest), 404);
