<?php
// Verwaltung der Freigabe-Seiten (nur mit Token). Wird von index.php eingebunden, nie direkt aufgerufen.
if (!defined('ADMIN_SHA')) { http_response_code(404); exit; }

$ark = 'admin|' . client_ip();
if (count(rl_hits($ark, 900)) >= 10) fail('Zu viele Versuche.', 429);
$tok = (string)($_SERVER['HTTP_X_TOKEN'] ?? '');
if ($tok === '' || !hash_equals(ADMIN_SHA, hash('sha256', $tok))) { rl_add($ark, 900); usleep(500000); http_response_code(404); header('Content-Type: text/plain'); echo 'Nicht gefunden.'; exit; }

$aslug = strtolower((string)($_GET['k'] ?? ($_POST['k'] ?? '')));
$in = [];
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && stripos((string)($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json') !== false) {
    $in = body_json();
    if ($aslug === '' && isset($in['k'])) $aslug = strtolower((string)$in['k']);
}

function need_slug($aslug) {
    if (!valid_slug($aslug)) fail('Kunde fehlt oder ungültig (k=...).');
    return $aslug;
}
function need_kunde($aslug) {
    need_slug($aslug);
    $c = config();
    if (!isset($c['kunden'][$aslug])) fail('Kunde nicht angelegt.', 404);
    return $c;
}
function filesize_safe($p) { clearstatcache(true, $p); return is_file($p) ? (int)filesize($p) : 0; }

function scan_forbidden($path, $ext) {
    // Keine Metadaten/Siegel: C2PA/JUMBF und XMP ablehnen; bei Bildern auch EXIF in den ersten 64 KB
    $fp = fopen($path, 'rb'); $prev = '';
    $first = true;
    while (!feof($fp)) {
        $chunk = fread($fp, 1048576);
        if ($chunk === false) break;
        $buf = $prev . $chunk;
        if (stripos($buf, 'c2pa') !== false || stripos($buf, 'jumb') !== false || stripos($buf, 'ns.adobe.com/xap') !== false) { fclose($fp); return 'enthält ein C2PA-/XMP-Siegel'; }
        if ($first && $ext !== 'mp4' && (strpos(substr($buf, 0, 65536), "Exif\0\0") !== false || strpos(substr($buf, 0, 65536), 'eXIf') !== false)) { fclose($fp); return 'enthält EXIF-Daten'; }
        $first = false;
        $prev = substr($buf, -16);
    }
    fclose($fp);
    return '';
}
function compute_rev($p, $slug) {
    $core = $p; unset($core['rev'], $core['status'], $core['kommentare'], $core['geaendert'], $core['status_ts'], $core['wunsch']);
    $h = [json_encode($core, JSON_UNESCAPED_UNICODE)];
    foreach (($p['bilder'] ?? []) as $b) { $f = kdir($slug) . '/medien/' . $b['datei']; $h[] = is_file($f) ? md5_file($f) : 'fehlt'; }
    return substr(hash('sha256', implode('|', $h)), 0, 12);
}

$a = (string)($_GET['a'] ?? '');

if ($a === 'admin_info') {
    $cfgFile = dirname(__DIR__, 2) . '/kontakt-config.php';
    jout(['ok' => true, 'php' => PHP_VERSION, 'upload_max_filesize' => ini_get('upload_max_filesize'), 'post_max_size' => ini_get('post_max_size'),
        'max_execution_time' => ini_get('max_execution_time'), 'ablage' => sw((string)realpath(data_dir()), (string)realpath(__DIR__)) ? 'im Webordner (gesperrt)' : 'ausserhalb des Webordners',
        'smtp_konfig' => is_file($cfgFile), 'kunden' => array_keys(config()['kunden']), 'zeit' => date('c')]);
}

if ($a === 'admin_kunde') {
    need_slug($aslug);
    $c = config();
    $k = $c['kunden'][$aslug] ?? [];
    if (isset($in['name'])) $k['name'] = clip($in['name'], 80);
    if (!empty($in['passwort'])) {
        if (strlen((string)$in['passwort']) < 6) fail('Passwort zu kurz.');
        $k['hash'] = password_hash((string)$in['passwort'], PASSWORD_DEFAULT);
    }
    if (isset($in['keine_mail'])) $k['keine_mail'] = (bool)$in['keine_mail'];
    if (isset($in['notify']) && is_array($in['notify'])) { $k['notify'] = []; foreach ($in['notify'] as $m) if (filter_var($m, FILTER_VALIDATE_EMAIL)) $k['notify'][] = $m; }
    if (empty($k['name'])) fail('Name fehlt.');
    if (empty($k['hash'])) fail('Passwort fehlt.');
    $c['kunden'][$aslug] = $k; save_config($c);
    jout(['ok' => true, 'kunde' => $aslug, 'name' => $k['name'], 'notify' => $k['notify'] ?? []]);
}

if ($a === 'admin_beitraege') {
    need_kunde($aslug);
    $inh = $in['inhalt'] ?? null;
    if (!is_array($inh) || !isset($inh['posts']) || !is_array($inh['posts'])) fail('inhalt.posts fehlt.');
    $ids = [];
    foreach ($inh['posts'] as $i => $p) {
        $id = (string)($p['id'] ?? '');
        if (!preg_match('/^[a-z0-9][a-z0-9-]{0,30}$/', $id) || $id === 'allgemein' || isset($ids[$id])) fail("Beitrag $i: id ungültig oder doppelt.");
        $ids[$id] = true;
        foreach (['titel', 'datum', 'uhr', 'caption'] as $f) if (!isset($p[$f]) || $p[$f] === '') fail("Beitrag $id: Feld $f fehlt.");
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $p['datum']) || !preg_match('/^\d{2}:\d{2}$/', $p['uhr'])) fail("Beitrag $id: datum/uhr Format.");
        foreach (($p['bilder'] ?? []) as $b) {
            if (!isset($b['datei']) || !is_file(kdir($aslug) . '/medien/' . $b['datei'])) fail("Beitrag $id: Datei fehlt: " . ($b['datei'] ?? '?'));
        }
        $inh['posts'][$i]['rev'] = compute_rev($inh['posts'][$i], $aslug);
    }
    foreach ($inh['posts'] as $p) if (!empty($p['profil']['bild']) && !is_file(kdir($aslug) . '/medien/' . $p['profil']['bild'])) fail('Beitrag ' . $p['id'] . ': Profilbild fehlt.');
    if (!empty($inh['logo']) && !is_file(kdir($aslug) . '/medien/' . $inh['logo'])) fail('Logo-Datei fehlt.');
    if (!empty($inh['profil']['bild']) && !is_file(kdir($aslug) . '/medien/' . $inh['profil']['bild'])) fail('Profilbild fehlt.');
    $res = locked($aslug, function () use ($aslug, $inh) {
        write_json(kdir($aslug) . '/posts.json', $inh);
        $state = load_state($aslug);
        add_event($state, 'inhalt', '', 'Inhalt aktualisiert', count($inh['posts']) . ' Beiträge', 'wir');
        save_state($aslug, $state);
        return counts($inh, $state);
    });
    jout(['ok' => true, 'zahlen' => $res]);
}

