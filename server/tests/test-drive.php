<?php
/* Aufmaß-Dateien in Google Drive: Dienstkonto, Ordner, Grunddatei, Kopie bei jedem Abgleich. */
require_once __DIR__ . '/wp-attrappe.php';
require_once __DIR__ . '/drive-attrappe.php';

$ok = 0; $fehler = 0;
function pruefe($b, $t, $i = '') {
    global $ok, $fehler;
    if ($b) { $ok++; } else { $fehler++; echo "  FEHL $t" . ($i !== '' ? "\n         -> " . (is_string($i) ? $i : json_encode($i, JSON_UNESCAPED_UNICODE)) : '') . "\n"; }
}
function ft($e) { return is_wp_error($e) ? ($e->get_error_code() . ': ' . $e->get_error_message()) : json_encode($e, JSON_UNESCAPED_UNICODE); }
function code($e) { return is_wp_error($e) ? $e->get_error_code() : ''; }

update_option('aufmass_geheimnis', bin2hex(random_bytes(32)));
update_option('aufmass_freigabe_seite', 'http://example.test/werkzeug/freigabe.html');

/* --- Ein Dienstkonto mit echtem Schlüsselpaar --- */
$paar = openssl_pkey_new(array('private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA));
openssl_pkey_export($paar, $PRIVAT);
$OEFFENTLICH = openssl_pkey_get_details($paar)['key'];
$KONTO = 'aufmass-ablage@provision-pruef.iam.gserviceaccount.com';
function schluesseldatei($privat, $konto, $mehr = array()) {
    return json_encode(array_merge(array(
        'type' => 'service_account', 'project_id' => 'provision-pruef', 'private_key_id' => 'abc123def456',
        'private_key' => $privat, 'client_email' => $konto, 'client_id' => '1234567890',
        'auth_uri' => 'https://accounts.google.com/o/oauth2/auth', 'token_uri' => 'https://oauth2.googleapis.com/token'), $mehr));
}

/* --- Google Drive als Attrappe im Speicher --- */
$drive = new Drive_Attrappe();
$drive->z['konto'] = $KONTO;
$drive->z['oeffentlich'] = $OEFFENTLICH;
$drive->z['basis'] = 'https://www.googleapis.com';
$ABLAGE = $drive->ablage('ROOT_ProVision_Infra_Claude', true, '0AM5nPHhN6aPNUk9PVA');
$FREMD = $drive->ablage('Andere_Ablage', true);
$UNSICHTBAR = $drive->ablage('Geheime_Ablage', false);
$ORDNER = $drive->pfad($ABLAGE, '04_Kunden/Chirurgie_im_Garberscenter/01_Projekte/EZS-147_Chirurgie_Garberscenter_Lueneburg/01_Aufmass_Planung');
$PFAD = '04_Kunden/Chirurgie_im_Garberscenter/01_Projekte/EZS-147_Chirurgie_Garberscenter_Lueneburg/01_Aufmass_Planung';

$ADRESSEN = array();
$WAEHREND = null;   /* für Prüfungen, die mitten in einer Anfrage etwas tun */
$GLOBALS['wp_remote_attrappe'] = function ($url, $args) use ($drive, &$ADRESSEN, &$WAEHREND) {
    $ADRESSEN[] = $args['method'] . ' ' . $url;
    if (strpos($url, 'https://oauth2.googleapis.com/token') === 0) { $weg = '/token'; }
    elseif (strpos($url, 'https://www.googleapis.com/') === 0) { $weg = substr($url, strlen('https://www.googleapis.com')); }
    else { return new WP_Error('fremd', 'Anfrage an eine fremde Adresse: ' . $url); }
    if (is_callable($WAEHREND)) { call_user_func($WAEHREND, $args['method'], $weg); }
    list($status, $kopf, $koerper) = $drive->anfrage($args['method'], $weg, isset($args['headers']) ? $args['headers'] : array(), isset($args['body']) ? $args['body'] : '');
    if ($status === 0) { return new WP_Error('http', 'keine Verbindung'); }
    return array('response' => array('code' => $status), 'body' => $koerper, 'headers' => $kopf);
};
function db($id) { global $wpdb; return $wpdb->get_row($wpdb->prepare("SELECT * FROM wp_aufmass_drive WHERE projekt_id = %s", $id), ARRAY_A); }
function db_setzen($id, $daten) { global $wpdb; $wpdb->update('wp_aufmass_drive', $daten, array('projekt_id' => $id)); }
function faellig_jetzt($id) { db_setzen($id, array('faellig_am' => '2000-01-01 00:00:00.000000')); }
function inhalt($drive, $datei_id) { return json_decode($drive->z['dateien'][$datei_id]['inhalt'], true); }

$anna = test_benutzer('g-anna', 'Anna Aufmaß');
$bernd = test_benutzer('g-bernd', 'Bernd Büro');
$chefin = test_benutzer('g-chefin', 'Carla Chefin', 'verwaltung');

echo "\n== Schlüsseldatei ==\n";
pruefe(code(Aufmass_Drive::schluessel_pruefen('')) === 'drive_schluessel', 'leer wird abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen('kein json')) === 'drive_schluessel', 'kein JSON wird abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen('{"type":"authorized_user"}')) === 'drive_schluessel', 'ein Schlüssel anderer Art wird abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen(schluesseldatei($PRIVAT, ''))) === 'drive_schluessel', 'ohne Kontoadresse abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen(schluesseldatei($PRIVAT, 'jemand@gmail.com'))) === 'drive_schluessel', 'eine Adresse, die kein Dienstkonto ist, wird abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen(schluesseldatei($PRIVAT, $KONTO, array('token_uri' => 'https://boese.example/token')))) === 'drive_schluessel',
    'eine fremde Anmeldeadresse in der Datei wird abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen(schluesseldatei('', $KONTO))) === 'drive_schluessel', 'ohne privaten Schlüssel abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen(schluesseldatei("-----BEGIN PRIVATE KEY-----\nMIIkaputt\n-----END PRIVATE KEY-----\n", $KONTO))) === 'drive_schluessel',
    'ein unlesbarer privater Schlüssel wird abgewiesen');
pruefe(code(Aufmass_Drive::schluessel_pruefen(str_repeat('x', 30000))) === 'drive_schluessel', 'zu lang wird abgewiesen');
$gut = Aufmass_Drive::schluessel_pruefen(schluesseldatei($PRIVAT, strtoupper($KONTO)));
pruefe(is_array($gut) && $gut['client_email'] === $KONTO, 'eine echte Schlüsseldatei wird angenommen', ft($gut));
pruefe(is_array($gut) && array_keys($gut) === array('client_email', 'private_key', 'private_key_id'), 'behalten wird nur, was gebraucht wird', is_array($gut) ? array_keys($gut) : '');

pruefe(Aufmass_Drive::eingerichtet() === false, 'ohne Schlüssel ist Drive nicht eingerichtet');
pruefe(Aufmass_Drive::schluessel_setzen(schluesseldatei($PRIVAT, $KONTO)) === true, 'der Schlüssel lässt sich hinterlegen');
$abgelegt = (string) get_option('aufmass_drive_schluessel');
pruefe(strpos($abgelegt, 'PRIVATE KEY') === false && strpos($abgelegt, substr($PRIVAT, 40, 30)) === false && strpos($abgelegt, $KONTO) === false,
    'in der Datenbank steht weder der Schlüssel noch die Kontoadresse im Klartext');
pruefe(Aufmass_Verschluesselung::ist_chiffre($abgelegt), 'sondern ein verschlüsselter Wert');
pruefe(Aufmass_Drive::konto() === $KONTO, 'die Kontoadresse lässt sich anzeigen');
pruefe(Aufmass_Drive::eingerichtet() === false, 'ohne geteilte Ablage noch nicht eingerichtet');
update_option('aufmass_drive_ablage', 'zu kurz');
pruefe(Aufmass_Drive::ablage() === '' && Aufmass_Drive::eingerichtet() === false, 'eine unbrauchbare Ablage-Kennung gilt nicht');
update_option('aufmass_drive_ablage', $ABLAGE);
pruefe(Aufmass_Drive::eingerichtet() === true, 'mit Schlüssel und Ablage eingerichtet');
update_option('aufmass_drive_schluessel', 's1:AAAA');
pruefe(Aufmass_Drive::schluessel_unlesbar() === true && Aufmass_Drive::eingerichtet() === false, 'ein unlesbarer Schlüssel wird erkannt und gilt nicht');
update_option('aufmass_drive_schluessel', $abgelegt);

echo "\n== Was aus Drive kopiert wurde ==\n";
$k = 'abcDEF123_-xyz4567890';
pruefe(Aufmass_Drive::kennung_aus('https://drive.google.com/drive/folders/' . $k) === $k, 'Adresse eines Ordners');
pruefe(Aufmass_Drive::kennung_aus('https://drive.google.com/drive/u/0/folders/' . $k . '?usp=sharing') === $k, 'mit Konto-Nummer und Anhang');
pruefe(Aufmass_Drive::kennung_aus('https://drive.google.com/drive/u/1/folders/' . $k . '#x') === $k, 'mit Anker');
pruefe(Aufmass_Drive::kennung_aus('https://drive.google.com/open?id=' . $k) === $k, 'alter Freigabelink');
pruefe(Aufmass_Drive::kennung_aus('  ' . $k . ' ') === $k, 'die nackte Kennung');
pruefe(Aufmass_Drive::kennung_aus('http://drive.google.com/drive/folders/' . $k) === '', 'unverschlüsselt wird nicht angenommen');
pruefe(Aufmass_Drive::kennung_aus('https://drive.google.com.boese.example/drive/folders/' . $k) === '', 'eine nachgemachte Adresse wird nicht angenommen');
pruefe(Aufmass_Drive::kennung_aus('https://boese.example/drive/folders/' . $k) === '', 'eine fremde Adresse wird nicht angenommen');
pruefe(Aufmass_Drive::kennung_aus('04_Kunden/Muster') === '', 'ein Pfad ist keine Kennung');
pruefe(Aufmass_Drive::kennung_aus('kurz') === '', 'zu kurz ist keine Kennung');
pruefe(Aufmass_Drive::pfad_teile('04_Kunden/Muster GmbH//01_Projekte/') === array('04_Kunden', 'Muster GmbH', '01_Projekte'), 'ein Pfad wird zerlegt');
pruefe(Aufmass_Drive::pfad_teile('04_Kunden\\Muster\\01') === array('04_Kunden', 'Muster', '01'), 'auch mit umgekehrten Schrägstrichen');
pruefe(Aufmass_Drive::pfad_teile('04_Kunden/../geheim') === null, 'ein Pfad nach oben wird abgewiesen');
pruefe(Aufmass_Drive::pfad_teile("04_Kunden/Mu\x00ster") === null, 'Steuerzeichen werden abgewiesen');
pruefe(Aufmass_Drive::pfad_teile('') === null && Aufmass_Drive::pfad_teile('///') === null, 'leer ist kein Pfad');
pruefe(Aufmass_Drive::pfad_teile('/Users/jannes/Library/CloudStorage/GoogleDrive-x/Geteilte Ablagen/ROOT_ProVision_Infra_Claude/04_Kunden/Muster')
    === array('04_Kunden', 'Muster'), 'ein Pfad vom eigenen Rechner wird ab der Ablage gelesen');
