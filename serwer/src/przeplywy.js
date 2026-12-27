/**
 * Odbiór protokołu ECODAN:
 *  1. analizujProtokol  – odczyt skanu, kontrola kompletności, dopasowanie do instalacji z rejestru (nic nie zapisuje),
 *  2. zarejestrujOdbior – PDF na Dysk, wpis w rejestrze (istniejąca instalacja z portalu albo nowa – do rejestracji),
 *                         „Nazwisko – data” w tabeli inwestycji.
 * Rejestracja instalacji w portalu my Mitsubishi to osobny, świadomy krok (etap 3).
 */
import { KOLUMNY_INSTALACJI } from './konfig.js';
import { BladAplikacji, analizujNazwePliku, bezpiecznyJSON, dataPL, dzisISO, listaZTekstu, literaKolumny, numerKolumny, nowyId, normalizuj, rozbijAdres, sha256Hex, tenSamAdres } from './narzedzia.js';
import { wczytajTabele, znajdzRekord, zapiszRekord, zBlokada, zapiszHistorie, ustawienie, pamiecPobierz, pamiecZapisz, czyUstawione, wyczyscPamiecTabel } from './baza.js';
import { odczytajProtokolClaude } from './odczyt.js';
import { problem_, daneZOdczytu, kontrolaDokumentu, kandydaciZRejestru, zaproponujInstalatora } from './protokol.js';
import { wierszeInwestycji, dopasujWiersz, tekstOdbioru, zapiszOdbiorWArkuszu } from './arkusze.js';
import { podfolder, podfoldery, plikIstnieje, utworzPlik, pobierzPlik } from './google.js';
import { inwestycjaDlaInstalacji, etapWpisu } from './synchronizacja.js';

const MAKS_PDF = 25 * 1024 * 1024;

function bajtyPdf(pdfBase64) {
  if (!pdfBase64 || typeof pdfBase64 !== 'string') throw new BladAplikacji('Brak pliku PDF.', 'zle_dane');
  const bajty = new Uint8Array(Buffer.from(pdfBase64, 'base64'));
  if (bajty.length > MAKS_PDF) throw new BladAplikacji('Plik jest za duży (ponad 25 MB). Zeskanuj protokół w niższej rozdzielczości.', 'zle_dane');
  if (!(bajty[0] === 0x25 && bajty[1] === 0x50 && bajty[2] === 0x44 && bajty[3] === 0x46)) throw new BladAplikacji('To nie jest plik PDF.', 'zle_dane');
  return bajty;
}

export function publicznyWpis(r) {
  if (!r) return null;
  const o = {};
  KOLUMNY_INSTALACJI.forEach((k) => { o[k] = r[k] == null ? '' : r[k]; });
  o.problemy = bezpiecznyJSON(r.problemy, []);
  o.jednostkiZewn = bezpiecznyJSON(r.jednostkiZewn, []);
  o.jednostkiWewn = bezpiecznyJSON(r.jednostkiWewn, []);
  o.protokol = r.protokol ? 'tak' : '';   // pełny odczyt zostaje na serwerze (rejestracja w portalu)
  o.rejestracjaPortal = bezpiecznyJSON(r.rejestracjaPortal, null);
  o.etap = etapWpisu(r);
  return o;
}

/** Kandydat do pokazania w aplikacji (bez pełnego rekordu). */
function opisKandydata(x) {
  const r = x.r;
  return {
    id: r.id, portalId: r.portalId || '', nrGwarancji: r.nrGwarancji || '', nazwaProjektu: r.nazwaProjektu || '', adres: r.adres || '', miasto: r.miasto || '',
    klient: r.klient || r.arkuszKlient || '', modelZewn: r.modelZewn || '', snZewn: r.snZewn || '', modelWewn: r.modelWewn || '', snWewn: r.snWewn || '',
    statusInstalacji: r.statusInstalacji || '', statusGwarancji: r.statusGwarancji || '', etap: etapWpisu(r), inwestycjaId: r.inwestycjaId || '',
    odbior: r.plikId ? { dataOtrzymania: r.dataOtrzymania, plikNazwa: r.plikNazwa, instalator: r.instalator } : null,
    ocena: x.ocena
  };
}

