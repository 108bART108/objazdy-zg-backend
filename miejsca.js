// MOJE MIEJSCE - zawezanie powiadomien do wlasnej okolicy.
//
// PO CO TO POWSTALO. Appka obsluguje Zielona Gore i piec gmin osciennych.
// Mieszkaniec miasta dostawal powiadomienia o awariach w Kotowicach,
// mieszkaniec Wilkanowa o remontach na Wyszynskiego. 9.12.2026 wlasciciel
// zglosil to wprost: "nie chce powiadomien o sytuacji w [innej
// miejscowosci], trzeba utworzyc filtr".
//
// ZASADA, KTORA RZADZI CALYM TYM PLIKIEM: filtr dotyczy WYLACZNIE
// powiadomien. Lista w appce pokazuje dalej cala okolice. Gdyby filtr
// obejmowal takze liste, ktos ustawia "Wilkanowo", wchodzi do appki
// i widzi pustke - a wszedl zobaczyc, co sie w ogole dzieje.
//
// DLACZEGO GMINA Z LISTY, A NIE WPISANA RECZNIE. Polska odmiana rozbija
// dopasowanie tekstowe: "Zielona Góra" wpisane w wyszukiwarke nie znajduje
// dzis NICZEGO, bo w komunikatach stoi "w Zielonej Górze", a prog obcinania
// koncowek (4 znaki) nie pozwala sprowadzic "Góra" i "Górze" do wspolnego
// rdzenia. Przy wyborze z listy ten problem znika calkowicie - gmina jest
// wartoscia ze slownika, a nie tekstem do zgadywania. Ulica zostaje
// tekstem, bo nazw sa setki, ale tam odmiana szkodzi duzo mniej.

const { ZRODLA } = require('./gminy');
const { ZRODLA_CMS } = require('./gminyCms');
const { pasuje, normalizuj, uzyteczneSlowa } = require('./szukanie');

const GMINA_MIASTA = 'Zielona Góra';

// Zrodla opisujace samo miasto. Te nazwy sa stale i wpisane wprost
// w scraperach, wiec i tu stoja wprost.
const ZRODLA_MIEJSKIE = new Set([
  'UM Zielona Gora',
  'ZWiK Zielona Gora',
  'ZWiK',
]);

// MZK CELOWO NIE MA TU MIEJSCA, mimo ze nazywa sie "MZK Zielona Gora".
//
// Komunikacja jest aglomeracyjna - linie jezdza do gmin osciennych, wiec
// zmiana trasy obchodzi tak samo mieszkanca wsi, jak miasta. Gdyby MZK
// bylo przypiete do samego miasta, kazdy, kto ustawil inna gmine,
// straciłby CALA kategorie MZK, po cichu i bez sygnalu.
//
// Dlatego MZK wpada do tego samego worka, co drogi wojewodzkie
// i powiatowe: brak przypisanej gminy, czyli "dotyczy wszystkich".
// Wskazane w niezaleznym przegladzie kodu - moje wlasne testy nie mialy
// ani jednego wpisu MZK, co bylo najwieksza dziura w pokryciu.
const ZRODLA_PONAD_GMINAMI = new Set([
  'MZK Zielona Gora',
]);

// Mapa "nazwa zrodla -> gmina" budowana Z KONFIGURACJI SCRAPEROW, a nie
// przepisana recznie. Dojdzie nowa gmina do gminy.js albo gminyCms.js
// i pojawi sie tutaj sama. Reczna kopia tej listy rozjechalaby sie
// z rzeczywistoscia przy pierwszym nowym zrodle.
const GMINA_PO_ZRODLE = new Map();
for (const zrodlo of [...ZRODLA, ...ZRODLA_CMS]) {
  if (zrodlo.zrodlo && zrodlo.gmina) GMINA_PO_ZRODLE.set(zrodlo.zrodlo, zrodlo.gmina);
}