pruefe(Aufmass_Drive::pfad_teile('G:\\Shared drives\\ROOT\\04_Kunden\\Muster') === array('04_Kunden', 'Muster'), 'auch von einem Windows-Rechner');
pruefe(Aufmass_Drive::dateiname('EZS-147_Muster_Aufmass') === 'EZS-147_Muster_Aufmass.aufmass', 'der Dateiname bekommt die Endung');
pruefe(Aufmass_Drive::dateiname('a/b\\c:d*e?.json') === 'a_b_c_d_e_.aufmass', 'störende Zeichen werden ersetzt', Aufmass_Drive::dateiname('a/b\\c:d*e?.json'));
pruefe(Aufmass_Drive::dateiname('') === 'Aufmass.aufmass', 'leer ergibt einen Vorgabenamen');
pruefe(Aufmass_Drive::dateiname('Schon.AUFMASS') === 'Schon.AUFMASS', 'eine vorhandene Endung bleibt');
pruefe(strlen(Aufmass_Drive::dateiname(str_repeat('x', 400))) <= 180, 'überlange Namen werden gekürzt');

echo "\n== Anmeldung als Dienstkonto ==\n";
$ADRESSEN = array();
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(is_array($e) && $e['name'] === 'ROOT_ProVision_Infra_Claude' && $e['konto'] === $KONTO, 'die Verbindung steht, die Ablage wird beim Namen genannt', ft($e));
pruefe($drive->anfragen('#^POST /token#') === 1, 'dafür genau eine Anmeldung (Unterschrift von der Attrappe geprüft)');
$zwischen = (string) get_transient('aufmass_drive_zugang');
pruefe($zwischen !== '' && strpos($zwischen, 'ya29.') === false, 'der Zugang wird nur verschlüsselt zwischengespeichert');
Aufmass_Drive::verbindung_pruefen();
pruefe($drive->anfragen('#^POST /token#') === 1, 'die zweite Anfrage nutzt den vorhandenen Zugang');
$fremde = array_filter($ADRESSEN, function ($a) { return !preg_match('#^[A-Z]+ https://(www\.googleapis\.com/|oauth2\.googleapis\.com/token)#', $a); });
pruefe(count($fremde) === 0, 'angefragt werden nur die zwei Adressen von Google', array_values($fremde));
pruefe($GLOBALS['wp_remote_letzte']['args']['redirection'] === 0, 'Weiterleitungen werden nicht verfolgt');
/* Google erklärt den Zugang für ungültig */
$drive->z['zugaenge'] = array();
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(is_array($e) && $drive->anfragen('#^POST /token#') === 2, 'ein abgelaufener Zugang wird einmal erneuert, die Anfrage gelingt', ft($e));
/* Dauerhaft 401: keine Endlosschleife */
$drive->stoerung('#^GET /drive/v3/drives/#', 401, 'authError', 5);
$vor = count($drive->z['protokoll']);
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(code($e) === 'drive_schluessel' && count($drive->z['protokoll']) - $vor <= 3, 'bleibt es bei 401, wird nicht endlos wiederholt', ft($e) . ' / ' . (count($drive->z['protokoll']) - $vor));
$drive->z['stoerungen'] = array();
/* Falscher Schlüssel */
$anderes = openssl_pkey_new(array('private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA));
openssl_pkey_export($anderes, $FALSCH);
Aufmass_Drive::schluessel_setzen(schluesseldatei($FALSCH, $KONTO));
pruefe(get_transient('aufmass_drive_zugang') === false, 'ein neuer Schlüssel verwirft den alten Zugang');
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(code($e) === 'drive_schluessel', 'ein Schlüssel, der nicht zum Konto gehört, wird von Google abgelehnt und so gemeldet', ft($e));
pruefe(strpos(ft($e), 'PRIVATE') === false, 'die Meldung enthält nichts vom Schlüssel');
Aufmass_Drive::schluessel_setzen(schluesseldatei($PRIVAT, $KONTO));
/* Google nicht erreichbar */
$drive->stoerung('#^POST /token#', 0);
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(code($e) === 'drive_netz', 'ist Google nicht erreichbar, heißt der Fehler so', ft($e));
$drive->stoerung('#^POST /token#', 503);
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(code($e) === 'drive_netz', 'ein Serverfehler bei der Anmeldung gilt nicht als falscher Schlüssel', ft($e));
/* Nicht Mitglied der Ablage */
update_option('aufmass_drive_ablage', $UNSICHTBAR);
delete_transient('aufmass_drive_ablage_name');
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(code($e) === 'drive_unbekannt' && strpos($e->get_error_message(), $KONTO) !== false, 'ist das Konto nicht Mitglied, sagt die Meldung, wen man einladen muss', ft($e));
update_option('aufmass_drive_ablage', $ABLAGE);
/* API im Cloud-Projekt nicht aktiviert */
$drive->stoerung('#^GET /drive/v3/drives/#', 403, 'accessNotConfigured');
$e = Aufmass_Drive::verbindung_pruefen();
pruefe(code($e) === 'drive_api_aus', 'eine nicht aktivierte Drive-API wird beim Namen genannt', ft($e));

echo "\n== Ordner ==\n";
$o = Aufmass_Drive::ordner_lesen($ORDNER);
pruefe(is_array($o) && $o['id'] === $ORDNER && $o['name'] === '01_Aufmass_Planung', 'ein Ordner der Ablage wird angenommen', ft($o));
$eine_datei = $drive->datei($ORDNER, 'Angebot.pdf', 'x');
pruefe(code(Aufmass_Drive::ordner_lesen($eine_datei)) === 'ordner_ungueltig', 'eine Datei ist kein Ordner');
unset($drive->z['dateien'][$eine_datei]);
$fremder_ordner = $drive->ordner($FREMD, 'Fremdes');
pruefe(code(Aufmass_Drive::ordner_lesen($fremder_ordner)) === 'ordner_fremd', 'ein Ordner einer anderen Ablage wird abgewiesen - auch wenn das Konto dort Mitglied ist');
$geheimer = $drive->ordner($UNSICHTBAR, 'Geheimes');
pruefe(code(Aufmass_Drive::ordner_lesen($geheimer)) === 'drive_unbekannt', 'ein Ordner, den das Konto nicht sieht, ist unbekannt');
pruefe(code(Aufmass_Drive::ordner_lesen('1GibtEsNichtGibtEsNicht')) === 'drive_unbekannt', 'eine erfundene Kennung ist unbekannt');
pruefe(code(Aufmass_Drive::ordner_lesen($ABLAGE)) === 'ordner_ungueltig', 'die Ablage selbst ist kein Ziel');
pruefe(code(Aufmass_Drive::ordner_lesen('../../etc')) === 'ordner_ungueltig', 'Unsinn wird abgewiesen, ohne Drive zu fragen');
$weg = $drive->ordner($ORDNER, 'Alt');
$drive->z['dateien'][$weg]['trashed'] = true;
pruefe(code(Aufmass_Drive::ordner_lesen($weg)) === 'ordner_ungueltig', 'ein Ordner im Papierkorb wird abgewiesen');

$o = Aufmass_Drive::ordner_aus_pfad($PFAD);
pruefe(is_array($o) && $o['id'] === $ORDNER, 'ein Ordner wird über seinen Pfad gefunden', ft($o));
$o = Aufmass_Drive::ordner_aus_pfad('ROOT_ProVision_Infra_Claude/' . $PFAD);
pruefe(is_array($o) && $o['id'] === $ORDNER, 'auch wenn die Ablage selbst vorn mitgenannt ist', ft($o));
$o = Aufmass_Drive::ordner_aus_pfad('/Users/x/Library/CloudStorage/GoogleDrive-y/Geteilte Ablagen/ROOT_ProVision_Infra_Claude/' . $PFAD);
pruefe(is_array($o) && $o['id'] === $ORDNER, 'und aus einem Pfad vom eigenen Rechner', ft($o));
$o = Aufmass_Drive::ordner_aus_pfad('04_Kunden/Chirurgie_im_Garberscenter/01_Projekte/EZS-999_Neu/01_Aufmass_Planung');
pruefe(code($o) === 'ordner_fehlt' && strpos($o->get_error_message(), 'EZS-999_Neu') !== false, 'fehlt ein Teil, wird er genannt', ft($o));
pruefe($drive->anfragen('#^POST /upload#') === 0 && count($drive->z['dateien']) < 20, 'dabei wird nichts angelegt');
$kunden = $drive->pfad($ABLAGE, '04_Kunden');
$drive->ordner($kunden, 'Doppelt'); $drive->ordner($kunden, 'Doppelt');
pruefe(code(Aufmass_Drive::ordner_aus_pfad('04_Kunden/Doppelt')) === 'ordner_mehrdeutig', 'gibt es einen Namen doppelt, wird nicht geraten');
$apo = $drive->ordner($kunden, "O'Brien & Söhne");
$o = Aufmass_Drive::ordner_aus_pfad("04_Kunden/O'Brien & Söhne");
pruefe(is_array($o) && $o['id'] === $apo, 'ein Name mit Apostroph wird richtig gesucht', ft($o));
$o = Aufmass_Drive::ordner_aus_pfad("04_Kunden/x' or name contains '");
pruefe(code($o) === 'ordner_fehlt', 'ein Name, der die Suche umbiegen will, findet nichts', ft($o));
$o = Aufmass_Drive::ordner_aufloesen('https://drive.google.com/drive/folders/' . $ORDNER);
pruefe(is_array($o) && $o['id'] === $ORDNER, 'auflösen: Link', ft($o));
$o = Aufmass_Drive::ordner_aufloesen($PFAD);
pruefe(is_array($o) && $o['id'] === $ORDNER, 'auflösen: Pfad', ft($o));
$o = Aufmass_Drive::ordner_aufloesen('04_Kunden');
pruefe(is_array($o) && $o['id'] === $kunden, 'auflösen: ein einzelner Ordnername ganz oben', ft($o));
pruefe(code(Aufmass_Drive::ordner_aufloesen('https://example.com/ordner')) === 'ordner_ungueltig', 'auflösen: ein Link, der nicht zu Drive führt, wird abgewiesen');
pruefe(code(Aufmass_Drive::ordner_aufloesen('https://drive.google.com/drive/folders/' . $fremder_ordner)) === 'ordner_fremd', 'auflösen: Link in eine andere Ablage wird abgewiesen');

echo "\n== Grunddatei: Eingaben ==\n";
$STAMM = array('kunde' => 'Chirurgie im Garberscenter', 'objekt' => 'Praxis Lüneburg', 'strasse' => 'Am Sande 1', 'plz' => '21335',
    'ort' => 'Lüneburg', 'ansprechpartner' => 'Dr. Petra Muster', 'telefon' => '04131 123456', 'email' => 'praxis@example.org', 'kundenNr' => 'K-0815');
$PD = array('dealId' => 4711, 'orgId' => 12, 'personId' => 34, 'pipelineId' => 3, 'dealTitel' => 'Chirurgie Garberscenter – Schließanlage', 'host' => 'provisioninfra.pipedrive.com');
pruefe(code(Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-1'), $anna)) === 'stammdaten_fehlen', 'ohne Stammdaten abgewiesen');
pruefe(code(Aufmass_Grunddateien::anlegen(array('stammdaten' => array('ort' => 'Lüneburg')), $anna)) === 'stammdaten_fehlen', 'ohne Kunde und Objekt abgewiesen');
$e = Aufmass_Grunddateien::anlegen(array('stammdaten' => array('kunde' => 'X', 'tueren' => array(1), 'id' => 'prj-boese')), $anna);
pruefe(code($e) === 'stammdaten_unbekannt' && strpos($e->get_error_message(), 'tueren') !== false, 'unbekannte Felder werden abgewiesen und genannt', ft($e));
pruefe(code(Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS<script>', 'stammdaten' => $STAMM), $anna)) === 'kennung_ungueltig', 'eine Projektnummer mit Sonderzeichen wird abgewiesen');
pruefe(code(Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-1', 'stammdaten' => $STAMM, 'ordner' => 'https://example.com/x'), $anna)) === 'ordner_ungueltig', 'ein Ordner-Link außerhalb von Drive wird abgewiesen');
pruefe(code(Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-1', 'stammdaten' => $STAMM, 'ordner' => '../..'), $anna)) === 'ordner_ungueltig', 'ein Pfad nach oben wird abgewiesen');
pruefe(code(Aufmass_Grunddateien::anlegen(array('stammdaten' => $STAMM), null)) === 'nicht_angemeldet', 'ohne Anmeldung abgewiesen');
pruefe(count(Aufmass_Grunddateien::liste_offen()) === 0, 'bis hierher ist nichts entstanden');
pruefe(Aufmass_Grunddateien::kennung_pruefen('EZS-147') === 'EZS-147' && Aufmass_Grunddateien::kennung_pruefen('Ä 12/3 #4') === 'Ä 12/3 #4' && Aufmass_Grunddateien::kennung_pruefen('') === '', 'übliche Projektnummern gelten');
$pd = Aufmass_Grunddateien::pipedrive_pruefen(array('dealId' => '4711', 'host' => 'https://ProvisionInfra.pipedrive.com/', 'orgId' => 'x'));
pruefe($pd['dealId'] === 4711 && $pd['host'] === 'provisioninfra.pipedrive.com' && $pd['dealLink'] === 'https://provisioninfra.pipedrive.com/deal/4711' && $pd['orgId'] === null, 'Pipedrive: Kennungen werden geprüft, der Link entsteht aus Adresse und Deal', $pd);
$pd = Aufmass_Grunddateien::pipedrive_pruefen(array('dealId' => 5, 'host' => 'boese.example/pipedrive.com'));
pruefe($pd['host'] === '' && $pd['dealLink'] === '', 'Pipedrive: eine fremde Adresse ergibt keinen Link', $pd);
pruefe(Aufmass_Grunddateien::pipedrive_pruefen(array('dealId' => 'abc')) === null && Aufmass_Grunddateien::pipedrive_pruefen('x') === null, 'Pipedrive: ohne gültigen Deal keine Verknüpfung');

echo "\n== Grunddatei anlegen ==\n";
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-147', 'stammdaten' => $STAMM, 'pipedrive' => $PD, 'ordner' => $PFAD), $anna);
pruefe(is_array($e) && $e['neu'] === true && $e['status'] === 'offen', 'die Grunddatei entsteht', ft($e));
$ID = is_array($e) ? $e['projektId'] : '';
pruefe((bool) preg_match('/^prj-[a-z0-9]+-[a-f0-9]{9}$/', $ID), 'sie bekommt schon die Kennung des künftigen Aufmaßes', $ID);
pruefe($e['oeffnen'] === 'http://example.test/werkzeug/#aufmass=' . $ID, 'und eine Adresse zum Öffnen im Werkzeug', $e['oeffnen']);
pruefe(is_array($e['ordner']) && $e['ordner']['id'] === $ORDNER && $e['ordner']['link'] === 'https://drive.google.com/drive/folders/' . $ORDNER, 'der Ordner ist gefunden');
pruefe(is_array($e['datei']) && $e['fehler'] === '' && $e['wartet'] === false && $e['hinweis'] === '', 'die Datei liegt sofort in Drive', ft($e));
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['name'] === 'EZS-147_Chirurgie_im_Garberscenter_Aufmass.aufmass', 'im Ordner liegt genau eine Datei mit sprechendem Namen ohne Umlaute', count($liegt) ? $liegt[0]['name'] : 'keine');
$DATEI = $liegt[0]['id'];
pruefe($liegt[0]['appProperties'] === array('aufmassProjekt' => $ID) && $liegt[0]['mimeType'] === 'application/json', 'sie trägt das Merkmal des Aufmaßes');
$d = inhalt($drive, $DATEI);
pruefe(is_array($d) && $d['typ'] === 'schliessanlagen-aufmass' && $d['version'] === 1, 'ihr Inhalt hat die Form einer Projektdatei des Werkzeugs');
pruefe($d['datei']['art'] === 'grunddatei' && $d['datei']['projektId'] === $ID && $d['datei']['kennung'] === 'EZS-147' && $d['datei']['stand'] === 0, 'gekennzeichnet als Grunddatei');
pruefe($d['oeffnen'] === 'http://example.test/werkzeug/#aufmass=' . $ID && strpos($d['hinweis'], 'Grunddatei') !== false, 'mit Hinweis und Adresse für Menschen');
$p = $d['projekt'];
pruefe($p['id'] === $ID && $p['kunde'] === 'Chirurgie im Garberscenter' && $p['objekt'] === 'Praxis Lüneburg' && $p['plz'] === '21335' && $p['ansprechpartner'] === 'Dr. Petra Muster', 'die Stammdaten stehen drin');
pruefe($p['anlagenNr'] === 'EZS-147' && $p['name'] === 'Chirurgie im Garberscenter', 'die Projektnummer steht als Anlagen-Nr., der Name ist der Kunde');
pruefe($p['pipedrive']['dealId'] === 4711 && $p['pipedrive']['dealLink'] === 'https://provisioninfra.pipedrive.com/deal/4711', 'die Verknüpfung zu Pipedrive steht drin');
pruefe($p['tueren'] === array() && $p['standorte'] === array() && $p['mitarbeiter'] === array(), 'Türen und Personen sind leer');
pruefe(strpos($drive->z['dateien'][$DATEI]['inhalt'], '"matrix": {}') !== false, 'der leere Schließplan ist ein Objekt, keine Liste');
pruefe(strpos($drive->z['dateien'][$DATEI]['inhalt'], "\n") !== false, 'die Datei ist lesbar umbrochen');
pruefe(Aufmass_Projekte::laden($ID) === null, 'ein Aufmaß gibt es dadurch noch nicht');
$l = Aufmass_Grunddateien::liste_offen();
pruefe(count($l) === 1 && $l[0]['projektId'] === $ID && $l[0]['kunde'] === 'Chirurgie im Garberscenter' && $l[0]['kennung'] === 'EZS-147' && $l[0]['inDrive'] === true, 'das Werkzeug bekommt sie in der Liste der vorbereiteten Aufmaße', $l);
$h = Aufmass_Grunddateien::holen($ID);
pruefe(is_array($h) && $h['aufmass'] === '' && is_array($h['projekt']) && $h['projekt']['id'] === $ID && $h['projekt']['kunde'] === 'Chirurgie im Garberscenter', 'und kann ihren Inhalt holen', ft($h));
pruefe(code(Aufmass_Grunddateien::holen('prj-gibtesnicht')) === 'unbekannt' && code(Aufmass_Grunddateien::holen('../x')) === 'unbekannt', 'eine erfundene Kennung ist unbekannt');

echo "\n== Dieselbe Projektnummer noch einmal ==\n";
$STAMM2 = $STAMM; $STAMM2['telefon'] = '04131 999999'; $STAMM2['bemerkung'] = "Zugang über den Hof.\nSchlüssel beim Hausmeister.";
$e2 = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-147', 'stammdaten' => $STAMM2, 'pipedrive' => $PD, 'ordner' => $PFAD), $bernd);
pruefe(is_array($e2) && $e2['projektId'] === $ID && $e2['neu'] === false && $e2['aktualisiert'] === true, 'es bleibt dieselbe Grunddatei, auf neuem Stand', ft($e2));
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['id'] === $DATEI && $liegt[0]['fassungen'] === 2, 'in Drive bleibt es bei der einen Datei - überschrieben, nicht verdoppelt', count($liegt));
$d = inhalt($drive, $DATEI);
pruefe($d['projekt']['telefon'] === '04131 999999' && $d['projekt']['bemerkung'] === "Zugang über den Hof.\nSchlüssel beim Hausmeister.", 'mit den neuen Angaben, Zeilenumbrüche bleiben');
pruefe(count(Aufmass_Grunddateien::liste_offen()) === 1, 'in der Liste steht sie weiter einmal');
$e3 = Aufmass_Grunddateien::anlegen(array('kennung' => 'ezs-147', 'stammdaten' => $STAMM), $anna);
pruefe(is_array($e3) && ($e3['projektId'] === $ID || $e3['neu'] === true), 'Groß- und Kleinschreibung der Projektnummer führt zu keinem Fehler', ft($e3));
pruefe(getenv('AUFMASS_TEST_GROSSKLEIN') === 'genau' || (is_array($e3) && $e3['projektId'] === $ID && $e3['neu'] === false && db($ID)['kennung'] === 'EZS-147'),
    'wie auf dem echten Server trifft „ezs-147“ dieselbe Grunddatei - es entsteht keine zweite', ft($e3));
if (is_array($e3) && $e3['projektId'] !== $ID) { Aufmass_Grunddateien::verwerfen($e3['projektId'], $anna); global $wpdb; $wpdb->delete('wp_aufmass_drive', array('projekt_id' => $e3['projektId'])); }

echo "\n== Eingaben werden gesäubert ==\n";
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-200', 'stammdaten' => array(
    'kunde' => "  Muster\tGmbH\x00\x07  ", 'objekt' => str_repeat('ä', 500), 'ort' => array('kein', 'Text'), 'plz' => 21335,
    'email' => true, 'bemerkung' => "<script>alert(1)</script>\r\nZeile 2", 'aufmassDatum' => '31.12.2026', 'anlagenart' => 'unsinn', 'strasse' => "kaputt\xff\xfe")), $anna);
pruefe(is_array($e) && $e['neu'] === true, 'schräge Eingaben führen zu keinem Fehler', ft($e));
$h = Aufmass_Grunddateien::holen($e['projektId']);
$p = $h['projekt'];
pruefe($p['kunde'] === 'Muster GmbH', 'Steuerzeichen und Ränder sind weg', json_encode($p['kunde']));
pruefe(mb_strlen($p['objekt']) === 200, 'überlange Angaben sind gekürzt - an Zeichengrenzen', mb_strlen($p['objekt']));
pruefe(!isset($p['ort']) && $p['plz'] === '21335' && !isset($p['email']), 'Listen und Wahrheitswerte werden nicht zu Text, Zahlen schon');
pruefe($p['bemerkung'] === "<script>alert(1)</script>\nZeile 2", 'Text bleibt Text (das Werkzeug zeigt ihn nie als HTML)', json_encode($p['bemerkung']));
pruefe(!isset($p['aufmassDatum']) && !isset($p['anlagenart']) && !isset($p['strasse']), 'ein unbrauchbares Datum, eine unbekannte Anlagenart und kaputte Zeichen fallen weg');
pruefe($e['datei'] === null && strpos($e['hinweis'], 'kein Drive-Ordner') !== false, 'ohne Ordner gibt es keine Datei in Drive - das wird gesagt', $e['hinweis']);
$OHNE_ORDNER = $e['projektId'];

echo "\n== Der Ordner ist noch nicht in Drive angekommen ==\n";
$SPAETER = '04_Kunden/Neukunde_GmbH/01_Projekte/EZS-150_Neukunde_Hamburg/01_Aufmass_Planung';
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-150', 'stammdaten' => array('kunde' => 'Neukunde GmbH', 'ort' => 'Hamburg'), 'ordner' => $SPAETER), $anna);
pruefe(is_array($e) && $e['neu'] === true && $e['datei'] === null && $e['wartet'] === true, 'die Grunddatei entsteht trotzdem und wartet', ft($e));
pruefe(strpos($e['hinweis'], 'noch nicht') !== false && strpos($e['fehler'], 'Neukunde_GmbH') !== false && $e['ordnerAngabe'] === $SPAETER, 'der Hinweis nennt den fehlenden Ordner', $e['hinweis']);
$ID150 = $e['projektId'];
pruefe(count(Aufmass_Grunddateien::liste_offen()) === 3, 'im Werkzeug steht sie schon bereit');
$z = db($ID150);
pruefe((int) $z['versuche'] === 1 && $z['faellig_am'] > Aufmass_Datenbank::jetzt(), 'der nächste Versuch ist vorgemerkt');
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 0, 'vor der Zeit wird nicht erneut versucht');
$O150 = $drive->pfad($ABLAGE, $SPAETER);
faellig_jetzt($ID150);
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 1, 'ist der Ordner da und die Zeit um, wird abgelegt');
$liegt = $drive->dateien_in($O150);
pruefe(count($liegt) === 1 && $liegt[0]['name'] === 'EZS-150_Neukunde_GmbH_Aufmass.aufmass', 'die Datei liegt jetzt im Ordner', count($liegt));
$z = db($ID150);
pruefe($z['ordner_id'] === $O150 && $z['fehler'] === '' && (int) $z['versuche'] === 0 && $z['faellig_am'] === null, 'Fehler und Vormerkung sind gelöscht');

echo "\n== Aus der Grunddatei wird ein Aufmaß ==\n";
/* Das Werkzeug legt das Projekt unter der vorgegebenen Kennung an und gleicht ab. */
$projekt = $h0 = Aufmass_Grunddateien::holen($ID)['projekt'];
/* Bis hierher wurde die Datei schon mehrfach überschrieben (auf dem echten
   Server trifft auch „ezs-147“ dieselbe Grunddatei) - gezählt wird ab jetzt. */
$fassungen147 = $drive->z['dateien'][$DATEI]['fassungen'];
$projekt['bearbeiter'] = 'Anna Aufmaß';
$projekt['aufmassDatum'] = '2026-12-22';
$s = Aufmass_Projekte::speichern($ID, $projekt, 0, $anna);
pruefe(is_array($s) && $s['version'] === 1, 'das Aufmaß entsteht unter der Kennung der Grunddatei', ft($s));
Aufmass_Grunddateien::nach_speichern($ID);
$z = db($ID);
pruefe($z['vorlage_status'] === 'uebernommen' && $z['vorlage'] === null, 'die Grunddatei gilt als übernommen, ihre Vorlage ist geleert');
pruefe($z['faellig_am'] !== null, 'die Kopie ist vorgemerkt');
pruefe(count(Aufmass_Grunddateien::liste_offen()) === 2, 'aus der Liste der vorbereiteten Aufmaße ist sie verschwunden');
$h = Aufmass_Grunddateien::holen($ID);
pruefe($h['aufmass'] === 'da' && $h['projekt'] === null, 'ein zweites Gerät erfährt: Das Aufmaß gibt es schon');
pruefe($z['faellig_am'] > Aufmass_Datenbank::jetzt() && Aufmass_Grunddateien::abarbeiten(5, 5) === 0, 'frühestens zwanzig Sekunden nach der Grunddatei');
faellig_jetzt($ID);
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 1, 'die Kopie wird abgelegt');
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['id'] === $DATEI && $liegt[0]['fassungen'] === $fassungen147 + 1, 'in dieselbe Datei - es bleibt bei einer', count($liegt));
$d = inhalt($drive, $DATEI);
pruefe($d['datei']['art'] === 'stand' && $d['datei']['stand'] === 1 && $d['datei']['geaendertVon'] === 'Anna Aufmaß', 'jetzt gekennzeichnet als Stand 1 des Aufmaßes', $d['datei']);
pruefe($d['projekt']['bearbeiter'] === 'Anna Aufmaß' && $d['projekt']['id'] === $ID, 'mit dem Inhalt des Aufmaßes');
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-147', 'stammdaten' => array('kunde' => 'Überschreiber'), 'ordner' => $PFAD), $bernd);
pruefe(is_array($e) && $e['projektId'] === $ID && $e['neu'] === false && $e['aktualisiert'] === false && strpos($e['hinweis'], 'bereits ein Aufmaß') !== false, 'die Büro-Routine ändert danach nichts mehr', ft($e));
pruefe(Aufmass_Projekte::laden($ID)['daten']['kunde'] === 'Chirurgie im Garberscenter' && inhalt($drive, $DATEI)['projekt']['kunde'] === 'Chirurgie im Garberscenter', 'weder am Aufmaß noch an der Datei');

echo "\n== Kopie bei jedem Abgleich ==\n";
$projekt['tueren'] = array(array('id' => 't1', 'nummer' => '001', 'bezeichnung' => 'Haupteingang',
    'fotos' => array(array('id' => 'f1', 'dataUrl' => 'data:image/jpeg;base64,' . str_repeat('QUJD', 50)))));
$projekt['matrix'] = array('s1' => array('t1' => 1));
$s = Aufmass_Projekte::speichern($ID, $projekt, 1, $anna);
pruefe(is_array($s) && $s['version'] === 2, 'eine Änderung wird gespeichert', ft($s));
Aufmass_Grunddateien::nach_speichern($ID);
$z = db($ID);
pruefe($z['faellig_am'] > Aufmass_Datenbank::jetzt(), 'die nächste Kopie wartet den Mindestabstand ab');
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 0 && $drive->z['dateien'][$DATEI]['fassungen'] === $fassungen147 + 1, 'vorher wird nicht hochgeladen');
faellig_jetzt($ID);
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 1, 'danach schon');
$d = inhalt($drive, $DATEI);
pruefe($d['datei']['stand'] === 2 && count($d['projekt']['tueren']) === 1 && $d['projekt']['tueren'][0]['bezeichnung'] === 'Haupteingang', 'die Datei zeigt den neuen Stand mit der Tür');
pruefe(strpos($drive->z['dateien'][$DATEI]['inhalt'], 'data:image') === false && $d['projekt']['tueren'][0]['fotos'][0]['id'] === 'f1', 'Fotos stehen nur als Verweis drin, nicht als Bild');
pruefe($d['projekt']['matrix'] === array('s1' => array('t1' => 1)), 'der Schließplan ist dabei');
pruefe(strpos($d['hinweis'], 'überschrieben') !== false, 'der Hinweis sagt, dass die Datei überschrieben wird');
$st = Aufmass_Grunddateien::status($ID);
pruefe($st['verknuepft'] === true && $st['standVersion'] === 2 && $st['standAm'] !== '' && $st['fehler'] === '' && $st['datei']['link'] === 'https://drive.google.com/file/d/' . $DATEI . '/view', 'das Werkzeug bekommt den Stand der Ablage', $st);
pruefe(count($drive->dateien_in($ORDNER, true)) === 1, 'im Ordner liegt nach allem weiter genau eine Datei');
/* Mehrere Speicherungen in kurzer Folge ergeben einen einzigen Upload */
$vor = $drive->z['dateien'][$DATEI]['fassungen'];
for ($i = 2; $i <= 4; $i++) {
    $projekt['bemerkung'] = 'Änderung ' . $i;
    $s = Aufmass_Projekte::speichern($ID, $projekt, $i, $anna);
    Aufmass_Grunddateien::nach_speichern($ID);
}
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe($drive->z['dateien'][$DATEI]['fassungen'] === $vor + 1 && inhalt($drive, $DATEI)['datei']['stand'] === 5, 'drei Speicherungen kurz nacheinander ergeben einen Upload mit dem letzten Stand', $drive->z['dateien'][$DATEI]['fassungen'] - $vor);

