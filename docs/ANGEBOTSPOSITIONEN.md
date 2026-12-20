# Angebotspositionen

„Positionen“ ersetzt „Nachträge & Änderungen“ im Kopf der Angebotsbearbeitung. Der gestapelte Dialog erlaubt Positionen zu ergänzen, zu bearbeiten und zu entfernen. Menge × Einzelpreis aktualisiert den Positionsbetrag. Nettosumme, Umsatzsteuer und Bruttosumme werden gemeinsam gespeichert; optionale Positionen zählen nicht zur Angebotssumme. Gemischte Steuern unterstützen einen ausdrücklich eingegebenen Umsatzsteuerbetrag. Mögliche Eigenleistungen werden ebenfalls dort markiert. Brutto und Netto sind auch in der normalen Angebotsbearbeitung direkt korrigierbar. Bei genau einer nicht optionalen Pauschalposition (Menge 1) wird diese atomar mitgespeichert. Bei mehreren Positionen oder anderen Mengen bleiben die erfassten Einzelpreise, Mengen und Positions-IDs erhalten; eine Abweichung zur Gesamtsumme wird angezeigt.

Die Schnittstelle `PUT /api/offers/<id>/positions` prüft Projektzugehörigkeit, bestehende Positions-IDs, Zahlen, mindestens eine nicht optionale Position und einen Fingerabdruck gegen zwischenzeitliche Änderungen. Vorhandene Positions-IDs bleiben erhalten. In einer Förderplanung ausgewählte Positionen müssen dort zunächst abgewählt werden, bevor sie entfernt werden können. Speichern erfolgt atomar. Ein bereits verbindlich angenommener Auftragswert und bestehende Rechnungs-/Zahlungszuordnungen werden dadurch nicht überschrieben; der Dialog zeigt diesen Unterschied ausdrücklich an.

Migration `0043` ergänzt für Angebote ohne Positionen genau eine Sammelposition. Bestehende Positionen, Beträge, Originaldateien, Status, Bestätigungen und Versionshistorien bleiben erhalten. Fehlt das Netto, wird es nur aus bekannten Brutto- und Steuerbeträgen abgeleitet; ansonsten bleibt der Positionsbetrag offen. Es wird kein historischer Steuersatz geraten. Die Ergänzung ist wiederholbar, berücksichtigt die jeweilige Projekt-ID und läuft auch bei direktem App-Start sowie bei der Wiederherstellung älterer Projektbackups. Vor einer nötigen Ergänzung beim Start greift die bestehende Sicherheitskopie.

Validiert: vier gezielte Integritätsprüfungen zu Rundung/Positionssummen, stabilen Förderungsbezügen, veralteten oder projektfremden Eingaben, unverändertem verbindlichem Auftragswert und additiver Datenmigration. JavaScript-Syntax und Patchformat geprüft. Der dedizierte Unterseitenablauf ist inzwischen zusätzlich im isolierten Browser geprüft.


## Excel-/CSV-Import

Im Positionsdialog öffnet „Positionen importieren“ die lokale Prüfung. Dort stehen XLSX- und CSV-Vorlagen bereit. Die Kopfzeile ist verpflichtend und muss exakt folgende Reihenfolge enthalten:

1. Positionsnummer
2. Beschreibung
3. Menge
4. Einheit
5. Einzelpreis netto
6. Positionssumme netto
7. Leistungsgruppe
8. Optional
9. Eigenleistung

CSV: UTF-8, Semikolon (alternativ Komma oder Tab). XLSX: genau ein befülltes Blatt. Keine zusätzlichen Inhaltsspalten oder Formeln; Formelwerte zuvor als feste Werte exportieren. Höchstens 500 Positionen im Angebot. Menge erlaubt sechs, Beträge zwei Nachkommastellen. „Optional“ und „Eigenleistung“ verwenden Ja/Nein; leer entspricht Nein. Fehlt die Positionssumme, wird sie mit kaufmännischer Cent-Rundung aus Menge × Einzelpreis berechnet. Widersprechen sich diese Angaben, wird die Zeile als fehlerhaft markiert.

