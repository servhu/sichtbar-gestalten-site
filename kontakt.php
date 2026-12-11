<?php
// Kontaktformular sichtbar-gestalten.de: nimmt POST an, antwortet mit JSON.
// Versand per SMTP, wenn kontakt-config.php eine Ebene ueber httpdocs liegt, sonst per PHP mail() des Servers.
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

function sw($s, $p) { return substr($s, 0, strlen($p)) === $p; }
function out($ok, $msg, $code = 200) {
    http_response_code($code);
    echo json_encode(['ok' => $ok, 'message' => $msg], JSON_UNESCAPED_UNICODE);
    exit;
}
$FALLBACK = 'Bitte schreiben Sie direkt an mail@sichtbar-gestalten.de.';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') out(false, 'Ungültige Anfrage.', 405);

$cfgFile = dirname(__DIR__) . '/kontakt-config.php';
$cfg = is_file($cfgFile) ? require $cfgFile : null; // host, port, secure (ssl|tls), user, pass, from, to

// Spam: Honigtopf, zu schnell abgeschickt, fehlendes JS
if (trim((string)($_POST['website'] ?? '')) !== '') out(true, 'Danke, Ihre Anfrage ist angekommen.');
if (($_POST['js'] ?? '') !== '1' || (int)($_POST['dt'] ?? 0) < 3000) out(false, 'Das ging zu schnell. Bitte versuchen Sie es noch einmal.', 400);

// Einfaches Limit: max. 5 Anfragen pro Stunde je IP (nur Hash der IP, Datei im Temp-Ordner)
$rl = sys_get_temp_dir() . '/sg-kontakt-' . hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . 'sg') . '.txt';
$now = time(); $hits = [];
// Alte Prüfwerte nach einer Stunde löschen
foreach (glob(sys_get_temp_dir() . '/sg-kontakt-*.txt') ?: [] as $f) if (@filemtime($f) < $now - 3600) @unlink($f);
if (is_file($rl)) foreach (explode("\n", (string)file_get_contents($rl)) as $t) if ($t !== '' && (int)$t > $now - 3600) $hits[] = (int)$t;
if (count($hits) >= 5) out(false, 'Zu viele Anfragen. ' . $FALLBACK, 429);

function field($k, $max) {
    $v = trim((string)($_POST[$k] ?? ''));
    $v = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/', '', $v);
    if ($v === null) $v = '';
    return function_exists('mb_substr') ? mb_substr($v, 0, $max) : substr($v, 0, $max);
}
$who = field('who', 60); $topic = field('topic', 80); $name = field('name', 100);
$org = field('organisation', 150); $paket = field('paket', 120); $email = field('email', 150);
$phone = field('telefon', 40); if ($phone === '') $phone = field('phone', 40);
$msg = field('nachricht', 5000); if ($msg === '') $msg = field('message', 5000);
if ($who === '') $who = '-'; if ($topic === '') $topic = ($paket !== '' ? 'Paket ' . $paket : 'Kontakt');

if ($name === '' || strlen($msg) < 10) out(false, 'Bitte füllen Sie alle Pflichtfelder aus.', 400);
if (!filter_var($email, FILTER_VALIDATE_EMAIL) || preg_match('/[\r\n]/', $email . $name)) out(false, 'Bitte prüfen Sie Ihre E-Mail-Adresse.', 400);
if (($_POST['consent'] ?? '') !== '1') out(false, 'Bitte stimmen Sie der Datenschutzerklärung zu.', 400);

$subject = '=?UTF-8?B?' . base64_encode('Anfrage über sichtbar-gestalten.de: ' . $topic) . '?=';
$body = "Neue Anfrage über das Formular\r\n\r\nIch bin: $who\r\nEs geht um: $topic\r\nPaket: $paket\r\nName: $name\r\nOrganisation: $org\r\nE-Mail: $email\r\nTelefon: $phone\r\n\r\nNachricht:\r\n" . str_replace(["\r\n", "\n"], "\r\n", $msg) . "\r\n";

function smtp_send($c, $subject, $body, $replyTo, $replyName) {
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
    if (!$cmd('MAIL FROM:<' . $c['from'] . '>', '250') || !$cmd('RCPT TO:<' . $c['to'] . '>', '250') || !$cmd('DATA', '354')) return false;
    $h = "From: sichtbar gestalten Formular <{$c['from']}>\r\nTo: <{$c['to']}>\r\nReply-To: =?UTF-8?B?" . base64_encode($replyName) . "?= <$replyTo>\r\nSubject: $subject\r\nDate: " . date('r') . "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n";
    $data = $h . "\r\n" . chunk_split(base64_encode($body));
    fwrite($fp, $data . "\r\n.\r\n");
    $ok = sw($read(), '250');
    fwrite($fp, "QUIT\r\n"); fclose($fp);
    return $ok;
}

function mail_send($subject, $body, $replyTo, $replyName) {
    $from = 'mail@sichtbar-gestalten.de';
    $h = "From: sichtbar gestalten Formular <$from>\r\nReply-To: =?UTF-8?B?" . base64_encode($replyName) . "?= <$replyTo>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64";
    return @mail($from, $subject, chunk_split(base64_encode($body)), $h, '-f' . $from);
}

$sent = is_array($cfg) ? smtp_send($cfg, $subject, $body, $email, $name) : mail_send($subject, $body, $email, $name);
if (!$sent) out(false, 'Das Senden hat nicht geklappt. ' . $FALLBACK, 502);

$hits[] = $now; @file_put_contents($rl, implode("\n", $hits));
out(true, 'Danke, Ihre Anfrage ist angekommen. Wir melden uns in der Regel innerhalb eines Werktags.');
