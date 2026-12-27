// Atrapy usług zewnętrznych do pracy lokalnej i testów (podstawiane jako env.ATRAPA_FETCH):
//  - portal my Mitsubishi (logowanie + lista instalacji; zapisy NIGDY nie wychodzą do prawdziwego portalu),
//  - Claude API (odczyt z pliku wzorcowego dla znanego skanu),
//  - Google: tokeninfo (logowanie „dev:email”), Sheets (pliki JSON), Drive (katalog na dysku).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function odpowiedz(status, tresc, typ = 'application/json') {
  const cialo = tresc instanceof Uint8Array || typeof tresc === 'string' ? tresc : JSON.stringify(tresc);
  return new Response(status === 204 ? null : cialo, { status, headers: { 'content-type': typ } });
}

const naglowek = (init, nazwa) => new Headers((init && init.headers) || {}).get(nazwa) || '';
const tekstCiala = async (init) => (!init || init.body == null ? '' : typeof init.body === 'string' ? init.body : new Response(init.body).text());

/* ---------- portal my Mitsubishi ---------- */

let nrOpcji = 900;
const opcje = (...etykiety) => etykiety.map((e) => ({ id: nrOpcji++, label: { PL: e, EN: e } }));
const def = (id, unitType, type, nazwa, required, o = []) => ({ id, name: { PL: nazwa, EN: nazwa }, type, unitType, isGlobalParameter: true, installation: { required, visible: true }, inspection: { required: false, visible: false }, options: o, productGroupId: unitType === 'OUTDOOR' ? 28 : 29, tooltip: { PL: '', EN: '' } });
const TAK_NIE = () => opcje('Tak', 'Nie');
/** Lista kontrolna jak w portalu (identyfikatory pytań jak w portalu; identyfikatory odpowiedzi – fikcyjne). */
export const DEFINICJE_PORTALU = [
  def(1221, 'OUTDOOR', 'SELECT', 'Zapewniono minimalną, wymaganą przestrzeń wokół jednostki zewnętrznej?', true, TAK_NIE()),
  def(1222, 'OUTDOOR', 'SELECT', 'Jednostka zewnętrzna zamontowana na stabilnej podstawie i wypoziomowana?', true, TAK_NIE()),
  def(1223, 'OUTDOOR', 'SELECT', 'Jednostka zewnętrzna zamontowana powyżej strefy zalegania śniegu?', true, TAK_NIE()),
  def(1224, 'OUTDOOR', 'SELECT', 'Odprowadzenie kondensatu z jednostki zewnętrznej', true, opcje('Odprowadzenie do gruntu', 'Odprowadzenie do rury odpływowej')),
  def(1226, 'OUTDOOR', 'NUMBER', 'Długość instalacji freonowej między jednostką wewnętrzną a zewnętrzną', true),
  def(1227, 'OUTDOOR', 'NUMBER', 'Dodatkowo dodana ilość czynnika chłodniczego', true),
  def(1228, 'OUTDOOR', 'SELECT', 'Kontrola parametrów chłodniczych (kody żądania w sterowniku)', true, opcje('Wykonano', 'Nie wykonano')),
  def(1229, 'OUTDOOR', 'ATTACHMENT', 'Zdjęcie jednostki zewnętrznej (po instalacji)', false),
  def(1230, 'OUTDOOR', 'SELECT', 'Potwierdzam prawidłowość działania urządzeń', true, TAK_NIE()),
  def(1484, 'OUTDOOR', 'TEXT', 'Uwagi dot. jednostki zewnętrznej', false),
  def(1234, 'INDOOR', 'SELECT', 'Rodzaj systemu grzewczego', true, opcje('Układ bezpośredni', 'Bufor (równolegle)', 'Bufor (szeregowo)')),
  def(1236, 'INDOOR', 'SELECT', 'Jakie funkcje realizuje system grzewczy?', true, opcje('Tylko CO', 'Tylko CWU', 'CO i CWU')),
  def(1237, 'INDOOR', 'SELECT', 'Liczba obsługiwanych stref w budynku', true, opcje('Jedna strefa', 'Dwie strefy', 'Sterowanie wielostrefowe')),
  def(1239, 'INDOOR', 'SELECT', 'Strefa 2 sterowana przez (wybierz "Brak" jeśli strefa 2 nie występuje)', true, opcje('Główny sterownik PC', 'Termostat bezprzewodowy PAR-WT', 'Sterownik zewnętrzny', 'Brak')),
  def(1241, 'INDOOR', 'NUMBER', 'Pojemność zbiornika CWU', true),
  def(1250, 'INDOOR', 'NUMBER', 'Przepływ wody grzewczej w trybie CO (kod żądania: 540)', true),
  def(1252, 'INDOOR', 'SELECT', 'Sprawdzono prawidłowy montaż i działanie karty SD', true, opcje('Działa', 'Nie działa')),
  def(1525, 'INDOOR', 'ATTACHMENT', 'Ogólne zdjęcie instalacji (kotłownia, rurociągi, rozdzielacze)', false),
  def(1526, 'INDOOR', 'SELECT', 'Potwierdzam prawidłowość działania urządzeń', true, TAK_NIE())
];

