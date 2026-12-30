const { fetchUmZgora } = require('./umZgora');
const { fetchHtmlSources } = require('./htmlSources');
const { fetchEnea } = require('./enea');
const { fetchMzk } = require('./mzk');
const { fetchZwik } = require('./zwik');
const { fetchZdw } = require('./zdw');
const { fetchPzzd } = require('./pzzd');
const { fetchGminy } = require('./gminy');
const { fetchGminyCms } = require('./gminyCms');
const {
  upsertMany, recordSourceResult, markSourceAlerted, recordPushAttempt, dezaktywujDuplikatyTresci,
} = require('./db');
const { sendSystemAlert } = require('./systemAlerts');
const { notifySubscribers } = require('./push');
const { qualityCheck } = require('./qualityCheck');
const { sanitizeItems } = require('./sanitize');

// Tresc ostrzezen sanitize juz wypisanych w tym procesie - zeby nie
// powtarzac ich co cykl. Restart serwera czysci liste, wiec po kazdym
// wdrozeniu dostajesz pelny, aktualny obraz.
const zgloszoneOstrzezenia = new Set();

// Normalizuje tekst do porownania "czy to ta sama tresc" - male litery,
// pojedyncze spacje, bez koncowej interpunkcji. Dzieki temu dwa wpisy
// rozne tylko o niewidoczna spacje/znak bialy (np. zrodlo publikuje ten
// sam komunikat w dwoch blokach HTML z drobna roznica w otaczajacym
// tekscie) i tak zostana rozpoznane jako duplikat, mimo ze ich
// source_url/hash sie roznia.
function normalizeForDedup(text) {
  return (text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,;:…]+$/, '')
    .trim();
}

// Deduplikacja PO TRESCI (kategoria + tytul + opis), niezaleznie od
// source_url - to dodatkowa siatka bezpieczenstwa ponad deduplikacja po
// source_url, ktora juz dzieje sie w bazie (ON CONFLICT). Gdy dwa wpisy
// z tego samego przebiegu scrapowania maja identyczna tresc po
// normalizacji, zostaje tylko pierwszy.
function dedupeByContent(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = `${item.category}||${normalizeForDedup(item.title)}||${normalizeForDedup(item.description)}`;
    if (seen.has(key)) {
      console.warn(`[scrapeAll] pominieto duplikat tresci [${item.category}] "${item.title}" (${item.source_url})`);
      continue;
    }
    seen.add(key);
    result.push(item);
  }
  return result;
}

// Wpis "nowy dla naszego systemu" (pierwszy raz zobaczony przez scraper)
// to NIE to samo co "swiezo opublikowany" - zrodlo moze umiescic na
// liscie "najnowsze" artykul sprzed miesiecy (np. gdy inne, nowsze
// wpisy zniknely z listy, robiac miejsce starszym). W takim przypadku
// wysylanie push "nowe utrudnienie!" wprowadzaloby w blad: uzytkownik
// dostaje powiadomienie, ale sam wpis - sortowany scisle po dacie
// publikacji - ladowalby na samym dole listy, wiec trudno go znalezc.
// Push wysylamy wiec TYLKO dla wpisow, ktorych prawdziwa data
// publikacji jest realnie niedawna (ostatnie 3 dni). Brak published_at
// (np. scraper nie zdolal go wyciagnac) traktujemy jako "swiezy" -
// bezpieczniejsze zalozenie niz milczec o czyms co moze byc wazne.
const PUSH_FRESHNESS_DAYS = 3;

// Maksymalna liczba powiadomien na jeden cykl scrapowania. Zabezpieczenie
// przed zalewem: gdy zepsute zrodlo (np. MZK zablokowane po IP) zaczyna
// znow dzialac, scraper widzi naraz kilkanascie "nowych" wpisow. Bez tego
// limitu uzytkownik dostalby kilkanascie powiadomien w jednej minucie i
// najpewniej wylaczylby je na stale. Nadwyzka jest widoczna w appce od
// razu - tylko bez osobnego dzwieku dla kazdego wpisu.
const PUSH_MAX_PER_CYCLE = 5;

