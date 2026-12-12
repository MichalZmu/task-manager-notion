# Capability: task-resumption

Kontrakt „Pomóż mi wrócić”; wymaga zgodnych wersji backendu i frontendu, generowanie domyślnie OFF.

## Requirement: Generowanie na żądanie
System SHALL uruchamiać generowanie wyłącznie po kliknięciu uwierzytelnionego właściciela.
### Scenario: Otworzenie i kliknięcie
- WHEN użytkownik otwiera dziennik
- THEN może odczytać ostatni wynik bez wywołania OpenAI.
- WHEN kliknie generowanie przy poprawnej konfiguracji i dostępnych wpisach
- THEN powstaje jeden wynik, z najwyżej jedną aktywną generacją na konto.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

## Requirement: Własny klucz
System SHALL umożliwiać zapisanie, zastąpienie i usunięcie własnego klucza bez ujawniania go w odpowiedziach API.
### Scenario: Usunięcie i ponowny zapis klucza
- WHEN klucz usunięto i zapisano ponownie w trakcie analizy
- THEN stare wywołanie nie może opublikować wyniku; wcześniejszy poprawny wynik pozostaje dostępny po kontroli dostępu.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

## Requirement: Fakty i źródła
System SHALL pokazywać krótkie fakty ze źródłami oraz najwyżej jeden jawnie oznaczony następny krok.
### Scenario: Niepełne lub błędne dane
- WHEN wpisy nie określają otwartych spraw
- THEN wynik stwierdza brak informacji zamiast ich nieistnienia.
- WHEN odpowiedź wskazuje źródło spoza wejścia
- THEN nie zastępuje poprawnego zapisu.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

## Requirement: Aktualność zapisu
System SHALL zapisywać tylko ostatni poprawny wynik i podawać jego aktualność bez automatycznego generowania.
### Scenario: Edycja i błąd generowania
- WHEN dodano/edytowano wpis albo zmieniono opis zadania
- THEN stary wynik jest oznaczony jako nieaktualny.
- WHEN ponowne generowanie się nie powiedzie
- THEN poprzedni wynik pozostaje dostępny, o ile nie został usunięty lub unieważniony z przyczyn ochrony treści.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

## Requirement: Izolacja i usuwanie
System SHALL izolować wynik zakresem owner/habiticaUserId/taskId i nie odtwarzać usuniętej analizy spóźnioną odpowiedzią.
### Scenario: Usunięcie wpisu lub wyniku
- WHEN usunięcie wpisu zakończyło się sukcesem
- THEN kolejne odczyty nie wydają analizy z pochodną usuniętej treści, również po restarcie.
- WHEN usunięto wynik w trakcie generowania
- THEN spóźniona odpowiedź nie odtwarza zapisu.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

## Requirement: Zmiana powiązania Habitica
System SHALL usuwać wyniki starego powiązania przy poprawnie zatwierdzonej zmianie habiticaUserId.
### Scenario: Przełączenie integracji
- WHEN istniejący PUT Habitica poprawnie zapisze inne habiticaUserId
- THEN poprzedni zakres analiz i jego generacje są unieważnione, bez wywołania OpenAI.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

## Requirement: Bezpieczne ponowienie
System SHALL przez 24 h rozpoznawać operationId także po zastąpieniu lub usunięciu wyniku.
### Scenario: A, B i ponowienie A
- WHEN A zakończyło generowanie, potem B zastąpiło wynik, a A ponowiono w ciągu 24 h
- THEN API odmawia ponownego wykonania bez kolejnego wywołania OpenAI.

Source: .ai/specs/2026-12-11-pomoz-mi-wrocic.md