echo "\n== Gleichzeitigkeit ==\n";
/* Während des Hochladens wird schon wieder gespeichert */
$projekt['bemerkung'] = 'während des Hochladens';
Aufmass_Projekte::speichern($ID, $projekt, 5, $anna);
Aufmass_Grunddateien::nach_speichern($ID);
faellig_jetzt($ID);
$einmal = false;
$WAEHREND = function ($methode, $weg) use (&$einmal, $ID, &$projekt, $anna) {
    if ($einmal || strpos($weg, '/upload/') !== 0) { return; }
    $einmal = true;
    $projekt['bemerkung'] = 'kam mitten im Hochladen';
    Aufmass_Projekte::speichern($ID, $projekt, 6, $anna);
    Aufmass_Grunddateien::nach_speichern($ID);
};
Aufmass_Grunddateien::abarbeiten(5, 5);
$WAEHREND = null;
$z = db($ID);
pruefe($einmal && $z['faellig_am'] !== null && $z['sperre_bis'] === null, 'kommt während des Hochladens ein neuer Stand, bleibt er vorgemerkt', $z['faellig_am']);
pruefe((int) $z['stand_version'] === 6, 'abgelegt wurde der Stand, der beim Lesen galt', $z['stand_version']);
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe(inhalt($drive, $DATEI)['datei']['stand'] === 7 && db($ID)['faellig_am'] === null, 'und wird im nächsten Durchgang nachgezogen');
/* Zwei Vorgänge zur selben Zeit */
db_setzen($ID, array('sperre_bis' => gmdate('Y-m-d H:i:s', time() + 60) . '.000000'));
faellig_jetzt($ID);
$vor = $drive->z['dateien'][$DATEI]['fassungen'];
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe(code($e) === 'drive_belegt' && $drive->z['dateien'][$DATEI]['fassungen'] === $vor, 'läuft schon ein Vorgang für dieses Aufmaß, startet kein zweiter');
db_setzen($ID, array('sperre_bis' => '2000-01-01 00:00:00.000000'));
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe($e === true && $drive->z['dateien'][$DATEI]['fassungen'] === $vor + 1, 'eine liegengebliebene Sperre läuft ab');