if ($a === 'admin_inhalt') {
    // Aktuellen Inhalt (posts.json) lesen: Beitraege, Kalender, Seitenfelder
    need_kunde($aslug);
    jout(['ok' => true, 'inhalt' => load_posts($aslug)]);
}

if ($a === 'admin_beitrag_loeschen') {
    // Einzelne Beitraege aus der Liste nehmen (POST {k, ids:[...]}); Kalendereintraege dazu entfallen, Protokoll bleibt
    need_kunde($aslug);
    $ids = $in['ids'] ?? null;
    if (!is_array($ids) || !$ids) fail('ids fehlt.');
    $res = locked($aslug, function () use ($aslug, $ids) {
        $inh = load_posts($aslug);
        $vorher = count($inh['posts']);
        $inh['posts'] = array_values(array_filter($inh['posts'], function ($p) use ($ids) { return !in_array($p['id'] ?? '', $ids, true); }));
        if (isset($inh['kalender']) && is_array($inh['kalender'])) $inh['kalender'] = array_values(array_filter($inh['kalender'], function ($e) use ($ids) { return !in_array($e['post'] ?? '', $ids, true); }));
        write_json(kdir($aslug) . '/posts.json', $inh);
        $state = load_state($aslug);
        add_event($state, 'inhalt', '', 'Beiträge entfernt', ($vorher - count($inh['posts'])) . ' Beitrag/Beiträge: ' . implode(', ', $ids), 'wir');
        save_state($aslug, $state);
        return ['entfernt' => $vorher - count($inh['posts']), 'zahlen' => counts($inh, $state)];
    });
    jout(['ok' => true] + $res);
}

