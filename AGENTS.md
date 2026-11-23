# Praca nad aplikacją

Każda nowa funkcja oraz zmiana zachowania musi mieć testy jednostkowe zapewniające
100% pokrycia zmienianego lub dodawanego kodu dla linii, instrukcji, funkcji i gałęzi.
Testy integracyjne i E2E nie zastępują tego obowiązku.

- Przed zakończeniem pracy uruchom `npm run check`, `npm run lint`,
  `npm run test:coverage`, `npm run test:integration` i `npm run build`.
- Pomiar obejmuje cały kod aplikacji, również nieimportowane pliki. Nie obniżaj progów,
  nie pomijaj kodu ani nie dodawaj dyrektyw ignorowania w celu spełnienia wymagań.
  Wyjątki obejmują wyłącznie testy, deklaracje typów, pliki generowane i konfigurację narzędzi.
- Jednostki izolują bazę i usługi zewnętrzne. Integracje i E2E korzystają z izolowanej
  MongoDB, nigdy z produkcyjnych danych ani sekretów.
- Instrukcja testów i środowiska: `docs/testing.md`.
