# Finanzszenarien

Unter **Finanzen → Szenarien** werden unabhängige Varianten gespeichert. Erstellen,
Bearbeiten, Vorschau, Kopieren und Löschen schreiben ausschließlich in
`finance_scenario`. Es werden keine Angebote angenommen, Rechnungen geändert,
Kredite abgerufen oder Zahlungen und Finanzierungszuordnungen gebucht.

## Ausgangsstand

Ein neues Szenario übernimmt einen festen Stand aus dem aktuellen Projekt:

- verfügbare angenommene Angebote, geplante Eigenleistungen und übrige gebuchte Rechnungen;
- offene Angebote als weitere Alternativen im Hinzufügen-Dialog;
- bereits bezahlte Rechnungsbeträge und aktive manuelle Kreditverwendungen;
- die verbleibenden Kreditrahmen sowie Eigenkapitalsalden und deren Reserven.

Rechnungen zu einem Angebot oder einer Eigenleistung werden nicht zusätzlich als
separate Planpositionen gezählt. Ein bereits gezahlter Betrag bleibt Teil der
Basis, auch wenn eine Planposition ausgeschaltet wird. Bei manuell abgeschlossenen
Angeboten werden keine weiteren Restkosten angesetzt. Bereits gezahlte Beträge
sind im Szenario nicht editierbar.

Verfügbarer Kredit = noch nicht abgerufen + ausgezahlt, aber noch nicht verbraucht.
Ein Mittelabruf erhöht den Planrahmen dadurch nicht noch einmal. Zahlungen ohne
Finanzierungszuordnung werden ausdrücklich angezeigt, da sie noch keinen
Kontosaldo reduziert haben.

## Planen und Finanzieren

Neue Szenarien starten mit leerer Planung; bereits bezahlte Kosten bleiben als
fester Ausgangsstand erhalten. Über **Position hinzufügen** werden Angebote,
Eigenleistungen, Rechnungen aus dem gespeicherten Ausgangsstand oder freie
Planpositionen gezielt ergänzt. Es gibt keine lange Liste zum Anhaken mehr.
Gespeicherte ältere Planungen behalten ihre bereits aktiven Positionen.
Entfernte Projektpositionen bleiben zum erneuten Hinzufügen verfügbar; ihre
Planbeträge und Finanzierungsaufteilungen gehen dabei nicht verloren.

Die kompakte Tabellenansicht enthält schreibgeschützte Bezeichnungen, Netto,
MwSt-Satz, Brutto, bereits bezahlt, offene Bruttobeträge und Finanzierung. Netto
und Brutto sind gekoppelt. Ein unbekannter MwSt-Satz wird nicht geraten; Netto
bleibt dann offen, bis ein Satz eingegeben wird. Brutto bleibt die verbindliche
Berechnungsgrundlage des Szenarios. MwSt-Planwerte ändern keine echten Belege.
Tab bewegt sich zwischen Zellen, Enter und die Pfeiltasten zwischen Zeilen.
Der gemeinsame Kopf liegt außerhalb des vertikalen Scrollbereichs. Kopf und
Daten verwenden dieselben Spaltenbreiten und die Farben des gewählten Themes.

Bruttoplanbeträge sind Gesamtbeträge inklusive der im Ausgangsstand bereits bezahlten
Anteile. Nur die Differenz wird als zukünftiger Bedarf finanziert. Freie
Planpositionen können beispielsweise Innenausbau oder Garten enthalten.
Positionen lassen sich hinzufügen oder entfernen, Preise bearbeiten und die zukünftigen Kosten
anteilig auf mehrere Kredite und Eigenkapitalkonten verteilen. Eine feste oder
prozentuale Reserve für die offene Planung kann ebenfalls finanziert werden.

Die vier Kennzahlen zeigen Gesamtkosten, noch zu finanzieren, verbleibendes EK
und verbleibenden Kredit. Unzugeordnete Planbeträge, überschrittene Kreditrahmen,
unterschrittene EK-Reserven und die Gesamtfinanzierungslücke werden separat
kenntlich gemacht. Eine Überschreitung des Kontorahmens ist in einem Planspiel
erlaubt; eine Aufteilung über den offenen Betrag einer Position hinaus wird
abgewiesen. Geld wird centgenau mit Decimal berechnet.

## Varianten, Aktualität und Speichern

Eine Kopie erhält dieselbe Basis und dieselben Positionen; danach sind beide
Varianten unabhängig. Auf der Übersicht lassen sich zwei Szenarien für einen
Vergleich auswählen. Der Vergleich zeigt offene Planpositionen, Reserve, bereits
bezahlte Kosten und die Auswirkungen auf EK und Kredit.

