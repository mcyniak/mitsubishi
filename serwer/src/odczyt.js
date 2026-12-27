/**
 * Odczyt zeskanowanego „Protokołu uruchomienia systemu ECODAN” (Mitsubishi Electric) przez Claude API.
 * Domyślnie Claude Haiku 5.5, przycisk „Przeczytaj dokładniej” = Claude Opus 5.5.
 *
 * Formularz ma 3 strony (wzór z 2026 r.), często jest częścią większego pliku z innymi protokołami
 * (demontaż źródła ciepła, szczelność, pomiary elektryczne, odbiór częściowy, oświadczenia):
 *  1. dane wizyty i klienta, jednostki wewn./zewn. z numerami seryjnymi, pomiary przed uruchomieniem
 *     i po 30 min pracy w trybie CO,
 *  2. pomiary po 30 min w trybie CWU, dane układu grzewczego,
 *  3. dane montażu, ustawienia pompy, szkolenie użytkownika, uwagi i podpisy.
 * Model NIE ocenia protokołu – tylko przepisuje, co widzi (z pewnością odczytu). Ocenę robią reguły w protokol.js.
 */
import { KONFIG } from './konfig.js';
import { pobierz } from './kontekst.js';
import { BladAplikacji, bezpiecznyJSON } from './narzedzia.js';
import { ustawienie } from './baza.js';

export const RODZAJE_STRON = {
  ecodan_1: 'ECODAN str. 1 – wizyta, urządzenia, pomiary przed uruchomieniem i w trybie CO',
  ecodan_2: 'ECODAN str. 2 – pomiary w trybie CWU, układ grzewczy',
  ecodan_3: 'ECODAN str. 3 – montaż, ustawienia, szkolenie, uwagi, podpisy',
  inna: 'Inny dokument (np. inny protokół w tym samym pliku)',
  pusta: 'Pusta strona'
};