function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// Czy wpis zasluguje na powiadomienie.
//
// Sama data publikacji to zly jedyny wyznacznik, co pokazala awaria MZK:
// po jej naprawie do appki trafily komunikaty opublikowane kilka-kilkanascie
// dni wczesniej, ale dotyczace zmian w trasach jeszcze PRZED nami. W appce
// byly widoczne, a push sie nie wysylal - czytelnicy nie dowiedzieli sie o
// zmianach, ktore ich dopiero czekaly. To bylo odwrotnie niz powinno.
//
// Dlatego powiadamiamy, gdy wpis jest swiezo opublikowany ALBO gdy dotyczy
// wydarzenia, ktore trwa lub jeszcze sie nie zaczelo - bo wlasnie wtedy
// informacja ma dla czytelnika realna wartosc. Odsiewamy natomiast wpisy
// stare I dotyczace zamknietej juz przeszlosci.
//
// Brak jakiejkolwiek daty traktujemy jako "warte powiadomienia" -
// bezpieczniej powiedziec o czyms moze waznym niz przemilczec.
function isRecentEnoughForPush(item) {
  const publishedAt = parseDate(item.published_at);
  if (!publishedAt) return true;

  const ageMs = Date.now() - publishedAt.getTime();
  if (ageMs <= PUSH_FRESHNESS_DAYS * 86400000) return true;

  // Starszy wpis, ale wydarzenie dopiero bedzie albo wlasnie trwa.
  // Porownujemy do POCZATKU dzisiejszego dnia, zeby utrudnienie
  // obowiazujace wlasnie dzisiaj nadal sie liczylo.
  const eventDate = parseDate(item.event_date);
  if (eventDate) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    if (eventDate.getTime() >= startOfToday.getTime()) return true;
  }

  return false;
}

// Ile cykli z rzedu zrodlo moze nie zwrocic ANI JEDNEGO wpisu, zanim
// uznamy to za awarie. Scrapowanie chodzi co 10 minut, wiec 8 cykli to
// okolo 80 minut - na tyle dlugo, by nie alarmowac przy chwilowej awarii
// strony, i na tyle krotko, by nie dowiedziec sie o problemie po tygodniu.
const EMPTY_CYCLES_BEFORE_ALERT = 8;

// Co ile pustych cykli alarm ma sie PRZYPOMNIEC. Cykl trwa 10 minut, wiec
// 144 cykle to doba.
//
// Powod: Enea przestala odpowiadac 17 grudnia 2026. Alarm poszedl raz, po
// osmiu cyklach, i na tym sie skonczylo - bo flaga "alerted" blokowala
// kolejne. 30 grudnia licznik pokazywal 1830 pustych cykli, czyli niemal
// trzynascie dni bez jednego komunikatu o wylaczeniu pradu, a jedyne
// powiadomienie o tym utonelo dwanascie dni wczesniej. Jedno powiadomienie
// na awarie trwajaca tygodniami to za malo, zeby ktokolwiek zareagowal.
const CYKLI_MIEDZY_PRZYPOMNIENIAMI = 144;

/** Ile dni (w przyblizeniu) trwa cisza danego zrodla. */
function dniCiszy(emptyStreak) {
  return Math.round((emptyStreak * 10) / 60 / 24 * 10) / 10;
}

/**
 * Czy w tym cyklu wyslac alarm o milczacym zrodle.
 * Wydzielone jako czysta funkcja, zeby dalo sie to przetestowac bez bazy
 * i bez sieci - sama regula decyduje, czy ktos sie o awarii dowie.
 */
function czyAlarmowac({ emptyStreak, alreadyAlerted }) {
  if (emptyStreak >= EMPTY_CYCLES_BEFORE_ALERT && !alreadyAlerted) return 'pierwszy';
  if (alreadyAlerted
    && emptyStreak > EMPTY_CYCLES_BEFORE_ALERT
    && (emptyStreak - EMPTY_CYCLES_BEFORE_ALERT) % CYKLI_MIEDZY_PRZYPOMNIENIAMI === 0) {
    return 'przypomnienie';
  }
  return null;
}

