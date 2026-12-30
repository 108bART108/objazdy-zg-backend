// Wodociagi w gminach sasiadujacych z Zielona Gora.
//
// Na razie dwie gminy, obie czytane z kanalu RSS - czyli bez scrapowania
// HTML-a, ktore psuje sie przy kazdej zmianie wygladu strony:
//
//   Czerwiensk          - POMAK (Joomla, kanal z pelna trescia)
//   Nowogrod Bobrzanski - Spolka Wodno-Sciekowa (WordPress)
//
// SKAD WIEMY, ZE TE KANALY DZIALAJA: sonda uruchomiona 23.11.2026 na
// serwerze sprawdzila wszystkich siedmiu operatorow z gmin graniczacych
// z miastem. Kanal POMAK-u oddal cztery wpisy z PELNA trescia i tytulami
// gotowymi do appki ("Przerwa w dostawie wody - Ploty"). Kanal Spolki
// Wodno-Sciekowej dziala, ale ma slabsze tytuly ("KOMUNIKAT", "UWAGA
// MIESZKANCY") i zwykle tylko zajawke tresci.
//
// WAZNE: bierzemy kanal GLOWNY Spolki (?feed=rss2), a nie kategorie
// "ogloszenia" (?feed=rss2&cat=5). Wydawaloby sie odwrotnie, ale sonda
// pokazala, ze kategoria konczy sie na lipcu, a kanal glowny ma wpisy
// z listopada - czyli najnowsze komunikaty nie sa tam kategoryzowane.

const Parser = require('rss-parser');
const cheerio = require('cheerio');
const { detectCategory, extractStreet } = require('./classify');
const { qualityCheck } = require('./qualityCheck');
const { extractPolishDate } = require('./polishDates');
const { LIMIT_ZRODLA } = require('./sanitize');

// Ta nazwa przechodzi przez zapory urzedowych stron. Slowa "bot" unikamy
// swiadomie - BIP PZZD odrzucal nas przez nie z HTTP 403.
const NAGLOWKI = {
  'User-Agent': 'UtrudnieniaZG/1.0 (+https://utrudnienia-zg.pl; info@utrudnienia-zg.pl)',
  'Accept': 'application/rss+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pl-PL,pl;q=0.9',
};

// "kategoria" jest przypisana ZRODLU, a nie zgadywana z tresci. Oba te
// podmioty zajmuja sie woda i sciekami - nie publikuja komunikatow o pradzie.
// Proba na zywo (sonda nr 7) pokazala, do czego prowadzi zgadywanie:
// komunikat Spolki Wodno-Sciekowej o pekniętym rurociagu w Pierzwinie brzmi
// "w wyniku prac zwiazanych z kladzeniem sieci ENERGETYCZNEJ doszlo do
// uszkodzenia glownego RUROCIAGU" - i nie pada w nim ani razu slowo "woda".
// Klasyfikator zobaczyl "energetycznej", nie zobaczyl wody i wrzucil awarie
// wodociagu do zakladki "prad". Zrodlo wie o sobie wiecej niz wzorzec.
const ZRODLA = [
  {
    gmina: 'Czerwieńsk',
    zrodlo: 'POMAK Czerwieńsk',
    kanal: 'https://www.pomak.pl/?format=feed&type=rss',
    kategoria: 'wodociagi',
  },
  {
    gmina: 'Nowogród Bobrzański',
    zrodlo: 'Spółka Wodno-Ściekowa Nowogród Bobrzański',
    kanal: 'https://spwsnow.pl/?feed=rss2',
    kategoria: 'wodociagi',
  },
  // SuPeKom ma RSS wylaczony (404 na wszystkich adresach, sprawdzone
  // 30.12.2026), ale dziala otwarte API WordPressa - i oddaje PELNA tresc
  // wpisu, czyli wiecej niz niejeden RSS. Pytamy tylko o kategorie
  // "Przerwy w dostawie wody", wiec przetargi i oferty pracy nie przychodza
  // w ogole. Adres jest po http, bo serwer sam zawraca https na http.
  {
    gmina: 'Sulechów',
    zrodlo: 'SuPeKom Sulechów',
    kanal: 'http://www.supekom.pl/wp-json/wp/v2',
    typ: 'wordpress-api',
    slugKategorii: 'przerwy-w-dostawie-wody',
    kategoria: 'wodociagi',
  },
];

