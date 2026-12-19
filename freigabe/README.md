# Freigabe-Seiten (sichtbar gestalten)

Kunden sehen unter `/freigabe/<kunde>` (Passwort) ihre geplanten Beitraege, geben jeden einzeln frei oder stellen ihn zurueck,
schreiben Kommentare und koennen einen anderen Termin vorschlagen. Jede Aktion geht per Mail an uns und wird gespeichert.

Im Repo liegt nur Code. Passwort-Hashes, Beitraege, Bilder und Kommentare liegen nur auf dem Server
(`freigabe-daten/` neben `httpdocs`, sonst `freigabe/_daten/` mit Sperre). Nichts davon gehoert ins Repo.

Verwaltung (Token in `/mnt/project-files/sichtbar-gestalten/freigabe/ADMIN-TOKEN.txt`, Kopfzeile `X-Token`):
`admin_info`, `admin_kunde`, `admin_upload`, `admin_beitraege`, `admin_ereignisse`, `admin_antwort`, `admin_reset`, `admin_loeschen`.