// Zrodla, ktore moga byc puste z zalozenia (htmlSources ma celowo pusta
// liste zrodel) - ich nie pilnujemy.
// PZZD publikuje okolo szesciu komunikatow w roku i NIE kasuje starych
// pozycji z zakladki, wiec pusta lista oznacza tam awarie strony, nie brak
// utrudnien - dlatego pilnujemy go normalnie, razem z pozostalymi.
// "gminy" (wodociagi w Czerwiensku i Nowogrodzie Bobrzanskim) trafia tutaj
// z innego powodu niz htmlSources. Te kanaly RSS zawieraja TYLKO biezace
// komunikaty i caly miesiac moga nie miec zadnej awarii - pusty wynik jest
// wiec stanem normalnym, nie awaria zrodla. Gdyby go pilnowac jak pozostalych,
// dostawalbys push "zrodlo nie odpowiada" za kazdym razem, gdy w gminach
// po prostu nic sie nie dzieje. Dostepnosci samych kanalow pilnuje licznik
// bledow pobierania wewnatrz gminy.js.
// gminyCms to strony urzedow Swidnicy i Otynia - tam awarii wody moze nie byc
// przez caly miesiac, wiec zero wpisow jest stanem normalnym. Dostepnosci
// samych stron pilnuje licznik bledow wewnatrz gminyCms.js.
const SOURCES_ALLOWED_EMPTY = ['htmlSources', 'gminy', 'gminyCms'];

// Sprawdza, czy ktores zrodlo przestalo zwracac wpisy, i wysyla JEDEN
// alert push na incydent (oraz jeden, gdy problem sam ustapi).
async function checkSourcesHealth(perSource) {
  for (const [source, items] of Object.entries(perSource)) {
    if (SOURCES_ALLOWED_EMPTY.includes(source)) continue;

    const state = recordSourceResult(source, items.length);

    if (items.length > 0) {
      if (state.wasBroken) {
        console.log(`[scrapeAll] zrodlo ${source} znowu dziala (${items.length} wpisow)`);
        await sendSystemAlert(
          `Naprawione: ${source}`,
          `Zrodlo ${source} znowu zwraca wpisy (${items.length}).`
        ).catch(() => {});
      }
      continue;
    }

    console.warn(`[scrapeAll] zrodlo ${source}: 0 wpisow (${state.emptyStreak} cykl(i) z rzedu)`);

    const rodzajAlarmu = czyAlarmowac(state);
    const pierwszyAlarm = rodzajAlarmu === 'pierwszy';
    const przypomnienie = rodzajAlarmu === 'przypomnienie';

    if (rodzajAlarmu) {
      const since = state.lastOkAt ? new Date(state.lastOkAt).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw' }) : 'nieznany';
      const dni = dniCiszy(state.emptyStreak);
      console.error(`[scrapeAll] ALERT${przypomnienie ? ' (przypomnienie)' : ''}: zrodlo ${source} `
        + `nie zwraca wpisow od ${state.emptyStreak} cykli, czyli okolo ${dni} dnia `
        + `(ostatnio dzialalo: ${since})`);
      await sendSystemAlert(
        przypomnienie ? `Nadal nie dziala: ${source}` : `Awaria zrodla: ${source}`,
        przypomnienie
          ? `Zrodlo ${source} milczy juz okolo ${dni} dnia (${state.emptyStreak} cykli). `
            + `Ostatnio dzialalo: ${since}.`
          : `Brak wpisow od ${state.emptyStreak} cykli scrapowania. Ostatnio dzialalo: ${since}. `
            + `Sprawdz logi Render.`
      ).catch(() => {});
      if (pierwszyAlarm) markSourceAlerted(source);
    }
  }
}