/** Pytania Tak / Nie formularza. warunkowe = brak zaznaczenia jest dopuszczalny (zależy od instalacji). */
export const PYTANIA_ECODAN = [
  { id: 'u_bufor', strona: 2, sekcja: 'Układ grzewczy', tekst: 'W instalacji zastosowano zbiornik buforowy' },
  { id: 'u_zlad', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zapewniono minimalny zład wody w instalacji CO we wszystkich warunkach pracy zgodnie z instrukcją' },
  { id: 'u_srednice', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Użyto zalecanych średnic wewnętrznych rur wodnych' },
  { id: 'u_izolacja', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zastosowano izolację rur wodnych' },
  { id: 'u_odpowietrzenie', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Wykonano odpowietrzenie instalacji grzewczej' },
  { id: 'u_cwu', strona: 2, sekcja: 'Układ grzewczy', tekst: 'W instalacji zastosowano zbiornik CWU' },
  { id: 'u_cisnienie', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Prawidłowe ciśnienie w obiegu wodnym (1,5–2 bar)' },
  { id: 'u_naczynie', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zamontowano naczynie wyrównawcze CO i CWU' },
  { id: 'u_separator', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zamontowano separator lub filtr zanieczyszczeń na rurze powrotnej instalacji CO' },
  { id: 'u_zawory', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Podłączono odprowadzenie wody do zaworów bezpieczeństwa' },
  { id: 'u_termostat', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zamontowano termostat pokojowy', warunkowe: true },
  { id: 'u_drugie_zrodlo', strona: 2, sekcja: 'Układ grzewczy', tekst: 'W budynku funkcjonuje drugie źródło ciepła', warunkowe: true },
  { id: 'u_nadrzedna', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Pompa ciepła jest nadrzędnym źródłem ciepła' },
  { id: 'm_proba', strona: 3, sekcja: 'Montaż', tekst: 'Wykonano próbę ciśnieniową (40 bar) instalacji chłodniczej azotem technicznym, sprawdzono szczelność miejsc podłączeń' },
  { id: 'm_osuszanie', strona: 3, sekcja: 'Montaż', tekst: 'Wykonano osuszanie instalacji pompą próżniową (0,03 mbar)' },
  { id: 'm_uszkodzenia', strona: 3, sekcja: 'Montaż', tekst: 'Brak uszkodzeń mechanicznych komponentów, zagiętych rur chłodniczych, ściśniętych rur wewnątrz jednostki' },
  { id: 'm_odleglosc', strona: 3, sekcja: 'Montaż', tekst: 'Zachowana jest minimalna i maksymalna odległość między jednostką zewnętrzną a wewnętrzną' },
  { id: 'm_srednice_freon', strona: 3, sekcja: 'Montaż', tekst: 'Zastosowano wymagane średnice rur instalacji freonowej zgodnie z instrukcją' },
  { id: 'm_roznica_wys', strona: 3, sekcja: 'Montaż', tekst: 'Różnica wysokości pomiędzy jednostką wewnętrzną i zewnętrzną zgodna z instrukcją' },
  { id: 'm_poziom', strona: 3, sekcja: 'Montaż', tekst: 'Jednostka zewnętrzna wypoziomowana i zamontowana stabilnie na konstrukcji' },
  { id: 'm_wibro', strona: 3, sekcja: 'Montaż', tekst: 'Jednostka zewnętrzna zamontowana na podkładkach wibroizolacyjnych' },
  { id: 'm_snieg', strona: 3, sekcja: 'Montaż', tekst: 'Jednostka zewnętrzna zamontowana powyżej poziomu zalegania śniegu (min. 30 cm)' },
  { id: 'm_kondensat', strona: 3, sekcja: 'Montaż', tekst: 'Zapewniono odpływ kondensatu lub wykonano studnię chłonną pod jednostką zewnętrzną' },
  { id: 'm_grzalka_tacy', strona: 3, sekcja: 'Montaż', tekst: 'Zastosowano grzałkę tacy ociekowej', warunkowe: true },
  { id: 'm_blokady', strona: 3, sekcja: 'Montaż', tekst: 'Usunięto blokady transportowe sprężarki' },
  { id: 'm_grzalki', strona: 3, sekcja: 'Montaż', tekst: 'Doprowadzono zasilanie do grzałek elektrycznych w jednostce wewnętrznej', warunkowe: true },
  { id: 'm_przewody', strona: 3, sekcja: 'Montaż', tekst: 'Sprawdzono zalecaną średnicę przewodów zasilających, podłączenie pod zaciski i uziemienie' },
  { id: 'm_wylacznik', strona: 3, sekcja: 'Montaż', tekst: 'Zastosowano wymaganą wielkość wyłącznika nadmiarowo-prądowego zgodnie z instrukcją' },
  { id: 'm_zasilanie_24h', strona: 3, sekcja: 'Montaż', tekst: 'Zasilono elektrycznie jednostkę zewnętrzną na 24 h przed planowanym uruchomieniem' },
  { id: 'm_karta_sd', strona: 3, sekcja: 'Montaż', tekst: 'Zainstalowano w urządzeniu kartę SD' },
  { id: 'szkolenie', strona: 3, sekcja: 'Szkolenie', tekst: 'Przeprowadzono szkolenie użytkowników' }
];

/** Wpisywane wartości (pomiary z kodami żądań sterownika, modele, pojemności, ustawienia). */
export const WARTOSCI_ECODAN = [
  { id: 'p_l1n', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie elektryczne L1-N [V AC]' },
  { id: 'p_l2n', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie elektryczne L2-N [V AC]' },
  { id: 'p_l3n', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie elektryczne L3-N [V AC]' },
  { id: 'p_l1l2', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie międzyfazowe L1-L2 [V AC]' },
  { id: 'p_l1l3', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie międzyfazowe L1-L3 [V AC]' },
  { id: 'p_l2l3', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie międzyfazowe L2-L3 [V AC]' },
  { id: 'p_s2s3', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Napięcie na linii komunikacji S2-S3 [V DC]' },
  { id: 'p_temp', strona: 1, sekcja: 'Przed uruchomieniem', tekst: 'Temperatura w budynku [°C]' },
  { id: 'co_001', strona: 1, sekcja: 'Tryb CO', tekst: 'Prąd pracy sprężarki [A] (kod 001)' },
  { id: 'co_016', strona: 1, sekcja: 'Tryb CO', tekst: 'Częstotliwość pracy sprężarki [Hz] (kod 016)' },
  { id: 'co_511', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura wody na wyjściu z jednostki wewnętrznej THW1 [°C] (kod 511)' },
  { id: 'co_506', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura wody na powrocie z instalacji THW2 [°C] (kod 506)' },
  { id: 'co_505', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura gazu na wejściu do wymiennika płytowego TH2 [°C] (kod 505)' },
  { id: 'co_004', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura gazu na wyjściu ze sprężarki TH4 [°C] (kod 004)' },
  { id: 'co_012', strona: 1, sekcja: 'Tryb CO', tekst: 'Przegrzanie temperatury tłoczenia SHd [°C] (kod 012)' },
  { id: 'co_005', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura czynnika chłodniczego TH3 [°C] (kod 005)' },
  { id: 'co_007', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura czynnika chłodniczego – 2 faza TH6 [°C] (kod 007)' },
  { id: 'co_509', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura wody zasilającej strefę 1 THW6 [°C] (kod 509)' },
  { id: 'co_512', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura wody zasilającej strefę 1 THW7 [°C] (kod 512)' },
  { id: 'co_513', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura wody zasilającej strefę 2 THW8 [°C] (kod 513)' },
  { id: 'co_514', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura wody zasilającej strefę 2 THW9 [°C] (kod 514)' },
  { id: 'co_009', strona: 1, sekcja: 'Tryb CO', tekst: 'Temperatura zewnętrzna TH7 [°C] (kod 009)' },
  { id: 'co_540', strona: 1, sekcja: 'Tryb CO', tekst: 'Przepływ wody przez wymiennik w jednostce wewnętrznej [l/min] (kod 540)' },
  { id: 'cwu_001', strona: 2, sekcja: 'Tryb CWU', tekst: 'Prąd pracy sprężarki [A] (kod 001)' },
  { id: 'cwu_016', strona: 2, sekcja: 'Tryb CWU', tekst: 'Częstotliwość pracy sprężarki [Hz] (kod 016)' },
  { id: 'cwu_511', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura wody na wyjściu z jednostki wewnętrznej THW1 [°C] (kod 511)' },
  { id: 'cwu_506', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura wody na powrocie z instalacji THW2 [°C] (kod 506)' },
  { id: 'cwu_505', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura gazu na wejściu do wymiennika płytowego TH2 [°C] (kod 505)' },
  { id: 'cwu_004', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura gazu na wyjściu ze sprężarki TH4 [°C] (kod 004)' },
  { id: 'cwu_012', strona: 2, sekcja: 'Tryb CWU', tekst: 'Przegrzanie temperatury tłoczenia SHd [°C] (kod 012)' },
  { id: 'cwu_005', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura czynnika chłodniczego TH3 [°C] (kod 005)' },
  { id: 'cwu_007', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura czynnika chłodniczego – 2 faza TH6 [°C] (kod 007)' },
  { id: 'cwu_508', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura wody w zbiorniku CWU THW5 [°C] (kod 508)' },
  { id: 'cwu_009', strona: 2, sekcja: 'Tryb CWU', tekst: 'Temperatura zewnętrzna TH7 [°C] (kod 009)' },
  { id: 'cwu_540', strona: 2, sekcja: 'Tryb CWU', tekst: 'Przepływ wody przez wymiennik w jednostce wewnętrznej [l/min] (kod 540)' },
  { id: 'u_bufor_model', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zbiornik buforowy – model' },
  { id: 'u_bufor_l', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zbiornik buforowy – pojemność [l]' },
  { id: 'u_cwu_model', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zbiornik CWU – model' },
  { id: 'u_cwu_l', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zbiornik CWU – pojemność [l]' },
  { id: 'u_wezownica', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Powierzchnia wężownicy w zbiorniku CWU [m²]' },
  { id: 'u_zawor3_model', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Model zaworu 3-drogowego' },
  { id: 'u_zawor3_kvs', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Współczynnik Kvs zaworu [m³/h]' },
  { id: 'u_pompa1', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Model pompy obiegowej – pierwszy obieg' },
  { id: 'u_pompa2', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Model pompy obiegowej – drugi obieg' },
  { id: 'u_srednica', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Zastosowana średnica rury wodnej' },
  { id: 'u_izolacja_opis', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Grubość i rodzaj izolacji rur wodnych' },
  { id: 'u_termostat_model', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Model termostatu pokojowego' },
  { id: 'u_drugie_zrodlo_rodzaj', strona: 2, sekcja: 'Układ grzewczy', tekst: 'Rodzaj drugiego źródła ciepła' },
  { id: 'm_izolacja_freon', strona: 3, sekcja: 'Montaż', tekst: 'Rodzaj i grubość izolacji rur chłodniczych [mm]' },
  { id: 'm_czynnik_kg', strona: 3, sekcja: 'Montaż', tekst: 'Dodatkowo dodana ilość czynnika chłodniczego [kg]' },
  { id: 'm_przewody_mm2', strona: 3, sekcja: 'Montaż', tekst: 'Średnica przewodów zasilających [mm²]' },
  { id: 'm_wylacznik_a', strona: 3, sekcja: 'Montaż', tekst: 'Wyłącznik nadmiarowo-prądowy [A]' },
  { id: 's_temp_min', strona: 3, sekcja: 'Ustawienia', tekst: 'Zakres temperatury przepływu wody – min. [°C]' },
  { id: 's_temp_max', strona: 3, sekcja: 'Ustawienia', tekst: 'Zakres temperatury przepływu wody – maks. [°C]' },
  { id: 's_temp_cwu', strona: 3, sekcja: 'Ustawienia', tekst: 'Ustalona temperatura CWU [°C]' },
  { id: 's_przeplyw', strona: 3, sekcja: 'Ustawienia', tekst: 'Przepływ wody w jednostce wewnętrznej [l] (kod 540)' },
  { id: 's_bieg_co', strona: 3, sekcja: 'Ustawienia', tekst: 'Ustawiony bieg pompy obiegowej – tryb CO' },
  { id: 's_bieg_cwu', strona: 3, sekcja: 'Ustawienia', tekst: 'Ustawiony bieg pompy obiegowej – tryb CWU' }
];

/** Kratki wyboru (można zaznaczyć jedną lub kilka opcji). */
export const WYBORY_ECODAN = [
  { id: 'obiegi', strona: 2, tekst: 'Ilość obiegów grzewczych w instalacji', opcje: ['1 obieg', '2 obiegi', 'inne'] },
  { id: 'obieg1', strona: 2, tekst: 'Rodzaj pierwszego obiegu grzewczego', opcje: ['instalacja podłogowa', 'grzejniki', 'klimakonwektory'] },
  { id: 'obieg2', strona: 2, tekst: 'Rodzaj drugiego obiegu grzewczego', opcje: ['instalacja podłogowa', 'grzejniki', 'klimakonwektory'] },
  { id: 'pompy_sterowanie', strona: 2, tekst: 'Pompy obiegowe stref grzewczych sterowane za pomocą', opcje: ['FTC', 'inne'] },
  { id: 'praca_wg', strona: 3, tekst: 'Pompa ciepła pracuje według', opcje: ['PAR-WT', 'termostat pomieszczeniowy', 'krzywa grzewcza', 'temperatura przepływu', 'temperatura pomieszczenia'] },
  { id: 'czujnik', strona: 3, tekst: 'Ustawienie czujnika wiodącego', opcje: ['TH1', 'główny RC', 'pokojowy RC1-8', 'strefa-czas'] },
  { id: 'zrodlo', strona: 3, tekst: 'Nastawa źródła ciepła', opcje: ['standard', 'kocioł', 'hybryda', 'grzałka'] },
  { id: 'antylegionella', strona: 3, tekst: 'Tryb antylegionella', opcje: ['aktywny', 'wyłączony'] },
  { id: 'harmonogram_co', strona: 3, tekst: 'Harmonogram C.O.', opcje: ['aktywny', 'wyłączony'] },
  { id: 'harmonogram_cwu', strona: 3, tekst: 'Harmonogram C.W.U.', opcje: ['aktywny', 'wyłączony'] },
  { id: 'grzalki_limit', strona: 3, tekst: 'Ograniczenie mocy grzałek elektrycznych', opcje: ['nieaktywne', 'wyłączone', 'poziom 1', 'poziom 2'] }
];

const OPCJE_WYBOROW = [...new Set(WYBORY_ECODAN.flatMap((w) => w.opcje))];

export function schematOdczytu() {
  const nulStr = { anyOf: [{ type: 'string' }, { type: 'null' }] };
  const nulInt = { anyOf: [{ type: 'integer' }, { type: 'null' }] };
  const obiekt = (pola) => ({ type: 'object', additionalProperties: false, required: Object.keys(pola), properties: pola });
  const pole = obiekt({ wartosc: nulStr, pewnosc: { type: 'string', enum: ['pewne', 'niepewne', 'nieczytelne', 'puste'] }, strona: nulInt });
  const podpis = obiekt({ stan: { type: 'string', enum: ['jest', 'brak', 'niejasne'] }, strona: nulInt });
  const jednostka = obiekt({ model: pole, numer_seryjny: pole });
  return obiekt({
    strony: { type: 'array', items: obiekt({ numer: { type: 'integer' }, rodzaj: { type: 'string', enum: Object.keys(RODZAJE_STRON) }, czytelnosc: { type: 'string', enum: ['dobra', 'slaba', 'nieczytelna'] } }) },
    data_wizyty: pole,
    firma_instalacyjna: pole,
    firma_uruchamiajaca: pole,
    klient: pole, ulica_nr: pole, kod_pocztowy: pole, miejscowosc: pole,
    jednostki_wewnetrzne: { type: 'array', items: jednostka },
    jednostki_zewnetrzne: { type: 'array', items: jednostka },
    odpowiedzi: { type: 'array', items: obiekt({
      id: { type: 'string', enum: PYTANIA_ECODAN.map((p) => p.id) },
      odpowiedz: { type: 'string', enum: ['tak', 'nie', 'brak', 'obie', 'niejasne'] },
      strona: nulInt
    }) },
    wartosci: { type: 'array', items: obiekt({
      id: { type: 'string', enum: WARTOSCI_ECODAN.map((p) => p.id) },
      wartosc: nulStr, pewnosc: { type: 'string', enum: ['pewne', 'niepewne', 'nieczytelne', 'puste'] }, strona: nulInt
    }) },
    wybory: { type: 'array', items: obiekt({
      id: { type: 'string', enum: WYBORY_ECODAN.map((p) => p.id) },
      zaznaczone: { type: 'array', items: { type: 'string', enum: OPCJE_WYBOROW } },
      niejasne: { type: 'boolean' },
      strona: nulInt
    }) },
    uwagi: pole,
    podpis_instalatora: podpis,
    podpis_instalatora_tekst: pole,
    podpis_uzytkownika: podpis,
    inne_uwagi_czytajacego: nulStr
  });
}

export function instrukcjaOdczytu() {
  const lista = (tab) => tab.map((p) => p.id + ': [str. ' + p.strona + (p.sekcja ? ', ' + p.sekcja : '') + '] ' + p.tekst + (p.opcje ? ' – opcje: ' + p.opcje.join(' / ') : '')).join('\n');
  return [
    'Jesteś starannym pracownikiem biura, który przepisuje zeskanowany, ręcznie wypełniony „Protokół uruchomienia systemu ECODAN” (pompa ciepła Mitsubishi Electric). Przepisujesz WYŁĄCZNIE to, co widać na skanie. Nie oceniasz protokołu i niczego nie uzupełniasz z domysłu.',
    '',
    'Plik może zawierać także inne dokumenty (protokoły demontażu, szczelności, pomiarów elektrycznych, odbioru, oświadczenia, karty doboru). Odczytaj tylko strony formularza ECODAN (nagłówek z logo Mitsubishi Electric). Każdą stronę pliku sklasyfikuj w „strony”.',
    'Budowa formularza ECODAN:',
    '- str. 1: „Data wizyty na obiekcie”, „Dane firmy instalacyjnej”, „Dane firmy realizującej uruchomienie”, „Dane klienta, lokalizacja obiektu” (imię i nazwisko, ulica i numer, kod pocztowy i miejscowość), tabela „Urządzenia grzewcze typu pompa ciepła ECODAN” (jednostki wewnętrzne i zewnętrzne: model wraz z wersją rozwojową i numer seryjny, do 5 wierszy), „Parametry do sprawdzenia przed uruchomieniem”, „Parametry do sprawdzenia po uruchomieniu w trybie CO (po 30 min pracy)”.',
    '- str. 2: „Parametry do sprawdzenia po uruchomieniu w trybie CWU (po 30 min pracy)”, „Dane dotyczące układu grzewczego obsługiwanego przez pompę ciepła ECODAN”.',
    '- str. 3: „Dane dotyczące montażu pompy ciepła ECODAN”, „Dane dotyczące ustawień pompy ciepła ECODAN”, „Informacje dotyczące szkolenia użytkownika”, „Uwagi”, podpisy: „Czytelny podpis osoby z firmy instalacyjnej” i „Czytelny podpis użytkownika końcowego”.',
    '',
    'Pytania Tak / Nie (pole „odpowiedzi”, po identyfikatorze; podaj każde pytanie, które jest na skanie):',
    lista(PYTANIA_ECODAN),
    '',
    'Wpisywane wartości (pole „wartosci”, po identyfikatorze; podaj każde pole, które jest na skanie, także puste):',
    lista(WARTOSCI_ECODAN),
    '',
    'Kratki wyboru (pole „wybory”, po identyfikatorze; w „zaznaczone” tylko opcje z zaznaczoną kratką):',
    lista(WYBORY_ECODAN),
    '',
    'Zasady:',
    '- „pewnosc”: „pewne” gdy tekst jest wyraźny; „niepewne” gdy odczytujesz, ale możesz się mylić (wpisz najlepszy odczyt); „nieczytelne” gdy coś jest wpisane, ale nie da się odczytać (wartosc = null); „puste” gdy pole jest niewypełnione albo jest w nim tylko kreska (wartosc = null).',
    '- „strona” to numer strony w przesłanym pliku PDF (1 = pierwsza strona pliku), a nie numer wydrukowany na formularzu.',
    '- Tak/Nie: „tak” / „nie” gdy zaznaczona jedna kratka (krzyżyk, ptaszek, zamalowanie), „brak” gdy żadna, „obie” gdy obie, „niejasne” gdy nie da się rozstrzygnąć.',
    '- Wartości liczbowe przepisuj tak, jak są napisane (np. „243”, „0,5”, „-15”), bez jednostek. Daty – tak, jak są napisane (np. „14.10.2026”).',
    '- Modele i numery seryjne przepisuj znak po znaku, bez spacji (np. PUZ-SHWM100YAA.TR, ERST20F-YM9E.UK, 6C000284TR). Przy wątpliwości (O/0, 1/I, 5/S, 8/B) pewnosc = „niepewne”.',
    '- Firmy: przepisz nazwę firmy z pieczątki lub wpisu (np. nazwa spółki), bez adresu i numerów rejestrowych.',
    '- „podpis_instalatora_tekst”: czytelne imię i nazwisko osoby z firmy instalacyjnej, jeśli da się je odczytać z podpisu.',
    '- Jeśli w pliku nie ma którejś strony formularza ECODAN, pola z tej strony oznacz jako „puste” ze stroną null.',
    '- W „inne_uwagi_czytajacego” krótko opisz problemy ze skanem (np. ucięta strona, strona do góry nogami, brak formularza ECODAN). Jeśli brak problemów: null.'
  ].join('\n');
}

/** Odczytuje protokół (PDF jako base64). Zwraca { odczyt, model, kosztUSD, tokeny }. */
export async function odczytajProtokolClaude(pdfBase64, dokladnie) {
  const klucz = await ustawienie('ANTHROPIC_API_KEY');
  if (!klucz) throw new BladAplikacji('Odczyt skanów jest wyłączony – administrator nie wpisał klucza Claude API.', 'brak_konfiguracji');
  const model = dokladnie ? KONFIG.MODEL_DOKLADNY : KONFIG.MODEL_SZYBKI;
  const cialo = {
    model,
    max_tokens: 20000,
    output_config: { effort: dokladnie ? 'high' : 'low', format: { type: 'json_schema', schema: schematOdczytu() } },
    system: instrukcjaOdczytu(),
    messages: [{
      role: 'user',
      content: [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfBase64 } },
        { type: 'text', text: 'Przepisz protokół uruchomienia systemu ECODAN z tego pliku zgodnie z zasadami.' }
      ]
    }]
  };
  const odp = await pobierz(KONFIG.ANTHROPIC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': klucz, 'anthropic-version': KONFIG.ANTHROPIC_WERSJA },
    body: JSON.stringify(cialo)
  });
  const kod = odp.status;
  const tekstOdp = await odp.text();
  const j = bezpiecznyJSON(tekstOdp, {}) || {};
  if (kod !== 200) {
    const typ = j && j.error && j.error.type;
    console.error('Claude API ' + kod + ': ' + tekstOdp.slice(0, 500));
    if (kod === 401) throw new BladAplikacji('Klucz Claude API jest nieprawidłowy. Administrator musi go poprawić.', 'claude');
    if (kod === 429 || kod === 529 || typ === 'overloaded_error') throw new BladAplikacji('Usługa odczytu jest chwilowo przeciążona. Spróbuj ponownie za minutę.', 'claude');
    throw new BladAplikacji('Odczyt skanu nie powiódł się (kod ' + kod + ').', 'claude');
  }
  if (j.stop_reason === 'refusal') throw new BladAplikacji('Usługa odczytu odmówiła przetworzenia tego pliku. Sprawdź protokół ręcznie.', 'claude');
  if (j.stop_reason === 'max_tokens') throw new BladAplikacji('Odczyt skanu został ucięty. Spróbuj „Przeczytaj dokładniej”.', 'claude');
  const tekst = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const odczyt = bezpiecznyJSON(tekst, null);
  if (!odczyt) throw new BladAplikacji('Odczyt skanu zwrócił nieczytelny wynik. Spróbuj ponownie.', 'claude');
  const u = j.usage || {};
  const ceny = dokladnie ? [4, 20] : [0.1, 0.5];   // USD za 1 mln tokenów (wej./wyj.)
  const koszt = ((u.input_tokens || 0) * ceny[0] + (u.output_tokens || 0) * ceny[1]) / 1e6;
  return { odczyt, model, kosztUSD: Math.round(koszt * 10000) / 10000, tokeny: { wej: u.input_tokens || 0, wyj: u.output_tokens || 0 } };
}
