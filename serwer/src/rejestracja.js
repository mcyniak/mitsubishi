/**
 * Etap 3: rejestracja instalacji w portalu my Mitsubishi – dokładnie te zapisy, które robi formularz portalu
 * „Dodawanie instalacji” (ustalone 27.12.2026 z kodu strony portalu):
 *   1. POST /installations                      – dane podstawowe (nazwa projektu, daty, instalator, adres, e-mail),
 *   2. PUT  /installations/products             – jednostki z numerami seryjnymi,
 *   3. POST /installations/upload/param/attachment – (opcjonalnie) skan protokołu jako załącznik,
 *   4. PUT  /installations/parameters?draft=…   – lista kontrolna (35 pytań),
 *   5. PUT  /installations/approve/{id}         – (opcjonalnie) zakończenie rejestracji.
 * Tylko na wyraźne polecenie pracownika (potwierdzam = true) i tylko z kompletem wymaganych danych – dane
 * w portalu trudno potem zmienić. Przerwana rejestracja zostaje jako szkic w portalu i można ją dokończyć.
 */
import { KONFIG } from './konfig.js';
import { BladAplikacji, bezpiecznyJSON, dzisISO, normalizuj, rozbijAdres, terazISO, listaZTekstu } from './narzedzia.js';
import { wczytajTabele, znajdzRekord, zapiszRekord, zBlokada, zapiszHistorie, pamiecPobierz, pamiecZapisz, zajmij, zwolnij } from './baza.js';
import {
  instalacjaMitsubishi, parametryInstalacji, instalatorzyPortalu, produktyGrupy, utworzInstalacjeMitsubishi,
  zapiszJednostkiMitsubishi, wyslijZalacznikMitsubishi, zapiszParametryMitsubishi, zakonczRejestracjeMitsubishi
} from './mitsubishi.js';
import { pobierzPlik } from './google.js';
import { publicznyWpis } from './przeplywy.js';

export const WOJEWODZTWA = ['DOLNOŚLĄSKIE', 'KUJAWSKO-POMORSKIE', 'LUBELSKIE', 'LUBUSKIE', 'ŁÓDZKIE', 'MAŁOPOLSKIE', 'MAZOWIECKIE', 'OPOLSKIE',
  'PODKARPACKIE', 'PODLASKIE', 'POMORSKIE', 'ŚLĄSKIE', 'ŚWIĘTOKRZYSKIE', 'WARMIŃSKO-MAZURSKIE', 'WIELKOPOLSKIE', 'ZACHODNIOPOMORSKIE'];

/* ---------- dane referencyjne z portalu ---------- */

/** Najnowsza zatwierdzona instalacja konta – wzór definicji listy kontrolnej i identyfikator firmy. */
async function instalacjaReferencyjna() {
  const rejestr = await wczytajTabele('instalacje');
  const r = rejestr.filter((x) => x.portalId && x.statusInstalacji === 'APPROVED')
    .sort((a, b) => String(b.utworzonoWPortalu).localeCompare(String(a.utworzonoWPortalu)))[0];
  if (!r) throw new BladAplikacji('W rejestrze nie ma jeszcze żadnej zatwierdzonej instalacji z portalu – kliknij „Odśwież z portalu”.', 'brak_konfiguracji');
  return r.portalId;
}

