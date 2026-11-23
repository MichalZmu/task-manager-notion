# Backend na Oracle

Serwer: `ubuntu@130.61.234.212`, Ubuntu 22.04 ARM64, Node.js 22.

- API: `https://task-manager-api.130-61-234-212.sslip.io`
- Proces Node: `127.0.0.1:3002`, za istniejącym Caddy.
- Usługa: `task-manager-notion.service`, użytkownik systemowy `task-manager`.
- Kod: `/srv/task-manager-notion`, symlink do wydania w `/srv/task-manager-notion-releases/`.
- Konfiguracja: `/etc/task-manager-notion/api.env`, właściciel root, uprawnienia `0600`.
- Baza: istniejący MongoDB Atlas wskazany przez `MONGO_URI`.

Pierwsze wydanie uruchomiono 2 listopada 2026 r. Katalog wydania:
`/srv/task-manager-notion-releases/20261102-52eb2e3`.
SHA256 archiwum: `52eb2e36921536452b03391b19224969193b7139fbd3a45866f4fa5657c767d4`.
Archiwum zbudowano z lokalnego kodu, obejmującego zastane zmiany robocze;
wdrożenie nie tworzy commita ani nie wypycha zmian do GitHub.

Potwierdzono: produkcyjny build, kontrolę TypeScript, 66 testów backendu,
połączenie z Atlas, HTTPS, `401` na chronionej trasie, `400` dla niepoprawnego
formularza logowania oraz CORS dla frontendu. Usługi Caddy, Margines i nowe API
pozostały aktywne. Odczytowa kontrola bazy nie wykazała konfliktów kont Google.

## Konfiguracja środowiska

Wymagane: `JWT_SECRET`, `NOTION_KEY`, `NOTION_DATABASE_ID`, `MONGO_URI`.
Logowanie Google wymaga również `GOOGLE_CLIENT_ID` zgodnego z frontendem.
Przy przenoszeniu istniejącej bazy należy zachować używane sekrety.

