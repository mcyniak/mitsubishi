// Wspólne przygotowanie testów: serwer aplikacji (Worker) w Node, baza w pamięci, atrapy usług.
// Wszystkie dane są FIKCYJNE (repozytorium jest publiczne).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import worker from '../serwer/src/index.js';
import { utworzD1 } from '../dev/d1.js';
import { atrapaMitsubishi, atrapaTokeninfo, atrapaClaude, atrapaGoogle, polacz } from '../dev/atrapy.js';
import { PYTANIA_ECODAN } from '../serwer/src/odczyt.js';

export const CLIENT_ID = 'test-client.apps.googleusercontent.com';

/** Pozycja listy instalacji jak z portalu (POST /installations/list) – dane FIKCYJNE. */
export function instalacja(o) {
  return {
    id: o.id, projectName: o.projekt, warrantyNumber: o.nr || '', status: o.status || 'APPROVED', warrantyStatus: o.gwarancja === undefined ? 'VALID' : o.gwarancja,
    installationCompanyTaxId: '0000000000', installationCompanyName: 'Firma Testowa', installationCompanyEmail: 'biuro@firma.test',
    addressCity: o.miasto, addressStreet: o.ulica, addressProvince: 'WIELKOPOLSKIE', addressHouseNumber: o.numer,
    installationProductGroupId: 28, installationProductGroupName: 'Ecodan',
    purchaseDate: o.zakup || '2026-10-01', installationDate: o.montaz || '2026-10-10',
    installerFirstName: 'Jan', installerLastName: 'Monter', createDateTime: o.utworzono || '2026-12-01T10:00:00.000',
    warrantyExpirationDate: o.status === 'UNDER_REGISTRATION' ? null : '2031-10-10', hasOtherExpiryDates: false,
    internalProductResponseList: [{ internalDeviceId: o.id * 10 + 1, internalDeviceModel: 'ERST20F-YM9E.UK', internalDeviceSerialNumber: 'W' + o.id }],
    externalProductResponseList: [{ externalDeviceId: o.id * 10, externalDeviceModel: 'PUZ-SHWM100YAA.TR', externalDeviceSerialNumber: 'Z' + o.id + 'TR' }],
    iterationCount: 1
  };
}

export const INSTALACJE = [
  instalacja({ id: 101, projekt: 'Testowo Polna 5', nr: '261201001', miasto: 'Testowo', ulica: 'Polna', numer: '5' }),
  instalacja({ id: 102, projekt: 'Testowo Lipowa 7', nr: '261201002', miasto: 'Lipnik', ulica: 'Lipowa', numer: '7' }),
  instalacja({ id: 103, projekt: 'Testowo Dolna Wieś 21a', nr: '261201003', miasto: 'Testowo', ulica: 'Dolna Wieś', numer: '21a', status: 'UNDER_REGISTRATION', gwarancja: null }),
  instalacja({ id: 104, projekt: 'Babice 9', nr: '251101004', miasto: 'Innowo', ulica: 'Babice', numer: '9', gwarancja: 'INSPECTION_GAP' }),
  instalacja({ id: 105, projekt: 'Innowo Górki 3', nr: '261201005', miasto: 'Innowo', ulica: 'Górki', numer: '3', status: 'PENDING_APPROVAL', gwarancja: null })
];

