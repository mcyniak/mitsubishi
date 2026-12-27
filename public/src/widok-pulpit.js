// Pulpit: najważniejsze liczby, instalacje według inwestycji, gwarancje do pilnowania.
import { h, znaczek, dataPL, KOLORY_ETAPOW } from './ui.js';
import { S, wczytajRejestr, nazwaEtapu, inwestycja } from './stan.js';

export async function widok(el, { nawiguj }) {
  const wpisy = (await wczytajRejestr()).filter((w) => w.etap !== 'usunieta');
  const ile = (f) => wpisy.filter(f).length;
  const etap = (k) => (w) => w.etap === k;
  const kafelki = [
    { l: wpisy.length, t: 'Instalacje w rejestrze', k: '' },
    { l: ile(etap('zatwierdzona')), t: 'Zatwierdzone – gwarancja ważna', k: 'ok', f: 'zatwierdzona' },
    { l: ile(etap('w_rejestracji')), t: 'Niedokończona rejestracja w portalu', k: 'akcent', f: 'w_rejestracji' },
    { l: ile(etap('oczekuje_zatwierdzenia')), t: 'Czekają na zatwierdzenie', k: '', f: 'oczekuje_zatwierdzenia' },
    { l: ile(etap('brak_przegladow')), t: 'Brak ciągłości przeglądów', k: 'uwaga', f: 'brak_przegladow' }
  ];
  const kolumny = ['otrzymany', 'w_rejestracji', 'oczekuje_zatwierdzenia', 'zatwierdzona', 'brak_przegladow', 'gwarancja_zakonczona'];
  const KROTKO = { otrzymany: 'Do rejestracji', w_rejestracji: 'W rejestracji', oczekuje_zatwierdzenia: 'Czeka', zatwierdzona: 'Zatwierdzone', brak_przegladow: 'Brak przeglądów', gwarancja_zakonczona: 'Gwarancja zakończona' };
  const grupy = S.inwestycje.filter((i) => i.aktywna).map((i) => ({ i, w: wpisy.filter((w) => w.inwestycjaId === i.id) }));
  const bez = wpisy.filter((w) => !w.inwestycjaId);
  const niedokonczone = wpisy.filter((w) => w.etap === 'w_rejestracji').sort((a, b) => String(a.utworzonoWPortalu).localeCompare(String(b.utworzonoWPortalu)));

  const wiersz = (nazwa, opis, lista, cel) => h('tr', { class: 'klikalny', onclick: () => nawiguj('rejestr?inwestycja=' + cel) },
    h('td', {}, nazwa, h('div', { class: 'drugorzedny' }, opis)),
    h('td', { class: 'liczba' }, lista.length),
    kolumny.map((k) => { const n = lista.filter((x) => x.etap === k).length; return h('td', { class: 'liczba' }, n || '·'); }));

  el.append(
    h('div', { class: 'strona-naglowek' },
      h('div', {}, h('h2', {}, 'Pulpit'), h('p', {}, 'Instalacje pomp Mitsubishi Ecodan w portalu my Mitsubishi i stan ich gwarancji.'))),
    h('div', { class: 'kafelki' }, kafelki.map((k) =>
      h('button', { class: 'kafelek ' + k.k, onclick: () => nawiguj('rejestr' + (k.f ? '?etap=' + k.f : '')) },
        h('div', { class: 'liczba' }, k.l), h('div', { class: 'etykieta' }, k.t)))),
    h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, 'Inwestycje'), h('p', {}, 'Liczba instalacji na każdym etapie – kliknij wiersz, żeby zobaczyć listę.'))),
      h('div', { class: 'tabela-kontener' }, h('table', { class: 'tabela' },
        h('thead', {}, h('tr', {}, h('th', { style: { minWidth: '240px' } }, 'Inwestycja'), h('th', { class: 'liczba' }, 'Razem'), kolumny.map((k) => h('th', { class: 'liczba', title: nazwaEtapu(k) }, KROTKO[k])))),
        h('tbody', {},
          grupy.length || bez.length ? null : h('tr', {}, h('td', { colspan: 8, class: 'pusto' }, 'Rejestr jest pusty. Kliknij „Odśwież z portalu”.')),
          grupy.map(({ i, w }) => wiersz(h('strong', {}, i.nazwa), i.gminy.join(', '), w, i.id)),
          bez.length ? wiersz(h('em', {}, 'Bez przypisanej inwestycji'), 'Dodaj inwestycję z gminą tych instalacji', bez, 'brak') : null)))),
    h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, 'Niedokończone rejestracje'), h('p', {}, 'Instalacje „W trakcie rejestracji” w portalu – bez zatwierdzenia nie mają gwarancji.'))),
      niedokonczone.length ? h('div', { class: 'tabela-kontener' }, h('table', { class: 'tabela' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Projekt'), h('th', {}, 'Inwestycja'), h('th', {}, 'Montaż'), h('th', {}, 'Założona w portalu'), h('th', {}, 'Etap'))),
        h('tbody', {}, niedokonczone.map((w) => h('tr', { class: 'klikalny', onclick: () => nawiguj('rejestr?wpis=' + encodeURIComponent(w.id)) },
          h('td', {}, h('strong', {}, w.nazwaProjektu || w.adres || '–'), h('div', { class: 'drugorzedny' }, [w.adres, w.miasto].filter(Boolean).join(', '))),
          h('td', {}, (inwestycja(w.inwestycjaId) || {}).nazwa || '–'),
          h('td', { class: 'wasko' }, dataPL(w.dataMontazu) || '–'),
          h('td', { class: 'wasko' }, dataPL(w.utworzonoWPortalu) || '–'),
          h('td', {}, znaczek(nazwaEtapu(w.etap), KOLORY_ETAPOW[w.etap]))))))) : h('div', { class: 'pusto' }, 'Wszystkie instalacje mają zakończoną rejestrację.'))
  );
}