echo "\n== Störungen ==\n";
$stand_vor = $drive->z['dateien'][$DATEI]['inhalt'];
$drive->stoerung('#^PATCH /upload/#', 503);
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
$z = db($ID);
pruefe((int) $z['versuche'] === 1 && strpos($z['fehler'], 'antwortet gerade nicht') !== false && $z['faellig_am'] > Aufmass_Datenbank::jetzt(), 'ein Serverfehler bei Google wird vermerkt und später erneut versucht', $z['fehler']);
pruefe($drive->z['dateien'][$DATEI]['inhalt'] === $stand_vor, 'die Datei bleibt dabei, wie sie war');
pruefe(Aufmass_Grunddateien::status($ID)['fehler'] !== '', 'das Werkzeug sieht den Fehler');
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
$z = db($ID);
pruefe((int) $z['versuche'] === 0 && $z['fehler'] === '' && $z['faellig_am'] === null, 'beim nächsten Versuch klappt es, der Fehler ist weg');
/* Netz weg */
$drive->stoerung('#^PATCH /upload/#', 0);
faellig_jetzt($ID);
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe(code($e) === 'drive_netz' && db($ID)['faellig_am'] !== null, 'fehlt das Netz, wird ebenfalls später erneut versucht', ft($e));
/* Immer wieder Fehler: irgendwann ruht es */
$drive->stoerung('#^PATCH /upload/#', 500, 'backendError', 50);
for ($i = 0; $i < 20; $i++) { faellig_jetzt($ID); Aufmass_Grunddateien::eine_abarbeiten($ID); if (db($ID)['faellig_am'] === null) { break; } }
$z = db($ID);
pruefe($z['faellig_am'] === null && (int) $z['versuche'] === Aufmass_Grunddateien::VERSUCHE_MAX, 'nach zwölf Fehlversuchen in Folge ruht das Ablegen', $z['versuche']);
$drive->z['stoerungen'] = array();
$projekt['bemerkung'] = 'nach der Störung';
$s = Aufmass_Projekte::speichern($ID, $projekt, Aufmass_Projekte::laden($ID)['version'], $anna);
Aufmass_Grunddateien::nach_speichern($ID);
$z = db($ID);
pruefe($z['faellig_am'] !== null && (int) $z['versuche'] === 0, 'das nächste Speichern setzt es wieder in Gang');
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe(inhalt($drive, $DATEI)['projekt']['bemerkung'] === 'nach der Störung' && db($ID)['fehler'] === '', 'und der Stand kommt an');
/* Ein Fehler am Zugang hält nicht jede Zeile einzeln auf */
faellig_jetzt($ID); faellig_jetzt($ID150);
$drive->stoerung('#^(PATCH|GET|POST) /#', 0, '', 50);
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 1, 'ist Google gar nicht erreichbar, wird nach der ersten Zeile abgebrochen');
$drive->z['stoerungen'] = array();
/* Speicher voll */
$drive->stoerung('#^PATCH /upload/#', 403, 'storageQuotaExceeded');
faellig_jetzt($ID);
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe(code($e) === 'drive_voll', 'ein voller Speicher wird beim Namen genannt', ft($e));
/* Gebremst */
$drive->stoerung('#^PATCH /upload/#', 403, 'userRateLimitExceeded');
faellig_jetzt($ID);
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe(code($e) === 'drive_netz', 'eine Bremse von Google gilt als vorübergehend, nicht als fehlendes Recht', ft($e));
faellig_jetzt($ID); faellig_jetzt($ID150);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe(db($ID)['fehler'] === '' && db($ID150)['fehler'] === '', 'danach ist alles wieder im Lot');

