# Task Manager — backend

API aplikacji Task Manager, która łączy zadania Habitica z planem dnia, Pomodoro,
dziennikiem postępów i statystykami. Backend obsługuje konta użytkowników, integracje
zewnętrzne, reguły działania i trwały zapis danych w MongoDB.

To repozytorium zawiera serwer Express. Opis funkcji z perspektywy użytkownika,
ekrany i instrukcja uruchomienia interfejsu znajdują się w README
[task-manager-notion-frontend](https://github.com/MichalZmu/task-manager-notion-frontend).

## Odpowiedzialność API

- Rejestracja i logowanie hasłem, wydawanie tokenów JWT oraz logowanie i łączenie kont przez Google.
- Konfiguracja integracji Habitica dla użytkownika i weryfikacja danych dostępu przed zapisem.
- Pobieranie To Do i Daily, zmiana trudności To Do, wykonanie i cofanie wykonania zadań.
- Zapisywanie historii potwierdzonych operacji aplikacji i agregowanie aktywności.
- Obsługa faz Pomodoro, ich stanu, czasu pracy i raportów dziennych, tygodniowych oraz per zadanie.
- Tworzenie, odczyt, edycja i usuwanie wpisów dziennika postępów To Do.
- Przechowywanie celów, preferencji list, przypiętych priorytetów i układu statystyk.

Kod zawiera również odczyt zadań i statystyk Notion. Moduł jest wyłączony w interfejsie,
ale jego trasy API pozostają zamontowane i korzystają ze wspólnej konfiguracji serwera.

## Technologie i struktura

| Obszar           | Technologie                                     |
| ---------------- | ----------------------------------------------- |
| Środowisko       | Node.js 22, TypeScript 5.9, moduły ES           |
| API i walidacja  | Express 4, Zod, CORS                            |
| Baza danych      | MongoDB, Mongoose 9                             |
| Uwierzytelnianie | JWT, bcryptjs, google-auth-library              |
| Integracje       | Habitica API, Notion SDK                        |
| Testy            | Node.js Test Runner, tsx, mongodb-memory-server |

```text
server.ts       # Start serwera i zamykanie połączeń
api/            # Aplikacja Express, CORS, połączenie z bazą i montowanie tras
routes/         # Trasy HTTP i walidacja żądań
controllers/    # Kontrolery uwierzytelniania, ustawień i Notion
services/       # Reguły działania, integracje i agregacje
models/         # Modele Mongoose oraz indeksy
middleware/     # Weryfikacja sesji aplikacji
config/         # Konfiguracja środowiska
utils/          # Połączenie z MongoDB i funkcje pomocnicze
scripts/        # Przygotowanie indeksów i migracja historii
docs/           # Kontrakt historii aktywności
deploy/         # Instrukcja wdrożenia, jednostka systemd i konfiguracja Caddy
```

[api/index.ts](api/index.ts) definiuje aplikację, a [server.ts](server.ts) uruchamia ją
jako osobny proces. Serwer zaczyna nasłuch dopiero po połączeniu z MongoDB.

## Konfiguracja środowiska

Wymagane są Node.js 22, npm i dostęp do MongoDB. W katalogu repozytorium utwórz plik `.env`
lub przekaż zmienne przez środowisko procesu. Lokalny serwer ładuje `.env` przez `dotenv`.

| Zmienna                    | Wymagana   | Zastosowanie / wartość domyślna                                                                                                                                 |
| -------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MONGO_URI`                | Tak        | Adres bazy MongoDB.                                                                                                                                             |
| `JWT_SECRET`               | Tak        | Sekret podpisywania tokenów aplikacji.                                                                                                                          |
| `NOTION_KEY`               | Tak        | Klucz integracji Notion wymagany przez obecną inicjalizację API.                                                                                                |
| `NOTION_DATABASE_ID`       | Tak        | Identyfikator bazy Notion wymagany przez obecną inicjalizację API.                                                                                              |
| `GOOGLE_CLIENT_ID`         | Dla Google | Publiczny Client ID zgodny z konfiguracją frontendu.                                                                                                            |
| `FRONTEND_ORIGINS`         | Nie        | Lista dozwolonych originów rozdzielona przecinkami. Domyślnie: `http://localhost`, `http://localhost:4200` i `https://task-manager-notion-frontend.vercel.app`. |
| `HOST`                     | Nie        | Adres nasłuchu; domyślnie `127.0.0.1`.                                                                                                                          |
| `PORT`                     | Nie        | Port serwera; domyślnie `3000`.                                                                                                                                 |
| `NODE_ENV`                 | Nie        | Domyślnie `development`; dla wdrożenia `production`.                                                                                                            |
| `PUBLIC_DOCUMENTS_ENABLED` | Nie        | Domyślnie wyłączone; `true` włącza obsługę akceptacji dokumentów w rejestracji Google.                                                                          |

`NOTION_KEY` i `NOTION_DATABASE_ID` są obecnie wymagane przy starcie także wtedy, gdy moduł
Notion jest wyłączony we frontendzie. Dane Habitica User ID i API Key podaje się w ustawieniach
konta aplikacji; nie są globalnymi zmiennymi serwera. Sekrety i pliki `.env` pozostają poza
repozytorium i publicznym buildem frontendu.

## Uruchomienie lokalne

Po uzupełnieniu konfiguracji uruchom w katalogu backendu:

```bash
npm ci
npm run dev
```

Domyślny adres API to [http://localhost:3000](http://localhost:3000). Proces deweloperski
korzysta z `tsx watch` i uruchamia się ponownie po zmianie kodu.

Frontend uruchamia się osobno według jego README. Jego `apiUrl` powinien wskazywać adres
tego serwera bez końcowego `/api`. Origin interfejsu musi być dozwolony przez `FRONTEND_ORIGINS`.

### Google i przygotowanie bazy

Logowanie Google wymaga zgodnego `GOOGLE_CLIENT_ID` w API i `googleClientId` we frontendzie
oraz dozwolonych originów w konfiguracji klienta Google. Brak Client ID lub wymaganych
indeksów bazy powoduje kontrolowaną niedostępność tras Google; logowanie hasłem pozostaje dostępne.

Przy `MONGO_URI` wskazującym wybraną bazę polecenie poniżej sprawdza konflikty emaili
i identyfikatorów Google bez zmiany danych:

```bash
npm run google:indexes
```

Po przejrzeniu wyniku `npm run google:indexes -- --apply` tworzy wymagane indeksy.
Skrypt odmawia ich utworzenia przy konfliktach; nie scala kont ani nie usuwa rekordów.
Implementację opisują [skrypt przygotowania indeksów](scripts/prepare-google-indexes.ts)
i [serwis indeksów Google](services/google-indexes.ts).

Dla istniejącej bazy przygotowanie indeksów historii i powiązań Habitica opisuje
[kontrakt historii](docs/habitica-history-contract.md). Osobne `AUDIT_MONGO_URI` jest
wymagane przez skrypty przygotowania indeksów historii i migracji; nie służy do zwykłego startu API.

## Główne trasy API

Chronione operacje wymagają nagłówka `Authorization: Bearer <JWT aplikacji>`.
Właściciel sesji Pomodoro, wpisów dziennika, historii i ustawień pochodzi z tokena.

| Metoda          | Ścieżka lub grupa tras                                                           | Przeznaczenie                                                     |
| --------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `GET`           | `/healthz`                                                                       | Stan procesu; po starcie nie sprawdza ponownie połączenia z bazą. |
| `POST`          | `/api/register`, `/api/login`                                                    | Rejestracja i logowanie hasłem.                                   |
| `POST`, `GET`   | `/api/google/*`                                                                  | Próby logowania, potwierdzanie konta, status i łączenie Google.   |
| `GET`, `PUT`    | `/api/user/habitica`                                                             | Stan i konfiguracja integracji Habitica.                          |
| `GET`, `PUT`    | `/api/user/goals`                                                                | Cele produktywności.                                              |
| `GET`, `PUT`    | `/api/user/habitica-preferences`                                                 | Filtry, przypięcia i długości faz Pomodoro.                       |
| `GET`, `PUT`    | `/api/user/statistics-layout`                                                    | Układ kafelków statystyk.                                         |
| `GET`           | `/api/habitica/tasks`, `/api/habitica/daily`                                     | Listy zadań i bieżące podsumowanie.                               |
| `GET`           | `/api/habitica/tasks/todo-options`                                             | Tagi i dostępność pól formularza To Do.                          |
| `POST`          | `/api/habitica/tasks`                                                          | Tworzenie osobistego To Do na połączonym koncie.                 |
| `POST`          | `/api/habitica/tasks/:taskId/complete`, `/api/habitica/tasks/:taskId/uncomplete` | Wykonanie i cofnięcie wykonania.                                  |
| `PUT`           | `/api/habitica/tasks/:taskId/difficulty`                                         | Zmiana trudności To Do.                                           |
| `GET`           | `/api/habitica/history`, `/api/habitica/history/summary`                         | Historia operacji i agregacje zakresu.                            |
| `GET`, `POST`   | `/api/habitica/tasks/:taskId/progress`                                           | Odczyt i dodawanie postępów To Do.                                |
| `PUT`, `DELETE` | `/api/habitica/tasks/:taskId/progress/:entryId`                                  | Edycja i usuwanie wpisów.                                         |
| `GET`, `POST`   | `/api/focus`                                                                     | Odczyt stanu i rozpoczęcie fazy Pomodoro.                         |
| `POST`          | `/api/focus/:id/action`                                                          | Pauza, wznowienie, zakończenie i anulowanie.                      |
| `GET`           | `/api/focus/summary`, `/api/focus/week`, `/api/focus/task`                       | Raport dzienny, tygodniowy i zadania.                             |
| `GET`           | `/api/tasks`, `/api/tasks/stats`                                                 | Odczyt danych Notion.                                             |
| `POST`          | `/api/forgot-password`, `/api/reset-password`                                    | Reset hasła; obecnie bez dostawcy poczty.                         |

`POST /api/habitica/webhook` jest wyłączony i zwraca `410` bez zapisu danych.
Trasy i ich bieżące kontrakty znajdują się w [routes/](routes/).

## Dane i reguły działania

- `User` przechowuje dane konta, powiązanie Google i Habitica, cele, preferencje oraz układ statystyk.
- `TaskOperation` i `TaskEvent` zapisują przebieg oraz potwierdzone wyniki wykonania lub cofnięcia
  zadania. Żądania używają `operationId`, a indeksy ograniczają duplikaty i operacje równoległe.
  Historia obejmuje wyłącznie działania z aplikacji i nie odtwarza aktywności innych klientów Habitica.
- Zmiana w Habitice i zapis w MongoDB nie tworzą wspólnej transakcji. Nierozstrzygnięta operacja
  może wymagać odtworzenia stanu; automatyczne ponowienie jest wtedy blokowane odpowiedzią `409`.
- `FocusSession` przechowuje fazy pracy i przerwy oraz stan zegara. Indeks dopuszcza jedną aktywną
  fazę na właściciela. Zmiany korzystają z wersji stanu i identyfikatorów operacji.
  Raporty uwzględniają zakończoną pracę, pomijając przerwy, pauzy oraz anulowane i aktywne fazy.
- `TaskProgressEntry` przechowuje datę, opis i opcjonalny czas postępu. Dostęp jest sprawdzany
  względem właściciela, podłączonego konta Habitica i istniejącego To Do. Wpisany czas nie tworzy
  sesji Pomodoro i nie zwiększa wyników celów.
- Zakresy dat historii i raportów skupienia używają `Europe/Warsaw`. Bieżący dzień Daily
  wynika z harmonogramu zwracanego przez Habitikę.

Szczegóły historii, jej ograniczeń i postępowania ze starszymi danymi opisuje
[docs/habitica-history-contract.md](docs/habitica-history-contract.md).

## Budowanie i weryfikacja

```bash
npm run check
npm test
npm run test:integration
npm run build
```

`check` sprawdza typy, `test` uruchamia testy usług i tras, a `test:integration` obejmuje
próby na tymczasowej MongoDB z kontrolowanymi implementacjami usług zewnętrznych.
Testy integracyjne używają `mongodb-memory-server`, który może wymagać pobrania binariów MongoDB.
Build zapisuje kod w `dist/` i pomija pliki testowe.

Po zbudowaniu serwer uruchamia się poleceniem:

```bash
npm start
```

## Wdrożenie

Instrukcja uruchomienia backendu na Oracle, konfiguracja systemd i Caddy, kontrola działania
oraz powrót do poprzedniego wydania znajdują się w [deploy/README.md](deploy/README.md).
README opisuje bieżący kod; informacje o opublikowanych wydaniach są zapisane w instrukcji wdrożenia.

## Aktualne ograniczenia

- Aplikacja tworzy osobiste To Do w Habitice. Inne typy zadań tworzy się bezpośrednio w Habitice, gdzie dostępne są także usuwanie zadań i edycja ich treści oraz harmonogramów.
- Reset hasła ma formularze i implementację tokenów, ale [router uwierzytelniania](routes/auth.routes.ts)
  nie przekazuje dostawcy poczty do `createPasswordRouter`. Poprawne żądanie resetu zwraca obecnie `503`.
- Moduł Notion używa konfiguracji serwera i pozostaje wyłączony w interfejsie. Wyłączenie go
  we frontendzie nie wyłącza tras API.

## Regulamin i polityka prywatności — tryb portfolio

Domyślnie aktywny jest tryb portfolio: API pozwala na rejestrację Google bez akceptacji
dokumentów i nie zapisuje `termsAcceptedAt` nowym kontom. Wcześniejsze zapisy akceptacji
pozostają zachowane. Zmienna `PUBLIC_DOCUMENTS_ENABLED` może pozostać nieustawiona
lub mieć wartość `false`. Utworzenie konta Google nadal wymaga jawnego potwierdzenia użytkownika.

Aby włączyć dokumenty, ustaw `PUBLIC_DOCUMENTS_ENABLED=true` w środowisku API i uruchom je
ponownie. Ustaw również `publicDocumentsEnabled: true` w plikach środowiskowych frontendu
(`environment.ts` i `environment.prod.ts`), uzupełnij adresy dokumentów i przebuduj frontend.
Obie konfiguracje muszą mieć zgodne ustawienia.
