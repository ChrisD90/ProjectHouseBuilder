---
name: browser-testing
description: App von ProjectHouseBuilder isoliert starten und Änderungen im Browser testen (Playwright-Browsertests unter tests/browser_*, visuelle Regression, Runner dev/ui_browser_smoke.py). Laden, sobald eine Änderung im Browser geprüft, ein Browsertest geschrieben oder ausgeführt oder ein Ablauf Ende-zu-Ende verifiziert werden soll.
---

# Browsertests in ProjectHouseBuilder

Nach den Coding-Konventionen (Skill `coding-conventions`, `testing.md`) wird
jede Änderung im Browser getestet, und zwar immer der komplette Ablauf vom
Einstieg bis zum Ergebnis. Dieser Skill beschreibt, wie das geht.

## Grundregel: nur gegen Wegwerfdaten

Browsertests legen Projekte an, ändern und löschen Daten. Sie laufen deshalb
**nur** gegen einen isolierten Testserver mit frischer Datenbank:

- Immer über `dev/ui_browser_smoke.py` starten (siehe unten). Er startet pro
  Testskript einen eigenen Server mit neuer SQLite-Datenbank, eigenem
  Dateiordner und eigenem Backup-Ordner in einem temporären Verzeichnis und
  räumt danach auf.
- `PHB_TEST_URL` **nie** auf die Dev-Umgebung aus `dev/start.sh`
  (`localhost:5080`), auf die NAS oder auf einen anderen Server mit echten
  Daten zeigen lassen.
- `dev/reset.sh` löscht die Dev-Volumes. Es wird für Browsertests nicht
  gebraucht und darf nur auf ausdrückliche Anweisung laufen.

## Einmalige Einrichtung

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm --prefix frontend ci --no-audit --no-fund
npm --prefix frontend run build
```

Chromium: Der Runner nimmt `CHROMIUM_PATH`, sonst `chromium` aus dem PATH,
sonst das Chromium von Playwright aus `frontend/node_modules`. Fehlt alles:
`./frontend/node_modules/.bin/playwright install chromium`.
In der Claude-Cloud-Umgebung liegt Chromium unter `/opt/pw-browsers/chromium`.

`npm --prefix frontend run build` schreibt nach `static/react/` (versioniert).
Diese Änderungen nur committen, wenn der Frontend-Code wirklich geändert
wurde; sonst mit `git checkout -- static/react && git clean -f static/react`
zurücksetzen.

## Tests ausführen

Einen oder mehrere Tests, jeweils mit frischem Server:

```bash
CHROMIUM_PATH=/opt/pw-browsers/chromium .venv/bin/python dev/ui_browser_smoke.py tests/browser_offer_editor.cjs
```

Ohne Argument läuft die komplette CI-Auswahl inklusive visueller Regression
(dauert lange):

```bash
.venv/bin/python dev/ui_browser_smoke.py
```

Nur visuelle Regression (Playwright, `tests/visual/*.spec.cjs`):

```bash
.venv/bin/python dev/ui_browser_smoke.py visual
```

Screenshots bewusst neu erzeugen: `UPDATE_SCREENSHOTS=1` davor setzen. Nur tun,
wenn die optische Änderung gewollt ist, und die neuen Bilder unter
`tests/visual/snapshots/` vor dem Commit ansehen.

Weitere Prüfungen mit eigenem Testserver:
- `.venv/bin/python dev/funding_plan_browser_smoke.py` (läuft auch in der CI)
- `python3 dev/browser_regressions.py`, `python3 dev/css_regressions.py`
  (Details in `dev/README.md`)

Die CI (`.github/workflows/tests.yml`, Job `browser`) führt
`dev/ui_browser_smoke.py` und `dev/funding_plan_browser_smoke.py` aus und lädt
bei Fehlern `test-results/` als Artefakt hoch.

## Fehler lesen

Der Runner gibt bei einem Fehler zuerst die Ausgabe des Tests und danach die
letzten Zeilen des Server-Logs aus. Die vielen `127.0.0.1 - - "GET …"`-Zeilen
ausblenden:

```bash
.venv/bin/python dev/ui_browser_smoke.py tests/browser_x.cjs 2>&1 | grep -v '^127.0.0.1'
```

Unterscheiden:
- **Testfehler durch die eigene Änderung**: Code korrigieren.
- **Veralteter Test** (Selektor, Iframe oder URL gibt es nicht mehr, weil sich
  die Oberfläche geändert hat): Test an den heutigen Ablauf anpassen, nicht
  löschen oder überspringen. Wenn er nicht zur aktuellen Aufgabe gehört, dem
  Nutzer melden statt stillschweigend umzubauen.
- **Umgebungsfehler** (Chromium fehlt, Port, Abhängigkeiten): Einrichtung prüfen.

## Neuen Browsertest schreiben

- Neue Tests werden in TypeScript geschrieben (Konvention). Die bestehenden
  Tests sind noch `.cjs`, und der Runner startet Testskripte mit `node`.
  Bevor der erste `.ts`-Test entsteht, klären, wie er ausgeführt wird, und
  Runner, `frontend/package.json` und CI dafür anpassen.
- Datei `tests/browser_<bereich>.<endung>`; die Basis-URL kommt aus
  `PHB_TEST_URL`, ohne sie bricht der Test ab.
- Den kompletten Ablauf abbilden, so wie ein Nutzer ihn durchklickt: Einstieg
  über die Oberfläche, alle Zwischenschritte, Speichern, Ergebnis prüfen, auch
  nach Neuladen der Seite. Ergebnisse zusätzlich über die API prüfen
  (`page.request.get(base + "/api/…")`).
- Elemente über Rolle und sichtbaren deutschen Namen ansprechen
  (`getByRole("button", { name: "…", exact: true })`), Browser-Kontext mit
  `locale: "de-DE"`.
- `pageerror`-Ereignisse sammeln und am Ende prüfen, dass keine aufgetreten sind.
- Eindeutige Testdaten verwenden (z. B. `Date.now()` im Titel).
- Den Test in die Liste in `dev/ui_browser_smoke.py` aufnehmen, damit er in
  der CI läuft; bei Bedarf ein `test:browser:*`-Skript in
  `frontend/package.json` ergänzen.

## Bekannter Stand (18.12.2026)

Auf `claude/elegant-gates-07bbtd` scheiterten die geprüften Tests
`browser_multi_projects`, `browser_project_start`, `browser_project_lifecycle`
und `browser_request_safety` an Elementen oder URLs, die es nach dem
UI-Umbau nicht mehr gibt (z. B. erwartete `/p/<id>/`, tatsächlich
`/p/<id>/uebersicht`). Ein roter Test ist daher nicht automatisch durch die
eigene Änderung verursacht: vorher auf dem Ausgangsstand gegenprüfen.
