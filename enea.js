const cheerio = require('cheerio');
const crypto = require('crypto');
const { extractStreet } = require('./classify');
const { qualityCheck } = require('./qualityCheck');
const { LIMIT_ZRODLA } = require('./sanitize');
const { normalizuj } = require('./szukanie');
const { pobierzZObejsciem } = require('./pobieranieAwaryjne');

const URL = 'https://wylaczenia.operator.enea.pl/index.php?rejon=1';

// Ile elementow pod naglowkiem obszaru zbieramy, zanim uznamy, ze cos jest
// nie tak ze strona. Petla i tak zatrzymuje sie na nastepnym <h4>.
const MAX_ELEMENTOW_OBSZARU = 40;

// Gorne ograniczenie dlugosci opisu - zabezpieczenie przed zepsuta strona,
// a nie sposob na skracanie listy ulic. Wlasciwy limit nakłada sanitize.js
// i robi to z ostrzezeniem w logach.
const LIMIT_TWARDY_OPISU = LIMIT_ZRODLA;

// NAZWA MIEJSCOWOSCI W NAGLOWKU WPISU.
//
// Appka pokazuje w naglowku pole street, a gdy jest puste - title. Enea
// daje w tytule OBSZAR, a nie miejscowosc, i te dwie rzeczy potrafia byc
// zupelnie inne: "Obszar Nowogród Bobrzański" przy wylaczeniu w Kotowicach.
// 9.12.2026 wygladalo to w appce tak:
//
//   "ul. Zielonogórska 7"   - a chodzilo o Kotowice
//   "ul. Kąpielowa 1"       - a chodzilo o Czerwieńsk
//
// Mieszkaniec Zielonej Gory czytal wiec nazwe ulicy, ktorej u siebie nie
// ma, bez zadnej wskazowki, gdzie to jest. Gorszy byl przypadek bez ulicy
// ("miejscowości Wilkanowo działka 199/2"): extractStreet zwraca tam null,
// wiec w naglowku ladowal goly tytul "Obszar Świdnica dzisiaj".
//
// Enea pisze konsekwentnie "miejscowości <Nazwa> ul. <...>" - bez "w"
// i bez "m.", wiec wzorzec z gminy.js (ktory wymaga "w miejscowości")
// tutaj nie dziala i trzeba osobnego.
const MIEJSCOWOSC_RE = new RegExp(
  'miejscowo[śs]ci\\s+'
  // Czlon z myslnikiem w srodku ("Kolonia-Siedlisko") musi wejsc w calosci.
  // Pierwsza wersja konczyla nazwe na myslniku i do appki trafialo
  // "Kolonia-" - zlapane testem.
  + '([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]{1,}(?:-[A-ZĄĆĘŁŃÓŚŹŻ]?[a-ząćęłńóśźż]+)*'
  // Druga czesc nazwy tylko wtedy, gdy tez zaczyna sie wielka litera -
  // dla "Nowogród Bobrzański" czy "Zielona Góra". Po nazwie Enea pisze
  // "ul." albo "działka" z malej litery, wiec ulica sie tu nie przyklei.
  + '(?:\\s+[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]{1,}(?:-[A-ZĄĆĘŁŃÓŚŹŻ]?[a-ząćęłńóśźż]+)*)?)',
);

// Tyle znakow miesci sie w naglowku na telefonie bez lamania na trzy linie.
const MAX_DL_MIEJSCA = 60;

function wykryjMiejscowosc(opis) {
  const dopasowanie = String(opis || '').match(MIEJSCOWOSC_RE);
  return dopasowanie ? dopasowanie[1].trim() : null;
}

/**
 * Co wpisac w naglowku: "Kotowice, ul. Zielonogórska 7".
 *
 * Gdy nazwa miejscowosci juz siedzi w nazwie ulicy, nie powtarzamy jej.
 * Gdy calosc nie miesci sie w naglowku, zostawiamy sama miejscowosc -
 * bo bez niej mieszkaniec nie wie nawet, czy sprawa go dotyczy, a bez
 * numeru ulicy wie przynajmniej tyle.
 */
function miejsceWpisu(opis, tytul) {
  const ulica = extractStreet(opis) || extractStreet(tytul);
  const miejscowosc = wykryjMiejscowosc(opis);

  if (!miejscowosc) return ulica;
  if (!ulica) return miejscowosc;
  if (normalizuj(ulica).includes(normalizuj(miejscowosc))) return ulica;

  const razem = `${miejscowosc}, ${ulica}`;
  return razem.length <= MAX_DL_MIEJSCA ? razem : miejscowosc;
}