Veränderte oder gelöschte Angebote überschreiben keine Szenariodaten. Ein aktueller
Angebotswert kann ausdrücklich in eine gespeicherte Planposition übernommen
werden; eingefrorene Zahlungen und Kontosalden bleiben dabei unverändert. Bei
Änderungen an echten Zahlungen oder Finanzierung weist die Ansicht darauf hin.
Für eine neue Finanzierungsbasis wird ein neues Szenario erstellt. Eine Kopie
behält bewusst die bisherige Basis.

Ungespeicherte Änderungen bleiben bei Fehlern erhalten. Revisionskennungen
verhindern veraltete Schreibzugriffe. Eine Vorschau validiert und berechnet nur;
sie speichert nichts und blockiert die Navigation nicht als Finanzbuchung.

Migration **0048** ergänzt nur die eigenständige Tabelle. Projektbackups enthalten
Szenarien; alte Backups werden mit leerer Szenarioliste akzeptiert. Die Prüfung von
Szenariodaten erfolgt vor einer Wiederherstellung. Projekttrennung, Zurücksetzen
und Löschschutz verwenden die bestehende Projektverwaltung.

Beim lokalen Start werden Datenbankprüfung, obligatorisches Sicherheitsbackup und
Migration jetzt sichtbar angekündigt. Viele Fotos können das Backup verlängern;
die Sicherung und ihre Integritätsprüfung werden weiterhin vollständig ausgeführt.

## Geplante Einnahmen und Restbeträge

Über **Position hinzufügen → Einnahme** lassen sich Förderungen, Geschenke oder
andere erwartete Zuflüsse erfassen. Sie verändern keine echten Konten oder
Buchungen. Die Gesamtkosten und die prozentuale Kostenreserve bleiben unverändert;
Einnahmen reduzieren ausschließlich den noch erforderlichen Finanzierungsbedarf.
Im Finanzierungsdialog stehen sie gemeinsam als Quelle **Geplante Einnahmen** zur
Verfügung. Diese Quelle wird nur einmal berücksichtigt. Entfernte oder reduzierte
Einnahmen mit bereits verplanten Beträgen erzeugen eine Überschreitungswarnung.

Bei jedem Kredit und EK-Konto zeigt der Dialog den verfügbaren Betrag vor dieser
Position und den Rest nach der aktuellen Eingabe. Alle anderen aktiven Positionen
und die Reserve werden dabei berücksichtigt; die bisherige Aufteilung der gerade
bearbeiteten Position wird nicht doppelt abgezogen. Die eingefrorene Finanzbasis
bleibt unverändert. Ältere Szenarien ohne Positionsart gelten weiterhin als Ausgaben;
Projektbackups unterstützen auch Einnahmen ohne zusätzliche Datenbankmigration.

Die Zahlenfelder der Tabelle, des Hinzufügen-Dialogs, der Reserve und der
Finanzierungsaufteilung verwenden dieselbe Sprachformatierung (aktuell Deutsch:
`1.234,56`). Laufende Dezimaleingaben bleiben trotz Neuberechnung erhalten.
Tabellenspalten lassen sich am rechten Rand des Spaltenkopfs ziehen, alternativ
mit Links/Rechts verstellen und mit Home auf ihre Standardbreite zurücksetzen.
Die Spaltenbreiten werden lokal im Browser gespeichert. In der Finanzierungsspalte
erscheinen ausschließlich Quellen mit einem positiven zugewiesenen Betrag samt
Einzelsumme; der noch offene Betrag bleibt zusätzlich sichtbar.


## Mehrfachübernahme aus dem Projekt

„Position hinzufügen → Aus Projekt“ bietet eine suchbare Mehrfachauswahl mit
„Alle auswählen“, „Auswahl leeren“ und einer Summe der ausgewählten Bruttobeträge.
Mehrere Angebote und Vorhaben werden mit einem Klick in die Tabelle aufgenommen.
Die Änderung aktualisiert den lokalen Szenarioentwurf gemeinsam; es gibt keine
Folge einzelner Updates, die sich gegenseitig überschreiben könnten.

Bestehende Planbeträge, Steuersätze, IDs und Finanzierungsaufteilungen bleiben
erhalten. Bereits aktive Zeilen stehen nicht erneut zur Auswahl. Die Übernahme
wird zusammen mit dem übrigen Szenario gespeichert und ändert keine echten
Angebote, Eigenleistungen oder Finanzierungsbuchungen. Die gezielte Prüfung dafür
steht in `tests/browser_scenario_bulk_add.cjs`.