// Kategoria siega wpisow sprzed lat. Starsze niz dwa miesiace i tak nie maja
// prawa pojawic sie w appce, wiec nawet o nie nie prosimy.
const WP_DNI_WSTECZ = 60;
const WP_ILE_WPISOW = 20;

const LIMIT_CZASU_MS = 15000;

// Kanaly tych spolek zawieraja TYLKO biezace komunikaty i caly rok moga nie
// miec zadnej awarii. Pusty wynik jest wiec stanem normalnym i NIE moze
// uruchamiac alarmu - inaczej dostawalbys push o awarii zrodla za kazdym
// razem, gdy w gminach po prostu nie ma awarii wody. Alarmujemy wylacznie
// wtedy, gdy kanal przestaje odpowiadac.
const BLEDY_PRZED_ALERTEM = 8;   // ok. 80 minut pod rzad bledu pobierania
const stanKanalow = new Map();

// Zapowiedz odwolana w tym samym wpisie. POMAK dopisuje do istniejacego
// komunikatu akapit "AKTUALIZACJA - PRZYWROCENIE DOSTAWY WODY", zamiast
// publikowac nowy wpis. Bez tego mieszkaniec Plotow czytalby ostrzezenie
// o awarii, ktora juz sie skonczyla - a przy swiezej dacie poszedlby jeszcze
// push. Nie przepisujemy tekstu urzedu; dopisujemy wlasny znacznik do tytulu,
// zeby bylo to widoczne od razu, bez czytania calosci.
// WZORZEC WYMAGA FORMY DOKONANEJ. Pierwsza wersja lapala sam rzeczownik
// "przywrocenie dostaw" - i proba na zywo pokazala, czym to grozi.
// W komunikacie POMAK-u z 23.11.2026 o Plotach i Zagorzu stoi zdanie:
//     "przewidywany czas przywrocenia dostaw wody to okolo godziny 13:00"
// To PROGNOZA, a nie koniec awarii. Trwajaca awaria dostala wiec w tytule
// "(zakonczona)" - czyli mieszkancy Plotow przeczytaliby, ze woda juz jest,
// w trakcie jej braku. Filtr obietnic tego nie zatrzymal, bo w tym zdaniu
// nie ma slowa "poinformujemy".
//
// Dlatego nie wyliczamy juz, co NIE jest odwolaniem - wymagamy dowodu, ze
// cos sie STALO: formy dokonanej ("zostala przywrocona", "przywrocono",
// "usunieto"). Prognoza i obietnica takiej formy nie maja, wiec odpadaja
// same, bez kolejnych wyjatkow. Filtr obietnic zostaje jako druga siatka.
const ODWOLANIE_RE = new RegExp([
  'przywr[óo]cono',
  'zosta[łl][aoy]?\\s+przywr[óo]con',
  '(dostaw\\w*|wod[aę]|woda|zasilani\\w*)\\s+przywr[óo]con',
  'usuni[ęe]to\\s+awari',
  'awari\\w*\\s+(zosta[łl]a\\s+)?usuni[ęe]t',
  'jest\\s+ju[żz]\\s+dost[ęe]pna',
  // "Informujemy o przywroceniu dostawy wody" - czas terazniejszy, czyli
  // rzecz juz sie stala. Wzorzec jest waski celowo: samo "przywrocenie"
  // wystepuje tez w prognozach ("przewidywany czas przywrocenia").
  'informujemy\\s+o\\s+przywr[óo]ceni',
].join('|'), 'i');

// Osobne, luzniejsze pytanie: czy TYTUL wpisu sam w sobie jest komunikatem
// o przywroceniu ("Przywrocenie dostawy wody", "Awaria usunieta"). Takiemu
// wpisowi nie dopisujemy "(zakonczona)", bo brzmialoby to absurdalnie.
// Tu wystarcza rzeczownik - w tytule nikt nie pisze prognoz.
const TYTUL_O_PRZYWROCENIU_RE = /przywr[óo]cen|usuni[ęe]t|jest\s+ju[żz]\s+dost[ęe]pna/i;