/** Definicje pytań listy kontrolnej (z portalu, pamięć 24 h) i identyfikator firmy instalacyjnej. */
export async function daneReferencyjne() {
  const zPamieci = bezpiecznyJSON(await pamiecPobierz('mitsubishi_referencja'), null);
  if (zPamieci && zPamieci.definicje && zPamieci.definicje.length) return zPamieci;
  const id = await instalacjaReferencyjna();
  const [p, szczegoly] = await Promise.all([parametryInstalacji(id), instalacjaMitsubishi(id)]);
  const definicje = ((p && p.generalParameterList) || []).filter((d) => d.installation && d.installation.visible).map((d) => ({
    id: d.id, nazwa: (d.name && (d.name.PL || d.name.EN)) || String(d.id), typ: d.type, jednostka: d.unitType,
    wymagane: !!(d.installation && d.installation.required),
    opcje: (d.options || []).map((o) => ({ id: String(o.id), etykieta: (o.label && (o.label.PL || o.label.EN)) || String(o.id) })),
    podpowiedz: (d.tooltip && (d.tooltip.PL || d.tooltip.EN)) || ''
  }));
  const it = ((szczegoly && szczegoly.iterations) || []).slice(-1)[0] || {};
  const firma = (((szczegoly && szczegoly.companyAssignments) || [])[0] || {}).company || it.installerCompany || {};
  const wynik = { definicje, firmaId: firma.id || null, firmaNazwa: firma.name || '', grupa: KONFIG.MITSUBISHI_GRUPA_ECODAN };
  if (!definicje.length) throw new BladAplikacji('Portal nie oddał listy pytań instalacji (lista kontrolna).', 'mitsubishi');
  await pamiecZapisz('mitsubishi_referencja', JSON.stringify(wynik), 24 * 3600);
  return wynik;
}

/* ---------- propozycje z protokołu ---------- */

const liczba = (s) => { const m = /-?\d+(?:[.,]\d+)?/.exec(String(s || '')); return m ? parseFloat(m[0].replace(',', '.')) : null; };
const czysc = (s) => normalizuj(s).replace(/\s+/g, ' ').trim();

/**
 * Reguły: id pytania portalu -> skąd wziąć odpowiedź. Każda reguła zwraca { etykieta | wartosc, zrodlo }:
 *  zrodlo 'protokół'   – odpowiedź wprost z protokołu,
 *  zrodlo 'propozycja' – wniosek z protokołu (np. pomiary wpisane = kontrola wykonana) – pracownik potwierdza.
 * `slowo` – zabezpieczenie: reguła działa tylko, gdy nazwa pytania w portalu je zawiera (gdyby producent zmienił numerację).
 */
const REGULY = {
  1222: { slowo: 'wypoziomowana', f: (d) => takNie(d.odpowiedzi.m_poziom) },
  1223: { slowo: 'sniegu', f: (d) => takNie(d.odpowiedzi.m_snieg) },
  1227: { slowo: 'czynnika', f: (d) => { const kg = liczba(d.wartosci.m_czynnik_kg); return kg == null ? null : { wartosc: String(Math.round(kg * 1000)), zrodlo: 'protokół', opis: 'z protokołu: ' + d.wartosci.m_czynnik_kg + ' kg' }; } },
  1228: { slowo: 'chlodniczych', f: (d) => (['co_004', 'co_005', 'co_012', 'co_505'].some((k) => d.wartosci[k]) ? { etykieta: 'Wykonano', zrodlo: 'propozycja', opis: 'wpisane parametry chłodnicze w trybie CO' } : null) },
  1234: { slowo: 'systemu grzewczego', f: (d) => (d.odpowiedzi.u_bufor === 'nie' ? { etykieta: 'Układ bezpośredni', zrodlo: 'propozycja', opis: 'na protokole: bez zbiornika buforowego' } : null) },
  1236: { slowo: 'funkcje', f: (d) => (d.odpowiedzi.u_cwu === 'tak' ? { etykieta: 'CO i CWU', zrodlo: 'propozycja', opis: 'na protokole: jest zbiornik CWU' } : d.odpowiedzi.u_cwu === 'nie' ? { etykieta: 'Tylko CO', zrodlo: 'propozycja', opis: 'na protokole: bez zbiornika CWU' } : null) },
  1237: { slowo: 'stref', f: (d) => { const o = d.wybory.obiegi || []; return o.length !== 1 ? null : o[0] === '1 obieg' ? { etykieta: 'Jedna strefa', zrodlo: 'propozycja', opis: 'na protokole: 1 obieg grzewczy' } : o[0] === '2 obiegi' ? { etykieta: 'Dwie strefy', zrodlo: 'propozycja', opis: 'na protokole: 2 obiegi grzewcze' } : null; } },
  1238: { slowo: 'strefa 1', f: (d) => ((d.wybory.praca_wg || []).includes('PAR-WT') ? { etykieta: 'Termostat bezprzewodowy PAR-WT', zrodlo: 'propozycja', opis: 'na protokole: praca według PAR-WT' } : null) },
  1239: { slowo: 'strefa 2', f: (d) => ((d.wybory.obiegi || []).join() === '1 obieg' ? { etykieta: 'Brak', zrodlo: 'propozycja', opis: 'na protokole: 1 obieg grzewczy' } : null) },
  1240: { slowo: 'buforowego', f: (d) => (d.wartosci.u_bufor_l ? liczbaZ(d.wartosci.u_bufor_l, 'protokół') : d.odpowiedzi.u_bufor === 'nie' ? { wartosc: '0', zrodlo: 'propozycja', opis: 'na protokole: bez zbiornika buforowego' } : null) },
  1241: { slowo: 'cwu', f: (d) => (d.wartosci.u_cwu_l ? liczbaZ(d.wartosci.u_cwu_l, 'protokół') : null) },
  1242: { slowo: 'wezownicy', f: (d) => (d.wartosci.u_wezownica ? liczbaZ(d.wartosci.u_wezownica, 'protokół') : null) },
  1250: { slowo: 'co', f: (d) => (d.wartosci.co_540 ? liczbaZ(d.wartosci.co_540, 'protokół') : null) },
  1251: { slowo: 'cwu', f: (d) => (d.wartosci.cwu_540 ? liczbaZ(d.wartosci.cwu_540, 'protokół') : null) },
  1252: { slowo: 'karty sd', f: (d) => (d.odpowiedzi.m_karta_sd === 'tak' ? { etykieta: 'Działa', zrodlo: 'propozycja', opis: 'na protokole: zainstalowano kartę SD' } : null) }
};

