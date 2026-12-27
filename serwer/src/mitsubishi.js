/**
 * Portal my Mitsubishi (my-mitsubishi.me) – klient jego WEWNĘTRZNEGO API (api.my-mitsubishi.me).
 *
 * To nie jest oficjalne, dokumentowane API – to te same zapytania, które wysyła strona portalu
 * (ustalone 27.12.2026 na podstawie kodu strony i ruchu sieciowego, tylko odczyt). Producent może je
 * zmienić bez uprzedzenia; wtedy aplikacja pokaże błąd zamiast zgadywać.
 *
 * Logowanie: Keycloak (realm mtsb-pg), klient publiczny strony portalu, logowanie loginem i hasłem
 * (grant „password”) – login i hasło są w ustawieniach aplikacji (zaszyfrowane): MITSUBISHI_EMAIL / MITSUBISHI_PASSWORD.
 * Zapytania i odpowiedzi API są opakowane: { request: … } / { response: … }.
 */
import { KONFIG } from './konfig.js';
import { pobierz } from './kontekst.js';
import { BladAplikacji, bezpiecznyJSON } from './narzedzia.js';
import { ustawienie, pamiecPobierz, pamiecZapisz, pamiecUsun, zaszyfruj, odszyfruj } from './baza.js';

const KLUCZ_TOKENU = 'mitsubishi_token';

export async function zapomnijTokenMitsubishi() {
  await pamiecUsun(KLUCZ_TOKENU);
}

/** Token dostępu portalu (z pamięci albo nowe logowanie). */
export async function tokenMitsubishi(wymusNowy) {
  if (!wymusNowy) {
    const t = await pamiecPobierz(KLUCZ_TOKENU);
    if (t) { const jawny = await odszyfruj(t).catch(() => ''); if (jawny) return jawny; }
  }
  const email = await ustawienie('MITSUBISHI_EMAIL'), haslo = await ustawienie('MITSUBISHI_PASSWORD');
  if (!email || !haslo) throw new BladAplikacji('Brak danych logowania do portalu Mitsubishi. Administrator musi je wpisać w ustawieniach.', 'brak_konfiguracji');
  const odp = await pobierz(KONFIG.MITSUBISHI_LOGOWANIE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'password', client_id: KONFIG.MITSUBISHI_KLIENT_OIDC, username: email, password: haslo, scope: 'openid' }).toString()
  });
  const j = bezpiecznyJSON(await odp.text(), {}) || {};
  if (odp.status !== 200 || !j.access_token) {
    if (j.error === 'invalid_grant') throw new BladAplikacji('Portal Mitsubishi odrzucił login lub hasło. Sprawdź je w ustawieniach administratora.', 'mitsubishi_logowanie');
    throw new BladAplikacji('Nie udało się zalogować do portalu Mitsubishi (kod ' + odp.status + '). Spróbuj ponownie za chwilę.', 'mitsubishi_logowanie');
  }
  // token ważny expires_in sekund – zapamiętujemy z minutowym zapasem
  const sekund = Math.max(30, (parseInt(j.expires_in, 10) || 300) - 60);
  await pamiecZapisz(KLUCZ_TOKENU, await zaszyfruj(j.access_token), sekund);
  return j.access_token;
}

/** Jedno zapytanie do API portalu; przy 401 loguje się ponownie (raz). */
async function zapytanie(metoda, sciezka, cialo) {
  for (let proba = 0; proba < 2; proba++) {
    const init = { method: metoda, headers: { Authorization: 'Bearer ' + await tokenMitsubishi(proba > 0), Accept: 'application/json', 'Accept-Language': 'pl' } };
    if (cialo !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(cialo); }
    const odp = await pobierz(KONFIG.MITSUBISHI_API + sciezka, init);
    const tekst = await odp.text();
    if (odp.status === 401 && proba === 0) continue;
    if (odp.status < 200 || odp.status >= 300) {
      console.error('Mitsubishi ' + metoda + ' ' + sciezka + ' -> ' + odp.status + ': ' + tekst.slice(0, 500));
      throw new BladAplikacji('Portal Mitsubishi odrzucił zapytanie (kod ' + odp.status + '). Spróbuj ponownie za chwilę.', 'mitsubishi', { kod: odp.status });
    }
    const j = bezpiecznyJSON(tekst, null);
    return j && Object.prototype.hasOwnProperty.call(j, 'response') ? j.response : j;
  }
  throw new BladAplikacji('Nie udało się zalogować do portalu Mitsubishi.', 'mitsubishi_logowanie');
}

