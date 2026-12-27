// Rejestr instalacji: wszystkie instalacje z portalu my Mitsubishi + odbiory protokołów, filtry, szczegóły i edycja.
import { api } from './api.js';
import { h, wyczysc, ikona, komunikat, znaczek, dataPL, dataCzasPL, buforZBase64, KOLORY_ETAPOW, KOLORY_STATUSOW, KOLORY_GWARANCJI } from './ui.js';
import { otworzPdf, pokazStrone } from './pdf.js';
import { S, wczytajRejestr, zaktualizujWpis, nazwaEtapu, nazwaStatusu, nazwaGwarancji, inwestycja } from './stan.js';

export async function widok(el) {
  const parametry = new URLSearchParams(location.hash.split('?')[1] || '');
  const filtr = { szukaj: '', inwestycja: parametry.get('inwestycja') || '', etap: parametry.get('etap') || '', gwarancja: '', instalator: '' };
  let wpisy = await wczytajRejestr();
  let sortuj = { pole: 'utworzonoWPortalu', malejaco: true };

  const licznik = h('span', { class: 'drobny' });
  const tbody = h('tbody');
  const sel = (klucz, opcje, pusta) => h('select', { onchange: (e) => { filtr[klucz] = e.target.value; rysuj(); } },
    h('option', { value: '' }, pusta), opcje.map(([v, t]) => h('option', { value: v, selected: filtr[klucz] === v }, t)));

  el.append(
    h('div', { class: 'strona-naglowek' },
      h('div', {}, h('h2', {}, 'Rejestr instalacji'), h('p', {}, 'Każda instalacja z portalu my Mitsubishi: numer i status gwarancji, adres, urządzenia, odbiór protokołu.')),
      h('div', { class: 'akcje' }, licznik)),
    h('div', { class: 'wyszukiwarka' },
      h('input', { type: 'search', placeholder: 'Szukaj: projekt, adres, nr gwarancji, model, nr seryjny…', value: filtr.szukaj, oninput: (e) => { filtr.szukaj = e.target.value; rysuj(); } }),
      sel('inwestycja', [['brak', '(bez inwestycji)'], ...S.inwestycje.map((i) => [i.id, i.nazwa])], 'Wszystkie inwestycje'),
      sel('etap', S.etapy.map((e) => [e.klucz, e.nazwa]), 'Wszystkie etapy'),
      sel('gwarancja', Object.entries(S.statusyGwarancji), 'Każdy status gwarancji'),
      sel('instalator', [...new Set(wpisy.map((w) => w.instalatorPortal).filter(Boolean))].sort().map((x) => [x, x]), 'Każdy instalator (portal)')),
    h('div', { class: 'karta' }, h('div', { class: 'tabela-kontener', style: { maxHeight: 'calc(100vh - 250px)' } },
      h('table', { class: 'tabela' }, h('thead', {}, h('tr', {},
        naglowek('Projekt / adres', 'nazwaProjektu'), naglowek('Nr gwarancji', 'nrGwarancji'), naglowek('Status instalacji', 'statusInstalacji'),
        naglowek('Gwarancja', 'statusGwarancji'), naglowek('Gwarancja do', 'gwarancjaDo'), naglowek('Montaż', 'dataMontazu'),
        naglowek('Jednostka zewnętrzna', 'modelZewn'), naglowek('Instalator', 'instalatorPortal'), naglowek('W portalu od', 'utworzonoWPortalu'))), tbody))));

  function naglowek(tekst, pole) {
    return h('th', { style: { cursor: 'pointer' }, title: 'Sortuj', onclick: () => { sortuj = { pole, malejaco: sortuj.pole === pole ? !sortuj.malejaco : false }; rysuj(); } }, tekst);
  }

  function pasuje(w) {
    if (filtr.inwestycja === 'brak' ? w.inwestycjaId : filtr.inwestycja && w.inwestycjaId !== filtr.inwestycja) return false;
    if (filtr.etap && w.etap !== filtr.etap) return false;
    if (filtr.gwarancja && w.statusGwarancji !== filtr.gwarancja) return false;
    if (filtr.instalator && w.instalatorPortal !== filtr.instalator) return false;
    if (filtr.szukaj) {
      const t = filtr.szukaj.toLowerCase();
      if (![w.nazwaProjektu, w.adres, w.miasto, w.nrGwarancji, w.klient, w.modelZewn, w.modelWewn, w.snZewn, w.snWewn, w.instalatorPortal, w.uwagi]
        .some((x) => String(x || '').toLowerCase().includes(t))) return false;
    }
    return true;
  }

  function rysuj() {
    const lista = wpisy.filter(pasuje).sort((a, b) => {
      const x = String(a[sortuj.pole] || ''), y = String(b[sortuj.pole] || '');
      return (sortuj.malejaco ? -1 : 1) * x.localeCompare(y, 'pl', { numeric: true });
    });
    licznik.textContent = `${lista.length} z ${wpisy.length} instalacji`;
    wyczysc(tbody, lista.length ? lista.slice(0, 800).map((w) => h('tr', { class: 'klikalny', onclick: () => otworz(w) },
      h('td', {}, h('strong', {}, w.nazwaProjektu || w.adres || '–'), h('div', { class: 'drugorzedny' }, [w.adres, w.miasto].filter(Boolean).join(', ') + (inwestycja(w.inwestycjaId) ? ' · ' + inwestycja(w.inwestycjaId).nazwa : ''))),
      h('td', { class: 'wasko' }, w.nrGwarancji || '–'),
      h('td', { class: 'wasko' }, w.portalId ? znaczek(nazwaStatusu(w.statusInstalacji), KOLORY_STATUSOW[w.statusInstalacji]) : znaczek(nazwaEtapu(w.etap), KOLORY_ETAPOW[w.etap])),
      h('td', { class: 'wasko' }, w.statusGwarancji ? znaczek(nazwaGwarancji(w.statusGwarancji), KOLORY_GWARANCJI[w.statusGwarancji]) : '–'),
      h('td', { class: 'wasko' }, dataPL(w.gwarancjaDo) || '–'),
      h('td', { class: 'wasko' }, dataPL(w.dataMontazu) || '–'),
      h('td', {}, w.modelZewn || '–', w.snZewn ? h('div', { class: 'drugorzedny' }, w.snZewn) : null),
      h('td', {}, w.instalatorPortal || '–'),
      h('td', { class: 'wasko drugorzedny' }, dataPL(w.utworzonoWPortalu) || '–')))
      : h('tr', {}, h('td', { colspan: 9, class: 'pusto' }, wpisy.length ? 'Brak instalacji spełniających kryteria.' : 'Rejestr jest pusty. Kliknij „Odśwież z portalu”, żeby pobrać instalacje z my Mitsubishi.')));
  }

  /* ---------- panel szczegółów ---------- */
  let panel = null, zaslona = null;
  function zamknijPanel() { if (panel) { panel.remove(); zaslona.remove(); panel = null; } }

  function otworz(w) {
    zamknijPanel();
    const f = {};
    const pole = (nazwa, klucz, typ = 'text', opcje) => {
      const wartosc = w[klucz] || '';
      const wejscie = opcje ? h('select', { onchange: (e) => { f[klucz] = e.target.value; } }, opcje.map(([v, t]) => h('option', { value: v, selected: v === wartosc }, t)))
        : h('input', { type: typ, value: wartosc, oninput: (e) => { f[klucz] = e.target.value; } });
      return h('label', { class: 'pole' }, h('span', {}, nazwa), wejscie);
    };
    const wynikAkcji = h('div');
    const akcja = async (przycisk, fn) => {
      przycisk.disabled = true;
      try { await fn(); } catch (e) { wyczysc(wynikAkcji, h('div', { class: 'wynik blad' }, e.message)); }
      przycisk.disabled = false;
    };
    const problemy = Array.isArray(w.problemy) ? w.problemy : [];
    const jednostki = (lista) => (lista || []).length ? lista.map((j) => j.model + (j.sn ? ' (nr ' + j.sn + ')' : '')).join('; ') : '–';
    const linkPortalu = w.portalId ? S.portal + 'installations/preview/' + encodeURIComponent(w.portalId) : '';

    zaslona = h('div', { class: 'zaslona', onclick: zamknijPanel });
    panel = h('aside', { class: 'panel', role: 'dialog', 'aria-label': 'Szczegóły instalacji' },
      h('div', { class: 'panel-naglowek' },
        h('div', {}, h('h3', {}, w.nazwaProjektu || w.adres || w.nrGwarancji), h('div', { class: 'wiersz-akcji', style: { marginTop: '6px' } },
          w.portalId ? znaczek(nazwaStatusu(w.statusInstalacji), KOLORY_STATUSOW[w.statusInstalacji]) : null,
          w.statusGwarancji ? znaczek('Gwarancja: ' + nazwaGwarancji(w.statusGwarancji), KOLORY_GWARANCJI[w.statusGwarancji]) : null)),
        h('button', { class: 'przycisk duch maly', onclick: zamknijPanel, 'aria-label': 'Zamknij' }, ikona('x'))),
      h('div', { class: 'panel-tresc' },
        h('dl', { class: 'dane-lista' },
          h('dt', {}, 'Numer gwarancji'), h('dd', {}, w.nrGwarancji || '–', w.gwarancjaDo ? ' · ważna do ' + dataPL(w.gwarancjaDo) : ''),
          h('dt', {}, 'Adres w portalu'), h('dd', {}, [w.adres + (w.nrLokalu ? '/' + w.nrLokalu : ''), w.miasto, w.wojewodztwo && String(w.wojewodztwo).toLowerCase()].filter(Boolean).join(', ') || '–'),
          w.arkuszAdres ? [h('dt', {}, 'W tabeli inwestycji'), h('dd', {}, `${w.arkuszAdres} – ${w.arkuszKlient}` + (w.arkuszKomorka ? ` (komórka ${w.arkuszKomorka}: ${w.arkuszStatus})` : ''))] : null,
          h('dt', {}, 'Data zakupu / montażu'), h('dd', {}, (dataPL(w.dataZakupu) || '–') + ' / ' + (dataPL(w.dataMontazu) || '–')),
          h('dt', {}, 'Jednostki zewnętrzne'), h('dd', {}, jednostki(w.jednostkiZewn)),
          h('dt', {}, 'Jednostki wewnętrzne'), h('dd', {}, jednostki(w.jednostkiWewn)),
          h('dt', {}, 'Instalator (portal)'), h('dd', {}, [w.instalatorPortal, w.firmaInstalujaca].filter(Boolean).join(' · ') || '–'),
          h('dt', {}, 'W portalu od'), h('dd', {}, dataCzasPL(w.utworzonoWPortalu) || '–', w.etapow && w.etapow !== '1' ? ` · etapów instalacji: ${w.etapow}` : ''),
          w.plikNazwa ? [h('dt', {}, 'Protokół (Dysk)'), h('dd', {}, w.plikNazwa + ' · odebrany ' + dataPL(w.dataOtrzymania) + (w.instalator ? ' od ' + w.instalator : '') + (w.kompletnosc ? ' · ' + w.kompletnosc : ''))] : null),
        problemy.length ? h('div', { class: 'problemy' }, problemy.slice(0, 12).map((p) => h('div', { class: 'problem ' + p.poziom }, ikona(p.poziom === 'blad' ? 'blad' : 'uwaga'), h('span', { class: 'tekst' }, p.tekst)))) : null,
        linkPortalu ? h('p', {}, h('a', { href: linkPortalu, target: '_blank', rel: 'noopener' }, 'Otwórz instalację w portalu my Mitsubishi ↗')) : null,
        h('div', { class: 'oddzielnik' }),
        h('h4', {}, 'W aplikacji'),
        h('div', { class: 'pola' },
          pole('Inwestycja', 'inwestycjaId', 'text', [['', '– brak –'], ...S.inwestycje.map((i) => [i.id, i.nazwa])]),
          pole('Instalator (kto uruchamiał)', 'instalatorId', 'text', [['', '– nieprzypisany –'], ...S.instalatorzy.map((i) => [i.id, i.nazwisko + (i.imie ? ' ' + i.imie : '') + (i.podwykonawca ? ' (podwykonawca)' : '')])]),
          pole('Klient', 'klient'),
          pole('Data otrzymania protokołu', 'dataOtrzymania', 'date'),
          pole('Data uruchomienia', 'dataUruchomienia', 'date')),
        h('label', { class: 'pole' }, h('span', {}, 'Uwagi'), h('textarea', { oninput: (e) => { f.uwagi = e.target.value; } }, w.uwagi || '')),
        wynikAkcji),
      h('div', { class: 'panel-stopka' },
        w.plikId ? h('button', { class: 'przycisk duch', onclick: (e) => akcja(e.currentTarget, async () => {
          const p = await api('protokol.pobierz', { id: w.id });
          const pdf = await otworzPdf(buforZBase64(p.pdfBase64));
          await pokazStrone(pdf, 1, p.nazwa);
        }) }, ikona('oko'), 'Pokaż protokół') : null,
        w.plikId && w.instalatorId && w.inwestycjaId && w.arkuszStatus !== 'zapisano' ? h('button', { class: 'przycisk duch', onclick: (e) => akcja(e.currentTarget, async () => {
          const r = await api('wpis.zapiszWTabeli', { id: w.id });
          wyczysc(wynikAkcji, h('div', { class: 'wynik ' + (r.status === 'zapisano' ? 'ok' : 'uwaga') }, r.status === 'zapisano' ? `Zapisano „${r.tekst}” w komórce ${r.komorka}.` : (r.powod || 'Nie zapisano.')));
          if (r.status === 'zapisano') { wpisy = await wczytajRejestr(true); rysuj(); }
        }) }, ikona('tabela'), 'Zapisz w tabeli inwestycji') : null,
        (!w.portalId && w.plikId) || (w.portalId && w.rejestracjaPortal && ((w.rejestracjaPortal.krok && w.rejestracjaPortal.krok !== 'gotowe') || (w.rejestracjaPortal.szkic && w.statusInstalacji === 'UNDER_REGISTRATION')))
          ? h('button', { class: 'przycisk duch', onclick: () => { zamknijPanel(); location.hash = '#/rejestracja?wpis=' + encodeURIComponent(w.id); } }, ikona('wyslij'), w.portalId ? 'Dokończ rejestrację w portalu' : 'Zarejestruj w portalu') : null,
        h('button', { class: 'przycisk glowny', onclick: async (e) => {
          const b = e.currentTarget;
          if (!Object.keys(f).length) return zamknijPanel();
          b.disabled = true;
          try {
            const nowy = await api('wpis.edytuj', { id: w.id, wersja: w.wersja, zmiany: f });
            zaktualizujWpis(nowy);
            wpisy = S.rejestr;
            komunikat('Zapisano zmiany.', 'ok');
            zamknijPanel(); rysuj();
          } catch (er) { wyczysc(wynikAkcji, h('div', { class: 'wynik blad' }, er.message)); b.disabled = false; }
        } }, 'Zapisz zmiany')));
    document.body.append(zaslona, panel);
    requestAnimationFrame(() => panel.classList.add('otwarty'));
  }

  rysuj();
  const doOtwarcia = parametry.get('wpis');
  if (doOtwarcia) { const w = wpisy.find((x) => x.id === doOtwarcia); if (w) otworz(w); }
  window.addEventListener('hashchange', zamknijPanel, { once: true });
}