/**
 * Pelna lista gmin w zasiegu appki - to, co widzi uzytkownik na liscie
 * wyboru. Miasto pierwsze, bo tam mieszka wiekszosc; reszta alfabetycznie.
 */
function wszystkieGminy() {
  const pozostale = [...new Set(GMINA_PO_ZRODLE.values())]
    .filter((g) => g !== GMINA_MIASTA)
    .sort((a, b) => a.localeCompare(b, 'pl'));
  return [GMINA_MIASTA, ...pozostale];
}

// Enea nie ma osobnego zrodla na gmine - obszar siedzi w tytule wpisu:
// "Obszar Czerwieńsk, Zielona Góra dzisiaj". Jeden wpis potrafi dotyczyc
// DWOCH gmin naraz, dlatego wszystko ponizej operuje na listach, a nie
// na pojedynczej nazwie.
const TYTUL_OBSZARU_RE = /^\s*obszar\s+(.+?)\s*$/i;

/**
 * Nazwy gmin wyciagniete z tytulu Enei.
 *
 * NIE ODCINAMY KONCOWEK Z LISTY, TYLKO SZUKAMY ZNANEJ GMINY NA POCZATKU.
 *
 * Pierwsza wersja miala liste koncowek do usuniecia ("dzisiaj", "jutro",
 * "dzis") i na tym polegala. Niezalezny przeglad kodu pokazal, ze to sie
 * sypie na wszystkim, czego na liscie nie ma: "dziś" z ogonkiem,
 * "pojutrze", "w dniu 10.12.2026", "(miasto)". Wtedy funkcja zwracala
 * nazwe, ktora nie pasuje do ZADNEJ gminy - czyli wpis o wylaczeniu pradu
 * nie dochodzil do nikogo, kto ustawil miejsce. Cicho.
 *
 * Teraz kazdy czlon porownujemy z lista znanych gmin: jesli zaczyna sie
 * od nazwy gminy, bierzemy te gmine i reszta czlonu nas nie obchodzi.
 * Gdy zaden czlon nie trafia w znana gmine, zwracamy PUSTA liste - czyli
 * "dotyczy wszystkich", zgodnie z zasada obowiazujaca w calym tym pliku.
 * Blad w te strone znaczy "przyszlo cos zbednego"; w druga znaczy cisze.
 */
function gminyZTytuluEnei(tytul) {
  const dopasowanie = String(tytul || '').match(TYTUL_OBSZARU_RE);
  if (!dopasowanie) return [];

  const znane = wszystkieGminy();
  const znalezione = [];

  for (const czesc of dopasowanie[1].split(',')) {
    const znormalizowana = normalizuj(czesc);
    if (!znormalizowana) continue;
    const gmina = znane.find((g) => znormalizowana.startsWith(normalizuj(g)));
    if (gmina && !znalezione.includes(gmina)) znalezione.push(gmina);
  }

  return znalezione;
}

/**
 * Ktorych gmin dotyczy wpis.
 *
 * PUSTA LISTA ZNACZY "DOTYCZY WSZYSTKICH" i jest to decyzja, nie
 * niedopatrzenie. Drogi wojewodzkie i powiatowe biegna przez kilka gmin
 * naraz - zamkniecie DW 282 pod Droszkowem obchodzi tak samo kierowce
 * z miasta, jak z Zaboru. Blad w te strone znaczy "przyszlo powiadomienie,
 * ktore mnie nie dotyczy"; blad w druga znaczy "nie przyszlo takie, ktore
 * mnie dotyczylo" - a tego drugiego nikt nie zauwazy.
 */
function gminyWpisu(wpis) {
  const zrodlo = String((wpis && wpis.source_name) || '').trim();

  const zKonfiguracji = GMINA_PO_ZRODLE.get(zrodlo);
  if (zKonfiguracji) return [zKonfiguracji];

  if (ZRODLA_PONAD_GMINAMI.has(zrodlo)) return [];
  if (ZRODLA_MIEJSKIE.has(zrodlo)) return [GMINA_MIASTA];

  if (/^enea/i.test(zrodlo)) return gminyZTytuluEnei(wpis && wpis.title);

  // ZDW, PZZD i wszystko, czego nie znamy.
  return [];
}