if ($a === 'admin_anhaengen') {
    // Neue Beiträge ans Ende anhängen (bestehende Beiträge, Freigaben und Kalender bleiben unberührt)
    need_kunde($aslug);
    $neu = $in['posts'] ?? null;
    if (!is_array($neu) || !$neu) fail('posts fehlt.');
    $res = locked($aslug, function () use ($aslug, $neu) {
        $inh = load_posts($aslug);
        $ids = [];
        foreach ($inh['posts'] as $p) $ids[(string)($p['id'] ?? '')] = true;
        foreach ($neu as $i => $p) {
            $id = (string)($p['id'] ?? '');
            if (!preg_match('/^[a-z0-9][a-z0-9-]{0,30}$/', $id) || $id === 'allgemein' || isset($ids[$id])) return "Beitrag $i: id ungültig oder schon vorhanden.";
            $ids[$id] = true;
            foreach (['titel', 'datum', 'uhr', 'caption'] as $f) if (!isset($p[$f]) || $p[$f] === '') return "Beitrag $id: Feld $f fehlt.";
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $p['datum']) || !preg_match('/^\d{2}:\d{2}$/', $p['uhr'])) return "Beitrag $id: datum/uhr Format.";
            foreach (($p['bilder'] ?? []) as $b) {
                if (!isset($b['datei']) || !is_file(kdir($aslug) . '/medien/' . $b['datei'])) return "Beitrag $id: Datei fehlt: " . ($b['datei'] ?? '?');
            }
            $p['rev'] = compute_rev($p, $aslug);
            $inh['posts'][] = $p;
        }
        write_json(kdir($aslug) . '/posts.json', $inh);
        $state = load_state($aslug);
        add_event($state, 'inhalt', '', 'Beiträge ergänzt', count($neu) . ' neue Beiträge', 'wir');
        save_state($aslug, $state);
        return counts($inh, $state);
    });
    if (is_string($res)) fail($res);
    jout(['ok' => true, 'zahlen' => $res]);
}

if ($a === 'admin_korrektur') {
    // Einzelne Felder bestehender Beiträge und Seitentexte ändern (alles andere bleibt unberührt).
    // Nur wirklich geänderte Beiträge bekommen eine neue Fassung und müssen erneut freigegeben werden.
    need_kunde($aslug);
    $aend = $in['posts'] ?? [];
    $seite = $in['seite'] ?? [];
    if (!is_array($aend) || !is_array($seite) || (!$aend && !$seite)) fail('posts oder seite fehlt.');
    $feldPost = ['label', 'titel', 'datum', 'uhr', 'caption', 'hinweis'];
    $feldText = ['intro', 'stand', 'termin_hinweis', 'fusszeile'];
    $feldListe = ['hinweise', 'personen'];
    foreach ($aend as $i => $p) {
        if (!is_array($p) || !is_string($p['id'] ?? null)) fail("Änderung $i: id fehlt.");
        foreach ($p as $f => $v) {
            if ($f === 'id') continue;
            if (!in_array($f, $feldPost, true) || !is_string($v)) fail("Beitrag {$p['id']}: Feld $f nicht erlaubt.");
            if ($v === '' && $f !== 'hinweis') fail("Beitrag {$p['id']}: Feld $f ist leer.");
        }
        if (isset($p['datum']) && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $p['datum'])) fail("Beitrag {$p['id']}: datum Format.");
        if (isset($p['uhr']) && !preg_match('/^\d{2}:\d{2}$/', $p['uhr'])) fail("Beitrag {$p['id']}: uhr Format.");
    }
    foreach ($seite as $f => $v) {
        if (in_array($f, $feldText, true) && is_string($v)) continue;
        if (in_array($f, $feldListe, true) && is_array($v) && $v === array_values(array_filter($v, 'is_string'))) continue;
        if ($f === 'auto' && is_array($v) && array_diff(array_keys($v), ['stand', 'archiv']) === [] && $v === array_filter($v, 'is_bool')) continue;
        fail("Seite: Feld $f nicht erlaubt.");
    }
    $res = locked($aslug, function () use ($aslug, $aend, $seite) {
        $inh = load_posts($aslug);
        $pos = [];
        foreach ($inh['posts'] as $i => $p) $pos[(string)($p['id'] ?? '')] = $i;
        foreach ($aend as $p) if (!isset($pos[$p['id']])) return "Beitrag {$p['id']}: unbekannt.";
        $geaendert = [];
        foreach ($aend as $p) {
            $alt = $inh['posts'][$pos[$p['id']]]; $neu = $alt;
            foreach ($p as $f => $v) {
                if ($f === 'id') continue;
                if ($f === 'hinweis' && $v === '') unset($neu['hinweis']); else $neu[$f] = $v;
            }
            if ($neu === $alt) continue;
            $neu['rev'] = compute_rev($neu, $aslug);
            $inh['posts'][$pos[$p['id']]] = $neu;
            $geaendert[] = $p['id'];
        }
        foreach ($seite as $f => $v) $inh[$f] = $v;
        // Vorherigen Stand sichern
        copy(kdir($aslug) . '/posts.json', kdir($aslug) . '/posts-' . date('Ymd-His') . '.json.bak');
        write_json(kdir($aslug) . '/posts.json', $inh);
        $state = load_state($aslug);
        add_event($state, 'inhalt', '', 'Inhalt korrigiert', count($geaendert) . ' Beiträge geändert', 'wir');
        save_state($aslug, $state);
        return ['geaendert' => $geaendert, 'zahlen' => counts($inh, $state)];
    });
    if (is_string($res)) fail($res);
    jout(['ok' => true] + $res);
}

