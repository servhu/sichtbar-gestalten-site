<?php
// Freigabe-Seiten fuer Kunden (sichtbar gestalten): Beitraege ansehen, einzeln freigeben oder zurueckstellen, kommentieren.
// Im Repo liegt nur Code. Passwoerter, Beitraege, Bilder und Kommentare liegen NUR auf dem Server (siehe data_dir()).
// Laeuft mit PHP 7.2+ (bewusst ohne match/str_contains/Pfeilfunktionen).
//
// Kundenseite:  /freigabe/<kunde>            (Passwort, danach Beitraege)
// Verwaltung:   index.php?a=admin_...        (Kopfzeile X-Token, siehe README.md)

const ADMIN_SHA = '71d8fa729e7157984aa5fb5e67c3876a7b6987e5f4a46d7bfa17cec66a77a448'; // sha256 des Verwaltungs-Tokens
const COOKIE_DAYS = 30;
const MAX_UPLOAD = 62914560; // 60 MB je Datei
const EIN_MAX_DATEI = 524288000; // 500 MB je eingereichter Datei (Kunde)
const EIN_MAX_ANZAHL = 30;      // Dateien je Einsendung
const EIN_EXT = 'jpg|jpeg|png|webp|heic|heif|mp4|mov|m4v';

error_reporting(E_ALL);
ini_set('display_errors', '0');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');

function sw($s, $p) { return substr($s, 0, strlen($p)) === $p; }
function jout($data, $code = 200) {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function fail($msg, $code = 400) { jout(['ok' => false, 'message' => $msg], $code); }
function is_https() {
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
}
function clip($v, $max) {
    $v = trim((string)$v);
    $v = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $v);
    if ($v === null) $v = '';
    return function_exists('mb_substr') ? mb_substr($v, 0, $max) : substr($v, 0, $max);
}

// ---------- Ablage ----------
function data_dir() {
    static $d = null;
    if ($d !== null) return $d;
    $cands = [];
    $env = getenv('FREIGABE_DATA');
    if ($env) $cands[] = $env;
    $cands[] = dirname(__DIR__, 2) . '/freigabe-daten'; // neben httpdocs, nicht per Web erreichbar
    $cands[] = __DIR__ . '/_daten';                      // Ausweichort, wird per .htaccess gesperrt
    foreach ($cands as $c) {
        if ((is_dir($c) || @mkdir($c, 0750, true)) && is_writable($c)) {
            $d = $c;
            $rp = realpath($c);
            if ($rp !== false && sw($rp, realpath(__DIR__))) {
                @file_put_contents($c . '/.htaccess', "Require all denied\nOptions -Indexes\n");
            }
            return $d;
        }
    }
    fail('Die Ablage ist nicht beschreibbar.', 500);
}
function read_json($file, $default = []) {
    if (!is_file($file)) return $default;
    $d = json_decode((string)file_get_contents($file), true);
    return is_array($d) ? $d : $default;
}
function write_json($file, $data) {
    $dir = dirname($file);
    if (!is_dir($dir)) @mkdir($dir, 0750, true);
    $tmp = $file . '.tmp' . getmypid();
    file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
    rename($tmp, $file);
}
function valid_slug($s) { return (bool)preg_match('/^[a-z0-9][a-z0-9-]{0,39}$/', $s); }
function kdir($slug) { return data_dir() . '/kunden/' . $slug; }
function config() {
    $f = data_dir() . '/config.json';
    $c = read_json($f, []);
    if (empty($c['secret'])) { $c['secret'] = bin2hex(random_bytes(32)); $c['kunden'] = $c['kunden'] ?? []; write_json($f, $c); }
    if (!isset($c['kunden']) || !is_array($c['kunden'])) $c['kunden'] = [];
    return $c;
}
function save_config($c) { write_json(data_dir() . '/config.json', $c); }
function locked($slug, $fn) {
    $dir = kdir($slug);
    if (!is_dir($dir)) @mkdir($dir, 0750, true);
    $fp = fopen($dir . '/.lock', 'c');
    flock($fp, LOCK_EX);
    try { $r = $fn(); } finally { flock($fp, LOCK_UN); fclose($fp); }
    return $r;
}
function load_state($slug) {
    $s = read_json(kdir($slug) . '/state.json', []);
    foreach (['posts', 'kommentare', 'ereignisse', 'einreichungen'] as $k) if (!isset($s[$k]) || !is_array($s[$k])) $s[$k] = [];
    if (!isset($s['termine']) || !is_array($s['termine'])) $s['termine'] = [];
    if (!isset($s['texte']) || !is_array($s['texte'])) $s['texte'] = [];
    if (empty($s['next'])) $s['next'] = 1;
    return $s;
}
function save_state($slug, $s) { write_json(kdir($slug) . '/state.json', $s); }
function load_posts($slug) {
    $p = read_json(kdir($slug) . '/posts.json', []);
    if (!isset($p['posts']) || !is_array($p['posts'])) $p['posts'] = [];
    return $p;
}

// ---------- Schutz vor Raten ----------
function rl_file($key) { return sys_get_temp_dir() . '/sg-frg-' . hash('sha256', $key . 'sgfrg') . '.txt'; }
function rl_hits($key, $win) {
    $now = time(); $hits = [];
    $f = rl_file($key);
    if (is_file($f)) foreach (explode("\n", (string)file_get_contents($f)) as $t) if ($t !== '' && (int)$t > $now - $win) $hits[] = (int)$t;
    return $hits;
}
function rl_add($key, $win) { $h = rl_hits($key, $win); $h[] = time(); @file_put_contents(rl_file($key), implode("\n", $h)); }
function rl_clear($key) { @unlink(rl_file($key)); }
foreach (glob(sys_get_temp_dir() . '/sg-frg-*.txt') ?: [] as $f) if (@filemtime($f) < time() - 3600) @unlink($f);

