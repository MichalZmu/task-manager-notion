# 🔍 Pre-implementation analysis: Pomóż mi wrócić — rewizja po audycie

**Readiness: go** — nowa rewizja zamyka blokady poprzedniego audytu; projekt ma trwałe fencing, transakcyjne usuwanie pochodnej treści, rzeczywiste punkty lifecycle, zdefiniowane kontrakty i etapy z exit gates.

Spec: `.ai/specs/2026-12-11-pomoz-mi-wrocic.md` · audited 2026-12-11 · BC: fallback surface list · template: built-in om-spec-writing.
Poprzedni raport: `.ai/analysis/pre-implement-2026-12-10-pomoz-mi-wrocic.md` (pozostaje historią wcześniejszej wersji).

Go oznacza gotowość dokumentu do implementacji, nie potwierdzenie istniejącego kodu AI ani zgodę na deploy, użycie prywatnych notatek i kluczy lub włączenie flagi.

## 📋 Readiness gate

| # | Item | Result | Evidence |
|---|---|---|---|
| R1 | Declared status | ✅ | Header: Ready z jawnym znaczeniem technicznej gotowości. Użytkownik potwierdził zakres i zlecił poprawki według audytu. Nie deklarujemy zatwierdzenia przez niego szczegółów implementacyjnych ani wdrożenia. |
| R2 | No blocking open questions | ✅ | Brak nierozstrzygniętych Open Questions lub autonomous defaults. Zachowano uzgodniony zakres: Habitica, własny klucz, zapis wyniku, kliknięcie. Lifecycle ograniczono zgodnie z rekomendacją audytu, bez nowych ekranów/API usuwania konta. |
| R3 | Traceability | ✅ | Delta ma scenariusze WHEN/THEN; Traceability przypisuje każde z 9 wymagań do kroków i samodzielnego oracle. MODIFIED mają Frozen by i osobny characterization step P1.1 przed zmianą w P2.1. |
| R4 | Contracts defined | ✅ | Zdefiniowano SourceRef/Fact/Result/ReadResponse/ErrorResponse, walidację, permission, endpointy, błędy, config i deadline. UI wskazuje TaskProgressComponent/SettingsComponent/FormFieldComponent oraz loading/empty/error/permission/unknown/mobile/theme/demo. |
| R5 | Phases are deliverable | ✅ | P1–P4 mają dependencies, kroki i obserwowalne exit gates. Rollout/rollback uwzględnia dwa repozytoria, pełne companion SHA i flagę OFF. Każdy etap zachowuje działanie istniejącej aplikacji na opisanej topologii. |
| R6 | Grounded in codebase | ✅ | Rozróżniono aktualny getOwnedHabiticaTodo od projektowanego helpera notes. Nazwano faktyczny PUT Habitica i brak istniejących publicznych lifecycle API w przejrzanym kodzie. Mongoose transaction ma istniejący wzorzec w services/my-tasks.ts:50. |

## 🔍 Zamknięcie poprzednich ustaleń

| Poprzednie ustalenie | Poprawka w nowej rewizji | Weryfikacja/oracle |
|---|---|---|
| R1: projekt do przeglądu | Status Ready z ograniczeniem znaczenia, przegląd zakresu i schematu | Header, Review; brak pozostałych blockerów dokumentu. |
| R5: brak exit gates | Tabela Phasing i plan P1.1–P4.3 | Każdy etap ma zależności, komendy i obserwowalny rezultat. |
| F1: nietrwała blokada w credential | AiAccountState przetrwa DELETE sekretu; monotoniczne revisions/epochs, wspólny fence i transakcje claim/finalize; brak HTTP w callbackach | P3.2: dwa zadania konta, restart, lease expiry, DELETE→PUT, retry callbacka i nieznany commit; asercja liczby wywołań. |
| F2: częściowy cleanup po delete wpisu | Mutacja wpisu, unset lastResult/lastResultContext, revisions i invalidacja tokenu w jednej transakcji | P2.1/P2.3: crash między zapisami, rollback albo pełny commit, brak wydawania starej analizy po restarcie. |
| F3: nieistniejące hooki | Rzeczywisty PUT aktualizuje User/account/results w transakcji. Publiczny disconnect/usuwanie konta poza zakresem; admin purge ma procedurę i serwis do testowania | routes/user.routes.ts i controllers/user.controller.ts; P2.1 testy starych i nowych skutków PUT. |
| F4: notes i zlane 403/404 | Nowy wewnętrzny helper z notes/reason, stary wrapper zachowuje kształt i zachowanie także dla błędnego notes | services/habitica.ts:170–190; P2.2 rozróżnia upstream404 od 403/owner/type, wrapper regression. |
| F5: rollout/rollback | Migration & Backward Compatibility: config/indeksy, backend OFF, frontend, sekwencja przypięć SHA, pilot, ON; zachowanie endpointów DELETE i invalidacji w rollback | docs/testing.md i oba .github/e2e-companion.json; P4.1/P4.2. |
| F6: niepełne DTO i timeout | Pełne typy/metadane, nowa freshness:none, error envelope, ON/model/keyring, provider45s/total75s/proxy80s/lease120s | API Contracts, P2.3/P3.1 i testy kontraktów. |