export const KATALOG_PORTALU = [
  { id: 1756, name: 'PUZ-SHWM100YAA.TR', unitType: 'OUTDOOR' }, { id: 1757, name: 'PUZ-SHWM80YAA', unitType: 'OUTDOOR' },
  { id: 2076, name: 'ERST20F-YM9E.UK', unitType: 'INDOOR' }, { id: 2077, name: 'EHST20D-YM9D', unitType: 'INDOOR' }
];

/**
 * Atrapa portalu my Mitsubishi: logowanie Keycloak (grant „password”), lista i szczegóły instalacji, oraz zapisy
 * formularza „Dodawanie instalacji” (instalacja, jednostki, załącznik, lista kontrolna, zakończenie) – tylko w pamięci.
 * opcje.awaria = { krok: 'products' | 'parameters' | 'approve' | 'create', razy } – symulacja błędu portalu.
 */
export function atrapaMitsubishi({ instalacje = [], haslo = 'atrapa', dziennik = [], waznoscTokenu = 300, awaria = null } = {}) {
  const stan = { instalacje: JSON.parse(JSON.stringify(instalacje)), tokeny: new Set(), zapisy: [], parametry: {}, produkty: {}, zalaczniki: [], awaria: awaria ? { ...awaria } : null };
  const FIRMA = { id: 3000, name: 'Firma Testowa', taxId: '0000000000' };
  const blad = (kod, message) => odpowiedz(kod, { message });
  if (stan.awaria && stan.awaria.razy == null) stan.awaria.razy = 1;
  const awariaKroku = (krok) => { const a = stan.awaria; if (a && a.krok === krok && a.razy > 0) { a.razy--; return true; } return false; };
  const f = async function (url, init = {}) {
    if (/^https:\/\/auth\.my-mitsubishi\.me\//.test(url)) {
      const q = new URLSearchParams(await tekstCiala(init));
      dziennik.push('login');
      if (q.get('grant_type') !== 'password' || q.get('client_id') !== 'mtsb-pg-client-frontend') return odpowiedz(400, { error: 'unauthorized_client' });
      if (q.get('password') !== haslo) return odpowiedz(401, { error: 'invalid_grant', error_description: 'Invalid user credentials' });
      const t = 'atrapa-mtsb-' + crypto.randomBytes(6).toString('hex');
      stan.tokeny.add(t);
      return odpowiedz(200, { access_token: t, expires_in: waznoscTokenu, refresh_token: 'r', token_type: 'Bearer' });
    }
    if (!/^https:\/\/api\.my-mitsubishi\.me\//.test(url)) return null;
    const u = new URL(url);
    const metoda = init.method || 'GET';
    const tok = naglowek(init, 'authorization').replace(/^Bearer /, '');
    dziennik.push(metoda + ' ' + u.pathname);
    if (!stan.tokeny.has(tok)) return odpowiedz(401, { message: 'Unauthorized' });
    if (naglowek(init, 'lang-code') !== 'PL' || naglowek(init, 'source-type') !== 'WEB') return blad(400, 'Missing headers');
    const cialo = async () => { const t = await tekstCiala(init); const j = t ? JSON.parse(t) : {}; if (!j.request) throw new Error('Atrapa: brak opakowania request'); return j.request; };
    const inst = (id) => stan.instalacje.find((x) => String(x.id) === String(id));

    if (u.pathname === '/installations/list' && metoda === 'POST') {
      const z = await cialo();
      const { page, perPage } = z.requestPage;
      if (![10, 25, 50, 100].includes(perPage)) return blad(400, 'perPage');
      const l = stan.instalacje.filter((x) => x.status !== 'DELETED');
      return odpowiedz(200, { response: { items: l.slice((page - 1) * perPage, page * perPage), responsePage: { page, perPage, totalPages: Math.ceil(l.length / perPage), totalRows: l.length } } });
    }
    if (u.pathname === '/users/list/installers' && metoda === 'POST') {
      return odpowiedz(200, { response: { items: [
        { id: 7001, installerId: 501, installerFirstName: 'Jan', installerLastName: 'Monter', isActive: true, userStatus: 'ACTIVE' },
        { id: 7002, installerId: 502, installerFirstName: 'Adam', installerLastName: 'Serwisant', isActive: true, userStatus: 'ACTIVE' }
      ], responsePage: { page: 1, perPage: 500, totalPages: 1, totalRows: 2 } } });
    }
    let m;
    if ((m = /^\/products\/list\/(\d+)$/.exec(u.pathname))) return odpowiedz(200, { response: +m[1] === 28 ? KATALOG_PORTALU : [] });
    if ((m = /^\/installations\/product-parameters\/(\d+)$/.exec(u.pathname))) {
      if (!inst(m[1])) return blad(404, 'Not found');
      return odpowiedz(200, { response: { generalParameterList: DEFINICJE_PORTALU, productParameterList: (stan.produkty[m[1]] || []).map((p, i) => ({ id: +m[1] * 100 + i, productDefinitionId: p.productDefinitionId, serialNumber: p.serialNumber, productGroupParameterList: [] })) } });
    }
    if (u.pathname === '/installations' && metoda === 'POST') {
      if (awariaKroku('create')) return blad(500, 'Internal error');
      const z = await cialo();
      const a = z.address || {}, it = z.iteration || {};
      if (!z.projectName || !a.street || !a.houseNumber || !a.postalCode || !a.city || !a.province || !it.installationDate || !it.purchaseDate || !it.installerId || z.installationCompanyId !== FIRMA.id) return blad(400, 'Validation failed');
      const id = 90000 + stan.instalacje.length;
      stan.zapisy.push({ krok: 'create', id, z });
      stan.instalacje.unshift({
        id, projectName: z.projectName, warrantyNumber: '2612' + String(id).slice(-5), status: 'UNDER_REGISTRATION', warrantyStatus: null,
        installationCompanyName: FIRMA.name, addressCity: a.city, addressStreet: a.street, addressProvince: a.province, addressHouseNumber: a.houseNumber,
        installationProductGroupId: 28, installationProductGroupName: 'Ecodan', purchaseDate: it.purchaseDate, installationDate: it.installationDate,
        installerFirstName: 'Jan', installerLastName: 'Monter', createDateTime: '2026-12-27T12:00:00.000', warrantyExpirationDate: null,
        internalProductResponseList: [], externalProductResponseList: [], iterationCount: 1, _postalCode: a.postalCode
      });
      return odpowiedz(200, { response: { id } });
    }
    if (u.pathname === '/installations/products' && metoda === 'PUT') {
      if (awariaKroku('products')) return blad(500, 'Internal error');
      const z = await cialo();
      const i = inst(z.installationId);
      if (!i || z.installationProductGroupId !== 28 || !Array.isArray(z.installedProductList) || !z.installedProductList.length) return blad(400, 'Validation failed');
      for (const p of z.installedProductList) if (!KATALOG_PORTALU.some((k) => k.id === p.productDefinitionId) || !p.serialNumber) return blad(400, 'Unknown product');
      stan.produkty[i.id] = z.installedProductList;
      stan.zapisy.push({ krok: 'products', id: i.id, z });
      const nazwa = (p) => KATALOG_PORTALU.find((k) => k.id === p.productDefinitionId);
      i.externalProductResponseList = z.installedProductList.filter((p) => nazwa(p).unitType === 'OUTDOOR').map((p) => ({ externalDeviceModel: nazwa(p).name, externalDeviceSerialNumber: p.serialNumber }));
      i.internalProductResponseList = z.installedProductList.filter((p) => nazwa(p).unitType === 'INDOOR').map((p) => ({ internalDeviceModel: nazwa(p).name, internalDeviceSerialNumber: p.serialNumber }));
      return odpowiedz(200, { response: { ok: true } });
    }
    if (u.pathname === '/installations/upload/param/attachment' && metoda === 'POST') {
      const fd = init.body;
      const w = JSON.parse(fd.get('wrapper')).request;
      const plik = fd.get('file');
      if (!inst(w.installationId) || !DEFINICJE_PORTALU.some((d) => d.id === w.parameterDefinitionId && d.type === 'ATTACHMENT') || !plik) return blad(400, 'Validation failed');
      const fileName = 'zalacznik-' + stan.zalaczniki.length + '.pdf';
      stan.zalaczniki.push({ ...w, fileName, rozmiar: plik.size });
      return odpowiedz(200, { response: { fileName } });
    }
    if (u.pathname === '/installations/parameters' && metoda === 'PUT') {
      if (awariaKroku('parameters')) return blad(500, 'Internal error');
      const z = await cialo();
      const i = inst(z.installationId);
      if (!i || !stan.produkty[i.id]) return blad(400, 'Products required');
      const szkic = u.searchParams.get('draft') === 'true';
      const wart = Object.fromEntries((z.globalParametersChangeSet || []).map((x) => [x.parameterDefinitionId, x.value]));
      for (const x of z.globalParametersChangeSet || []) {
        const d = DEFINICJE_PORTALU.find((y) => y.id === x.parameterDefinitionId);
        if (!d || x.unitType !== d.unitType || x.id !== 0) return blad(400, 'Unknown parameter');
        if (d.type === 'SELECT' && !d.options.some((o) => String(o.id) === x.value)) return blad(400, 'Unknown option');
      }
      if (!szkic) for (const d of DEFINICJE_PORTALU) if (d.installation.required && !wart[d.id]) return blad(400, 'Required parameter missing: ' + d.id);
      stan.parametry[i.id] = { wart, szkic };
      stan.zapisy.push({ krok: 'parameters', id: i.id, szkic, z });
      return odpowiedz(200, { response: { ok: true } });
    }
    if ((m = /^\/installations\/approve\/(\d+)$/.exec(u.pathname)) && metoda === 'PUT') {
      if (awariaKroku('approve')) return blad(500, 'Internal error');
      const i = inst(m[1]);
      if (!i || !stan.parametry[i.id] || stan.parametry[i.id].szkic) return blad(400, 'Parameters not complete');
      i.status = 'APPROVED'; i.warrantyStatus = 'VALID'; i.warrantyExpirationDate = '2031-12-27';
      stan.zapisy.push({ krok: 'approve', id: i.id });
      return odpowiedz(200, { response: { ok: true } });
    }
    if ((m = /^\/installations\/(\d+)$/.exec(u.pathname)) && metoda === 'GET') {
      const i = inst(m[1]);
      if (!i) return blad(404, 'Not found');
      return odpowiedz(200, { response: {
        id: i.id, projectName: i.projectName, warrantyNumber: i.warrantyNumber, status: i.status, warrantyStatus: i.warrantyStatus,
        address: { city: i.addressCity, street: i.addressStreet, houseNumber: i.addressHouseNumber, postalCode: i._postalCode || '99-999', province: i.addressProvince },
        companyAssignments: [{ id: 1, company: FIRMA }], iterations: [{ id: 1, installer: { id: 501 }, installerCompany: FIRMA, products: [] }], globalParameterList: []
      } });
    }
    return blad(404, 'Not found');
  };
  f.stan = stan;
  return f;
}

/* ---------- Google: logowanie ---------- */

const ZAKRESY_GOOGLE = 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive';

/** Atrapa tokeninfo: token „dev:email@domena” (tylko lokalnie i w testach). */
export function atrapaTokeninfo(clientId, { zakresy = ZAKRESY_GOOGLE } = {}) {
  return async function (url) {
    if (!url.startsWith('https://oauth2.googleapis.com/tokeninfo?access_token=')) return null;
    const token = decodeURIComponent(url.split('access_token=')[1]);
    if (!token.startsWith('dev:')) return odpowiedz(400, { error: 'invalid_token' });
    const email = token.slice(4);
    return odpowiedz(200, { aud: clientId, azp: clientId, email, email_verified: 'true', expires_in: '3599', scope: zakresy });
  };
}

/* ---------- Claude ---------- */

/** Atrapa Claude API: odpowiedź z katalogu odczytów wzorcowych (<sha256 pliku>.json). */
export function atrapaClaude(katalogOdczytow, dziennik = []) {
  return async function (url, init) {
    if (url !== 'https://api.anthropic.com/v1/messages') return null;
    const cialo = JSON.parse(await tekstCiala(init));
    const doc = cialo.messages[0].content.find((c) => c.type === 'document');
    const hash = crypto.createHash('sha256').update(Buffer.from(doc.source.data, 'base64')).digest('hex');
    dziennik.push({ model: cialo.model, hash });
    const plik = path.join(katalogOdczytow, hash + '.json');
    const odczyt = fs.existsSync(plik) ? JSON.parse(fs.readFileSync(plik, 'utf8')) : pustyOdczyt();
    return odpowiedz(200, { stop_reason: 'end_turn', model: cialo.model, content: [{ type: 'text', text: JSON.stringify(odczyt) }], usage: { input_tokens: 9000, output_tokens: 1500 } });
  };
}

function pustyOdczyt() {
  const pole = { wartosc: null, pewnosc: 'nieczytelne', strona: null };
  return {
    strony: [{ numer: 1, rodzaj: 'inna', czytelnosc: 'nieczytelna' }],
    data_wizyty: pole, firma_instalacyjna: pole, firma_uruchamiajaca: pole,
    klient: pole, ulica_nr: pole, kod_pocztowy: pole, miejscowosc: pole,
    jednostki_wewnetrzne: [], jednostki_zewnetrzne: [], odpowiedzi: [], wartosci: [], wybory: [],
    uwagi: pole, podpis_instalatora: { stan: 'niejasne', strona: null }, podpis_instalatora_tekst: pole,
    podpis_uzytkownika: { stan: 'niejasne', strona: null },
    inne_uwagi_czytajacego: 'Atrapa: brak odczytu wzorcowego dla tego pliku.'
  };
}

/* ---------- Google Sheets i Drive ---------- */

function numerKol(l) { let n = 0; for (const ch of l) n = n * 26 + ch.charCodeAt(0) - 64; return n; }

function parsujZakres(z) {
  const m = /^(?:'((?:[^']|'')*)'|([^!]+))(?:!(.+))?$/.exec(z);
  if (!m) return null;
  const karta = m[1] != null ? m[1].replace(/''/g, "'") : m[2];
  const komorka = (s) => { const x = /^([A-Z]*)(\d*)$/.exec(s || ''); return x ? { c: x[1] ? numerKol(x[1]) : 0, r: x[2] ? +x[2] : 0 } : null; };
  let r1 = 1, c1 = 1, r2 = Infinity, c2 = Infinity;
  if (m[3]) {
    const [p, k] = m[3].split(':');
    const P = komorka(p), K = k === undefined ? P : komorka(k);
    if (!P || !K) return null;
    r1 = P.r || 1; c1 = P.c || 1; r2 = K.r || Infinity; c2 = K.c || Infinity;
  }
  return { karta, r1, c1, r2, c2 };
}