// ---------- Anmeldung ----------
function cookie_name($slug) { return 'sgf_' . str_replace('-', '_', $slug); }
function pwfp($k) { return substr(hash('sha256', (string)($k['hash'] ?? '')), 0, 16); }
function cookie_sig($slug, $k, $secret, $exp) { return hash_hmac('sha256', $slug . '|' . $exp . '|' . pwfp($k), $secret); }
function set_login_cookie($slug, $k, $secret) {
    $exp = time() + COOKIE_DAYS * 86400;
    $v = $exp . '.' . cookie_sig($slug, $k, $secret, $exp);
    header('Set-Cookie: ' . cookie_name($slug) . '=' . $v . '; Expires=' . gmdate('D, d M Y H:i:s', $exp) . ' GMT; Max-Age=' . (COOKIE_DAYS * 86400) . '; Path=/freigabe/; HttpOnly; SameSite=Lax' . (is_https() ? '; Secure' : ''), false);
}
function clear_login_cookie($slug) {
    header('Set-Cookie: ' . cookie_name($slug) . '=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/freigabe/; HttpOnly; SameSite=Lax' . (is_https() ? '; Secure' : ''), false);
}
function logged_in($slug, $k, $secret) {
    $c = $_COOKIE[cookie_name($slug)] ?? '';
    if (!preg_match('/^(\d{9,12})\.([a-f0-9]{64})$/', $c, $m)) return false;
    if ((int)$m[1] < time()) return false;
    return hash_equals(cookie_sig($slug, $k, $secret, $m[1]), $m[2]);
}
function client_ip() { return $_SERVER['REMOTE_ADDR'] ?? ''; }
function body_json() {
    $raw = file_get_contents('php://input');
    $d = json_decode((string)$raw, true);
    return is_array($d) ? $d : [];
}
function require_xhr() {
    if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'sgf') fail('Ungültige Anfrage.', 400);
}

// ---------- Mail an uns ----------
function smtp_send($c, $to, $subject, $body) {
    $remote = ($c['secure'] === 'ssl' ? 'ssl://' : '') . $c['host'] . ':' . $c['port'];
    $fp = @stream_socket_client($remote, $en, $es, 15);
    if (!$fp) return false;
    stream_set_timeout($fp, 15);
    $read = function () use ($fp) { $r = ''; while (($l = fgets($fp, 515)) !== false) { $r .= $l; if (strlen($l) < 4 || $l[3] === ' ') break; } return $r; };
    $cmd = function ($s, $ok) use ($fp, $read) { fwrite($fp, $s . "\r\n"); return sw($read(), $ok); };
    if (!sw($read(), '220')) return false;
    if (!$cmd('EHLO sichtbar-gestalten.de', '250')) return false;
    if ($c['secure'] === 'tls') {
        if (!$cmd('STARTTLS', '220') || !stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) return false;
        if (!$cmd('EHLO sichtbar-gestalten.de', '250')) return false;
    }
    if (!$cmd('AUTH LOGIN', '334') || !$cmd(base64_encode($c['user']), '334') || !$cmd(base64_encode($c['pass']), '235')) return false;
    if (!$cmd('MAIL FROM:<' . $c['from'] . '>', '250') || !$cmd('RCPT TO:<' . $to . '>', '250') || !$cmd('DATA', '354')) return false;
    $h = "From: sichtbar gestalten Freigabe <{$c['from']}>\r\nTo: <$to>\r\nSubject: $subject\r\nDate: " . date('r') . "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n";
    fwrite($fp, $h . "\r\n" . chunk_split(base64_encode($body)) . "\r\n.\r\n");
    $ok = sw($read(), '250');
    fwrite($fp, "QUIT\r\n"); fclose($fp);
    return $ok;
}
function notify_mail($recipients, $subjectPlain, $body) {
    $cfgFile = dirname(__DIR__, 2) . '/kontakt-config.php';
    $cfg = is_file($cfgFile) ? @include $cfgFile : null;
    $subject = '=?UTF-8?B?' . base64_encode($subjectPlain) . '?=';
    $ok = false;
    foreach ($recipients as $to) {
        if (!filter_var($to, FILTER_VALIDATE_EMAIL)) continue;
        if (is_array($cfg) && isset($cfg['host'], $cfg['port'], $cfg['secure'], $cfg['user'], $cfg['pass'], $cfg['from'])) {
            $r = smtp_send($cfg, $to, $subject, $body);
        } else {
            $from = 'mail@sichtbar-gestalten.de';
            $h = "From: sichtbar gestalten Freigabe <$from>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64";
            $r = @mail($to, $subject, chunk_split(base64_encode($body)), $h, '-f' . $from);
        }
        $ok = $ok || $r;
    }
    return $ok;
}
function recipients_for($c, $slug) {
    if (!empty($c['kunden'][$slug]['keine_mail'])) return []; // z. B. eigene Seite: kein Mailversand, wir lesen admin_ereignisse
    $n = $c['kunden'][$slug]['notify'] ?? [];
    if (!is_array($n) || !$n) {
        $cfgFile = dirname(__DIR__, 2) . '/kontakt-config.php';
        $cfg = is_file($cfgFile) ? @include $cfgFile : null;
        $n = [is_array($cfg) && !empty($cfg['to']) ? $cfg['to'] : 'mail@sichtbar-gestalten.de'];
    }
    return $n;
}

