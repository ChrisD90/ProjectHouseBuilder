# Kompakte Rechnungsprüfung

Die Detailseite trennt Rechnungsdaten und Zahlung über zwei Reiter. Zuordnung,
Belegart, Datum und Beträge bleiben direkt sichtbar; Notizen, Erkennungshinweise
und Zahlungshistorie sind bei Bedarf aufklappbar. Die Originalvorschau bleibt auch
bei der Zahlung rechts stehen. Erläuterungen sind über die Info-Schaltflächen
erreichbar. Selten benötigte Buchungsaktionen stehen unter „Mehr“.

- **Buchen & weiter** bucht eine Rechnung und öffnet die Zahlungseingabe. Es
  entsteht dabei noch keine Zahlung. **Nur buchen** unter „Mehr“ lässt sie offen.
- **Speichern & weiter** speichert geänderte Rechnungsdaten vor dem Wechsel zur
  Zahlung. Der Zahlungsreiter verhindert einen Wechsel mit ungespeicherten Daten.
- Jede Zahlung wird separat bestätigt. Während der Bestätigung und Speicherung
  ist die Zahlungseingabe gesperrt. Abbrechen verändert keine Finanzdaten.
- Ein Teilbetrag bleibt beim Wechsel von Konto oder Finanzierungsquelle erhalten.
  Reichen die Mittel nicht aus, wird die Zahlung gesperrt und die Grenze angezeigt.
- Kassenzettel behalten ihre gemeinsame Beleg-, Zahlungs- und Finanzierungsbuchung.
  Ein vorhandenes Eigenkapitalkonto bleibt als Vorauswahl verfügbar.

Nach eigenen Zahlungsvorgängen wird der aktuelle Stand neu geladen. Normale
Hintergrundaktualisierungen überschreiben weiterhin keine bearbeiteten Daten.
Scheitert nur die Anzeige nach einer erfolgreichen Zahlung, weist die Oberfläche
ausdrücklich auf den gespeicherten Vorgang hin und verhindert erneutes Absenden.

Keine Datenmigration und keine Änderung bestehender Buchungsregeln.

Gezielter Browsercheck mit isolierter Datenbank:

```sh
.venv/bin/python dev/ui_browser_smoke.py tests/browser_receipt_compact.cjs
```

Er prüft abgebrochene Buchungen und Zahlungen, Buchung ohne Zahlung, Teilbeträge,
Kontolimits, einmalige Finanzierungsbuchungen, Speichern vor dem Bezahlen und
die gemeinsame Kassenzettelbuchung.
