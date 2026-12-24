<?php
// Einmalig: zwei Bilder aus der Kurzablage /ramp/ uebernehmen (wird direkt danach wieder geloescht)
header('Content-Type: text/plain; charset=utf-8');
$ramp = dirname(__DIR__, 2) . '/ramp/';
foreach (['20261224-2c93cb797ceb914b.png' => 'foto-1.png', '20261224-530e7551c7c98db1.png' => 'foto-2.png'] as $von => $nach) {
    $ok = is_file($ramp . $von) && copy($ramp . $von, __DIR__ . '/' . $nach);
    echo $nach, ' ', $ok ? md5_file(__DIR__ . '/' . $nach) : 'fehlt', "\n";
}