// ---------- Beitraege und Stand ----------
function post_by_id($posts, $id) {
    foreach ($posts['posts'] as $p) if (($p['id'] ?? '') === $id) return $p;
    return null;
}
function effective_status($p, $state) {
    $s = $state['posts'][$p['id']] ?? null;
    if (!$s || empty($s['status'])) return [null, false];
    if (($s['rev'] ?? '') !== ($p['rev'] ?? '')) return [null, true]; // seit der Entscheidung geaendert
    return [$s['status'], false];
}
// Text, wie er jetzt gilt: vom Kunden geaenderte Fassung, solange sie zu unserem Originaltext passt
function caption_basis($p) { return md5((string)($p['caption'] ?? '')); }
function effective_caption($p, $state) {
    $t = $state['texte'][$p['id'] ?? ''] ?? null;
    if ($t && ($t['basis'] ?? '') === caption_basis($p) && isset($t['caption']) && $t['caption'] !== '') return [$t['caption'], $t];
    return [(string)($p['caption'] ?? ''), null];
}
// Wortweiser Vergleich zweier Texte (Original gegen geaenderte Fassung): Liste aus ['=', 'alt/gleich'], ['-', 'geloescht'], ['+', 'neu']
function wd_tokens($s) {
    $t = preg_split('/(\s+)/u', (string)$s, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY);
    return is_array($t) ? $t : [];
}
function word_diff($a, $b) {
    $x = wd_tokens($a); $y = wd_tokens($b); $n = count($x); $m = count($y);
    if ($n * $m > 4000000) return [['-', (string)$a], ['+', (string)$b]];
    $L = array_fill(0, $n + 1, array_fill(0, $m + 1, 0));
    for ($i = $n - 1; $i >= 0; $i--) for ($j = $m - 1; $j >= 0; $j--)
        $L[$i][$j] = $x[$i] === $y[$j] ? $L[$i + 1][$j + 1] + 1 : max($L[$i + 1][$j], $L[$i][$j + 1]);
    $ops = []; $del = ''; $ins = ''; $same = '';
    $flush = function () use (&$ops, &$del, &$ins, &$same) {
        if ($same !== '') { $ops[] = ['=', $same]; $same = ''; }
        if ($del !== '') { $ops[] = ['-', $del]; $del = ''; }
        if ($ins !== '') { $ops[] = ['+', $ins]; $ins = ''; }
    };
    $i = 0; $j = 0;
    while ($i < $n || $j < $m) {
        if ($i < $n && $j < $m && $x[$i] === $y[$j]) {
            if ($del !== '' || $ins !== '') { if ($del !== '') $ops[] = ['-', $del]; if ($ins !== '') $ops[] = ['+', $ins]; $del = ''; $ins = ''; }
            $same .= $x[$i]; $i++; $j++;
        } elseif ($j >= $m || ($i < $n && $L[$i + 1][$j] >= $L[$i][$j + 1])) {
            if ($same !== '') { $ops[] = ['=', $same]; $same = ''; }
            $del .= $x[$i]; $i++;
        } else {
            if ($same !== '') { $ops[] = ['=', $same]; $same = ''; }
            $ins .= $y[$j]; $j++;
        }
    }
    $flush();
    return $ops;
}
// Als Text: [-geloescht-]{+neu+}, damit es auch in einer Mail lesbar ist
function wd_text($ops) {
    $o = '';
    foreach ($ops as $op) $o .= $op[0] === '=' ? $op[1] : ($op[0] === '-' ? '[-' . $op[1] . '-]' : '{+' . $op[1] . '+}');
    return $o;
}
// Termin, wie er fuer diesen Beitrag jetzt gilt (Wunsch des Kunden, solange er zur aktuellen Fassung passt, sonst unser Vorschlag)
function eff_termin($p, $state) {
    $w = $state['termine'][$p['id'] ?? ''] ?? null;
    if ($w && ($w['rev'] ?? '') === ($p['rev'] ?? '')) return [(string)$w['datum'], (string)$w['uhr'], true];
    return [(string)($p['datum'] ?? ''), (string)($p['uhr'] ?? ''), false];
}
// Protokoll: alle Entscheidungen, Aenderungen und Nachrichten in zeitlicher Reihenfolge (aelteste zuerst)
function protokoll($state) {
    $typen = ['freigabe', 'zurueck', 'zuruecknahme', 'termin', 'text', 'kommentar', 'antwort', 'einreichung'];
    $out = [];
    foreach ($state['ereignisse'] as $e) {
        $typ = (string)($e['typ'] ?? '');
        if (!in_array($typ, $typen, true)) continue;
        $r = ['id' => $e['id'], 'ts' => $e['ts'], 'typ' => $typ, 'titel' => (string)($e['titel'] ?? ''), 'name' => (string)($e['name'] ?? ''),
            'text' => $typ === 'text' ? '' : (string)($e['text'] ?? '')];
        foreach (['datum', 'uhr', 'termin_datum', 'termin_uhr', 'termin_art', 'textfassung', 'diff', 'rev', 'anzahl'] as $k) if (isset($e[$k])) $r[$k] = $e[$k];
        $out[] = $r;
    }
    return $out;
}
const PROT_WAS = ['freigabe' => 'hat freigegeben', 'zurueck' => 'hat zurückgestellt', 'zuruecknahme' => 'hat auf „offen“ zurückgesetzt (Freigabe widerrufen)', 'termin' => 'hat den Termin geändert',
    'text' => 'hat den Text geändert', 'kommentar' => 'hat kommentiert', 'antwort' => 'hat geantwortet', 'einreichung' => 'hat neue Inhalte eingereicht'];
function protokoll_zeilen($liste) {
    $o = '';
    foreach ($liste as $r) {
        $wer = $r['typ'] === 'antwort' ? 'sichtbar gestalten' : ($r['name'] !== '' ? $r['name'] : 'Kunde');
        $o .= de_datum($r['ts']) . ' · ' . $wer . ' ' . (PROT_WAS[$r['typ']] ?? $r['typ']) . ($r['titel'] !== '' ? ' · ' . $r['titel'] : '') . "\n";
        if ($r['typ'] === 'freigabe' && !empty($r['termin_datum'])) $o .= '    Freigegebene Fassung: Termin ' . $r['termin_datum'] . ' ' . ($r['termin_uhr'] ?? '') . ' Uhr (' . (($r['termin_art'] ?? '') === 'wunsch' ? 'Wunsch des Kunden' : 'unser Vorschlag') . '), Text: ' . (($r['textfassung'] ?? '') === 'geaendert' ? 'vom Kunden geändert' : 'Originaltext') . (!empty($r['rev']) ? ', Fassung ' . $r['rev'] : '') . "\n";
        if ($r['typ'] === 'termin') $o .= '    ' . (!empty($r['datum']) ? 'Neuer Termin: ' . $r['datum'] . ' ' . ($r['uhr'] ?? '') . ' Uhr' : 'Wieder unser Vorschlag') . "\n";
        if ($r['typ'] === 'text' && !empty($r['diff'])) $o .= '    Änderung (markiert): ' . str_replace("\n", "\n    ", $r['diff']) . "\n";
        if ($r['text'] !== '') $o .= '    ' . ($r['typ'] === 'zurueck' ? 'Grund: ' : '') . str_replace("\n", "\n    ", $r['text']) . "\n";
    }
    return $o;
}

