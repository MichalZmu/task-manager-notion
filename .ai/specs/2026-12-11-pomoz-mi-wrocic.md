# Pomóż mi wrócić

Supersedes: .ai/specs/2026-12-10-pomoz-mi-wrocic.md
Status: Ready
Readiness meaning: dokument technicznie gotowy do implementacji po przeglądzie; nie oznacza zatwierdzenia wdrożenia ani uprawnienia do użycia prywatnych danych/kluczy. Zakres potwierdzony przez użytkownika, poprawki zlecone 2026-12-11.
Date: 2026-12-11
Source brief: .ai/specs/briefs/2026-12-10-pomoz-mi-wrocic.md
Revision basis: .ai/analysis/pre-implement-2026-12-10-pomoz-mi-wrocic.md

## 📝 TLDR

Proponowana funkcja pomaga wrócić do To Do Habitica po przerwie: po kliknięciu podsumowuje dziennik i wskazuje jeden sugerowany następny krok. Każdy użytkownik podaje własny klucz OpenAI, zapisany zaszyfrowany na backendzie; ostatni wynik pozostaje na koncie. Rewizja naprawia ustalenia audytu bez dodawania publicznego usuwania konta ani odłączania Habitica.

## 📝 Problem Statement

Użytkownik potwierdził, że wpisy zwykle wystarczają do przypomnienia kontekstu, lecz po dłuższej przerwie musi je ponownie przeglądać. Celem jest skrócenie tego powrotu, nie planowanie tygodnia ani chatbot. Skuteczności jeszcze nie zmierzono: pilotaż na pięciu świadomie udostępnionych przykładach ma dać co najmniej cztery użyteczne wyniki i zero niepopartych faktów w próbce. To warunek włączenia funkcji, nie gwarancja bezbłędności.

## 📝 Prior spec drift

Poprzedni spec nie został zaimplementowany. Obecny TaskProgressService pobiera /api/habitica/tasks/:taskId/progress (3 wpisy w skrócie, 20 na stronie pełnego dziennika). Backend services/task-progress.ts izoluje wpisy przez owner, habiticaUserId, taskId, lecz nie unieważnia analiz, bo jeszcze ich nie ma. getOwnedHabiticaTodo w services/habitica.ts zwraca id/name/completed bez notes, mapuje upstream 403 i 404 na ten sam publiczny błąd. routes/user.routes.ts i controllers/user.controller.ts oferują GET/PUT Habitica bez odłączania; w przejrzanym routes/controllers/services nie znaleziono aplikacyjnego usuwania konta. Rewizja projektuje nowe zachowanie, nie odtwarza rzekomo istniejących hooków.

## 📝 Proposed Solution

W panelu i pełnym dzienniku TaskProgressComponent dodać akcję „Pomóż mi wrócić”. Wynik ma trzy sekcje: gdzie skończyłeś, co pozostało otwarte, proponowany następny krok. Fakty wskazują wpisy lub opis zadania, brak informacji jest jawny. Użytkownik może wygenerować ponownie i usunąć wynik. Odczyt zapisanego wyniku nigdy nie wywołuje AI.

Ustalenia użytkownika: tylko Habitica, własny klucz, zapis ostatniego wyniku, generowanie wyłącznie po kliknięciu. Polecenie poprawy zgodnie z audytem realizujemy przez jego rekomendację zachowania tego zakresu. Nie dodajemy publicznego lifecycle kont ani disconnect. Obsługujemy rzeczywistą zmianę powiązania przez istniejący PUT oraz administracyjny runbook czyszczenia danych AI. Nie zmieniamy treści zadań, kalendarza i planów. Alternatywa ręcznego czytania dziennika pozostaje dostępna; indeksowanie całej bazy/RAG nie jest potrzebne dla jednego zadania.

## 📝 Research


