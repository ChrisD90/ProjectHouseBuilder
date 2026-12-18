# Tests

<!-- Hier Test-Konventionen eintragen, z. B.: -->
<!-- - Wann ein Python-Test, wann ein Browsertest (tests/browser_*.cjs) -->
<!-- - Benennung und Fixtures -->
<!-- - Was vor einem Commit laufen muss -->

- Neue Tests, auch Browsertests, werden in TypeScript geschrieben, nicht als
  `.js`/`.cjs` (siehe [general.md](general.md), Abschnitt „Programmiersprachen“).
- Änderungen werden immer auch im Browser getestet.
- Es werden immer die kompletten Abläufe getestet, vom Einstieg bis zum
  Ergebnis, nicht nur einzelne Schritte.