// ---------- Automatisch aktuell halten (nur wenn posts.json "auto" setzt: {"stand":true,"archiv":true}) ----------
function berlin_ts($datum, $uhr) {
    try { $d = new DateTime($datum . ' ' . $uhr, new DateTimeZone('Europe/Berlin')); return $d->getTimestamp(); } catch (Exception $e) { return null; }
}
// Letzter Kalendereintrag eines Beitrags als [Zeitstempel, 'JJJJ-MM-TT HH:MM'] oder null
function letzter_termin($kalender, $id) {
    $best = null;
    foreach ((array)$kalender as $e) {
        if (($e['post'] ?? '') !== $id) continue;
        $ts = berlin_ts((string)($e['datum'] ?? ''), (string)($e['uhr'] ?? ''));
        if ($ts !== null && ($best === null || $ts > $best[0])) $best = [$ts, $e['datum'] . ' ' . $e['uhr']];
    }
    return $best;
}
function counts($posts, $state) {
    $c = ['gesamt' => count($posts['posts']), 'frei' => 0, 'zurueck' => 0, 'offen' => 0];
    foreach ($posts['posts'] as $p) {
        list($st) = effective_status($p, $state);
        if ($st === 'frei') $c['frei']++; elseif ($st === 'zurueck') $c['zurueck']++; else $c['offen']++;
    }
    return $c;
}
function add_event(&$state, $typ, $post, $titel, $text, $name, $extra = []) {
    $state['ereignisse'][] = array_merge(['id' => $state['next']++, 'ts' => time(), 'typ' => $typ, 'post' => $post, 'titel' => $titel, 'text' => $text, 'name' => $name], $extra);
}
function de_datum($ts) {
    $tage = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
    $d = new DateTime('@' . $ts); $d->setTimezone(new DateTimeZone('Europe/Berlin'));
    return $tage[(int)$d->format('w')] . ', ' . $d->format('d.m.Y, H:i') . ' Uhr';
}

// ---------- Aufruf ----------
$a = (string)($_GET['a'] ?? '');
$slug = strtolower((string)($_GET['k'] ?? ''));

if (sw($a, 'admin_')) { require __DIR__ . '/admin.inc.php'; exit; }

if ($slug === '' || !valid_slug($slug)) { page_404(); }
$cfg = config();
if (!isset($cfg['kunden'][$slug])) { page_404(); }
$kunde = $cfg['kunden'][$slug];
$secret = $cfg['secret'];

function page_404() {
    http_response_code(404);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Nicht gefunden</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;color:#141a2e"><h1>Diese Seite gibt es nicht.</h1></body></html>';
    exit;
}

if ($a === '') {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header("Content-Security-Policy: default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    $v = max((int)@filemtime(__DIR__ . '/app.js'), (int)@filemtime(__DIR__ . '/app.css'));
    $name = htmlspecialchars((string)($kunde['name'] ?? 'Freigabe'), ENT_QUOTES, 'UTF-8');
    echo '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
        . '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="theme-color" content="#070a0f"><title>Freigabe · ' . $name . '</title>'
        . '<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/freigabe/app.css?v=' . $v . '"></head>'
        . '<body data-slug="' . htmlspecialchars($slug, ENT_QUOTES, 'UTF-8') . '" data-name="' . $name . '"><div id="app"></div>'
        . '<noscript><p style="padding:1.5rem;font-family:system-ui,sans-serif">Diese Seite braucht JavaScript.</p></noscript>'
        . '<script src="/freigabe/app.js?v=' . $v . '"></script></body></html>';
    exit;
}

// Anmelden / Abmelden
if ($a === 'login') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Ungültige Anfrage.', 405);
    require_xhr();
    $rk = 'login|' . client_ip() . '|' . $slug;
    if (count(rl_hits($rk, 900)) >= 6) fail('Zu viele Versuche. Bitte warte ein paar Minuten und versuche es dann noch einmal.', 429);
    $in = body_json();
    $pw = (string)($in['passwort'] ?? '');
    if (!empty($kunde['hash']) && $pw !== '' && password_verify($pw, $kunde['hash'])) {
        rl_clear($rk);
        set_login_cookie($slug, $kunde, $secret);
        locked($slug, function () use ($slug) { $s = load_state($slug); $s['letzter_login'] = time(); save_state($slug, $s); });
        jout(['ok' => true]);
    }
    rl_add($rk, 900);
    usleep(700000);
    fail('Das Passwort stimmt nicht.', 401);
}
if ($a === 'logout') { clear_login_cookie($slug); jout(['ok' => true]); }

// Ab hier nur mit Anmeldung
if (!logged_in($slug, $kunde, $secret)) { fail('Bitte melde dich an.', 401); }

