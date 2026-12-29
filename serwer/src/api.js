/**
 * Akcje API. Strona (GitHub Pages) wysyła POST z treścią JSON { akcja, sesja, dane, google }
 * jako text/plain (bez preflight CORS). Odpowiedź: { ok: true, wynik } albo { ok: false, blad, kod }.
 */
import { KONFIG, STATUSY_INSTALACJI, STATUSY_GWARANCJI, ETAPY } from './konfig.js';
import { kontekst } from './kontekst.js';
import { BladAplikacji, bezpiecznyJSON, idZLinkuGoogle, listaZTekstu, normalizuj, nowyId, numerKolumny, terazISO } from './narzedzia.js';
import {
  wczytajTabele, znajdzRekord, zapiszRekord, zapiszRekordyHurtem, usunRekord, zBlokada, zapiszHistorie, ostatniaHistoria,
  ustawienie, zapiszUstawienie, czyUstawione, USTAWIENIA_JAWNE, USTAWIENIA_TAJNE
} from './baza.js';
import { zalogujTokenemGoogle, sprawdzSesje, wymagajAdmina, wlasciciel, clientIdGoogle, kontoFirmowe } from './dostep.js';
import { listaInstalacji, zapomnijTokenMitsubishi } from './mitsubishi.js';
import { idArkuszaZLinku, kartyArkusza, strukturaKarty, przygotujKolumneProtokolu } from './arkusze.js';
import { metaArkusza, czyFolder } from './google.js';
import { synchronizujPortal, inwestycjaDlaInstalacji } from './synchronizacja.js';
import { analizujProtokol, zarejestrujOdbior, zapiszWTabeli, kandydaciWierszy, pobierzProtokol, publicznyWpis } from './przeplywy.js';
import { PYTANIA_ECODAN, WARTOSCI_ECODAN, WYBORY_ECODAN } from './odczyt.js';
import { formularzRejestracji, zarejestrujWPortalu } from './rejestracja.js';

const AKCJE_BEZ_SESJI = new Set(['logowanie', 'stan']);
const AKCJE_ADMINA = new Set([
  'ustawienia.pobierz', 'ustawienia.zapisz', 'uzytkownicy.lista', 'uzytkownicy.zapisz',
  'uzytkownicy.usun', 'historia', 'inwestycje.przygotujKolumne', 'ustawienia.testMitsubishi',
  'inwestycje.zapisz', 'instalatorzy.zapisz'   // zmiany słowników – tylko administrator
]);
const UKRYTE = '••••••';

export async function obsluzZapytanie(z) {
  let u = null;
  try {
    if (!AKCJE_BEZ_SESJI.has(z.akcja)) {
      u = await sprawdzSesje(z.sesja);
      if (AKCJE_ADMINA.has(z.akcja)) wymagajAdmina(u);
    }
    const fn = Object.prototype.hasOwnProperty.call(AKCJE, z.akcja) ? AKCJE[z.akcja] : null;
    if (!fn) throw new BladAplikacji('Nieznana akcja: ' + z.akcja, 'zle_dane');
    return { ok: true, wynik: await fn(u, z.dane || {}) };
  } catch (e) {
    const znany = e instanceof BladAplikacji;
    if (!znany) {
      console.error(z.akcja + ': ' + ((e && e.stack) || e));
      await zapiszHistorie(u && u.email, z.akcja, '', 'błąd', String((e && e.message) || e)).catch(() => {});
    }
    return {
      ok: false, kod: znany ? e.kod : 'wewnetrzny', szczegoly: znany ? e.szczegoly : null,
      blad: znany ? e.message : 'Wystąpił nieoczekiwany błąd serwera. Spróbuj ponownie, a jeśli się powtórzy – zgłoś administratorowi. (' + String((e && e.message) || e).slice(0, 200) + ')'
    };
  }
}

/* ---------- widoki publiczne ---------- */

