// Etap 3: rejestracja instalacji w portalu my Mitsubishi – na atrapie portalu (zapisy tylko w pamięci).
// Wszystkie dane są FIKCYJNE (repozytorium jest publiczne).
import test from 'node:test';
import assert from 'node:assert/strict';
import { przygotuj, pdf, pole, odczytEcodan, ARKUSZ } from './pomocnicze.js';

function ok(r) { assert.equal(r.ok, true, r.blad); return r.wynik; }

/** Nowa instalacja (nie ma jej w portalu) odebrana z protokołu – gotowa do rejestracji. */
async function nowaInstalacja(opcje = {}) {
  const s = await przygotuj(opcje);
  const inst = ok(await s.admin('instalatorzy.zapisz', { imie: 'Jan', nazwisko: 'Monter' }));
  const str = ok(await s.admin('inwestycje.struktura', { url: ARKUSZ, karta: 'pompy ciepła' }));
  const inw = ok(await s.admin('inwestycje.zapisz', { nazwa: 'Testowo', gminy: 'Testowo', arkuszUrl: ARKUSZ, karta: 'pompy ciepła', wierszNaglowka: str.wierszNaglowka, pierwszyWiersz: str.pierwszyWiersz, ...str.propozycja }));
  ok(await s.admin('portal.odswiez'));
  const plik = pdf('ecodan-nowa-' + Math.random());
  s.dodajOdczyt(plik, odczytEcodan({
    ulica_nr: pole('Dolna Wieś 12', 'pewne', 13), klient: pole('Anna Nowak', 'pewne', 13),
    jednostki_zewnetrzne: [{ model: pole('PUZ-SHWM80YAA', 'pewne', 13), numer_seryjny: pole('NOWY0001', 'pewne', 13) }],
    jednostki_wewnetrzne: [{ model: pole('ERST20F-YM9E.UK', 'pewne', 13), numer_seryjny: pole('NOWY0002', 'pewne', 13) }]
  }));
  const a = ok(await s.admin('protokol.analizuj', { nazwaPliku: 'Dolna Wieś 12.pdf', pdfBase64: plik.toString('base64') }));
  const w = ok(await s.admin('protokol.zarejestruj', { pdfBase64: plik.toString('base64'), nowa: a.propozycja.nowa, inwestycjaId: inw.id, instalatorId: inst.id, dataOtrzymania: '2026-12-27', dataUruchomienia: '2026-10-14', klient: 'Anna Nowak', problemy: [] }));
  return { s, wpis: w.rekord };
}

/** Dane formularza uzupełnione tak, jak zrobiłby to pracownik. */
function uzupelnij(f) {
  const opcja = (id, etykieta) => f.definicje.find((d) => d.id === id).opcje.find((o) => o.etykieta === etykieta).id;
  const odpowiedzi = Object.fromEntries(Object.entries(f.odpowiedzi).map(([k, v]) => [k, v.wartosc]));
  Object.assign(odpowiedzi, { 1221: opcja(1221, 'Tak'), 1224: opcja(1224, 'Odprowadzenie do gruntu'), 1226: '7', 1228: opcja(1228, 'Wykonano'), 1230: opcja(1230, 'Tak'), 1234: opcja(1234, 'Układ bezpośredni'), 1526: opcja(1526, 'Tak') });
  return { main: { ...f.main, purchaseDate: '2026-10-01' }, jednostki: f.jednostki, odpowiedzi };
}

