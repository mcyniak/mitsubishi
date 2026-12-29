// Przepływ na atrapach: logowanie, dostęp, synchronizacja z portalem my Mitsubishi, rejestr, edycja, historia.
// Wszystkie dane są FIKCYJNE (repozytorium jest publiczne).
import test from 'node:test';
import assert from 'node:assert/strict';
import { przygotuj, zaloguj, instalacja, INSTALACJE, ARKUSZ, FOLDER } from './pomocnicze.js';

function ok(r) { assert.equal(r.ok, true, r.blad); return r.wynik; }

async function inwestycjaTestowo(admin) {
  const str = ok(await admin('inwestycje.struktura', { url: ARKUSZ, karta: 'pompy ciepła' }));
  return ok(await admin('inwestycje.zapisz', {
    nazwa: 'Testowo', gminy: 'Testowo', arkuszUrl: ARKUSZ, karta: 'pompy ciepła',
    wierszNaglowka: str.wierszNaglowka, pierwszyWiersz: str.pierwszyWiersz, ...str.propozycja
  }));
}

/** Jeden przebieg Cron Triggera (jak w Cloudflare: scheduled + waitUntil). */
async function przebiegCrona(s) {
  let p = null;
  await s.worker.scheduled({ cron: '23,53 * * * *' }, s.env, { waitUntil(x) { p = x; } });
  await p;
}

test('dostęp: konta firmowe bez dodawania, obce odrzucone; administracja i słowniki tylko dla admina; sekrety zaszyfrowane', async () => {
  const s = await przygotuj();
  const { wywolaj, admin, env } = s;
  assert.equal((await wywolaj({ akcja: 'rejestr' })).kod, 'sesja');
  for (const email of ['obcy@gmail.com', 'x@firma.test.obca.pl', 'x@inna-firma.test', 'x@sub.firma.test']) {
    const obcy = await wywolaj({ akcja: 'logowanie', dane: { googleToken: 'dev:' + email } });
    assert.equal(obcy.ok, false, email);
    assert.match(obcy.blad, /nie ma dostępu/);
  }
  const prac = await zaloguj(s, 'Pracownik@Firma.test');   // nikt go wcześniej nie dodał
  await zaloguj(s, 'pracownik@firma.test');
  const lista = ok(await admin('uzytkownicy.lista')).lista;
  assert.deepEqual(lista.map((x) => [x.email, x.rola, x.aktywny, x.firmowe]), [['pracownik@firma.test', 'pracownik', true, true]]);
  assert.equal((await prac('rejestr')).ok, true);
  assert.equal((await prac('ustawienia.pobierz')).kod, 'brak_dostepu');
  assert.equal((await prac('instalatorzy.zapisz', { nazwisko: 'Ktoś' })).kod, 'brak_dostepu', 'słowniki zmienia tylko administrator');
  assert.equal((await prac('inwestycje.zapisz', { nazwa: 'X', gminy: 'X' })).kod, 'brak_dostepu');
  const ust = ok(await admin('ustawienia.pobierz'));
  assert.equal(ust.MITSUBISHI_PASSWORD, '••••••', 'hasło nie wraca do przeglądarki');
  assert.equal(ust.MITSUBISHI_EMAIL, 'konto@firma.test');
  assert.equal(ust.FOLDER_ID, FOLDER);
  const wBazie = await env.DB.prepare('SELECT wartosc FROM ustawienia WHERE nazwa = ?').bind('MITSUBISHI_PASSWORD').first('wartosc');
  assert.match(wBazie, /^v1:/);
  assert.equal(wBazie.includes('atrapa'), false);
  ok(await admin('uzytkownicy.zapisz', { email: 'pracownik@firma.test', rola: 'pracownik', aktywny: false }));
  assert.equal((await prac('rejestr')).kod, 'brak_dostepu', 'wyłączenie konta działa od razu');
  const wylaczony = await wywolaj({ akcja: 'logowanie', dane: { googleToken: 'dev:pracownik@firma.test' } });
  assert.match(wylaczony.blad || '', /wyłączony/, 'ponowne logowanie nie przywraca wyłączonego konta');
  env.DOMENY_FIRMOWE = '';
  assert.equal((await wywolaj({ akcja: 'logowanie', dane: { googleToken: 'dev:nowy@firma.test' } })).ok, false, 'bez ustawionej domeny nikt nie wchodzi automatycznie');
});

test('źródła zapytań: strona na GitHub Pages tak, obca strona nie', async () => {
  const s = await przygotuj({ bezUstawien: true });
  assert.equal((await s.wywolaj({ akcja: 'stan' }, { Origin: 'https://obca-strona.example' })).kod, 'brak_dostepu');
  assert.equal((await s.wywolaj({ akcja: 'stan' }, { Origin: 'https://mcyniak.github.io' })).ok, true);
});

test('test połączenia z portalem: złe hasło = czytelny komunikat, dobre = liczba instalacji', async () => {
  const s = await przygotuj();
  ok(await s.admin('ustawienia.zapisz', { MITSUBISHI_PASSWORD: 'zle-haslo' }));
  const zle = await s.admin('ustawienia.testMitsubishi');
  assert.equal(zle.kod, 'mitsubishi_logowanie');
  assert.match(zle.blad, /odrzucił login lub hasło/);
  ok(await s.admin('ustawienia.zapisz', { MITSUBISHI_PASSWORD: 'atrapa' }));
  assert.equal(ok(await s.admin('ustawienia.testMitsubishi')).instalacji, INSTALACJE.length);
});