function publicznyInstalator(i) {
  return {
    id: i.id, imie: i.imie, nazwisko: i.nazwisko, firma: i.firma || '', podwykonawca: i.podwykonawca === 'tak',
    telefon: i.telefon || '', aliasy: i.aliasy || '', aktywny: i.aktywny !== 'nie', wersja: i.wersja
  };
}

async function stanKonfiguracji() {
  return {
    kluczSerwera: String(kontekst().env.KLUCZ_GLOWNY || '').length >= 32,
    folder: await czyUstawione('FOLDER_ID'),
    portal: (await czyUstawione('MITSUBISHI_EMAIL')) && (await czyUstawione('MITSUBISHI_PASSWORD')),
    odczytSkanow: await czyUstawione('ANTHROPIC_API_KEY'),
    synchronizacja: bezpiecznyJSON(await ustawienie('OSTATNIA_SYNCHRONIZACJA'), null)
  };
}

/* ---------- akcje ---------- */

export function publicznaInwestycja(i) {
  return {
    id: i.id, nazwa: i.nazwa, gminy: listaZTekstu(i.gminy), arkuszId: i.arkuszId, arkuszUrl: i.arkuszUrl, arkuszNazwa: i.arkuszNazwa,
    karta: i.karta, wierszNaglowka: i.wierszNaglowka, pierwszyWiersz: i.pierwszyWiersz, kolKlient: i.kolKlient, kolAdres: i.kolAdres,
    kolGmina: i.kolGmina, kolProtokol: i.kolProtokol, folderId: i.folderId, aktywna: i.aktywna !== 'nie', uwagi: i.uwagi || '', wersja: i.wersja
  };
}

/** Pola wpisu, które pracownik może poprawić w rejestrze (dane z portalu nadpisuje synchronizacja). */
const POLA_EDYTOWALNE = ['inwestycjaId', 'instalatorId', 'klient', 'uwagi', 'dataOtrzymania', 'dataUruchomienia'];

function edytujWpis(u, d) {
  return zBlokada(async () => {
    const r = await znajdzRekord('instalacje', d.id);
    if (!r) throw new BladAplikacji('Nie ma takiego wpisu w rejestrze.', 'zle_dane');
    const zm = { id: r.id };
    POLA_EDYTOWALNE.forEach((k) => { if (d.zmiany && d.zmiany[k] !== undefined) zm[k] = String(d.zmiany[k]).slice(0, 500); });
    ['dataOtrzymania', 'dataUruchomienia'].forEach((k) => {
      if (zm[k] && !/^\d{4}-\d{2}-\d{2}$/.test(zm[k])) throw new BladAplikacji('Nieprawidłowa data.', 'zle_dane');
    });
    if (zm.inwestycjaId && !(await znajdzRekord('inwestycje', zm.inwestycjaId))) throw new BladAplikacji('Nie ma takiej inwestycji.', 'zle_dane');
    if (zm.instalatorId !== undefined) {
      const inst = zm.instalatorId ? await znajdzRekord('instalatorzy', zm.instalatorId) : null;
      if (zm.instalatorId && !inst) throw new BladAplikacji('Nie ma takiego instalatora.', 'zle_dane');
      zm.instalator = inst ? inst.nazwisko : '';
    }
    const nowy = await zapiszRekord('instalacje', zm, u.email, { oczekiwanaWersja: d.wersja });
    await zapiszHistorie(u.email, 'edycja wpisu', r.id, 'ok', zm);
    return publicznyWpis(nowy);
  });
}

/* ---------- akcje ---------- */