test('formularz rejestracji: propozycje z protokołu i z rejestru, słowniki z portalu, nic nie zapisuje', async () => {
  const { s, wpis } = await nowaInstalacja();
  const f = ok(await s.admin('portal.formularz', { id: wpis.id }));
  assert.equal(f.main.projectName, 'Testowo Dolna Wieś 12');
  assert.equal(f.main.installationDate, '2026-10-14');
  assert.equal(f.main.purchaseDate, '', 'data zakupu nie jest na protokole – wpisuje pracownik');
  assert.equal(f.main.installerId, 501, 'instalator z aplikacji = instalator w portalu (po nazwisku)');
  assert.deepEqual(f.main.address, { street: 'Dolna Wieś', houseNumber: '12', flatNumber: '', postalCode: '99-999', city: 'Testowo', province: 'WIELKOPOLSKIE' });
  assert.deepEqual(f.jednostki.map((j) => [j.unitType, j.productDefinitionId, j.serialNumber]), [['OUTDOOR', 1757, 'NOWY0001'], ['INDOOR', 2076, 'NOWY0002']]);
  const etykieta = (id) => { const d = f.definicje.find((x) => x.id === id); const v = f.odpowiedzi[id]; return v && (d.opcje.find((o) => o.id === v.wartosc) || {}).etykieta || (v && v.wartosc); };
  assert.equal(etykieta(1222), 'Tak');
  assert.equal(f.odpowiedzi[1222].zrodlo, 'protokół');
  assert.equal(etykieta(1236), 'CO i CWU');
  assert.equal(f.odpowiedzi[1236].zrodlo, 'propozycja');
  assert.equal(etykieta(1237), 'Jedna strefa');
  assert.equal(etykieta(1239), 'Brak');
  assert.equal(etykieta(1252), 'Działa');
  assert.equal(f.odpowiedzi[1227].wartosc, '0', '0 kg czynnika = 0 g');
  assert.equal(f.odpowiedzi[1241].wartosc, '200');
  assert.equal(f.odpowiedzi[1250].wartosc, '20');
  assert.equal(f.odpowiedzi[1221], undefined, 'tego pytania nie ma na protokole – bez zgadywania');
  assert.equal(f.odpowiedzi[1230], undefined);
  assert.equal(s.portal.stan.zapisy.length, 0);
});

test('bez potwierdzenia albo z brakami nic nie trafia do portalu', async () => {
  const { s, wpis } = await nowaInstalacja();
  const f = ok(await s.admin('portal.formularz', { id: wpis.id }));
  const d = uzupelnij(f);
  assert.equal((await s.admin('portal.zarejestruj', { id: wpis.id, ...d })).kod, 'zle_dane', 'bez potwierdzenia');
  const brak = await s.admin('portal.zarejestruj', { id: wpis.id, potwierdzam: true, ...d, main: { ...d.main, purchaseDate: '' }, odpowiedzi: { ...d.odpowiedzi, 1230: '' } });
  assert.equal(brak.kod, 'zle_dane');
  assert.match(brak.blad, /data zakupu/);
  assert.match(brak.blad, /Potwierdzam prawidłowość działania urządzeń/);
  const zlyKod = await s.admin('portal.zarejestruj', { id: wpis.id, potwierdzam: true, ...d, main: { ...d.main, address: { ...d.main.address, postalCode: '99999' } } });
  assert.match(zlyKod.blad, /kod pocztowy/);
  assert.equal(s.portal.stan.zapisy.length, 0);
  assert.equal(ok(await s.admin('rejestr')).wpisy.find((x) => x.id === wpis.id).portalId, '');
});