/**
 * Czy wpis pasuje do miejsca wybranego przez uzytkownika.
 *
 * miejsce: { gmina, ulica } - oba pola moga byc puste.
 *
 * KOLEJNOSC WARUNKOW JEST TU ISTOTNA. Pierwszy warunek decyduje o tym, ze
 * nic sie nie psuje istniejacym subskrybentom: kto nie ustawil miejsca,
 * dostaje wszystko dokladnie jak dotad.
 */
// Zbior znormalizowanych nazw gmin, zeby nie przeliczac go przy kazdym
// wpisie i kazdym subskrybencie.
let znaneGminy = null;
function czyZnanaGmina(nazwa) {
  if (!znaneGminy) znaneGminy = new Set(wszystkieGminy().map(normalizuj));
  return znaneGminy.has(normalizuj(nazwa));
}

function pasujeDoMiejsca(wpis, miejsce) {
  if (!miejsce || !miejsce.gmina) return true;

  // GMINA, KTOREJ JUZ NIE MA NA LISCIE, ZNACZY "BEZ ZAWEZANIA".
  //
  // Gdyby kiedys zniknelo jakies zrodlo, gmina wypadlaby z listy - a ludzie,
  // ktorzy mieli ja zapisana, przestaliby dostawac COKOLWIEK. Na zawsze
  // i bez zadnego sygnalu, bo brak powiadomienia niczym sie nie objawia.
  // Lepiej, zeby dostali wiecej, niz chcieli, i sami to poprawili.
  if (!czyZnanaGmina(miejsce.gmina)) return true;

  const gminyTegoWpisu = gminyWpisu(wpis);

  // Wpis bez przypisanej gminy dotyczy calej okolicy - patrz komentarz
  // przy gminyWpisu.
  if (!gminyTegoWpisu.length) return true;

  const szukana = normalizuj(miejsce.gmina);
  const trafionaGmina = gminyTegoWpisu.some((g) => normalizuj(g) === szukana);
  if (!trafionaGmina) return false;

  // Gmina sie zgadza. Ulica jest nieobowiazkowa - jej brak znaczy
  // "cala gmina".
  if (!miejsce.ulica || !String(miejsce.ulica).trim()) return true;

  return pasuje(wpis, miejsce.ulica);
}

/**
 * Ile wpisow z podanej listy trafiloby do uzytkownika z takim miejscem.
 * Sluzy podgladowi przy zapisie ("pasuje do N wpisow z ostatniego
 * miesiaca") - bo nietrafione powiadomienie jest niewidoczne i czlowiek
 * musi zobaczyc wynik OD RAZU, a nie odkryc go po miesiacu ciszy.
 */
function policzPasujace(wpisy, miejsce) {
  if (!Array.isArray(wpisy)) return 0;
  return wpisy.filter((w) => pasujeDoMiejsca(w, miejsce)).length;
}

/**
 * Ile wpisow trafia dzieki SAMEMU dopasowaniu gminy i ulicy, z pominieciem
 * tych, ktore i tak dochodza do wszystkich (drogi wojewodzkie i powiatowe).
 *
 * PO CO OSOBNA LICZBA. Podglad mial ostrzegac, gdy ulica jest wpisana
 * blednie i nic nie trafia. Ale wpisy drogowe pasuja ZAWSZE, wiec laczny
 * licznik prawie nigdy nie pokazywal zera - i ostrzezenie, ktore mialo
 * ratowac czlowieka przed miesiacem ciszy, w praktyce nie zapalaloby sie
 * nigdy. Zlapane dopiero testem w przegladarce, bo na papierze liczba
 * wygladala sensownie.
 */
