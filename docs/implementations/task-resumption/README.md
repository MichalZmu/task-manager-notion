# Pomóż mi wrócić — obsługa i wdrożenie

Funkcja dla pojedynczego To Do Habitica. Użytkownik podaje własny klucz OpenAI API i jawnie klika generowanie. Odczyty zapisanej analizy i źródeł nie kontaktują się z OpenAI. Po wdrożeniu generowanie pozostaje OFF do zakończenia pilotażu jakości.

## Dane i API

Opis/nazwa oraz do 50 ostatnich wpisów trafiają do OpenAI, w budżecie 24 000 znaków treści (do 4 000 na opis/nazwę). Wynik wskazuje ograniczone pokrycie. Przechowujemy ostatni poprawny wynik, metadane aktualności i 24-godzinne tombstone operacji. Po usunięciu wpisu atomowo usuwamy wynik i jego baseline. Edycja/dodanie wpisu oznacza wynik jako nieaktualny. Wymiana konta Habitica przez istniejący PUT usuwa treści starego zakresu; sama wymiana credentials tego samego konta zachowuje wynik i unieważnia wywołania w toku.

- GET/PUT/DELETE `/api/user/openai`: status, zastąpienie lub usunięcie zaszyfrowanego klucza. DELETE nie usuwa wyników ani nie resetuje limitów.
- GET/POST/DELETE `/api/habitica/tasks/:taskId/resumption`: odczyt, jawne generowanie z `{operationId: UUID}` albo usunięcie wyniku.
- GET `/api/habitica/tasks/:taskId/progress/:entryId`: pojedynczy wpis jako źródło.
- GET `/api/habitica/tasks/:taskId/resumption/task`: aktualny opis jako źródło `{task:{name,notes}}`. To addytywny szczegół implementacyjny potrzebny pełnemu dziennikowi; stary ProgressPage i wrapper Habitica nie otrzymują pola notes.

Każdy odczyt źródła i wyniku ponownie sprawdza właściciela oraz aktualną integrację. Wynik może być nieaktualny lub mieć niepotwierdzoną aktualność; nie wykonuje działań. Źródła renderowane jako tekst, bez HTML/modelowych URL. Usunięcie danych online nie oznacza natychmiastowego usunięcia kopii zapasowych. `store:false` nie gwarantuje zerowej retencji po stronie dostawcy.

## Konfiguracja

Sekrety umieszczaj wyłącznie w konfiguracji hostingu lub ignorowanym lokalnym `.env`. `.env.example` zawiera wyłącznie nazwy i puste wartości.

| Zmienna | Znaczenie |
|---|---|
| AI_RESUMPTION_ENABLED | `true` włącza wyłącznie generowanie; domyślnie false. |
| AI_RESUMPTION_MODEL | Identyfikator przetestowanego modelu obsługującego Responses API i Structured Outputs. Bez automatycznego fallbacku. |
| AI_RESUMPTION_ACTIVE_KEY_ID | Aktywny identyfikator klucza szyfrującego: litery/cyfry/underscore/myślnik, do 64 znaków. |
| AI_RESUMPTION_KEYRING | Sekretny JSON: identyfikator → base64 dokładnie 32 losowych bajtów. Wygeneruj materiał w używanym bezpiecznym narzędziu/menedżerze sekretów; nie zapisuj go w repo ani logach. |

Klucz użytkownika jest szyfrowany AES-256-GCM z losowym nonce i AAD właściciela. Nie zmieniamy istniejącego ENCRYPTION_KEY ani formatu credentials Habitica. Brak keyring/modelu blokuje nowe zapisy/generowanie, ale nie odczyt wyników i DELETE klucza. Klucz OpenAI z nieważnym billingiem lub bez dostępu do modelu nie zostaje zastąpiony innym kontem. Subskrypcja ChatGPT nie zapewnia środków API.

## Kolejność wdrożenia i kontrola gotowości