export async function analizujProtokol(u, d) {
  const bajty = bajtyPdf(d.pdfBase64);
  const hash = await sha256Hex(bajty);
  const rejestr = await wczytajTabele('instalacje');
  const plik = analizujNazwePliku(d.nazwaPliku);
  let problemy = [];

  const duplikat = rejestr.find((r) => r.plikHash === hash);
  if (duplikat) problem_(problemy, 'blad', 'Ten sam plik został już zarejestrowany: ' + (duplikat.nazwaProjektu || duplikat.adres) + (duplikat.dataOtrzymania ? ', odebrany ' + dataPL(duplikat.dataOtrzymania) : '') + '.');

  // odczyt skanu (pamięć podręczna 6 h – ponowna analiza tego samego pliku nie kosztuje drugi raz)
  let odczytInfo = null;
  const kluczPamieci = 'odczyt_' + hash.slice(0, 40) + (d.dokladnie ? '_d' : '');
  const kluczClaude = await czyUstawione('ANTHROPIC_API_KEY');
  if (!d.pominOdczyt) {
    const zPamieci = await pamiecPobierz(kluczPamieci);
    if (zPamieci) odczytInfo = bezpiecznyJSON(zPamieci, null);
    else if (kluczClaude) {
      try {
        odczytInfo = await odczytajProtokolClaude(d.pdfBase64, !!d.dokladnie);
        await pamiecZapisz(kluczPamieci, JSON.stringify(odczytInfo), 6 * 3600);
        await zapiszHistorie(u.email, 'odczyt skanu', d.nazwaPliku, 'ok', { model: odczytInfo.model, kosztUSD: odczytInfo.kosztUSD });
      } catch (e) {
        odczytInfo = { blad: e.message };
      }
    }
  }
  const odczyt = odczytInfo && odczytInfo.odczyt ? odczytInfo.odczyt : null;
  const dane = daneZOdczytu(odczyt);
  problemy = problemy.concat(kontrolaDokumentu(odczyt));

  const wybor = kandydaciZRejestru(rejestr, dane, plik);
  const kandydaci = wybor.kandydaci.map(opisKandydata);
  const wybrany = kandydaci.find((k) => k.id === wybor.wybranyId);
  const inwestycje = await wczytajTabele('inwestycje');
  const instalatorzy = await wczytajTabele('instalatorzy');
  const miasto = dane.miejscowosc || plik.gmina || '';
  return {
    hash, plik, odczyt, dane,
    odczytInfo: odczytInfo ? { model: odczytInfo.model, kosztUSD: odczytInfo.kosztUSD, blad: odczytInfo.blad || null } : { wylaczony: !kluczClaude },
    problemyDokumentu: problemy,
    kandydaci, wybranyId: wybor.wybranyId, powodBrakuWyboru: wybor.powod,
    propozycja: {
      instalatorId: zaproponujInstalatora(dane.podpisInstalatoraTekst, dane.firmaUruchamiajaca, instalatorzy),
      inwestycjaId: wybrany && wybrany.inwestycjaId ? wybrany.inwestycjaId : inwestycjaDlaInstalacji({ miasto, nazwaProjektu: [miasto, dane.ulicaNr].join(' ') }, inwestycje),
      dataOtrzymania: dzisISO(),
      dataUruchomienia: dane.dataWizyty || '',
      nowa: { ulicaNr: dane.ulicaNr || (plik.numer ? plik.adres : ''), miejscowosc: miasto, kodPocztowy: dane.kodPocztowy || '', klient: dane.klient || '' }
    }
  };
}