/** Jedna strona listy instalacji (jak tabela „Instalacje” w portalu). */
export async function listaInstalacji(strona = 1, naStrone = KONFIG.MITSUBISHI_STRONA, filtry = []) {
  const r = await zapytanie('POST', '/installations/list', {
    request: { requestPage: { page: strona, perPage: naStrone }, filteringList: filtry, sortingList: [] }
  }) || {};
  const pozycje = r.items || [];
  const razem = +((r.responsePage && r.responsePage.totalRows) || 0);   // { page, perPage, totalPages, totalRows }
  return { pozycje, razem };
}

/** Wszystkie instalacje konta (kolejne strony, aż do pustej albo do liczby „razem”). */
export async function wszystkieInstalacje() {
  const wynik = [];
  const widziane = new Set();
  for (let s = 1; s <= 50; s++) {
    const { pozycje, razem } = await listaInstalacji(s);
    pozycje.forEach((p) => { if (!widziane.has(p.id)) { widziane.add(p.id); wynik.push(p); } });
    if (pozycje.length < KONFIG.MITSUBISHI_STRONA || (razem && wynik.length >= razem)) break;
  }
  return wynik;
}

/** Szczegóły instalacji (adres z kodem pocztowym, etapy, odpowiedzi listy kontrolnej). */
export function instalacjaMitsubishi(id) {
  return zapytanie('GET', '/installations/' + encodeURIComponent(id));
}

/** Pytania listy kontrolnej (parametry instalacji) z definicjami odpowiedzi. */
export function parametryInstalacji(id) {
  return zapytanie('GET', '/installations/product-parameters/' + encodeURIComponent(id));
}

/** Skrót pozycji listy portalu do zapisania w rejestrze. */
export function skrotInstalacji(p) {
  const zewn = (p.externalProductResponseList || []).map((x) => ({ model: x.externalDeviceModel || '', sn: x.externalDeviceSerialNumber || '' }));
  const wewn = (p.internalProductResponseList || []).map((x) => ({ model: x.internalDeviceModel || '', sn: x.internalDeviceSerialNumber || '' }));
  const ulica = String(p.addressStreet || '').trim(), nr = String(p.addressHouseNumber || '').trim();
  return {
    portalId: String(p.id), nrGwarancji: String(p.warrantyNumber || ''), statusInstalacji: p.status || '', statusGwarancji: p.warrantyStatus || '',
    gwarancjaDo: p.warrantyExpirationDate || '', nazwaProjektu: String(p.projectName || '').trim(),
    miasto: String(p.addressCity || '').trim(), ulica, nrDomu: nr, nrLokalu: String(p.addressFlatNumber || '').trim(),
    wojewodztwo: p.addressProvince || '', adres: [ulica, nr].filter(Boolean).join(' '),
    dataZakupu: p.purchaseDate || '', dataMontazu: p.installationDate || '',
    instalatorPortal: [p.installerFirstName, p.installerLastName].filter(Boolean).join(' '),
    firmaInstalujaca: p.installationCompanyName || '', grupaProduktow: p.installationProductGroupName || '',
    jednostkiZewn: JSON.stringify(zewn), jednostkiWewn: JSON.stringify(wewn),
    modelZewn: zewn.map((x) => x.model).join(', '), snZewn: zewn.map((x) => x.sn).join(', '),
    modelWewn: wewn.map((x) => x.model).join(', '), snWewn: wewn.map((x) => x.sn).join(', '),
    etapow: String(p.iterationCount || ''), utworzonoWPortalu: String(p.createDateTime || '').slice(0, 19)
  };
}