function takNie(o) {
  return o === 'tak' ? { etykieta: 'Tak', zrodlo: 'protokół' } : o === 'nie' ? { etykieta: 'Nie', zrodlo: 'protokół' } : null;
}
function liczbaZ(v, zrodlo) {
  const n = liczba(v);
  return n == null ? null : { wartosc: String(n), zrodlo, opis: 'z protokołu: ' + v };
}

/** Propozycje odpowiedzi listy kontrolnej portalu z danych protokołu: { [idPytania]: { wartosc, zrodlo, opis } }. */
export function propozycjeOdpowiedzi(dane, definicje) {
  const wynik = {};
  if (!dane || !dane.odpowiedzi) return wynik;
  const d = { odpowiedzi: dane.odpowiedzi || {}, wartosci: dane.wartosci || {}, wybory: dane.wybory || {} };
  definicje.forEach((def) => {
    const reg = REGULY[def.id];
    if (!reg || !czysc(def.nazwa).includes(czysc(reg.slowo))) return;
    const p = reg.f(d);
    if (!p) return;
    if (p.etykieta) {
      const opcja = def.opcje.find((o) => czysc(o.etykieta) === czysc(p.etykieta));
      if (!opcja) return;
      wynik[def.id] = { wartosc: opcja.id, zrodlo: p.zrodlo, opis: p.opis || '' };
    } else if (def.typ === 'NUMBER' || def.typ === 'TEXT') {
      wynik[def.id] = { wartosc: p.wartosc, zrodlo: p.zrodlo, opis: p.opis || '' };
    }
  });
  return wynik;
}

/* ---------- formularz ---------- */

const kluczModelu = (s) => String(s || '').toUpperCase().replace(/[\s_]/g, '');

/** Urządzenie z katalogu portalu dla modelu z protokołu: dokładnie, a gdy odczyt uciął końcówkę – jednoznaczny początek. */
export function dopasujProdukt(model, katalog, typ) {
  const k = kluczModelu(model);
  if (!k) return null;
  const lista = katalog.filter((p) => !typ || p.unitType === typ);
  const dokladny = lista.find((p) => kluczModelu(p.name) === k);
  if (dokladny) return dokladny;
  const zaczyna = lista.filter((p) => kluczModelu(p.name).startsWith(k) || k.startsWith(kluczModelu(p.name)));
  return zaczyna.length === 1 ? zaczyna[0] : null;
}

