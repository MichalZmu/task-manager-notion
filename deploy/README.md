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
