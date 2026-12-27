/**
 * Protokoły Mitsubishi – serwer (Cloudflare Workers + baza D1).
 *
 * Sekrety (login i hasło portalu my-mitsubishi.me, klucz Claude) są w bazie D1 ZASZYFROWANE kluczem
 * z sekretu Workera KLUCZ_GLOWNY – nigdy w kodzie ani w repozytorium. Arkusze i Dysk Google obsługiwane
 * są tokenem zalogowanego pracownika (jego uprawnienia), a nie kontem serwisowym.
 */

export const KONFIG = {
  WERSJA: '1.0.0',
  STREFA: 'Europe/Warsaw',

  // Portal my Mitsubishi (rejestracja instalacji Ecodan na gwarancję). API ustalone 27.12.2026 na podstawie
  // kodu strony portalu – nieoficjalne, producent może je zmienić; wtedy aplikacja pokaże błąd zamiast zgadywać.
  MITSUBISHI_LOGOWANIE: 'https://auth.my-mitsubishi.me/realms/mtsb-pg/protocol/openid-connect/token',
  MITSUBISHI_KLIENT_OIDC: 'mtsb-pg-client-frontend',
  MITSUBISHI_API: 'https://api.my-mitsubishi.me',
  MITSUBISHI_PORTAL: 'https://my-mitsubishi.me/',
  MITSUBISHI_STRONA: 100,             // portal pokazuje listę po 10/25/50/100
  MITSUBISHI_WERSJA_STRONY: '0.3.88', // nagłówek Version, jak wysyła strona portalu (27.12.2026)
  MITSUBISHI_URZADZENIE: 'flexipower-protokoly-serwer',   // nagłówek Device-Id
  MITSUBISHI_GRUPA_ECODAN: 28,        // grupa produktów „Ecodan” (installationProductGroupId)

  ANTHROPIC_URL: 'https://api.anthropic.com/v1/messages',
  ANTHROPIC_WERSJA: '2026-10-21',
  MODEL_SZYBKI: 'claude-haiku-5-5',
  MODEL_DOKLADNY: 'claude-opus-5-5',

  // Identyfikator klienta OAuth Google (wartość jawna z założenia – jest też w public/config.js).
  // Projekt Google Cloud 460087887322 (ten sam klient co aplikacja audytowa i aplikacja Varmero).
  GOOGLE_CLIENT_ID: '460087887322-dcbpakdmkhor2ahf8tlap11ban8ic6gj.apps.googleusercontent.com',

  SESJA_GODZIN: 12
};

/** Statusy instalacji w portalu (słownik INSTALLATION_STATUS). */
export const STATUSY_INSTALACJI = {
  UNDER_REGISTRATION: 'W trakcie rejestracji',
  PENDING_APPROVAL: 'Oczekująca na zatwierdzenie',
  UNDER_EDITING: 'W trakcie edycji',
  UNDER_EXTENSION: 'W trakcie rozbudowy',
  DELETED: 'Usunięta',
  APPROVED: 'Zatwierdzona'
};

/** Statusy gwarancji w portalu (słownik WARRANTY_STATUS). */
export const STATUSY_GWARANCJI = {
  VALID: 'Ważna',
  INSTALL_DELAY: 'Ważna – zmiana okresu gwarancji',
  INSPECTION_GAP: 'Brak ciągłości przeglądów',
  EXPIRED: 'Zakończona'
};

/** Etapy jednej instalacji w aplikacji – kolejność ma znaczenie (pulpit, filtry). */
export const ETAPY = [
  { klucz: 'oczekuje_na_protokol', nazwa: 'Czeka na protokół' },
  { klucz: 'otrzymany', nazwa: 'Protokół otrzymany – do rejestracji' },
  { klucz: 'w_rejestracji', nazwa: 'W trakcie rejestracji w portalu' },
  { klucz: 'oczekuje_zatwierdzenia', nazwa: 'Czeka na zatwierdzenie' },
  { klucz: 'zatwierdzona', nazwa: 'Zatwierdzona – gwarancja ważna' },
  { klucz: 'brak_przegladow', nazwa: 'Brak ciągłości przeglądów' },
  { klucz: 'gwarancja_zakonczona', nazwa: 'Gwarancja zakończona' },
  { klucz: 'usunieta', nazwa: 'Usunięta w portalu' }
];

/** Pola wpisu rejestru instalacji (portal + odbiór protokołu). */
export const KOLUMNY_INSTALACJI = [
  'id', 'portalId', 'nrGwarancji', 'statusInstalacji', 'statusGwarancji', 'gwarancjaDo', 'nazwaProjektu',
  'inwestycjaId', 'miasto', 'ulica', 'nrDomu', 'nrLokalu', 'kodPocztowy', 'wojewodztwo', 'adres', 'klient', 'emailKlienta',
  'dataZakupu', 'dataMontazu', 'instalatorPortal', 'firmaInstalujaca', 'grupaProduktow',
  'jednostkiZewn', 'jednostkiWewn', 'modelZewn', 'snZewn', 'modelWewn', 'snWewn', 'etapow', 'utworzonoWPortalu',
  'instalatorId', 'instalator', 'dataOtrzymania', 'dataUruchomienia', 'kompletnosc', 'problemy',
  'zrodlo', 'plikId', 'plikNazwa', 'plikHash', 'protokol', 'rejestracjaPortal',
  'arkuszStatus', 'arkuszKomorka', 'arkuszAdres', 'arkuszKlient', 'arkuszGmina',
  'uwagi', 'utworzono', 'zmieniono', 'zmienil', 'wersja'
];

export const KOLUMNY_INWESTYCJI = [
  'id', 'nazwa', 'gminy', 'arkuszId', 'arkuszUrl', 'arkuszNazwa', 'karta', 'wierszNaglowka',
  'pierwszyWiersz', 'kolKlient', 'kolAdres', 'kolGmina', 'kolProtokol', 'folderId',
  'aktywna', 'uwagi', 'utworzono', 'zmieniono', 'zmienil', 'wersja'
];

export const KOLUMNY_INSTALATOROW = [
  'id', 'imie', 'nazwisko', 'firma', 'podwykonawca', 'telefon', 'aliasy', 'aktywny',
  'utworzono', 'zmieniono', 'zmienil', 'wersja'
];

export const KOLUMNY_UZYTKOWNIKOW = ['email', 'rola', 'aktywny', 'imie', 'dodano', 'dodal'];
