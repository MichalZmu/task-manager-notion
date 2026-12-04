# Testy i CI

Wymagane: Node.js 22, npm i Chrome/Chromium. Dla domyślnego środowiska E2E
potrzebny jest działający Docker lub zgodne środowisko obsługiwane przez Testcontainers.
Pierwsze uruchomienie lokalne pobiera obraz `mongo:7.0.16` i przeglądarkę.
CI na Ubuntu 24.04 używa Chrome dostarczonego z obrazem runnera i izolowanej
sesji agent-browser, bez dodatkowego pobierania Chromium i pakietów APT.
Brak Chrome przerywa E2E; nie pomija testów.

## Kontrole lokalne

W każdym repozytorium:

```sh
npm ci
npm run check
npm run lint
npm run test:coverage
npm run build
npm run test:infra
npm run test:secrets
```

Backend dodatkowo: `npm run test:integration`. Te istniejące testy korzystają
z rzeczywistej, tymczasowej MongoDB uruchamianej przez `mongodb-memory-server`.
Nie zostały zastąpione kontenerami.

Frontend zachowuje Jasmine/Karma. Kod startowy i SSR testuje dodatkowo Node.js
Test Runner z tsx i mockami modułów (`--experimental-test-module-mocks`). Backend
używa Node.js Test Runner i tsx. Karma używa ChromeHeadless.
Frontend deklaruje moduły ESM w `package.json`; konfiguracja Karmy pozostaje w `.cjs`.
Na macOS można wskazać przeglądarkę:

```sh
CHROME_BIN='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npm run test:coverage
```

Przed commitem działa dodatkowo `npm run secrets:check`, który wymaga Gitleaks.
Instalacja i działanie blokad: [ochrona sekretów](security.md).

## Izolacja konfiguracji backendu

`npm test`, `npm run test:unit` i `npm run test:integration` ładują najpierw
`testing/test-environment.mjs`. Preload ustawia wyłącznie lokalne dane testowe,
usuwa odziedziczone klucze integracji i wyłącza odczyt plików przez `dotenv`.
Dzięki temu testy nie wymagają `.env` i nie używają jego zawartości nawet wtedy,
gdy plik istnieje lokalnie. Dane potrzebne konkretnemu testowi ustawiaj w teście.
Testy integracyjne nadal uruchamiają własną MongoDB; testowy adres z preloadu
wskazuje nieaktywny port loopback i nie jest bazą produkcyjną.

## Pokrycie

Próg wynosi **100% linii, instrukcji, funkcji i gałęzi** dla całego istniejącego kodu.
Brak pokrycia choćby jednej instrukcji, funkcji lub gałęzi powoduje błąd CI.

Pomiar backendu (`.c8rc.json`) obejmuje wszystkie katalogi aplikacji, `server.ts`
i skrypty operacyjne, również nieimportowane przez testy. Frontend dopisuje zerowe
liczniki dla nieimportowanych plików `src/**/*.ts`. Wyłączone są testy i deklaracje
typów. Kod startowy oraz moduły wyłączone w interfejsie pozostają w pomiarze.

Pełne dane: `coverage/coverage-final.json` i `coverage/coverage-summary.json`.
Frontend zapisuje dodatkowo raporty przeglądarkowe w `coverage/browser/`, a pomiar
SSR i plików startowych w `coverage/node/`. Raport zbiorczy wybiera pomiar
przeglądarkowy dla modułów współdzielonych, a Node dla plików startowych i SSR;
nie sumuje niezgodnych map instrukcji z V8 i Istanbul.

## Tymczasowa aplikacja i agent-browser

Zainstaluj zależności w obu repozytoriach. Ustaw jawnie ich ścieżki, szczególnie
gdy checkouty nie są katalogami sąsiednimi:

```sh
export E2E_BACKEND_DIR='/pełna/ścieżka/do/task-manager-notion'
export E2E_FRONTEND_DIR='/pełna/ścieżka/do/task-manager-notion-frontend'
npx --no-install agent-browser install
npm run test:e2e
```

`npm run test:env` pozostawia środowisko uruchomione i wypisuje jego URL. Można
otworzyć go przez `npx --no-install agent-browser open ADRES`. Ctrl+C sprząta zasoby.
`AGENT_BROWSER_EXECUTABLE_PATH` pozwala użyć istniejącej przeglądarki.