### Dodatkowe ustalenia przeglądu — zamknięte

Niezależne przeglądy nowej rewizji wykryły brak trwałego baseline aktualności, niejasny integrationEpoch i kolejność odczytu operationId. Poprawiono je przed tym raportem:

- `lastResultContext` utrwala fingerprint/journalRevision/analysisEpoch/checkedAt, jest zapisywany i usuwany z lastResult, a publiczny DTO go nie ujawnia. Oracle: generate → restart → current; edit → restart → stale.
- Każda udana wymiana credentials Habitica zwiększa integrationEpoch; tylko zmiana identity usuwa zapisane treści. Nie zmieniono uzgodnionego zachowania wyniku przy wymianie klucza OpenAI.
- Istniejące operationId rozstrzygane przed kontrolami nowego startu (activeGeneration, klucz, OFF, model, limity, pusty dziennik). Znany rezultat można odczytać bez nowego kosztu; A→B→retry A zwraca OPERATION_FINISHED.

Obaj recenzenci ponownie przeczytali poprawki: brak konkretnego pozostałego blockera schematu/migracji/kontraktów. Zakres to jedna zdolność produktowa, mimo zmian w powiązanych capability dziennika i integracji.

## 💥 Backward compatibility

**Warning informacyjny:** oba repo nie mają BACKWARD_COMPATIBILITY.md. Użyto listy fallback 14 powierzchni. Brak pliku nie jest sam w sobie wykrytą niezgodnością ani wymogiem mostka. Nie znaleziono Critical BC violation ani pozostałego Warning wymagającego nieopisanego bridge.

Pełna macierz krok × powierzchnia: U = untouched, A = additive, M = zmienione zachowanie z opisaną ścieżką. 11=P1.1, 12=P1.2, 13=P1.3, 21=P2.1, 22=P2.2, 23=P2.3, 31=P3.1, 32=P3.2, 33=P3.3, 41=P4.1, 42=P4.2, 43=P4.3.

| Powierzchnia | 11 | 12 | 13 | 21 | 22 | 23 | 31 | 32 | 33 | 41 | 42 | 43 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| File/registration conventions | U | A | A | U | A | A | A | U | A | U | A | A |
| Public types/interfaces | U | A | A | U | A | A | A | U | A | U | U | U |
| Function/method signatures | U | A | A | U | A | A | A | U | A | U | U | U |
| Import paths/module layout | U | U | U | U | U | U | U | U | U | U | U | U |
| Event/message ids/payloads | U | U | U | U | U | U | U | U | U | U | U | U |
| Extension points | U | U | U | U | U | U | U | U | U | U | U | U |
| HTTP routes/response shapes | U | U | A | M | A | A | A | U | U | U | U | U |
| Database schema | U | A | A | M | U | A | A | U | U | U | U | U |
| Service/DI registration | U | U | U | U | U | U | U | U | A | U | U | U |
| Persisted permission/feature ids | U | U | U | U | U | U | U | U | U | U | U | U |
| Notification/message type ids | U | U | U | U | U | U | U | U | U | U | U | U |
| CLI commands/flags | U | A | U | U | U | U | U | U | U | U | U | U |
| Config formats/keys | U | A | A | U | U | U | A | U | U | M | M | U |
| Generated-file contracts | U | U | U | U | U | U | U | U | U | U | U | A |

M w P2.1: atomowość delete/PUT ma characterization i Delta, publiczne kształty sukcesów i starych błędów zachowane; schema wpisu nie jest zawężona. Nowe transakcyjne zależności wymagają replica set/sharded cluster, co opisano w Migration wraz z probe i aktualizacją integracji testowych. M w P4.1/P4.2: jawna zmiana companion SHA i konfiguracji operatora, bez rename/removal starych keys; domyślnie OFF i niezależne GET/DELETE. Te ścieżki są jawne i nie wymagają dodatkowego nieopisanego bridge.

## 🔍 Repo-rule compliance

AGENTS.md obu repo: plan wymaga 100% linii/instrukcji/funkcji/gałęzi, bez wyłączeń, pomiar całego kodu; jednostki izolują HTTP/bazę, integracje/E2E używają izolowanej MongoDB. P4.1 zawiera wymagane check/lint/test:coverage/build i backend test:integration oraz infra/demo/E2E według docs/testing.md. E2E nie zastępuje jednostek.