/** Ulica i numer z adresu „Polna 5” / „Wygoda 25B” / „Kijowiec 9” (wieś bez ulic – nazwa wsi jako ulica, jak w portalu). */
export function rozbijUliceINumer(adres) {
  const t = String(adres || '').trim();
  const m = /^(.*?)[\s,]+(\d+[A-Za-z]?(?:\s*\/\s*\d+[A-Za-z]?)?)\s*$/.exec(t);
  if (!m) return { ulica: t, numer: '', lokal: '' };
  const [nr, lokal] = m[2].replace(/\s+/g, '').split('/');
  return { ulica: m[1].replace(/^ul\.?\s+/i, '').replace(/,\s*$/, '').trim(), numer: nr.toUpperCase(), lokal: lokal || '' };
}

/** Dane do formularza rejestracji: propozycje z rejestru i protokołu + słowniki z portalu. Niczego nie zapisuje. */
export async function formularzRejestracji(u, d) {
  const r = await znajdzRekord('instalacje', d.id);
  if (!r) throw new BladAplikacji('Nie ma takiego wpisu w rejestrze.', 'zle_dane');
  const dane = bezpiecznyJSON(r.protokol, {}) || {};
  const [ref, katalog, instalatorzy, rejestr] = await Promise.all([daneReferencyjne(), produktyGrupy(KONFIG.MITSUBISHI_GRUPA_ECODAN), instalatorzyPortalu(), wczytajTabele('instalacje')]);
  const inw = r.inwestycjaId ? await znajdzRekord('inwestycje', r.inwestycjaId) : null;
  const zInwestycji = rejestr.filter((x) => x.portalId && inw && x.inwestycjaId === inw.id);
  const najczestsze = (pole, lista) => { const l = {}; lista.forEach((x) => { if (x[pole]) l[x[pole]] = (l[x[pole]] || 0) + 1; }); return Object.keys(l).sort((a, b) => l[b] - l[a])[0] || ''; };
  const adr = rozbijUliceINumer(r.adres);
  const gmina = inw ? listaZTekstu(inw.gminy)[0] || inw.nazwa : (r.miasto || '');
  // instalator w portalu: ten z aplikacji (po nazwisku), inaczej najczęstszy w rejestrze
  const instApp = r.instalatorId ? await znajdzRekord('instalatorzy', r.instalatorId) : null;
  const poNazwisku = instApp ? instalatorzy.find((i) => czysc(i.nazwisko) === czysc(instApp.nazwisko)) : null;
  const zwykly = najczestsze('instalatorPortal', rejestr.filter((x) => x.portalId));
  const domyslny = poNazwisku || instalatorzy.find((i) => czysc([i.imie, i.nazwisko].join(' ')) === czysc(zwykly)) || null;
  const jednostki = [];
  [['OUTDOOR', bezpiecznyJSON(r.jednostkiZewn, [])], ['INDOOR', bezpiecznyJSON(r.jednostkiWewn, [])]].forEach(([typ, lista]) => {
    lista.forEach((j) => { const p = dopasujProdukt(j.model, katalog, typ); jednostki.push({ unitType: typ, model: j.model, serialNumber: j.sn, productDefinitionId: p ? p.id : null, nazwaKatalogowa: p ? p.name : '' }); });
  });
  return {
    wpis: publicznyWpis(r),
    juzWPortalu: !!r.portalId, rejestracja: bezpiecznyJSON(r.rejestracjaPortal, null),
    main: {
      projectName: [gmina, r.adres].filter(Boolean).join(' '),
      purchaseDate: '', installationDate: r.dataUruchomienia || '',
      installerId: domyslny ? domyslny.installerId : null,
      customerEmail: '',
      address: {
        street: adr.ulica, houseNumber: adr.numer, flatNumber: adr.lokal, postalCode: r.kodPocztowy || '', city: r.miasto || '',
        province: najczestsze('wojewodztwo', zInwestycji) || najczestsze('wojewodztwo', rejestr.filter((x) => x.portalId)) || ''
      }
    },
    jednostki,
    katalog: katalog.map((p) => ({ id: p.id, name: p.name, unitType: p.unitType })),
    instalatorzy, wojewodztwa: WOJEWODZTWA,
    definicje: ref.definicje, odpowiedzi: propozycjeOdpowiedzi(dane, ref.definicje),
    firma: { id: ref.firmaId, nazwa: ref.firmaNazwa },
    protokolOdczytany: !!r.protokol, maPlik: !!r.plikId
  };
}

