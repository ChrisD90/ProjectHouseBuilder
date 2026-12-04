# Vollständig erreichbare PDF-Vorschau

Die gemeinsame Vorschau in Angeboten und Rechnungen gleicht die CSS-Skalierung
der App am PDF-iframe aus. Der native Chromium-Viewer berechnete darunter seine
Scrollgrenze zu kurz: Trotz gemeldetem Scrollende fehlte ein Teil der letzten Seite.
Die übrige Oberfläche behält ihre gewählte Darstellungsdichte.

Seitlich angeheftete Vorschauen begrenzen ihre Höhe anhand des sichtbaren Bereichs,
übergeordneter Scrollcontainer und einer überlagernden Speicherleiste. Die Anpassung
reagiert auf Größenänderungen und Scrollen. Untereinander angeordnete mobile
Vorschauen behalten ihren normalen Seiten-Scrollbereich. Originaldateien und
Buchungsabläufe werden nicht verändert.

`tests/browser_pdf_scroll.cjs` verwendet ein dreiseitiges Test-PDF in einer isolierten
Datenbank. Geprüft werden der Abstand zur Speicherleiste, die tatsächliche gerenderte
Markierung am Seitenende, Fenster-/Dichteänderungen, mobile Darstellung und die
Rechnungsvorschau. Der Test reproduziert die Überlagerung vor der Korrektur.