Die Vorschau erkennt doppelte Positionsnummern innerhalb der Datei, identische bestehende Positionen, abweichende Werte und gleiche Beschreibungen unter anderen Nummern. Bestehende Treffer werden nicht automatisch überschrieben. Je Zeile sind Überspringen, Hinzufügen mit eindeutiger Nummer oder Ersetzen eines eindeutigen vorhandenen Treffers möglich. Fehlerhafte Zeilen können ausschließlich übersprungen werden. Mehrfache Ersetzung derselben Position und neue Nummerndubletten werden abgewiesen.

Vorschau und Konfliktauflösung verändern keine Angebotsdaten. Ein signierter, eine Stunde gültiger Vorschauzustand bindet die Auswahl an Projekt, Angebot und den Stand der offenen Positionen. Zwischenzeitliche Änderungen führen zu einer erneuten Prüfung. Übernahme ergänzt den offenen Positionsdialog, erhält bei Ersetzungen Positions-ID und PDF-Seitenbezug und aktualisiert dessen Summenvorschau. Erst „Speichern“ nutzt die bestehende atomare Positionsschnittstelle. Unbetroffene Positionen bleiben erhalten. Die Importdatei wird nicht dauerhaft abgelegt; eine Datenmigration ist nicht erforderlich.

Zwei gezielte Integritätsprüfungen decken Konfliktentscheidungen, Erhalt der IDs, Schreiben erst beim endgültigen Speichern, veraltete Vorschauen, feste Spaltenreihenfolge, Formelabwehr, Vorlagen und Projekttrennung ab.


## Eigene Angebotsunterseite

Kachel und Stift öffnen `/p/<Projekt-ID>/angebote/<Angebots-ID>` im bestehenden App-Rahmen. Formular und Original-PDF nutzen die Inhaltsfläche der Seite; die Bearbeitung ist kein modales Popup mehr. Auf kleineren Bildschirmen stehen Formular und Vorschau untereinander. Speichern bleibt auf der Unterseite. „Zurück zu Angeboten“ führt zur Sammlung; ungespeicherte Änderungen werden weiterhin vor dem Verlassen abgefragt.

Positionen, Tabellenimport, Anhänge und Versionsverwaltung bleiben als untergeordnete Dialoge erreichbar. Alte Links mit `/angebote?offer_id=<ID>` leiten zur Unterseite weiter. Die Sidebar markiert weiterhin Angebote als aktiv. Projektfremde Angebote sind nicht zugänglich. Keine Datenmigration oder Änderung bestehender Beträge erforderlich.

Seit Phase 3E ist die Unterseite eine native React-Seite (`frontend/src/offer-detail.tsx`, siehe `docs/UI-REFACTORING-2026-12.md`). `tests/browser_offer_detail_workflows.cjs` prüft Öffnen, Speichern, Positionsbearbeitung, Zurücknavigation und alte Verlinkungen. Der Browsercheck läuft über `dev/ui_browser_smoke.py` mit temporärer Datenbank und eigenen Testdateien.


## Sichtbare Importfehler und Speicherschutz

Import- und Positionsdialog sind verbreitert. Der Import trennt Positionstext, Aktion und neue Nummer mit festen Tabellenspalten; Auswahlfelder bleiben innerhalb ihrer Zellen. Nur die Tabelle scrollt im normalen Desktoplayout, Kopf und Rückmeldungen bleiben sichtbar. Kleine Fenster erlauben zusätzlich den äußeren Scrollbereich.

Bei Konflikten, Dubletten und fehlerhaften Zeilen beginnt die Aktion mit „Bitte entscheiden“. Erst eine ausdrückliche Entscheidung löst den betreffenden Punkt. Die serverseitige Konfliktprüfung liefert konkrete Zeilen zurück. Sie wird nach Auswahl- oder Nummernänderungen erneut ausgeführt; veraltete Antworten können keinen Button freigeben. Bis zur erfolgreichen Prüfung bleibt „Auswahl übernehmen“ gesperrt. Rote Zeilenmarkierungen, Sprunglinks in der Fehlerübersicht und „Nur Probleme“ helfen beim Auffinden. Fehlerhafte Quelldaten können ausdrücklich übersprungen werden, gelangen aber nicht in die Positionen.

Auch im Positionseditor werden ungültige Beträge und fehlende Beschreibungen direkt an der Position markiert. Eine feste Übersicht mit Sprunglinks zeigt sie oberhalb des Scrollbereichs; „Speichern“ bleibt gesperrt. Servermeldungen stehen ebenfalls oben.