const MONTH_FULL = {
  stycznia: 0, lutego: 1, marca: 2, kwietnia: 3, maja: 4, czerwca: 5,
  lipca: 6, sierpnia: 7, września: 8, wrzesnia: 8, października: 9, pazdziernika: 9,
  listopada: 10, grudnia: 11,
};

function parseFullPolishDate(text) {
  const m = text.match(/(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4})/iu);
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTH_FULL[m[2].toLowerCase()];
  const year = Number(m[3]);
  if (month === undefined) return null;
  const d = new Date(year, month, day);
  return isNaN(d.getTime()) ? null : d;
}

async function fetchEnea() {
  const results = [];
  try {
    // Enea odrzuca ruch z zagranicy - 30.12.2026 oba jej serwery
    // (91.233.18.65 i 91.233.18.110) porzucaly polaczenia z Rendera
    // w ciszy, az do timeoutu, przez prawie trzynascie dni. Pobieranie
    // samo przechodzi wtedy na przekaznik na polskim hostingu i samo
    // wraca na droge bezposrednia, gdy blokada ustapi.
    const odp = await pobierzZObejsciem(URL, {
      naglowki: { 'User-Agent': 'UtrudnieniaZG-bot/1.0 (+info@utrudnienia-zg.pl)' },
    });
    if (!odp.ok) throw new Error(`HTTP ${odp.status}`);
    if (odp.droga === 'przekaznik') console.log('[enea] pobrano przez przekaznik');
    const html = odp.tekst;
    const $ = cheerio.load(html);

    $('h4').each((_, el) => {
      const $h4 = $(el);
      const title = $h4.text().trim();
      if (!title || !/^obszar\s/i.test(title)) return;

      // Zbieramy wszystko az do nastepnego naglowka obszaru. Dawny limit
      // 10 elementow byl cichy: gdyby Enea rozbila dluzsza liste ulic na
      // wiecej akapitow, koncowka znikalaby bez sladu. Petla i tak konczy
      // sie na kolejnym <h4>, wiec wyzszy limit niczego nie psuje, a
      // przekroczenie go zglaszamy.
      const parts = [];
      let $next = $h4.next();
      let guard = 0;
      while ($next.length && !$next.is('h4') && guard < MAX_ELEMENTOW_OBSZARU) {
        const t = $next.text().trim();
        if (t) parts.push(t);
        $next = $next.next();
        guard++;
      }
      if (guard >= MAX_ELEMENTOW_OBSZARU) {
        console.warn(`[enea] UWAGA: "${title}" ma co najmniej ${MAX_ELEMENTOW_OBSZARU} elementow - lista ulic moze byc niepelna`);
      }

      // Opisu NIE przycinamy tu do 400 znakow, jak dawniej. Komunikat Enei
      // to lista adresow - kazda pozycja to czyjs dom, a ucieta lista
      // wyglada po prostu na krotsza, wiec nikt nie zauwazy braku. Dodatkowo
      // obciete opisy trafialy potem do odsiewacza duplikatow, ktory
      // porownuje tresc: dwa rozne wylaczenia, ktore roznia sie dopiero
      // za 400. znakiem, zlewaly sie w jedno i jedno z nich bylo cicho
      // dezaktywowane. Gorne ograniczenie zostaje, ale wysokie - a wlasciwe
      // przyciecie (z ostrzezeniem w logach) robi sanitize.js.
      const description = parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, LIMIT_TWARDY_OPISU);
      if (!description) return;

      // Data zaplanowanego wylaczenia idzie do event_date (uzywana do
      // sortowania "co nadchodzi"), a NIE do published_at (ktore ma
      // oznaczac date odkrycia/publikacji przez nas, nie date zdarzenia).
      const parsedDate = parseFullPolishDate(description) || parseFullPolishDate(title);

      const hash = crypto.createHash('md5').update(title + description).digest('hex').slice(0, 10);

      const checked = qualityCheck({
        source_url: `${URL}#${hash}`,
        source_name: 'Enea Operator - wyłączenia prądu',
        category: 'prad',
        title,
        street: miejsceWpisu(description, title),
        description,
        published_at: null,
        event_date: parsedDate ? parsedDate.toISOString() : null,
      });
      if (checked.needs_review) {
        console.warn(`[enea] wpis oznaczony do przejrzenia (${title}):`, checked.review_reasons.join('; '));
      }
      results.push(checked);
    });
  } catch (err) {
    console.error('[enea] blad pobierania:', err.message);
  }
  return results;
}

module.exports = { fetchEnea, miejsceWpisu, wykryjMiejscowosc, MAX_DL_MIEJSCA };
