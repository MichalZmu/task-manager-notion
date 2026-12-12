# Pomóż mi wrócić do zadania

- Date: 2026-12-10
- Category: feature
- Priority signal: medium — użytkownik potwierdził potrzebę skrócenia powrotu do zadania po przerwie; częstotliwości nie zmierzono.
- Risk signal: medium — integracja z OpenAI przetwarza treści zadań i dziennika; wynik musi oddzielać fakty od sugestii.
- Routing: Next: om-spec-writing "Pomóż mi wrócić do zadania — brief: .ai/specs/briefs/2026-12-10-pomoz-mi-wrocic.md"

## Problem

Po dłuższej przerwie użytkownik musi przeglądać wpisy w dzienniku postępów, aby przypomnieć sobie, gdzie skończył pracę. Wpisy zazwyczaj zawierają wystarczające informacje, ale ich ponowne czytanie zajmuje czas. Użytkownik chce krótkiego podsumowania i propozycji następnego kroku.

## Agreed direction

Przy pojedynczym zadaniu udostępnić akcję „Pomóż mi wrócić”. Dopiero kliknięcie uruchamia analizę przez OpenAI, opartą na opisie zadania i dzienniku postępów. Wynik krótko przedstawia miejsce przerwania pracy, otwarte sprawy oraz jeden sugerowany następny krok. Fakty mają odnośniki do wykorzystanych wpisów; propozycja jest oznaczona jako sugestia. Przy brakujących informacjach analiza jawnie wskazuje brak danych. Nie zmienia automatycznie zadania.

Pozostawienie ręcznego czytania dziennika nie wymaga wdrożenia, ale zachowuje opisany koszt powrotu po przerwie. Użytkownik wybrał pomoc w tym konkretnym momencie zamiast pierwotnego pomysłu osobnej zakładki analiz i cotygodniowego planowania aktywności, którego wartość uznał za małą. Zatwierdził zakres oraz przejście do wspólnego opracowania specyfikacji.

## Resolved unknowns

| Question | Answer (from the conversation) |
|----------|--------------------------------|
| Jaki problem rozwiązujemy? | Konieczność przeglądania dziennika po dłuższej przerwie, aby odtworzyć miejsce zakończenia pracy. |
| Czy wpisy dostarczają kontekstu? | Zdaniem użytkownika zazwyczaj wystarczają; jakość wyniku trzeba jeszcze sprawdzić. |
| Kiedy uruchamiać analizę? | Wyłącznie po kliknięciu, bez automatycznego generowania przy otwarciu zadania. |
| Jakiego kontekstu używać? | Opis pojedynczego zadania i jego dziennik postępów. |
| Co zwracać? | Krótkie podsumowanie, otwarte sprawy i jeden sugerowany następny krok. |
| Jak oddzielić fakty od propozycji? | Odnośniki do źródłowych wpisów, jawne oznaczenie sugestii i braków informacji. |
| Jaki dostawca AI? | OpenAI, zgodnie z pierwotnym pomysłem użytkownika. |
| Czy AI zmienia zadanie? | Nie; pierwsza wersja wyłącznie przedstawia wynik. |
| Jaki kolejny etap? | Wspólne opracowanie specyfikacji przez om-spec-writing. |

## Non-goals

- Cotygodniowe planowanie aktywności i dobieranie dni.
- Osobna zakładka ogólnych analiz AI.
- Automatyczne generowanie po otwarciu zadania.
- Automatyczne modyfikowanie zadań lub planów.
- Ogólny chatbot, przegląd całego konta i rozbudowany generator planów.

## Affected areas

- Widok pojedynczego zadania i dziennika postępów.
- Istniejący model wpisu: src/app/models/task-progress.model.ts (data pracy, opis, opcjonalny czas i znaczniki czasu).
- Nowa integracja z OpenAI; szczegóły backendu i obsługi interfejsu do ustalenia w specyfikacji.

## Questions for specification

- Sposób obsługi długiej historii, niepełnych danych, błędów i ponownych kliknięć.
- Czy przechowywać wynik oraz jak oznaczać jego aktualność po zmianie zadania lub wpisów.
- Zasady przekazywania danych do OpenAI, konfiguracja dostawcy i ograniczanie kosztów.
- Walidacja na kilku rzeczywistych zadaniach: czy wynik pozwala szybciej wznowić pracę bez czytania całego dziennika; skuteczności jeszcze nie zweryfikowano.
- Wymagania repozytorium: testy jednostkowe zapewniające 100% pokrycia zmienianego lub dodawanego kodu dla linii, instrukcji, funkcji i gałęzi oraz wymagane check, lint, test:coverage i build przy implementacji.

Nie sprawdzano istniejących zgłoszeń i PR-ów: brak lokalnej konfiguracji pipeline i deskryptora trackera. Brief nie stanowi specyfikacji ani implementacji.