/* ---------- Dysk ---------- */

export function nazwaBezpieczna(s) {
  return String(s || '').replace(/[\\\/:*?"<>|#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'bez adresu';
}

/** PDF trafia do <folder inwestycji>/<adres>/<adres> – protokół uruchomienia ECODAN.pdf (nigdy nie nadpisuje). */
async function zapiszPdfNaDysku(inw, adresFolderu, bajty) {
  let baza = (inw && inw.folderId) || await ustawienie('FOLDER_ID');
  if (!baza) {
    throw new BladAplikacji('Nie ustawiono folderu na protokoły PDF. Administrator musi wskazać folder na Dysku (Ustawienia administratora albo inwestycja).', 'brak_konfiguracji');
  }
  if (inw && !inw.folderId) baza = await podfolder(baza, nazwaBezpieczna(inw.nazwa));
  // istniejący folder adresu, nawet zapisany trochę inaczej („Polna, 5” / „Polna 5”) – bez dublowania folderów
  const pomijane = inw ? [inw.nazwa].concat(listaZTekstu(inw.gminy)) : [];
  const pasujace = (await podfoldery(baza)).filter((f) => tenSamAdres(f.name, adresFolderu, pomijane));
  const dokladny = pasujace.find((f) => f.name === nazwaBezpieczna(adresFolderu));
  const folder = (dokladny || pasujace[0] || {}).id || await podfolder(baza, nazwaBezpieczna(adresFolderu));
  const rdzen = nazwaBezpieczna(adresFolderu) + ' – protokół uruchomienia ECODAN';
  let nazwa = rdzen + '.pdf', n = 2;
  while (await plikIstnieje(folder, nazwa)) nazwa = rdzen + ' (' + (n++) + ').pdf';
  const f = await utworzPlik(folder, nazwa, bajty, 'application/pdf');
  return { id: f.id, nazwa, url: f.webViewLink || '' };
}

/* ---------- rejestracja odbioru ---------- */

const czyDataISO = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

/** Pola wpisu z danych protokołu (adres, klient, jednostki) – dla nowej instalacji, której nie ma jeszcze w portalu. */
function polaNowejInstalacji(d, dane) {
  const n = d.nowa || {};
  const ulicaNr = String(n.ulicaNr || '').trim();
  if (!ulicaNr) throw new BladAplikacji('Podaj adres nowej instalacji (ulica / miejscowość i numer).', 'zle_dane');
  const r = rozbijAdres(ulicaNr);
  const zewn = dane.jednostkiZewn || [], wewn = dane.jednostkiWewn || [];
  return {
    adres: ulicaNr, miasto: String(n.miejscowosc || '').trim(), kodPocztowy: String(n.kodPocztowy || '').trim(), nrDomu: r.numer || '',
    nazwaProjektu: [String(n.miejscowosc || '').trim(), ulicaNr].filter(Boolean).join(' '),
    jednostkiZewn: JSON.stringify(zewn), jednostkiWewn: JSON.stringify(wewn),
    modelZewn: zewn.map((x) => x.model).join(', '), snZewn: zewn.map((x) => x.sn).join(', '),
    modelWewn: wewn.map((x) => x.model).join(', '), snWewn: wewn.map((x) => x.sn).join(', '),
    zrodlo: 'protokół'
  };
}

export async function zarejestrujOdbior(u, d) {
  const bajty = bajtyPdf(d.pdfBase64);
  const hash = await sha256Hex(bajty);
  if (!czyDataISO(d.dataOtrzymania)) throw new BladAplikacji('Podaj datę otrzymania protokołu.', 'zle_dane');
  if (d.dataUruchomienia && !czyDataISO(d.dataUruchomienia)) throw new BladAplikacji('Nieprawidłowa data uruchomienia.', 'zle_dane');
  const inst = d.instalatorId ? await znajdzRekord('instalatorzy', d.instalatorId) : null;
  if (!inst) throw new BladAplikacji('Wskaż instalatora, od którego jest protokół.', 'zle_dane');
  if (!d.wpisId && !d.nowa) throw new BladAplikacji('Wybierz instalację z rejestru albo „nowa instalacja”.', 'zle_dane');
  // odczyt (z pamięci podręcznej analizy) – zapisujemy go przy wpisie na potrzeby rejestracji w portalu
  const zPamieci = bezpiecznyJSON(await pamiecPobierz('odczyt_' + hash.slice(0, 40) + '_d'), null) || bezpiecznyJSON(await pamiecPobierz('odczyt_' + hash.slice(0, 40)), null);
  const dane = daneZOdczytu(zPamieci && zPamieci.odczyt);

  const obecnyWstepnie = d.wpisId ? await znajdzRekord('instalacje', d.wpisId) : null;
  if (d.wpisId && !obecnyWstepnie) throw new BladAplikacji('Nie ma takiej instalacji w rejestrze. Odśwież analizę.', 'zle_dane');
  const pola = obecnyWstepnie ? null : polaNowejInstalacji(d, dane);
  const opis = obecnyWstepnie || pola;
  const inw = (d.inwestycjaId || (obecnyWstepnie && obecnyWstepnie.inwestycjaId)) ? await znajdzRekord('inwestycje', d.inwestycjaId || obecnyWstepnie.inwestycjaId) : null;

  // wiersz w tabeli inwestycji szukamy PRZED zapisem PDF – folder ma nazwę adresu z tabeli (jak w biurze)
  let wstepne = null;
  if (inw && inw.kolAdres && inw.arkuszId) {
    try {
      const wiersze = await wierszeInwestycji(inw);
      const cel = d.wiersz ? { wiersz: parseInt(d.wiersz, 10), kandydaci: [] } : dopasujWiersz(wiersze, celDopasowania(opis, d.klient));
      wstepne = { wiersze, cel };
    } catch (e) {
      if (e.kod === 'google_token') throw e;
      wstepne = { blad: e.message };
    }
  }
  const wierszArk = wstepne && wstepne.cel && wstepne.cel.wiersz ? wstepne.wiersze.find((x) => x.wiersz === wstepne.cel.wiersz) : null;

  const wynik = await zBlokada(async () => {
    const rejestr = await wczytajTabele('instalacje');
    const dupl = rejestr.find((r) => r.plikHash === hash && r.id !== d.wpisId);
    if (dupl) throw new BladAplikacji('Ten sam plik jest już zarejestrowany: ' + (dupl.nazwaProjektu || dupl.adres) + '.', 'duplikat');
    const obecny = d.wpisId ? await znajdzRekord('instalacje', d.wpisId) : null;
    if (obecny && obecny.plikId && !d.zastapPoprzedni) {
      throw new BladAplikacji('Dla tej instalacji jest już zarejestrowany protokół (' + (obecny.plikNazwa || '') + ', ' + dataPL(obecny.dataOtrzymania) + '). Zaznacz „zastąp poprzedni”, jeśli to poprawiona wersja.', 'duplikat');
    }
    const adresFolderu = (wierszArk && wierszArk.adres) || (obecny && obecny.arkuszAdres) || (obecny ? (obecny.nazwaProjektu || obecny.adres) : pola.nazwaProjektu);
    const pdf = await zapiszPdfNaDysku(inw, adresFolderu, bajty);

    const problemy = (d.problemy || []).slice(0, 60).map((p) => ({ poziom: p.poziom, tekst: String(p.tekst).slice(0, 300), strona: p.strona || null }));
    const zm = obecny ? { id: obecny.id } : { id: nowyId('L'), ...pola };
    zm.inwestycjaId = inw ? inw.id : (obecny && obecny.inwestycjaId) || '';
    zm.instalatorId = inst.id;
    zm.instalator = inst.nazwisko;
    zm.dataOtrzymania = d.dataOtrzymania;
    zm.dataUruchomienia = d.dataUruchomienia || '';
    zm.kompletnosc = problemy.some((p) => p.poziom === 'blad') ? 'braki' : (d.sprawdzonoRecznie ? 'sprawdzony ręcznie' : 'kompletny');
    zm.problemy = problemy;
    zm.plikId = pdf.id; zm.plikNazwa = pdf.nazwa; zm.plikHash = hash;
    if (zPamieci && zPamieci.odczyt) zm.protokol = JSON.stringify(dane);
    if (d.klient) zm.klient = String(d.klient).slice(0, 200);
    if (d.uwagi != null && d.uwagi !== '') zm.uwagi = String(d.uwagi).slice(0, 1000);
    const rekord = await zapiszRekord('instalacje', zm, u.email);
    await zapiszHistorie(u.email, 'odbiór protokołu', rekord.id, 'ok', { instalacja: rekord.nazwaProjektu || rekord.adres, nowa: !obecny, instalator: inst.nazwisko, data: d.dataOtrzymania, plik: pdf.nazwa, kompletnosc: zm.kompletnosc });
    return { rekord, pdf };
  });

  // zapis w tabeli inwestycji (poza blokadą rejestru – inny plik)
  const arkusz = inw && inw.kolProtokol ? await zapiszOdbiorDoTabeli(u, wynik.rekord, inw, d.wiersz, wstepne) :
    { status: 'brak_konfiguracji', powod: inw ? 'Inwestycja nie ma ustawionej kolumny protokołu.' : 'Nie przypisano inwestycji – wybierz ją, żeby zapisać odbiór w tabeli.' };
  wyczyscPamiecTabel();
  return { rekord: publicznyWpis(await znajdzRekord('instalacje', wynik.rekord.id)), pdf: wynik.pdf, arkusz };
}

/** Dane do szukania wiersza w tabeli inwestycji. */
function celDopasowania(r, klient) {
  const adres = r.adres || '';
  const roz = rozbijAdres(adres);
  return { adres, ulica: r.ulica || adres.replace(/\s*\S*\d\S*\s*$/, ''), nrDomu: r.nrDomu || roz.numer || '', gmina: r.miasto || '', klient: klient || r.klient || r.arkuszKlient, adresArkusza: r.arkuszAdres };
}

/** Wpis „Nazwisko – data otrzymania” w tabeli inwestycji; wybór wiersza automatyczny tylko gdy pewny. */
async function zapiszOdbiorDoTabeli(u, rekord, inw, wierszRecznie, wstepne) {
  let wynik;
  try {
    if (wstepne && wstepne.blad) throw new BladAplikacji(wstepne.blad, 'arkusz');
    const wiersze = wstepne ? wstepne.wiersze : await wierszeInwestycji(inw);
    const cel = wstepne ? wstepne.cel : wierszRecznie ? { wiersz: parseInt(wierszRecznie, 10), kandydaci: [] } : dopasujWiersz(wiersze, celDopasowania(rekord));
    if (!cel.wiersz) {
      wynik = { status: 'do_wyboru', kandydaci: cel.kandydaci, powod: cel.kandydaci.length ? 'Kilka wierszy pasuje lub dopasowanie jest niepewne – wskaż właściwy wiersz.' : 'Nie znalazłem tego adresu w tabeli inwestycji – wskaż wiersz ręcznie.' };
    } else {
      const w = wiersze.find((x) => x.wiersz === cel.wiersz);
      if (!w) throw new BladAplikacji('W tabeli inwestycji nie ma wiersza ' + cel.wiersz + ' z danymi.', 'zle_dane');
      const tekst = tekstOdbioru(rekord.instalator, rekord.dataOtrzymania);
      wynik = await zapiszOdbiorWArkuszu(inw, w.wiersz, tekst, { oczekiwanyAdres: w.adres, nadpiszWpisAplikacji: rekord.arkuszKomorka === literaKolumny(numerKolumny(inw.kolProtokol)) + w.wiersz });
      Object.assign(wynik, { wiersz: w.wiersz, adres: w.adres, klient: w.klient, tekst });
      await zBlokada(() => zapiszRekord('instalacje', {
        id: rekord.id, arkuszStatus: wynik.status === 'zajete' ? 'zajęte' : 'zapisano', arkuszKomorka: wynik.komorka,
        arkuszAdres: w.adres, arkuszKlient: w.klient, arkuszGmina: w.gmina || ''
      }, u.email));
      await zapiszHistorie(u.email, 'zapis w tabeli inwestycji', rekord.id, wynik.status, { inwestycja: inw.nazwa, komorka: wynik.komorka, tekst, poprzednio: wynik.poprzednio || '' });
    }
  } catch (e) {
    if (!(e instanceof BladAplikacji)) console.error(e);
    wynik = { status: 'blad', powod: e.message, kod: e.kod || '' };
    await zBlokada(() => zapiszRekord('instalacje', { id: rekord.id, arkuszStatus: 'błąd' }, u.email)).catch(() => {});
    await zapiszHistorie(u.email, 'zapis w tabeli inwestycji', rekord.id, 'błąd', e.message);
  }
  return wynik;
}

export async function zapiszWTabeli(u, d) {
  const rekord = await znajdzRekord('instalacje', d.id);
  if (!rekord) throw new BladAplikacji('Nie ma takiego wpisu w rejestrze.', 'zle_dane');
  if (!rekord.instalator || !rekord.dataOtrzymania) throw new BladAplikacji('Najpierw uzupełnij instalatora i datę otrzymania protokołu.', 'zle_dane');
  const inw = await znajdzRekord('inwestycje', d.inwestycjaId || rekord.inwestycjaId);
  if (!inw) throw new BladAplikacji('Wpis nie ma przypisanej inwestycji.', 'zle_dane');
  if (d.inwestycjaId && d.inwestycjaId !== rekord.inwestycjaId) await zBlokada(() => zapiszRekord('instalacje', { id: rekord.id, inwestycjaId: inw.id }, u.email));
  const wynik = await zapiszOdbiorDoTabeli(u, rekord, inw, d.wiersz);
  if (wynik.kod === 'google_token') throw new BladAplikacji(wynik.powod, 'google_token');
  return wynik;
}

/** Kandydaci wierszy tabeli inwestycji dla wpisu (ręczny wybór, gdy dopasowanie niepewne). */
export async function kandydaciWierszy(u, d) {
  const r = await znajdzRekord('instalacje', d.id);
  const inw = r ? await znajdzRekord('inwestycje', d.inwestycjaId || r.inwestycjaId) : null;
  if (!r || !inw) throw new BladAplikacji('Brak wpisu albo inwestycji.', 'zle_dane');
  const wiersze = await wierszeInwestycji(inw);
  const dop = dopasujWiersz(wiersze, celDopasowania(r));
  const fraza = normalizuj(d.szukaj || '');
  const wyniki = fraza ? wiersze.filter((w) => normalizuj(w.adres + ' ' + w.klient).indexOf(fraza) >= 0).slice(0, 30) : [];
  return { kandydaci: dop.kandydaci, pewny: dop.wiersz, wyniki };
}

export async function pobierzProtokol(u, d) {
  const r = await znajdzRekord('instalacje', d.id);
  if (!r) throw new BladAplikacji('Nie ma takiego wpisu w rejestrze.', 'zle_dane');
  if (!r.plikId) throw new BladAplikacji('Dla tej instalacji nie zarejestrowano jeszcze protokołu.', 'brak');
  const b = await pobierzPlik(r.plikId);
  return { nazwa: r.plikNazwa, pdfBase64: Buffer.from(b).toString('base64'), zrodlo: 'Dysk' };
}