const AKCJE = {
  stan: async () => ({ wersja: KONFIG.WERSJA, googleClientId: clientIdGoogle() }),

  logowanie: (u, d) => zalogujTokenemGoogle(d.googleToken),

  start: async (u) => ({
    uzytkownik: u, wersja: KONFIG.WERSJA, konfiguracja: await stanKonfiguracji(),
    statusy: STATUSY_INSTALACJI, statusyGwarancji: STATUSY_GWARANCJI, etapy: ETAPY, portal: KONFIG.MITSUBISHI_PORTAL,
    formularz: { pytania: PYTANIA_ECODAN, wartosci: WARTOSCI_ECODAN, wybory: WYBORY_ECODAN },
    inwestycje: (await wczytajTabele('inwestycje')).map(publicznaInwestycja),
    instalatorzy: (await wczytajTabele('instalatorzy')).map(publicznyInstalator)
  }),

  rejestr: async () => ({
    wpisy: (await wczytajTabele('instalacje')).map(publicznyWpis),
    synchronizacja: bezpiecznyJSON(await ustawienie('OSTATNIA_SYNCHRONIZACJA'), null)
  }),

  'wpis.edytuj': edytujWpis,
  'wpis.zapiszWTabeli': zapiszWTabeli,
  'wpis.kandydaciWierszy': kandydaciWierszy,

  'protokol.analizuj': analizujProtokol,
  'protokol.zarejestruj': zarejestrujOdbior,
  'protokol.pobierz': pobierzProtokol,

  'portal.odswiez': (u) => synchronizujPortal(u.email),
  'portal.formularz': formularzRejestracji,
  'portal.zarejestruj': zarejestrujWPortalu,

  'inwestycje.lista': async () => (await wczytajTabele('inwestycje')).map(publicznaInwestycja),
  'inwestycje.karty': (u, d) => kartyArkusza(d.url),
  'inwestycje.struktura': (u, d) => strukturaKarty(idArkuszaZLinku(d.url), d.karta),
  'inwestycje.zapisz': (u, d) => zapiszInwestycje(u, d),
  'inwestycje.przygotujKolumne': async (u, d) => {
    const inw = await znajdzRekord('inwestycje', d.id);
    if (!inw) throw new BladAplikacji('Nie ma takiej inwestycji.', 'zle_dane');
    if (d.potwierdzam !== true) throw new BladAplikacji('Ta zmiana w tabeli inwestycji wymaga potwierdzenia.', 'zle_dane');
    const w = await przygotujKolumneProtokolu(inw);
    await zapiszHistorie(u.email, 'przygotowanie kolumny protokołu', inw.id, 'ok', w);
    return w;
  },

  'instalatorzy.lista': async () => (await wczytajTabele('instalatorzy')).map(publicznyInstalator),
  'instalatorzy.zapisz': (u, d) => zapiszInstalatora(u, d),

  'ustawienia.pobierz': async () => {
    const o = {};
    for (const k of USTAWIENIA_JAWNE) o[k] = await ustawienie(k);
    for (const k of USTAWIENIA_TAJNE) o[k] = (await czyUstawione(k)) ? UKRYTE : '';
    o.MITSUBISHI_EMAIL = await ustawienie('MITSUBISHI_EMAIL');   // login nie jest tajny, hasło tak
    o.wlasciciel = wlasciciel();
    o.konfiguracja = await stanKonfiguracji();
    return o;
  },
  'ustawienia.zapisz': async (u, d) => {
    const zmienione = [];
    for (const k of Object.keys(d || {})) {
      if (![...USTAWIENIA_JAWNE, ...USTAWIENIA_TAJNE].includes(k)) continue;
      if (USTAWIENIA_TAJNE.includes(k) && (d[k] === UKRYTE || d[k] === undefined)) continue;   // bez zmiany
      let wartosc = d[k] == null ? '' : String(d[k]).trim();
      if (k === 'FOLDER_ID' && wartosc) {
        wartosc = idZLinkuGoogle(wartosc);
        if (!wartosc) throw new BladAplikacji('To nie wygląda na link do folderu na Dysku Google.', 'zle_dane');
        if (!(await czyFolder(wartosc))) throw new BladAplikacji('Nie widzę tego folderu na Dysku albo Twoje konto nie ma do niego dostępu.', 'zle_dane');
      }
      await zapiszUstawienie(k, wartosc);
      zmienione.push(k);
    }
    if (zmienione.includes('MITSUBISHI_EMAIL') || zmienione.includes('MITSUBISHI_PASSWORD')) await zapomnijTokenMitsubishi();
    await zapiszHistorie(u.email, 'zmiana ustawień', '', 'ok', { pola: zmienione });   // bez wartości – mogą być tajne
    return { zmienione };
  },
  'ustawienia.testMitsubishi': async () => {
    await zapomnijTokenMitsubishi();
    const l = await listaInstalacji(1, 10);
    return { ok: true, instalacji: l.razem };
  },

  'uzytkownicy.lista': async () => ({
    wlasciciel: wlasciciel(),
    lista: (await wczytajTabele('uzytkownicy')).map((x) => ({ email: x.email, rola: x.rola, aktywny: x.aktywny !== 'nie', imie: x.imie || '', dodano: x.dodano, firmowe: kontoFirmowe(x.email) }))
  }),
  'uzytkownicy.zapisz': async (u, d) => {
    const email = String(d.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) throw new BladAplikacji('Nieprawidłowy adres e-mail.', 'zle_dane');
    return zBlokada(async () => {
      const ist = await znajdzRekord('uzytkownicy', email);
      const r = await zapiszRekord('uzytkownicy', {
        email, rola: d.rola === 'admin' ? 'admin' : 'pracownik', aktywny: d.aktywny === false ? 'nie' : 'tak',
        imie: String(d.imie || (ist && ist.imie) || '').slice(0, 100), dodano: ist ? ist.dodano : terazISO(), dodal: ist ? ist.dodal : u.email
      }, u.email);
      await zapiszHistorie(u.email, 'użytkownik', email, 'ok', { rola: r.rola, aktywny: r.aktywny });
      return { email };
    });
  },
  'uzytkownicy.usun': (u, d) => zBlokada(async () => {
    const ok = await usunRekord('uzytkownicy', String(d.email || '').toLowerCase());
    await zapiszHistorie(u.email, 'usunięcie użytkownika', d.email, ok ? 'ok' : 'brak');
    return { usunieto: ok };
  }),
  historia: (u, d) => ostatniaHistoria(d.ile || 300)
};