if ($a === 'admin_kalender') {
    // Kalendereinträge (eingeplante Beiträge/Storys) setzen, ohne Beiträge oder Freigaben anzufassen
    need_kunde($aslug);
    $kal = $in['kalender'] ?? null;
    if (!is_array($kal)) fail('kalender fehlt.');
    $out = [];
    foreach ($kal as $i => $e) {
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($e['datum'] ?? '')) || !preg_match('/^\d{2}:\d{2}$/', (string)($e['uhr'] ?? ''))) fail("Eintrag $i: datum/uhr Format.");
        $typ = (string)($e['typ'] ?? 'Beitrag');
        if (!in_array($typ, ['Beitrag', 'Story', 'Reel'], true)) fail("Eintrag $i: typ ungültig.");
        $out[] = ['datum' => $e['datum'], 'uhr' => $e['uhr'], 'typ' => $typ, 'post' => clip($e['post'] ?? '', 40), 'titel' => clip($e['titel'] ?? '', 120)];
    }
    usort($out, function ($x, $y) { return strcmp($x['datum'] . $x['uhr'], $y['datum'] . $y['uhr']); });
    $res = locked($aslug, function () use ($aslug, $out) {
        $p = load_posts($aslug);
        $p['kalender'] = $out;
        write_json(kdir($aslug) . '/posts.json', $p);
        return count($out);
    });
    jout(['ok' => true, 'eintraege' => $res]);
}

if ($a === 'admin_upload') {
    need_kunde($aslug);
    if (empty($_FILES['f'])) fail('Keine Datei empfangen (PHP-Limit? post_max_size=' . ini_get('post_max_size') . ', upload_max_filesize=' . ini_get('upload_max_filesize') . ').');
    $dir = kdir($aslug) . '/medien';
    if (!is_dir($dir)) @mkdir($dir, 0750, true);
    $f = $_FILES['f']; $names = is_array($f['name']) ? $f['name'] : [$f['name']];
    $out = [];
    foreach ($names as $i => $n) {
        $tmp = is_array($f['tmp_name']) ? $f['tmp_name'][$i] : $f['tmp_name'];
        $err = is_array($f['error']) ? $f['error'][$i] : $f['error'];
        $size = is_array($f['size']) ? $f['size'][$i] : $f['size'];
        $base = strtolower(basename((string)$n));
        if ($err !== UPLOAD_ERR_OK) { $out[] = ['datei' => $base, 'ok' => false, 'grund' => 'Upload-Fehler ' . $err . ' (Limit ' . ini_get('upload_max_filesize') . ')']; continue; }
        if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,80}\.(jpg|jpeg|png|webp|mp4)$/', $base, $m)) { $out[] = ['datei' => $base, 'ok' => false, 'grund' => 'Name oder Typ nicht erlaubt']; continue; }
        if ($size > MAX_UPLOAD) { $out[] = ['datei' => $base, 'ok' => false, 'grund' => 'zu groß']; continue; }
        $why = scan_forbidden($tmp, $m[1]);
        if ($why !== '') { $out[] = ['datei' => $base, 'ok' => false, 'grund' => $why]; continue; }
        if (!move_uploaded_file($tmp, $dir . '/' . $base)) { $out[] = ['datei' => $base, 'ok' => false, 'grund' => 'Speichern fehlgeschlagen']; continue; }
        $out[] = ['datei' => $base, 'ok' => true, 'bytes' => $size, 'md5' => md5_file($dir . '/' . $base)];
    }
    jout(['ok' => true, 'dateien' => $out]);
}

