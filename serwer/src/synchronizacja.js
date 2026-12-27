/**
 * Synchronizacja rejestru z portalem my Mitsubishi (Cron Trigger + przycisk „Odśwież z portalu”).
 *  - każda instalacja z portalu ma swój wpis w rejestrze (portalId = id instalacji w portalu),
 *  - aktualizowane są status instalacji i gwarancji, numer gwarancji, adres, daty i jednostki,
 *  - instalacja przypisywana jest do inwestycji po gminie (miasto albo początek nazwy projektu).
 * Lista portalu ma po 100 pozycji na stronę – 172 instalacje to 2 zapytania.
 */
import { gminaPasuje, listaZTekstu, normalizuj, terazISO } from './narzedzia.js';
import { wczytajTabele, zapiszRekordyHurtem, zBlokada, zapiszUstawienie, zapiszHistorie, sprzatnij } from './baza.js';
import { wszystkieInstalacje, skrotInstalacji } from './mitsubishi.js';

const POLA_SYNCHRONIZOWANE = ['nrGwarancji', 'statusInstalacji', 'statusGwarancji', 'gwarancjaDo', 'nazwaProjektu',
  'miasto', 'ulica', 'nrDomu', 'nrLokalu', 'wojewodztwo', 'dataZakupu', 'dataMontazu', 'instalatorPortal', 'firmaInstalujaca',
  'grupaProduktow', 'jednostkiZewn', 'jednostkiWewn', 'modelZewn', 'snZewn', 'modelWewn', 'snWewn', 'etapow', 'utworzonoWPortalu'];

/** Etap instalacji w aplikacji (wynika ze statusów portalu i z odbioru protokołu). */
export function etapWpisu(r) {
  if (!r.portalId) return r.plikId ? 'otrzymany' : 'oczekuje_na_protokol';
  switch (r.statusInstalacji) {
    case 'DELETED': return 'usunieta';
    case 'PENDING_APPROVAL': return 'oczekuje_zatwierdzenia';
    case 'APPROVED':
      if (r.statusGwarancji === 'INSPECTION_GAP') return 'brak_przegladow';
      if (r.statusGwarancji === 'EXPIRED') return 'gwarancja_zakonczona';
      return 'zatwierdzona';
    default: return 'w_rejestracji';   // UNDER_REGISTRATION, UNDER_EDITING, UNDER_EXTENSION
  }
}

/**
 * Inwestycja dla instalacji: gmina z listy inwestycji = miasto z portalu albo pierwsze słowo nazwy projektu
 * (w portalu nazwy są zwykle „Ślesin Polna 5”, a miasto bywa miejscowością, np. „Licheń”). Tylko jednoznacznie.
 */
export function inwestycjaDlaInstalacji(s, inwestycje) {
  const aktywne = inwestycje.filter((i) => i.aktywna !== 'nie');
  const poMiescie = aktywne.filter((i) => gminaPasuje(s.miasto, listaZTekstu(i.gminy)));
  if (poMiescie.length === 1) return poMiescie[0].id;
  const projekt = ' ' + normalizuj(s.nazwaProjektu) + ' ';
  const poNazwie = aktywne.filter((i) => listaZTekstu(i.gminy).some((g) => { const n = normalizuj(g); return n && projekt.includes(' ' + n + ' '); }));
  return poNazwie.length === 1 ? poNazwie[0].id : '';
}

export async function synchronizujPortal(kto) {
  const start = Date.now();
  const instalacje = await wszystkieInstalacje();
  const wynik = await zBlokada(async () => {
    const rejestr = await wczytajTabele('instalacje');
    const inwestycje = await wczytajTabele('inwestycje');
    const poPortalu = new Map(rejestr.filter((r) => r.portalId).map((r) => [String(r.portalId), r]));
    const zmiany = [], zmienioneStatusy = [];
    let nowe = 0;
    instalacje.forEach((p) => {
      const s = skrotInstalacji(p);
      const r = poPortalu.get(s.portalId);
      if (!r) {
        zmiany.push({ ...s, id: 'P' + s.portalId, zrodlo: 'portal', inwestycjaId: inwestycjaDlaInstalacji(s, inwestycje) });
        nowe++;
        return;
      }
      const roznica = {};
      POLA_SYNCHRONIZOWANE.forEach((k) => { if (String(r[k] || '') !== String(s[k] || '')) roznica[k] = s[k]; });
      if (!r.adres && s.adres) roznica.adres = s.adres;
      if (!r.inwestycjaId) { const inw = inwestycjaDlaInstalacji(s, inwestycje); if (inw) roznica.inwestycjaId = inw; }
      if (roznica.statusInstalacji || roznica.statusGwarancji) {
        zmienioneStatusy.push({ id: r.id, projekt: s.nazwaProjektu, z: [r.statusInstalacji, r.statusGwarancji].join('/'), na: [s.statusInstalacji, s.statusGwarancji].join('/') });
      }
      if (Object.keys(roznica).length) { roznica.id = r.id; zmiany.push(roznica); }
    });
    await zapiszRekordyHurtem('instalacje', zmiany, kto || 'synchronizacja');
    return { instalacjiWPortalu: instalacje.length, nowe, zmienione: zmiany.length - nowe, zmianyStatusow: zmienioneStatusy };
  });
  wynik.sekund = Math.round((Date.now() - start) / 1000);
  wynik.czas = terazISO();
  await zapiszUstawienie('OSTATNIA_SYNCHRONIZACJA', JSON.stringify({
    czas: wynik.czas, ms: Date.now(), kto: kto || 'automat', instalacji: wynik.instalacjiWPortalu, zmian: wynik.zmianyStatusow.length
  }));
  if (wynik.zmianyStatusow.length || wynik.nowe) {
    await zapiszHistorie(kto || 'automat', 'synchronizacja', '', 'ok', { zmianyStatusow: wynik.zmianyStatusow.slice(0, 50), nowe: wynik.nowe });
  }
  return wynik;
}

/** Przebieg z Cron Triggera. */
export async function synchronizacjaCzasowa() {
  try {
    await sprzatnij();
    return await synchronizujPortal('automat');
  } catch (e) {
    await zapiszHistorie('automat', 'synchronizacja', '', 'błąd', e.message);
    throw e;
  }
}
