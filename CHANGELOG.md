# Changelog

Alle Änderungen an diesem Addon, im Format [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

Die Notes einer Version erscheinen beim Release unverändert im öffentlichen easyVerein-Changelog. Bitte für Vereine schreiben, nicht für Entwickler, und nur diese Abschnitte verwenden: `### Neu`, `### Verbessert`, `### Behoben`, `### Entfernt`. Jeder Punkt ist eine Zeile mit `- `.

## [Unveröffentlicht]

## [0.1.4] - 2026-12-01

### Verbessert

- Filter, Buchungen und Rechnungen haben eigene Eingabefelder statt freier JSON-Eingaben.

## [0.1.3] - 2026-11-30

### Neu

- Du wählst aus, welche Felder die API zurückgibt.

### Verbessert

- IDs dürfen auch als vollständige API-Links angegeben werden.

## [0.1.2] - 2026-11-30

### Behoben

- Das Paket ist auf npm öffentlich installierbar.

## [0.1.1] - 2026-11-30

### Neu

- Erste Version der easyVerein-Node für n8n: Mitglieder, Kontaktdaten, Gruppenzuordnungen, Rechnungen und Buchungen lesen und anlegen, Termine und Teilnahmen lesen.
- Trigger für neue Mitglieder, geänderte Mitglieder, neue Mitgliedsanträge und neue Anmeldungen zu Terminen.
- Anmeldung mit API-Schlüssel, der vor Ablauf automatisch erneuert wird.
- Bei zu vielen Anfragen wird automatisch erneut versucht.