echo "\n== Die Datei in Drive ist verschwunden ==\n";
unset($drive->z['dateien'][$DATEI]);
$projekt['bemerkung'] = 'Datei wurde gelöscht';
Aufmass_Projekte::speichern($ID, $projekt, Aufmass_Projekte::laden($ID)['version'], $anna);
Aufmass_Grunddateien::nach_speichern($ID);
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['id'] !== $DATEI && db($ID)['datei_id'] === $liegt[0]['id'], 'endgültig gelöscht: Es wird eine neue angelegt und gemerkt', count($liegt));
pruefe(inhalt($drive, $liegt[0]['id'])['projekt']['bemerkung'] === 'Datei wurde gelöscht' && $liegt[0]['name'] === 'EZS-147_Chirurgie_im_Garberscenter_Aufmass.aufmass', 'mit dem aktuellen Stand und demselben Namen');
$DATEI = $liegt[0]['id'];
/* Im Papierkorb */
$drive->z['dateien'][$DATEI]['trashed'] = true;
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['id'] !== $DATEI && db($ID)['datei_id'] === $liegt[0]['id'], 'im Papierkorb: Es wird ebenfalls eine neue angelegt', count($liegt));
$DATEI = $liegt[0]['id'];
/* Antwort ging verloren: Die Datei liegt in Drive, der Server weiß es nicht */
db_setzen($ID, array('datei_id' => ''));
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['id'] === $DATEI && db($ID)['datei_id'] === $DATEI, 'kennt der Server die Datei nicht mehr, findet er sie am Merkmal wieder statt eine zweite anzulegen', count($liegt));
/* Jemand hat die Datei umbenannt: Der Name bleibt */
$drive->z['dateien'][$DATEI]['name'] = 'Von_Hand_umbenannt.aufmass';
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe($drive->z['dateien'][$DATEI]['name'] === 'Von_Hand_umbenannt.aufmass' && db($ID)['datei_name'] === 'Von_Hand_umbenannt.aufmass', 'ein von Hand geänderter Dateiname wird nicht zurückgesetzt');
/* Der Ordner ist weg */
$drive->z['dateien'][$ORDNER]['trashed'] = true;
unset($drive->z['dateien'][$DATEI]);
faellig_jetzt($ID);
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe(code($e) === 'ordner_ungueltig' && strpos(db($ID)['fehler'], 'Papierkorb') !== false, 'liegt der Ordner im Papierkorb, wird das gemeldet und nichts angelegt', ft($e));
pruefe(count($drive->dateien_in($ORDNER)) === 0, 'im Papierkorb-Ordner entsteht keine Datei');
$drive->z['dateien'][$ORDNER]['trashed'] = false;
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1, 'ist der Ordner wieder da, liegt die Datei wieder drin');
$DATEI = $liegt[0]['id'];

echo "\n== Ein sehr umfangreiches Aufmaß ==\n";
$gross = $projekt;
$gross['tueren'] = array();
for ($i = 0; $i < 9000; $i++) { $gross['tueren'][] = array('id' => 't' . $i, 'nummer' => (string) $i, 'bezeichnung' => 'Tür ' . $i . ' ' . str_repeat('Beschreibung ', 40)); }
$s = Aufmass_Projekte::speichern($ID, $gross, Aufmass_Projekte::laden($ID)['version'], $anna);
pruefe(is_array($s), 'ein Aufmaß mit 9000 Türen wird gespeichert', ft($s));
Aufmass_Grunddateien::nach_speichern($ID);
faellig_jetzt($ID);
$vor_start = $drive->anfragen('#uploadType=resumable#');
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
pruefe($e === true, 'es wird abgelegt', ft($e));
pruefe(strlen($drive->z['dateien'][$DATEI]['inhalt']) > Aufmass_Drive::EINFACH_MAX, 'die Datei ist größer als die Grenze für das Hochladen in einem Stück', strlen($drive->z['dateien'][$DATEI]['inhalt']));
pruefe($drive->anfragen('#uploadType=resumable#') === $vor_start + 2, 'dafür in zwei Schritten');
pruefe(count(inhalt($drive, $DATEI)['projekt']['tueren']) === 9000 && count($drive->dateien_in($ORDNER)) === 1, 'vollständig und weiter in der einen Datei');
/* Große Datei im Papierkorb: Die Antwort nennt das nicht - es wird nachgesehen */
$drive->z['dateien'][$DATEI]['trashed'] = true;
faellig_jetzt($ID);
Aufmass_Grunddateien::eine_abarbeiten($ID);
$liegt = $drive->dateien_in($ORDNER);
pruefe(count($liegt) === 1 && $liegt[0]['id'] !== $DATEI && count(inhalt($drive, $liegt[0]['id'])['projekt']['tueren']) === 9000, 'liegt die große Datei im Papierkorb, wird das bemerkt und eine neue angelegt', count($liegt));
$DATEI = $liegt[0]['id'];
/* Google nennt für den zweiten Schritt eine fremde Adresse */
$drive->z['basis'] = 'https://boese.example';
$ADRESSEN = array();
faellig_jetzt($ID);
$e = Aufmass_Grunddateien::eine_abarbeiten($ID);
$fremde = array_filter($ADRESSEN, function ($a) { return strpos($a, 'boese.example') !== false; });
pruefe(code($e) === 'drive_fehler' && count($fremde) === 0, 'nennt die Antwort eine fremde Adresse für den Inhalt, geht dorthin nichts', ft($e));
$drive->z['basis'] = 'https://www.googleapis.com';
$s = Aufmass_Projekte::speichern($ID, $projekt, Aufmass_Projekte::laden($ID)['version'], $anna);
Aufmass_Grunddateien::nach_speichern($ID);
faellig_jetzt($ID);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe(db($ID)['fehler'] === '' && count(inhalt($drive, $DATEI)['projekt']['tueren']) === 1, 'danach wieder im normalen Betrieb');

