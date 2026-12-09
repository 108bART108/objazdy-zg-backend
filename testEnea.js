// Testy naglowkow wpisow Enei.
//
// PO CO TO POWSTALO. 9.12.2026 w zakladce "prąd" wisialy dwa wylaczenia
// podpisane "ul. Zielonogórska 7" i "ul. Kąpielowa 1". Pierwsze dotyczylo
// Kotowic, drugie Czerwienska - ale zadnej z tych nazw nie bylo widac.
// Mieszkaniec Zielonej Gory czytal nazwe ulicy, ktorej u siebie nie ma,
// i nie mial jak sprawdzic, czy sprawa go dotyczy.
//
// Zrodlem klopotu jest to, ze Enea daje w tytule OBSZAR, a nie
// miejscowosc, i te dwie rzeczy potrafia byc zupelnie inne - wylaczenie
// w Kotowicach siedzi pod naglowkiem "Obszar Nowogród Bobrzański".
//
// Wszystkie ponizsze opisy sa przepisane ze strony Enei (9.12.2026),
// razem z jej skladnia "miejscowości <Nazwa> ul. <...>" - bez "w"
// i bez "m.", wiec wzorzec z gminy.js tutaj nie dziala.

const { miejsceWpisu, wykryjMiejscowosc, MAX_DL_MIEJSCA } = require('./enea');

const bledy = [];
let sprawdzonych = 0;

function rowne(opis, mam, oczekuje) {
  sprawdzonych += 1;
  if (mam !== oczekuje) bledy.push(`${opis} - jest "${mam}", powinno byc "${oczekuje}"`);
}

function sprawdz(opis, warunek) {
  sprawdzonych += 1;
  if (!warunek) bledy.push(opis);
}

function testPrawdziweKomunikaty() {
  rowne('Kotowice pod naglowkiem "Obszar Nowogród Bobrzański"',
    miejsceWpisu('9 grudnia 2026 r. w godz. 08:30 - 12:30 miejscowości Kotowice '
      + 'ul. Zielonogórska 7', 'Obszar Nowogród Bobrzański dzisiaj'),
    'Kotowice, ul. Zielonogórska 7');

  rowne('Czerwieńsk z dluga lista numerow',
    miejsceWpisu('9 grudnia 2026 r. w godz. 08:30 - 13:30 miejscowości Czerwieńsk '
      + 'ul. Kąpielowa 1, 2, 3, 4, 5, 6, Krótka 1, 2, 3, 4, 5', 'Obszar Czerwieńsk dzisiaj'),
    'Czerwieńsk, ul. Kąpielowa 1');

  rowne('Ługi pod naglowkiem "Obszar Otyń"',
    miejsceWpisu('14 grudnia 2026 r. w godz. 13:00 - 16:00 miejscowości Ługi '
      + 'ul. Tulipanowa 3B', 'Obszar Otyń'),
    'Ługi, ul. Tulipanowa 3B');

  // Nazwa miejscowosci z dwoch slow musi przejsc w calosci.
  rowne('dwuczlonowa nazwa miejscowosci nie jest ucinana',
    miejsceWpisu('9 grudnia 2026 r. miejscowości Nowogród Bobrzański ul. Słowackiego 12',
      'Obszar Nowogród Bobrzański'),
    'Nowogród Bobrzański, ul. Słowackiego 12');
}

function testBezUlicy() {
  // NAJGORSZY Z DAWNYCH PRZYPADKOW. Gdy Enea podaje dzialke zamiast ulicy,
  // extractStreet zwraca null - a appka pokazuje wtedy goly tytul, czyli
  // "Obszar Świdnica dzisiaj". Teraz zostaje przynajmniej miejscowosc.
  rowne('wylaczenie na dzialce pokazuje miejscowosc, nie obszar',
    miejsceWpisu('9 grudnia 2026 r. w godz. 13:00 - 16:00 miejscowości Wilkanowo '
      + 'działka 199/2', 'Obszar Świdnica dzisiaj'),
    'Wilkanowo');
}