Validiert mit den beiden Import-Integritätsprüfungen und `tests/browser_offer_detail_workflows.cjs`: offene Konflikte/Dubletten sperren die Übernahme, ausdrückliches Überspringen und Korrekturen entsperren sie, Dropdowns überdecken keinen Positionstext, ungültige Positionsdaten sperren Speichern und gültige Korrekturen lassen sich speichern.


## Datum, Steuerberechnung und Angebotsfristen

Angebotsdatum und „Gültig bis“ haben in manueller Erfassung, Analyseprüfung und
Bearbeitung eine native Kalenderauswahl. Gespeichert werden ISO-Daten; die ruhende
Anzeige nutzt die zentralen Datumseinstellungen. Bereits vorhandene deutsche und
mit Schrägstrichen geschriebene Daten werden für den Kalender verlustfrei umgewandelt.
Nicht interpretierbarer alter OCR-Text bleibt sichtbar und muss vor dem Speichern
explizit korrigiert werden. Es gibt keine pauschale Datenmigration.

Die Bearbeitung bietet 19 %, 7 %, 0 % / keine Umsatzsteuer sowie manuelle/gemischte
Steuern. Bei einer einzelnen Pauschalposition berechnen Eingaben in Brutto oder Netto
die übrigen Beträge in Cent. Bei mehreren Positionen oder anderen Mengen können die Gesamtsummen unabhängig
von den erfassten Details korrigiert werden. Der gewählte Steuersatz berechnet die
übrigen Gesamtbeträge. Die Positionsliste wird nicht proportional verändert; eine
abweichende oder unvollständige Liste setzt `reconciled` auf falsch. Der Hinweis
unter den Betragsfeldern zeigt Positionsnetto und Differenz. Beim späteren Öffnen
des Positionsdialogs wird darauf hingewiesen, dass dessen Speichern die Gesamtsumme
erneut aus den Positionen berechnet. Die Schnittstelle prüft den Positionsstand
unter Schreibsperre, aktualisiert vorhandene Positions-IDs und Abschnittssummen in
derselben Transaktion und erhält angenommene Auftragswerte und Rechnungsbezüge.

Im globalen Projektheader erscheint ein Hinweis mit Zähler, sobald offene Angebote
innerhalb von sieben Tagen ablaufen (einschließlich heute). Die Liste führt direkt
zur Angebotsbearbeitung. Angenommene, abgelehnte und Entwurfsangebote zählen nicht.
Der Hinweis wird bei laufender App minütlich sowie nach Angebotsänderungen aktualisiert;
es handelt sich um eine Benachrichtigung innerhalb der App, keinen Betriebssystemdienst.

Validierung: Produktionsbuild, vier gezielte Positions-/Finanzintegritätsprüfungen,
Brutto-/Netto-Berechnungscheck und `tests/browser_offer_dates_tax.cjs` für Kalender,
Datumseinstellungen, Ablaufhinweis mit Direktlink und Speicherung samt Sammelposition.


## Übersicht und Anzeige-Filter

Die Positionsliste beginnt mit einer kompakten Übersicht: enthaltenes Netto,
optionale Zusatzbeträge, darin enthaltene mögliche Eigenleistung und das
rechnerische Restangebot brutto. Optional zählt nicht zur Angebotssumme;
Eigenleistung bleibt darin enthalten und wird ausschließlich im Vergleich
abgezogen. Eigene Material- und Werkzeugkosten kommen im Szenario ggf. hinzu.

Die Zeilen zeigen diese Kennzeichen auch im geschlossenen Zustand. Für optionale
Zeilen wird der optionale Betrag angezeigt, ersatzweise der erfasste Nettobetrag.
Suche und Filter (enthalten, optional, Eigenleistung, ohne Eigenleistung) betreffen
nur die Anzeige. Summen und Speicherung beziehen weiterhin alle Positionen ein.
Filter machen das Formular nicht ungespeichert. Fehler in ausgeblendeten Zeilen
sperren weiterhin das Speichern; der Sprung zur Fehlerzeile setzt die Filter zurück.
Auch neue Positionen werden stets sichtbar angelegt.

`tests/browser_offer_detail_workflows.cjs` prüft die Summenbedeutung, eine optionale
Eigenleistung, Speicherung ausgeblendeter Zeilen und den Fehlersprung. Die Übersicht
verwendet die zentralen Farben für Hell- und Dunkelmodus. Keine Datenmigration.