function policzPrzypisane(wpisy, miejsce) {
  if (!Array.isArray(wpisy)) return 0;
  return wpisy.filter(
    (w) => gminyWpisu(w).length > 0 && pasujeDoMiejsca(w, miejsce)
  ).length;
}

/**
 * Obie liczby w JEDNYM przebiegu.
 *
 * Osobne policzPasujace i policzPrzypisane robily dwa pelne przejscia
 * z pelnym dopasowaniem tekstowym po kazdym wpisie - a to najdrozsza
 * publiczna trasa w appce, wolana przy pisaniu w polu ulicy. Pomiar
 * w niezaleznym przegladzie: okolo 50 ms procesora na zapytanie przy 168
 * wpisach. Serwer jest jednowatkowy, wiec kazde inne zapytanie czeka.
 */
function policzMiejsca(wpisy, miejsce) {
  if (!Array.isArray(wpisy)) return { pasuje: 0, przypisane: 0 };

  let pasuje = 0;
  let przypisane = 0;
  for (const wpis of wpisy) {
    if (!pasujeDoMiejsca(wpis, miejsce)) continue;
    pasuje += 1;
    if (gminyWpisu(wpis).length > 0) przypisane += 1;
  }
  return { pasuje, przypisane };
}

/**
 * Sprowadza to, co przyszlo z frontu, do czystego miejsca - albo do null,
 * gdy uzytkownik miejsca nie ustawil. Gmina MUSI byc jedna z listy:
 * front wysyla wartosc wybrana z listy, wiec cokolwiek innego oznacza
 * blad albo probe obejscia, a nie literowke do poprawienia.
 */
const MAX_DL_ULICY = 80;

function oczyscMiejsce(surowe) {
  if (!surowe || typeof surowe !== 'object') return null;
  if (typeof surowe.gmina !== 'string') return null;

  const gmina = wszystkieGminy().find((g) => normalizuj(g) === normalizuj(surowe.gmina));
  if (!gmina) return null;

  const podana = typeof surowe.ulica === 'string' ? surowe.ulica : '';
  const ulica = podana.replace(/\s+/g, ' ').trim().slice(0, MAX_DL_ULICY);

  // ULICA ZBYT KROTKA, ZEBY COKOLWIEK ZNACZYC, JEST KASOWANA.
  //
  // Wyszukiwarka pomija slowa krotsze niz trzy znaki ("w", "ul", "a"),
  // bo pasowalyby do wszystkiego. Gdyby taka ulica zostala zapisana,
  // dopasowanie nie znalazloby ZADNEGO slowa i uciszyloby czlowiekowi
  // cale powiadomienia - po cichu, bo brak powiadomienia niczym sie
  // nie objawia. Sprawdzone: ulica "ul" ucinala wszystko.
  //
  // Dlatego traktujemy ja jak brak ulicy, czyli "cala gmina". Blad w te
  // strone znaczy "dostales wiecej, niz chciales" i widac go od razu.
  if (!uzyteczneSlowa(ulica).length) return { gmina, ulica: '' };

  // Nazwa ulicy MUSI miec w sobie litery. Znaki sterujace, same cyfry albo
  // dlugi ciag znakow spoza alfabetu przechodzily przez test "uzytecznych
  // slow" i zapisywaly sie jako prawdziwe zawezenie - po ktorym nie trafial
  // juz zaden wpis poza drogowymi. Wskazane w niezaleznym przegladzie kodu.
  if (!/\p{L}{2,}/u.test(ulica)) return { gmina, ulica: '' };

  return { gmina, ulica };
}

module.exports = {
  wszystkieGminy,
  gminyWpisu,
  gminyZTytuluEnei,
  pasujeDoMiejsca,
  policzPasujace,
  policzPrzypisane,
  policzMiejsca,
  oczyscMiejsce,
  GMINA_MIASTA,
  MAX_DL_ULICY,
};