1. Utrzymać OFF. Przygotować keyring/model i środowisko MongoDB replica set albo sharded cluster obsługujące transakcje. Standalone nie obsługuje zmienionych mutacji dziennika/ustawień po wdrożeniu tej wersji, nawet przy OFF.
2. Po buildzie uruchomić `node dist/scripts/prepare-ai-resumption.js` w docelowym środowisku z jawnym MONGO_URI. Skrypt tworzy unikalne indeksy jawnie również przy autoIndex:false, wykonuje transakcję na nowym losowym zakresie probe i usuwa probe. Sukces zwraca indexes/transactions ready; błąd blokuje rollout. Nie czyta treści użytkowników.
3. Wdrożyć backend OFF, potem frontend obsługujący brak capability. Stary frontend działa z nowym backendem na wspieranej topologii; nowy frontend bez nowego API ukrywa niedostępne akcje.
4. Zaktualizować oba `.github/e2e-companion.json` do pełnych SHA. Kolejność bez cyklu: backend PR z istniejącym frontendem, frontend PR z konkretnym nowym backendem, następnie przypięcie docelowego frontendu w backendzie. Wspólny harness aktualizować w obu repo.
5. Wykonać wymagane kontrole, E2E i UI QA na izolowanych danych. Dopiero po pilotażu poniżej operator świadomie ustawia ON. Implementacyjny PR nie wdraża aplikacji i nie włącza flagi.

## Pilotaż jakości — bramka włączenia

Nie wykonano wywołań na prywatnym koncie OpenAI podczas implementacji. Pięć świadomie wybranych zadań z opisem i dziennikiem po przerwie należy przetestować na własnym kluczu i wybranym modelu. Co najmniej cztery wyniki powinny pozwolić wznowić pracę bez ponownego czytania całej historii; w próbce zero faktów niepopartych źródłami. Zapisać tylko ocenę, datę, wersję promptu/modelu i decyzję, bez kopii notatek, kluczy i pełnych odpowiedzi. Wynik próbki nie gwarantuje ogólnej bezbłędności.

## Koszt, timeout i ponowienia

Limit 5 startów/h oraz 20/dzień UTC na konto; rezerwacja próby jest konserwatywnie zużyta także przy awarii procesu po claim, przed kontaktem z OpenAI. To nie jest limit kwoty rachunku. Provider ma 45 s, całe żądanie 75 s, proxy powinno pozwalać co najmniej 80 s. Zerwanie połączenia nie cofa możliwego kosztu. Klient i adapter nie ponawiają automatycznie POST. Po timeout/niepewnym zapisie najpierw GET; znany operationId przez 24 h nie uruchamia kolejnego modelu. Stare tokeny i wygasłe lease nie publikują wyniku. Stan wygasły porządkuje kolejny odczyt/start bez background job.

## Rotacja i usuwanie

Rotacja klucza głównego: dodać nowy keyId do keyring, przełączyć ACTIVE_KEY_ID, zachować stare klucze do odszyfrowania. W kontrolowanej migracji w transakcji account fence odszyfrować dotychczasową wartość i zaszyfrować nowym aktywnym kluczem; warunkowo potwierdzić niezmienioną keyRevision/ciphertext, nie resetować limitów ani credential revision przy samej rotacji szyfrowania. Zweryfikować wszystkie pozostałe keyId przed usunięciem starego materiału. Ten runbook nie upoważnia do wykonywania migracji na produkcji.

Brak nowego publicznego usuwania konta i disconnect. Przy administracyjnym usuwaniu konta: zatrzymać ruch i procesy wykonujące operacje tego konta, usunąć User zgodnie z osobną procedurą administracyjną, następnie wywołać testowany serwis `purgeAiAccount(owner)` z services/ai-invalidation. Odmawia dla istniejącego User i transakcyjnie usuwa treści, sekret i koordynator usuniętego konta. Jest idempotentny. Nie uruchamiać końcowego purge przy aktywnych procesach, które mogłyby odtworzyć pusty koordynator. Bezpośrednie kasowanie wpisów w Mongo z pominięciem transakcyjnego serwisu nie jest wspieranym przepływem produktu.

## Rollback

Najpierw OFF. Zachować backend co najmniej wersji oferującej GET/DELETE klucza/wyniku i atomową invalidację. Frontend można cofnąć osobno. Pełny rollback do starszego backendu wymaga maintenance: zatrzymać procesy/ruch, usunąć wszystkie wyniki i klucze AI według procedury operatora, dopiero cofnąć kod. Nie usuwać dzienników. Samo OFF nie umożliwia cofnięcia atomowych mutacji bez utraty ochrony pochodnych treści.

## Weryfikacja

Jednostki izolują HTTP/Mongo; integracje używają MongoMemoryReplSet i atrap Habitica/OpenAI. Testy obejmują A→B→retry A, awarię po claim, nieznany commit, zmianę klucza i usunięcie wpisu podczas generowania, rollback i restart. Frontend testuje SSR, focus/storage, zmianę konta, brak automatycznego POST, źródła, potwierdzenia, demo bez realnego API. Pokrycie wszystkich źródeł 100% jest obowiązkowe; scenariusze przeglądarkowe go nie zastępują.