echo "\n== Ein vorhandenes Aufmaß von Hand verknüpfen ==\n";
$hand = array('id' => 'prj-hand-1', 'name' => 'Altbau Hafenstraße', 'kunde' => 'Hafen & Söhne KG', 'objekt' => 'Altbau', 'anlagenNr' => 'EZS-088',
    'standorte' => array(), 'tueren' => array(), 'schliessungen' => array(), 'mitarbeiter' => array(), 'gruppen' => array(), 'matrix' => array());
Aufmass_Projekte::speichern('prj-hand-1', $hand, 0, $anna);
Aufmass_Grunddateien::nach_speichern('prj-hand-1');
pruefe(db('prj-hand-1') === null && Aufmass_Grunddateien::status('prj-hand-1')['verknuepft'] === false, 'ohne Verknüpfung wird nichts abgelegt und nichts vermerkt');
$O88 = $drive->pfad($ABLAGE, '04_Kunden/Hafen_und_Soehne/01_Projekte/EZS-088_Hafen_Altbau/01_Aufmass_Planung');
$v = Aufmass_Grunddateien::verknuepfen('prj-hand-1', 'https://drive.google.com/drive/u/0/folders/' . $O88, $anna);
pruefe(is_array($v) && $v['verknuepft'] === true && $v['ordner']['id'] === $O88 && $v['fehler'] === '', 'über den Link des Ordners verknüpft', ft($v));
$liegt = $drive->dateien_in($O88);
pruefe(count($liegt) === 1 && $liegt[0]['name'] === 'Hafen_Soehne_KG_Aufmass.aufmass', 'die Kopie liegt sofort im Ordner', count($liegt) ? $liegt[0]['name'] : 'keine');
pruefe(inhalt($drive, $liegt[0]['id'])['datei']['art'] === 'stand' && inhalt($drive, $liegt[0]['id'])['projekt']['kunde'] === 'Hafen & Söhne KG', 'mit dem Stand des Aufmaßes');
$D88 = $liegt[0]['id'];
$v = Aufmass_Grunddateien::verknuepfen('prj-hand-1', $O88, $anna);
pruefe(is_array($v) && count($drive->dateien_in($O88)) === 1 && db('prj-hand-1')['datei_id'] === $D88, 'derselbe Ordner noch einmal: keine zweite Datei');
pruefe(code(Aufmass_Grunddateien::verknuepfen('prj-hand-1', $O88, $bernd)) === 'nicht_zustaendig', 'wer nicht zuständig ist, darf nicht verknüpfen');
pruefe(is_array(Aufmass_Grunddateien::verknuepfen('prj-hand-1', $O88, $chefin)), 'die Verwaltung darf');
pruefe(code(Aufmass_Grunddateien::verknuepfen('prj-gibtesnicht', $O88, $anna)) === 'unbekannt', 'ein Aufmaß, das der Server nicht kennt, lässt sich nicht verknüpfen');
pruefe(code(Aufmass_Grunddateien::verknuepfen('prj-hand-1', '', $anna)) === 'ordner_ungueltig', 'ohne Angabe abgewiesen');
pruefe(code(Aufmass_Grunddateien::verknuepfen('prj-hand-1', 'https://drive.google.com/drive/folders/' . $fremder_ordner, $anna)) === 'ordner_fremd', 'ein Ordner außerhalb der Ablage wird abgewiesen');
pruefe(db('prj-hand-1')['ordner_id'] === $O88, 'die bestehende Verknüpfung bleibt dabei unberührt');
/* Anderer Ordner */
$O88b = $drive->pfad($ABLAGE, '04_Kunden/Hafen_und_Soehne/01_Projekte/EZS-088_Hafen_Altbau/09_Sonstiges');
$v = Aufmass_Grunddateien::verknuepfen('prj-hand-1', $O88b, $anna);
pruefe(is_array($v) && $v['ordner']['id'] === $O88b && count($drive->dateien_in($O88b)) === 1 && count($drive->dateien_in($O88)) === 1, 'ein anderer Ordner: dort entsteht eine neue Datei, die alte bleibt liegen', ft($v));
/* Jetzt ablegen */
$hand['bemerkung'] = 'jetzt ablegen';
Aufmass_Projekte::speichern('prj-hand-1', $hand, 1, $anna);
Aufmass_Grunddateien::nach_speichern('prj-hand-1');
$j = Aufmass_Grunddateien::jetzt_ablegen('prj-hand-1', $anna);
$neu88 = $drive->dateien_in($O88b);
pruefe(is_array($j) && $j['standVersion'] === 2 && inhalt($drive, $neu88[0]['id'])['projekt']['bemerkung'] === 'jetzt ablegen', '„Jetzt ablegen“ wartet den Mindestabstand nicht ab', ft($j));
pruefe(code(Aufmass_Grunddateien::jetzt_ablegen('prj-hand-1', $bernd)) === 'nicht_zustaendig', 'auch das nur für Zuständige');
/* Lösen */
$l = Aufmass_Grunddateien::loesen('prj-hand-1', $anna);
pruefe(is_array($l) && $l['verknuepft'] === false && db('prj-hand-1') === null, 'die Verknüpfung lässt sich lösen');
pruefe(count($drive->dateien_in($O88b)) === 1, 'die Datei in Drive bleibt dabei liegen');
$hand['bemerkung'] = 'nach dem Lösen';
Aufmass_Projekte::speichern('prj-hand-1', $hand, 2, $anna);
Aufmass_Grunddateien::nach_speichern('prj-hand-1');
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe(inhalt($drive, $neu88[0]['id'])['projekt']['bemerkung'] === 'jetzt ablegen', 'danach wird nichts mehr abgelegt');
pruefe(code(Aufmass_Grunddateien::jetzt_ablegen('prj-hand-1', $anna)) === 'nicht_verknuepft', '„Jetzt ablegen“ ohne Verknüpfung sagt, woran es liegt');
/* Wieder in den ersten Ordner: Die Datei dort wird wiedergefunden */
$v = Aufmass_Grunddateien::verknuepfen('prj-hand-1', $O88, $anna);
pruefe(count($drive->dateien_in($O88)) === 1 && db('prj-hand-1')['datei_id'] === $D88 && inhalt($drive, $D88)['projekt']['bemerkung'] === 'nach dem Lösen', 'erneut mit dem ersten Ordner verknüpft: Die dortige Datei wird weiterverwendet');

echo "\n== Die Büro-Routine trifft auf ein Aufmaß, das es schon gibt ==\n";
Aufmass_Grunddateien::loesen('prj-hand-1', $anna);
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-088', 'stammdaten' => array('kunde' => 'Hafen & Söhne KG')), $chefin);
pruefe(is_array($e) && $e['projektId'] === 'prj-hand-1' && $e['neu'] === false && strpos($e['hinweis'], 'bereits') !== false && count(Aufmass_Grunddateien::liste_offen()) === 2, 'trägt ein Aufmaß die Projektnummer schon als Anlagen-Nr., entsteht keine Grunddatei', ft($e));
pruefe(db('prj-hand-1') === null, 'ohne Ordner wird auch nichts verknüpft');
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'ezs-088', 'stammdaten' => array('kunde' => 'Hafen & Söhne KG'), 'ordner' => 'https://drive.google.com/drive/folders/' . $O88), $chefin);
pruefe(is_array($e) && $e['projektId'] === 'prj-hand-1' && is_array($e['ordner']) && $e['ordner']['id'] === $O88 && strpos($e['hinweis'], 'legt seine Kopie') !== false, 'mit Ordner bekommt das vorhandene Aufmaß dort seine Kopie', ft($e));
pruefe(db('prj-hand-1')['vorlage_status'] === '' && db('prj-hand-1')['datei_id'] === $D88, 'ohne dass daraus eine Grunddatei würde');
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-088', 'stammdaten' => array('kunde' => 'X'), 'ordner' => $O88b), $chefin);
pruefe(db('prj-hand-1')['ordner_id'] === $O88, 'eine bestehende Verknüpfung ändert die Routine nicht');
Aufmass_Grunddateien::loesen('prj-hand-1', $anna);
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-088', 'stammdaten' => array('kunde' => 'X'), 'ordner' => $O88), $bernd);
pruefe(is_array($e) && db('prj-hand-1') === null, 'wer für das Aufmaß nicht zuständig ist, verknüpft es auch auf diesem Weg nicht', ft($e));

echo "\n== Verwerfen ==\n";
$v = Aufmass_Grunddateien::verwerfen($ID150, $anna);
pruefe(is_array($v) && $v['ok'] === true && $v['dateiEntfernt'] === false, 'eine offene Grunddatei lässt sich verwerfen', ft($v));
pruefe(count($drive->dateien_in($O150)) === 1, 'als Mitbearbeiter kann der Server die Datei nicht wegwerfen - sie bleibt liegen');
pruefe(count(Aufmass_Grunddateien::liste_offen()) === 1, 'aus der Liste ist sie verschwunden');
pruefe(is_array(Aufmass_Grunddateien::verwerfen($ID150, $anna)), 'zweimal verwerfen schadet nicht');
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-150', 'stammdaten' => array('kunde' => 'Neukunde GmbH'), 'ordner' => $SPAETER), $anna);
pruefe(is_array($e) && $e['status'] === 'verworfen' && $e['neu'] === false && strpos($e['hinweis'], 'verworfen') !== false && count(Aufmass_Grunddateien::liste_offen()) === 1, 'die Routine legt sie nicht von selbst wieder an', ft($e));
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-150', 'stammdaten' => array('kunde' => 'Neukunde GmbH'), 'ordner' => $SPAETER, 'erneut' => true), $anna);
pruefe(is_array($e) && $e['status'] === 'offen' && $e['projektId'] === $ID150 && count(Aufmass_Grunddateien::liste_offen()) === 2 && count($drive->dateien_in($O150)) === 1, 'ausdrücklich erneut: wieder offen, dieselbe Kennung, dieselbe Datei', ft($e));
$drive->z['rolle'] = 'fileOrganizer';
$v = Aufmass_Grunddateien::verwerfen($ID150, $anna);
pruefe($v['dateiEntfernt'] === true && count($drive->dateien_in($O150)) === 0, 'als Inhaltsmanager legt der Server die Datei in den Papierkorb');
$drive->z['rolle'] = 'writer';
pruefe(code(Aufmass_Grunddateien::verwerfen($ID, $anna)) === 'uebernommen', 'ein übernommenes Aufmaß lässt sich nicht verwerfen');
pruefe(code(Aufmass_Grunddateien::verwerfen('prj-hand-1', $anna)) === 'unbekannt' && code(Aufmass_Grunddateien::verwerfen('prj-nix', $anna)) === 'unbekannt', 'was keine Grunddatei ist, auch nicht');
pruefe(Aufmass_Projekte::laden($ID) !== null && Aufmass_Projekte::laden('prj-hand-1') !== null, 'Aufmaße bleiben davon unberührt');
/* Verworfen, aber ein Gerät öffnet die Datei aus Drive trotzdem */
$aus_datei = array('id' => $ID150, 'kunde' => 'Neukunde GmbH', 'anlagenNr' => 'EZS-150', 'tueren' => array(), 'matrix' => array());
Aufmass_Projekte::speichern($ID150, $aus_datei, 0, $bernd);
Aufmass_Grunddateien::nach_speichern($ID150);
pruefe(db($ID150)['vorlage_status'] === 'uebernommen', 'wird eine verworfene Grunddatei doch geöffnet und abgeglichen, gilt sie als übernommen');
faellig_jetzt($ID150);
Aufmass_Grunddateien::abarbeiten(5, 5);
pruefe(count($drive->dateien_in($O150)) === 1, 'und bekommt ihre Kopie im Ordner');

