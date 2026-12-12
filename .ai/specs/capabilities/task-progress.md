# Capability: task-progress

Kontrakt „Pomóż mi wrócić”; wymaga zgodnych wersji backendu i frontendu, generowanie domyślnie OFF.

## Requirement: Atomowe usunięcie wpisu dziennika
System SHALL usuwać wpis i pochodną analizę atomowo, zachowując istniejący publiczny sukces {id} i dotychczasowe błędy walidacji/własności.
### Scenario: Awaria pomiędzy zapisami
- WHEN zapis usunięcia wpisu lub unieważnienia analizy nie powiedzie się przed commitem
- THEN oba zapisy są wycofane, a API nie potwierdza usunięcia wpisu.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

