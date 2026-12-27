/**
 * Reguły dla protokołu ECODAN: dane z odczytu, kontrola kompletności, dopasowanie do instalacji
 * z rejestru (portal) i propozycja instalatora. Odczyt (odczyt.js) tylko przepisuje – oceniamy tutaj.
 *
 * Poziomy problemów: 'blad' (brak wymaganego elementu), 'sprawdz' (odczyt niepewny – zobacz skan),
 * 'ostrzezenie' (informacja, np. zaznaczone „Nie”).
 */
import { PYTANIA_ECODAN, WARTOSCI_ECODAN, WYBORY_ECODAN } from './odczyt.js';
import {
  dataZTekstu, levenshtein, zgodnoscAdresow, zgodnoscOsob, tokeny, rdzenNazwiska, podobneSlowo, normalizuj, listaZTekstu
} from './narzedzia.js';

export function problem_(lista, poziom, tekst, strona, pole) {
  lista.push({ poziom, tekst, strona: strona || null, pole: pole || null });
}

const wartoscPola = (p) => (p && p.wartosc != null ? String(p.wartosc).trim() : '');
const pustePole = (p) => !p || p.pewnosc === 'puste' || (!wartoscPola(p) && p.pewnosc !== 'nieczytelne');

function sprawdzPole(lista, p, nazwa, wymagane, pole) {
  if (pustePole(p)) {
    if (wymagane) problem_(lista, 'blad', 'Brak: ' + nazwa + '.', p && p.strona, pole);
    return;
  }
  if (p.pewnosc === 'nieczytelne') problem_(lista, wymagane ? 'blad' : 'sprawdz', nazwa + ' – wpis nieczytelny.', p.strona, pole);
  else if (p.pewnosc === 'niepewne') problem_(lista, 'sprawdz', nazwa + ' – odczyt niepewny („' + wartoscPola(p) + '”), sprawdź na skanie.', p.strona, pole);
}

/** Numer seryjny do porównań: wielkie litery, bez spacji i myślników. */
export function normalizujSN(s) {
  return String(s || '').toUpperCase().replace(/[\s\-_.]/g, '');
}

function jednostki(lista) {
  return (lista || []).map((j) => ({ model: wartoscPola(j.model), sn: normalizujSN(wartoscPola(j.numer_seryjny)), pewnoscSn: j.numer_seryjny && j.numer_seryjny.pewnosc, strona: (j.model && j.model.strona) || (j.numer_seryjny && j.numer_seryjny.strona) || null }))
    .filter((j) => j.model || j.sn);
}

/** Wartości rozpoznane z odczytu (formularz „sprawdź dane” i późniejsza rejestracja w portalu). */
export function daneZOdczytu(o) {
  if (!o) return {};
  const odp = {};
  (o.odpowiedzi || []).forEach((x) => { odp[x.id] = x.odpowiedz; });
  const wart = {};
  (o.wartosci || []).forEach((x) => { const v = wartoscPola(x); if (v) wart[x.id] = v; });
  const wyb = {};
  (o.wybory || []).forEach((x) => { wyb[x.id] = (x.zaznaczone || []).slice(); });
  const dataTekst = wartoscPola(o.data_wizyty);
  const zewn = jednostki(o.jednostki_zewnetrzne), wewn = jednostki(o.jednostki_wewnetrzne);
  return {
    klient: wartoscPola(o.klient), ulicaNr: wartoscPola(o.ulica_nr), kodPocztowy: wartoscPola(o.kod_pocztowy), miejscowosc: wartoscPola(o.miejscowosc),
    dataWizytyTekst: dataTekst, dataWizyty: dataZTekstu(dataTekst),
    firmaInstalacyjna: wartoscPola(o.firma_instalacyjna), firmaUruchamiajaca: wartoscPola(o.firma_uruchamiajaca),
    jednostkiZewn: zewn.map(({ model, sn }) => ({ model, sn })), jednostkiWewn: wewn.map(({ model, sn }) => ({ model, sn })),
    snZewn: zewn.map((j) => j.sn).filter(Boolean), snWewn: wewn.map((j) => j.sn).filter(Boolean),
    odpowiedzi: odp, wartosci: wart, wybory: wyb,
    uwagi: wartoscPola(o.uwagi),
    podpisInstalatora: o.podpis_instalatora ? o.podpis_instalatora.stan : '', podpisInstalatoraTekst: wartoscPola(o.podpis_instalatora_tekst),
    podpisUzytkownika: o.podpis_uzytkownika ? o.podpis_uzytkownika.stan : ''
  };
}

