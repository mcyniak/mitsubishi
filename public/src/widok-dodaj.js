// Dodaj protokół: skan PDF -> odczyt i kontrola protokołu ECODAN -> instalacja z rejestru (portal) albo nowa -> odbiór.
// Rejestracja instalacji w portalu my Mitsubishi to osobny krok (etap 3) – ten ekran niczego nie wysyła do portalu.
import { api } from './api.js';
import { h, wyczysc, ikona, komunikat, blad, znaczek, dataPL, dzisISO, base64ZBufora, sha256, potwierdz, odmiana, zl, KOLORY_STATUSOW, KOLORY_GWARANCJI } from './ui.js';
import { S, nazwaStatusu, nazwaGwarancji, zaktualizujWpis } from './stan.js';
import { otworzPdf, pokazStrone } from './pdf.js';

const kolejka = [];          // zachowana między wejściami w sekcję (do odświeżenia strony)
let wybrana = null;
let trwaAnaliza = false;
const NOWA = '__nowa__';

const KONTROLA_RECZNA = [
  'W pliku są wszystkie 3 strony „Protokołu uruchomienia systemu ECODAN”.',
  'Wpisana data wizyty, imię i nazwisko klienta oraz adres instalacji.',
  'Wpisane modele i numery seryjne jednostki zewnętrznej i wewnętrznej.',
  'Wpisane pomiary przed uruchomieniem oraz parametry po 30 min pracy w trybie CO i CWU.',
  'Zaznaczone Tak / Nie przy pytaniach o układ grzewczy i montaż.',
  'Jest podpis osoby z firmy instalacyjnej i podpis użytkownika końcowego.'
];