if ($a === 'daten') {
    $posts = load_posts($slug); $state = load_state($slug);
    $auto = is_array($posts['auto'] ?? null) ? $posts['auto'] : [];
    $jetzt = time();
    if (!empty($auto['stand']) && preg_match('/^Stand:/u', (string)($posts['stand'] ?? ''))) $posts['stand'] = 'Stand: ' . de_datum($jetzt);
    // Beitraege, deren letzter Kalendertermin laenger als 30 Minuten zurueckliegt, gelten als veroeffentlicht und wandern ins Archiv
    $archiv = [];
    if (!empty($auto['archiv'])) {
        $sicht = [];
        foreach ($posts['posts'] as $p) {
            $lt = letzter_termin($posts['kalender'] ?? [], (string)($p['id'] ?? ''));
            if ($lt !== null && $lt[0] + 1800 < $jetzt) {
                list($st0) = effective_status($p, $state);
                $archiv[] = ['id' => $p['id'], 'label' => (string)($p['label'] ?? ''), 'titel' => (string)($p['titel'] ?? ''), 'status' => $st0, 'ende' => $lt[1]];
            } else $sicht[] = $p;
        }
        usort($archiv, function ($x, $y) { return strcmp($y['ende'], $x['ende']); });
        $posts['posts'] = $sicht;
    }
    $out = [];
    foreach ($posts['posts'] as $p) {
        list($st, $geaendert) = effective_status($p, $state);
        $p['status'] = $st; $p['geaendert'] = $geaendert;
        $p['status_ts'] = $st ? ($state['posts'][$p['id']]['ts'] ?? null) : null;
        $p['status_name'] = $st ? (string)($state['posts'][$p['id']]['name'] ?? '') : '';
        $p['wunsch'] = null;
        if (!empty($state['termine'][$p['id']]) && ($state['termine'][$p['id']]['rev'] ?? '') === ($p['rev'] ?? '')) $p['wunsch'] = $state['termine'][$p['id']];
        if (!empty($auto['archiv']) && !$st) {
            $tw = $p['wunsch'] ?: $p;
            $tt = berlin_ts((string)($tw['datum'] ?? ''), (string)($tw['uhr'] ?? ''));
            if ($tt !== null && $tt < $jetzt) $p['termin_vorbei'] = true;
        }
        $p['kommentare'] = [];
        foreach ($state['kommentare'] as $k) if (($k['post'] ?? '') === $p['id']) $p['kommentare'][] = $k;
        list($capEff, $capT) = effective_caption($p, $state);
        $p['caption_orig'] = (string)($p['caption'] ?? '');
        $p['text_geaendert'] = (bool)$capT;
        $p['text_von'] = $capT ? (string)($capT['name'] ?? '') : '';
        $p['text_ts'] = $capT ? ($capT['ts'] ?? null) : null;
        $p['caption'] = $capEff;
        unset($p['rev']);
        // Cache-Version je Bild (Änderungszeit der Datei), damit ausgetauschte Bilder sofort sichtbar werden
        if (!empty($p['bilder']) && is_array($p['bilder'])) {
            foreach ($p['bilder'] as $bi => $b) { $mf = kdir($slug) . '/medien/' . ($b['datei'] ?? ''); $p['bilder'][$bi]['v'] = is_file($mf) ? (int)filemtime($mf) : 0; }
        }
        $out[] = $p;
    }
    $allg = [];
    foreach ($state['kommentare'] as $k) if (($k['post'] ?? '') === 'allgemein') $allg[] = $k;
    jout(['ok' => true, 'kunde' => ['name' => $kunde['name'] ?? ''], 'intro' => $posts['intro'] ?? '', 'stand' => $posts['stand'] ?? '', 'logo' => $posts['logo'] ?? '',
        'hinweise' => $posts['hinweise'] ?? [], 'termin_hinweis' => $posts['termin_hinweis'] ?? '', 'fusszeile' => $posts['fusszeile'] ?? '', 'profil' => $posts['profil'] ?? null, 'kundeninfo' => $posts['kundeninfo'] ?? null, 'start' => $posts['start'] ?? null, 'kalender' => $posts['kalender'] ?? [], 'personen' => $posts['personen'] ?? [], 'einreichungen' => array_map(function ($e) { return ['ts' => $e['ts'], 'name' => $e['name'], 'text' => $e['text'], 'anzahl' => count($e['dateien'])]; }, $state['einreichungen']), 'posts' => $out, 'archiv' => $archiv, 'allgemein' => $allg, 'zahlen' => counts($posts, $state)]);
}

if ($a === 'protokoll') {
    $state = load_state($slug);
    jout(['ok' => true, 'kunde' => $kunde['name'] ?? '', 'eintraege' => array_reverse(protokoll($state))]);
}

if ($a === 'medium') {
    $f = (string)($_GET['f'] ?? '');
    if (!preg_match('/^[a-z0-9][a-z0-9._-]{0,80}\.(jpg|jpeg|png|webp|mp4)$/', $f)) { http_response_code(404); exit; }
    $path = kdir($slug) . '/medien/' . $f;
    if (!is_file($path)) { http_response_code(404); exit; }
    $ext = substr($f, strrpos($f, '.') + 1);
    $types = ['jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png', 'webp' => 'image/webp', 'mp4' => 'video/mp4'];
    $size = filesize($path); $start = 0; $end = $size - 1;
    header('Content-Type: ' . $types[$ext]);
    header('Accept-Ranges: bytes');
    header('Cache-Control: private, max-age=86400');
    header('Content-Disposition: inline; filename="' . $f . '"');
    if (!empty($_SERVER['HTTP_RANGE']) && preg_match('/bytes=(\d*)-(\d*)/', $_SERVER['HTTP_RANGE'], $m)) {
        if ($m[1] !== '') { $start = (int)$m[1]; if ($m[2] !== '') $end = min((int)$m[2], $size - 1); }
        elseif ($m[2] !== '') { $start = max(0, $size - (int)$m[2]); }
        if ($start > $end || $start >= $size) { http_response_code(416); header('Content-Range: bytes */' . $size); exit; }
        http_response_code(206);
        header('Content-Range: bytes ' . $start . '-' . $end . '/' . $size);
    }
    header('Content-Length: ' . ($end - $start + 1));
    $fp = fopen($path, 'rb'); fseek($fp, $start); $left = $end - $start + 1;
    while ($left > 0 && !feof($fp)) { $chunk = fread($fp, min(65536, $left)); if ($chunk === false) break; echo $chunk; $left -= strlen($chunk); }
    fclose($fp);
    exit;
}