const WYMAGANE_CO = ['co_001', 'co_016', 'co_511', 'co_506', 'co_540'];
const WYMAGANE_CWU = ['cwu_001', 'cwu_016', 'cwu_508', 'cwu_540'];
const NAPIECIA = ['p_l1n', 'p_l2n', 'p_l3n', 'p_l1l2', 'p_l1l3', 'p_l2l3'];
const opisWartosci = (id) => (WARTOSCI_ECODAN.find((w) => w.id === id) || {}).tekst || id;

/** Kontrola kompletności protokołu ECODAN. Zwraca listę problemów (pusta = kompletny). */
export function kontrolaDokumentu(o) {
  const lista = [];
  if (!o) return lista;
  const strony = o.strony || [];
  const ecodan = strony.filter((s) => /^ecodan_/.test(s.rodzaj));
  if (!ecodan.length) {
    problem_(lista, 'blad', 'W pliku nie znaleziono formularza „Protokół uruchomienia systemu ECODAN”.');
    return lista;
  }
  [['ecodan_1', 'str. 1 (wizyta, urządzenia, pomiary w trybie CO)'], ['ecodan_2', 'str. 2 (pomiary w trybie CWU, układ grzewczy)'], ['ecodan_3', 'str. 3 (montaż, ustawienia, podpisy)']].forEach(([r, opis]) => {
    if (!strony.some((s) => s.rodzaj === r)) problem_(lista, 'blad', 'Brak strony protokołu ECODAN: ' + opis + '.');
  });
  strony.filter((s) => /^ecodan_/.test(s.rodzaj) && s.czytelnosc !== 'dobra').forEach((s) => {
    problem_(lista, s.czytelnosc === 'nieczytelna' ? 'blad' : 'sprawdz', 'Strona ' + s.numer + ' jest ' + (s.czytelnosc === 'nieczytelna' ? 'nieczytelna' : 'słabo czytelna') + ' – sprawdź skan.', s.numer);
  });

  sprawdzPole(lista, o.data_wizyty, 'data wizyty (uruchomienia)', true, 'dataUruchomienia');
  if (wartoscPola(o.data_wizyty) && !dataZTekstu(wartoscPola(o.data_wizyty))) problem_(lista, 'sprawdz', 'Data wizyty „' + wartoscPola(o.data_wizyty) + '” – nie rozpoznano daty, wpisz ją ręcznie.', o.data_wizyty.strona, 'dataUruchomienia');
  sprawdzPole(lista, o.klient, 'imię i nazwisko klienta', true, 'klient');
  sprawdzPole(lista, o.ulica_nr, 'adres instalacji (ulica / miejscowość i numer)', true, 'adres');
  sprawdzPole(lista, o.kod_pocztowy, 'kod pocztowy', false, 'adres');
  sprawdzPole(lista, o.miejscowosc, 'miejscowość', true, 'adres');
  sprawdzPole(lista, o.firma_uruchamiajaca, 'firma realizująca uruchomienie', false);

  [['jednostki_zewnetrzne', 'jednostki zewnętrznej'], ['jednostki_wewnetrzne', 'jednostki wewnętrznej']].forEach(([k, nazwa]) => {
    const l = (o[k] || []).filter((j) => !pustePole(j.model) || !pustePole(j.numer_seryjny));
    if (!l.length) { problem_(lista, 'blad', 'Brak modelu i numeru seryjnego ' + nazwa + '.', null, 'urzadzenia'); return; }
    l.forEach((j, i) => {
      const nr = l.length > 1 ? ' (' + (i + 1) + ')' : '';
      sprawdzPole(lista, j.model, 'model ' + nazwa + nr, true, 'urzadzenia');
      sprawdzPole(lista, j.numer_seryjny, 'numer seryjny ' + nazwa + nr, true, 'urzadzenia');
    });
  });

  const wart = {};
  (o.wartosci || []).forEach((x) => { wart[x.id] = x; });
  if (!NAPIECIA.some((id) => !pustePole(wart[id]))) problem_(lista, 'blad', 'Brak pomiarów napięć przed uruchomieniem.', (wart.p_l1n && wart.p_l1n.strona) || null);
  const co = WYMAGANE_CO.filter((id) => pustePole(wart[id]));
  if (co.length === WYMAGANE_CO.length) problem_(lista, 'blad', 'Brak parametrów po uruchomieniu w trybie CO (po 30 min pracy).');
  else co.forEach((id) => problem_(lista, 'ostrzezenie', 'Tryb CO – nie wpisano: ' + opisWartosci(id) + '.', wart[id] && wart[id].strona));
  const odp = {};
  (o.odpowiedzi || []).forEach((x) => { odp[x.id] = x; });
  const maCwu = !odp.u_cwu || odp.u_cwu.odpowiedz !== 'nie';
  if (maCwu) {
    const cwu = WYMAGANE_CWU.filter((id) => pustePole(wart[id]));
    if (cwu.length === WYMAGANE_CWU.length) problem_(lista, 'blad', 'Brak parametrów po uruchomieniu w trybie CWU (po 30 min pracy).');
    else cwu.forEach((id) => problem_(lista, 'ostrzezenie', 'Tryb CWU – nie wpisano: ' + opisWartosci(id) + '.', wart[id] && wart[id].strona));
  }
  Object.values(wart).forEach((x) => { if (x.pewnosc === 'nieczytelne' || x.pewnosc === 'niepewne') problem_(lista, 'sprawdz', opisWartosci(x.id) + ' – ' + (x.pewnosc === 'nieczytelne' ? 'wpis nieczytelny' : 'odczyt niepewny („' + wartoscPola(x) + '”)') + '.', x.strona); });

  PYTANIA_ECODAN.forEach((p) => {
    const x = odp[p.id];
    const odpowiedz = x ? x.odpowiedz : 'brak';
    if (odpowiedz === 'brak') { if (!p.warunkowe) problem_(lista, 'blad', 'Nie zaznaczono Tak / Nie: ' + p.tekst + '.', x && x.strona); }
    else if (odpowiedz === 'obie') problem_(lista, 'sprawdz', 'Zaznaczono jednocześnie Tak i Nie: ' + p.tekst + '.', x.strona);
    else if (odpowiedz === 'niejasne') problem_(lista, 'sprawdz', 'Nie da się rozstrzygnąć Tak / Nie: ' + p.tekst + '.', x.strona);
    else if (odpowiedz === 'nie' && !p.warunkowe && !['u_bufor', 'u_cwu', 'u_nadrzedna'].includes(p.id)) problem_(lista, 'ostrzezenie', 'Zaznaczono „Nie”: ' + p.tekst + '.', x.strona);
  });
  (o.wybory || []).filter((x) => x.niejasne).forEach((x) => {
    problem_(lista, 'sprawdz', 'Niejasne zaznaczenie: ' + ((WYBORY_ECODAN.find((w) => w.id === x.id) || {}).tekst || x.id) + '.', x.strona);
  });

  [['podpis_instalatora', 'podpis osoby z firmy instalacyjnej'], ['podpis_uzytkownika', 'podpis użytkownika końcowego']].forEach(([k, nazwa]) => {
    const p = o[k];
    if (!p || p.stan === 'brak') problem_(lista, 'blad', 'Brak: ' + nazwa + '.', p && p.strona);
    else if (p.stan === 'niejasne') problem_(lista, 'sprawdz', nazwa.charAt(0).toUpperCase() + nazwa.slice(1) + ' – niejasne, sprawdź na skanie.', p.strona);
  });
  if (o.inne_uwagi_czytajacego) problem_(lista, 'sprawdz', 'Uwagi do skanu: ' + o.inne_uwagi_czytajacego);
  return lista;
}