Na izolowanych runnerach bez działającego sandboxu Chrome (np. Ubuntu 24.04
z ograniczeniami AppArmor) uruchom `E2E_BROWSER_NO_SANDBOX=1 npm run test:e2e`.
Workflow CI ustawia tę zmienną wyłącznie w kroku pełnego E2E. Harness przekazuje
wtedy `--no-sandbox` oraz `--disable-dev-shm-usage` przez `AGENT_BROWSER_ARGS`
jako argumenty rozdzielone przecinkiem. Domyślnie sandbox pozostaje włączony.

Domyślnie baza działa przez Testcontainers jako jednoelementowy replica set,
umożliwiający transakcje. Każdy przebieg ma nową bazę i sekret JWT. Aplikacja używa
pełnego API, prawdziwego logowania hasłem, indeksów i zapisu danych.
Frontend jest budowany z kopii źródeł w katalogu tymczasowym; konfiguracja lokalna
i pliki środowiskowe użytkownika nie są zmieniane. Proxy obsługuje API pod tym samym
originem, a porty są przydzielane dynamicznie.

Backend E2E blokuje połączenia HTTP do usług zewnętrznych. Habitica i Notion mają
kontrolowane odpowiedzi. Google OAuth pozostaje niedostępne w tym środowisku;
przebieg obejmuje rejestrację i logowanie hasłem, nie zewnętrzne okno Google.

Gdy Docker jest niedostępny, **jawny** wariant diagnostyczny
`npm run test:e2e -- --memory` albo `npm run test:env -- --memory` uruchamia
MongoDB 7.0.16 z replica set przez istniejące zależności backendu. Nie jest to
automatyczny fallback; CI zawsze używa Testcontainers.

Scenariusz przeglądarkowy ma asercje i kod wyjścia. Obejmuje rejestrację, logowanie,
utworzenie i przeniesienie karty, zapis po odświeżeniu, priorytety, pauzę/wznowienie
i zakończenie Pomodoro oraz izolację dwóch kont. Nie wymaga modelu AI ani jego klucza.

Wyniki w `test-results/e2e/`: log API, testowane SHA, URL środowiska, wynik i zrzuty
ekranu. Katalog jest ignorowany przez Git i przesyłany jako artefakt CI na 14 dni.

## Powiązanie dwóch repozytoriów

Każde repozytorium uruchamia swój PR wraz z wersją drugiego repozytorium wskazaną
pełnym SHA w `.github/e2e-companion.json`. Aktualizacja tej wersji wymaga jawnej
zmiany pliku; nie pobieramy pływającego `main`. Oba SHA trafiają do `versions.json`.

Frontend jest prywatny. Domyślny `GITHUB_TOKEN` backendu nie daje dostępu do
innego repozytorium. Frontend ma osobny **read-only deploy key**
`backend-e2e-read-frontend`, a jego część prywatna jest zapisana wyłącznie jako
sekret Actions backendu `E2E_COMPANION_SSH_KEY`. Klucz publiczny znajduje się
w **Settings → Deploy keys** repozytorium frontendu, bez `Allow write access`.
Nie jest to klucz produkcyjnego serwera Oracle.

Workflow sprawdza obecność sekretu przed checkoutem i przekazuje go tylko do
`actions/checkout` z `persist-credentials: false`. Klucz jest usuwany po checkoutcie.
PR z forków i Dependabot nie dostają sekretu; pełne E2E wymaga przejrzanej gałęzi
w tym repozytorium. Nie używamy `pull_request_target`. Rotacja wymaga dodania nowego
klucza tylko do odczytu w repozytorium frontendu, aktualizacji sekretu backendu
i usunięcia starego klucza po udanym E2E.

Harness `testing/e2e/` jest identyczny w obu repozytoriach, dzięki czemu CI może działać
niezależnie także z wersją pomocniczą sprzed dodania harnessu. Zmiany tego katalogu
należy synchronizować w obu repozytoriach. Wspólne testy harnessu są w
`testing/environment.test.mjs`; pozostałe pliki `testing/` są właściwe dla repozytorium.

Workflow uruchamia osobne kontrole typów, ESLint, builda, infrastruktury,
testów jednostkowych i E2E; backend dodatkowo integracje. Starsze przebiegi tego
samego PR są anulowane. Workflow ma tylko uprawnienie `contents: read` i nie wdraża
aplikacji. Wymagane statusy blokujące merge trzeba ustawić w regułach gałęzi GitHub.

Automatyczny deploy produkcyjny działa w osobnym workflow `deploy.yml` po pełnym
sukcesie CI dla `push` na `main`. Szczegóły: [wdrażanie](../deploy/README.md).