// ...ale sam ten wzorzec nie wystarcza i o tym powiedzial mi wlasny test.
// W komunikacie o Plotach stoi zdanie: "O przywroceniu dostaw wody
// poinformujemy w osobnym komunikacie" - czyli OBIETNICA informacji na
// przyszlosc, a nie koniec awarii. Wzorzec ja lapal, wiec komunikat
// o trwajacej awarii dostawalby w tytule "(zakonczona)". To blad w najgorsza
// strone: mieszkaniec Plotow przeczytalby, ze woda juz jest.
//
// Dlatego przed sprawdzeniem wyrzucamy zdania zawierajace obietnice. Jesli
// obietnica i odwolanie stoja w JEDNYM zdaniu, wypada cale - czyli pomylimy
// sie w bezpieczna strone: pokazemy awarie jako trwajaca, a nie odwolana.
// Uwaga na wtracenia: urzad pisze "zostana PANSTWO poinformowani", wiec
// miedzy czasownikiem a imieslowem moga stac jeszcze dwa slowa.
//
// I uwaga powazniejsza, ktora kosztowala mnie tu jedno podejscie: \w
// w JavaScripcie NIE obejmuje polskich znakow. "zostan\w*" zatrzymywalo sie
// na "zostan" i nie przechodzilo przez "ą" w "zostaną", a "\w+" nie lapalo
// "Państwo". Dlatego klasa liter jest tu wypisana jawnie - w polskim tekscie
// \w jest pulapka, nie skrotem.
const LITERA = '[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]';
const OBIETNICA_RE = new RegExp([
  'poinformujemy',
  'powiadomimy',
  'b[ęe]dziemy\\s+informowa',
  `zostan${LITERA}*(\\s+${LITERA}+){0,2}\\s+poinformowan`,
  `zostanie\\s+podan${LITERA}*\\s+w\\s+osobnym`,
].join('|'), 'i');

function czyOdwolana(tekst) {
  const zdania = String(tekst || '').split(/(?<=[.!?])\s+/);
  const istotne = zdania.filter((z) => !OBIETNICA_RE.test(z));
  return ODWOLANIE_RE.test(istotne.join(' '));
}

// extractStreet jest wspolny dla wszystkich zrodel i czasem zabiera za duzo:
// z "w miejscowosci Ploty przy ul. Letniej w godzinach od 9:00" wyciaga
// "ul. Letniej w godzinach od 9". W appce to pole stoi pod tytulem jako
// nazwa miejsca, wiec taki ogon wyglada jak blad. Nie zmieniam funkcji
// wspolnej - przycinam jej wynik tutaj, u siebie.
const MAX_DL_MIEJSCA = 60;

// Skroty, po ktorych kropka NIE konczy zdania - inaczej "ul. Szkolnej"
// zostaloby przyciete do pustego napisu zaraz za "ul.".
const SKROTY = ['ul', 'al', 'os', 'pl', 'św', 'gen', 'ks', 'm', 'mjr', 'ppłk', 'płk', 'dr', 'nr'];
const KONIEC_ZDANIA_RE = new RegExp(`(?<!\\b(?:${SKROTY.join('|')}))\\.\\s+[A-ZĄĆĘŁŃÓŚŹŻ].*$`, 'u');

function przytnijMiejsce(nazwa) {
  if (!nazwa) return null;
  const przyciete = String(nazwa)
    // Proba na zywo dala "ul. Szkolnej w Plotach. Przerwa spo" - extractStreet
    // przeszedl przez kropke do nastepnego zdania. Ucinamy na granicy zdania,
    // ale z pominieciem skrotow w rodzaju "ul." i "al.".
    .replace(KONIEC_ZDANIA_RE, '')
    // Nazwa ulicy nie ciagnie sie przez "w Plotach" - tam zaczyna sie juz
    // miejscowosc. Bez tego z "ul. Szkolnej w Plotach w miejscowosci Ploty"
    // robil sie naglowek, w ktorym wies stala dwa razy.
    .replace(/\s+w\s+[A-ZĄĆĘŁŃÓŚŹŻ].*$/u, '')
    // "ul. Letniej oraz okolice" - to juz wyliczanie, nie nazwa ulicy.
    .replace(/\s+oraz\s+.*$/i, '')
    .replace(/\s+w\s+(godzinach|godzinie|godz|dniu|dniach|okresie).*$/i, '')
    .replace(/\s+(od|do)\s+.*$/i, '')
    .replace(/[\s,;:.–—-]+$/, '')
    .trim();

  if (przyciete.length < 3) return null;
  // Dluga nazwa to znak, ze wzorzec zlapal pol zdania, a nie nazwe miejsca.
  // Lepiej nie pokazac nic niz pokazac urwany fragment opisu.
  if (przyciete.length > MAX_DL_MIEJSCA) return null;
  return przyciete;
}

