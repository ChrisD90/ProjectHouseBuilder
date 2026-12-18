---
name: coding-conventions
description: Coding-Konventionen für ProjectHouseBuilder (Python/Flask-Backend, TypeScript/Vite-Frontend, Tests, Migrationen). Vor dem Schreiben oder Ändern von Code in diesem Repository laden, ebenso bei Code-Reviews, Refactorings und neuen Modulen.
---

# Coding-Konventionen ProjectHouseBuilder

Diese Regeln gelten für jede Code-Änderung in diesem Repository. Lies vor der
Arbeit die Datei zum betroffenen Bereich:

| Bereich | Datei |
| --- | --- |
| Allgemein (Benennung, Sprache, Commits) | [general.md](general.md) |
| Python / Flask / SQLAlchemy / Alembic | [python.md](python.md) |
| Frontend (TypeScript, Vite, Templates, CSS) | [frontend.md](frontend.md) |
| Tests (pytest, Playwright-Browsertests) | [testing.md](testing.md) |

## Vorrang

1. Ausdrückliche Anweisungen des Nutzers im aktuellen Gespräch.
2. Die Regeln in diesen Dateien.
3. Der Stil des umgebenden Codes.

Widerspricht bestehender Code einer Regel hier, passe nur den Code an, den du
ohnehin änderst, und erwähne die Abweichung kurz, statt ungefragt großflächig
umzubauen.