echo "\n== Was ist zu einer Projektnummer schon bekannt? ==\n";
$vor_abfrage = array(count(Aufmass_Grunddateien::liste_offen()), count($drive->z['protokoll']));
$n = Aufmass_Grunddateien::nach_kennung('EZS-147');
pruefe(is_array($n) && $n['bekannt'] === true && $n['projektId'] === $ID && $n['status'] === 'uebernommen' && $n['aufmass'] === 'da' && $n['verknuepft'] === true && is_array($n['datei']),
    'ein übernommenes Projekt: Aufmaß da, Kopie in Drive', ft($n));
$n = Aufmass_Grunddateien::nach_kennung('EZS-088');
pruefe(is_array($n) && $n['bekannt'] === true && $n['projektId'] === 'prj-hand-1' && $n['status'] === 'uebernommen' && $n['verknuepft'] === false && $n['mehrere'] === false && $n['ordner'] === null,
    'ein von Hand angelegtes Aufmaß wird an seiner Anlagen-Nr. erkannt - noch ohne Ordner', ft($n));
$n = Aufmass_Grunddateien::nach_kennung('EZS-777');
pruefe(is_array($n) && $n['bekannt'] === false && $n['kennung'] === 'EZS-777' && !isset($n['projektId']), 'eine unbekannte Projektnummer', ft($n));
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-778', 'stammdaten' => array('kunde' => 'Abfrage GmbH')), $anna);
$n = Aufmass_Grunddateien::nach_kennung('EZS-778');
pruefe(is_array($n) && $n['bekannt'] === true && $n['status'] === 'offen' && $n['aufmass'] === '' && $n['projektId'] === $e['projektId'] && $n['verknuepft'] === false, 'eine offene Grunddatei', ft($n));
Aufmass_Grunddateien::verwerfen($e['projektId'], $anna);
$n = Aufmass_Grunddateien::nach_kennung('EZS-778');
pruefe(is_array($n) && $n['status'] === 'verworfen' && $n['bekannt'] === true, 'eine verworfene Grunddatei', ft($n));
pruefe(code(Aufmass_Grunddateien::nach_kennung('')) === 'kennung_ungueltig' && code(Aufmass_Grunddateien::nach_kennung("x'; DROP TABLE")) === 'kennung_ungueltig'
    && code(Aufmass_Grunddateien::nach_kennung(array('a'))) === 'kennung_ungueltig' && code(Aufmass_Grunddateien::nach_kennung(null)) === 'kennung_ungueltig',
    'leere und unbrauchbare Projektnummern werden abgewiesen');
pruefe($vor_abfrage === array(count(Aufmass_Grunddateien::liste_offen()), count($drive->z['protokoll'])), 'die Abfrage ändert nichts und fragt Google nicht');

echo "\n== Ohne Projektnummer ==\n";
$a = Aufmass_Grunddateien::anlegen(array('stammdaten' => array('kunde' => 'Ohne Nummer')), $anna);
$b = Aufmass_Grunddateien::anlegen(array('stammdaten' => array('kunde' => 'Ohne Nummer')), $anna);
pruefe(is_array($a) && is_array($b) && $a['projektId'] !== $b['projektId'] && $a['neu'] && $b['neu'], 'ohne Projektnummer entsteht jedes Mal eine eigene Grunddatei');
pruefe(!isset(Aufmass_Grunddateien::holen($a['projektId'])['projekt']['anlagenNr']), 'und keine Anlagen-Nr.');
Aufmass_Grunddateien::verwerfen($a['projektId'], $anna); Aufmass_Grunddateien::verwerfen($b['projektId'], $anna);

echo "\n== Löschen eines Aufmaßes ==\n";
$del = Aufmass_Projekte::loeschen($ID150, $bernd, 1);
pruefe(!is_wp_error($del), 'das Aufmaß wird gelöscht', ft($del));
$vor = $drive->dateien_in($O150)[0];
faellig_jetzt($ID150);
$e = Aufmass_Grunddateien::eine_abarbeiten($ID150);
pruefe($e === true && $drive->dateien_in($O150)[0]['fassungen'] === $vor['fassungen'], 'ein gelöschtes Aufmaß überschreibt seine Datei nicht mehr');
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-150', 'stammdaten' => array('kunde' => 'Neukunde GmbH')), $anna);
pruefe(strpos($e['hinweis'], 'Papierkorb') !== false && $e['neu'] === false, 'die Routine erfährt, dass es im Papierkorb liegt, und legt nichts neu an', $e['hinweis']);
$h = Aufmass_Grunddateien::holen($ID150);
pruefe($h['aufmass'] === 'geloescht' && $h['projekt'] === null, 'ein Gerät, das die alte Datei öffnet, erfährt es ebenfalls');
global $wpdb;
$wpdb->query("UPDATE wp_aufmass_projekte SET geloescht_am = '2000-01-01 00:00:00.000000' WHERE id = '$ID150'");
Aufmass_Projekte::papierkorb_leeren();
pruefe(Aufmass_Projekte::laden($ID150) === null, 'der Papierkorb wird geleert');
$z = db($ID150);
pruefe($z !== null && $z['vorlage_status'] === 'verworfen' && $z['ordner_id'] === '' && $z['datei_id'] === '', 'von der Verknüpfung bleibt nur der Vermerk „verworfen“');
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-150', 'stammdaten' => array('kunde' => 'Neukunde GmbH')), $anna);
pruefe($e['status'] === 'verworfen' && $e['neu'] === false, 'die Routine legt das bewusst gelöschte Aufmaß nicht wieder an', ft($e));
Aufmass_Projekte::loeschen('prj-hand-1', $anna, Aufmass_Projekte::laden('prj-hand-1')['version']);
Aufmass_Grunddateien::verknuepfen('prj-hand-1', $O88, $chefin);
$wpdb->query("UPDATE wp_aufmass_projekte SET geloescht_am = '2000-01-01 00:00:00.000000' WHERE id = 'prj-hand-1'");
Aufmass_Projekte::papierkorb_leeren();
pruefe(db('prj-hand-1') === null, 'ohne Projektnummer verschwindet die Verknüpfung mit dem Aufmaß ganz');

