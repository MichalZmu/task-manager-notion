# Historia operacji aplikacji — 18.10.2026

Decyzja użytkownika w czacie: „Tylko operacje z aplikacji”. Publiczny `/api/habitica/webhook` zwraca 410 i nie zapisuje danych. Nie używamy globalnego `HABITICA_USER_ID` ani hasha payloadu jako tożsamości scoringu.

Sprawdzone źródła dostawcy: [API](https://apidoc.habitica.com/) oraz [implementacja wysyłania webhooków](https://github.com/HabitRPG/habitica/blob/develop/website/server/libs/webhook.js). Payload scoringu zawiera kierunek, zadanie i konto, lecz kod nie dołącza podpisu, identyfikatora dostarczenia ani czasu konkretnego scoringu. Kod deklaruje timeout i ponowienia, ale ich faktycznej skuteczności dla POST nie zakładamy. Nie testowano kontrolowanego webhooka, ponieważ ten sposób zbierania został wyłączony decyzją użytkownika.

## Kontrakt

POST `tasks/:taskId/complete|uncomplete`: JWT konta i body `{ operationId: UUID }`. Właściciel wyłącznie z JWT. Powtórzenie identyfikatora musi dotyczyć tego samego zadania i kierunku. Dokument operacji powstaje przed wywołaniem dostawcy. Unikalne indeksy bazy blokują równoległe operacje danego zadania oraz powtórne zapisanie zdarzenia `(owner, operationId)`. Zdarzenie powstaje tylko po potwierdzonej zmianie, nigdy dla no-op. Powtórzenie potwierdzonej operacji ponawia jedynie zapis lokalny. Sukces wymaga zapisania zdarzenia i zakończenia potwierdzenia operacji.

Czas historii to czas potwierdzenia operacji przez serwer aplikacji. `receivedAt` oznacza utrwalenie lokalne. Nie jest to dostarczony przez Habitikę czas wystąpienia. Kolejność potwierdzonych operacji aplikacji opiera się o czas i `_id`, przy serializacji operacji tego samego zadania. Dzienny stan Daily opisuje ostatnie zapisane `up/down` danego ID, a nie pełny cykl Daily u dostawcy.

Nie ma rozproszonej transakcji między MongoDB a Habitica. Awaria po scoringu, przed utrwaleniem potwierdzenia, pozostawia operację nierozstrzygniętą i lukę w historii. Automatyczne ponowienie takiej operacji jest blokowane (409); należy odtworzyć stan u dostawcy. Nie deklarujemy exactly-once scoringu w Habitica ani pełnego pokrycia. Ruch wykonany w innych klientach może zmienić zadanie i nie jest historią aplikacji.

GET `history`: typy CSV, limit 1–200 (domyślnie 50), zakres `start/end` jako lokalne daty Europe/Warsaw (początek włącznie, koniec wyłącznie, do 366 dni), podpisany kursor powiązany z kontem i filtrami. GET `history/summary`: pełna agregacja zakresu, bez limitu listy; domyślnie bieżący tydzień poniedziałek–poniedziałek. Brak pełnego pokrycia jest jawny w `coverage`. Kalendarz pobiera pełne 42 widoczne dni, trend bieżący tydzień.

## Wdrożenie i stare dane

Najpierw zabezpieczony BE oraz reset odczytów FE. Stare rekordy bez właściciela pozostają niewidoczne. `scripts/migrate-history.ts` domyślnie wykonuje podgląd z manifestu `{ records: [{ eventId, owner, evidence }] }`; wymaga osobnego `AUDIT_MONGO_URI`. `--apply` przypisuje wyłącznie nadal nieprzypisane rekordy, bez usuwania. Nie stosować automatycznego backfillu na podstawie obecnego konta ani globalnej zmiennej. Historyczne wpisy dostają `source=legacy` i nie są podstawą pewnego stanu ukończenia.

Przed uruchomieniem nowych zapisów wykonać `node --import tsx scripts/prepare-audit-indexes.ts` z jawnie wybraną bazą, wcześniej na kopii testowej. Skrypt blokuje niejednoznaczne powiązania Habitiki i dodaje wymagane indeksy bez usuwania dotychczasowych. Nie uruchomiono migracji na danych użytkowników ani produkcji.
