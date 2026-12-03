# Refactoring Dezember 2026

Die bestehende Oberfläche und die fachlichen Buchungsabläufe bleiben erhalten.
Der Durchgang konzentriert sich auf konkrete Speicher- und Ladeprobleme.

- `useAsyncAction` vereinheitlicht die Ablaufsteuerung in Kalender, Räumen,
  Stammdaten, Stundenerfassung und den Foto-Dialogen. Eine synchrone Sperre greift
  schon vor dem nächsten Rendern. Erfolg, Fehler und Entsperren werden gemeinsam
  behandelt; nach einem Unmount wird kein React-Status mehr gesetzt. Bestehende
  Formularprüfungen, Revisionskontrollen und API-Buchungsschutz bleiben erhalten.
- Reine Kalenderstunden- und Szenariovorschauen gelten im API-Client und auf dem
  Server als Leseoperationen. Sie blockieren keine globale Projektschreibsperre
  und werden nicht als laufende Buchung zur Navigationssperre gezählt.
- Foto-Dialoge teilen dieselbe Ablaufsteuerung statt drei kopierten Run-Blöcken.
  Tagänderungen werden beim Verlassen geschützt; Fehler in der Stundenerfassung
  bleiben auch außerhalb eines Bearbeitungsdialogs sichtbar.
- Fotoabfragen und Bildvorschauberechnung wurden gezielt überarbeitet. Details
  stehen in `photo-library.md`. Originale, EXIF-Daten und Backupinhalte bleiben
  unverändert. Es wird keine neue Datenbankmigration benötigt.

Geprüft werden Originalerhalt, Projekttrennung, Backup-Rückwege, Cachezugriffe,
konstante Abfrageanzahl bei wiederverwendeten Fotoverknüpfungen, reine Vorschauen
sowie der vorhandene Schutz gegen veraltete und wiederholte Buchungen. Der
Browser-Prozesscheck umfasst Upload mit Tags und mehreren Verknüpfungen, HEIC,
fehlerhafte Dateien und Duplikaterkennung.
