// Odbiór protokołu ECODAN na atrapach: odczyt, kontrola, dopasowanie do instalacji z portalu,
// PDF na Dysk, rejestr, „Nazwisko – data” w tabeli inwestycji. Wszystkie dane są FIKCYJNE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { przygotuj, zaloguj, pdf, pole, odczytEcodan, ARKUSZ } from './pomocnicze.js';

function ok(r) { assert.equal(r.ok, true, r.blad); return r.wynik; }

async function konfiguracja(admin) {
  const inst = ok(await admin('instalatorzy.zapisz', { imie: 'Jan', nazwisko: 'Monter', firma: 'Serwis Testowy' }));
  const str = ok(await admin('inwestycje.struktura', { url: ARKUSZ, karta: 'pompy ciepła' }));
  const inw = ok(await admin('inwestycje.zapisz', {
    nazwa: 'Testowo', gminy: 'Testowo', arkuszUrl: ARKUSZ, karta: 'pompy ciepła',
    wierszNaglowka: str.wierszNaglowka, pierwszyWiersz: str.pierwszyWiersz, ...str.propozycja
  }));
  ok(await admin('portal.odswiez'));
  return { inst, inw };
}

test('analiza poprawnego protokołu: instalacja z portalu po numerach seryjnych, bez błędów, propozycje', async () => {
  const s = await przygotuj();
  const { inst, inw } = await konfiguracja(s.admin);
  const plik = pdf('ecodan-polna-5');
  s.dodajOdczyt(plik, odczytEcodan());
  const a = ok(await s.admin('protokol.analizuj', { nazwaPliku: 'Polna 5.pdf', pdfBase64: plik.toString('base64') }));
  assert.equal(a.wybranyId, 'P101');
  const k = a.kandydaci.find((x) => x.id === 'P101');
  assert.equal(k.ocena.zgodnosc.snZewn, 'tak');
  assert.equal(k.ocena.zgodnosc.adres, 'tak');
  assert.deepEqual(a.problemyDokumentu.filter((p) => p.poziom === 'blad'), []);
  assert.equal(a.propozycja.instalatorId, inst.id, 'z podpisu instalatora');
  assert.equal(a.propozycja.inwestycjaId, inw.id);
  assert.equal(a.propozycja.dataUruchomienia, '2026-10-14');
  assert.deepEqual(a.dane.jednostkiZewn, [{ model: 'PUZ-SHWM100YAA.TR', sn: 'Z101TR' }]);
  assert.equal(s.wywolaniaClaude[0].model, 'claude-haiku-5-5');
  ok(await s.admin('protokol.analizuj', { nazwaPliku: 'Polna 5.pdf', pdfBase64: plik.toString('base64') }));
  assert.equal(s.wywolaniaClaude.length, 1, 'ponowna analiza z pamięci – bez drugiego odczytu');
});

test('kontrola: brak strony, podpisu, zaznaczeń Tak/Nie i pomiarów = błędy z numerem strony', async () => {
  const s = await przygotuj();
  await konfiguracja(s.admin);
  const o = odczytEcodan({ podpis_uzytkownika: { stan: 'brak', strona: 15 }, klient: pole(null, 'puste', 13) });
  o.strony = o.strony.filter((x) => x.rodzaj !== 'ecodan_2');
  o.odpowiedzi = o.odpowiedzi.map((x) => (x.id === 'm_proba' ? { ...x, odpowiedz: 'brak' } : x.id === 'm_karta_sd' ? { ...x, odpowiedz: 'nie' } : x));
  o.wartosci = o.wartosci.filter((x) => !/^co_/.test(x.id));
  const plik = pdf('ecodan-braki');
  s.dodajOdczyt(plik, o);
  const a = ok(await s.admin('protokol.analizuj', { nazwaPliku: 'Polna 5.pdf', pdfBase64: plik.toString('base64') }));
  const bledy = a.problemyDokumentu.filter((p) => p.poziom === 'blad').map((p) => p.tekst).join('\n');
  assert.match(bledy, /Brak strony protokołu ECODAN: str\. 2/);
  assert.match(bledy, /podpis użytkownika końcowego/);
  assert.match(bledy, /imię i nazwisko klienta/);
  assert.match(bledy, /Nie zaznaczono Tak \/ Nie: Wykonano próbę ciśnieniową/);
  assert.match(bledy, /Brak parametrów po uruchomieniu w trybie CO/);
  const sd = a.problemyDokumentu.find((p) => /kartę SD/.test(p.tekst));
  assert.equal(sd.poziom, 'ostrzezenie');
  assert.equal(sd.strona, 15);
  assert.equal(a.problemyDokumentu.find((p) => /podpis użytkownika/.test(p.tekst)).strona, 15);
});

test('plik bez formularza ECODAN jest odrzucany przez kontrolę', async () => {
  const s = await przygotuj();
  const plik = pdf('inny-dokument');   // bez odczytu wzorcowego – atrapa zwraca „inna” strona
  const a = ok(await s.admin('protokol.analizuj', { nazwaPliku: 'skan.pdf', pdfBase64: plik.toString('base64') }));
  assert.match(a.problemyDokumentu[0].tekst, /nie znaleziono formularza/);
});