test('pełna rejestracja: instalacja, jednostki, skan, lista kontrolna, zakończenie; bez dubli po synchronizacji', async () => {
  const { s, wpis } = await nowaInstalacja();
  const f = ok(await s.admin('portal.formularz', { id: wpis.id }));
  const r = ok(await s.admin('portal.zarejestruj', { id: wpis.id, potwierdzam: true, zakoncz: true, dolaczSkan: true, parametrSkanu: 1525, ...uzupelnij(f) }));
  assert.equal(r.ok, true);
  assert.equal(r.ostrzezenieSkanu, '');
  assert.deepEqual(s.portal.stan.zapisy.map((z) => z.krok), ['create', 'products', 'parameters', 'approve']);
  const utw = s.portal.stan.zapisy[0].z;
  assert.equal(utw.projectName, 'Testowo Dolna Wieś 12');
  assert.deepEqual(utw.iteration, { installationDate: '2026-10-14', installerId: 501, purchaseDate: '2026-10-01' });
  assert.equal(utw.installationCompanyId, 3000, 'firma z wzorcowej instalacji');
  assert.equal(s.portal.stan.zalaczniki.length, 1);
  assert.equal(s.portal.stan.zalaczniki[0].parameterDefinitionId, 1525);
  const param = s.portal.stan.zapisy[2];
  assert.equal(param.szkic, false);
  assert.equal(param.z.globalParametersChangeSet.find((x) => x.parameterDefinitionId === 1525).value, 'zalacznik-0.pdf');
  assert.equal(r.wpis.portalId, String(utw && s.portal.stan.zapisy[0].id));
  assert.equal(r.wpis.statusInstalacji, 'APPROVED');
  assert.equal(r.wpis.etap, 'zatwierdzona');
  assert.ok(r.wpis.nrGwarancji);
  // synchronizacja: instalacja z portalu łączy się z wpisem, nie powstaje drugi
  ok(await s.admin('portal.odswiez'));
  const wpisy = ok(await s.admin('rejestr')).wpisy;
  assert.equal(wpisy.filter((x) => x.portalId === r.portalId).length, 1);
  assert.equal(wpisy.find((x) => x.portalId === r.portalId).id, wpis.id);
  assert.equal(wpisy.find((x) => x.id === wpis.id).plikNazwa !== '', true, 'odbiór protokołu zostaje');
  // drugi raz – odmowa
  assert.equal((await s.admin('portal.zarejestruj', { id: wpis.id, potwierdzam: true, zakoncz: true, ...uzupelnij(f) })).kod, 'duplikat');
  const hist = ok(await s.admin('historia', { ile: 30 }));
  assert.ok(hist.some((x) => x.akcja === 'rejestracja w portalu: zakończona'));
});

test('szkic: lista kontrolna zapisana bez zakończenia – instalacja „W trakcie rejestracji”', async () => {
  const { s, wpis } = await nowaInstalacja();
  const f = ok(await s.admin('portal.formularz', { id: wpis.id }));
  const r = ok(await s.admin('portal.zarejestruj', { id: wpis.id, potwierdzam: true, zakoncz: false, ...uzupelnij(f) }));
  assert.deepEqual(s.portal.stan.zapisy.map((z) => z.krok), ['create', 'products', 'parameters']);
  assert.equal(s.portal.stan.zapisy[2].szkic, true);
  assert.equal(r.wpis.etap, 'w_rejestracji');
  // później: dokończenie szkicu z aplikacji – bez zakładania nowej instalacji i bez ponownego zapisu jednostek
  const r2 = ok(await s.admin('portal.zarejestruj', { id: wpis.id, potwierdzam: true, zakoncz: true, ...uzupelnij(f) }));
  assert.deepEqual(s.portal.stan.zapisy.map((z) => z.krok), ['create', 'products', 'parameters', 'parameters', 'approve']);
  assert.equal(r2.wpis.statusInstalacji, 'APPROVED');
});

test('błąd portalu w połowie: szkic zostaje powiązany, „Dokończ” kontynuuje bez zakładania drugiej instalacji', async () => {
  const { s, wpis } = await nowaInstalacja({ awaria: { krok: 'products', razy: 1 } });
  const f = ok(await s.admin('portal.formularz', { id: wpis.id }));
  const d = { id: wpis.id, potwierdzam: true, zakoncz: true, ...uzupelnij(f) };
  const blad = await s.admin('portal.zarejestruj', d);
  assert.equal(blad.ok, false);
  assert.match(blad.blad, /założona w portalu jako szkic/);
  const po = ok(await s.admin('rejestr')).wpisy.find((x) => x.id === wpis.id);
  assert.ok(po.portalId);
  assert.equal(po.rejestracjaPortal.krok, 'jednostki');
  const r = ok(await s.admin('portal.zarejestruj', d));
  assert.equal(r.wpis.statusInstalacji, 'APPROVED');
  assert.equal(s.portal.stan.zapisy.filter((z) => z.krok === 'create').length, 1, 'jedna instalacja w portalu');
});
