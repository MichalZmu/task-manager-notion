# Ochrona sekretów

## Lokalne zabezpieczenia

Zainstaluj Gitleaks 8.30.1 z oficjalnego wydania lub przez `brew install gitleaks`.
Binarka może być dostępna w `PATH` albo w ignorowanym `.tools/gitleaks`.
CI używa wersji 8.30.1 i sprawdza SHA-256 pobranego archiwum.

`npm ci` / `npm install` ustawia lokalne `core.hooksPath` na `.githooks`.
W istniejącym checkoutcie można wykonać `npm run prepare`.
Przy własnych hookach połącz ich działanie z naszym `pre-commit` przed instalacją:
ustawienie `core.hooksPath` zastępuje poprzednią ścieżkę hooków tego checkoutu.

Przed commitem i ręcznie przez `npm run secrets:check` kontrolowany jest **cały
indeks Git**, także zawartość plików dodanych przez `git add -f`. Zmiany należy
najpierw przygotować przez `git add`; nieprzygotowane zmiany nie są skanowane.
Kontrola blokuje pliki `.env*` poza `.env.example` oraz `.pem`, `.key`, `.p12`
i `.pfx`, również w podkatalogach. Gitleaks sprawdza pozostałą zawartość, używając
domyślnych reguł i dodatkowej reguły dla haseł w URI MongoDB o dowolnej entropii.
Brak skanera lub błąd kontroli blokuje commit.

Lokalne `.env` i pozostałe ignorowane pliki nie są kopiowane do skanu.
Skan używa prywatnego katalogu tymczasowego usuwanego po wykonaniu.
Wyniki są redagowane w 100%; nie zapisujemy raportów zawierających wartości sekretów.
Komentarze pozwalające pomijać wykrycia i plik `.gitleaksignore` nie wyłączają kontroli.
Nie dodawaj szerokich wyjątków dla katalogów, dokumentacji ani testów.
Szablony `.env.example` również są skanowane i muszą mieć wyłącznie puste wartości.
Jednostkowe testy blokady: `npm run test:secrets` (wymagane 100% pokrycia).

Testy rzeczywistego skanera: `npm run test:secret-scanner` (wymaga Gitleaks).
Sprawdzają wykrycie hasła MongoDB usuniętego w późniejszym commicie, redakcję
logów i blokowanie niepustych szablonów. CI uruchamia je po instalacji skanera.

## CI i GitHub

Job **Secret protection** w istniejącym workflow **CI** skanuje pełny indeks oraz
nowe commity PR/pusha na `main`. Drugi skan wykrywa również sekret dodany i później
usunięty w tej samej serii commitów. Dla pierwszego pusha i ręcznego uruchomienia
bez SHA bazowego skanowany jest ostatni commit oraz pełny aktualny indeks.
Nie wymaga sekretów GitHub ani zapisu do repozytorium i działa także dla forków.
Nie pomija istniejących wykryć przez baseline; pełna historyczna rewizja incydentu
jest osobnym zadaniem. Znane stare wycieki wymagają rotacji u dostawców.

W regułach ochrony `main` / ruleset ustaw **Secret protection** jako wymagany status.
W **Settings → Advanced Security** (w części kont: **Code security**) włącz dostępne
**Secret scanning** i **Push protection**. To ustawienia serwera, niezapisywane w kodzie.
Hook lokalny można ominąć; CI działa po wysłaniu zmian. Wykrywanie przed przyjęciem
pusha zapewnia serwerowa Push protection, w zakresie obsługiwanych typów sekretów.
Żaden skaner nie gwarantuje wykrycia każdego sekretu.

## Konfiguracja i incydenty

`.env.example` zawiera wyłącznie nazwy zmiennych i puste wartości. Rzeczywiste
wartości przechowuj lokalnie w ignorowanym `.env` albo w konfiguracji hostingu / GitHub
Actions Secrets. Sekretów nie umieszczaj w dokumentacji, logach, screenshotach ani
w konfiguracji frontendu: pliki dostarczane do przeglądarki są publiczne.

Przy wycieku najpierw unieważnij lub zmień dane dostępowe u dostawcy, zaktualizuj
konfigurację uruchomionej aplikacji i sprawdź dostępną historię dostępu.
Zmiana widoczności repozytorium, usunięcie pliku i `.gitignore` nie unieważniają
sekretów z wcześniejszych commitów. Przepisywanie historii wymaga osobnego uzgodnienia.

Źródła: [Gitleaks](https://github.com/gitleaks/gitleaks),
[postępowanie z ujawnionymi sekretami GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).