function testBrakMiejscowosci() {
  // Gdy Enea nie poda miejscowosci, zachowanie ma zostac takie jak dawniej:
  // sama ulica, a gdy i jej nie ma - null, czyli appka pokaze tytul.
  rowne('bez slowa "miejscowości" zostaje sama ulica',
    miejsceWpisu('9 grudnia 2026 r. w godz. 08:30 - 12:30 ul. Zielonogórska 7',
      'Obszar Nowogród Bobrzański'),
    'ul. Zielonogórska 7');

  rowne('bez miejscowosci i bez ulicy zwracamy null',
    miejsceWpisu('9 grudnia 2026 r. prace planowe', 'Obszar Otyń'),
    null);

  rowne('pusty opis nie wywala funkcji',
    wykryjMiejscowosc(''), null);
  rowne('brak opisu nie wywala funkcji',
    wykryjMiejscowosc(undefined), null);
}

function testBezPowtorzen() {
  // Gdy nazwa miejscowosci naprawde siedzi juz w nazwie ulicy, nie
  // powtarzamy jej.
  rowne('nie powtarzamy miejscowosci obecnej juz w ulicy',
    miejsceWpisu('9 grudnia 2026 r. miejscowości Ługi ul. Ługi 3', 'Obszar Otyń'),
    'ul. Ługi 3');

  // UWAGA, TO NIE JEST POWTORZENIE. Ulica Świdnicka w Świdnicy to dwie
  // rozne nazwy, a nie ta sama dwa razy - ulica o tej nazwie moze lezec
  // takze w innej miejscowosci, wiec obie musza zostac.
  rowne('ulica podobna do nazwy miejscowosci nie jest uznawana za powtorzenie',
    miejsceWpisu('9 grudnia 2026 r. miejscowości Świdnica ul. Świdnicka 4', 'Obszar Świdnica'),
    'Świdnica, ul. Świdnicka 4');
}

function testDlugoscNaglowka() {
  // Naglowek musi sie zmiescic na telefonie. W praktyce extractStreet sam
  // przycina nazwe ulicy do okolo 35 znakow, wiec do limitu dochodzi
  // rzadko - ale gdy juz dojdzie, wazniejsza jest miejscowosc niz numer
  // ulicy: bez miejscowosci mieszkaniec nie wie nawet, czy sprawa go
  // dotyczy, a bez numeru wie przynajmniej tyle.
  const wynik = miejsceWpisu(
    '9 grudnia 2026 r. miejscowości Kolonia-Siedliskowo Dolne '
    + 'ul. Bohaterów Westerplatte od 44 do 46A',
    'Obszar Otyń');
  sprawdz(`po przekroczeniu limitu zostaje sama miejscowosc (wyszlo "${wynik}")`,
    !wynik.includes('ul.'));

  // Nazwa z myslnikiem ma wejsc w calosci. Pierwsza wersja wzorca konczyla
  // ja na myslniku i do appki trafialo "Kolonia-".
  rowne('nazwa z myslnikiem nie urywa sie na myslniku',
    wykryjMiejscowosc('9 grudnia 2026 r. miejscowości Kolonia-Siedlisko ul. Krótka 1'),
    'Kolonia-Siedlisko');

  // Na prawdziwych komunikatach limit ma sie w ogole nie wlaczac.
  for (const [opis, tytul] of [
    ['9 grudnia 2026 r. miejscowości Kotowice ul. Zielonogórska 7', 'Obszar Nowogród Bobrzański'],
    ['9 grudnia 2026 r. miejscowości Czerwieńsk ul. Kąpielowa 1, 2, 3', 'Obszar Czerwieńsk'],
    ['9 grudnia 2026 r. miejscowości Kotowice ul. Bohaterów Westerplatte od 44 do 46A',
      'Obszar Nowogród Bobrzański'],
  ]) {
    const w = miejsceWpisu(opis, tytul);
    sprawdz(`prawdziwy naglowek miesci sie w ${MAX_DL_MIEJSCA} zn.: "${w}" (${w.length})`,
      w.length <= MAX_DL_MIEJSCA && w.includes(','));
  }
}

function uruchomTesty() {
  bledy.length = 0;
  sprawdzonych = 0;
  testPrawdziweKomunikaty();
  testBezUlicy();
  testBrakMiejscowosci();
  testBezPowtorzen();
  testDlugoscNaglowka();
  return { sprawdzonych, bledy };
}

if (require.main === module) {
  const wynik = uruchomTesty();
  for (const b of wynik.bledy) console.error(`  BLAD: ${b}`);
  console.log(`Sprawdzono ${wynik.sprawdzonych} warunkow, bledow: ${wynik.bledy.length}`);
  if (wynik.bledy.length) process.exitCode = 1;
}

module.exports = { uruchomTesty };