/**
 * Atrapa Google Sheets + Drive. Arkusze: pliki <id>.json { nazwa, karty: [{ nazwa, komorki: [[...]] }] },
 * komórka = tekst albo { f: 'formuła', v: 'wynik' }. Dysk: katalog z indeksem _indeks.json.
 * autoFoldery: nieznany identyfikator folderu traktowany jak istniejący folder główny (serwer deweloperski).
 */
export function atrapaGoogle({ katalogArkuszy, katalogDysku, autoFoldery = false }) {
  fs.mkdirSync(katalogArkuszy, { recursive: true });
  fs.mkdirSync(katalogDysku, { recursive: true });
  const indeksPlik = path.join(katalogDysku, '_indeks.json');
  let ind = { foldery: {}, pliki: {} };
  try { ind = JSON.parse(fs.readFileSync(indeksPlik, 'utf8')); } catch { /* nowy */ }
  const zapiszIndeks = () => fs.writeFileSync(indeksPlik, JSON.stringify(ind, null, 1));
  const sciezka = (fid) => { const f = ind.foldery[fid]; return f.rodzic ? path.join(sciezka(f.rodzic), f.nazwa) : path.join(katalogDysku, f.nazwa); };
  const nowyFolder = (nazwa, rodzic, id) => {
    const nid = id || 'F' + crypto.randomBytes(10).toString('hex');
    ind.foldery[nid] = { nazwa, rodzic: rodzic || null };
    fs.mkdirSync(sciezka(nid), { recursive: true });
    zapiszIndeks();
    return nid;
  };
  const folderIstnieje = (id) => {
    if (ind.foldery[id]) return true;
    if (autoFoldery && /^[\w-]{10,}$/.test(id) && !ind.pliki[id]) { nowyFolder('folder-' + id.slice(0, 12), null, id); return true; }
    return false;
  };
  const arkuszPlik = (id) => path.join(katalogArkuszy, id + '.json');
  const BRAK = (co) => odpowiedz(404, { error: { code: 404, message: 'Requested entity was not found. (' + co + ')' } });

  function wartoscKomorki(c, render) {
    if (c && typeof c === 'object') return render === 'FORMULA' ? (c.f || String(c.v ?? '')) : String(c.v ?? '');
    return c == null ? '' : String(c);
  }
  function odczytaj(ark, zakres, render) {
    const z = parsujZakres(zakres);
    const karta = z && ark.karty.find((k) => k.nazwa === z.karta);
    if (!karta) return null;
    const dane = karta.komorki;
    const wiersze = [];
    for (let r = z.r1; r <= Math.min(z.r2, dane.length); r++) {
      const w = dane[r - 1] || [];
      const rzad = [];
      for (let c = z.c1; c <= Math.min(z.c2, w.length); c++) rzad.push(wartoscKomorki(w[c - 1], render));
      while (rzad.length && rzad[rzad.length - 1] === '') rzad.pop();
      wiersze.push(rzad);
    }
    while (wiersze.length && !wiersze[wiersze.length - 1].length) wiersze.pop();
    return wiersze;
  }

  const funkcja = async function (url, init = {}) {
    const jestSheets = url.startsWith('https://sheets.googleapis.com/');
    const jestDrive = url.startsWith('https://www.googleapis.com/drive/') || url.startsWith('https://www.googleapis.com/upload/drive/');
    if (!jestSheets && !jestDrive) return null;
    if (!/^Bearer dev:/.test(naglowek(init, 'authorization'))) return odpowiedz(401, { error: { code: 401, message: 'Invalid Credentials' } });
    const u = new URL(url);
    const metoda = (init.method || 'GET').toUpperCase();

    if (jestSheets) {
      const m = /^\/v4\/spreadsheets\/([^/]+?)(?:(\/values:batchGet)|\/values\/(.+))?$/.exec(u.pathname);
      if (!m) return odpowiedz(400, { error: { message: 'Atrapa: nieznane zapytanie Sheets' } });
      const id = decodeURIComponent(m[1]);
      if (!fs.existsSync(arkuszPlik(id))) return BRAK('arkusz');
      const ark = JSON.parse(fs.readFileSync(arkuszPlik(id), 'utf8'));
      if (!m[2] && !m[3]) {
        return odpowiedz(200, { properties: { title: ark.nazwa }, sheets: ark.karty.map((k) => ({ properties: { title: k.nazwa, gridProperties: { rowCount: Math.max(1000, k.komorki.length), columnCount: 26 } } })) });
      }
      if (m[2]) {
        const render = u.searchParams.get('valueRenderOption') || 'FORMATTED_VALUE';
        const valueRanges = [];
        for (const z of u.searchParams.getAll('ranges')) {
          const v = odczytaj(ark, z, render);
          if (!v) return odpowiedz(400, { error: { code: 400, message: 'Unable to parse range: ' + z } });
          valueRanges.push({ range: z, majorDimension: 'ROWS', values: v.length ? v : undefined });
        }
        return odpowiedz(200, { spreadsheetId: id, valueRanges });
      }
      if (metoda === 'PUT') {
        const zakres = decodeURIComponent(m[3]);
        const z = parsujZakres(zakres);
        const karta = z && ark.karty.find((k) => k.nazwa === z.karta);
        if (!karta || z.r2 !== z.r1 || z.c2 !== z.c1) return odpowiedz(400, { error: { message: 'Atrapa: zapis tylko do jednej komórki' } });
        if (u.searchParams.get('valueInputOption') !== 'RAW') return odpowiedz(400, { error: { message: 'Atrapa: oczekiwano RAW' } });
        // chronione wiersze (karta.chronioneWiersze) – jak w Google dla konta spoza edytujących zakres
        if ((karta.chronioneWiersze || []).includes(z.r1)) return odpowiedz(400, { error: { message: 'Próbujesz edytować chronioną komórkę lub obiekt. Jeśli musisz dokonać edycji, skontaktuj się z właścicielem arkusza kalkulacyjnego, aby usunąć ochronę.' } });
        const b = JSON.parse(await tekstCiala(init));
        while (karta.komorki.length < z.r1) karta.komorki.push([]);
        const w = karta.komorki[z.r1 - 1];
        while (w.length < z.c1) w.push('');
        w[z.c1 - 1] = String(b.values[0][0]);
        fs.writeFileSync(arkuszPlik(id), JSON.stringify(ark));
        return odpowiedz(200, { spreadsheetId: id, updatedRange: zakres, updatedCells: 1 });
      }
      return odpowiedz(400, { error: { message: 'Atrapa: nieobsługiwane zapytanie Sheets' } });
    }

    // ---- Drive ----
    if (u.pathname === '/upload/drive/v3/files' && metoda === 'POST') {
      const granica = /boundary=([^;]+)/.exec(naglowek(init, 'content-type'))[1];
      const bufor = Buffer.from(await new Response(init.body).arrayBuffer());
      const czesci = [];
      let poz = bufor.indexOf('--' + granica);
      while (poz >= 0) {
        const nast = bufor.indexOf('\r\n--' + granica, poz + 2);
        if (nast < 0) break;
        const czesc = bufor.subarray(poz + granica.length + 4, nast);   // po „--granica\r\n”
        const pusta = czesc.indexOf('\r\n\r\n');
        czesci.push(czesc.subarray(pusta + 4));
        poz = nast + 2;
      }
      const meta = JSON.parse(czesci[0].toString('utf8'));
      const rodzic = meta.parents && meta.parents[0];
      if (!folderIstnieje(rodzic)) return BRAK('folder');
      if (Object.values(ind.pliki).some((p) => p.rodzic === rodzic && p.nazwa === meta.name)) return odpowiedz(500, { error: { message: 'Atrapa: plik o tej nazwie już jest (aplikacja miała sprawdzić)' } });
      const pid = 'P' + crypto.randomBytes(10).toString('hex');
      ind.pliki[pid] = { nazwa: meta.name, rodzic, typ: meta.mimeType };
      fs.writeFileSync(path.join(sciezka(rodzic), meta.name), czesci[1]);
      zapiszIndeks();
      return odpowiedz(200, { id: pid, name: meta.name, webViewLink: 'https://drive.google.com/file/d/' + pid + '/view' });
    }
    if (u.pathname === '/drive/v3/files' && metoda === 'GET') {
      const q = u.searchParams.get('q') || '';
      const rodzic = (/'((?:\\'|[^'])+)' in parents/.exec(q) || [])[1];
      const nazwa = ((/name = '((?:\\.|[^'\\])*)'/.exec(q) || [])[1] || '').replace(/\\(.)/g, '$1');
      const foldery = /mimeType = 'application\/vnd\.google-apps\.folder'/.test(q);
      const pasuje = (f) => f.rodzic === rodzic && (!/name = '/.test(q) || f.nazwa === nazwa);
      if (rodzic && !folderIstnieje(rodzic)) return BRAK('folder');
      const lista = foldery
        ? Object.entries(ind.foldery).filter(([, f]) => pasuje(f)).map(([id, f]) => ({ id, name: f.nazwa }))
        : Object.entries(ind.pliki).filter(([, f]) => pasuje(f)).map(([id, f]) => ({ id, name: f.nazwa }));
      return odpowiedz(200, { files: lista });
    }
    if (u.pathname === '/drive/v3/files' && metoda === 'POST') {
      const b = JSON.parse(await tekstCiala(init));
      if (!folderIstnieje(b.parents && b.parents[0])) return BRAK('folder');
      return odpowiedz(200, { id: nowyFolder(b.name, b.parents[0]) });
    }
    const mp = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (mp && metoda === 'GET') {
      const id = decodeURIComponent(mp[1]);
      if (u.searchParams.get('alt') === 'media') {
        const p = ind.pliki[id];
        if (!p) return BRAK('plik');
        return odpowiedz(200, new Uint8Array(fs.readFileSync(path.join(sciezka(p.rodzic), p.nazwa))), p.typ);
      }
      if (ind.pliki[id]) return odpowiedz(200, { id, name: ind.pliki[id].nazwa, mimeType: ind.pliki[id].typ, trashed: false });
      if (folderIstnieje(id)) return odpowiedz(200, { id, name: ind.foldery[id].nazwa, mimeType: 'application/vnd.google-apps.folder', trashed: false });
      return BRAK('plik');
    }
    return odpowiedz(400, { error: { message: 'Atrapa: nieobsługiwane zapytanie Drive ' + metoda + ' ' + u.pathname } });
  };
  funkcja.dodajFolder = (id, nazwa, rodzic) => nowyFolder(nazwa, rodzic || null, id);
  funkcja.plikNaDysku = (id) => { const p = ind.pliki[id]; return p ? path.join(sciezka(p.rodzic), p.nazwa) : null; };
  funkcja.plikiWFolderze = () => Object.values(ind.pliki).map((p) => path.relative(katalogDysku, path.join(sciezka(p.rodzic), p.nazwa)).replace(/\\/g, '/'));
  return funkcja;
}

/** Łączy kilka atrap (pierwsza, która odpowie, wygrywa); `inaczej` dostaje zapytania bez atrapy. */
export function polacz(lista, inaczej) {
  return async (url, init) => {
    for (const f of lista) { const o = f && await f(String(url), init); if (o) return o; }
    if (inaczej) return inaczej(url, init);
    throw new Error('Próba wyjścia do sieci bez atrapy: ' + String(url).split('?')[0]);
  };
}
