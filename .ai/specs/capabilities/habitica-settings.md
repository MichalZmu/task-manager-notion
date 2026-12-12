# Capability: habitica-settings

Kontrakt „Pomóż mi wrócić”; wymaga zgodnych wersji backendu i frontendu, generowanie domyślnie OFF.

## Requirement: Zapis powiązania Habitica
System SHALL zachować weryfikację credentials i publiczny kształt odpowiedzi PUT Habitica, a zmianę powiązania zatwierdzać atomowo z unieważnieniem starych analiz.
### Scenario: Nieudana weryfikacja lub commit
- WHEN Habitica nie potwierdzi credentials albo transakcja zapisu zawiedzie
- THEN poprzednie powiązanie i analizy pozostają bez zmian, a API zwraca dotychczasowy właściwy błąd.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