// Upload in Teilen (für Hoster mit kleinem upload_max_filesize): roher Body, ?k=&name=&teil=0..&von=N&md5=<gesamt>
if ($a === 'admin_upload_teil') {
    need_kunde($aslug);
    $base = strtolower(basename((string)($_GET['name'] ?? '')));
    if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,80}\.(jpg|jpeg|png|webp|mp4)$/', $base, $m)) fail('Name oder Typ nicht erlaubt.');
    $teil = (int)($_GET['teil'] ?? -1); $von = (int)($_GET['von'] ?? 0);
    if ($von < 1 || $von > 200 || $teil < 0 || $teil >= $von) fail('Teilangabe ungültig.');
    $dir = kdir($aslug) . '/medien';
    if (!is_dir($dir)) @mkdir($dir, 0750, true);
    $part = $dir . '/.' . $base . '.part';
    $data = file_get_contents('php://input');
    if ($data === false || $data === '') fail('Leerer Teil (post_max_size=' . ini_get('post_max_size') . ').');
    if ($teil === 0) @unlink($part);
    elseif (!is_file($part)) fail('Vorheriger Teil fehlt.');
    if (filesize_safe($part) + strlen($data) > MAX_UPLOAD) { @unlink($part); fail('zu groß'); }
    file_put_contents($part, $data, FILE_APPEND | LOCK_EX);
    if ($teil < $von - 1) jout(['ok' => true, 'teil' => $teil, 'bytes_bisher' => filesize_safe($part)]);
    $want = strtolower((string)($_GET['md5'] ?? ''));
    $have = md5_file($part);
    if ($want !== '' && $want !== $have) { @unlink($part); fail('Prüfsumme stimmt nicht.'); }
    $why = scan_forbidden($part, $m[1]);
    if ($why !== '') { @unlink($part); fail($why); }
    if (!rename($part, $dir . '/' . $base)) { @unlink($part); fail('Speichern fehlgeschlagen.'); }
    jout(['ok' => true, 'datei' => $base, 'bytes' => filesize_safe($dir . '/' . $base), 'md5' => $have]);
}

// Testsitzung für den Abnahmetest (nur mit Admin-Token, 2 Stunden gültig, kein Passwort nötig)
if ($a === 'admin_testsitzung') {
    $c = need_kunde($aslug);
    $exp = time() + 7200;
    jout(['ok' => true, 'cookie' => cookie_name($aslug) . '=' . $exp . '.' . cookie_sig($aslug, $c['kunden'][$aslug], $c['secret'], $exp), 'gueltig_bis' => de_datum($exp)]);
}

if ($a === 'admin_loeschen') {
    need_kunde($aslug);
    $d = (string)($in['datei'] ?? '');
    if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,80}$/', $d)) fail('Dateiname ungültig.');
    $p = kdir($aslug) . '/medien/' . $d;
    jout(['ok' => is_file($p) && unlink($p)]);
}

if ($a === 'admin_ereignisse') {
    need_kunde($aslug);
    $seit = (int)($_GET['seit'] ?? 0);
    $posts = load_posts($aslug); $state = load_state($aslug);
    $ev = [];
    foreach ($state['ereignisse'] as $e) if ($e['id'] > $seit) { $e['zeit'] = de_datum($e['ts']); $ev[] = $e; }
    $pp = [];
    foreach ($posts['posts'] as $p) {
        list($st, $geaendert) = effective_status($p, $state);
        $w = $state['termine'][$p['id']] ?? null;
        $pp[] = ['id' => $p['id'], 'label' => $p['label'] ?? '', 'titel' => $p['titel'], 'status' => $st ?: 'offen', 'seit_aenderung_offen' => $geaendert,
            'vorschlag' => $p['datum'] . ' ' . $p['uhr'], 'wunsch' => $w ? $w['datum'] . ' ' . $w['uhr'] : null,
            'text_geaendert' => (bool)effective_caption($p, $state)[1], 'caption' => effective_caption($p, $state)[0],
            'text_diff' => effective_caption($p, $state)[1] ? wd_text(word_diff((string)($p['caption'] ?? ''), effective_caption($p, $state)[0])) : ''];
    }
    jout(['ok' => true, 'zahlen' => counts($posts, $state), 'letzter_login' => isset($state['letzter_login']) ? de_datum($state['letzter_login']) : null,
        'beitraege' => $pp, 'neue_ereignisse' => $ev, 'letzte_ereignis_id' => $state['next'] - 1, 'kommentare' => $state['kommentare']]);
}