/** Minimalny poprawny PDF (treść nieistotna – odczyt jest z atrapy po skrócie pliku). */
export function pdf(tekst) {
  return Buffer.from('%PDF-1.4\n% ' + tekst + '\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
}

export function pole(w, p = 'pewne', s = 1) { return { wartosc: w, pewnosc: w == null ? 'puste' : p, strona: s }; }
/**
 * Poprawny odczyt protokołu ECODAN (dane FIKCYJNE): instalacja 101 z atrapy portalu (Testowo, Polna 5),
 * strony 13–15 pliku z kilkoma protokołami (jak w biurze).
 */
export function odczytEcodan(zmiany = {}) {
  const odpowiedzi = PYTANIA_ECODAN.map((p) => ({ id: p.id, odpowiedz: p.warunkowe ? 'nie' : 'tak', strona: p.strona + 12 }));
  const w = (id, v, s) => ({ id, wartosc: v, pewnosc: 'pewne', strona: s });
  const wartosci = [
    ...['p_l1n', 'p_l2n', 'p_l3n'].map((id) => w(id, '231', 13)), ...['p_l1l2', 'p_l1l3', 'p_l2l3'].map((id) => w(id, '400', 13)),
    w('p_s2s3', '24', 13), w('p_temp', '21', 13),
    w('co_001', '3', 13), w('co_016', '70', 13), w('co_511', '35', 13), w('co_506', '30', 13), w('co_009', '5', 13), w('co_540', '20', 13),
    w('cwu_001', '7', 14), w('cwu_016', '40', 14), w('cwu_508', '45', 14), w('cwu_540', '15', 14),
    w('u_cwu_l', '200', 14), w('m_czynnik_kg', '0', 15), w('s_temp_cwu', '45', 15)
  ];
  return Object.assign({
    strony: [
      ...Array.from({ length: 12 }, (_, i) => ({ numer: i + 1, rodzaj: 'inna', czytelnosc: 'dobra' })),
      { numer: 13, rodzaj: 'ecodan_1', czytelnosc: 'dobra' }, { numer: 14, rodzaj: 'ecodan_2', czytelnosc: 'dobra' }, { numer: 15, rodzaj: 'ecodan_3', czytelnosc: 'dobra' }
    ],
    data_wizyty: pole('14.10.2026', 'pewne', 13),
    firma_instalacyjna: pole('Firma Testowa', 'pewne', 13), firma_uruchamiajaca: pole('Serwis Testowy', 'pewne', 13),
    klient: pole('Jan Kowalski', 'pewne', 13), ulica_nr: pole('Polna 5', 'pewne', 13), kod_pocztowy: pole('99-999', 'pewne', 13), miejscowosc: pole('Testowo', 'pewne', 13),
    jednostki_wewnetrzne: [{ model: pole('ERST20F-YM9E.UK', 'pewne', 13), numer_seryjny: pole('W101', 'pewne', 13) }],
    jednostki_zewnetrzne: [{ model: pole('PUZ-SHWM100YAA.TR', 'pewne', 13), numer_seryjny: pole('Z101TR', 'pewne', 13) }],
    odpowiedzi, wartosci,
    wybory: [{ id: 'obiegi', zaznaczone: ['1 obieg'], niejasne: false, strona: 14 }, { id: 'obieg1', zaznaczone: ['grzejniki'], niejasne: false, strona: 14 }],
    uwagi: pole(null, 'puste', 15),
    podpis_instalatora: { stan: 'jest', strona: 15 }, podpis_instalatora_tekst: pole('Jan Monter', 'niepewne', 15),
    podpis_uzytkownika: { stan: 'jest', strona: 15 },
    inne_uwagi_czytajacego: null
  }, zmiany);
}

/** Arkusz inwestycji „Testowo 2026” – układ jak w tabelach montażowych (nagłówek w w. 1, dane od w. 3). */
export function arkuszInwestycji() {
  const nag = ['Odbiór', 'LP', 'Gmina', 'Imię i Nazwisko', 'Adres', 'Nr telefonu', 'model pompy',
    'Mitsubishi · instalator i odbiór'];
  return {
    nazwa: 'Testowo 2026 - tab. montażowa', karty: [
      { nazwa: 'PV', komorki: [['coś innego']] },
      {
        nazwa: 'pompy ciepła', komorki: [
          nag,
          ['', '', '', 'klucz_klienta', 'klucz_adresu', '', '', ''],
          ['', '1', 'Testowo', 'Jan i Maria Kowalscy', 'Dolna Wieś, 21A', '600000000', 'VPM9020', ''],
          ['', '2', 'Testowo', 'Anna Nowak', 'Dolna Wieś 12', '', 'VPM9012', ''],
          ['', '3', 'Testowo', 'Piotr Zieliński', 'Testowo, Lipowa 5', '', 'VPM9012', 'Ręczny wpis biura'],
          ['', '4', 'Testowo', 'Ewa Wiśniewska', 'Testowo, Lipowa 7', '', 'VPM9008', ''],
          ['', '5', 'Testowo', 'Adam Mazur', 'Polna 3', '', 'VPM9012', ''],
          ['', '6', 'Testowo', 'Jan Kowalski', 'Polna 5', '', 'Ecodan 10 kW', '']
        ]
      }
    ]
  };
}

export const ARKUSZ = 'ARKUSZTESTOWO000000000000000';
export const FOLDER = 'FOLDERTESTOWY0000000000001';

export async function przygotuj(opcje = {}) {
  const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'mitsubishi-test-'));
  const katalogArkuszy = path.join(katalog, 'arkusze');
  fs.mkdirSync(katalogArkuszy, { recursive: true });
  fs.writeFileSync(path.join(katalogArkuszy, ARKUSZ + '.json'), JSON.stringify(arkuszInwestycji()));
  const odczyty = path.join(katalog, 'odczyty');
  fs.mkdirSync(odczyty);
  const dziennikPortalu = [];
  const wywolaniaClaude = [];
  const google = atrapaGoogle({ katalogArkuszy, katalogDysku: path.join(katalog, 'dysk') });
  google.dodajFolder(FOLDER, 'Protokoły testowe');
  const zewnetrzne = [];
  const portal = atrapaMitsubishi({ instalacje: opcje.instalacje || INSTALACJE, dziennik: dziennikPortalu, awaria: opcje.awaria });
  const env = {
    DB: utworzD1(),
    KLUCZ_GLOWNY: crypto.randomBytes(32).toString('base64'),
    WLASCICIEL: 'admin@firma.test',
    DOMENY_FIRMOWE: 'firma.test',
    GOOGLE_CLIENT_ID: CLIENT_ID,
    LIMIT_ZAPYTAN: opcje.limitZapytan || '45',
    ATRAPA_FETCH: async (url, init) => {
      zewnetrzne.push(String(url).split('?')[0]);
      return polacz([
        atrapaTokeninfo(CLIENT_ID, opcje.tokeninfo || {}),
        portal,
        atrapaClaude(odczyty, wywolaniaClaude),
        google
      ])(url, init);
    }
  };
  const wywolaj = async (z, naglowki = {}) => {
    const r = await worker.fetch(new Request('http://test.local/api', { method: 'POST', body: JSON.stringify(z), headers: naglowki }), env, { waitUntil() {} });
    return r.json();
  };
  const dodajOdczyt = (bufor, odczyt) => fs.writeFileSync(path.join(odczyty, crypto.createHash('sha256').update(bufor).digest('hex') + '.json'), JSON.stringify(odczyt));
  const arkusz = () => JSON.parse(fs.readFileSync(path.join(katalogArkuszy, ARKUSZ + '.json'), 'utf8'));
  const zmienArkusz = (fn) => { const a = arkusz(); fn(a); fs.writeFileSync(path.join(katalogArkuszy, ARKUSZ + '.json'), JSON.stringify(a)); };
  const s = { katalog, env, worker, wywolaj, portal, dziennikPortalu, wywolaniaClaude, zewnetrzne, dodajOdczyt, arkusz, zmienArkusz, google };
  if (opcje.bezUstawien) return s;
  // ustawienia startowe – przez API, jak administrator
  const admin = await zaloguj(s, 'admin@firma.test');
  const u = await admin('ustawienia.zapisz', Object.assign({
    MITSUBISHI_EMAIL: 'konto@firma.test', MITSUBISHI_PASSWORD: 'atrapa', ANTHROPIC_API_KEY: 'atrapa', FOLDER_ID: FOLDER
  }, opcje.ustawienia || {}));
  if (!u.ok) throw new Error(u.blad);
  return { ...s, admin };
}

/** Logowanie testowe; zwraca funkcję wywołującą akcje z sesją (i tokenem Google, jak przeglądarka). */
export async function zaloguj(s, email, { google = true } = {}) {
  const r = await s.wywolaj({ akcja: 'logowanie', dane: { googleToken: 'dev:' + email } });
  if (!r.ok) throw new Error(r.blad);
  return (akcja, dane) => s.wywolaj({ akcja, sesja: r.wynik.sesja, dane, google: google ? 'dev:' + email : undefined });
}
