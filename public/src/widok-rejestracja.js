// Rejestracja instalacji w portalu my Mitsubishi: dane podstawowe, jednostki, lista kontrolna, skan, zakończenie.
// Aplikacja proponuje odpowiedzi z protokołu; pracownik sprawdza każde pole i świadomie potwierdza wysyłkę.
import { api } from './api.js';
import { h, wyczysc, ikona, komunikat, znaczek, dataPL } from './ui.js';
import { S, zaktualizujWpis } from './stan.js';

const TYPY = { OUTDOOR: 'Jednostka zewnętrzna', INDOOR: 'Jednostka wewnętrzna' };

export async function widok(el, { nawiguj }) {
  const id = new URLSearchParams(location.hash.split('?')[1] || '').get('wpis');
  if (!id) { el.append(h('div', { class: 'uwaga-ramka' }, 'Wybierz instalację w rejestrze.')); return; }
  const f = await api('portal.formularz', { id });
  const w = f.wpis;
  const stan = {
    main: JSON.parse(JSON.stringify(f.main)),
    jednostki: f.jednostki.map((j) => ({ ...j })),
    odpowiedzi: Object.fromEntries(Object.entries(f.odpowiedzi).map(([k, v]) => [k, v.wartosc])),
    dolaczSkan: f.maPlik, parametrSkanu: domyslnePoleSkanu(f.definicje), zakoncz: true, potwierdzam: false
  };
  const dokonczenie = w.portalId && f.rejestracja && ((f.rejestracja.krok && f.rejestracja.krok !== 'gotowe') || (f.rejestracja.szkic && w.statusInstalacji === 'UNDER_REGISTRATION'));

  if (w.portalId && !dokonczenie) {
    el.append(naglowek(w), h('div', { class: 'wynik ok' }, 'Ta instalacja jest już w portalu Mitsubishi' + (w.nrGwarancji ? ' (nr gwarancji ' + w.nrGwarancji + ')' : '') + '.'),
      h('p', {}, h('a', { href: S.portal + 'installations/preview/' + encodeURIComponent(w.portalId), target: '_blank', rel: 'noopener' }, 'Otwórz w portalu ↗')));
    return;
  }

  const brakiEl = h('div');
  const wynik = h('div');
  const przycisk = h('button', { class: 'przycisk glowny', disabled: true, onclick: wyslij }, ikona('wyslij'), dokonczenie ? 'Dokończ rejestrację w portalu' : 'Zarejestruj w portalu Mitsubishi');

  el.append(...[
    naglowek(w),
    dokonczenie ? h('div', { class: 'wynik uwaga' }, f.rejestracja.krok === 'gotowe' ? 'Instalacja jest w portalu jako szkic („W trakcie rejestracji”). Sprawdź dane i zakończ rejestrację.' : `Rejestracja została przerwana na kroku „${f.rejestracja.krok}”` + (f.rejestracja.blad ? ': ' + f.rejestracja.blad : '') + '. Instalacja jest w portalu jako szkic – popraw dane i dokończ.') : null,
    h('div', { class: 'info-ramka' }, 'Dane w portalu Mitsubishi trudno potem zmienić (trzeba dzwonić do producenta) – sprawdź każde pole ze skanem protokołu. ',
      'Oznaczenia: ', znaczek('z protokołu', 'ok'), ' – odczytane wprost, ', znaczek('propozycja', 'uwaga'), ' – wniosek z protokołu, potwierdź, ', znaczek('do uzupełnienia', 'blad'), ' – brak na protokole.'),
    kartaDanych(), kartaJednostek(), kartaListy(), kartaWysylki()].filter(Boolean));
  odswiez();

  function naglowek(wp) {
    return h('div', { class: 'strona-naglowek' },
      h('div', {}, h('h2', {}, 'Rejestracja w portalu my Mitsubishi'),
        h('p', {}, (wp.nazwaProjektu || wp.adres) + (wp.klient ? ' · ' + wp.klient : '') + (wp.dataOtrzymania ? ' · protokół odebrany ' + dataPL(wp.dataOtrzymania) : ''))),
      h('div', { class: 'akcje' }, h('button', { class: 'przycisk duch', onclick: () => nawiguj('rejestr?wpis=' + encodeURIComponent(wp.id)) }, 'Wróć do rejestru')));
  }

  function wejscie(obiekt, klucz, atr = {}) {
    return h('input', { value: obiekt[klucz] == null ? '' : obiekt[klucz], ...atr, oninput: (e) => { obiekt[klucz] = e.target.value; odswiez(); } });
  }
  function pole(nazwa, el2, opis, wymagane) {
    return h('label', { class: 'pole' }, h('span', {}, nazwa, wymagane ? ' *' : ''), el2, opis ? h('small', {}, opis) : null);
  }

  function kartaDanych() {
    const m = stan.main, a = m.address;
    const inst = h('select', { onchange: (e) => { m.installerId = e.target.value ? Number(e.target.value) : null; odswiez(); } },
      h('option', { value: '' }, '– wybierz –'),
      f.instalatorzy.filter((i) => i.aktywny || i.installerId === m.installerId).map((i) => h('option', { value: i.installerId, selected: i.installerId === m.installerId }, i.imie + ' ' + i.nazwisko)));
    const woj = h('select', { onchange: (e) => { a.province = e.target.value; odswiez(); } },
      h('option', { value: '' }, '– wybierz –'), f.wojewodztwa.map((x) => h('option', { value: x, selected: x === a.province }, x.toLowerCase())));
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, '1. Podstawowe informacje'), h('p', {}, 'Firma instalacyjna: ' + (f.firma.nazwa || '–') + ' (jak w portalu).'))),
      h('div', { class: 'karta-tresc' }, h('div', { class: 'pola' },
        pole('Nazwa projektu', wejscie(m, 'projectName'), 'Jak w portalu: gmina + adres, np. „Testowo Polna 5”.', true),
        pole('Data zakupu', wejscie(m, 'purchaseDate', { type: 'date' }), 'Nie ma jej na protokole – wpisz z dokumentów zakupu / dostawy.', true),
        pole('Data montażu', wejscie(m, 'installationDate', { type: 'date' }), 'Propozycja: data wizyty z protokołu.', true),
        pole('Instalator (konto w portalu)', inst, null, true),
        pole('Ulica (albo nazwa miejscowości bez ulic)', wejscie(a, 'street'), null, true),
        pole('Nr budynku', wejscie(a, 'houseNumber'), null, true),
        pole('Nr lokalu', wejscie(a, 'flatNumber')),
        pole('Kod pocztowy', wejscie(a, 'postalCode', { placeholder: '00-000' }), null, true),
        pole('Miasto', wejscie(a, 'city'), null, true),
        pole('Województwo', woj, null, true),
        pole('E-mail użytkownika końcowego', wejscie(m, 'customerEmail', { type: 'email' }), 'Opcjonalnie – przypisze instalację do konta klienta w portalu.'))));
  }

  function kartaJednostek() {
    const lista = h('div', { class: 'kandydaci' });
    const rysuj = () => wyczysc(lista, stan.jednostki.map((j, i) => h('div', { class: 'wybor', style: { alignItems: 'flex-end', gap: '10px', flexWrap: 'wrap' } },
      pole(TYPY[j.unitType] + (j.model ? ' (protokół: ' + j.model + ')' : ''), h('select', { onchange: (e) => { j.productDefinitionId = e.target.value ? Number(e.target.value) : null; odswiez(); } },
        h('option', { value: '' }, '– model z katalogu portalu –'),
        f.katalog.filter((p) => p.unitType === j.unitType).map((p) => h('option', { value: p.id, selected: p.id === j.productDefinitionId }, p.name))), null, true),
      pole('Numer seryjny', h('input', { value: j.serialNumber || '', oninput: (e) => { j.serialNumber = e.target.value.trim().toUpperCase(); odswiez(); } }), null, true),
      h('button', { class: 'przycisk duch maly', onclick: () => { stan.jednostki.splice(i, 1); rysuj(); odswiez(); } }, 'Usuń'))));
    rysuj();
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, '2. Konfiguracja instalacji'), h('p', {}, 'Jednostki z numerami seryjnymi (z protokołu). Model musi być z katalogu portalu.'))),
      h('div', { class: 'karta-tresc' }, lista,
        h('div', { class: 'wiersz-akcji', style: { marginTop: '10px' } },
          ['OUTDOOR', 'INDOOR'].map((t) => h('button', { class: 'przycisk drugi maly', onclick: () => { stan.jednostki.push({ unitType: t, model: '', serialNumber: '', productDefinitionId: null }); rysuj(); odswiez(); } }, '+ ' + TYPY[t].toLowerCase())))));
  }

  function kartaListy() {
    const grupa = (typ, tytul) => {
      const defs = f.definicje.filter((d) => d.jednostka === typ && d.typ !== 'ATTACHMENT');
      return [h('h4', { style: { margin: '14px 0 8px' } }, tytul), h('div', { class: 'pola' }, defs.map((d) => {
        const zr = f.odpowiedzi[d.id];
        const znak = () => (zr && String(stan.odpowiedzi[d.id] || '') === String(zr.wartosc) ? znaczek(zr.zrodlo === 'protokół' ? 'z protokołu' : 'propozycja', zr.zrodlo === 'protokół' ? 'ok' : 'uwaga')
          : stan.odpowiedzi[d.id] ? null : d.wymagane ? znaczek('do uzupełnienia', 'blad') : null);
        const znaczekEl = h('span', {}, znak());
        const zmien = (v) => { stan.odpowiedzi[d.id] = v; wyczysc(znaczekEl, znak()); odswiez(); };
        const el2 = d.typ === 'SELECT'
          ? h('select', { onchange: (e) => zmien(e.target.value) }, h('option', { value: '' }, '– wybierz –'), d.opcje.map((o) => h('option', { value: o.id, selected: String(stan.odpowiedzi[d.id] || '') === o.id }, o.etykieta)))
          : h('input', { type: d.typ === 'NUMBER' ? 'text' : 'text', inputmode: d.typ === 'NUMBER' ? 'decimal' : null, value: stan.odpowiedzi[d.id] || '', oninput: (e) => zmien(e.target.value) });
        return h('label', { class: 'pole' + (d.typ === 'TEXT' ? ' szerokie' : '') }, h('span', {}, d.nazwa, d.wymagane ? ' *' : '', ' ', znaczekEl), el2, zr && zr.opis ? h('small', {}, zr.opis) : null);
      }))];
    };
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, '3. Parametry instalacji (lista kontrolna)'), h('p', {}, 'Pytania z portalu. Brakujące odpowiedzi uzupełnij ze skanu albo u instalatora.'))),
      h('div', { class: 'karta-tresc' }, grupa('OUTDOOR', 'Jednostki zewnętrzne'), grupa('INDOOR', 'Jednostki wewnętrzne')));
  }

  function kartaWysylki() {
    const polaSkanu = f.definicje.filter((d) => d.typ === 'ATTACHMENT');
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, '4. Wysyłka do portalu'))),
      h('div', { class: 'karta-tresc' },
        f.maPlik && polaSkanu.length ? h('div', { class: 'wiersz-akcji', style: { marginBottom: '10px' } },
          h('label', { class: 'potwierdzenie' }, h('input', { type: 'checkbox', checked: stan.dolaczSkan, onchange: (e) => { stan.dolaczSkan = e.target.checked; } }), 'Dołącz skan protokołu jako załącznik w polu:'),
          h('select', { onchange: (e) => { stan.parametrSkanu = Number(e.target.value); } }, polaSkanu.map((d) => h('option', { value: d.id, selected: d.id === stan.parametrSkanu }, d.nazwa)))) : null,
        h('div', { class: 'wiersz-akcji', style: { marginBottom: '10px' } },
          h('label', { class: 'potwierdzenie' }, h('input', { type: 'radio', name: 'tryb', checked: stan.zakoncz, onchange: () => { stan.zakoncz = true; odswiez(); } }), 'Zapisz i zakończ rejestrację (instalacja dostaje gwarancję)'),
          h('label', { class: 'potwierdzenie' }, h('input', { type: 'radio', name: 'tryb', checked: !stan.zakoncz, onchange: () => { stan.zakoncz = false; odswiez(); } }), 'Zapisz jako szkic („W trakcie rejestracji”)')),
        brakiEl,
        h('label', { class: 'potwierdzenie', style: { margin: '10px 0' } }, h('input', { type: 'checkbox', onchange: (e) => { stan.potwierdzam = e.target.checked; odswiez(); } }),
          'Sprawdziłem wszystkie dane ze skanem protokołu. Zarejestruj tę instalację w portalu my Mitsubishi.'),
        przycisk, wynik));
  }

  function braki() {
    const l = [];
    const m = stan.main, a = m.address;
    if (!String(m.projectName || '').trim()) l.push('nazwa projektu');
    if (!m.purchaseDate) l.push('data zakupu');
    if (!m.installationDate) l.push('data montażu');
    if (!m.installerId) l.push('instalator');
    if (!String(a.street || '').trim()) l.push('ulica');
    if (!String(a.houseNumber || '').trim()) l.push('nr budynku');
    if (!/^\d{2}-\d{3}$/.test(String(a.postalCode || '').trim())) l.push('kod pocztowy (00-000)');
    if (!String(a.city || '').trim()) l.push('miasto');
    if (!a.province) l.push('województwo');
    ['OUTDOOR', 'INDOOR'].forEach((t) => {
      const j = stan.jednostki.filter((x) => x.unitType === t);
      if (!j.length) l.push(TYPY[t].toLowerCase());
      j.forEach((x) => { if (!x.productDefinitionId) l.push(TYPY[t].toLowerCase() + ' – model'); if (!x.serialNumber) l.push(TYPY[t].toLowerCase() + ' – numer seryjny'); });
    });
    f.definicje.filter((d) => d.wymagane && d.typ !== 'ATTACHMENT' && !String(stan.odpowiedzi[d.id] || '').trim()).forEach((d) => l.push(d.nazwa));
    return l;
  }

  function odswiez() {
    const b = braki();
    wyczysc(brakiEl, b.length ? h('div', { class: 'wynik uwaga' }, 'Do uzupełnienia (' + b.length + '): ' + b.join('; ') + '.') : h('div', { class: 'wynik ok' }, 'Wszystkie wymagane pola są wypełnione.'));
    przycisk.disabled = b.length > 0 || !stan.potwierdzam;
  }

  async function wyslij() {
    przycisk.disabled = true;
    wyczysc(wynik, h('p', { class: 'drobny', style: { marginTop: '12px' } }, h('span', { class: 'krecek maly' }), ' Zapisuję w portalu Mitsubishi (dane, jednostki, lista kontrolna)…'));
    try {
      const r = await api('portal.zarejestruj', {
        id: w.id, potwierdzam: true, zakoncz: stan.zakoncz, dolaczSkan: stan.dolaczSkan, parametrSkanu: stan.parametrSkanu,
        main: stan.main, jednostki: stan.jednostki, odpowiedzi: stan.odpowiedzi
      });
      zaktualizujWpis(r.wpis);
      wyczysc(wynik, h('div', { style: { marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' } },
        h('div', { class: 'wynik ok' }, r.komunikat),
        r.ostrzezenieSkanu ? h('div', { class: 'wynik uwaga' }, r.ostrzezenieSkanu) : null,
        h('a', { href: S.portal + 'installations/preview/' + encodeURIComponent(r.portalId), target: '_blank', rel: 'noopener' }, 'Otwórz instalację w portalu ↗')));
      komunikat(r.komunikat, 'ok');
    } catch (e) {
      wyczysc(wynik, h('div', { class: 'wynik blad', style: { marginTop: '12px' } }, e.message));
      odswiez();
    }
  }
}

function domyslnePoleSkanu(definicje) {
  const zal = definicje.filter((d) => d.typ === 'ATTACHMENT');
  const ogolne = zal.find((d) => /og[oó]lne/i.test(d.nazwa));
  return (ogolne || zal[0] || {}).id || null;
}
