# ProjectHouseBuilder lokal testen (macOS, Windows, Linux)

**Kein eigener App-Code-Fork und kein zusätzlicher Entwicklungsbranch erforderlich.** Verwende `feature/synology-nas` für lokale Tests und für Synology; die Docker-Konfigurationen unterscheiden sich, der Anwendungscode nicht. Alle produktiven Features sind identisch. Die lokale Datenbank, Belege und Passwörter sind von der NAS vollständig getrennt.

## Voraussetzungen

- Docker Desktop (macOS/Windows) oder Docker Engine + Compose v2 (Linux)
- Docker muss gestartet sein.
- Für Docker Desktop mit ARM-Macs werden ARM64-Basisimages verwendet; auch x86_64 ist unterstützt.

## Start auf macOS / Linux

1. Branch `main` klonen bzw. herunterladen.
2. Im Projektordner: `cp .env.dev.example .env.dev`.
3. In `.env.dev` zwei **verschiedene, sichere** Werte für `DEV_POSTGRES_PASSWORD` und `DEV_APP_SECRET_KEY` vergeben. Der Datenbankwert sollte ausschließlich alphanumerische/URL-taugliche Zeichen enthalten. Der geheime Schlüssel sollte mindestens 32 zufällige Zeichen besitzen. Diese Datei ist gitignoriert.
4. `sh dev/start.sh` ausführen. Beim ersten Start lädt Docker die Images und installiert die OCR-Pakete; deshalb ist zunächst Internet erforderlich.
5. `http://localhost:5080` öffnen. Die Projektübersicht erscheint direkt ohne Anmeldung.
6. `sh dev/check.sh` prüft, ob die Projektübersicht erreichbar ist.

**Windows PowerShell:** `Copy-Item .env.dev.example .env.dev`; Datei bearbeiten; `docker compose --env-file .env.dev -f compose.dev.yaml up --build -d`.

## Arbeiten und Testen

- Dateien unter `app.py` und `static/` werden in den Container eingebunden; Gunicorn `--reload` übernimmt Python-Änderungen automatisch.
- Änderungen an `requirements.txt` oder am `Dockerfile`: `sh dev/start.sh` erneut ausführen, damit das Image neu gebaut wird.
- Protokolle: `sh dev/logs.sh`.
- Stoppen: `sh dev/stop.sh`. **Stoppen löscht keine Daten**.
- Nur Testdaten komplett löschen: `sh dev/reset.sh --delete-test-data`, danach Sicherheitsabfrage. Dabei werden **nur** die beiden mit `projecthousebuilder-dev` benannten Volumes gelöscht, nicht die NAS-Volumes.
- Automatisierte Tests ohne Docker: `python -m unittest discover -s tests -v` (benötigt Python-Abhängigkeiten); mit Docker: `docker compose --env-file .env.dev -f compose.dev.yaml exec app python -m unittest discover -s tests -v`.

## Schutz und Grenzen

- Port wird ausschließlich auf `127.0.0.1` gebunden: **Andere Geräte im WLAN können diesen Testserver nicht erreichen.**
- Lokales HTTP ist **nur** für `localhost` vorgesehen. Kein Portforwarding, keine NAS-IP und keine Freigabe des Testservers ins Netzwerk.
- PostgreSQL besitzt **keine** veröffentlichte Host-Portfreigabe.
- Testdaten und private PDF-Belege werden ausschließlich in Docker-Volumes `projecthousebuilder-dev_dev_pgdata` und `projecthousebuilder-dev_dev_private` abgelegt.
- Die Produktions-NAS nutzt andere Projekt- und Volume-Namen. Keine Backups der NAS in dieses lokale Testsystem importieren, wenn sie echte persönliche Daten enthalten und nicht unbedingt benötigt werden.
- Browser-PWA auf `localhost` ist grundsätzlich möglich. Der lokale Service Worker cached statische Dateien; er liefert keine Offline-Kopie privater Belege.

## Spätere Synchronisierung

Der Code für Test und NAS liegt im **selben Branch** `feature/synology-nas`. Du testest Änderungen zuerst lokal und startest nach einem Backup später denselben Commit auf der NAS. Die Testdaten bleiben auf dem Mac und werden **nicht** mit GitHub oder der NAS synchronisiert.


## Browser-Regressionsprüfung (optional)

Die OCR-Pakete und beide Sprachen werden beim Docker-Build und vor jedem
Containerstart geprüft. `python ocr_runtime.py --check` prüft eine native Installation;
`sh scripts/ensure_ocr.sh` richtet fehlende Systempakete ein. Nach Installation der
Python-Abhängigkeiten testet `python dev/ocr_smoke.py` echte Foto- und PDF-OCR mit
synthetischen Daten. GitHub Actions prüft dies auch auf macOS und Linux.
Intel-Macs ab macOS 11 verwenden `.runtime/ocr` mit Micromamba/conda-forge;
Apple Silicon verwendet Homebrew. Beide Architekturen besitzen einen eigenen CI-Lauf.

The former `dev/browser_regressions.py` drove the removed classic pages and was deleted
in December 2026. The Node browser tests under `tests/browser_*.cjs` (see `dev/ui_browser_smoke.py`)
cover the same workflows on the React pages. Check real OCR and ChatGPT results against the
original files.

`python3 dev/css_regressions.py` kontrolliert zusätzlich die gemeinsamen Buttons,
gefüllte Budgettabellen und Kostenformulare sowie den geöffneten/geschlossenen
Chat bei 360/768/1024/1440 Pixeln in beiden Farbschemata. Kurze Browserfenster
und mobiles Querformat prüfen die Erreichbarkeit des Chat-Eingabebereichs.
Voraussetzungen und Datenisolation entsprechen dem Browser-Test oben. Screenshots
liegen standardmäßig unter `/tmp/phb-css-review`; `PHB_CSS_SCREENSHOTS` ändert den Zielordner.

## Shared buttons and layout

All pages are React and Mantine. Buttons, spacing and colours come from the Mantine theme in
`frontend/src/theme.ts` and the shared helpers in `frontend/src/ui.tsx` and
`frontend/src/page-layout.tsx`. The former Bootstrap files (`buttons.css`, `ui.css`, `ui.js`,
`gantt.css`, `schedule_chat.css`) were removed with the classic pages in December 2026.

## Type checking

- Frontend: TypeScript in strict mode (`npx tsc --noEmit` in `frontend/`). Browser code lives
  in `frontend/src`; shared runtime modules (API transport, drafts, display preferences) are
  in `frontend/src/runtime/`. Do not add plain `.js` files to `static/`.
- Backend: `pip install -r requirements-dev.txt`, then `python -m mypy` in the repository
  root. `mypy.ini` lists the strictly typed modules; new modules should be fully annotated
  and added there. mypy skips unannotated function bodies, so also run `python -m pyflakes`
  on changed modules to catch undefined names.
- Backend layout: `application.py` (Flask app and shared state), `services/*.py` (routes),
  `features.py` (import order and hooks), `app.py` (entry point and re-exports). Patch
  functions on the module that defines them, and storage roots on `application`. Details:
  `docs/UI-REFACTORING-2026-12.md`, "Backend composition".

