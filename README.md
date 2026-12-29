# Protokoły Mitsubishi – FlexiPower

Aplikacja dla biura: instalacje pomp ciepła **Mitsubishi Ecodan** zarejestrowane w portalu
[my Mitsubishi](https://my-mitsubishi.me) (gwarancje), protokoły pierwszego uruchomienia i tabele inwestycji.
Jeden link, bez instalacji: **https://mcyniak.github.io/mitsubishi/** (logowanie firmowym kontem Google).

```
 Pracownik (przeglądarka)                     Serwer aplikacji – Cloudflare Worker (24/7, nie na komputerze)
 mcyniak.github.io/mitsubishi ── HTTPS ──▶    mitsubishi-protokoly.scyzoryk.workers.dev/api
   • logowanie Google (konto + Dysk)            • baza D1: rejestr instalacji, inwestycje, instalatorzy, historia
                                                • login i hasło portalu, klucz Claude – zaszyfrowane w bazie
                                                • co 30 min (Cron): instalacje i gwarancje z portalu
                                                   │                       │
                                       api.my-mitsubishi.me        Google Sheets / Drive
```

## Etapy

| Etap | Zakres | Stan |
|---|---|---|
| 1 | Rejestr wszystkich instalacji z portalu: status instalacji i gwarancji, nr gwarancji, adres, daty, jednostki z numerami seryjnymi; przypisanie do inwestycji; pulpit | gotowe |
| 2 | Odbiór skanu „Protokołu uruchomienia systemu ECODAN”: odczyt (Claude), kontrola kompletności (strony, klient, adres, jednostki z numerami seryjnymi, pomiary CO/CWU, Tak/Nie, podpisy), dopasowanie do instalacji z portalu albo nowa instalacja, PDF na Dysk, „Nazwisko – data” w tabeli inwestycji | gotowe |
| 3 | Rejestracja instalacji w portalu: dane podstawowe, jednostki z katalogu portalu, skan protokołu jako załącznik, lista kontrolna (propozycje z protokołu oznaczone „z protokołu” / „propozycja”), szkic albo zakończenie rejestracji – **tylko po potwierdzeniu przez pracownika i z kompletem wymaganych danych**; przerwaną rejestrację można dokończyć bez dublowania | gotowe (pierwsza prawdziwa rejestracja = test na żywo) |

## Portal my Mitsubishi (API nieoficjalne)

Ustalone 27.12.2026 na podstawie kodu strony portalu (tylko odczyt). Producent może je zmienić – aplikacja pokaże wtedy błąd.

* logowanie: Keycloak `auth.my-mitsubishi.me`, realm `mtsb-pg`, klient `mtsb-pg-client-frontend`, grant `password`,
* lista: `POST /installations/list` `{ request: { requestPage: { page, perPage }, filteringList, sortingList } }` → `{ response: { items, responsePage: { totalRows } } }`, perPage 10/25/50/100,
* szczegóły: `GET /installations/{id}`, lista kontrolna: `GET /installations/product-parameters/{id}`,
* zapis (formularz „Dodawanie instalacji”, ciało `{ request: … }`, nagłówki `Source-Type: WEB`, `Lang-Code: PL`, `Version`):
  `POST /installations` (dane podstawowe → id), `PUT /installations/products` (jednostki), `POST /installations/upload/param/attachment`
  (multipart: `wrapper` + `file`), `PUT /installations/parameters?draft=true|false` (lista kontrolna), `PUT /installations/approve/{id}` (zakończenie),
* słowniki: `POST /users/list/installers`, `GET /products/list/28` (katalog Ecodan),
* statusy instalacji: UNDER_REGISTRATION, PENDING_APPROVAL, UNDER_EDITING, UNDER_EXTENSION, DELETED, APPROVED;
  gwarancji: VALID, INSTALL_DELAY, INSPECTION_GAP (brak ciągłości przeglądów), EXPIRED.

## Bezpieczeństwo

* Login i hasło portalu wpisuje administrator w aplikacji (Ustawienia) – są zaszyfrowane w bazie, nie ma ich w kodzie ani w repozytorium.
* Repozytorium jest publiczne: w kodzie i testach tylko dane fikcyjne.
* Dostęp ma każde konto Google z domeny firmowej (`DOMENY_FIRMOWE` w `serwer/wrangler.toml`) – bez dodawania, jako pracownik;
  na liście użytkowników administrator zmienia rolę albo wyłącza konto (działa od razu). Inwestycje, instalatorów i ustawienia zmienia administrator.
* Historia operacji: kto, co i kiedy (bez haseł).

## Praca lokalna i wdrożenie

```
npm test          # testy na atrapach (portal, Google, Claude)
npm start         # http://localhost:5173 – strona + serwer na atrapach, logowanie „Zaloguj lokalnie”
npm run wdroz     # wdrożenie Workera (Cloudflare)
```

Strona: GitHub Pages z gałęzi `main` (workflow `.github/workflows/pages.yml`).