export async function widok(el) {
  const wejscie = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, class: 'ukryty', onchange: (e) => { dodajPliki(e.target.files); e.target.value = ''; } });
  const strefa = h('div', {
    class: 'upuszczanie' + (kolejka.length ? ' kompaktowe' : ''), tabindex: 0, role: 'button',
    onclick: () => wejscie.click(), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') wejscie.click(); },
    ondragover: (e) => { e.preventDefault(); strefa.classList.add('nad'); }, ondragleave: () => strefa.classList.remove('nad'),
    ondrop: (e) => { e.preventDefault(); strefa.classList.remove('nad'); dodajPliki(e.dataTransfer.files); }
  }, ikona('dodaj'), h('strong', {}, 'Przeciągnij tutaj skany protokołów (PDF)'), h('span', { class: 'opis-strefy' }, 'albo kliknij, żeby wybrać z komputera. Każdy plik = jeden adres (może zawierać też inne protokoły).'), wejscie);

  const lista = h('ul', { class: 'lista-plikow' });
  const szczegoly = h('div', { class: 'szczegoly-protokolu' });
  const uklad = h('div', { class: 'kolejka' }, h('div', { class: 'karta' }, lista), szczegoly);

  el.append(
    h('div', { class: 'strona-naglowek' }, h('div', {}, h('h2', {}, 'Dodaj protokół'),
      h('p', {}, 'Aplikacja odczyta „Protokół uruchomienia systemu ECODAN”, sprawdzi kompletność i znajdzie instalację w rejestrze. Ty sprawdzasz dane, wskazujesz instalatora i datę odbioru.'))),
    strefa, uklad);

  function rysujListe() {
    strefa.classList.toggle('kompaktowe', kolejka.length > 0);
    uklad.classList.toggle('ukryty', kolejka.length === 0);
    wyczysc(lista, kolejka.map((p) => h('li', { class: p === wybrana ? 'wybrany' : '', onclick: () => { wybrana = p; rysujListe(); rysujSzczegoly(); } },
      h('div', { class: 'opis' }, h('span', { class: 'nazwa', title: p.nazwa }, p.nazwa), opisStanu(p)))));
  }

  function opisStanu(p) {
    const m = {
      czeka: ['', 'W kolejce'], czyta: ['pracuje', 'Odczytuję i sprawdzam…'], blad: ['blad', 'Błąd: ' + (p.blad || '')],
      gotowe: p.zarejestrowano ? ['ok', 'Odbiór zarejestrowany'] :
        (liczBledy(p) ? ['blad', odmiana(liczBledy(p), 'problem', 'problemy', 'problemów') + ' do wyjaśnienia'] : ['uwaga', 'Gotowy do sprawdzenia'])
    }[p.stan];
    return h('span', { class: 'stan ' + m[0] }, h('span', { class: 'kropka' }), m[1]);
  }

  async function dodajPliki(pliki) {
    for (const f of Array.from(pliki)) {
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { komunikat(`„${f.name}” to nie jest PDF – pomijam.`, 'blad'); continue; }
      if (f.size > 25 * 1024 * 1024) { komunikat(`„${f.name}” jest większy niż 25 MB – zeskanuj w niższej rozdzielczości.`, 'blad'); continue; }
      const bufor = await f.arrayBuffer();
      const hash = await sha256(bufor);
      if (kolejka.some((p) => p.hash === hash)) { komunikat(`„${f.name}” jest już na liście.`); continue; }
      const p = { nazwa: f.name, bufor, hash, stan: 'czeka', miniatury: [], formularz: {} };
      kolejka.push(p);
      if (!wybrana) wybrana = p;
      otworzPdf(bufor).then(async (pdf) => {
        p.pdf = pdf;
        for (let i = 1; i <= pdf.strony; i++) p.miniatury.push(await pdf.renderuj(i, 240));
        if (p === wybrana) rysujSzczegoly();
      }).catch(() => { p.bladPodgladu = 'Nie da się wyświetlić podglądu pliku.'; });
    }
    rysujListe(); rysujSzczegoly();
    przetwarzajKolejke();
  }

  async function przetwarzajKolejke() {
    if (trwaAnaliza) return;
    trwaAnaliza = true;
    try {
      let p;
      while ((p = kolejka.find((x) => x.stan === 'czeka'))) await analizuj(p, {});
    } finally { trwaAnaliza = false; }
  }

  async function analizuj(p, opcje) {
    p.stan = 'czyta'; rysujListe(); if (p === wybrana) rysujSzczegoly();
    try {
      const a = await api('protokol.analizuj', { nazwaPliku: p.nazwa, pdfBase64: base64ZBufora(p.bufor), ...opcje });
      p.analiza = a;
      p.wybranyId = a.wybranyId || (p.wybranyId && (p.wybranyId === NOWA || a.kandydaci.some((k) => k.id === p.wybranyId)) ? p.wybranyId : null);
      if (!p.wybranyId && !a.kandydaci.length) p.wybranyId = NOWA;
      const d = a.dane || {}, pr = a.propozycja || {};
      const k = kandydat(p);
      p.formularz = {
        inwestycjaId: pr.inwestycjaId || p.formularz.inwestycjaId || '',
        instalatorId: pr.instalatorId || p.formularz.instalatorId || '',
        dataOtrzymania: p.formularz.dataOtrzymania || pr.dataOtrzymania || dzisISO(),
        dataUruchomienia: pr.dataUruchomienia || p.formularz.dataUruchomienia || '',
        klient: d.klient || (k && k.klient) || '',
        uwagi: p.formularz.uwagi || '',
        nowa: Object.assign({}, pr.nowa || {}, p.formularz.nowa || {}),
        kontrola: p.formularz.kontrola || KONTROLA_RECZNA.map(() => false)
      };
      p.stan = 'gotowe';
    } catch (e) {
      p.stan = 'blad'; p.blad = e.message;
    }
    rysujListe(); if (p === wybrana) rysujSzczegoly();
  }

  const kandydat = (p) => (p.analiza && p.wybranyId !== NOWA && p.analiza.kandydaci.find((k) => k.id === p.wybranyId)) || null;
  function problemy(p) {
    if (!p.analiza) return [];
    const lista = p.analiza.problemyDokumentu.slice();
    if (!p.analiza.odczyt) {
      const kontrola = p.formularz.kontrola || [];
      KONTROLA_RECZNA.forEach((t, i) => { if (!kontrola[i]) lista.push({ poziom: 'blad', tekst: 'Kontrola ręczna – nie potwierdzono: ' + t }); });
    }
    if (!p.wybranyId) lista.push({ poziom: 'blad', tekst: 'Nie wybrano instalacji (z rejestru albo „nowa instalacja”).' });
    return lista;
  }
  const liczBledy = (p) => problemy(p).filter((x) => x.poziom === 'blad').length;

  /* ---------- szczegóły wybranego pliku ---------- */
  function rysujSzczegoly() {
    const p = wybrana;
    if (!p) return wyczysc(szczegoly);
    if (p.stan === 'czeka' || p.stan === 'czyta') {
      return wyczysc(szczegoly, h('div', { class: 'karta' }, h('div', { class: 'pusto' }, h('div', { class: 'krecek' }),
        h('p', {}, p.stan === 'czeka' ? 'Plik czeka w kolejce…' : 'Odczytuję skan i szukam instalacji w rejestrze… (zwykle 20–60 sekund)')), miniatury(p)));
    }
    if (p.stan === 'blad') {
      return wyczysc(szczegoly, h('div', { class: 'karta' }, h('div', { class: 'karta-tresc' },
        h('div', { class: 'wynik blad' }, p.blad),
        h('div', { class: 'wiersz-akcji', style: { marginTop: '12px' } },
          h('button', { class: 'przycisk drugi', onclick: () => analizuj(p, {}) }, 'Spróbuj ponownie'),
          h('button', { class: 'przycisk duch', onclick: () => usun(p) }, 'Usuń z listy')))));
    }
    const a = p.analiza, k = kandydat(p), lista = problemy(p);
    const bledy = lista.filter((x) => x.poziom === 'blad'), sprawdz = lista.filter((x) => x.poziom === 'sprawdz');
    wyczysc(szczegoly,
      podsumowanie(p, bledy, sprawdz),
      miniatury(p),
      kartaInstalacji(p, a),
      kartaProblemow(p, lista),
      a.odczyt ? kartaDanych(p, a, k) : null,
      kartaOdbioru(p, a, k, bledy),
      p.zarejestrowano && !p.zarejestrowano.rekord.portalId ? h('div', { class: 'karta' }, h('div', { class: 'karta-tresc wiersz-akcji' },
        h('span', { style: { flex: 1 } }, 'Tej instalacji nie ma jeszcze w portalu my Mitsubishi. Zarejestruj ją: aplikacja uzupełni dane, jednostki i listę kontrolną z protokołu.'),
        h('button', { class: 'przycisk glowny', onclick: () => { location.hash = '#/rejestracja?wpis=' + encodeURIComponent(p.zarejestrowano.rekord.id); } }, ikona('wyslij'), 'Zarejestruj w portalu'))) : null);
  }

  function podsumowanie(p, bledy, sprawdz) {
    const a = p.analiza;
    const oi = a.odczytInfo || {};
    const zrodlo = a.odczyt ? `Odczyt skanu: ${oi.model || ''}${oi.kosztUSD != null ? ' · koszt ok. ' + zl(Math.max(0.01, oi.kosztUSD * 4)) : ''}` :
      (oi.blad ? 'Odczyt skanu nie powiódł się: ' + oi.blad : 'Odczyt skanu wyłączony – kontrola ręczna.');
    const klasa = bledy.length ? 'blad' : sprawdz.length ? 'uwaga' : 'ok';
    const tytul = bledy.length ? odmiana(bledy.length, 'problem wymaga', 'problemy wymagają', 'problemów wymaga') + ' uwagi' :
      sprawdz.length ? `Do sprawdzenia: ${sprawdz.length}` : 'Protokół wygląda na kompletny';
    return h('div', { class: 'podsumowanie-kontroli ' + klasa }, ikona(bledy.length ? 'blad' : sprawdz.length ? 'uwaga' : 'ok'),
      h('div', { style: { flex: 1 } }, tytul, h('small', {}, p.nazwa + ' · ' + zrodlo)),
      h('div', { class: 'wiersz-akcji' },
        a.odczyt || (a.odczytInfo && !a.odczytInfo.wylaczony) ? h('button', { class: 'przycisk drugi maly', title: 'Ponowny odczyt dokładniejszym (droższym) modelem', onclick: () => analizuj(p, { dokladnie: true }) }, 'Przeczytaj dokładniej') : null,
        h('button', { class: 'przycisk duch maly', onclick: () => usun(p) }, 'Usuń z listy')));
  }

  function miniatury(p) {
    if (p.bladPodgladu) return h('p', { class: 'drobny' }, p.bladPodgladu);
    if (!p.miniatury.length) return h('p', { class: 'drobny' }, 'Przygotowuję podgląd stron…');
    const strony = new Set(problemy(p).map((x) => x.strona).filter(Boolean));
    const ecodan = new Set(((p.analiza && p.analiza.odczyt && p.analiza.odczyt.strony) || []).filter((s) => /^ecodan/.test(s.rodzaj)).map((s) => s.numer));
    return h('div', { class: 'miniatury' }, p.miniatury.map((src, i) => h('button', {
      class: 'miniatura' + (strony.has(i + 1) ? ' ma-problem' : ''), onclick: () => p.pdf && pokazStrone(p.pdf, i + 1, p.nazwa), title: 'Powiększ stronę ' + (i + 1)
    }, h('img', { src, alt: 'Strona ' + (i + 1) }), 'Strona ' + (i + 1) + (ecodan.has(i + 1) ? ' · ECODAN' : ''))));
  }

  function kartaInstalacji(p, a) {
    const f = p.formularz;
    const n = f.nowa;
    const wejscieNowej = (nazwa, klucz, szer) => h('label', { class: 'pole' + (szer ? ' szerokie' : '') }, h('span', {}, nazwa), h('input', { value: n[klucz] || '', oninput: (e) => { n[klucz] = e.target.value; } }));
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, 'Instalacja'),
        h('p', {}, p.wybranyId === NOWA ? 'Nowa instalacja – nie ma jej jeszcze w portalu; po odbiorze trafi do rejestracji.' : kandydat(p) ? 'Instalacja z rejestru – sprawdź, czy to ten adres i te urządzenia.' : (a.powodBrakuWyboru || 'Wybierz instalację.')))),
      h('div', { class: 'karta-tresc' },
        h('div', { class: 'kandydaci' },
          a.kandydaci.map((x) => h('label', { class: 'wybor' + (x.id === p.wybranyId ? ' zaznaczony' : '') },
            h('input', { type: 'radio', name: 'instalacja-' + p.hash, checked: x.id === p.wybranyId, onchange: () => { p.wybranyId = x.id; if (x.inwestycjaId) f.inwestycjaId = x.inwestycjaId; rysujSzczegoly(); rysujListe(); } }),
            h('div', { class: 'kandydat-opis' },
              h('div', { class: 'glowny-tekst' }, x.nazwaProjektu || x.adres, ' ',
                x.portalId ? znaczek(nazwaStatusu(x.statusInstalacji), KOLORY_STATUSOW[x.statusInstalacji]) : znaczek('poza portalem', 'info'),
                x.statusGwarancji ? znaczek(nazwaGwarancji(x.statusGwarancji), KOLORY_GWARANCJI[x.statusGwarancji]) : null),
              h('div', { class: 'drugorzedny' }, [x.nrGwarancji && 'gwarancja ' + x.nrGwarancji, [x.adres, x.miasto].filter(Boolean).join(', '), x.klient, x.modelZewn && x.modelZewn + ' (' + x.snZewn + ')'].filter(Boolean).join(' · ')),
              h('div', { class: 'zgodnosci' },
                zg('nr jedn. zewn.', x.ocena.zgodnosc.snZewn), zg('nr jedn. wewn.', x.ocena.zgodnosc.snWewn), zg('adres', x.ocena.zgodnosc.adres), zg('klient', x.ocena.zgodnosc.klient),
                x.odbior ? znaczek('protokół odebrany ' + dataPL(x.odbior.dataOtrzymania), 'info') : null)))),
          h('label', { class: 'wybor' + (p.wybranyId === NOWA ? ' zaznaczony' : '') },
            h('input', { type: 'radio', name: 'instalacja-' + p.hash, checked: p.wybranyId === NOWA, onchange: () => { p.wybranyId = NOWA; rysujSzczegoly(); rysujListe(); } }),
            h('div', { class: 'kandydat-opis' }, h('div', { class: 'glowny-tekst' }, 'Nowa instalacja (nie ma jej w portalu)'),
              h('div', { class: 'drugorzedny' }, 'Dane z protokołu – popraw, jeśli odczyt się pomylił.')))),
        p.wybranyId === NOWA ? h('div', { class: 'pola', style: { marginTop: '12px' } },
          wejscieNowej('Ulica / miejscowość i numer', 'ulicaNr'), wejscieNowej('Miejscowość (poczta)', 'miejscowosc'), wejscieNowej('Kod pocztowy', 'kodPocztowy')) : null));
  }

  function zg(nazwa, w) {
    if (!w || w === 'brak') return null;
    const m = { tak: ['ok', '✓ '], prawie: ['uwaga', '≈ '], czesciowo: ['uwaga', '≈ '], nie: ['blad', '✗ '] }[w] || ['', ''];
    return znaczek(m[1] + nazwa, m[0]);
  }

  function kartaProblemow(p, lista) {
    const kolejnosc = { blad: 0, sprawdz: 1, ostrzezenie: 2 };
    const posort = lista.slice().sort((x, y) => kolejnosc[x.poziom] - kolejnosc[y.poziom]);
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, 'Kontrola protokołu'),
        h('p', {}, p.analiza.odczyt ? 'Wynik automatycznego odczytu skanu. Kliknij „Strona”, żeby zobaczyć miejsce na skanie.' : 'Odczyt automatyczny niedostępny – potwierdź poniżej kontrolę ręczną.'))),
      h('div', { class: 'karta-tresc' },
        posort.length ? h('div', { class: 'problemy' }, posort.map((x) => h('div', { class: 'problem ' + x.poziom },
          ikona(x.poziom === 'blad' ? 'blad' : x.poziom === 'sprawdz' ? 'uwaga' : 'info'),
          h('span', { class: 'tekst' }, x.tekst),
          x.strona && p.pdf ? h('button', { onclick: () => pokazStrone(p.pdf, x.strona, p.nazwa) }, 'Strona ' + x.strona) : null)))
          : h('div', { class: 'wynik ok' }, 'Nie znaleziono braków.'),
        p.analiza.odczyt ? null : h('div', { style: { marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' } },
          h('div', { class: 'info-ramka' }, 'Kontrola ręczna: obejrzyj strony protokołu (miniatury powyżej) i zaznacz to, co sprawdziłeś. To Twoja ocena – aplikacja nie odczytała skanu.'),
          KONTROLA_RECZNA.map((t, i) => h('label', { class: 'potwierdzenie' },
            h('input', { type: 'checkbox', checked: !!p.formularz.kontrola[i], onchange: (e) => { p.formularz.kontrola[i] = e.target.checked; rysujSzczegoly(); rysujListe(); } }), t)))));
  }

  function kartaDanych(p, a, k) {
    const d = a.dane || {};
    const j = (l) => (l || []).length ? l.map((x) => x.model + (x.sn ? ' (nr ' + x.sn + ')' : '')).join('; ') : '';
    const jRej = (model, sn) => (model ? model + (sn ? ' (nr ' + sn + ')' : '') : '');
    const wiersz = (nazwa, zProtokolu, zRejestru) => [h('div', { class: 'g' }, nazwa), h('div', {}, zProtokolu || '–'), h('div', {}, zRejestru || '–')];
    const nie = S.formularz ? S.formularz.pytania.filter((q) => d.odpowiedzi && d.odpowiedzi[q.id] === 'nie').map((q) => q.tekst) : [];
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('h3', {}, 'Protokół a rejestr')),
      h('div', { class: 'porownanie' },
        h('div', { class: 'g' }, ''), h('div', { class: 'g' }, 'Na protokole (odczyt)'), h('div', { class: 'g' }, k ? (k.portalId ? 'W portalu' : 'W rejestrze') : 'Nowa instalacja'),
        wiersz('Klient', d.klient, k && k.klient),
        wiersz('Adres', [d.ulicaNr, [d.kodPocztowy, d.miejscowosc].filter(Boolean).join(' ')].filter(Boolean).join(', '), k && [k.adres, k.miasto].filter(Boolean).join(', ')),
        wiersz('Jednostka zewnętrzna', j(d.jednostkiZewn), k && jRej(k.modelZewn, k.snZewn)),
        wiersz('Jednostka wewnętrzna', j(d.jednostkiWewn), k && jRej(k.modelWewn, k.snWewn)),
        wiersz('Data wizyty (uruchomienia)', d.dataWizytyTekst, ''),
        wiersz('Firma uruchamiająca', d.firmaUruchamiajaca, ''),
        wiersz('Podpis instalatora', d.podpisInstalatoraTekst || (d.podpisInstalatora === 'jest' ? 'jest (nieczytelny)' : ''), ''),
        wiersz('Zaznaczone „Nie”', nie.length ? nie.join('; ') : 'brak', '')));
  }

  function kartaOdbioru(p, a, k, bledy) {
    const f = p.formularz;
    const sprawdzPole = (nazwa) => problemy(p).some((x) => x.pole === nazwa && x.poziom !== 'ostrzezenie');
    const inst = h('select', { onchange: (e) => { f.instalatorId = e.target.value; } },
      h('option', { value: '' }, '– wybierz –'),
      S.instalatorzy.filter((i) => i.aktywny || i.id === f.instalatorId).map((i) => h('option', { value: i.id, selected: i.id === f.instalatorId }, `${i.nazwisko}${i.imie ? ' ' + i.imie : ''}${i.firma ? ' – ' + i.firma : ''}`)));
    const inw = h('select', { onchange: (e) => { f.inwestycjaId = e.target.value; } },
      h('option', { value: '' }, '– wybierz –'),
      S.inwestycje.filter((i) => i.aktywna).map((i) => h('option', { value: i.id, selected: i.id === f.inwestycjaId }, i.nazwa)));
    const wynik = h('div');
    const przycisk = h('button', { class: 'przycisk glowny', disabled: !p.wybranyId, onclick: () => zarejestruj(p, przycisk, wynik) }, ikona('ok'), p.zarejestrowano ? 'Zarejestruj ponownie (zastąp)' : 'Zarejestruj odbiór protokołu');
    if (p.zarejestrowano) pokazWynikRejestracji(p, wynik);
    return h('div', { class: 'karta' },
      h('div', { class: 'karta-tytul' }, h('div', {}, h('h3', {}, 'Odbiór protokołu'),
        h('p', {}, 'Zapisuje PDF na Dysku, wpis w rejestrze i „Nazwisko – data” w tabeli inwestycji. Nie wysyła niczego do portalu Mitsubishi.'))),
      h('div', { class: 'karta-tresc' },
        h('div', { class: 'pola' },
          h('label', { class: 'pole' + (f.instalatorId ? '' : ' do-sprawdzenia') }, h('span', {}, 'Instalator (kto uruchamiał)', a.propozycja.instalatorId ? h('span', { class: 'zrodlo' }, '· z protokołu') : null), inst),
          h('label', { class: 'pole' }, h('span', {}, 'Data otrzymania protokołu'), h('input', { type: 'date', value: f.dataOtrzymania, onchange: (e) => { f.dataOtrzymania = e.target.value; } })),
          h('label', { class: 'pole' + (sprawdzPole('dataUruchomienia') ? ' do-sprawdzenia' : '') }, h('span', {}, 'Data uruchomienia (data wizyty)'), h('input', { type: 'date', value: f.dataUruchomienia, onchange: (e) => { f.dataUruchomienia = e.target.value; } })),
          h('label', { class: 'pole' + (f.inwestycjaId ? '' : ' do-sprawdzenia') }, h('span', {}, 'Inwestycja'), inw),
          h('label', { class: 'pole' + (sprawdzPole('klient') ? ' do-sprawdzenia' : '') }, h('span', {}, 'Imię i nazwisko klienta'), h('input', { value: f.klient, onchange: (e) => { f.klient = e.target.value; } })),
          h('label', { class: 'pole szerokie' }, h('span', {}, 'Uwagi (wewnętrzne)'), h('input', { value: f.uwagi, onchange: (e) => { f.uwagi = e.target.value; } }))),
        h('div', { class: 'wiersz-akcji', style: { marginTop: '16px' } }, przycisk,
          bledy.length ? h('span', { class: 'drobny' }, 'Protokół z błędami zostanie zapisany z oznaczeniem „braki”.') : null),
        wynik));
  }

  async function zarejestruj(p, przycisk, wynik) {
    const f = p.formularz, k = kandydat(p);
    if (!f.instalatorId) return komunikat('Wskaż instalatora, który uruchamiał pompę.', 'blad');
    if (!f.dataOtrzymania) return komunikat('Podaj datę otrzymania protokołu.', 'blad');
    if (p.wybranyId === NOWA && !String(f.nowa.ulicaNr || '').trim()) return komunikat('Podaj adres nowej instalacji.', 'blad');
    if (!f.inwestycjaId && !(await potwierdz('Brak inwestycji', 'Nie wybrano inwestycji – odbiór nie zostanie zapisany w tabeli inwestycji. Kontynuować?', { tak: 'Zarejestruj bez tabeli' }))) return;
    przycisk.disabled = true;
    wyczysc(wynik, h('p', { class: 'drobny', style: { marginTop: '12px' } }, h('span', { class: 'krecek maly' }), ' Zapisuję…'));
    try {
      const w = await api('protokol.zarejestruj', {
        pdfBase64: base64ZBufora(p.bufor), wpisId: k ? k.id : undefined, nowa: p.wybranyId === NOWA ? f.nowa : undefined,
        inwestycjaId: f.inwestycjaId, instalatorId: f.instalatorId, dataOtrzymania: f.dataOtrzymania, dataUruchomienia: f.dataUruchomienia,
        klient: f.klient, uwagi: f.uwagi, problemy: problemy(p), sprawdzonoRecznie: !p.analiza.odczyt && f.kontrola.every(Boolean),
        zastapPoprzedni: !!(p.zarejestrowano || (k && k.odbior))
      });
      p.zarejestrowano = w;
      if (p.wybranyId === NOWA) p.wybranyId = w.rekord.id;
      zaktualizujWpis(w.rekord);
      komunikat('Odbiór protokołu zarejestrowany.', 'ok');
      rysujListe(); rysujSzczegoly();
    } catch (e) {
      wyczysc(wynik, h('div', { class: 'wynik blad', style: { marginTop: '12px' } }, e.message));
      przycisk.disabled = false;
    }
  }

  function pokazWynikRejestracji(p, el) {
    const w = p.zarejestrowano, ar = w.arkusz || {};
    const linki = h('div', { class: 'drobny', style: { marginTop: '8px' } }, 'PDF zapisany: ', w.pdf.url && /^https:/.test(w.pdf.url) ? h('a', { href: w.pdf.url, target: '_blank', rel: 'noopener' }, w.pdf.nazwa) : w.pdf.nazwa);
    let ark;
    if (ar.status === 'zapisano' || ar.status === 'bez_zmian') ark = h('div', { class: 'wynik ok' }, `Tabela inwestycji: wpisano „${ar.tekst}” w komórce ${ar.komorka} (${ar.adres} – ${ar.klient}).`);
    else if (ar.status === 'do_wyboru') ark = wyborWiersza(p, ar);
    else if (ar.status === 'zajete') ark = h('div', { class: 'wynik uwaga' }, 'Tabela inwestycji: nic nie zmieniono. ' + (ar.powod || ''));
    else ark = h('div', { class: 'wynik uwaga' }, 'Tabela inwestycji: ' + (ar.powod || 'nie zapisano.'));
    wyczysc(el, h('div', { style: { marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' } },
      h('div', { class: 'wynik ok' }, `Odbiór zarejestrowany: ${w.rekord.nazwaProjektu || w.rekord.adres} · ${w.rekord.instalator} · ${dataPL(w.rekord.dataOtrzymania)} · ${w.rekord.kompletnosc}`), ark, linki));
  }

  function wyborWiersza(p, ar) {
    const szukaj = h('input', { type: 'search', placeholder: 'Szukaj w tabeli (adres lub nazwisko)…', style: { height: '36px', padding: '0 10px', border: '1px solid var(--linia-mocna)', borderRadius: '8px', minWidth: '260px' } });
    const lista = h('div', { class: 'kandydaci', style: { marginTop: '8px' } });
    const pokaz = (wiersze) => wyczysc(lista, wiersze.length ? wiersze.map((x) => h('div', { class: 'wybor' },
      h('div', { class: 'kandydat-opis' }, h('div', { class: 'glowny-tekst' }, `Wiersz ${x.wiersz}: ${x.adres}`), h('div', { class: 'drugorzedny' }, x.klient + (x.wpis ? ` · w kolumnie protokołu: „${x.wpis}”` : ''))),
      h('button', { class: 'przycisk drugi maly', onclick: async () => {
        try {
          const w = await api('wpis.zapiszWTabeli', { id: p.zarejestrowano.rekord.id, wiersz: x.wiersz });
          p.zarejestrowano.arkusz = w;
          komunikat(w.status === 'zapisano' ? 'Zapisano w tabeli inwestycji.' : (w.powod || 'Nie zapisano.'), w.status === 'zapisano' ? 'ok' : '');
          rysujSzczegoly();
        } catch (e) { blad(e); }
      } }, 'To ten wiersz'))) : h('p', { class: 'drobny' }, 'Brak pasujących wierszy.'));
    pokaz(ar.kandydaci || []);
    szukaj.addEventListener('change', async () => {
      try { const w = await api('wpis.kandydaciWierszy', { id: p.zarejestrowano.rekord.id, szukaj: szukaj.value }); pokaz(szukaj.value ? w.wyniki : w.kandydaci); } catch (e) { blad(e); }
    });
    return h('div', { class: 'wynik uwaga' }, h('div', {}, 'Tabela inwestycji: ' + ar.powod), h('div', { style: { marginTop: '8px' } }, szukaj), lista);
  }

  function usun(p) {
    const i = kolejka.indexOf(p);
    if (i >= 0) kolejka.splice(i, 1);
    if (p.pdf) p.pdf.zamknij();
    if (wybrana === p) wybrana = kolejka[0] || null;
    rysujListe(); rysujSzczegoly();
  }

  rysujListe(); rysujSzczegoly();
  przetwarzajKolejke();
}