/* ---------- dopasowanie do instalacji z rejestru ---------- */

function zgodnoscSN(lista, snRejestru) {
  const zRej = listaZTekstu(snRejestru).map(normalizujSN).filter(Boolean);
  if (!lista.length || !zRej.length) return 'brak';
  if (lista.some((s) => zRej.includes(s))) return 'tak';
  if (lista.some((s) => s.length >= 6 && zRej.some((r) => r.length === s.length && levenshtein(s, r) === 1))) return 'prawie';
  return 'nie';
}

/** Adresy z protokołu i z nazwy pliku – do porównań z rejestrem. */
export function adresyZProtokolu(dane, plik) {
  const a = [];
  if (dane.ulicaNr) { a.push(dane.ulicaNr); if (dane.miejscowosc) a.push(dane.miejscowosc + ' ' + dane.ulicaNr); }
  if (plik && plik.numer) a.push(plik.adres + (plik.gmina ? ' ' + plik.gmina : ''));
  return a;
}

/** Ocena wpisu rejestru jako instalacji, do której należy protokół. */
export function ocenWpis(r, dane, plik) {
  const zg = { snZewn: zgodnoscSN(dane.snZewn || [], r.snZewn), snWewn: zgodnoscSN(dane.snWewn || [], r.snWewn), adres: 'brak', klient: 'brak' };
  const adresy = adresyZProtokolu(dane, plik);
  if (adresy.length && (r.adres || r.nazwaProjektu)) {
    const w = Math.max(...adresy.map((a) => Math.max(
      zgodnoscAdresow([r.miasto, r.adres].filter(Boolean).join(' '), a),
      zgodnoscAdresow(r.nazwaProjektu || '', a), zgodnoscAdresow(r.adres || '', a))));
    zg.adres = w >= 0.99 ? 'tak' : w >= 0.5 ? 'czesciowo' : 'nie';
  }
  const klientR = r.klient || r.arkuszKlient;
  if (dane.klient && klientR) { const k = zgodnoscOsob(dane.klient, klientR); zg.klient = k >= 0.99 ? 'tak' : k >= 0.5 ? 'czesciowo' : 'nie'; }
  // „prawie” (1 znak różnicy) waży mało: kolejne pompy z jednej dostawy mają kolejne numery seryjne
  const pkt = { tak: 1, prawie: 0.3, czesciowo: 0.5, nie: -1, brak: 0 };
  const wynik = 3 * Math.max(pkt[zg.snZewn], pkt[zg.snWewn], 0) + 2 * pkt[zg.adres] + pkt[zg.klient] - ((zg.snZewn === 'nie' && zg.snWewn !== 'tak') ? 2 : 0);
  return { zgodnosc: zg, wynik };
}