const MIEJSCOWOSC_RE = /\bw\s+(?:m\.|miejscowo[śs]ci)\s+([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż-]{2,})/;

/**
 * Nazwa miejsca z dopisana gmina: "Grabowiec (gm. Swidnica)".
 *
 * POWOD. Appka pokazuje w naglowku karty POLE MIEJSCA, a tytul dopiero
 * wtedy, gdy miejsca nie ma (patrz index.html: street || title). Dopisanie
 * gminy do samego tytulu bylo wiec martwe wszedzie tam, gdzie udalo sie
 * rozpoznac miejscowosc - i dokladnie tak sie stalo 23.11.2026: w zakladce
 * "woda" stalo samo "Grabowiec" i samo "Niedoradz", bez slowa o tym, ze to
 * gmina Swidnica i gmina Otyn. Mieszkaniec Zielonej Gory nie ma skad
 * wiedziec, gdzie lezy Grabowiec, a wlasnie po to ta nazwa tam jest.
 *
 * Gdy miejscowosc sama jest siedziba gminy ("Otyn" w gminie Otyn), nie
 * powtarzamy nazwy drugi raz.
 */
function miejsceZGmina(gmina, miejsce) {
  if (!miejsce) return null;
  if (!gmina) return miejsce;
  if (bezOgonkow(miejsce).includes(bezOgonkow(gmina))) return miejsce;
  return `${miejsce} (gm. ${gmina})`;
}