// Text direkt bearbeiten (Kunde): speichert die neue Fassung, gibt aber nicht frei
if ($a === 'text') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Ungültige Anfrage.', 405);
    require_xhr();
    $in = body_json();
    $pid = (string)($in['post'] ?? '');
    $name = clip($in['name'] ?? '', 60);
    $neuText = str_replace(["\r\n", "\r"], "\n", (string)($in['caption'] ?? ''));
    $neuText = trim(preg_replace('/[ \t]+\n/', "\n", $neuText));
    if ($name === '') fail('Bitte wähle zuerst aus, wer du bist.');
    if ($neuText === '') fail('Der Text darf nicht leer sein.');
    if (function_exists('mb_strlen') ? mb_strlen($neuText) > 2200 : strlen($neuText) > 6600) fail('Der Text ist zu lang (Instagram erlaubt 2.200 Zeichen).');
    $posts = load_posts($slug);
    $p = post_by_id($posts, $pid);
    if (!$p) fail('Unbekannter Beitrag.');
    $res = locked($slug, function () use ($slug, $p, $pid, $name, $neuText) {
        $state = load_state($slug);
        $vorher = effective_caption($p, $state)[0];
        $orig = (string)($p['caption'] ?? '');
        if ($neuText === $vorher) return ['state' => $state, 'geaendert' => false, 'vorher' => $vorher];
        if ($neuText === trim($orig)) unset($state['texte'][$pid]);
        else $state['texte'][$pid] = ['caption' => $neuText, 'basis' => caption_basis($p), 'ts' => time(), 'name' => $name];
        // Schon freigegeben? Dann muss die neue Fassung erneut freigegeben werden
        if (!empty($state['posts'][$pid]['status'])) $state['posts'][$pid] = ['status' => null, 'rev' => $p['rev'] ?? '', 'ts' => time(), 'name' => $name];
        $diff = $neuText === trim($orig) ? '' : wd_text(word_diff($orig, $neuText)); // Unterschied zu unserem Originaltext
        add_event($state, 'text', $pid, trim(($p['label'] ?? '') . ' ' . ($p['titel'] ?? '')), $neuText, $name, $diff !== '' ? ['diff' => $diff] : ['diff' => '', 'zurueckgesetzt' => true]);
        save_state($slug, $state);
        return ['state' => $state, 'geaendert' => true, 'vorher' => $vorher, 'diff' => $diff];
    });
    $z = counts($posts, $res['state']);
    if ($res['geaendert']) {
        $cfg2 = config(); $kn = $cfg2['kunden'][$slug]['name'] ?? $slug;
        $titel = trim(($p['label'] ?? '') . ' ' . ($p['titel'] ?? ''));
        $body = "$kn: Bei $titel wurde der Text geändert (noch nicht freigegeben).\r\nVon: $name\r\n"
            . ($res['diff'] !== '' ? "\r\nÄnderungen gegenüber unserem Originaltext (gelöscht = [-so-], neu = {+so+}):\r\n" . str_replace("\n", "\r\n", $res['diff']) . "\r\n" : "\r\nDer Text ist wieder unser Originaltext.\r\n")
            . "\r\nNeue Fassung:\r\n" . str_replace("\n", "\r\n", $neuText)
            . "\r\n\r\nVorherige Fassung:\r\n" . str_replace("\n", "\r\n", $res['vorher']) . "\r\n\r\nZeit: " . de_datum(time()) . "\r\n";
        $ok = notify_mail(recipients_for($cfg2, $slug), "Freigabe $kn: " . ($p['label'] ?? 'Beitrag') . ' Text geändert', $body);
    } else $ok = true;
    jout(['ok' => true, 'geaendert' => $res['geaendert'], 'benachrichtigt' => $ok, 'zahlen' => $z]);
}