/**
 * Kandydaci z rejestru (instalacje z portalu i wcześniej odebrane protokoły). Wybór automatyczny tylko,
 * gdy zgadza się numer seryjny albo pełny adres i nie ma równie dobrego drugiego kandydata.
 */
export function kandydaciZRejestru(rejestr, dane, plik) {
  const lista = rejestr.filter((r) => r.statusInstalacji !== 'DELETED').map((r) => ({ r, ocena: ocenWpis(r, dane, plik) }))
    .filter(({ ocena: { zgodnosc: z } }) => z.snZewn === 'tak' || z.snWewn === 'tak' || (z.adres !== 'nie' && z.adres !== 'brak'))
    .sort((a, b) => b.ocena.wynik - a.ocena.wynik).slice(0, 8);
  const pewny = (x) => x.ocena.zgodnosc.snZewn === 'tak' || x.ocena.zgodnosc.snWewn === 'tak' || (x.ocena.zgodnosc.adres === 'tak' && x.ocena.zgodnosc.klient !== 'nie');
  let wybranyId = null, powod = '';
  if (lista.length && pewny(lista[0]) && !(lista[1] && pewny(lista[1]) && lista[1].ocena.wynik >= lista[0].ocena.wynik - 0.5)) wybranyId = lista[0].r.id;
  else if (!lista.length) powod = 'Tej instalacji nie ma w rejestrze (portalu) – zostanie dodana jako nowa, do rejestracji w portalu Mitsubishi.';
  else powod = 'Kilka instalacji pasuje albo dopasowanie jest niepewne – wybierz właściwą albo „nowa instalacja”.';
  return { kandydaci: lista, wybranyId, powod };
}

/** Propozycja instalatora: nazwisko z podpisu albo nazwa firmy realizującej uruchomienie. */
export function zaproponujInstalatora(podpis, firma, instalatorzy) {
  const aktywni = instalatorzy.filter((i) => i.aktywny !== 'nie');
  if (podpis) {
    const slowa = tokeny(podpis);
    let najlepszy = null, najW = 0;
    aktywni.forEach((i) => {
      let w = 0;
      [i.nazwisko].concat(listaZTekstu(i.aliasy)).forEach((n) => {
        const r = rdzenNazwiska(n);
        if (r && slowa.some((s) => podobneSlowo(rdzenNazwiska(s), r))) w = Math.max(w, 1);
      });
      if (w && i.imie && slowa.some((s) => podobneSlowo(s, normalizuj(i.imie)))) w += 0.2;
      if (w > najW) { najW = w; najlepszy = i; }
    });
    if (najlepszy) return najlepszy.id;
  }
  if (firma) {
    const f = ' ' + normalizuj(firma) + ' ';
    const poFirmie = aktywni.filter((i) => i.firma && f.includes(' ' + normalizuj(i.firma).split(' ').slice(0, 2).join(' ') + ' '));
    if (poFirmie.length === 1) return poFirmie[0].id;
  }
  return null;
}