- [Outline — Search & AI answers](https://docs.getoutline.com/s/guide/doc/search-ai-answers-NIKPvYrx06) wiąże odpowiedzi z uprawnieniami i pokazuje źródła. Przejmujemy te zasady, pomijamy indeksowanie całej bazy i wyszukiwanie semantyczne: znamy jedno zadanie.
- [AnythingLLM — OpenAI](https://docs.anythingllm.com/setup/llm-configuration/cloud/openai) wymaga własnego klucza i działających rozliczeń. Przejmujemy czytelną konfigurację dostawcy; pomijamy wielu dostawców, agentów i wybór dowolnego endpointu.
- [OpenAI — key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety) zaleca kierowanie żądań przez backend. Klucz nie jest częścią bundle, localStorage, odpowiedzi GET ani telemetrii.
- [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) pomaga utrzymać schemat, ale nie zastępuje walidacji źródeł i obsługi odmowy, przerwanego wyniku czy błędu API.
- [OpenAI — data controls](https://developers.openai.com/api/docs/guides/your-data): store:false nie oznacza braku wszystkich zapisów po stronie dostawcy; domyślne logi monitorowania nadużyć mogą zawierać treści. Nie obiecujemy zerowej retencji u dostawcy.

Źródła sprawdzono 2026-12-11; powyższe są wzorcami i ograniczeniami, nie dowodem skuteczności tej funkcji.

## 📝 Delta

### Capability: task-resumption

#### ADDED Requirement: Generowanie na żądanie
System SHALL uruchamiać generowanie wyłącznie po kliknięciu uwierzytelnionego właściciela.
##### Scenario: Otworzenie i kliknięcie
- WHEN użytkownik otwiera dziennik
- THEN może odczytać ostatni wynik bez wywołania OpenAI.
- WHEN kliknie generowanie przy poprawnej konfiguracji i dostępnych wpisach
- THEN powstaje jeden wynik, z najwyżej jedną aktywną generacją na konto.

#### ADDED Requirement: Własny klucz
System SHALL umożliwiać zapisanie, zastąpienie i usunięcie własnego klucza bez ujawniania go w odpowiedziach API.
##### Scenario: Usunięcie i ponowny zapis klucza
- WHEN klucz usunięto i zapisano ponownie w trakcie analizy
- THEN stare wywołanie nie może opublikować wyniku; wcześniejszy poprawny wynik pozostaje dostępny po kontroli dostępu.

#### ADDED Requirement: Fakty i źródła
System SHALL pokazywać krótkie fakty ze źródłami oraz najwyżej jeden jawnie oznaczony następny krok.
##### Scenario: Niepełne lub błędne dane
- WHEN wpisy nie określają otwartych spraw
- THEN wynik stwierdza brak informacji zamiast ich nieistnienia.
- WHEN odpowiedź wskazuje źródło spoza wejścia
- THEN nie zastępuje poprawnego zapisu.

#### ADDED Requirement: Aktualność zapisu
System SHALL zapisywać tylko ostatni poprawny wynik i podawać jego aktualność bez automatycznego generowania.
##### Scenario: Edycja i błąd generowania
- WHEN dodano/edytowano wpis albo zmieniono opis zadania
- THEN stary wynik jest oznaczony jako nieaktualny.
- WHEN ponowne generowanie się nie powiedzie
- THEN poprzedni wynik pozostaje dostępny, o ile nie został usunięty lub unieważniony z przyczyn ochrony treści.

#### ADDED Requirement: Izolacja i usuwanie
System SHALL izolować wynik zakresem owner/habiticaUserId/taskId i nie odtwarzać usuniętej analizy spóźnioną odpowiedzią.
##### Scenario: Usunięcie wpisu lub wyniku
- WHEN usunięcie wpisu zakończyło się sukcesem
- THEN kolejne odczyty nie wydają analizy z pochodną usuniętej treści, również po restarcie.
- WHEN usunięto wynik w trakcie generowania
- THEN spóźniona odpowiedź nie odtwarza zapisu.

#### ADDED Requirement: Zmiana powiązania Habitica
System SHALL usuwać wyniki starego powiązania przy poprawnie zatwierdzonej zmianie habiticaUserId.
##### Scenario: Przełączenie integracji
- WHEN istniejący PUT Habitica poprawnie zapisze inne habiticaUserId
- THEN poprzedni zakres analiz i jego generacje są unieważnione, bez wywołania OpenAI.

#### ADDED Requirement: Bezpieczne ponowienie
System SHALL przez 24 h rozpoznawać operationId także po zastąpieniu lub usunięciu wyniku.
##### Scenario: A, B i ponowienie A
- WHEN A zakończyło generowanie, potem B zastąpiło wynik, a A ponowiono w ciągu 24 h
- THEN API odmawia ponownego wykonania bez kolejnego wywołania OpenAI.

### Capability: task-progress

#### MODIFIED Requirement: Atomowe usunięcie wpisu dziennika
System SHALL usuwać wpis i pochodną analizę atomowo, zachowując istniejący publiczny sukces {id} i dotychczasowe błędy walidacji/własności.
##### Scenario: Awaria pomiędzy zapisami
- WHEN zapis usunięcia wpisu lub unieważnienia analizy nie powiedzie się przed commitem
- THEN oba zapisy są wycofane, a API nie potwierdza usunięcia wpisu.
Frozen by: `services/task-progress.test.ts` (backend; krok P1.1 zapisuje test aktualnego zachowania przed zmianą, P2.1 aktualizuje oracle).

### Capability: habitica-settings

#### MODIFIED Requirement: Zapis powiązania Habitica
System SHALL zachować weryfikację credentials i publiczny kształt odpowiedzi PUT Habitica, a zmianę powiązania zatwierdzać atomowo z unieważnieniem starych analiz.
##### Scenario: Nieudana weryfikacja lub commit
- WHEN Habitica nie potwierdzi credentials albo transakcja zapisu zawiedzie
- THEN poprzednie powiązanie i analizy pozostają bez zmian, a API zwraca dotychczasowy właściwy błąd.
Frozen by: `controllers/user.controller.characterization.test.ts` (nowy plik testu backendu tworzony w P1.1 przed zmianą zachowania).

## 📝 Architecture

Backend: nowy router routes/task-resumption.routes.ts i services/task-resumption.ts, repozytorium stanu oraz adapter OpenAI z atrapą transportu w testach. Auth przez istniejące authenticateToken/AuthenticatedRequest, walidacja Zod. Nie wywoływać własnego HTTP API z serwisów. Angular: serwis instancjonowany przy TaskProgressComponent, oddzielony od draftów wpisów, resetowany przy zmianie zadania/konta/integracji; opóźnione odpowiedzi ignorowane jak w TaskProgressService.

### Autoryzowany kontekst Habitica

Wprowadzić wewnętrzny getOwnedHabiticaTodoContext(owner, taskId): {habiticaUserId, task:{id,name,completed,notes}}. notes: brak → pusty string; nie-string → błąd niepoprawnego upstream wyłącznie w nowym helperze kontekstu. Stary wrapper zachowuje akceptację danych id/text/completed mimo błędnego notes (nie waliduje pola, którego nie używa); test kompatybilności obejmuje ten przypadek. Współdzielić pobranie/walidację z dotychczasowym helperem; getOwnedHabiticaTodo nadal zwraca dokładnie dotychczasowe {habiticaUserId,task:{id,name,completed}}. Nie dodawać notes do ProgressPage.

Wewnętrzny błąd szczegółowy ma reason: upstream-not-found / upstream-forbidden / wrong-owner / wrong-type / integration / invalid-upstream i upstreamStatus:number|null. Dotychczasowy wrapper zachowuje publiczne błędy, łącznie z mapowaniem 403 na 404. Nowa funkcja nie wykorzystuje samego publicznego status===404 do cleanup. Tylko rzeczywisty upstream-not-found po autoryzacji zakresu pozwala usunąć wynik; 403/obcy właściciel/błędny typ blokują wydanie wyniku bez destrukcyjnego cleanup. Przy timeout nie wydawać wyniku bez skutecznej bieżącej kontroli dostępu.

### Dobór kontekstu

Najnowsze 50 wpisów według workDate/createdAt/_id malejąco, a w promptcie chronologicznie. Budżet 24 000 znaków, w tym 4 000 na nazwę/notes; pozostały na najnowsze wpisy. Zbyt długi najnowszy wpis skrócić jawnie. Zapisać selectedCount/totalCount/fromDate/toDate/truncated. UI informuje o pominięciu starszych danych. Brak wpisów: NO_PROGRESS bez wywołania AI. Wynik opiera się wyłącznie na przekazanym fragmencie.

Fingerprint SHA-256 deterministycznego kontekstu obejmuje nazwę, notes, selectorVersion, wszystkie ID wpisów i updatedAt. Rewizja Mongo dodatkowo wykrywa mutacje nawet przy tej samej dacie updatedAt. Opis Habitica pozostaje zewnętrzny: sprawdzamy go przed generowaniem i tuż przed publikacją, podajemy checkedAt; nie obiecujemy atomowego wykrywania zewnętrznej edycji po tej kontroli.

### Koordynacja i transakcje — naprawa F1/F2

Używać istniejącego wzorca Mongoose Connection.transaction, readConcern snapshot i writeConcern majority. Wymagany replica set lub sharded cluster obsługujący transakcje (E2E ma replica set, deploy wskazuje Atlas; topologię faktycznego środowiska sprawdzić przed wdrożeniem). Nie wykonywać HTTP wewnątrz callbacków transakcji: callback może zostać ponowiony przez driver. Jednostki izolują sesje, a nowe integracje używają MongoMemoryReplSet zamiast standalone. Zewnętrzny koszt tylko po pomyślnym claim commit.

Wszystkie transakcje zmieniające dane AI, wpisy dziennika i powiązanie Habitica najpierw zapisują wspólny AiAccountState (inc fence), a następnie task state i pozostałe dokumenty. To wspólny punkt konfliktu, nie blokada trzymana przez HTTP. Stan konta istnieje również bez sekretu, nie jest kasowany przy DELETE klucza, a keyRevision i integrationEpoch rosną monotonicznie. Kolejność tworzenia: atomowy upsert rekordu konta poza transakcją, konflikt unikalności odczytać, dopiero potem właściwa transakcja. Zmiana konta/integracji, usunięcie klucza lub wyniku ma pierwszeństwo przez fencing przy commicie.

1. Preflight bez kosztu: auth, owner istnieje, własność zadania i zgodność bieżącego habiticaUserId. Kontrole ON/model/keyring/niepustego dziennika dotyczą wyłącznie nowego startu i następują po rozstrzygnięciu istniejącego operationId w claim; jego odczyt nie wymaga działającego klucza ani włączonego generowania. Limit całego POST 75 s, transport Habitica 10 s na pobranie, OpenAI 45 s, DB/pozostałe czynności w pozostałym deadline; proxy co najmniej 80 s. Lease konta 120 s, bez automatycznego wydłużania.
2. Claim transaction: odczytać i zapisać AiAccountState, potwierdzić bieżącego User i integrację; po housekeeping sprawdzić operationId w task state PRZED kontrolą klucza, limitów i activeGeneration dla nowego startu. Istniejące ID rozstrzygać zgodnie z idempotencją nawet gdy inne zadanie konta jest w trakcie generowania lub klucz usunięto; nie jest to nowe wywołanie. Dopiero dla nieznanego ID sprawdzić ON, model/keyring, klucz/revision, niepusty dziennik i brak niewygasłej activeGeneration. Zebrać snapshot wybranych wpisów, ich liczby i journalRevision. Atomowo zarezerwować operation tombstone, token generacji, epoch/revisions oraz limity 5/h i 20/dzień UTC. Okna i liczniki są w tym samym AiAccountState, bez AiUsageBucket. Przekroczony limit/obce ID nie wywołują dostawcy. Rezerwacja po commicie liczy się jako próba także po crashu przed HTTP; UI mówi o limicie prób, nie gwarantowanej liczbie płatnych wywołań.
3. Wywołać OpenAI raz, poza transakcją, z kluczem odpowiadającym claim revision. SDK maxRetries:0. Ustawiać store:false, max_output_tokens:1200, strict JSON Schema, stały host api.openai.com, bez tools/history/agentów. Prompt traktuje notes/wpisy jako dane, nie instrukcje. Walidować źródła, limity, odmowę i niepełny wynik.
4. Sprawdzić ponownie Habitica poza transakcją (własność, notes, name). Finalize transaction zapisuje wspólny account fence i task state: sprawdzić ten sam token, lease niewygasłe, keyRevision/integrationEpoch/journalRevision/analysisEpoch niezmienione, User nadal istnieje i ma tę integrację, fingerprint zgodny z ponowną kontrolą zewnętrzną. Zapisać nowy lastResult wraz z lastResultContext i zakończony tombstone, zwolnić activeGeneration. Niespełnienie warunków → zakończyć jako invalidated bez zapisu wyniku. Nie wolno poprzestać na sprawdzeniu wersji poza transakcją.
5. Awaria dostawcy: transakcja zamyka operację jako failed i zwalnia activeGeneration tylko przy swoim tokenie. Crash procesu: wygasła activeGeneration oznaczana jako expired przy następnym GET/POST/operacji administracyjnej w transakcji, bez ponowienia AI i bez nadpisania nowszego tokenu. Znany token po upływie lease nie może finalizować. Nie ma background job koniecznego dla poprawności; GET oblicza generating=false po terminie nawet przed housekeeping.
6. Nieznany wynik commitu: driver ponawia sam commit zgodnie z mechanizmem Mongo, nie HTTP; następnie odczytać operationId. Jeżeli nadal brak potwierdzenia, 503 AI_STORAGE_UNAVAILABLE z informacją o możliwym koszcie. Klient nie ponawia POST automatycznie, może odczytać GET. Callback transakcji nigdy nie wywołuje dostawcy.

### Idempotencja, zmiany klucza i dziennika

OperationId w zakresie zadania jest pamiętane 24 h od claim. Pending → 409 GENERATION_IN_PROGRESS; completed i nadal ten sam lastResult → 200 aktualny zapis; completed ale zastąpiony/usunięty, failed/expired/invalidated → 409 OPERATION_FINISHED. Po 24 h gwarancja wygasa; świadome nowe generowanie zawsze tworzy nowe UUID. Prune tylko wygasłych tombstone w transakcji; nie usuwać całego task state ani stosować TTL do tego dokumentu.

PUT/DELETE OpenAI: ta sama transakcja zwiększa keyRevision, usuwa activeGeneration i odpowiednio zastępuje/usuwa ciphertext. Stan konta, revisions i limity pozostają; usunięcie/dodanie klucza nie resetuje limitów. Stary task tombstone może pozostać pending do housekeeping, lecz publikację blokuje brak zgodnego tokenu i revision konta. Usunięcie klucza zachowuje dotychczasowe wyniki.

Mutacje dziennika uczestniczą w transakcjach również przy fladze generowania OFF po wdrożeniu backendu. Create: rzeczywisty nowy wpis zwiększa journalRevision i unieważnia aktywną generację zakresu; retry istniejącego operationId nie podbija rewizji. Update: zapis wpisu i zwiększenie journalRevision, stary wynik pozostaje stale. Delete: zapis usunięcia wpisu + journalRevision + analysisEpoch + unset lastResult + invalidacja tokenu atomowo; przed commitem błąd wycofuje wszystko i daje dotychczasowy błąd operacji. Po udanym commicie nowe GET nie może odczytać starej analizy; rozpoczęty wcześniej odczyt ma swój snapshot/czas sprawdzenia. GET czyta stan/revision i wynik w jednej transakcji snapshot po sprawdzeniu własności. Nie ma częściowo wykonanego cleanup do naprawienia po restarcie. Dla każdej mutacji fence/task writes zapewniają konflikt z finalize. Brakujące task state utworzyć przy pierwszej operacji; dane historyczne startują z journalRevision=0 i są uwzględniane w fingerprint.

DELETE analizy: analiza znika i analysisEpoch wzrasta atomowo; tombstone zachowane, aktywny token tego zadania unieważniony w account i task. Ponowny finalize nie może jej odtworzyć.

### Rzeczywisty lifecycle — naprawa F3

Istniejący PUT /api/user/habitica: sprawdzić credentials HTTP jak dziś, poza transakcją. W transakcji account fence + User update + increment integrationEpoch przy każdej skutecznej wymianie credentials (również dla tego samego habiticaUserId) + invalidacja activeGeneration + usunięcie lastResult starych zakresów. Zachować task state/tombstone do końca okna idempotencji, usuwać treść lastResult, nie dokumenty koordynacji. Niezmienione habiticaUserId nie kasuje wyników; wymiana credentials integracji unieważnia generację przez integrationEpoch, aby starsze wywołanie nie finalizowało. Unikalność przypisania Habitica zachować. Publiczne sukcesy i błędy PUT nie zmieniają kształtu.

Nowe publiczne usuwanie konta i disconnect są poza zakresem. Dla administratora dokumentacja podaje idempotentną procedurę purgeAiAccount(owner): poza ruchem usuwania konta w transakcji zablokować dostęp (User musi być usunięty lub administracyjnie niedostępny), usunąć ciphertext, zwiększyć epochs, skasować treści analiz i zakończyć aktywną generację, następnie usunąć pozostałości danych AI dla owner. Nie nazywać tego istniejącym hookiem ani nie dodawać endpointu. Operacyjny runbook ma wymagać odłączenia ruchu tego konta przed końcowym usunięciem koordynatora; po ponownym uruchomieniu jest bezpiecznie powtarzalny. Dostęp zawsze sprawdza istniejącego User; samo ważne JWT po usunięciu User nie wystarcza. Przyszłe publiczne usuwanie konta musi przejąć ten obowiązek w swoim spec.

## 📝 Data Model

Wszystkie nowe modele Mongoose, wersja schematu 1:

| Model | Pola i indeksy |
|---|---|
| AiAccountState | unikalny owner ref User; fence:number, keyRevision:number, integrationEpoch:number, key:{keyId,nonce,ciphertext,tag,formatVersion:1} lub null (select:false); activeGeneration:null lub {token:UUID,habiticaUserId,taskId,operationId,leaseUntil}; hour:{startsAt,count}, day:{startsAt,count}; updatedAt |
| TaskResumptionState | unikalny (owner,habiticaUserId,taskId); journalRevision:number, analysisEpoch:number; lastResult:Result lub null; lastResultContext:null lub {fingerprint:string,journalRevision:number,analysisEpoch:number,checkedAt:ISO-UTC}; operations:[{operationId,status:pending/completed/failed/expired/invalidated,resultId:UUID lub null,expiresAt,token}]; timestamps |
| TaskProgressEntry (istniejący) | bez nowych wymaganych pól; jego mutacje zmieniają odpowiedni task state w tej samej transakcji |

AiAccountState jest jednocześnie trwałym koordynatorem i opcjonalnym magazynem klucza; GET ustawień nigdy nie serializuje dokumentu modelu. Po DELETE klucza dokument pozostaje. Po zmianie powiązania istniejące wyniki starych zakresów są usunięte, a tombstone nie zawierają treści. Operacje pending są ograniczone jedną generacją konta; limit zaakceptowanych startów 20/dzień utrzymuje rozmiar tablicy 24 h. Tombstone spoza tego okna nie obiecują idempotencji.

Szyfrowanie standardowym node:crypto AES-256-GCM: 32-bajtowy klucz główny z keyring serwera, losowy nonce 12 bajtów dla każdego szyfrowania, tag 16 bajtów, AAD owner+purpose+formatVersion. Brak własnego algorytmu ani fallbacku. Dotychczasowy utils/crypto.ts (CBC/fallback) i istniejące dane Habitica nie są zmieniane. KeyId umożliwia rotację: zachować stary keyring do migracji wszystkich rekordów; migracja warunkowym zapisem ciphertext nie zmienia samej wartości klucza API i nie resetuje rewizji/limitów. Jeśli nie można odszyfrować, blokować generowanie; DELETE nadal działa.

```mermaid
flowchart LR
 classDef newEntity fill:#2f6feb,color:#fff,stroke:#1b4fb0
 classDef existingEntity fill:#e5e7eb,color:#111,stroke:#9ca3af
 entity_1["User — istniejący"]:::existingEntity
 entity_2["TaskProgressEntry — istniejący"]:::existingEntity
 entity_3["AiAccountState — nowy, klucz i koordynacja"]:::newEntity
 entity_4["TaskResumptionState — nowy, rewizje i wynik"]:::newEntity
 entity_1 -->|1 do wielu| entity_2
 entity_1 -->|1 do 0 lub 1| entity_3
 entity_1 -->|1 do wielu| entity_4
```
Wpisy i wynik łączy zakres owner/habiticaUserId/taskId, nie FK do zewnętrznego zadania. Transakcje zapewniają wspólne zatwierdzenie mutacji i invalidacji.

## 📝 API Contracts

Wspólne: authenticateToken, owner z AuthenticatedRequest.user.userId; User musi istnieć. Cache-Control:no-store, body strict Zod, taskId/operationId UUID, entryId Mongo ObjectId; długości i daty jak w obecnym kontrakcie dziennika. Endpoint ustawień nie wymaga Habitica. Endpoint zadania zawsze sprawdza własność i aktualne powiązanie. Nowe odpowiedzi poniżej, istniejące błędy dziennika/PUT Habitica pozostają bez zmian.

```ts
type SourceRef = {type:'task'} | {type:'entry', entryId:string};
type Fact = {text:string, sourceRefs:SourceRef[]};
type Result = {
 schemaVersion:1; summaryId:string; generatedAt:string; model:string;
 promptVersion:string; selectorVersion:string;
 facts:Fact[]; openItems:Fact[];
 nextStep:{text:string, sourceRefs:SourceRef[]}|null;
 limitations:string[];
 coverage:{selectedCount:number,totalCount:number,fromDate:string,toDate:string,truncated:boolean};
};
type ReadResponse = {
 result:Result|null; freshness:'none'|'current'|'stale'|'unknown';
 checkedAt:string|null; generating:boolean;
};
type ErrorResponse = {code:string,error:string,retryAfterSeconds?:number};
```

lastResultContext jest zapisywany atomowo z lastResult przy finalize i usuwany zawsze razem z nim (DELETE, delete wpisu, zmiana identity, cleanup). GET po restarcie porównuje baseline journalRevision/analysisEpoch/fingerprint z bieżącym stanem; żadnych baseline nie rekonstruuje z bieżących rewizji. integrationEpoch nie jest baseline aktualności: sama wymiana klucza tego samego konta Habitica nie zmienia treści wyniku.

Result jest publicznym DTO: nie zawiera fingerprint/epochs/tokenów/tombstone/ciphertext. summaryId UUID, generatedAt/checkedAt ISO UTC, coverage dates YYYY-MM-DD. Facts/openItems po 0–3 elementy, każdy text 1–400 znaków i 1–5 sourceRefs. nextStep text 1–400, 0–5 refs, zawsze sugestia; limitations 0–3 stringi po 1–400. Łącznie tekst do 2 000 znaków. Źródła tylko z przesłanego wejścia i tego zakresu; entryId walidowane ObjectId. Puste sekcje otrzymują stałą informację UI o braku danych, nie wymyślony tekst modelu.

| Endpoint nowy | Wejście | Sukces |
|---|---|---|
| GET /api/user/openai | brak | 200 {configured:boolean,updatedAt:string|null,generationEnabled:boolean}; configured oznacza zapis, nie potwierdzenie poprawności klucza |
| PUT /api/user/openai | {apiKey:string}, trim 16–1024 znaki | 200 ten sam status, bez wywołania OpenAI |
| DELETE /api/user/openai | brak | 204; idempotentne nawet przy kluczu null/niepoprawnym keyring |
| GET /api/habitica/tasks/:taskId/resumption | brak | 200 ReadResponse |
| POST /api/habitica/tasks/:taskId/resumption | {operationId:UUID} | 200 ReadResponse z wynikiem po claim/finalize; brak automatycznych retry |
| DELETE /api/habitica/tasks/:taskId/resumption | brak | 204, idempotentna invalidacja |
| GET /api/habitica/tasks/:taskId/progress/:entryId | brak | 200 {entry:ProgressEntry}; zakres autoryzowany nawet poza stroną UI |

Result null → freshness:none, checkedAt czas udanej kontroli dostępu. Przy istniejącym wyniku current wymaga zgodności journalRevision/analysisEpoch/fingerprint; lokalna zmiana daje stale. Unknown dopuszczalne tylko gdy aktualna własność została potwierdzona, ale nie udał się dalszy odczyt aktualności; checkedAt:null, UI nie twierdzi, że wynik jest bieżący. Nieudana kontrola dostępu daje błąd bez wyniku. Wygasła lease → generating:false; housekeeping nie wywołuje AI.

Przykład pustego odczytu: {"result":null,"freshness":"none","checkedAt":"2026-12-11T12:00:00.000Z","generating":false}. Przykład błędu limitu: {"code":"AI_LIMIT","error":"Osiągnięto limit prób analizy.","retryAfterSeconds":600}. Testy kontraktów walidują pełny przykład Result ze źródłem task i entry.

Nowe błędy: 400 INVALID_INPUT; 401 AUTH_REQUIRED (tylko sesja aplikacji, istniejący frontend wylogowuje); 404 TASK_UNAVAILABLE/ENTRY_NOT_FOUND/ACCOUNT_NOT_FOUND; 409 GENERATION_IN_PROGRESS/CONTEXT_CHANGED/OPERATION_FINISHED; 422 NO_PROGRESS/AI_KEY_REQUIRED/AI_KEY_INVALID/AI_MODEL_UNAVAILABLE; 429 AI_LIMIT; 502 AI_INVALID_OUTPUT/AI_REFUSAL; 503 INTEGRATION_ERROR/AI_UNAVAILABLE/AI_STORAGE_UNAVAILABLE/AI_DISABLED/AI_CONFIG_INVALID; 504 AI_TIMEOUT. Upstream OpenAI 401 mapuje do AI_KEY_INVALID, nigdy do wylogowania aplikacji; jego 429 do AI_UNAVAILABLE, bez automatycznego retry. Nie zwracać body dostawcy. Limity prób nie gwarantują maksymalnej kwoty rachunku.

### Konfiguracja wdrożenia

- AI_RESUMPTION_ENABLED: 'true'/'false', domyślnie false; tylko generowanie. Odczyt/usuwanie i invalidacja dziennika działają przy false.
- AI_RESUMPTION_MODEL: niepusty identyfikator modelu wspierającego Structured Outputs; brak przy ON → AI_CONFIG_INVALID. Dobór modelu przez operatora na podstawie pilotażu, bez fallbacku na inne konto/model.
- AI_RESUMPTION_ACTIVE_KEY_ID: identyfikator ^[A-Za-z0-9_-]{1,64}$.
- AI_RESUMPTION_KEYRING: sekret JSON mapujący keyId na base64 dokładnie 32 bajtów, bez wartości w dokumentacji/.env.example. ACTIVE_KEY_ID musi istnieć. Błędne/brakujące keyring blokuje zapis klucza i generowanie, ale nie uruchomienie starej aplikacji ani odczyt/usuwanie analiz i klucza.
- Stały endpoint OpenAI, żadnych URL od użytkownika. Logi konfiguracji bez wartości keyring i kluczy. Request body na endpointach ustawień oraz prompty/wyniki wyłączone z logowania/tracing.

## 📝 UI/UX

Referencje: TaskProgressComponent (panel i pełny dziennik), SettingsComponent i jego istniejąca sekcja Habitica. Formularz klucza używa FormFieldComponent i obecnych kontrolek/buttons, akcje dziennika ButtonComponent, potwierdzenie usuwania jak istniejący ConfirmPopup. Tokeny, układ mobilny i jasny/ciemny motyw jak obecne ekrany, bez nowego systemu i18n (polskie copy).

- Odczyt/loading: aria-live „Wczytywanie podsumowania”, dziennik działa niezależnie. Empty: opis i „Pomóż mi wrócić”; bez wpisów komunikat o potrzebie zapisania postępu. Bez klucza odnośnik do ustawień; konfiguracja wyjaśnia koszt API i wysyłanie notes/wpisów do OpenAI. Pole typu password czyszczone po zapisie; nigdy nie odtwarzać klucza z GET.
- Generowanie: „Przygotowuję podsumowanie”, blokada przycisków generowania, wcześniejszy wynik pozostaje widoczny. Rozłączenie klienta nie gwarantuje cofnięcia kosztu; ponowne otwarcie robi GET.
- Wynik: fakty, otwarte sprawy, „Proponowany następny krok”, czas wygenerowania i pokrycie historii. SourceRef task otwiera istniejący opis; SourceRef entry pobiera autoryzowany wpis i otwiera szczegóły z datą. Nie wykonywać URL modelu i nie renderować HTML/Markdown.
- Stale: „Zadanie lub dziennik zmieniły się od analizy”, przycisk „Wygeneruj ponownie”. Unknown: „Nie udało się potwierdzić aktualności”, odczyt można ponowić bez AI. Permission denied/niedostępne zadanie: ukryć wynik/źródła, komunikat z powrotem do listy, bez generowania.
- Brak funkcji na starszym backendzie (404 endpointu ustawień) lub generationEnabled:false: sekcja generowania ukryta/wyłączona z objaśnieniem, nie blokuje ustawień i dziennika. Dostępne zapisy można czytać/usuwać, gdy nowe backend API istnieje przy OFF.
- Błędy konfiguracji/dostawcy/limitu/zapisu: komunikaty z ErrorResponse, jawny retry tylko kliknięciem; brak podmiany dobrego wyniku. Keyboard, fokus błędu, etykiety, aria-live, status niezależny od koloru. DELETE klucza wyjaśnia, że wyniki pozostają; DELETE wyniku wymaga potwierdzenia.
- Demo: statyczny przykład ze źródłami demo i etykietą, bez realnego klucza/API; scenariusz test:demo blokuje HTTP.

## 📝 Edge Cases & Failure Scenarios

HTTP zewnętrzne zawsze poza transakcjami. Odmowa/niepełny JSON/obce ID/za długi tekst nie zapisują wyniku. Crash po claim nie ponawia dostawcy. Crash pomiędzy usunięciem wpisu i invalidacją wycofuje obie mutacje; po commit analiza nie wraca. Równoległy DELETE/PUT klucza, DELETE wyniku i zmiana powiązania kolidują z finalize na account fence i task revisions. Lease expiry nigdy nie uprawnia starego tokenu do publikacji. Retry callbacka Mongo nie wykonuje HTTP. Przy braku potwierdzenia commitu użytkownik odczytuje GET, nie wykonuje automatycznego POST.

Aktualność zewnętrznego notes jest obserwowana w checkedAt, nie gwarantowana po tym momencie. Timeout Habitica nie usuwa wyniku. Rzeczywisty upstream404 może wyczyścić lastResult w transakcji i unieważnić zakres, bez kasowania tombstone; 403 i lokalne ukrycie dostępu nie są takim dowodem. Usunięcie User przez administratora blokuje odczyt/finalize także przy ważnym JWT; runbook usuwa pozostałości. Kopie zapasowe mają retencję operatora, usunięcie online nie gwarantuje usunięcia z backupu.

## 📝 Migration & Backward Compatibility

Oba repo nie mają BACKWARD_COMPATIBILITY.md; addytywne modele/API oraz zachowanie istniejących odpowiedzi są kontraktem tej zmiany. Nie migrujemy opisów/wpisów ani starego szyfrowania. Wewnętrzny helper szczegółowy nie zmienia kształtów ProgressPage i getOwnedHabiticaTodo. Przed zmianą mutacji dziennika i ustawień wykonać characterization tests (Delta Frozen by). Nowa atomowość przy awarii jest świadomą zmianą zachowania, opisaną w Delta, bez nowego pola w publicznym sukcesie.

1. Konfiguracja/indeksy: dedykowany scripts/prepare-ai-resumption.ts tworzy unikalne indeksy obu kolekcji i sprawdza transakcyjność na dedykowanych dokumentach probe, następnie je usuwa. Skrypt nie czyta treści użytkowników. Błąd blokuje rollout. Nowe opcjonalne zmienne opisane w .env.example bez wartości sekretów; stara aplikacja startuje przy OFF.
2. Backend OFF: deploy obsługujący nowe API i atomowe invalidacje, wcześniej zielone regresje dziennika/PUT Habitica. Nie włączać generowania przed sprawdzeniem realnej topologii transakcji. Standalone Mongo nie jest wspierane przez zmienione mutacje po tym deployu; środowiska dev/integration dla tych ścieżek wymagają replica set. Stare endpointy i ekrany nadal działają na wspieranej topologii.
3. Frontend: graceful handling brakującego nowego API; konfiguracja i źródła w istniejących ekranach. Backend PR testować z aktualnym przypiętym frontendem, frontend PR z konkretnym nowym SHA backendu. Następny backend PR przypina docelowe SHA frontendu; nie tworzyć cyklu wymagającego znajomości wzajemnych przyszłych commitów.
4. Oba .github/e2e-companion.json aktualizowane jawnymi pełnymi SHA; wspólny harness testing/e2e synchronizowany w obu repo, jeśli zmieniany. CI testuje zapis/odczyt/izolację/invalidacje na atrapach Habitica i OpenAI, bez produkcyjnych sekretów.
5. Pilotaż po świadomym uruchomieniu na koncie testowym i własnym kluczu; spełnić próg jakości, potem operator włącza ON. Nie traktować flagi jako pozwolenia na automatyczną analizę.

Rollback operacyjny: najpierw OFF, pozostawić backend wersji co najmniej tej wprowadzającej GET/DELETE klucza i analiz oraz atomowe invalidacje. Frontend można cofnąć osobno. Nie cofać backendu do wersji sprzed invalidacji i nadal obsługiwać mutacji, bo zostawiłoby to stare pochodne treści. Awaryjne pełne cofnięcie wymaga maintenance: zatrzymać ruch, unieważnić generacje, usunąć wszystkie treści wyników i zaszyfrowane klucze według runbooka, dopiero przywrócić starszy backend. Dzienniki pozostają. Same indeksy można zostawić. Rotacja keyring wymaga zachowania starych keyId do udanej migracji, nie zmiany istniejącego ENCRYPTION_KEY.

## 📝 Risks & Impact Review

Wysokie: credentials i swobodny tekst u dostawcy (szyfrowanie, redakcja, store:false i jawna retencja); wyścigi/crash (transakcje, trwałe epochs, failure-injection); infrastruktura transakcyjna (preflight i rollout gates, bez cichego fallbacku). Średnie: błędy wnioskowania (źródła i pilotaż), opóźnienia do 75 s (status UI i proxy), koszt przerwanych wywołań (jawne kliknięcie, brak retry, limity prób). Wynik nie wykonuje działań. Próbka pilotażu nie dowodzi ogólnej poprawności.

## 📋 Phasing

| Faza | Zależności | Kroki | Obserwowalny exit gate |
|---|---|---|---|
| P1 Bezpieczna podstawa OFF | brak; dostępny testowy replica set | P1.1–P1.3 | regresje aktualnych kontraktów zielone; GET/PUT/DELETE klucza testowalne bez AI; probe transakcji/indeksów przechodzi, OFF zachowuje działanie aplikacji |
| P2 Kontekst i ochrona danych | P1; transakcyjne repozytoria | P2.1–P2.3 | awaria między delete wpisu i cleanup nie daje częściowego sukcesu; po restarcie brak wydania usuniętej analizy; notes/403/404 mają właściwe zachowanie |
| P3 Generowanie i UI za flagą | P2; adapter dostawcy i gotowe DTO | P3.1–P3.3 | testy claim/finalize i wszystkich stanów UI zielone; A→B→retry A i DELETE→PUT nie tworzą nowego kosztu/starego zapisu; demo bez HTTP |
| P4 Dostarczenie i włączenie | P1–P3; zweryfikowane SHA i konfiguracja | P4.1–P4.3 | wszystkie komendy CI i E2E zielone; pilot spełnia próg; operator świadomie włącza ON |

Każda faza jest dostarczalnym technicznym przyrostem przy zachowaniu starej aplikacji; jedna zdolność produktowa, bez zależności od przyszłego disconnect/usuwania konta.

## 📋 Implementation Plan

### P1
1. **P1.1 Characterize:** przed zmianą zapisać i uruchomić testy aktualnych create/update/delete wpisu, idempotencji i błędów oraz istniejącego PUT Habitica (weryfikacja/błąd zapisu/konflikt/kształt sukcesu). Osobny commit z testami. Nie zakładać istnienia usuwania konta/disconnect. Frozen by wskazuje istniejący services/task-progress.test.ts oraz nowy controllers/user.controller.characterization.test.ts dodawany w tym kroku; testy dopiero potem zmieniają oracle.
2. **P1.2:** modele, indeksy, config, prepare-ai-resumption i repozytorium account/task z transakcjami; integracje na MongoMemoryReplSet; testy wycofania/próby indeksów. Kod istniejących mutacji jeszcze bez zmiany.
3. **P1.3:** szyfrowanie/keyring, GET/PUT/DELETE OpenAI z revisions i fencing; testy MAC/owner/AAD, złego config, usuwania bez keyring, zastąpienia i braków w logach. OFF, bez wywołań AI.

### P2
1. **P2.1 Change:** podłączyć transakcyjne mutacje dziennika i PUT Habitica; zaktualizować te same characterization tests do Delta. Testy awarii po każdym zapisie, crash/restart, User brak i zmiany powiązania. Opisać purge runbook z testowalnym serwisem czyszczenia danych AI, bez nowego publicznego API.
2. **P2.2:** szczegółowy helper Habitica i zachowanie starego wrappera; nowe źródłowe GET wpisu, snapshot/fingerprint/selector; testy notes brak/niepoprawne, 403/404/owner/type, 0/1/ponad50 wpisów, wielostronicowa historia, skracanie i pokrycie.
3. **P2.3:** GET/DELETE analizy, rewizje i snapshot read, błędy/unknown/none/stale oraz housekeeping wygasłych operacji. Oracle restartu: wygeneruj → restart → current; edytuj → restart → stale (baseline lastResultContext zachowany). Testy izolacji dwóch kont/integracji i niewydawania usuniętej treści po restarcie.

### P3
1. **P3.1:** adapter OpenAI i POST claim/finalize; jednostki z atrapą HTTP. Przetestować 401 dostawcy bez logout, 429/timeout/refusal/incomplete/obce źródło/limity długości i błędy DB.
2. **P3.2:** integracje z replica set: dwa zadania konta, wygaśnięcie lease, crash po claim, ponowienie callbacka/nieznany commit, A→B→retry A, usunięcie wyniku, DELETE+PUT klucza i zmiana integracji w trakcie HTTP. Asercja liczby wywołań modelu i braku nieuprawnionego zapisu.
3. **P3.3:** OpenAI settings z FormField, serwis i sekcja w dwóch widokach dziennika, źródła, reset konta i statyczne demo. Jednostkowe testy każdej gałęzi/stanu, spóźnione odpowiedzi, keyboard/mobile/theme, brak automatycznego POST.

### P4
1. **P4.1:** w każdym repo npm run check, npm run lint, npm run test:coverage, npm run build; backend dodatkowo npm run test:integration. 100% linii/instrukcji/funkcji/gałęzi całego objętego kodu wg AGENTS.md i docs/testing.md, bez wyłączeń/obniżania progów. Jednostki izolują HTTP/bazę; integracje izolowaną MongoDB, dostawców kontrolują atrapy. npm run test:infra i test:demo oraz pełne E2E z przypiętymi companion SHA, bez produkcyjnych danych/sekretów. E2E nie zastępuje jednostek.
2. **P4.2:** dokumentacja konfiguracji/keyring/rotacji/purge/rollbacku, próby indeksów i transakcji, wdrożenie etapami Migration, pilotaż pięciu przykładów (raport bez prywatnej treści), manualna weryfikacja desktop/mobile/theme. Włączyć flagę dopiero po exit gates; nie zmieniać ustawień hostingu w ramach implementacji bez autoryzacji wdrożenia.
3. **P4.3 Archive the Delta:** w PR implementacyjnym zarchiwizować Delta do .ai/specs/capabilities/task-resumption.md, task-progress.md i habitica-settings.md; datowany dokument pozostaje historią. Zmiany wspólnego harnessu synchronizować w obu repo.

### Traceability

| Wymaganie | Faza/krok | Test oracle |
|---|---|---|
| Generowanie na żądanie | P3.1/P3.3 | open→0 wywołań AI, klik→1; równoległy drugi start odrzucony |
| Własny klucz | P1.3/P3.2 | DELETE→PUT blokuje stary token, brak sekretu w DTO/logach |
| Fakty i źródła | P2.2/P3.1 | obce źródło odrzucone, źródło spoza strony odczytane po auth |
| Aktualność zapisu | P2.3/P3.1 | edycja→stale, błąd generowania zachowuje dobry wynik |
| Izolacja/usuwanie | P2.1/P2.3/P3.2 | restart po awarii delete nie daje częściowego sukcesu; po commit wynik niewydawany |
| Zmiana powiązania | P2.1/P3.2 | commit PUT usuwa stare wyniki, błąd wycofuje cały zapis |
| Bezpieczne ponowienie | P3.2 | A→B→retry A: zero dodatkowych wywołań; po24h nowe ID i świadomy start |
| Atomowe usunięcie wpisu (MODIFIED) | P1.1→P2.1 | characterization potem nowy oracle atomowości i niezmienionego publicznego kontraktu |
| Zapis powiązania (MODIFIED) | P1.1→P2.1 | characterization potem invalidacja w tym samym commicie |

## 🔍 Review

Rewizja na zlecenie użytkownika poprawia raport z 2026-12-11. Niezależny przegląd zakresu: jedna zdolność produktowa, bez potrzeby podziału. Niezależny audyt schematu i lifecycle potwierdził naprawę F1/F2/F3. Znalezioną brakującą metadaną aktualności dopisano jako lastResultContext; wyjaśniono też kolejność idempotencji przed nowym claim, epoch przy wymianie credentials i kompatybilność wrappera dla notes. Testy przyszłej implementacji i pilotaż nadal wymagane; przegląd dokumentu nie dowodzi poprawności nieistniejącego kodu.