/* ---------- zapis w portalu ---------- */

const czyData = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

/** Sprawdzenie kompletu danych PRZED pierwszym zapisem w portalu. Zwraca listę braków (pusta = można wysyłać). */
export function sprawdzDaneRejestracji(main, jednostki, odpowiedzi, definicje) {
  const braki = [];
  const m = main || {}, a = m.address || {};
  if (!String(m.projectName || '').trim()) braki.push('nazwa projektu');
  if (!czyData(m.purchaseDate)) braki.push('data zakupu');
  if (!czyData(m.installationDate)) braki.push('data montażu');
  const dzis = dzisISO();
  if (czyData(m.purchaseDate) && m.purchaseDate > dzis) braki.push('data zakupu nie może być z przyszłości');
  if (czyData(m.installationDate) && m.installationDate > dzis) braki.push('data montażu nie może być z przyszłości');
  if (!m.installerId) braki.push('instalator (portal)');
  if (m.customerEmail && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(m.customerEmail)) braki.push('nieprawidłowy e-mail użytkownika');
  if (!String(a.street || '').trim()) braki.push('ulica (albo nazwa miejscowości bez ulic)');
  if (!String(a.houseNumber || '').trim()) braki.push('numer budynku');
  if (!/^\d{2}-\d{3}$/.test(String(a.postalCode || '').trim())) braki.push('kod pocztowy (format 00-000)');
  if (!String(a.city || '').trim()) braki.push('miasto');
  if (!WOJEWODZTWA.includes(a.province)) braki.push('województwo');
  const j = jednostki || [];
  ['OUTDOOR', 'INDOOR'].forEach((typ) => {
    const l = j.filter((x) => x.unitType === typ);
    const nazwa = typ === 'OUTDOOR' ? 'jednostka zewnętrzna' : 'jednostka wewnętrzna';
    if (!l.length) braki.push(nazwa);
    l.forEach((x) => {
      if (!x.productDefinitionId) braki.push(nazwa + ' – model z katalogu portalu');
      if (!String(x.serialNumber || '').trim()) braki.push(nazwa + ' – numer seryjny');
    });
  });
  (definicje || []).forEach((def) => {
    const v = odpowiedzi ? odpowiedzi[def.id] : undefined;
    const pusta = v === undefined || v === null || String(v).trim() === '';
    if (pusta) { if (def.wymagane && def.typ !== 'ATTACHMENT') braki.push('lista kontrolna: ' + def.nazwa); return; }
    if (def.typ === 'SELECT' && !def.opcje.some((o) => o.id === String(v))) braki.push('lista kontrolna: ' + def.nazwa + ' – nieznana odpowiedź');
    if (def.typ === 'NUMBER' && liczba(v) == null) braki.push('lista kontrolna: ' + def.nazwa + ' – to nie jest liczba');
  });
  return braki;
}

/** Odpowiedzi do wysłania (bez pustych; liczby z kropką). */
function odpowiedziDoWyslania(odpowiedzi, definicje, zalacznik) {
  const l = [];
  definicje.forEach((def) => {
    let v = odpowiedzi ? odpowiedzi[def.id] : undefined;
    if (zalacznik && zalacznik.parametr === def.id) v = zalacznik.nazwa;
    if (v === undefined || v === null || String(v).trim() === '') return;
    if (def.typ === 'NUMBER') v = String(liczba(v));
    l.push({ parameterDefinitionId: def.id, unitType: def.jednostka, value: String(v).trim().slice(0, 1000) });
  });
  return l;
}

/**
 * Rejestracja w portalu (kroki 1–5). d: { id, potwierdzam, zakoncz, dolaczSkan, parametrSkanu, main, jednostki, odpowiedzi }.
 * Wymaga potwierdzenia; sprawdza komplet danych przed pierwszym zapisem; przerwana rejestracja może być dokończona.
 */