async function zapiszInwestycje(u, d) {
  if (!String(d.nazwa || '').trim()) throw new BladAplikacji('Podaj nazwę inwestycji.', 'zle_dane');
  const gminy = Array.isArray(d.gminy) ? d.gminy : listaZTekstu(d.gminy);
  if (!gminy.length) throw new BladAplikacji('Podaj co najmniej jedną gminę (tak jak jest w adresach albo nazwach projektów w portalu Mitsubishi).', 'zle_dane');
  const arkuszId = d.arkuszUrl ? idArkuszaZLinku(d.arkuszUrl) : '';
  if (d.arkuszUrl && !arkuszId) throw new BladAplikacji('Link do arkusza Google jest nieprawidłowy.', 'zle_dane');
  ['kolKlient', 'kolAdres', 'kolGmina', 'kolProtokol'].forEach((k) => {
    if (d[k] && !numerKolumny(d[k])) throw new BladAplikacji('Nieprawidłowa kolumna: ' + d[k], 'zle_dane');
  });
  if (arkuszId && (!d.karta || !d.kolKlient || !d.kolAdres || !d.kolProtokol)) {
    throw new BladAplikacji('Dla arkusza wskaż kartę oraz kolumny: klient, adres i kolumnę na informację o protokole.', 'zle_dane');
  }
  let nazwaArkusza = '';
  if (arkuszId) {
    const m = await metaArkusza(arkuszId);   // sprawdza dostęp konta pracownika
    nazwaArkusza = m.nazwa;
    if (!m.karty.some((k) => k.nazwa === d.karta)) throw new BladAplikacji('W arkuszu nie ma karty „' + d.karta + '”.', 'zle_dane');
  }
  const folderId = d.folderUrl ? idZLinkuGoogle(d.folderUrl) : (d.folderId || '');
  if (d.folderUrl && !folderId) throw new BladAplikacji('Link do folderu na Dysku jest nieprawidłowy.', 'zle_dane');
  if (folderId && !(await czyFolder(folderId))) throw new BladAplikacji('Brak dostępu do wskazanego folderu na protokoły.', 'zle_dane');
  return zBlokada(async () => {
    const istniejacy = d.id ? await znajdzRekord('inwestycje', d.id) : null;
    const nazwy = (await wczytajTabele('inwestycje')).filter((i) => i.id !== d.id && normalizuj(i.nazwa) === normalizuj(d.nazwa));
    if (nazwy.length) throw new BladAplikacji('Inwestycja o tej nazwie już istnieje.', 'zle_dane');
    const r = await zapiszRekord('inwestycje', {
      id: istniejacy ? istniejacy.id : nowyId('I'), nazwa: String(d.nazwa).trim(), gminy: gminy.join(', '),
      arkuszId, arkuszUrl: arkuszId ? 'https://docs.google.com/spreadsheets/d/' + arkuszId + '/edit' : '', arkuszNazwa: nazwaArkusza,
      karta: d.karta || '', wierszNaglowka: String(d.wierszNaglowka || ''), pierwszyWiersz: String(d.pierwszyWiersz || ''),
      kolKlient: String(d.kolKlient || '').toUpperCase(), kolAdres: String(d.kolAdres || '').toUpperCase(),
      kolGmina: String(d.kolGmina || '').toUpperCase(), kolProtokol: String(d.kolProtokol || '').toUpperCase(),
      folderId, aktywna: d.aktywna === false ? 'nie' : 'tak', uwagi: String(d.uwagi || '').slice(0, 500)
    }, u.email, { oczekiwanaWersja: istniejacy ? d.wersja : null });
    // przypisz do inwestycji wpisy z pasujących gmin, które jeszcze nie mają inwestycji
    const wszystkieInw = await wczytajTabele('inwestycje');
    const doPrzypisania = (await wczytajTabele('instalacje')).filter((x) => !x.inwestycjaId && inwestycjaDlaInstalacji(x, wszystkieInw) === r.id)
      .map((x) => ({ id: x.id, inwestycjaId: r.id }));
    await zapiszRekordyHurtem('instalacje', doPrzypisania, u.email);
    await zapiszHistorie(u.email, istniejacy ? 'zmiana inwestycji' : 'nowa inwestycja', r.id, 'ok', { nazwa: r.nazwa, gminy: r.gminy, arkusz: nazwaArkusza, karta: r.karta, przypisano: doPrzypisania.length });
    const wynik = publicznaInwestycja(r);
    wynik.przypisanoWpisow = doPrzypisania.length;
    return wynik;
  });
}

function zapiszInstalatora(u, d) {
  if (!String(d.nazwisko || '').trim()) throw new BladAplikacji('Podaj nazwisko instalatora.', 'zle_dane');
  return zBlokada(async () => {
    const ist = d.id ? await znajdzRekord('instalatorzy', d.id) : null;
    const r = await zapiszRekord('instalatorzy', {
      id: ist ? ist.id : nowyId('T'), imie: String(d.imie || '').trim(), nazwisko: String(d.nazwisko).trim(),
      firma: String(d.firma || '').trim(), podwykonawca: d.podwykonawca ? 'tak' : 'nie', telefon: String(d.telefon || '').trim(),
      aliasy: String(d.aliasy || '').trim(), aktywny: d.aktywny === false ? 'nie' : 'tak'
    }, u.email, { oczekiwanaWersja: ist ? d.wersja : null });
    await zapiszHistorie(u.email, ist ? 'zmiana instalatora' : 'nowy instalator', r.id, 'ok', { nazwisko: r.nazwisko, podwykonawca: r.podwykonawca, aktywny: r.aktywny });
    return publicznyInstalator(r);
  });
}