if ($a === 'aktion' || $a === 'kommentar') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Ungültige Anfrage.', 405);
    require_xhr();
    $in = body_json();
    $pid = (string)($in['post'] ?? '');
    $text = clip($in['text'] ?? '', 2000);
    $name = clip($in['name'] ?? '', 60);
    $aktion = $a === 'aktion' ? (string)($in['aktion'] ?? '') : 'kommentar';
    if (!in_array($aktion, ['freigeben', 'zurueckstellen', 'zuruecknehmen', 'kommentar', 'termin'], true)) fail('Unbekannte Aktion.');
    $wDatum = ''; $wUhr = '';
    if ($aktion === 'termin') {
        $wDatum = (string)($in['datum'] ?? ''); $wUhr = (string)($in['uhr'] ?? '');
        if ($wDatum !== '' || $wUhr !== '') {
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $wDatum) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $wUhr)) fail('Bitte wähle Datum und Uhrzeit.');
            $dt = DateTime::createFromFormat('Y-m-d H:i', $wDatum . ' ' . $wUhr, new DateTimeZone('Europe/Berlin'));
            if (!$dt || $dt->format('Y-m-d') !== $wDatum) fail('Das Datum ist ungültig.');
            if ($dt->getTimestamp() < time() + 1800) fail('Der Termin muss in der Zukunft liegen.');
            if ($dt->getTimestamp() > time() + 400 * 86400) fail('Der Termin liegt zu weit in der Zukunft.');
        }
    }
    $posts = load_posts($slug);
    if ($pid === 'allgemein') { if ($aktion !== 'kommentar') fail('Unbekannter Beitrag.'); $p = ['id' => 'allgemein', 'titel' => 'Allgemeine Nachricht', 'label' => '']; }
    else { $p = post_by_id($posts, $pid); if (!$p) fail('Unbekannter Beitrag.'); }
    if ($aktion === 'kommentar' && $text === '') fail('Bitte schreibe einen Text.');
    if ($aktion === 'zurueckstellen' && $text === '') fail('Bitte schreibe kurz, was wir ändern sollen.');
    $res = locked($slug, function () use ($slug, $p, $pid, $aktion, $text, $name, $posts, $wDatum, $wUhr) {
        $state = load_state($slug);
        $typ = $aktion === 'freigeben' ? 'freigabe' : ($aktion === 'zurueckstellen' ? 'zurueck' : ($aktion === 'zuruecknehmen' ? 'zuruecknahme' : ($aktion === 'termin' ? 'termin' : 'kommentar')));
        if ($aktion === 'termin') {
            if ($wDatum === '') unset($state['termine'][$pid]);
            else $state['termine'][$pid] = ['datum' => $wDatum, 'uhr' => $wUhr, 'rev' => $p['rev'] ?? '', 'ts' => time(), 'name' => $name];
            // Wurde der Beitrag schon freigegeben, muss der neue Termin erneut freigegeben werden
            if (!empty($state['posts'][$pid]['status']) && $state['posts'][$pid]['status'] === 'frei') $state['posts'][$pid] = ['status' => null, 'rev' => $p['rev'] ?? '', 'ts' => time(), 'name' => $name];
        } elseif ($aktion !== 'kommentar') {
            $state['posts'][$pid] = ['status' => $aktion === 'freigeben' ? 'frei' : ($aktion === 'zurueckstellen' ? 'zurueck' : null), 'rev' => $p['rev'] ?? '', 'ts' => time(), 'name' => $name];
        }
        $kid = null;
        if ($text !== '') {
            $kid = $state['next']++;
            $state['kommentare'][] = ['id' => $kid, 'post' => $pid, 'art' => 'kunde', 'text' => $text, 'name' => $name, 'ts' => time(), 'aktion' => $typ];
        }
        $extra = [];
        if ($aktion === 'termin') $extra = ['datum' => $wDatum, 'uhr' => $wUhr];
        elseif ($aktion === 'freigeben' && $pid !== 'allgemein') {
            // Festhalten, was genau freigegeben wurde (Termin, Textfassung, Stand des Beitrags)
            list($fd, $fu, $fw) = eff_termin($p, $state);
            $extra = ['termin_datum' => $fd, 'termin_uhr' => $fu, 'termin_art' => $fw ? 'wunsch' : 'vorschlag', 'textfassung' => effective_caption($p, $state)[1] ? 'geaendert' : 'original', 'rev' => (string)($p['rev'] ?? '')];
        }
        add_event($state, $typ, $pid, trim(($p['label'] ?? '') . ' ' . ($p['titel'] ?? '')), $text, $name, $extra);
        save_state($slug, $state);
        return ['state' => $state, 'typ' => $typ];
    });
    $state = $res['state']; $z = counts($posts, $state);
    $cfg2 = config(); $kn = $cfg2['kunden'][$slug]['name'] ?? $slug;
    $titel = trim(($p['label'] ?? '') . ' ' . ($p['titel'] ?? ''));
    $was = ['freigabe' => 'freigegeben', 'zurueck' => 'zurückgestellt', 'zuruecknahme' => 'auf „offen“ zurückgesetzt', 'kommentar' => 'kommentiert', 'termin' => 'mit neuem Termin versehen'][$res['typ']];
    // Termin, wie er jetzt gilt (Wunsch des Kunden oder unser Vorschlag)
    $tw = $state['termine'][$pid] ?? null;
    $terminZeile = '';
    if ($pid !== 'allgemein') {
        $tag = function ($d) { $t = ['Sonntag','Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag']; $x = DateTime::createFromFormat('Y-m-d', $d); return $x ? $t[(int)$x->format('w')] . ', ' . $x->format('d.m.Y') : $d; };
        $terminZeile = $tw ? 'Termin (Wunsch des Kunden): ' . $tag($tw['datum']) . ', ' . $tw['uhr'] . " Uhr\r\n"
            : 'Termin (unser Vorschlag): ' . $tag((string)($p['datum'] ?? '')) . ', ' . ($p['uhr'] ?? '') . " Uhr\r\n";
    }
    $body = "$kn: $titel wurde $was.\r\n"
        . $terminZeile
        . ($name !== '' ? "Von: $name\r\n" : '')
        . ($text !== '' ? "\r\n" . ($aktion === 'zurueckstellen' ? 'Grund fürs Zurückstellen' : 'Kommentar') . ":\r\n" . str_replace(["\r\n", "\n"], "\r\n", $text) . "\r\n" : '')
        . "\r\nStand: {$z['frei']} von {$z['gesamt']} freigegeben, {$z['zurueck']} zurückgestellt, {$z['offen']} offen.\r\n"
        . 'Zeit: ' . de_datum(time()) . "\r\n";
    $subj = "Freigabe $kn: " . ($p['label'] ?? 'Nachricht') . ' ' . $was;
    $ok = notify_mail(recipients_for($cfg2, $slug), $subj, $body);
    jout(['ok' => true, 'benachrichtigt' => $ok, 'zahlen' => $z]);
}

