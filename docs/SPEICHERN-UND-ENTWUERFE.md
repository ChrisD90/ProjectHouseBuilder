# Speichern und Wiederherstellen

Die gemeinsame Statusanzeige unterscheidet offene Änderungen, laufendes Speichern,
abgeschlossene Speicherung und Fehler. Eine lokale Sicherung wird ausdrücklich als
„lokal gesichert“ bezeichnet: Sie ist keine fachliche Speicherung oder Buchung.
Bestehende Bestätigungen für Zahlungen, Storno und Mittelabrufe bleiben unverändert.

## Automatische Wiederherstellung

Ungespeicherte Eingaben werden nach kurzer Schreibpause im Browser gesichert,
zusätzlich beim Ausblenden/Verlassen der Seite. Das gilt für Angebotsangaben,
Angebotspositionen, manuelle Angebotserfassung, Rechnungsdaten, To-dos/Notizen,
Termine, Räume, Eigenleistungen und Finanzszenarien. Ein gefundener Entwurf wird
angeboten, aber niemals automatisch übernommen. Bei Konflikten mit dem aktuellen
Datenstand ist eine ausdrückliche Bestätigung nötig. Nur tatsächlich geänderte
Eingaben werden übernommen; aktuelle IDs/Revisionskennungen bleiben erhalten.

Die Schlüssel trennen Projekt und Datensatz. Verschiedene Fenster schreiben in
getrennte Sicherungsplätze. Erfolgreiches Speichern entfernt die eigene lokale
Sicherung; fremde Fensterentwürfe werden dadurch nicht stillschweigend gelöscht.
Die Löschung eines Datensatzes entfernt zugehörige lokale Sicherungen bei den
geöffneten Browserfenstern. Bisher manuell in der Anwendung gesicherte Entwürfe
werden nicht verändert.

Lokale Sicherungen sind auf denselben Browser und dieselbe App-Adresse beschränkt
und gehören nicht zum Projektbackup. Dateiauswahlen können nicht gesichert werden;
bereits hochgeladene Dokumente bleiben im bisherigen Dokumentenspeicher erhalten.
Bei gesperrtem oder vollem Browserspeicher erscheint ein Hinweis, regulär zu speichern.
Es werden keine automatischen Finanzbuchungen oder Schreibwiederholungen ausgelöst.

## Abhängige Ansichten

Der gemeinsame Request-Transport meldet erfolgreiche Änderungen mit Projekt,
API-Pfad und Vorgangskennung. `data-sync.tsx` beschreibt zentral die abhängigen
Abfragen für Angebote, Belege, Finanzierung, Kalender, Stunden, Eigenleistungen,
To-dos, Dokumente, Förderungen und Fotos. Zusammengehörige Ereignisse werden
gebündelt und zwischen gleichartigen Fenstern übertragen. Nachrichten aus anderen
Projekten aktualisieren nur die globale Projektübersicht. Formulare werden nicht
neu geladen und ungespeicherte Eingaben bleiben erhalten.

Native Speicherabläufe können dieselbe Aktualisierung abwarten. Die gemeinsamen
Foto-, To-do-, Stunden-, Raum-, Kalender- und Eigenleistungsabläufe nutzen diese
Methode statt eigener Listen von Cache-Abhängigkeiten. Eingebettete Formulare
melden ihre Änderungen an dieselbe Zentrale statt pauschal sämtliche Abfragen
zu invalidieren. Reine Vorschauen und ChatGPT-Anfragen erzeugen keine solchen
fachlichen Änderungsereignisse.

Keine Datenbankmigration erforderlich. Geprüft werden Wiederherstellung ohne
Buchung, Konflikterkennung, aktuelle Revisionen, getrennte Sicherungsplätze und
der Schutz der Eingaben nach einem fehlgeschlagenen Speicherversuch.