test('odbiór dla instalacji z portalu: PDF na Dysk, rejestr, wpis w tabeli inwestycji (jedna komórka)', async () => {
  const s = await przygotuj();
  const { inst, inw } = await konfiguracja(s.admin);
  const plik = pdf('ecodan-polna-5');
  s.dodajOdczyt(plik, odczytEcodan());
  const a = ok(await s.admin('protokol.analizuj', { nazwaPliku: 'Polna 5.pdf', pdfBase64: plik.toString('base64') }));
  const przed = s.arkusz();
  const w = ok(await s.admin('protokol.zarejestruj', {
    pdfBase64: plik.toString('base64'), wpisId: a.wybranyId, inwestycjaId: inw.id, instalatorId: inst.id,
    dataOtrzymania: '2026-12-27', dataUruchomienia: '2026-10-14', klient: 'Jan Kowalski', problemy: a.problemyDokumentu
  }));
  assert.equal(w.rekord.id, 'P101');
  assert.equal(w.rekord.instalator, 'Monter');
  assert.equal(w.rekord.kompletnosc, 'kompletny');
  assert.equal(w.rekord.protokol, 'tak', 'odczyt zapisany na serwerze do rejestracji w portalu');
  assert.equal(w.rekord.nrGwarancji, '261201001', 'dane z portalu zostają');
  assert.equal(w.arkusz.status, 'zapisano');
  assert.equal(w.arkusz.tekst, 'Monter – 27.12.2026');
  assert.match(w.pdf.nazwa, /Polna 5 – protokół uruchomienia ECODAN\.pdf/);
  assert.deepEqual(s.google.plikiWFolderze(), ['Protokoły testowe/Testowo/Polna 5/Polna 5 – protokół uruchomienia ECODAN.pdf'], 'folder adresu z tabeli inwestycji');
  // zmieniona dokładnie jedna komórka
  const po = s.arkusz();
  const karta = (x) => x.karty.find((k) => k.nazwa === 'pompy ciepła').komorki;
  const roznice = [];
  karta(po).forEach((wiersz, i) => wiersz.forEach((v, j) => { if (JSON.stringify(v) !== JSON.stringify((karta(przed)[i] || [])[j])) roznice.push([i + 1, j + 1, v]); }));
  assert.deepEqual(roznice, [[8, 8, 'Monter – 27.12.2026']]);
  // ponowny odbiór tego samego pliku = duplikat
  const dupl = await s.admin('protokol.zarejestruj', { pdfBase64: plik.toString('base64'), wpisId: 'P101', instalatorId: inst.id, dataOtrzymania: '2026-12-27' });
  assert.equal(dupl.kod, 'duplikat');
  // synchronizacja z portalem nie kasuje odbioru
  ok(await s.admin('portal.odswiez'));
  const wpis = ok(await s.admin('rejestr')).wpisy.find((x) => x.id === 'P101');
  assert.equal(wpis.plikNazwa, w.pdf.nazwa);
  assert.equal(wpis.arkuszStatus, 'zapisano');
  assert.equal(ok(await s.admin('protokol.pobierz', { id: 'P101' })).pdfBase64, plik.toString('base64'));
});

test('nowa instalacja (jeszcze nie w portalu): wpis „do rejestracji” z danymi z protokołu', async () => {
  const s = await przygotuj();
  const { inst, inw } = await konfiguracja(s.admin);
  const plik = pdf('ecodan-nowa');
  s.dodajOdczyt(plik, odczytEcodan({
    ulica_nr: pole('Dolna Wieś 12', 'pewne', 13), klient: pole('Anna Nowak', 'pewne', 13),
    jednostki_zewnetrzne: [{ model: pole('PUZ-SHWM80YAA', 'pewne', 13), numer_seryjny: pole('NOWY0001', 'pewne', 13) }],
    jednostki_wewnetrzne: [{ model: pole('ERST20F-YM9E.UK', 'pewne', 13), numer_seryjny: pole('NOWY0002', 'pewne', 13) }]
  }));
  const a = ok(await s.admin('protokol.analizuj', { nazwaPliku: 'Dolna Wieś 12.pdf', pdfBase64: plik.toString('base64') }));
  assert.equal(a.wybranyId, null);
  assert.equal(a.kandydaci.some((k) => k.ocena.zgodnosc.snZewn === 'tak'), false);
  assert.equal(a.propozycja.nowa.ulicaNr, 'Dolna Wieś 12');
  const w = ok(await s.admin('protokol.zarejestruj', {
    pdfBase64: plik.toString('base64'), nowa: a.propozycja.nowa, inwestycjaId: inw.id, instalatorId: inst.id,
    dataOtrzymania: '2026-12-27', klient: 'Anna Nowak', problemy: a.problemyDokumentu
  }));
  assert.match(w.rekord.id, /^L/);
  assert.equal(w.rekord.etap, 'otrzymany');
  assert.equal(w.rekord.portalId, '');
  assert.equal(w.rekord.snZewn, 'NOWY0001');
  assert.equal(w.rekord.miasto, 'Testowo');
  assert.equal(w.arkusz.status, 'zapisano');
  assert.equal(w.arkusz.adres, 'Dolna Wieś 12');
  // synchronizacja nie dubluje i nie kasuje lokalnego wpisu
  ok(await s.admin('portal.odswiez'));
  const wpisy = ok(await s.admin('rejestr')).wpisy;
  assert.equal(wpisy.filter((x) => /^L/.test(x.id)).length, 1);
  assert.equal(wpisy.length, 6);
});

test('bez tokenu Google odbiór nie rusza (prośba o ponowne logowanie), nic nie zapisane', async () => {
  const s = await przygotuj();
  const { inst, inw } = await konfiguracja(s.admin);
  const bezGoogle = await zaloguj(s, 'admin@firma.test', { google: false });
  const plik = pdf('ecodan-polna-5');
  s.dodajOdczyt(plik, odczytEcodan());
  const r = await bezGoogle('protokol.zarejestruj', { pdfBase64: plik.toString('base64'), wpisId: 'P101', inwestycjaId: inw.id, instalatorId: inst.id, dataOtrzymania: '2026-12-27' });
  assert.equal(r.kod, 'google_token');
  assert.equal(ok(await s.admin('rejestr')).wpisy.find((x) => x.id === 'P101').plikId, '');
});