// ---------- Neue Inhalte einreichen (Text, Fotos, Videos) ----------
// Dateien kommen in Teilen (roher Body, wegen post_max_size): ?a=einreichen_teil&u=<16 hex>&n=<Nr>&ext=&teil=&von=&gr=<Bytes gesamt>
function ein_tmp($slug, $u) { return kdir($slug) . '/eingang/_tmp/' . $u; }
function ein_magic_ok($path, $ext) {
    $h = (string)@file_get_contents($path, false, null, 0, 16);
    if ($ext === 'jpg' || $ext === 'jpeg') return substr($h, 0, 3) === "\xFF\xD8\xFF";
    if ($ext === 'png') return substr($h, 0, 8) === "\x89PNG\r\n\x1a\n";
    if ($ext === 'webp') return substr($h, 0, 4) === 'RIFF' && substr($h, 8, 4) === 'WEBP';
    return substr($h, 4, 4) === 'ftyp'; // heic, heif, mp4, mov, m4v
}
if ($a === 'einreichen_teil') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Ungültige Anfrage.', 405);
    require_xhr();
    $u = (string)($_GET['u'] ?? ''); $n = (int)($_GET['n'] ?? -1); $ext = strtolower((string)($_GET['ext'] ?? ''));
    $teil = (int)($_GET['teil'] ?? -1); $von = (int)($_GET['von'] ?? 0); $gr = (int)($_GET['gr'] ?? 0);
    if (!preg_match('/^[a-f0-9]{16}$/', $u) || $n < 0 || $n >= EIN_MAX_ANZAHL) fail('Ungültige Anfrage.');
    if (!preg_match('/^(' . EIN_EXT . ')$/', $ext)) fail('Dieser Dateityp geht leider nicht. Erlaubt sind Fotos (JPG, PNG, HEIC, WEBP) und Videos (MP4, MOV).');
    if ($gr < 1 || $gr > EIN_MAX_DATEI) fail('Die Datei ist zu groß (höchstens 500 MB).');
    if ($von < 1 || $von > 400 || $teil < 0 || $teil >= $von) fail('Teilangabe ungültig.');
    $rk = 'ein|' . client_ip() . '|' . $slug;
    if ($teil === 0) { if (count(rl_hits($rk, 3600)) >= 300) fail('Zu viele Dateien in kurzer Zeit. Bitte später noch einmal.', 429); rl_add($rk, 3600); }
    $dir = ein_tmp($slug, $u);
    if (!is_dir($dir)) @mkdir($dir, 0750, true);
    $part = $dir . '/' . $n . '.' . $ext . '.part';
    $data = file_get_contents('php://input');
    if ($data === false || $data === '') fail('Leerer Teil.');
    if ($teil === 0) @unlink($part);
    elseif (!is_file($part)) fail('Vorheriger Teil fehlt. Bitte noch einmal senden.');
    clearstatcache(true, $part);
    $bis = is_file($part) ? (int)filesize($part) : 0;
    if ($bis + strlen($data) > $gr) { @unlink($part); fail('Die Datei kam nicht vollständig an. Bitte noch einmal senden.'); }
    file_put_contents($part, $data, FILE_APPEND | LOCK_EX);
    if ($teil < $von - 1) jout(['ok' => true]);
    clearstatcache(true, $part);
    if ((int)filesize($part) !== $gr) { @unlink($part); fail('Die Datei kam nicht vollständig an. Bitte noch einmal senden.'); }
    if (!ein_magic_ok($part, $ext)) { @unlink($part); fail('Die Datei sieht nicht wie ein Foto oder Video aus.'); }
    rename($part, $dir . '/' . $n . '.' . $ext);
    jout(['ok' => true, 'fertig' => true]);
}
if ($a === 'einreichen') {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Ungültige Anfrage.', 405);
    require_xhr();
    $in = body_json();
    $u = (string)($in['u'] ?? '');
    $text = clip($in['text'] ?? '', 4000);
    $name = clip($in['name'] ?? '', 60);
    $liste = is_array($in['dateien'] ?? null) ? $in['dateien'] : [];
    if (!preg_match('/^[a-f0-9]{16}$/', $u)) fail('Ungültige Anfrage.');
    if ($name === '') fail('Bitte wähle zuerst aus, wer du bist.');
    if ($text === '' && !$liste) fail('Bitte schreibe einen Text oder wähle Fotos oder Videos aus.');
    if (count($liste) > EIN_MAX_ANZAHL) fail('Zu viele Dateien auf einmal.');
    $tmp = ein_tmp($slug, $u);
    $dateien = [];
    foreach ($liste as $d) {
        $n = (int)($d['n'] ?? -1); $ext = strtolower((string)($d['ext'] ?? ''));
        if (!preg_match('/^(' . EIN_EXT . ')$/', $ext)) fail('Dateityp nicht erlaubt.');
        $p = $tmp . '/' . $n . '.' . $ext;
        if (!is_file($p)) fail('Eine Datei fehlt. Bitte noch einmal senden.');
        $orig = clip(preg_replace('/[^\p{L}\p{N} ._()-]/u', '_', (string)($d['name'] ?? '')), 120);
        $dateien[] = ['datei' => $n . '.' . $ext, 'name' => $orig, 'bytes' => (int)filesize($p)];
    }
    $id = gmdate('Ymd-His') . '-' . $u;
    $ziel = kdir($slug) . '/eingang/' . $id;
    @mkdir(dirname($ziel), 0750, true);
    if (is_dir($tmp)) { if (!rename($tmp, $ziel)) fail('Speichern fehlgeschlagen.', 500); } else { @mkdir($ziel, 0750, true); }
    foreach (glob($ziel . '/*.part') ?: [] as $x) @unlink($x);
    write_json($ziel . '/info.json', ['id' => $id, 'ts' => time(), 'name' => $name, 'text' => $text, 'dateien' => $dateien]);
    locked($slug, function () use ($slug, $id, $name, $text, $dateien) {
        $state = load_state($slug);
        $state['einreichungen'][] = ['id' => $id, 'ts' => time(), 'name' => $name, 'text' => $text, 'dateien' => $dateien];
        add_event($state, 'einreichung', '', 'Neue Inhalte eingereicht', $text, $name, ['einreichung' => $id, 'anzahl' => count($dateien)]);
        save_state($slug, $state);
    });
    $cfg2 = config(); $kn = $cfg2['kunden'][$slug]['name'] ?? $slug;
    $mb = 0; $zeilen = '';
    foreach ($dateien as $d) { $mb += $d['bytes']; $zeilen .= '- ' . ($d['name'] !== '' ? $d['name'] : $d['datei']) . ' (' . number_format($d['bytes'] / 1048576, 1, ',', '.') . " MB)\r\n"; }
    $body = "$kn hat neue Inhalte eingereicht.\r\n" . "Von: $name\r\n"
        . ($text !== '' ? "\r\nText:\r\n" . str_replace(["\r\n", "\n"], "\r\n", $text) . "\r\n" : '')
        . "\r\nDateien (" . count($dateien) . ', zusammen ' . number_format($mb / 1048576, 1, ',', '.') . " MB):\r\n" . ($zeilen !== '' ? $zeilen : "- keine\r\n")
        . "\r\nAblage auf dem Server: eingang/$id (Claude holt die Dateien ab).\r\n"
        . 'Zeit: ' . de_datum(time()) . "\r\n";
    $ok = notify_mail(recipients_for($cfg2, $slug), "Freigabe $kn: neue Inhalte eingereicht (" . count($dateien) . ' Dateien)', $body);
    jout(['ok' => true, 'benachrichtigt' => $ok]);
}

fail('Unbekannte Anfrage.', 404);