async function scrapeAll() {
  const started = Date.now();
  const [fromRss, fromHtml, fromEnea, fromMzk, fromZwik, fromZdw, fromPzzd, fromGminy,
    fromGminyCms] = await Promise.all([
    fetchUmZgora(),
    fetchHtmlSources(),
    fetchEnea(),
    fetchMzk(),
    fetchZwik(),
    fetchZdw(),
    fetchPzzd(),
    fetchGminy(),
    fetchGminyCms(),
  ]);

  // Centralne, drugie sprawdzenie jakosci - dotyczy WSZYSTKICH zrodel
  // (rowniez umZgora.js i htmlSources.js, ktore nie robia tego same),
  // wiec kazdy wpis z kazdej kategorii przechodzi przez qualityCheck
  // niezaleznie od tego, czy dany scraper juz to zrobil wczesniej
  // (funkcja jest bezpieczna do powtornego wywolania - nie psuje juz
  // poprawionego tekstu).
  // Kontrola zdrowia zrodel PRZED zapisem - zrodlo, ktore nagle przestaje
  // cokolwiek zwracac, zwykle nie oznacza "brak utrudnien w miescie", tylko
  // zepsuty scraper (np. strona zaczela blokowac nasze zapytania).
  await checkSourcesHealth({
    umZgora: fromRss,
    htmlSources: fromHtml,
    enea: fromEnea,
    mzk: fromMzk,
    zwik: fromZwik,
    zdw: fromZdw,
    pzzd: fromPzzd,
    gminy: fromGminy,
    gminyCms: fromGminyCms,
  }).catch((err) => console.error('[scrapeAll] blad kontroli zdrowia zrodel:', err.message));

  // Centralne czyszczenie tresci - PRZED qualityCheck i przed zapisem.
  //
  // Modul sanitize.js powstal jako "jedno miejsce, przez ktore przechodzi
  // kazdy wpis z kazdego zrodla", ale przez przeoczenie nigdy nie zostal tu
  // wpiety: eksportowal funkcje, ktorych nikt nie wywolywal, a healthcheck.js
  // uzywal z niego tylko scanItem, czyli ZGLASZAL problemy, nie usuwajac ich.
  // Dlatego do appki trafial opis zaczynajacy sie od ", Wiadomosci
  // Informujemy, ze..." (ZWiK, 13.11.2026), a zabezpieczenie adresu zrodla
  // przed schematami "javascript:" i "data:" (safeSourceUrl) bylo martwe.
  //
  // Czyscimy przed qualityCheck, zeby kontrola jakosci oceniala tekst, ktory
  // naprawde zobaczy mieszkaniec, a nie wersje ze smieciami CMS-a.
  const { items: oczyszczone, warnings: ostrzezeniaTresci } = sanitizeItems(
    [...fromRss, ...fromHtml, ...fromEnea, ...fromMzk, ...fromZwik, ...fromZdw,
      ...fromPzzd, ...fromGminy, ...fromGminyCms],
  );

  // Kazde ostrzezenie wypisujemy RAZ na uruchomienie serwera, a nie co cykl.
  //
  // Scraper chodzi co 10 minut, a komunikat zrodla potrafi wisiec tygodniami.
  // Szesc dlugich artykulow miasta dawalo 36 linii na godzine, zawsze tych
  // samych - i w takim szumie nowe, prawdziwe ostrzezenie przestaje byc
  // widoczne. A caly sens tych linii polega na tym, zeby bylo widac.
  for (const ostrzezenie of ostrzezeniaTresci) {
    const tresc = `[sanitize] ${ostrzezenie.source_name} [${ostrzezenie.category}] `
      + `"${ostrzezenie.title}": ${ostrzezenie.problems.join('; ')}`;
    if (zgloszoneOstrzezenia.has(tresc)) continue;
    zgloszoneOstrzezenia.add(tresc);
    console.warn(tresc);
  }

  const rawItems = oczyszczone
    .filter((i) => i.title && i.source_url)
    .map(qualityCheck);

  const items = dedupeByContent(rawItems);

  const { count, newItems, flaggedItems } = upsertMany(items);

  // Sprzatanie duplikatow PO zapisie, co cykl.
  //
  // Deduplikacja wyzej (dedupeByContent) dziala tylko w obrebie jednego
  // przebiegu i tylko na kluczu tytul+opis - a PZZD pokazal 22.11.2026, ze
  // zrodlo potrafi wystawic to samo zamkniecie drogi pod dwoma roznymi
  // tytulami, z identyczna trescia. Czytelnik widzial wtedy ten sam
  // komunikat dwa razy pod rzad. Upsert ustawia active = 1, wiec raz
  // zdezaktywowany duplikat wraca przy kazdym cyklu - dlatego to musi sie
  // dziac po kazdym zapisie, a nie tylko przy starcie serwera.
  try {
    const { zdezaktywowanych, szczegoly } = dezaktywujDuplikatyTresci();
    if (zdezaktywowanych) {
      console.log(`[scrapeAll] ukryto ${zdezaktywowanych} zdublowanych wpisow`);
      for (const d of szczegoly) {
        const tresc = `[scrapeAll] duplikat ukryty: "${d.title}" (${d.regula})`;
        if (zgloszoneOstrzezenia.has(tresc)) continue;
        zgloszoneOstrzezenia.add(tresc);
        console.log(tresc);
      }
    }
  } catch (err) {
    // Sprzatanie duplikatow nie moze przerwac scrapowania.
    console.error('[scrapeAll] blad sprzatania duplikatow:', err.message);
  }

  const ms = Date.now() - started;
  const skipped = rawItems.length - items.length;
  console.log(`[scrapeAll] zapisano/zaktualizowano ${count} wpisow w ${ms}ms (nowych: ${newItems.length}, do przejrzenia: ${flaggedItems.length}, pominietych duplikatow: ${skipped})`);

  if (flaggedItems.length) {
    for (const item of flaggedItems) {
      console.warn(`[scrapeAll] do przejrzenia [${item.category}] "${item.title}" - ${item.review_reasons.join('; ')}`);
    }
  }

  // Wpisy oznaczone do przejrzenia NIE trafiaja na push - subskrybenci
  // nie dostana powiadomienia o bledzie ekstrakcji. Wpis i tak zostaje
  // zapisany w bazie, ale pozostaje automatycznie ukryty w appce (patrz
  // listUtrudnienia w db.js) dopoki kolejne scrapowanie nie da lepszego
  // wyniku - bez zadnego recznego kroku.
  //
  // Dodatkowo odsiewamy wpisy "nowe dla systemu", ale z data publikacji
  // starsza niz kilka dni (patrz komentarz przy isRecentEnoughForPush) -
  // zeby nie wysylac mylacych powiadomien o czyms, co i tak wyladuje na
  // dole listy posortowanej po dacie.
  const staleSkipped = [];
  let newItemsToNotify = newItems.filter((i) => {
    if (i.needs_review) return false;
    if (!isRecentEnoughForPush(i)) {
      staleSkipped.push(i);
      return false;
    }
    return true;
  });
  if (staleSkipped.length) {
    for (const item of staleSkipped) {
      console.log(`[scrapeAll] pominieto push: wpis stary i wydarzenie juz minelo [${item.category}] "${item.title}" (publikacja: ${item.published_at}, wydarzenie: ${item.event_date || 'brak'})`);
    }
  }

  // Przy nadwyzce powiadamiamy o najnowszych - one najpewniej dotycza
  // tego, co uzytkownika czeka. Reszta i tak jest widoczna w appce.
  if (newItemsToNotify.length > PUSH_MAX_PER_CYCLE) {
    const nadwyzka = newItemsToNotify.length - PUSH_MAX_PER_CYCLE;
    newItemsToNotify = [...newItemsToNotify]
      .sort((a, b) => new Date(b.published_at || 0) - new Date(a.published_at || 0))
      .slice(0, PUSH_MAX_PER_CYCLE);
    console.log(`[scrapeAll] limit powiadomien: wysylam ${PUSH_MAX_PER_CYCLE} najnowszych, ${nadwyzka} wpisow bez push (sa widoczne w appce)`);
  }

  // Kazdy cykl, w ktorym pojawily sie nowe wpisy, zostawia slad w
  // dzienniku - TAKZE gdy nie wyszlo ani jedno powiadomienie. Wlasnie ten
  // przypadek byl wczesniej niewidoczny: wpisy wchodzily do appki, push
  // byl po cichu odfiltrowywany, i nie bylo zadnego zapisu, z ktorego
  // dalo by sie to zauwazyc. Teraz checkPushSilence() ma na czym pracowac.
  if (newItems.length) {
    const zapiszDziennik = (wynik) => {
      try {
        recordPushAttempt({
          kandydatow: newItemsToNotify.length,
          dostarczono: wynik.dostarczono || 0,
          bledow: wynik.bledow || 0,
          pominietoStare: staleSkipped.length,
          pominietoKategorie: wynik.pominietoKategorie || 0,
          pominietoMiejsce: wynik.pominietoMiejsce || 0,
          szczegoly: wynik.powod || null,
        });
      } catch (err) {
        // Dziennik jest narzedziem diagnostycznym - jego awaria nie moze
        // przerwac scrapowania ani wysylki powiadomien.
        console.error('[push] nie udalo sie zapisac dziennika:', err.message);
      }
    };

    if (newItemsToNotify.length) {
      notifySubscribers(newItemsToNotify)
        .then((wynik) => zapiszDziennik(wynik || {}))
        .catch((err) => {
          console.error('[push] blad wysylki powiadomien:', err.message);
          zapiszDziennik({ powod: `blad wysylki: ${err.message}` });
        });
    } else {
      zapiszDziennik({ powod: 'wszystkie nowe wpisy odfiltrowane przed wysylka' });
    }
  }

  return count;
}

module.exports = {
  czyAlarmowac,
  dniCiszy, scrapeAll };