Wspólne komponenty: FormFieldComponent i obecne ustawienia jako referencja formularza, TaskProgressComponent/ButtonComponent/ConfirmPopup i tokeny jako referencja akcji. Źródła zaufania to auth i repozytorium konta, nie body i nie ID od modelu. Szyfrowanie node:crypto AES-GCM jest standardowym mechanizmem; stary format Habitica nie jest zmieniany. Nie znaleziono naruszenia pisemnych reguł repo w projektowanym rozwiązaniu.

## ⚠️ Risks

| Ryzyko | Level | Zapisana mitigacja / bramka |
|---|---|---|
| Wrażliwe notatki/credentials u dostawcy | High, mitigated | Keyring, szyfrowanie, redakcja logów, store:false bez obietnicy zero retention, jawna informacja UI. Przegląd konfiguracji i pilotaż przed ON. |
| Współbieżność i crash | High, mitigated | Trwały fence/epochs, transakcyjne wpisy i finalize, brak HTTP w retry callbacku; failure-injection i integracje P2/P3. |
| Wsparcie transakcji w środowisku | High, mitigated | Probe indeksów/transakcji, jawny brak wsparcia standalone po wdrożeniu zmienionych mutacji, MongoMemoryReplSet, replica set E2E; rollout blokowany do sprawdzenia. Faktycznej konfiguracji produkcji nie badano. |
| Niepoparte wnioski/koszt | Medium, mitigated | Źródła, sugestia bez działań, pilot, limit prób, idempotencja, jawny klik, brak automatycznego retry. |
| Dwie wersje aplikacji i rollback | Medium, mitigated | Sekwencja companion SHA, backend OFF, graceful frontend, rollback zachowujący invalidację/DELETE albo maintenance+purge przed pełnym cofnięciem. |

Brak niezaadresowanego High risk wymagającego conditional. Dowody skuteczności mitigacji powstaną podczas implementacji; są już konkretnymi krokami planu, nie dodatkowymi brakującymi decyzjami dokumentu.

## 📋 Następna czynność

Uruchomić `om-auto-implement-spec .ai/specs/2026-12-11-pomoz-mi-wrocic.md`, jeśli użytkownik zleci implementację. Zachować P1.1 jako osobny commit przed MODIFIED, resztę wdrożyć etapami z flagą OFF. Spełnienie testów, realne probe transakcji/indeksów, pilot jakości i jawne ON pozostają bramkami realizacji zapisanymi w spec. W tym zadaniu nie uruchamiano implementacji ani wdrożenia.

## 🧪 Weryfikacja repozytorium w tym zadaniu

Wymagane kontrole frontendu: `npm run check`, `npm run lint`, `npm run test:coverage`, `npm run build` — exit 0. Pokrycie raportu zbiorczego: lines 4257/4257, statements 4994/4994, functions 1305/1305, branches 2549/2549 — wszystkie 100%. Coverage i build uruchomiono poza sandboxem zgodnie z docs/testing.md po wcześniejszym SIGABRT; nie zmieniano progów ani kodu. Build wraz z check-artifact zakończony poprawnie.

Są to testy bieżącego istniejącego frontendu, nie implementacji przyszłej funkcji AI. Bieżące pliki robocze obejmują niezależne zmiany użytkownika w rutynach/demo; nie edytowano ich. Backend analizowano do odczytu; nie wykonywano jego testów, nie było zmian backendu. Pełne E2E i pilotaż AI nie były częścią tego zadania.

## 🧪 Audit limits

Czytano pełną nową specyfikację, brief, poprzedni raport, reguły obu skillów i ich readiness/BC/compliance/template references, AGENTS.md obu repo, testing/security i komponenty/referencje poprzedniego audytu. Ponownie sprawdzono services/task-progress.ts, helper Habitica, rzeczywisty PUT, wzorzec transakcji services/my-tasks.ts, config/env.ts, docs/deploy i oba companion manifests. Nie ma repo-local override, config pipeline, CODE_REVIEW.md, SDLC.md, .uxproof/contract.json ani product-brief; użyto domyślnych katalogów i built-in template. Brak tych dokumentów nie zastępuje oceny realnego kodu.

Oceniano pliki robocze: frontend HEAD 07fea75, backend HEAD 6af88cf (jak przy poprzednim audycie; nie twierdzimy, że raport dotyczy przyszłego PR). Kod i schema AI pozostają projektowane. Nie czytano sekretów, bazy produkcyjnej ani hostingu. Nie rozszerzamy braku lifecycle API poza przeszukany kod routes/controllers/services. Zewnętrzny research przeniesiono z poprzedniego spec tego samego dnia; nie wykonywano dodatkowych zewnętrznych wywołań w fazie audytu.

Podczas fazy om-pre-implement-spec zapisano wyłącznie ten raport. Rewizja specyfikacji i adnotacja supersession powstały wcześniej w fazie om-spec-writing; nie edytowano dokumentu w odpowiedzi na werdykt powtórnego audytu. Poprzednia specyfikacja i jej raport pozostają historycznym no-go, nie bieżącą podstawą implementacji.
