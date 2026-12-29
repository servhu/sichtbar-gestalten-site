# Freigabe-Seiten (sichtbar gestalten)

Kunden sehen unter `/freigabe/<kunde>` (Passwort) ihre geplanten Beitraege, geben jeden einzeln frei oder stellen ihn zurueck,
schreiben Kommentare und koennen einen anderen Termin vorschlagen. Jede Aktion geht per Mail an uns und wird gespeichert.

Im Repo liegt nur Code. Passwort-Hashes, Beitraege, Bilder und Kommentare liegen nur auf dem Server
(`freigabe-daten/` neben `httpdocs`, sonst `freigabe/_daten/` mit Sperre). Nichts davon gehoert ins Repo.

Verwaltung (Token in `/mnt/project-files/sichtbar-gestalten/freigabe/ADMIN-TOKEN.txt`, Kopfzeile `X-Token`):
`admin_info`, `admin_kunde`, `admin_upload`, `admin_beitraege`, `admin_anhaengen`, `admin_kalender`, `admin_korrektur`, `admin_ereignisse`, `admin_antwort`, `admin_reset`, `admin_loeschen`.

`admin_korrektur` (POST `{k, posts:[{id, label?, titel?, datum?, uhr?, caption?, hinweis?}], seite:{intro?, stand?, hinweise?, personen?}}`) ändert nur die genannten Felder. Nur geänderte Beiträge müssen neu freigegeben werden, der vorherige Stand wird auf dem Server gesichert.

## Veröffentlichen

Seit 20.12.2026 geht jeder Push auf main per GitHub-Webhook automatisch live (Plesk-Repo „sichtbar-gestalten-neu.git“, Deployment automatisch nach /httpdocs). „Pull now“ ist nur noch nötig, wenn der Webhook ausfällt.

## Neue Inhalte einreichen (Kunde)

Knopf „Neue Inhalte einreichen“ auf Start und Übersicht (groß, wenn alles freigegeben ist). Text + bis 30 Fotos/Videos je 500 MB, Upload in 4-MB-Teilen (`a=einreichen_teil`, dann `a=einreichen`). Ablage: `kunden/<slug>/eingang/<JJJJMMTT-hhmmss>-<id>/` mit `info.json`. Mail an uns, Ereignis `einreichung`.
Abholen: `a=admin_eingang&k=…` (Liste), `a=admin_eingang_datei&k=…&id=…&f=0.jpg` (Datei).

## Kurze Adresse und Zusatzfelder (29.12.2026)

`/meinkanaele` (Rewrite in der Root-.htaccess) zeigt dasselbe wie `/freigabe/meinkanaele`. Kunde `meinkanaele` ist unsere eigene Freigabeseite fuer die Mein-Kanaele (`keine_mail:true` bei `admin_kunde` = keine Mails, Auswertung nur ueber `admin_ereignisse`).
Optionale Beitragsfelder: `profil{name,bild}` (Kanal-Avatar/-Name je Beitrag), `wa` (Text fuer den WhatsApp-Kanal, nur lesen), `notizen[]` (+ `notizen_titel`, Ausklapper „Hinweise und Quellen“). Seitenebene `start.handle` / `start.kanal_titel` ueberschreiben die Instagram-Karte auf der Startseite.
`admin_inhalt` (GET) liest posts.json (Beitraege, Kalender, Seitenfelder). `admin_beitrag_loeschen` (POST `{k, ids:[...]}`) nimmt Beitraege samt Kalendereintraegen aus der Liste.
