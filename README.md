# task-manager-notion

## Regulamin i polityka prywatności

Domyślnie aktywny jest tryb portfolio: API pozwala na rejestrację Google bez akceptacji
dokumentów i nie zapisuje `termsAcceptedAt` nowym kontom. Wcześniejsze zapisy akceptacji
pozostają zachowane. Zmienna `PUBLIC_DOCUMENTS_ENABLED` może pozostać nieustawiona
lub mieć wartość `false`.

Aby włączyć dokumenty, ustaw `PUBLIC_DOCUMENTS_ENABLED=true` w środowisku API i uruchom je
ponownie. Ustaw również `publicDocumentsEnabled: true` w plikach środowiskowych frontendu
(`environment.ts` i `environment.prod.ts`) i przebuduj frontend. Obie konfiguracje muszą
mieć zgodne ustawienia.
