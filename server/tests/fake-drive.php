<?php
/**
 * fake-drive.php — Die Google-Drive-Attrappe als kleiner Server.
 *
 * Für Prüfläufe, die den ganzen Weg gehen: Werkzeug → Abgleich-Server →
 * „Google Drive“. Der Zustand (Ablagen, Ordner, Dateien samt Inhalt,
 * alle Anfragen) liegt in der Datei aus AUFMASS_TEST_DRIVE_DATEI; der
 * Prüflauf legt sie an und liest darin nach.
 *
 * Start:  AUFMASS_TEST_DRIVE_DATEI=/tmp/drive.json php -S 127.0.0.1:8191 server/tests/fake-drive.php
 */
require_once __DIR__ . '/drive-attrappe.php';
$datei = getenv('AUFMASS_TEST_DRIVE_DATEI');
if (!$datei) { http_response_code(500); echo 'AUFMASS_TEST_DRIVE_DATEI fehlt'; exit; }
$sperre = fopen($datei . '.sperre', 'c');
flock($sperre, LOCK_EX);
$drive = new Drive_Attrappe($datei);
$drive->z['basis'] = 'http://' . $_SERVER['HTTP_HOST'];
$kopf = array();
foreach ($_SERVER as $k => $w) {
    if (strpos($k, 'HTTP_') === 0) { $kopf[str_replace('_', '-', strtolower(substr($k, 5)))] = $w; }
}
if (isset($_SERVER['CONTENT_TYPE'])) { $kopf['content-type'] = $_SERVER['CONTENT_TYPE']; }
list($status, $antwortkopf, $koerper) = $drive->anfrage($_SERVER['REQUEST_METHOD'], $_SERVER['REQUEST_URI'], $kopf, file_get_contents('php://input'));
$drive->sichern();
flock($sperre, LOCK_UN);
if ($status === 0) { http_response_code(503); echo ''; exit; }
http_response_code($status);
foreach ($antwortkopf as $k => $w) { header($k . ': ' . $w); }
echo $koerper;