Ustawienia tej instancji:

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3002
FRONTEND_ORIGINS=https://task-manager-notion-frontend.vercel.app
PUBLIC_DOCUMENTS_ENABLED=false
```

Sekrety należy wprowadzić bezpośrednio do chronionego pliku na serwerze lub
przesłać przez SSH po uzyskaniu zgody właściciela. Nie umieszczać ich w repozytorium,
archiwum wydania ani zmiennych frontendu. Serwer musi mieć dostęp do Atlas;
jeśli połączenie jest blokowane, w Atlas Network Access należy dopuścić
`130.61.234.212/32`.

## Budowanie i kolejne wydania

### Automatyczny deploy z GitHub

Workflow `.github/workflows/deploy.yml` wdraża dokładny `head_sha` po zakończeniu
całego `CI` wynikiem `success` dla `push` na `main` w tym samym repozytorium.
Wymaga więc kontroli typów, lintowania, builda, testów jednostkowych z pokryciem
100%, testów infrastruktury, integracji MongoDB i pełnego E2E. Nie publikuje PR
ani ręcznie uruchomionego CI. Środowisko `production` dopuszcza tylko `main`.
`git.deploymentEnabled: false` w pozostałej konfiguracji `vercel.json` wyłącza
starszą integrację backendu z Vercel, aby nie publikowała równolegle poza tym CI.

Osobny runner odtwarza build z lockfile. Pakiet gzip/JSON zawiera wyłącznie pliki
`dist/`, `package.json` i `package-lock.json`, zakodowane base64. Nie przesyła
lokalnych zależności, konfiguracji środowiska ani sekretów. Bezpośrednio przed
wdrożeniem sprawdza aktualny SHA `main`; starsze rewizje pomija. Wdrożenia są
serializowane przez Actions oraz blokadę `flock` na serwerze i nie są anulowane
w trakcie przez nowe zmiany.

Sekrety repozytorium w **Settings → Secrets and variables → Actions**:

- `ORACLE_SSH_PRIVATE_KEY`: osobny klucz ed25519 CI, a nie prywatny klucz administratora;
- `ORACLE_KNOWN_HOSTS`: przypięty klucz hosta ed25519, odczytany przez zweryfikowane
  połączenie administracyjne. Nie pobieramy go dynamicznie przez `ssh-keyscan` w CI.

Klucz CI w `/home/ubuntu/.ssh/authorized_keys` ma opcje:

```text
restrict,command="sudo -n /usr/local/sbin/task-manager-notion-deploy"
```

Nie udostępnia powłoki, port forwarding, PTY ani `scp`. Pozwala wyłącznie przekazać
pakiet wydania na stdin do stałego, należącego do roota mechanizmu wdrożenia.
Wdrożenie nie wykonuje kodu pomocniczego przesłanego przez CI jako root.

Zainstalowane pliki mechanizmu:

- `/usr/local/sbin/task-manager-notion-deploy`: `deploy/ssh-entrypoint.sh`, root:root 0755;
- `/usr/local/lib/task-manager-notion/release.js`: build `scripts/release.ts`, root:root 0644;
- `/usr/local/lib/task-manager-notion/package.json`: `{"type":"module"}`;
- `/var/cache/task-manager-build`: cache npm osobnego użytkownika systemowego
  `task-manager-build`, bez dostępu do konfiguracji API.

Mechanizm ogranicza rozpakowany JSON do 64 MiB, weryfikuje SHA, ścieżki, base64
i wymagane pliki. Odrzuca ścieżki absolutne, traversal, symlinki i pliki konfiguracji.
Tworzy nowe wydanie w `/srv/task-manager-notion-releases/<SHA>-<losowy-sufiks>`.
`npm ci --omit=dev --ignore-scripts` działa jako `task-manager-build`. Następnie
kod wraca pod własność roota i jest niezapisywalny dla grupy i innych użytkowników.

Dopiero po przygotowaniu zależności atomowo przełączany jest symlink aplikacji
i restartowana wyłącznie usługa `task-manager-notion`. Mechanizm sprawdza lokalne
`/healthz` z ponawianiem oraz `401` na `/api/user/goals`. Awaria restartu lub tych
kontroli przywraca poprzedni symlink, restartuje poprzednie wydanie i sprawdza je
ponownie; job pozostaje czerwony. Awaria zależności nie przełącza aplikacji.
Na koniec runner sprawdza publiczne HTTPS `/healthz`; błąd zewnętrznego DNS/HTTPS
oznacza nieudany job, ale nie cofa wydania, które przeszło kontrole lokalne.
Poprzednie wydania pozostają na dysku; usuwaj je okresowo, zachowując bieżące
i przynajmniej jedno sprawdzone wydanie do rollbacku.

Status i logi: **Actions → CI**, następnie **Actions → Deploy Oracle**.
Ponowienie udanego CI typu `push` na aktualnym `main` ponowi wdrożenie. Zmiana
samego mechanizmu wdrożenia wymaga jego ponownej instalacji przez administratora
po testach; klucz CI celowo nie może podmieniać tego pliku.

Frontend i backend publikują się niezależnie. Przy zmianie kontraktu API zachowuj
zgodność z poprzednią wersją frontendu lub planuj osobne wdrożenie etapowe.

### Ręczna publikacja awaryjna

W katalogu backendu:

```sh
npm ci
npm run check
npm test
npm run build
```

Archiwum wydania powinno zawierać wyłącznie `dist/`, `package.json`,
`package-lock.json` i `deploy/`. Testy i pliki `.env` nie trafiają do artefaktu.
Przenieś archiwum przez `scp`, rozpakuj do nowego katalogu wydania i uruchom tam:

```sh
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
```

Kod powinien należeć do roota i być czytelny, ale niezapisywalny dla użytkownika
usługi. Zainstaluj jednostkę z tego katalogu jako
`/etc/systemd/system/task-manager-notion.service`, przełącz symlink
`/srv/task-manager-notion` na przygotowane wydanie, a następnie:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now task-manager-notion
# Dla kolejnego wydania:
sudo systemctl restart task-manager-notion
curl --fail http://127.0.0.1:3002/healthz
```

Przy pierwszym wdrożeniu dodaj blok z `Caddyfile` do istniejącej konfiguracji
Caddy, zachowując pozostałe witryny. Zweryfikuj konfigurację z tym samym
środowiskiem co usługa Caddy i wykonaj `sudo systemctl reload caddy`.
Caddy obsługuje certyfikat HTTPS. Porty 80/443 są już używane na tej instancji;
port 3002 pozostaje dostępny tylko lokalnie.

## Kontrola działania i powrót do poprzedniej wersji

```sh
sudo systemctl status task-manager-notion --no-pager
sudo journalctl -u task-manager-notion -n 30 --no-pager
curl --fail https://task-manager-api.130-61-234-212.sslip.io/healthz
```

Serwer zaczyna nasłuch dopiero po połączeniu z MongoDB. `/healthz` potwierdza
działanie procesu; po starcie nie sprawdza ponownie bazy. Żądanie bez tokena do
`/api/user/goals` powinno zwracać `401`, co sprawdza również ścieżkę API i dostęp
do bazy przez jej middleware.

Powrót: przełącz symlink na poprzedni zachowany katalog wydania i zrestartuj
wyłącznie `task-manager-notion`. Nie zmieniaj danych w MongoDB ani usług innych
aplikacji. Indeksy Google można sprawdzić poleceniem
`npm run google:indexes:production`; `-- --apply` dodaje brakujące indeksy
po sprawdzeniu konfliktów i wymaga świadomego wyboru właściwej bazy.

Domena `sslip.io` korzysta z zewnętrznego DNS. Po przypisaniu własnej domeny
trzeba zmienić blok Caddy oraz `apiUrl` w produkcyjnej konfiguracji frontendu
i opublikować nowe wydanie frontu. Nowy adres frontendu należy także dodać do
`FRONTEND_ORIGINS` i do dozwolonych originów klienta Google.
