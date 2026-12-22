<?php
/**
 * rest.php — Die Schnittstelle, mit der das Werkzeug spricht.
 *
 * Alles unter /wp-json/aufmass/v1/. Jeder Aufruf prüft die Sitzung selbst;
 * es gibt keinen Weg, der ohne Anmeldung an Daten kommt.
 *
 * Schutz vor untergeschobenen Anfragen: Das Sitzungscookie ist auf
 * SameSite=Strict gesetzt und wird deshalb von fremden Seiten gar nicht
 * erst mitgeschickt. Zusätzlich verlangt jede schreibende Anfrage ein
 * eigenes Kopffeld - das kann eine fremde Seite ohne Zustimmung unseres
 * Servers nicht setzen.
 */

if (!defined('ABSPATH')) { exit; }

class Aufmass_Rest {

    const RAUM = 'aufmass/v1';
    const KOPFFELD = 'X-Aufmass-Abgleich';

    public static function starten() {
        register_rest_route(self::RAUM, '/start', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'start'),
            'permission_callback' => '__return_true'
        ));
        register_rest_route(self::RAUM, '/anmelden', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'anmelden'),
            'permission_callback' => array(__CLASS__, 'schreibschutz')
        ));
        register_rest_route(self::RAUM, '/abmelden', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'abmelden'),
            'permission_callback' => array(__CLASS__, 'schreibschutz')
        ));
        register_rest_route(self::RAUM, '/ich', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'ich'),
            'permission_callback' => array(__CLASS__, 'angemeldet')
        ));
        register_rest_route(self::RAUM, '/benutzer', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'benutzer'),
            'permission_callback' => array(__CLASS__, 'angemeldet')
        ));
        register_rest_route(self::RAUM, '/projekte', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'liste'),
            'permission_callback' => array(__CLASS__, 'angemeldet')
        ));
        register_rest_route(self::RAUM, '/projekte/(?P<id>[A-Za-z0-9_-]{1,64})', array(
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'laden'),
                  'permission_callback' => array(__CLASS__, 'angemeldet')),
            array('methods' => 'PUT', 'callback' => array(__CLASS__, 'speichern'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')),
            array('methods' => 'DELETE', 'callback' => array(__CLASS__, 'loeschen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend'))
        ));
        register_rest_route(self::RAUM, '/projekte/(?P<id>[A-Za-z0-9_-]{1,64})/zustaendige', array(
            'methods' => 'PUT', 'callback' => array(__CLASS__, 'zustaendige'),
            'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')
        ));
        register_rest_route(self::RAUM, '/projekte/(?P<id>[A-Za-z0-9_-]{1,64})/fotos', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'fotoliste'),
            'permission_callback' => array(__CLASS__, 'angemeldet')
        ));
        /* Aufmaß-Dateien in Google Drive (siehe grunddateien.php): die Kopie
           eines Aufmaßes in seinem Projektordner … */
        register_rest_route(self::RAUM, '/projekte/(?P<id>[A-Za-z0-9_-]{1,64})/drive', array(
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'drive_stand'),
                  'permission_callback' => array(__CLASS__, 'angemeldet')),
            array('methods' => 'PUT', 'callback' => array(__CLASS__, 'drive_verknuepfen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')),
            array('methods' => 'POST', 'callback' => array(__CLASS__, 'drive_ablegen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')),
            array('methods' => 'DELETE', 'callback' => array(__CLASS__, 'drive_loesen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend'))
        ));
        /* … und die Grunddateien neuer Kundenprojekte, aus denen erst beim
           Öffnen ein Aufmaß wird. */
        register_rest_route(self::RAUM, '/drive', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'drive_einrichtung'),
            'permission_callback' => array(__CLASS__, 'angemeldet')
        ));
        register_rest_route(self::RAUM, '/drive/grunddateien', array(
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'grunddateien_liste'),
                  'permission_callback' => array(__CLASS__, 'angemeldet')),
            array('methods' => 'POST', 'callback' => array(__CLASS__, 'grunddatei_anlegen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend'))
        ));
        register_rest_route(self::RAUM, '/drive/grunddateien/(?P<id>[A-Za-z0-9_-]{1,64})', array(
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'grunddatei_holen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet')),
            array('methods' => 'DELETE', 'callback' => array(__CLASS__, 'grunddatei_verwerfen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend'))
        ));
        /* Pipedrive: nur lesend, nur die vorgesehenen Wege (siehe pipedrive.php) */
        register_rest_route(self::RAUM, '/pipedrive/(?P<weg>v[12]/[A-Za-z0-9_/]{1,80})', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'pipedrive'),
            'permission_callback' => array(__CLASS__, 'angemeldet')
        ));
        /* Kundenfreigabe über Kurzlink (siehe freigaben.php). Zwei Wege sind
           bewusst OHNE Anmeldung erreichbar - der Kunde hat kein Konto. Der
           Code im Weg ist dort der Ausweis; die Drosselung und die Prüfung
           der Antwort gegen die Freigabe stehen in freigaben.php. */
        /* Tür einsprechen: Tonaufnahme (multipart, Feld „ton“) oder schon
           erkannter Text, dazu das Feldschema des Werkzeugs. Nur für
           Angemeldete und nur mit dem eigenen Kopffeld. */
        register_rest_route(self::RAUM, '/diktat', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'diktat'),
            'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')
        ));
        register_rest_route(self::RAUM, '/freigaben', array(
            /* Die Liste enthält die Link-Codes - wer nur lesen darf, braucht sie nicht. */
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'freigaben_liste'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')),
            array('methods' => 'POST', 'callback' => array(__CLASS__, 'freigabe_anlegen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend'))
        ));
        register_rest_route(self::RAUM, '/freigaben/(?P<code>[A-Za-z0-9]{6,16})', array(
            'methods' => 'GET', 'callback' => array(__CLASS__, 'freigabe_oeffentlich'),
            'permission_callback' => '__return_true'
        ));
        register_rest_route(self::RAUM, '/freigaben/(?P<code>[A-Za-z0-9]{6,16})/antwort', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'freigabe_antwort'),
            'permission_callback' => array(__CLASS__, 'schreibschutz')
        ));
        /* Verbindliche Freigabe des vorgelegten Plans - vom Kunden, ohne Konto */
        register_rest_route(self::RAUM, '/freigaben/(?P<code>[A-Za-z0-9]{6,16})/freigeben', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'freigabe_freigeben'),
            'permission_callback' => array(__CLASS__, 'schreibschutz')
        ));
        /* Den aktuellen Plan zur verbindlichen Freigabe vorlegen - von den Zuständigen */
        register_rest_route(self::RAUM, '/freigaben/(?P<code>[A-Za-z0-9]{6,16})/vorlegen', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'freigabe_vorlegen'),
            'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')
        ));
        register_rest_route(self::RAUM, '/freigaben/(?P<code>[A-Za-z0-9]{6,16})/(?P<aktion>uebernommen|verwerfen|zurueckziehen)', array(
            'methods' => 'POST', 'callback' => array(__CLASS__, 'freigabe_aktion'),
            'permission_callback' => array(__CLASS__, 'angemeldet_schreibend')
        ));
        /* Zugangsschlüssel für Programme: nur in einer Browsersitzung zu
           verwalten, nie über einen Schlüssel selbst. */
        register_rest_route(self::RAUM, '/schluessel', array(
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'schluessel_liste'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_sitzung')),
            array('methods' => 'POST', 'callback' => array(__CLASS__, 'schluessel_erzeugen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_sitzung'))
        ));
        register_rest_route(self::RAUM, '/schluessel/(?P<id>[0-9a-f]{16})', array(
            'methods' => 'DELETE', 'callback' => array(__CLASS__, 'schluessel_widerrufen'),
            'permission_callback' => array(__CLASS__, 'angemeldet_sitzung')
        ));
        register_rest_route(self::RAUM, '/fotos/(?P<id>[A-Za-z0-9_-]{1,64})', array(
            array('methods' => 'GET', 'callback' => array(__CLASS__, 'foto_holen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet')),
            array('methods' => 'PUT', 'callback' => array(__CLASS__, 'foto_ablegen'),
                  'permission_callback' => array(__CLASS__, 'angemeldet_schreibend'))
        ));
    }

    /* ---------------------------------------------------------------- */
    /* Zugangsprüfungen                                                  */
    /* ---------------------------------------------------------------- */
    public static function schreibschutz($anfrage) {
        if (!$anfrage->get_header(self::KOPFFELD)) {
            return new WP_Error('kopffeld_fehlt',
                'Diese Anfrage kam nicht vom Aufmaß-Werkzeug.', array('status' => 400));
        }
        return true;
    }

    public static function angemeldet() {
        $b = Aufmass_Anmeldung::verlangt();
        return is_wp_error($b) ? $b : true;
    }

    public static function angemeldet_schreibend($anfrage) {
        $b = self::angemeldet();
        if (is_wp_error($b)) { return $b; }
        if (Aufmass_Anmeldung::ueber_schluessel()) {
            /* Ein Schlüssel ist kein Cookie: Kein fremder Browser kann ihn
               ungefragt mitschicken, das Kopffeld ist entbehrlich. Dafür
               zählt seine eigene Grenze. */
            if (!Aufmass_Anmeldung::schreiben_erlaubt()) {
                return new WP_Error('nur_lesen', 'Dieser Zugangsschlüssel darf nur lesen.', array('status' => 403));
            }
            return true;
        }
        return self::schreibschutz($anfrage);
    }

    /** Nur eine Browsersitzung - für das Verwalten der Zugangsschlüssel. */
    public static function angemeldet_sitzung($anfrage) {
        $schutz = self::schreibschutz($anfrage);
        if (is_wp_error($schutz)) { return $schutz; }
        $b = self::angemeldet();
        if (is_wp_error($b)) { return $b; }
        if (Aufmass_Anmeldung::ueber_schluessel()) {
            return new WP_Error('nur_sitzung',
                'Zugangsschlüssel werden nur in einer angemeldeten Browsersitzung verwaltet.', array('status' => 403));
        }
        return true;
    }

    /* ---------------------------------------------------------------- */
    /* Endpunkte                                                         */
    /* ---------------------------------------------------------------- */

    /**
     * Öffentlich: Was die Anmeldeseite wissen muss, bevor jemand da ist.
     *
     * Die bestehende Anmeldung wird gleich mitgemeldet. Sonst müsste das
     * Werkzeug beim Start erst einmal blind nachfragen und bekäme eine
     * Abweisung - die in der Entwicklerkonsole wie ein Fehler aussieht,
     * obwohl sie der Normalfall ist.
     */
    public static function start() {
        $benutzer = Aufmass_Anmeldung::aktueller_benutzer();
        $aus = array(
            'eingerichtet' => trim((string) get_option('aufmass_client_id', '')) !== '',
            'clientId' => (string) get_option('aufmass_client_id', ''),
            'domaene' => (string) get_option('aufmass_domaene', ''),
            'angemeldet' => !!$benutzer,
            'benutzer' => $benutzer,
            'marke' => Aufmass_Datenbank::marke()
        );
        /* Wer nicht angemeldet ist, erfährt nur, was die Anmeldeseite
           braucht - nicht, welche Anbindungen eingerichtet sind oder welche
           Fassung läuft. */
        if ($benutzer) {
            /* Nur OB Pipedrive eingerichtet ist und wo - nie der Schlüssel. */
            $aus['pipedrive'] = Aufmass_Pipedrive::eingerichtet();
            $aus['pipedriveHost'] = $aus['pipedrive'] ? Aufmass_Pipedrive::host_anzeige() : '';
            $aus['diktat'] = Aufmass_Diktat::eingerichtet();
            /* Nur OB der Server in Google Drive ablegen kann - nie der Schlüssel. */
            $aus['drive'] = Aufmass_Drive::eingerichtet();
            $aus['version'] = AUFMASS_VERSION;
        }
        return self::antwort($aus);
    }

    public static function pipedrive($anfrage) {
        $e = Aufmass_Pipedrive::anfrage(self::pfad($anfrage, 'weg'), $anfrage->get_query_params());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function diktat($anfrage) {
        $dateien = $anfrage->get_file_params();
        $e = Aufmass_Diktat::verarbeiten(array(
            'ton' => (is_array($dateien) && isset($dateien['ton'])) ? $dateien['ton'] : null,
            'text' => self::text_param($anfrage, 'text'),
            'felder' => $anfrage->get_param('felder'),
            'woerter' => $anfrage->get_param('woerter')
        ), Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function anmelden($anfrage) {
        $token = self::text_param($anfrage, 'token');
        if ($token === '') {
            return new WP_Error('kein_ausweis', 'Es wurde kein Google-Ausweis übergeben.', array('status' => 400));
        }
        $e = Aufmass_Anmeldung::anmelden($token);
        if (is_wp_error($e)) { return $e; }
        return self::antwort(array('benutzer' => $e['benutzer']));
    }

    public static function abmelden() {
        Aufmass_Anmeldung::abmelden();
        return self::antwort(array('ok' => true));
    }

    public static function ich() {
        return self::antwort(array(
            'benutzer' => Aufmass_Anmeldung::aktueller_benutzer(),
            'marke' => Aufmass_Datenbank::marke(),
            /* Womit die Anfrage ausgewiesen ist - ein Programm prüft so,
               ob sein Schlüssel gilt und was er darf. */
            'zugang' => Aufmass_Anmeldung::ueber_schluessel() ? 'schluessel' : 'sitzung',
            'schluessel' => Aufmass_Anmeldung::schluessel_beschreibung(),
            'version' => AUFMASS_VERSION
        ));
    }

    /* --- Zugangsschlüssel ------------------------------------------- */
    public static function schluessel_liste() {
        $b = Aufmass_Anmeldung::aktueller_benutzer();
        return self::antwort(array('schluessel' => Aufmass_Schluessel::liste($b['id'])));
    }

    public static function schluessel_erzeugen($anfrage) {
        $e = Aufmass_Schluessel::erzeugen(Aufmass_Anmeldung::aktueller_benutzer(),
            self::text_param($anfrage, 'name'), self::text_param($anfrage, 'rechte'), self::zahl_param($anfrage, 'tage'));
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function schluessel_widerrufen($anfrage) {
        $e = Aufmass_Schluessel::widerrufen(self::pfad($anfrage, 'id'), Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function benutzer() {
        global $wpdb;
        $bt = Aufmass_Datenbank::tabelle('benutzer');
        $zeilen = $wpdb->get_results("SELECT id, name, email, rolle FROM $bt WHERE aktiv = 1 ORDER BY name", ARRAY_A);
        return self::antwort(array('benutzer' => $zeilen ?: array()));
    }

    public static function liste($anfrage) {
        $d = Aufmass_Projekte::liste(self::text_param($anfrage, 'seit'));
        /* Mit jedem Abgleich mitgeben, ob Pipedrive hier eingerichtet ist -
           ein neu hinterlegter Schlüssel wirkt so ohne Neuladen. */
        $d['pipedrive'] = Aufmass_Pipedrive::eingerichtet();
        $d['pipedriveHost'] = $d['pipedrive'] ? Aufmass_Pipedrive::host_anzeige() : '';
        $d['diktat'] = Aufmass_Diktat::eingerichtet();
        /* Kundenrückmeldungen, die auf diese Person warten: immer vollständig,
           nicht als Unterschied seit der Marke. So kann keine verloren gehen,
           und was übernommen wurde, verschwindet von selbst aus der Liste. */
        $d['antworten'] = Aufmass_Freigaben::offene_fuer(Aufmass_Anmeldung::aktueller_benutzer());
        /* Grunddateien neuer Kundenprojekte, aus denen noch kein Aufmaß geworden
           ist: ebenfalls immer vollständig - die Liste ist kurz. */
        $d['drive'] = Aufmass_Drive::eingerichtet();
        $d['grunddateien'] = Aufmass_Grunddateien::liste_offen();
        /* Nach der Antwort: Kopien nachholen, die beim Speichern warten mussten. */
        Aufmass_Grunddateien::nachlauf_anmelden();
        return self::antwort($d);
    }

    /* --- Aufmaß-Dateien in Google Drive ------------------------------- */
    public static function drive_einrichtung() {
        $aus = array('eingerichtet' => Aufmass_Drive::eingerichtet(), 'konto' => Aufmass_Drive::konto(), 'ablage' => '', 'fehler' => '');
        if ($aus['eingerichtet']) {
            /* Die Prüfung fragt bei Google nach. Wer sie in einer Schleife
               aufruft, hielte den Server mit Warten auf und verbrauchte das
               Kontingent der Ablage - darum eine Grenze je Person. */
            $b = Aufmass_Anmeldung::aktueller_benutzer();
            if (!Aufmass_Drossel::zaehlen_fuer('drive-pruefung-' . ($b ? $b['id'] : ''), 20, 60)) {
                return Aufmass_Drossel::zu_viele();
            }
            $e = Aufmass_Drive::verbindung_pruefen();
            if (is_wp_error($e)) { $aus['fehler'] = $e->get_error_message(); }
            else { $aus['ablage'] = $e['name']; }
        }
        return self::antwort($aus);
    }

    public static function grunddateien_liste($anfrage) {
        /* Mit ?kennung=<Projektnummer>: Was ist zu genau diesem Projekt bekannt? */
        $kennung = self::text_param($anfrage, 'kennung');
        if ($kennung !== '') {
            $e = Aufmass_Grunddateien::nach_kennung($kennung);
            return is_wp_error($e) ? $e : self::antwort($e);
        }
        return self::antwort(array('grunddateien' => Aufmass_Grunddateien::liste_offen()));
    }

    public static function grunddatei_anlegen($anfrage) {
        $e = Aufmass_Grunddateien::anlegen(array(
            'kennung' => $anfrage->get_param('kennung'),
            'stammdaten' => $anfrage->get_param('stammdaten'),
            'pipedrive' => $anfrage->get_param('pipedrive'),
            'ordner' => $anfrage->get_param('ordner'),
            'dateiname' => $anfrage->get_param('dateiname'),
            'erneut' => !empty($anfrage->get_param('erneut'))
        ), Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function grunddatei_holen($anfrage) {
        $e = Aufmass_Grunddateien::holen(self::pfad($anfrage, 'id'));
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function grunddatei_verwerfen($anfrage) {
        $e = Aufmass_Grunddateien::verwerfen(self::pfad($anfrage, 'id'), Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function drive_stand($anfrage) {
        return self::antwort(Aufmass_Grunddateien::status(self::pfad($anfrage, 'id')));
    }

    public static function drive_verknuepfen($anfrage) {
        $e = Aufmass_Grunddateien::verknuepfen(self::pfad($anfrage, 'id'), self::text_param($anfrage, 'ordner'),
            Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function drive_ablegen($anfrage) {
        $e = Aufmass_Grunddateien::jetzt_ablegen(self::pfad($anfrage, 'id'), Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function drive_loesen($anfrage) {
        $e = Aufmass_Grunddateien::loesen(self::pfad($anfrage, 'id'), Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    /* --- Kundenfreigabe ------------------------------------------------ */
    public static function freigaben_liste($anfrage) {
        $projekt = self::text_param($anfrage, 'projekt');
        if ($projekt === '') {
            return new WP_Error('projekt_fehlt', 'Für welches Aufmaß?', array('status' => 400));
        }
        return self::antwort(array('freigaben' => Aufmass_Freigaben::liste($projekt, Aufmass_Anmeldung::aktueller_benutzer())));
    }

    public static function freigabe_anlegen($anfrage) {
        $e = Aufmass_Freigaben::anlegen(
            self::text_param($anfrage, 'projektId'),
            $anfrage->get_param('daten'),
            self::text_param($anfrage, 'seite'),
            Aufmass_Anmeldung::aktueller_benutzer(),
            !empty($anfrage->get_param('vorlegen')));
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function freigabe_vorlegen($anfrage) {
        $e = Aufmass_Freigaben::vorlegen(
            self::pfad($anfrage, 'code'),
            $anfrage->get_param('daten'),
            Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort(array('freigabe' => $e));
    }

    public static function freigabe_freigeben($anfrage) {
        if (strlen((string) $anfrage->get_body()) > Aufmass_Freigaben::KOERPER_MAX) {
            return new WP_Error('zu_gross', 'Die Anfrage ist zu umfangreich.', array('status' => 413));
        }
        $e = Aufmass_Freigaben::freigeben(
            self::pfad($anfrage, 'code'),
            self::text_param($anfrage, 'name'),
            self::text_param($anfrage, 'funktion'),
            self::text_param($anfrage, 'anmerkung'));
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function freigabe_oeffentlich($anfrage) {
        $e = Aufmass_Freigaben::oeffentlich(self::pfad($anfrage, 'code'));
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function freigabe_antwort($anfrage) {
        /* Erst die Größe, dann der Inhalt: Ein übergroßer Körper wird
           abgewiesen, bevor er überhaupt entziffert wird. */
        if (strlen((string) $anfrage->get_body()) > Aufmass_Freigaben::KOERPER_MAX) {
            return new WP_Error('zu_gross', 'Die Rückmeldung ist zu umfangreich.', array('status' => 413));
        }
        $e = Aufmass_Freigaben::antwort_annehmen(
            self::pfad($anfrage, 'code'),
            $anfrage->get_param('antwort'),
            self::text_param($anfrage, 'name'),
            self::text_param($anfrage, 'anmerkung'));
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function freigabe_aktion($anfrage) {
        $b = Aufmass_Anmeldung::aktueller_benutzer();
        $nr = self::zahl_param($anfrage, 'antwortNr');
        switch (self::pfad($anfrage, 'aktion')) {
            case 'uebernommen':   $e = Aufmass_Freigaben::uebernommen_markieren(self::pfad($anfrage, 'code'), $nr, $b); break;
            case 'verwerfen':     $e = Aufmass_Freigaben::verwerfen(self::pfad($anfrage, 'code'), $nr, $b); break;
            case 'zurueckziehen': $e = Aufmass_Freigaben::zurueckziehen(self::pfad($anfrage, 'code'), $b); break;
            default: $e = new WP_Error('unbekannt', 'Unbekannte Aktion.', array('status' => 404));
        }
        return is_wp_error($e) ? $e : self::antwort(array('freigabe' => $e));
    }

    /* Kennungen aus der ADRESSE lesen, nicht aus dem Körper: WordPress lässt
       einen JSON-Körper die Routenparameter überschreiben; so könnte eine
       Kennung die Prüfung des Routenmusters umgehen. (Die Attrappe der
       Prüfläufe kennt keine getrennten Adressparameter - dort gilt der
       gemeinsame Wert.) */
    private static function pfad($anfrage, $name) {
        if (is_object($anfrage) && method_exists($anfrage, 'get_url_params')) {
            $u = $anfrage->get_url_params();
            if (is_array($u) && isset($u[$name])) { return is_scalar($u[$name]) ? (string) $u[$name] : ''; }
        }
        return isset($anfrage[$name]) && is_scalar($anfrage[$name]) ? (string) $anfrage[$name] : '';
    }

    /* Parameter aus Körper oder Adresse: nur Skalare werden Text bzw. Zahl.
       Ein Array an einer Textstelle wäre sonst eine PHP-Warnung („Array to
       string conversion“) - unter strenger Fehlerbehandlung ein Abbruch
       statt einer sauberen Ablehnung. */
    private static function text_param($anfrage, $name) {
        $w = $anfrage->get_param($name);
        return is_scalar($w) ? (string) $w : '';
    }
    private static function zahl_param($anfrage, $name) {
        $w = $anfrage->get_param($name);
        return is_scalar($w) ? (int) $w : 0;
    }

    public static function laden($anfrage) {
        $p = Aufmass_Projekte::laden(self::pfad($anfrage, 'id'));
        if (!$p) {
            return new WP_Error('unbekannt', 'Dieses Aufmaß gibt es hier nicht.', array('status' => 404));
        }
        return self::antwort($p);
    }

    public static function speichern($anfrage) {
        $benutzer = Aufmass_Anmeldung::aktueller_benutzer();
        $daten = $anfrage->get_param('daten');
        $basis = $anfrage->get_param('basisVersion');

        $e = Aufmass_Projekte::speichern(self::pfad($anfrage, 'id'), $daten, $basis, $benutzer);
        if (is_wp_error($e)) { return $e; }

        /* Fotos, die nicht mehr vorkommen, mitnehmen. */
        Aufmass_Fotos::verwaiste_aufraeumen(self::pfad($anfrage, 'id'), is_array($daten) ? $daten : array());
        /* Die Kopie in Google Drive vormerken - abgelegt wird nach dieser Antwort. */
        Aufmass_Grunddateien::nach_speichern(self::pfad($anfrage, 'id'));
        return self::antwort($e);
    }

    public static function loeschen($anfrage) {
        $v = $anfrage->get_param('basisVersion');
        $e = Aufmass_Projekte::loeschen(self::pfad($anfrage, 'id'), Aufmass_Anmeldung::aktueller_benutzer(),
            is_scalar($v) && $v !== '' ? (int) $v : null);
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    public static function zustaendige($anfrage) {
        $ids = $anfrage->get_param('benutzer');
        $e = Aufmass_Projekte::zustaendige_setzen(self::pfad($anfrage, 'id'), is_array($ids) ? $ids : array(),
            Aufmass_Anmeldung::aktueller_benutzer());
        return is_wp_error($e) ? $e : self::antwort(array('zustaendige' => $e));
    }

    public static function fotoliste($anfrage) {
        return self::antwort(array('fotos' => Aufmass_Fotos::vorhandene(self::pfad($anfrage, 'id'))));
    }

    public static function foto_holen($anfrage) {
        $f = Aufmass_Fotos::holen(self::pfad($anfrage, 'id'));
        if (!$f) {
            return new WP_Error('unbekannt', 'Dieses Foto gibt es hier nicht.', array('status' => 404));
        }
        /* An WordPress vorbei ausliefern: Ein Bild ist kein JSON. */
        nocache_headers();
        header('Content-Type: ' . $f['mime']);
        header('Content-Length: ' . $f['groesse']);
        header('X-Content-Type-Options: nosniff');
        header('Content-Disposition: inline');
        readfile($f['pfad']);
        exit;
    }

    public static function foto_ablegen($anfrage) {
        $benutzer = Aufmass_Anmeldung::aktueller_benutzer();
        $projekt_id = self::text_param($anfrage, 'projekt');
        if ($projekt_id === '') {
            return new WP_Error('kein_projekt', 'Zu welchem Aufmaß gehört das Foto?', array('status' => 400));
        }
        /* Fotos darf nur hochladen, wer das Aufmaß auch ändern darf. */
        $darf = Aufmass_Projekte::darf_aendern($projekt_id, $benutzer);
        if (is_wp_error($darf)) { return $darf; }

        /* Nur der Typ selbst zählt - ein Browser oder Proxy hängt gern
           „; charset=…“ an, das ist kein anderes Format. */
        $typ = strtolower(trim((string) strtok((string) ($anfrage->get_header('content-type') ?: 'image/jpeg'), ';')));
        $e = Aufmass_Fotos::speichern(
            self::pfad($anfrage, 'id'), $projekt_id, self::text_param($anfrage, 'tuer'),
            $anfrage->get_body(),
            $typ,
            $benutzer);
        return is_wp_error($e) ? $e : self::antwort($e);
    }

    /* ---------------------------------------------------------------- */
    private static function antwort($daten) {
        $antwort = new WP_REST_Response($daten, 200);
        /* Der Abgleich darf niemals aus einem Zwischenspeicher kommen. */
        $antwort->header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        $antwort->header('Pragma', 'no-cache');
        return $antwort;
    }
}

add_action('rest_api_init', array('Aufmass_Rest', 'starten'));

/* Die Schnittstelle ist für eine Anwendung gedacht, nicht für Suchmaschinen
   oder fremde Seiten: keine Freigabe für andere Herkünfte. Das Werkzeug
   liegt unter derselben Adresse und braucht sie nicht. */
add_filter('rest_pre_serve_request', function ($bedient, $ergebnis, $anfrage) {
    if (strpos((string) $anfrage->get_route(), '/' . Aufmass_Rest::RAUM) === 0) {
        header_remove('Access-Control-Allow-Origin');
        header_remove('Access-Control-Allow-Credentials');
        header('X-Robots-Tag: noindex, nofollow');
    }
    return $bedient;
}, 99, 3);   /* nach rest_send_cors_headers (Priorität 10), sonst setzt WordPress sie wieder */

/* Kein JSONP für diese Schnittstelle: Damit ließe sich eine Antwort als
   Skript in eine fremde Seite laden. Andere Teile von WordPress bleiben
   davon unberührt. */
add_filter('rest_jsonp_enabled', function ($erlaubt) {
    $weg = isset($_SERVER['REQUEST_URI']) ? (string) $_SERVER['REQUEST_URI'] : '';
    $rest = isset($_GET['rest_route']) ? (string) $_GET['rest_route'] : '';
    if (strpos($weg, '/' . Aufmass_Rest::RAUM) !== false || strpos($rest, '/' . Aufmass_Rest::RAUM) !== false) {
        return false;
    }
    return $erlaubt;
});