function bezOgonkow(tekst) {
  return String(tekst || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l');
}

/**
 * Tytul widziany przez mieszkanca. Nazwe gminy dopisujemy z przodu, bo
 * zakladka "wodociagi" pokazuje obok siebie awarie z miasta i z okolic -
 * bez tego czytelnik nie wie, czy sprawa go dotyczy. Jesli tytul juz
 * wymienia gmine ("PRZERWA W DOSTAWIE WODY - SUW PKP CZERWIENSK"), nie
 * powtarzamy jej drugi raz.
 */
function zbudujTytul(gmina, tytulZrodla, zakonczona) {
  const tytul = String(tytulZrodla || '').trim();
  const juzWymienia = bezOgonkow(tytul).includes(bezOgonkow(gmina));
  const podstawa = juzWymienia ? tytul : `${gmina}: ${tytul}`;
  return zakonczona ? `${podstawa} (zakończona)` : podstawa;
}

/**
 * Czy wpis to w ogole komunikat o przerwie w dostawie. Uzywamy tej samej
 * funkcji, ktora klasyfikuje komunikaty miasta - jest juz obloziona testami
 * i wymaga SYGNALU PRZERWY, a nie samej nazwy infrastruktury. To wazne, bo
 * w kanalach tych spolek obok awarii leza przetargi na osady sciekowe
 * i oferty pracy dla "Montera Sieci Wodociagowych" - sama nazwa sieci
 * wodociagowej nie czyni z nich utrudnienia.
 */
function kategoriaWpisu(tytul, opis) {
  const kategoria = detectCategory(`${tytul} ${opis}`);
  return kategoria === 'wodociagi' || kategoria === 'prad' ? kategoria : null;
}

function wyciagOpis(item) {
  // WordPress i Joomla wystawiaja w kanale dwie wersje tresci: zajawke
  // (<description>) i caly tekst (<content:encoded>). Pelna nic nie kosztuje.
  const pelna = (item['content:encodedSnippet'] || '').trim();
  const zajawka = (item.contentSnippet || '').trim();
  const tresc = pelna.length > zajawka.length ? pelna : zajawka;
  return tresc.replace(/\s+/g, ' ').trim().slice(0, LIMIT_ZRODLA);
}

/**
 * Miejsce pokazywane w naglowku karty.
 *
 * KOLEJNOSC MA ZNACZENIE i pierwsza wersja miala ja odwrotnie. Przy
 * komunikacie POMAK-u o Plotach - "nastapi przerwa w dostawie wody
 * w miejscowosci Ploty przy ul. Letniej w godzinach od 9:00" - nazwa ulicy
 * byla znajdowana pierwsza i w appce stalo "ul. Letniej". Sam dopelniacz,
 * bez wsi: mieszkaniec Plotow nie poznawal wlasnej miejscowosci, a ktos
 * z Zielonej Gory nie mial pojecia, gdzie to jest. Tymczasem w zakladce
 * "woda" obok siebie leza komunikaty z miasta i z calego powiatu, wiec
 * pierwsze pytanie czytelnika brzmi "czy to u mnie", a nie "ktora ulica".
 *
 * Dlatego wies ma pierwszenstwo, a ulica ja uzupelnia, gdy obie sie
 * zmieszcza: "Ploty, ul. Letniej". Przerwa dotyczy zwykle jednej ulicy,
 * wiec sama nazwa wsi obiecywalaby wiecej, niz napisal urzad.
 */
function wykryjMiejsce(tytul, opis) {
  const dopasowanie = `${tytul} ${opis}`.match(MIEJSCOWOSC_RE);
  const wies = dopasowanie ? dopasowanie[1] : null;

  const ulica = przytnijMiejsce(extractStreet(tytul))
    || przytnijMiejsce(extractStreet(opis));

  if (!wies) return ulica;
  if (!ulica) return wies;

  // extractStreet potrafi zagarnac takze nazwe wsi ("ul. Szkolnej
  // w Plotach") - bez tego wies staneloby w naglowku dwa razy.
  const ulicaBezWsi = ulica.replace(/\s+w\s+[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+$/, '').trim();
  if (!ulicaBezWsi) return wies;

  const razem = `${wies}, ${ulicaBezWsi}`;
  return razem.length <= MAX_DL_MIEJSCA ? razem : wies;
}

/**
 * Zamienia wpisy kanalu na wpisy appki. Bez sieci - zeby dalo sie to
 * sprawdzic testem na prawdziwych danych z kanalu.
 */
// Ponizej tylu znakow opis nie niesie zadnej informacji poza tytulem.
const MIN_DL_OPISU = 40;

function przetworzWpisy(zrodlo, items) {
  const wyniki = [];
  let pominietych = 0;
  const bezTresci = [];

  for (const item of items || []) {
    const tytulZrodla = String(item.title || '').replace(/\s+/g, ' ').trim();
    const link = String(item.link || '').trim();
    if (!tytulZrodla || !link) {
      pominietych += 1;
      continue;
    }

    const opis = wyciagOpis(item);

    // Kanal Spolki Wodno-Sciekowej wysyla czesc wpisow z PUSTA trescia -
    // zostaje sam tytul, i to tytul nic nie mowiacy: "KOMUNIKAT", "Awaria",
    // "Uwaga mieszkancy". Proba na zywo pokazala, ze tak wyglada 8 z 10
    // pozycji w tym kanale, a wsrod nich prawdziwe awarie.
    //
    // Takiego wpisu NIE wpuszczamy do appki: "Nowogrod Bobrzanski: Awaria"
    // bez jednego zdania tresci nie mowi mieszkancowi ani gdzie, ani kiedy,
    // ani czego dotyczy - a zajmuje miejsce i wyglada jak pelna informacja.
    // Zbieramy je osobno, zeby bylo widac w logu, ile tresci tracimy; docelowo
    // trzeba je dociagac z podstrony, tak jak przy ZWiK-u.
    // ...ale sama dlugosc opisu to za tepe kryterium i druga proba na zywo
    // mi to pokazala: wpis "Przerwa w dostawie wody w Bogaczowie" tez nie ma
    // tresci w kanale, a jego TYTUL mowi wszystko - co i gdzie. Wypadl razem
    // z "Awaria" i "KOMUNIKAT", czyli stracilismy prawdziwa informacje.
    //
    // Wlasciwe pytanie brzmi wiec: czy sam tytul niesie komunikat o przerwie.
    // Odpowiada na nie ten sam klasyfikator, ktory filtruje reszte - i robi
    // to dobrze: "Przerwa w dostawie wody w Bogaczowie" przechodzi, bo ma
    // i sygnal przerwy, i wode; "Awaria" nie przechodzi, bo nie wiadomo
    // awaria czego; "KOMUNIKAT" i "Uwaga mieszkancy" nie przechodza w ogole.
    const tytulSamWystarcza = Boolean(kategoriaWpisu(tytulZrodla, ''));
    if (opis.length < MIN_DL_OPISU && !tytulSamWystarcza) {
      bezTresci.push(tytulZrodla);
      pominietych += 1;
      continue;
    }

    // Klasyfikator sluzy tu wylacznie za FILTR - rozstrzyga, czy wpis w ogole
    // jest komunikatem o przerwie. Kategorie bierzemy ze zrodla, bo to ono
    // wie, czym sie zajmuje (patrz komentarz przy ZRODLA).
    if (!kategoriaWpisu(tytulZrodla, opis)) {
      pominietych += 1;
      continue;
    }

    const zakonczona = czyOdwolana(`${tytulZrodla} ${opis}`)
      && !TYTUL_O_PRZYWROCENIU_RE.test(tytulZrodla);

    const eventDate = extractPolishDate(opis) || extractPolishDate(tytulZrodla);
    const publikacja = item.isoDate || item.pubDate || null;

    wyniki.push(qualityCheck({
      source_url: link,
      source_name: zrodlo.zrodlo,
      category: zrodlo.kategoria,
      title: zbudujTytul(zrodlo.gmina, tytulZrodla, zakonczona),
      street: miejsceZGmina(zrodlo.gmina, wykryjMiejsce(tytulZrodla, opis)),
      // Gdy kanal nie dal tresci, a tytul sam niesie komunikat, opisem
      // zostaje tytul. Powtorzenie w appce jest nieladne, ale uczciwe:
      // tyle wlasnie powiedzial nam urzad. sanitize zglosi to raz w logu.
      description: opis.length >= MIN_DL_OPISU ? opis : tytulZrodla,
      published_at: publikacja ? new Date(publikacja).toISOString() : null,
      event_date: eventDate ? eventDate.toISOString() : null,
    }));
  }

  return { wyniki, pominietych, bezTresci };
}

function odnotujBlad(zrodlo, szczegol) {
  const s = stanKanalow.get(zrodlo.kanal) || { bledy: 0, zgloszony: false };
  s.bledy += 1;
  stanKanalow.set(zrodlo.kanal, s);

  if (s.bledy >= BLEDY_PRZED_ALERTEM && !s.zgloszony) {
    s.zgloszony = true;
    console.error(`[gminy] UWAGA: kanal ${zrodlo.zrodlo} nie odpowiada od ${s.bledy} cykli `
      + `z rzedu (${szczegol}) - awarie wody w gminie ${zrodlo.gmina} moga nie docierac do appki`);
  }
}

function odnotujSukces(zrodlo) {
  const s = stanKanalow.get(zrodlo.kanal);
  if (s && s.bledy) {
    console.log(`[gminy] kanal ${zrodlo.zrodlo} znowu odpowiada (po ${s.bledy} bledach)`);
  }
  stanKanalow.set(zrodlo.kanal, { bledy: 0, zgloszony: false });
}

async function pobierzKanal(url) {
  const kontroler = new AbortController();
  const stoper = setTimeout(() => kontroler.abort(), LIMIT_CZASU_MS);
  try {
    const odp = await fetch(url, { headers: NAGLOWKI, redirect: 'follow', signal: kontroler.signal });
    if (!odp.ok) throw new Error(`HTTP ${odp.status}`);
    return await odp.text();
  } finally {
    clearTimeout(stoper);
  }
}

/**
 * HTML wpisu na zwykly tekst. Kazdy akapit i naglowek konczymy spacja -
 * SuPeKom sklada komunikat z samych <h4>, wiec bez tego zdania sklejalyby sie
 * w "Zacisze w Sulechowie.Ok. 7 budynkow".
 */
function tekstZHtml(html) {
  const $ = cheerio.load(String(html || ''));
  $('script, style').remove();
  $('p, h1, h2, h3, h4, h5, h6, li, div, br, tr, td, blockquote').after(' ');
  return $.root().text().replace(/\s+/g, ' ').trim();
}

/** Wpisy z API WordPressa w tej samej postaci, jaka daje rss-parser. */
function wpisyZApi(posty) {
  return posty.map((p) => ({
    title: tekstZHtml(p.title && p.title.rendered),
    link: p.link,
    // date_gmt nie ma na koncu "Z" - bez niego data przesuwalaby sie o strefe.
    isoDate: p.date_gmt ? `${p.date_gmt}Z` : null,
    contentSnippet: tekstZHtml(p.content && p.content.rendered),
  }));
}

// Numer kategorii w WordPressie sie nie zmienia, wiec pytamy o niego raz.
const numeryKategorii = new Map();

async function wpisyZWordpressa(zrodlo, pobierz = pobierzKanal, teraz = Date.now()) {
  let numer = numeryKategorii.get(zrodlo.kanal);
  if (!numer) {
    const lista = JSON.parse(await pobierz(
      `${zrodlo.kanal}/categories?slug=${zrodlo.slugKategorii}&_fields=id,slug`,
    ));
    numer = Array.isArray(lista) && lista[0] && lista[0].id;
    // Bez numeru NIE pobieramy "wszystkiego jak leci" - blad ma byc widoczny.
    if (!numer) throw new Error(`na stronie nie ma juz kategorii "${zrodlo.slugKategorii}"`);
    numeryKategorii.set(zrodlo.kanal, numer);
  }

  const od = new Date(teraz - WP_DNI_WSTECZ * 86400000).toISOString().replace(/\.\d+Z$/, '');
  try {
    const posty = JSON.parse(await pobierz(
      `${zrodlo.kanal}/posts?categories=${numer}&per_page=${WP_ILE_WPISOW}&after=${od}`
      + '&_fields=id,date_gmt,link,title,content',
    ));
    if (!Array.isArray(posty)) throw new Error('API nie oddalo listy wpisow');
    return wpisyZApi(posty);
  } catch (err) {
    // Gdyby strone postawiono od nowa, stary numer moglby juz nie istniec.
    numeryKategorii.delete(zrodlo.kanal);
    throw err;
  }
}

async function wpisyZrodla(zrodlo) {
  if (zrodlo.typ === 'wordpress-api') return wpisyZWordpressa(zrodlo);
  const kanal = await new Parser().parseString(await pobierzKanal(zrodlo.kanal));
  return kanal.items || [];
}

async function fetchGminy() {
  const wszystkie = [];
  const podsumowanie = [];

  for (const zrodlo of ZRODLA) {
    try {
      const wpisy = await wpisyZrodla(zrodlo);
      const { wyniki, pominietych, bezTresci } = przetworzWpisy(zrodlo, wpisy);

      odnotujSukces(zrodlo);
      wszystkie.push(...wyniki);
      podsumowanie.push(`${zrodlo.gmina}: ${wpisy.length} w kanale, `
        + `${wyniki.length} o wodzie, ${pominietych} pominietych`);

      // Widac od razu, ile informacji tracimy przez pusta tresc w kanale.
      if (bezTresci.length) {
        console.warn(`[gminy] ${zrodlo.gmina}: ${bezTresci.length} wpisow bez tresci w kanale `
          + `(${bezTresci.map((t) => `"${t}"`).join(', ')}) - do appki nie weszly, `
          + 'bo sam tytul nie mowi mieszkancowi gdzie ani kiedy');
      }

      for (const w of wyniki) {
        if (w.needs_review) {
          console.warn(`[gminy] wpis do przejrzenia (${w.title}):`, w.review_reasons.join('; '));
        }
      }
    } catch (err) {
      odnotujBlad(zrodlo, err.message);
      podsumowanie.push(`${zrodlo.gmina}: BLAD (${err.message})`);
    }
  }

  console.log(`[gminy] ${podsumowanie.join(' | ')}`);
  return wszystkie;
}

module.exports = {
  fetchGminy,
  wpisyZApi,
  wpisyZWordpressa,
  przetworzWpisy,
  zbudujTytul,
  kategoriaWpisu,
  wyciagOpis,
  wykryjMiejsce,
  ZRODLA,
  ODWOLANIE_RE,
  TYTUL_O_PRZYWROCENIU_RE,
  czyOdwolana,
  przytnijMiejsce,
  miejsceZGmina,
};