// Eingereichte Inhalte des Kunden: Liste und einzelne Datei
if ($a === 'admin_eingang') {
    need_kunde($aslug);
    $out = [];
    foreach (glob(kdir($aslug) . '/eingang/*/info.json') ?: [] as $f) { $i = read_json($f, []); if ($i) { $i['zeit'] = de_datum($i['ts']); $out[] = $i; } }
    jout(['ok' => true, 'einreichungen' => $out]);
}
if ($a === 'admin_eingang_datei') {
    need_kunde($aslug);
    $id = (string)($_GET['id'] ?? ''); $f = (string)($_GET['f'] ?? '');
    if (!preg_match('/^\d{8}-\d{6}-[a-f0-9]{16}$/', $id) || !preg_match('/^\d{1,2}\.[a-z0-9]{3,4}$/', $f)) fail('Ungültig.');
    $p = kdir($aslug) . '/eingang/' . $id . '/' . $f;
    if (!is_file($p)) fail('Nicht gefunden.', 404);
    header('Content-Type: application/octet-stream');
    header('Content-Length: ' . filesize($p));
    header('Content-Disposition: attachment; filename="' . $f . '"');
    readfile($p); exit;
}

// Protokoll des Kunden: wer hat wann was freigegeben, zurueckgestellt, geaendert, kommentiert (JSON oder &format=txt)
if ($a === 'admin_protokoll') {
    need_kunde($aslug);
    $liste = protokoll(load_state($aslug));
    if ((string)($_GET['format'] ?? '') === 'txt') {
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Protokoll Freigabe ' . (config()['kunden'][$aslug]['name'] ?? $aslug) . ', Stand ' . de_datum(time()) . "\n\n" . protokoll_zeilen($liste);
        exit;
    }
    foreach ($liste as $i => $r) $liste[$i]['zeit'] = de_datum($r['ts']);
    jout(['ok' => true, 'eintraege' => array_reverse($liste)]);
}

if ($a === 'admin_antwort') {
    need_kunde($aslug);
    $pid = (string)($in['post'] ?? ''); $text = clip($in['text'] ?? '', 2000);
    if ($text === '') fail('Text fehlt.');
    $posts = load_posts($aslug);
    if ($pid !== 'allgemein' && !post_by_id($posts, $pid)) fail('Beitrag unbekannt.');
    $r = locked($aslug, function () use ($aslug, $pid, $text) {
        $state = load_state($aslug); $kid = $state['next']++;
        $state['kommentare'][] = ['id' => $kid, 'post' => $pid, 'art' => 'wir', 'text' => $text, 'name' => 'sichtbar gestalten', 'ts' => time(), 'aktion' => 'antwort'];
        $pp = $pid === 'allgemein' ? null : post_by_id(load_posts($aslug), $pid);
        add_event($state, 'antwort', $pid, $pp ? trim(($pp['label'] ?? '') . ' ' . ($pp['titel'] ?? '')) : 'Allgemeine Nachricht', $text, 'sichtbar gestalten');
        save_state($aslug, $state); return $kid;
    });
    jout(['ok' => true, 'id' => $r]);
}

if ($a === 'admin_reset') {
    // Testlauf beenden: Stand sichern und leeren (Beitraege und Bilder bleiben)
    need_kunde($aslug);
    locked($aslug, function () use ($aslug) {
        $f = kdir($aslug) . '/state.json';
        if (is_file($f)) rename($f, kdir($aslug) . '/state-' . date('Ymd-His') . '.json.bak');
    });
    jout(['ok' => true]);
}

fail('Unbekannte Verwaltungsaktion.', 404);