export async function zarejestrujWPortalu(u, d) {
  if (d.potwierdzam !== true) throw new BladAplikacji('Rejestracja w portalu Mitsubishi wymaga potwierdzenia.', 'zle_dane');
  const znak = await zajmij('rejestracja_' + d.id, 300);
  if (!znak) throw new BladAplikacji('Ta instalacja jest właśnie rejestrowana w portalu. Poczekaj na wynik.', 'zajete');
  try {
    const r = await znajdzRekord('instalacje', d.id);
    if (!r) throw new BladAplikacji('Nie ma takiego wpisu w rejestrze.', 'zle_dane');
    const stan = bezpiecznyJSON(r.rejestracjaPortal, null);
    // dokończenie: przerwana rejestracja albo szkic zapisany z aplikacji, który wciąż czeka w portalu
    const szkicDoZakonczenia = !!(r.portalId && stan && stan.krok === 'gotowe' && stan.szkic && r.statusInstalacji === 'UNDER_REGISTRATION');
    if (szkicDoZakonczenia) stan.krok = 'parametry';
    const dokonczenie = !!(r.portalId && stan && stan.krok && stan.krok !== 'gotowe');
    if (r.portalId && !dokonczenie) throw new BladAplikacji('Ta instalacja jest już w portalu Mitsubishi (nr ' + (r.nrGwarancji || r.portalId) + ').', 'duplikat');
    const ref = await daneReferencyjne();
    const braki = sprawdzDaneRejestracji(d.main, d.jednostki, d.odpowiedzi, ref.definicje);
    if (braki.length) throw new BladAplikacji('Uzupełnij przed wysłaniem do portalu: ' + braki.join('; ') + '.', 'zle_dane', { braki });
    if (!ref.firmaId) throw new BladAplikacji('Nie udało się ustalić firmy instalacyjnej w portalu (brak wzorcowej instalacji).', 'mitsubishi');
    const main = {
      address: {
        street: d.main.address.street.trim(), houseNumber: d.main.address.houseNumber.trim(), flatNumber: String(d.main.address.flatNumber || '').trim() || undefined,
        postalCode: d.main.address.postalCode.trim(), city: d.main.address.city.trim(), province: d.main.address.province
      },
      customerEmail: String(d.main.customerEmail || '').trim() || undefined,
      installationCompanyId: ref.firmaId,
      iteration: { installationDate: d.main.installationDate, installerId: d.main.installerId, purchaseDate: d.main.purchaseDate },
      projectName: d.main.projectName.trim().slice(0, 200)
    };
    const zapiszStan = (zm) => zBlokada(() => zapiszRekord('instalacje', { id: r.id, ...zm }, u.email));
    let portalId = r.portalId;
    let krok = dokonczenie ? stan.krok : 'dane';
    const historia = (akcja, wynik, szcz) => zapiszHistorie(u.email, akcja, r.id, wynik, { portalId, ...szcz });
    try {
      if (krok === 'dane') {
        // zapis i powiązanie z rejestrem pod blokadą – synchronizacja w tym czasie nie założy drugiego wpisu
        await zBlokada(async () => {
          const nowa = await utworzInstalacjeMitsubishi(main);
          portalId = String((nowa && (nowa.id || (nowa.installation && nowa.installation.id))) || '');
          if (!portalId) throw new BladAplikacji('Portal nie zwrócił identyfikatora nowej instalacji.', 'mitsubishi');
          await zapiszRekord('instalacje', {
            id: r.id, portalId, statusInstalacji: 'UNDER_REGISTRATION', nazwaProjektu: main.projectName,
            dataZakupu: main.iteration.purchaseDate, dataMontazu: main.iteration.installationDate,
            rejestracjaPortal: JSON.stringify({ krok: 'jednostki', czas: terazISO(), kto: u.email })
          }, u.email);
        });
        await historia('rejestracja w portalu: dane podstawowe', 'ok', { projekt: main.projectName });
        krok = 'jednostki';
      }
      if (krok === 'jednostki') {
        await zapiszJednostkiMitsubishi(Number(portalId), ref.grupa, d.jednostki.map((j) => ({ serialNumber: String(j.serialNumber).trim(), productDefinitionId: j.productDefinitionId })));
        await zapiszStan({ rejestracjaPortal: JSON.stringify({ krok: 'parametry', czas: terazISO(), kto: u.email }) });
        await historia('rejestracja w portalu: jednostki', 'ok', { jednostek: d.jednostki.length });
        krok = 'parametry';
      }
      let zalacznik = null, ostrzezenieSkanu = '';
      if (krok === 'parametry') {
        if (d.dolaczSkan && r.plikId) {
          const def = ref.definicje.find((x) => x.id === Number(d.parametrSkanu) && x.typ === 'ATTACHMENT');
          if (!def) ostrzezenieSkanu = 'Nie wybrano pola na skan – protokół nie został dołączony.';
          else {
            try {
              const bajty = await pobierzPlik(r.plikId);
              const nazwa = await wyslijZalacznikMitsubishi(Number(portalId), def.id, r.plikNazwa || 'protokol-uruchomienia.pdf', bajty);
              if (nazwa) zalacznik = { parametr: def.id, nazwa };
              else ostrzezenieSkanu = 'Portal nie potwierdził przyjęcia skanu – protokół nie został dołączony.';
            } catch (e) {
              if (e.kod === 'google_token') throw e;
              ostrzezenieSkanu = 'Skan nie został dołączony: ' + e.message;
            }
          }
        }
        await zapiszParametryMitsubishi(Number(portalId), odpowiedziDoWyslania(d.odpowiedzi, ref.definicje, zalacznik), !d.zakoncz);
        await historia('rejestracja w portalu: lista kontrolna', 'ok', { szkic: !d.zakoncz, skan: zalacznik ? 'dołączony' : (ostrzezenieSkanu || 'nie') });
        krok = d.zakoncz ? 'zakonczenie' : 'gotowe';
        await zapiszStan({ rejestracjaPortal: JSON.stringify({ krok, czas: terazISO(), kto: u.email, szkic: !d.zakoncz }) });
      }
      if (krok === 'zakonczenie') {
        await zakonczRejestracjeMitsubishi(Number(portalId));
        await historia('rejestracja w portalu: zakończona', 'ok', {});
        krok = 'gotowe';
        await zapiszStan({ rejestracjaPortal: JSON.stringify({ krok, czas: terazISO(), kto: u.email, zakonczono: true }) });
      }
      // świeży stan z portalu (status, numer gwarancji)
      let szczegoly = null;
      try { szczegoly = await instalacjaMitsubishi(portalId); } catch (e) { szczegoly = null; }
      if (szczegoly) {
        await zapiszStan({
          statusInstalacji: szczegoly.status || '', statusGwarancji: szczegoly.warrantyStatus || '', nrGwarancji: String(szczegoly.warrantyNumber || ''),
          kodPocztowy: (szczegoly.address && szczegoly.address.postalCode) || r.kodPocztowy || ''
        });
      }
      const nowy = publicznyWpis(await znajdzRekord('instalacje', r.id));
      return {
        ok: true, portalId, wpis: nowy, ostrzezenieSkanu,
        komunikat: d.zakoncz ? 'Instalacja zarejestrowana w portalu Mitsubishi' + (nowy.nrGwarancji ? ' (nr gwarancji ' + nowy.nrGwarancji + ')' : '') + '.'
          : 'Instalacja zapisana w portalu jako szkic („W trakcie rejestracji”) – dokończ ją w portalu albo tutaj.'
      };
    } catch (e) {
      if (portalId) {
        await zapiszStan({ rejestracjaPortal: JSON.stringify({ krok, czas: terazISO(), kto: u.email, blad: String(e.message).slice(0, 300) }) }).catch(() => {});
      }
      await historia('rejestracja w portalu', 'błąd', { krok, blad: e.message });
      if (portalId && e instanceof BladAplikacji) {
        throw new BladAplikacji(e.message + ' Instalacja jest już założona w portalu jako szkic (krok „' + krok + '” nie powiódł się) – popraw dane i kliknij „Dokończ rejestrację” albo dokończ ją w portalu.', e.kod, { portalId, krok });
      }
      throw e;
    }
  } finally {
    await zwolnij('rejestracja_' + d.id, znak);
  }
}