test('synchronizacja: wpisy z portalu, etapy, inwestycja po mieście albo nazwie projektu', async () => {
  const s = await przygotuj();
  const inw = await inwestycjaTestowo(s.admin);
  const w = ok(await s.admin('portal.odswiez'));
  assert.equal(w.instalacjiWPortalu, 5);
  assert.equal(w.nowe, 5);
  const wpisy = ok(await s.admin('rejestr')).wpisy;
  const po = Object.fromEntries(wpisy.map((x) => [x.portalId, x]));
  assert.equal(po['101'].etap, 'zatwierdzona');
  assert.equal(po['101'].nrGwarancji, '261201001');
  assert.equal(po['101'].adres, 'Polna 5');
  assert.equal(po['101'].modelZewn, 'PUZ-SHWM100YAA.TR');
  assert.equal(po['101'].snWewn, 'W101');
  assert.deepEqual(po['101'].jednostkiZewn, [{ model: 'PUZ-SHWM100YAA.TR', sn: 'Z101TR' }]);
  assert.equal(po['103'].etap, 'w_rejestracji');
  assert.equal(po['104'].etap, 'brak_przegladow');
  assert.equal(po['105'].etap, 'oczekuje_zatwierdzenia');
  assert.equal(po['101'].inwestycjaId, inw.id, 'miasto = gmina inwestycji');
  assert.equal(po['102'].inwestycjaId, inw.id, 'miejscowość inna, ale nazwa projektu zaczyna się od gminy');
  assert.equal(po['104'].inwestycjaId, '', 'inna gmina – bez inwestycji');
  const w2 = ok(await s.admin('portal.odswiez'));
  assert.equal(w2.nowe, 0);
  assert.equal(w2.zmienione, 0);
  // portal zatwierdził instalację 103 -> zmiana statusu w rejestrze i historii
  const p = s.portal.stan.instalacje.find((x) => x.id === 103);
  p.status = 'APPROVED'; p.warrantyStatus = 'VALID'; p.warrantyExpirationDate = '2031-10-10';
  const w3 = ok(await s.admin('portal.odswiez'));
  assert.equal(w3.zmianyStatusow.length, 1);
  assert.equal(ok(await s.admin('rejestr')).wpisy.find((x) => x.portalId === '103').etap, 'zatwierdzona');
  const hist = ok(await s.admin('historia', { ile: 20 }));
  assert.ok(hist.some((x) => x.akcja === 'synchronizacja' && /UNDER_REGISTRATION/.test(x.szczegoly)));
});

test('synchronizacja wielu stron (po 100) i ponowne logowanie, gdy token wygaśnie', async () => {
  const duzo = [];
  for (let i = 1; i <= 230; i++) duzo.push(instalacja({ id: 1000 + i, projekt: 'Testowo ' + i, miasto: 'Testowo', ulica: 'Długa', numer: String(i) }));
  const s = await przygotuj({ instalacje: duzo });
  assert.equal(ok(await s.admin('portal.odswiez')).instalacjiWPortalu, 230);
  assert.equal(s.dziennikPortalu.filter((x) => x === 'POST /installations/list').length, 3);
  // portal unieważnił token – aplikacja loguje się ponownie (raz) i kończy synchronizację
  s.portal.stan.tokeny.clear();
  const przed = s.dziennikPortalu.filter((x) => x === 'login').length;
  assert.equal(ok(await s.admin('portal.odswiez')).nowe, 0);
  assert.equal(s.dziennikPortalu.filter((x) => x === 'login').length, przed + 1);
});

test('cron: synchronizacja bez pracownika; błąd logowania trafia do historii', async () => {
  const s = await przygotuj();
  await przebiegCrona(s);
  assert.equal(ok(await s.admin('rejestr')).wpisy.length, 5);
  ok(await s.admin('ustawienia.zapisz', { MITSUBISHI_PASSWORD: 'zle-haslo' }));
  await przebiegCrona(s).catch(() => {});
  const hist = ok(await s.admin('historia', { ile: 10 }));
  assert.ok(hist.some((x) => x.kto === 'automat' && x.wynik === 'błąd' && /login lub hasło/.test(x.szczegoly)));
  assert.equal(JSON.stringify(hist).includes('zle-haslo'), false, 'hasło nie trafia do historii');
});

test('edycja wpisu: inwestycja, instalator, uwagi – z kontrolą wersji', async () => {
  const s = await przygotuj();
  ok(await s.admin('portal.odswiez'));
  const inst = ok(await s.admin('instalatorzy.zapisz', { imie: 'Jan', nazwisko: 'Monter' }));
  const w = ok(await s.admin('rejestr')).wpisy.find((x) => x.portalId === '104');
  const nowy = ok(await s.admin('wpis.edytuj', { id: w.id, wersja: w.wersja, zmiany: { instalatorId: inst.id, uwagi: 'zadzwonić do klienta' } }));
  assert.equal(nowy.instalator, 'Monter');
  assert.equal(nowy.uwagi, 'zadzwonić do klienta');
  const konflikt = await s.admin('wpis.edytuj', { id: w.id, wersja: w.wersja, zmiany: { uwagi: 'stara wersja' } });
  assert.equal(konflikt.kod, 'konflikt');
  // synchronizacja nie kasuje pól wpisanych w aplikacji
  ok(await s.admin('portal.odswiez'));
  assert.equal(ok(await s.admin('rejestr')).wpisy.find((x) => x.portalId === '104').uwagi, 'zadzwonić do klienta');
});