echo "\n== Drive ist nicht eingerichtet ==\n";
$schluessel = get_option('aufmass_drive_schluessel');
Aufmass_Drive::schluessel_setzen('');
pruefe(Aufmass_Drive::eingerichtet() === false && get_option('aufmass_drive_schluessel', '') === '', 'der Schlüssel lässt sich entfernen');
$vor = count($drive->z['protokoll']);
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-300', 'stammdaten' => array('kunde' => 'Ohne Drive'), 'ordner' => $PFAD), $anna);
pruefe(is_array($e) && $e['neu'] === true && $e['datei'] === null && strpos($e['hinweis'], 'nicht eingerichtet') !== false, 'Grunddateien entstehen trotzdem - nur im Werkzeug', ft($e));
pruefe(code(Aufmass_Grunddateien::verknuepfen($ID, $ORDNER, $anna)) === 'drive_nicht_eingerichtet', 'Verknüpfen sagt, dass Drive fehlt');
pruefe(code(Aufmass_Grunddateien::jetzt_ablegen($ID, $anna)) === 'drive_nicht_eingerichtet', '„Jetzt ablegen“ ebenso');
Aufmass_Projekte::speichern($ID, $projekt, Aufmass_Projekte::laden($ID)['version'], $anna);
Aufmass_Grunddateien::nach_speichern($ID);
pruefe(Aufmass_Grunddateien::abarbeiten(5, 5) === 0 && count($drive->z['protokoll']) === $vor, 'der Abgleich läuft weiter, an Google geht nichts');
pruefe(Aufmass_Grunddateien::status($ID)['eingerichtet'] === false, 'das Werkzeug erfährt, dass Drive fehlt');
update_option('aufmass_drive_schluessel', $schluessel);
pruefe(Aufmass_Grunddateien::alle_neu_ansetzen() >= 1, 'nach dem Einrichten wird Liegengebliebenes neu angesetzt');
Aufmass_Grunddateien::abarbeiten(20, 10);
$z = db(Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-300', 'stammdaten' => array('kunde' => 'Ohne Drive'), 'ordner' => $PFAD), $anna)['projektId']);
pruefe($z['datei_id'] !== '' && $z['fehler'] === '', 'und die Grunddatei von vorhin liegt jetzt in Drive', $z['fehler']);
pruefe(count($drive->dateien_in($ORDNER)) === 2, 'im Ordner liegen nun zwei Dateien - für zwei verschiedene Aufmaße');

echo "\n== Übersicht für die Einstellungsseite ==\n";
$u = Aufmass_Grunddateien::uebersicht();
pruefe($u['verknuepft'] >= 2 && $u['offen'] >= 1 && is_array($u['fehler']), 'Zahlen und Fehlerliste', $u);

echo "\n== Der Nachlauf nach einer Antwort ==\n";
Aufmass_Projekte::speichern($ID, $projekt, Aufmass_Projekte::laden($ID)['version'], $anna);
Aufmass_Grunddateien::nach_speichern($ID);
faellig_jetzt($ID);
$soll = Aufmass_Projekte::laden($ID)['version'];
pruefe(inhalt($drive, db($ID)['datei_id'])['datei']['stand'] < $soll, 'vor dem Nachlauf liegt in Drive noch der ältere Stand');
Aufmass_Grunddateien::nachlauf();
pruefe(inhalt($drive, db($ID)['datei_id'])['datei']['stand'] === $soll, 'der Nachlauf legt ab, was fällig ist');
$vor = count($drive->z['protokoll']);
Aufmass_Grunddateien::nachlauf();
pruefe(count($drive->z['protokoll']) === $vor, 'ist nichts fällig, fragt er Google gar nicht erst');

echo "\n== Während des Ablegens wird das Aufmaß umgehängt ==\n";
/* Der laufende Vorgang kennt noch den alten Ordner. Was er am Ende in die
   Zeile schreibt, darf die neue Verknüpfung nicht überschreiben. */
$UM_A = $drive->pfad($ABLAGE, '04_Kunden/Umzug_GmbH/01_Projekte/EZS-300_Alt/01_Aufmass_Planung');
$UM_B = $drive->pfad($ABLAGE, '04_Kunden/Umzug_GmbH/01_Projekte/EZS-300_Neu/01_Aufmass_Planung');
$um = array('id' => 'prj-umzug', 'kunde' => 'Umzug GmbH', 'tueren' => array(), 'matrix' => array());
Aufmass_Projekte::speichern('prj-umzug', $um, 0, $anna);
$v = Aufmass_Grunddateien::verknuepfen('prj-umzug', $UM_A, $anna);
pruefe(is_array($v) && count($drive->dateien_in($UM_A)) === 1, 'das Aufmaß liegt im ersten Ordner', ft($v));
$um['bemerkung'] = 'neuer Stand';
Aufmass_Projekte::speichern('prj-umzug', $um, 1, $anna);
Aufmass_Grunddateien::nach_speichern('prj-umzug');
faellig_jetzt('prj-umzug');
$einmal = false;
$WAEHREND = function ($methode, $weg) use (&$einmal, $anna, $UM_B) {
    if ($einmal || strpos($weg, '/upload/') !== 0) { return; }
    $einmal = true;
    Aufmass_Grunddateien::verknuepfen('prj-umzug', $UM_B, $anna);
};
Aufmass_Grunddateien::abarbeiten(5, 5);
$WAEHREND = null;
$z = db('prj-umzug');
pruefe($einmal && $z['ordner_id'] === $UM_B && $z['datei_id'] === '', 'die neue Verknüpfung bleibt stehen - ohne die Datei aus dem alten Ordner', json_encode(array($z['ordner_id'], $z['datei_id'])));
pruefe($z['faellig_am'] !== null && $z['sperre_bis'] === null, 'die Kopie für den neuen Ordner ist vorgemerkt, die Sperre ist frei');
faellig_jetzt('prj-umzug');
Aufmass_Grunddateien::abarbeiten(5, 5);
$z = db('prj-umzug');
$neu_dort = $drive->dateien_in($UM_B);
pruefe(count($neu_dort) === 1 && $z['datei_id'] === $neu_dort[0]['id'] && inhalt($drive, $z['datei_id'])['projekt']['bemerkung'] === 'neuer Stand',
    'der nächste Lauf legt den Stand im neuen Ordner ab', count($neu_dort));
/* Gelöst während des Ablegens */
$um['bemerkung'] = 'noch ein Stand';
Aufmass_Projekte::speichern('prj-umzug', $um, 2, $anna);
Aufmass_Grunddateien::nach_speichern('prj-umzug');
faellig_jetzt('prj-umzug');
$einmal = false;
$WAEHREND = function ($methode, $weg) use (&$einmal, $anna) {
    if ($einmal || strpos($weg, '/upload/') !== 0) { return; }
    $einmal = true;
    Aufmass_Grunddateien::loesen('prj-umzug', $anna);
};
Aufmass_Grunddateien::abarbeiten(5, 5);
$WAEHREND = null;
pruefe($einmal && db('prj-umzug') === null, 'wird währenddessen gelöst, entsteht die Verknüpfung nicht von selbst wieder', json_encode(db('prj-umzug')));

echo "\n== Ein neuer Stand geht nicht verloren ==\n";
/* Auftrag und Fälligkeit entstehen in einem Schritt - auch wenn die Zeile
   gerade keine Fälligkeit trägt. */
$v = Aufmass_Grunddateien::verknuepfen('prj-umzug', $UM_B, $anna);
$z0 = db('prj-umzug');
pruefe($z0['faellig_am'] === null, 'nach dem Ablegen ist nichts vorgemerkt');
Aufmass_Grunddateien::nach_speichern('prj-umzug');
$z = db('prj-umzug');
pruefe((int) $z['auftrag'] === (int) $z0['auftrag'] + 1 && $z['faellig_am'] !== null, 'ein Speichern zählt den Auftrag hoch und merkt die Kopie vor');
Aufmass_Grunddateien::nach_speichern('prj-umzug');
$z2 = db('prj-umzug');
pruefe((int) $z2['auftrag'] === (int) $z['auftrag'] + 1 && $z2['faellig_am'] === $z['faellig_am'], 'ein zweites zählt weiter und lässt die Fälligkeit stehen');
db_setzen('prj-umzug', array('versuche' => Aufmass_Grunddateien::VERSUCHE_MAX, 'faellig_am' => null));
Aufmass_Grunddateien::nach_speichern('prj-umzug');
$z = db('prj-umzug');
pruefe((int) $z['versuche'] === 0 && $z['faellig_am'] !== null, 'ruhte das Ablegen nach zu vielen Fehlversuchen, fängt es neu an');
Aufmass_Grunddateien::loesen('prj-umzug', $anna);

echo "\n== Dateinamen werden an Zeichengrenzen gekürzt ==\n";
$lang = Aufmass_Drive::dateiname('x' . str_repeat('ä', 100));
pruefe(mb_check_encoding($lang, 'UTF-8') && strlen($lang) <= 180 && substr($lang, -8) === '.aufmass' && json_encode($lang) !== false,
    'ein langer Name mit Umlauten bleibt gültiger Text', strlen($lang));
$lang = Aufmass_Drive::dateiname(str_repeat('€', 90) . '.aufmass');
pruefe(mb_check_encoding($lang, 'UTF-8') && strlen($lang) <= 180 && substr($lang, -8) === '.aufmass', 'auch mit Zeichen aus drei Bytes', strlen($lang));

echo "\n== Grenzen für neue Grunddateien ==\n";
$flut = test_benutzer('g-flut', 'F. Flut');
$angenommen = 0; $letzter = null;
for ($i = 0; $i < Aufmass_Grunddateien::NEU_JE_STUNDE + 5; $i++) {
    $letzter = Aufmass_Grunddateien::anlegen(array('stammdaten' => array('kunde' => 'Flut ' . $i)), $flut);
    if (is_array($letzter)) { $angenommen++; }
}
pruefe($angenommen === Aufmass_Grunddateien::NEU_JE_STUNDE && code($letzter) === 'zu_viele',
    'je Person und Stunde nimmt der Server nur eine begrenzte Zahl neuer Grunddateien an', $angenommen);
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-200', 'stammdaten' => array('kunde' => 'Muster GmbH', 'ort' => 'Lüneburg')), $flut);
pruefe(is_array($e) && $e['neu'] === false, 'eine vorhandene Grunddatei lässt sich trotzdem auf den neuen Stand bringen', ft($e));
$e = Aufmass_Grunddateien::anlegen(array('stammdaten' => array('kunde' => 'eine andere Person')), $bernd);
pruefe(is_array($e) && $e['neu'] === true, 'andere Personen sind davon nicht betroffen', ft($e));
$liste = Aufmass_Grunddateien::liste_offen();
$mit = array(); $erste_ohne = -1;
foreach ($liste as $n => $g) { if ($g['kennung'] !== '') { $mit[] = $n; } elseif ($erste_ohne < 0) { $erste_ohne = $n; } }
pruefe(count($mit) >= 1 && $erste_ohne > max($mit), 'in der Liste der Geräte stehen die Grunddateien mit Projektnummer vorn', json_encode(array($mit, $erste_ohne)));
/* Die Obergrenze insgesamt */
$jetzt = Aufmass_Datenbank::jetzt();
$offen = (int) $wpdb->get_var("SELECT COUNT(*) FROM wp_aufmass_drive WHERE vorlage_status = 'offen'");
for ($i = $offen; $i < Aufmass_Grunddateien::OFFEN_MAX; $i++) {
    $wpdb->insert('wp_aufmass_drive', array('projekt_id' => 'prj-voll-' . $i, 'kennung' => '', 'vorlage' => '{"kunde":"voll"}', 'vorlage_status' => 'offen',
        'ordner_id' => '', 'ordner_name' => '', 'ordner_pfad' => '', 'datei_id' => '', 'datei_name' => '', 'stand_version' => 0, 'auftrag' => 1,
        'versuche' => 0, 'fehler' => '', 'angelegt_am' => $jetzt, 'angelegt_von' => 'g-flut', 'geaendert_am' => $jetzt));
}
$e = Aufmass_Grunddateien::anlegen(array('kennung' => 'EZS-999', 'stammdaten' => array('kunde' => 'einer zu viel')), $chefin);
pruefe(code($e) === 'zu_viele_offen', 'sind zu viele offen, wird keine weitere angenommen - mit klarer Meldung', ft($e));
$liste = Aufmass_Grunddateien::liste_offen();
$kennungen = array();
foreach ($liste as $g) { if ($g['kennung'] !== '') { $kennungen[] = $g['kennung']; } }
pruefe(count($liste) === Aufmass_Grunddateien::LISTE_MAX && in_array('EZS-200', $kennungen, true),
    'die echten Grunddateien bleiben für die Geräte sichtbar', count($liste));
$wpdb->query("DELETE FROM wp_aufmass_drive WHERE angelegt_von = 'g-flut'");

echo "\n== Nichts Geheimes nach außen ==\n";
$alles = json_encode(array(Aufmass_Grunddateien::status($ID), Aufmass_Grunddateien::liste_offen(), Aufmass_Grunddateien::holen($ID), Aufmass_Grunddateien::uebersicht()));
pruefe(strpos($alles, 'PRIVATE') === false && strpos($alles, 'ya29.') === false && strpos($alles, $KONTO) === false, 'in keiner Auskunft steht Schlüssel, Zugang oder Kontoadresse');
$alle_dateien = '';
foreach ($drive->z['dateien'] as $d) { $alle_dateien .= $d['inhalt']; }
pruefe(strpos($alle_dateien, 'PRIVATE') === false && strpos($alle_dateien, 'ya29.') === false, 'und in keiner abgelegten Datei');

echo "\n" . ($fehler ? "FEHLGESCHLAGEN: $fehler" : 'Alle bestanden') . " ($ok ok, $fehler Fehler)\n";
exit($fehler ? 1 : 0);
