// Testy zawezania powiadomien do wlasnej okolicy.
//
// NAJWAZNIEJSZY WARUNEK W TYM PLIKU jest pierwszy: kto nie ustawil
// miejsca, dostaje wszystko dokladnie jak dotad. W chwili wdrozenia jest
// takich subskrybentow komplet, wiec blad tutaj uciszylby CALA appke -
// i nikt by tego nie zglosil, bo brak powiadomienia nie rzuca sie w oczy.
//
// Druga rzecz, ktorej tu pilnujemy: wpisy drogowe (ZDW, PZZD) biegna przez
// kilka gmin i musza dochodzic do wszystkich. Zamkniecie drogi pod
// Droszkowem obchodzi kierowce z miasta tak samo jak mieszkanca Zaboru.

const {
  wszystkieGminy, gminyWpisu, gminyZTytuluEnei, pasujeDoMiejsca,
  policzPasujace, oczyscMiejsce, GMINA_MIASTA, MAX_DL_ULICY,
} = require('./miejsca');
const { ZRODLA } = require('./gminy');
const { ZRODLA_CMS } = require('./gminyCms');

// GMINA SPOZA LISTY - WYBIERANA, A NIE WPISANA NA SZTYWNO.
//
// Dwa testy nizej potrzebuja nazwy gminy, ktorej appka NIE zna: jeden
// sprawdza, ze taka gmina nie ucisza powiadomien, drugi - ze nieznany
// obszar Enei znaczy "dotyczy wszystkich". Obie role pelnil wczesniej
// "Sulechów" i bylo to zarzewie cichej awarii testu: w dniu, w ktorym
// Sulechow dostanie wlasne zrodlo i wejdzie na liste gmin, te testy
// zaczna sprawdzac cos dokladnie odwrotnego do tego, po co powstaly.
//
// Dlatego nazwe wybieramy Z LISTY KANDYDATOW, pomijajac te, ktore appka
// juz zna. Gdyby kiedys appka objela je wszystkie, test nie udaje, ze
// przeszedl - mowi wprost, ze trzeba dopisac kolejna nazwe.
const KANDYDACI_SPOZA_LISTY = ['Kargowa', 'Babimost', 'Bojadła', 'Wschowa', 'Szprotawa'];
const GMINA_SPOZA_LISTY = KANDYDACI_SPOZA_LISTY
  .find((g) => !wszystkieGminy().includes(g));

const bledy = [];
let sprawdzonych = 0;

function sprawdz(opis, warunek) {
  sprawdzonych += 1;
  if (!warunek) bledy.push(opis);
}

function rowne(opis, mam, oczekuje) {
  sprawdzonych += 1;
  const a = JSON.stringify(mam);
  const b = JSON.stringify(oczekuje);
  if (a !== b) bledy.push(`${opis} - jest ${a}, powinno byc ${b}`);
}

// --- prawdziwe wpisy, przepisane z produkcji ------------------------------

const MIASTO = {
  source_name: 'UM Zielona Gora', category: 'drogi',
  title: 'Trwa remont na Waryńskiego. Od piątku jedziemy inaczej',
  street: 'ul. Waryńskiego',
  description: 'Od piątku (13 listopada) zmieniona organizacja ruchu w Zielonej Górze.',
};

const WODA_MIASTO = {
  source_name: 'ZWiK Zielona Gora', category: 'wodociagi',
  title: 'Awaria sieci wodociągowej ul. Wojska Polskiego 108',
  street: 'ul. Wojska Polskiego 108',
  description: 'Przerwa w dostawie wody obejmuje ulice: Wojska Polskiego 106, 108, 110.',
};

const CZERWIENSK = {
  source_name: 'POMAK Czerwieńsk', category: 'wodociagi',
  title: 'Czerwieńsk: Przerwa w dostawie wody - Płoty',
  street: 'Płoty',
  description: 'Przerwa w dostawie wody w miejscowości Płoty.',
};

const SWIDNICA = {
  source_name: 'Gmina Świdnica', category: 'wodociagi',
  title: 'Przerwa w dostawie wody w Grabowcu',
  street: 'Grabowiec (gm. Świdnica)',
  description: 'Zakład Usług Komunalnych informuje o przerwie w dostawie wody.',
};

const PRAD_KOTOWICE = {
  source_name: 'Enea Operator', category: 'prad',
  title: 'Obszar Nowogród Bobrzański dzisiaj',
  street: 'Kotowice, ul. Zielonogórska 7',
  description: '9 grudnia 2026 r. w godz. 08:30 - 12:30 miejscowości Kotowice ul. Zielonogórska 7',
};

const PRAD_DWIE_GMINY = {
  source_name: 'Enea Operator', category: 'prad',
  title: 'Obszar Czerwieńsk, Zielona Góra dzisiaj',
  street: 'Czerwieńsk, ul. Kąpielowa 1',
  description: 'miejscowości Czerwieńsk ul. Kąpielowa 1, 2, 3',
};

const DROGA_WOJEWODZKA = {
  source_name: 'ZDW Zielona Gora', category: 'drogi',
  title: 'Remont DW 282 w m. Droszków',
  street: 'DW 282',
  description: 'Remont drogi wojewódzkiej nr 282 na odcinku Droszków - Zabór.',
};

const DROGA_POWIATOWA = {
  source_name: 'PZZD Gorzykowo', category: 'drogi',
  title: 'Zamknięcie drogi powiatowej 1140F',
  street: 'droga powiatowa 1140F',
  description: 'Utrudnienia w ruchu drogowym.',
};

// --- 1. nic sie nie psuje tym, co juz sa ----------------------------------

function testBrakMiejscaNicNieZmienia() {
  const wszystkie = [MIASTO, WODA_MIASTO, CZERWIENSK, SWIDNICA, PRAD_KOTOWICE,
    PRAD_DWIE_GMINY, DROGA_WOJEWODZKA, DROGA_POWIATOWA];

  for (const brak of [null, undefined, {}, { gmina: '' }, { gmina: null, ulica: 'cokolwiek' }]) {
    const ilu = wszystkie.filter((w) => pasujeDoMiejsca(w, brak)).length;
    rowne(`bez ustawionego miejsca przechodza WSZYSTKIE wpisy (${JSON.stringify(brak)})`,
      ilu, wszystkie.length);
  }
}

// --- 2. skad wiadomo, ktorej gminy dotyczy wpis ---------------------------

function testPrzypisanieGmin() {
  rowne('Urząd Miasta to Zielona Góra', gminyWpisu(MIASTO), ['Zielona Góra']);
  rowne('ZWiK to Zielona Góra', gminyWpisu(WODA_MIASTO), ['Zielona Góra']);
  rowne('POMAK to Czerwieńsk', gminyWpisu(CZERWIENSK), ['Czerwieńsk']);
  rowne('Gmina Świdnica to Świdnica', gminyWpisu(SWIDNICA), ['Świdnica']);
  rowne('Enea bierze obszar z tytułu', gminyWpisu(PRAD_KOTOWICE), ['Nowogród Bobrzański']);
  rowne('jeden wpis Enei potrafi dotyczyć dwóch gmin',
    gminyWpisu(PRAD_DWIE_GMINY), ['Czerwieńsk', 'Zielona Góra']);

  // Puste znaczy "dotyczy wszystkich".
  rowne('droga wojewódzka nie ma jednej gminy', gminyWpisu(DROGA_WOJEWODZKA), []);
  rowne('droga powiatowa nie ma jednej gminy', gminyWpisu(DROGA_POWIATOWA), []);
  rowne('nieznane źródło nie ma gminy', gminyWpisu({ source_name: 'Coś nowego' }), []);
  rowne('wpis bez źródła nie wywala funkcji', gminyWpisu({}), []);
  rowne('brak wpisu nie wywala funkcji', gminyWpisu(null), []);

  rowne('ogon "dzisiaj" nie wchodzi do nazwy obszaru',
    gminyZTytuluEnei('Obszar Świdnica dzisiaj'), ['Świdnica']);
  rowne('tytuł bez słowa "Obszar" nic nie daje',
    gminyZTytuluEnei('Wyłączenie prądu - Chynów'), []);
}

// --- 3. lista gmin pochodzi z konfiguracji, nie z recznej tablicy ---------

function testListaGmin() {
  const lista = wszystkieGminy();

  rowne('miasto stoi pierwsze na liście', lista[0], GMINA_MIASTA);
  rowne('lista nie ma powtórzeń', lista.length, new Set(lista).size);

  // SEDNO: kazda gmina z konfiguracji scraperow MUSI byc na liscie.
  // Gdyby ktos dopisal zrodlo i zapomnial o liscie, mieszkancy tej gminy
  // nie mieliby czego wybrac.
  for (const zrodlo of [...ZRODLA, ...ZRODLA_CMS]) {
    sprawdz(`gmina "${zrodlo.gmina}" z konfiguracji jest na liście wyboru`,
      lista.includes(zrodlo.gmina));
  }

  sprawdz(`lista ma sensowną długość (jest ${lista.length})`,
    lista.length >= 4 && lista.length <= 20);
}

// --- 4. zawezanie do gminy -----------------------------------------------

function testZawezanieDoGminy() {
  const mieszkaniecMiasta = { gmina: 'Zielona Góra' };

  sprawdz('mieszkaniec miasta dostaje remont w mieście',
    pasujeDoMiejsca(MIASTO, mieszkaniecMiasta));
  sprawdz('mieszkaniec miasta dostaje awarię wody w mieście',
    pasujeDoMiejsca(WODA_MIASTO, mieszkaniecMiasta));
  sprawdz('mieszkaniec miasta NIE dostaje awarii z Czerwieńska',
    !pasujeDoMiejsca(CZERWIENSK, mieszkaniecMiasta));
  sprawdz('mieszkaniec miasta NIE dostaje wyłączenia w Kotowicach',
    !pasujeDoMiejsca(PRAD_KOTOWICE, mieszkaniecMiasta));

  // Wpis Enei o dwoch gminach ma dojsc do obu.
  sprawdz('wpis o dwóch gminach dochodzi do mieszkańca miasta',
    pasujeDoMiejsca(PRAD_DWIE_GMINY, mieszkaniecMiasta));
  sprawdz('wpis o dwóch gminach dochodzi też do Czerwieńska',
    pasujeDoMiejsca(PRAD_DWIE_GMINY, { gmina: 'Czerwieńsk' }));

  const mieszkaniecSwidnicy = { gmina: 'Świdnica' };
  sprawdz('mieszkaniec Świdnicy dostaje swoją przerwę w dostawie wody',
    pasujeDoMiejsca(SWIDNICA, mieszkaniecSwidnicy));
  sprawdz('mieszkaniec Świdnicy NIE dostaje remontu w mieście',
    !pasujeDoMiejsca(MIASTO, mieszkaniecSwidnicy));
}

// --- 5. drogi dochodza do wszystkich -------------------------------------

function testDrogiDoWszystkich() {
  // Zamkniecie drogi wojewodzkiej obchodzi kazdego, kto nia jezdzi,
  // niezaleznie od tego, gdzie mieszka.
  for (const gmina of wszystkieGminy()) {
    sprawdz(`droga wojewódzka dochodzi do gminy ${gmina}`,
      pasujeDoMiejsca(DROGA_WOJEWODZKA, { gmina }));
    sprawdz(`droga powiatowa dochodzi do gminy ${gmina}`,
      pasujeDoMiejsca(DROGA_POWIATOWA, { gmina }));
  }

  // Nawet gdy uzytkownik podal ulice - bo droga wojewodzka nie ma gminy,
  // wiec warunek ulicy w ogole sie nie wlacza.
  sprawdz('droga dochodzi nawet przy ustawionej ulicy',
    pasujeDoMiejsca(DROGA_WOJEWODZKA, { gmina: 'Zielona Góra', ulica: 'Wojska Polskiego' }));
}

// --- 6. zawezanie do ulicy ------------------------------------------------

function testZawezanieDoUlicy() {
  const naWojska = { gmina: 'Zielona Góra', ulica: 'Wojska Polskiego' };

  sprawdz('awaria na Wojska Polskiego dochodzi',
    pasujeDoMiejsca(WODA_MIASTO, naWojska));
  sprawdz('remont na Waryńskiego NIE dochodzi do kogoś z Wojska Polskiego',
    !pasujeDoMiejsca(MIASTO, naWojska));

  // Odmiana i brak ogonkow maja dzialac - to ten sam silnik, co
  // w wyszukiwarce.
  for (const wariant of ['Wojska Polskiego', 'wojska polskiego', 'Wojska Polskiego 108']) {
    sprawdz(`wariant zapisu "${wariant}" trafia w tę samą awarię`,
      pasujeDoMiejsca(WODA_MIASTO, { gmina: 'Zielona Góra', ulica: wariant }));
  }

  sprawdz('Waryńskiego bez ogonków trafia w remont',
    pasujeDoMiejsca(MIASTO, { gmina: 'Zielona Góra', ulica: 'Warynskiego' }));

  // Pusta ulica znaczy "cala gmina".
  for (const pusta of ['', '   ', null, undefined]) {
    sprawdz(`pusta ulica (${JSON.stringify(pusta)}) znaczy cała gmina`,
      pasujeDoMiejsca(MIASTO, { gmina: 'Zielona Góra', ulica: pusta }));
  }

  // Ulica NIE moze przepuszczac wpisu z innej gminy, choćby nazwa pasowala.
  sprawdz('ulica nie przepuszcza wpisu z innej gminy',
    !pasujeDoMiejsca(PRAD_KOTOWICE, { gmina: 'Zielona Góra', ulica: 'Zielonogórska' }));
}

// --- 7. ogonki i wielkosc liter ------------------------------------------

function testZapisGminy() {
  for (const wariant of ['Zielona Góra', 'zielona góra', 'ZIELONA GORA', 'Zielona Gora']) {
    sprawdz(`gmina zapisana jako "${wariant}" działa tak samo`,
      pasujeDoMiejsca(MIASTO, { gmina: wariant }));
  }
  sprawdz('Świdnica bez ogonków też działa',
    pasujeDoMiejsca(SWIDNICA, { gmina: 'Swidnica' }));
}

// --- 8. czyszczenie tego, co przychodzi z frontu --------------------------

function testOczyszczanie() {
  rowne('gmina spoza listy jest odrzucana',
    oczyscMiejsce({ gmina: 'Warszawa', ulica: 'Marszałkowska' }), null);
  rowne('brak gminy to brak miejsca', oczyscMiejsce({ ulica: 'Wojska Polskiego' }), null);
  rowne('śmieci zamiast obiektu nie wywalają funkcji', oczyscMiejsce('abc'), null);
  rowne('null nie wywala funkcji', oczyscMiejsce(null), null);

  rowne('poprawne miejsce przechodzi',
    oczyscMiejsce({ gmina: 'Zielona Góra', ulica: 'Wojska Polskiego' }),
    { gmina: 'Zielona Góra', ulica: 'Wojska Polskiego' });

  rowne('gmina wraca w kanonicznym zapisie, nie w tym od użytkownika',
    oczyscMiejsce({ gmina: 'zielona gora' }).gmina, 'Zielona Góra');

  rowne('nadmiarowe spacje w ulicy są sprzątane',
    oczyscMiejsce({ gmina: 'Otyń', ulica: '  Wojska   Polskiego  ' }).ulica, 'Wojska Polskiego');

  const dluga = 'X'.repeat(500);
  sprawdz('bardzo długa ulica jest przycinana',
    oczyscMiejsce({ gmina: 'Otyń', ulica: dluga }).ulica.length <= MAX_DL_ULICY);

  // ZNALEZIONE PRZY PROBIE ZLAMANIA WLASNEGO KODU. Ulica krotsza niz trzy
  // znaki nie ma ani jednego slowa, ktore wyszukiwarka bierze pod uwage,
  // wiec dopasowanie nie trafialo w nic i uciszalo czlowiekowi wszystkie
  // powiadomienia - po cichu. Teraz taka ulica znaczy "cala gmina".
  for (const bezsensowna of ['a', 'ul', '  w  ', '.']) {
    rowne(`ulica "${bezsensowna}" jest traktowana jak brak ulicy`,
      oczyscMiejsce({ gmina: 'Zielona Góra', ulica: bezsensowna }).ulica, '');
  }

  // Tez znalezione przy probie zlamania: gmina musi byc tekstem. Obiekt
  // z wlasnym toString() albo tablica przechodzily przez normalizuj().
  for (const nieTekst of [{ toString() { return 'Zielona Góra'; } }, ['Zielona Góra'], 7, true]) {
    rowne(`gmina podana jako ${typeof nieTekst} jest odrzucana`,
      oczyscMiejsce({ gmina: nieTekst, ulica: 'x' }), null);
  }

  rowne('ulica podana jako nie-tekst jest kasowana, a gmina zostaje',
    oczyscMiejsce({ gmina: 'Otyń', ulica: { zle: 1 } }).ulica, '');
}

function testZbytKrotkaUlicaNieUcisza() {
  // Pelna sciezka tego bledu, nie samo czyszczenie: czlowiek wpisuje "ul",
  // zapisujemy przez oczyscMiejsce i sprawdzamy, ze NADAL cos dostaje.
  const woda = {
    source_name: 'ZWiK Zielona Gora', category: 'wodociagi',
    title: 'Awaria sieci wodociągowej', street: 'ul. Wojska Polskiego 108',
    description: 'Przerwa w dostawie wody.',
  };
  const zapisane = oczyscMiejsce({ gmina: 'Zielona Góra', ulica: 'ul' });
  sprawdz('po wpisaniu samego "ul" powiadomienia NIE milkną',
    pasujeDoMiejsca(woda, zapisane));
}

// --- 9. licznik do podgladu ----------------------------------------------

function testLicznik() {
  const wszystkie = [MIASTO, WODA_MIASTO, CZERWIENSK, SWIDNICA, PRAD_KOTOWICE,
    PRAD_DWIE_GMINY, DROGA_WOJEWODZKA, DROGA_POWIATOWA];

  rowne('bez miejsca licznik pokazuje wszystko',
    policzPasujace(wszystkie, null), wszystkie.length);

  // Miasto: remont, awaria wody, wpis Enei o dwoch gminach, dwie drogi.
  rowne('dla miasta licznik liczy właściwe wpisy',
    policzPasujace(wszystkie, { gmina: 'Zielona Góra' }), 5);

  // Z ulica zostaje jedna awaria plus dwie drogi (te dochodza zawsze).
  rowne('ulica dodatkowo zawęża licznik',
    policzPasujace(wszystkie, { gmina: 'Zielona Góra', ulica: 'Wojska Polskiego' }), 3);

  rowne('ulica, której nigdzie nie ma, daje zero poza drogami',
    policzPasujace(wszystkie, { gmina: 'Zielona Góra', ulica: 'Marszałkowska' }), 2);

  rowne('śmieci zamiast listy nie wywalają licznika', policzPasujace(null, {}), 0);
}

function testZnikniętaGmina() {
  // ZNALEZIONE PRZY WLASNEJ PROBIE ZLAMANIA KODU, nie przez test.
  // Gdyby kiedys zniknelo jakies zrodlo, gmina wypadlaby z listy - a ludzie
  // z ta gmina zapisana przestaliby dostawac COKOLWIEK, na zawsze i bez
  // zadnego sygnalu. Nieznana gmina musi wiec znaczyc "bez zawezania".
  const wpis = {
    source_name: 'UM Zielona Gora', category: 'drogi',
    title: 'Remont', street: 'ul. Testowa', description: 'x',
  };
  sprawdz('jest z czego wziąć gminę spoza listy',
    Boolean(GMINA_SPOZA_LISTY));
  sprawdz('gmina spoza listy NIE ucisza powiadomień',
    pasujeDoMiejsca(wpis, { gmina: GMINA_SPOZA_LISTY, ulica: '' }));
  sprawdz('gmina spoza listy nie ucisza nawet z podaną ulicą',
    pasujeDoMiejsca(wpis, { gmina: GMINA_SPOZA_LISTY, ulica: 'Nowa' }));

  // Ale znana gmina ma dalej dzialac normalnie.
  sprawdz('znana gmina dalej zawęża',
    !pasujeDoMiejsca(wpis, { gmina: 'Otyń' }));
}

// --- 10. uwagi z niezaleznego przegladu kodu -----------------------------

function testKoncowkiEnei() {
  // SPRAWDZONE NA ZYWEJ STRONIE ENEI (9.12.2026): kazdy obszar to jedna
  // z naszych szesciu gmin, a miejscowosc pod nim lezy w tej gminie -
  // Kotowice pod "Obszar Nowogród Bobrzański", Wilkanowo pod "Obszar
  // Świdnica", Ługi pod "Obszar Otyń", Racula i Zatonie pod "Obszar
  // Zielona Góra". Przypisywanie gminy z nazwy obszaru jest wiec
  // poprawne; nazwa MIEJSCOWOSCI sluzy tylko naglowkowi wpisu.
  // Pierwsza wersja odcinala z tytulu liste koncowek ("dzisiaj", "jutro",
  // "dzis") i sypala sie na wszystkim poza nia - z "dziś" przez ogonek
  // wlacznie. Wtedy wpis o pradzie nie dochodzil do NIKOGO z ustawionym
  // miejscem. Teraz szukamy znanej gminy na poczatku czlonu.
  const warianty = [
    'Obszar Zielona Góra dzisiaj',
    'Obszar Zielona Góra dziś',
    'Obszar Zielona Góra pojutrze',
    'Obszar Zielona Góra w dniu 10.12.2026',
    'Obszar Zielona Góra (miasto) dzisiaj',
    'Obszar Zielona Góra',
  ];
  for (const tytul of warianty) {
    rowne(`"${tytul}" daje gminę Zielona Góra`, gminyZTytuluEnei(tytul), ['Zielona Góra']);
  }

  rowne('dwa obszary z doklejona koncowka rozdzielaja sie poprawnie',
    gminyZTytuluEnei('Obszar Czerwieńsk, Zielona Góra jutro i pojutrze'),
    ['Czerwieńsk', 'Zielona Góra']);

  // Obszar spoza naszych gmin: PUSTA lista, czyli "dotyczy wszystkich".
  // Nie wolno zwrocic nazwy, ktora nie pasuje do nikogo - to byloby ciche
  // uciszenie kazdego, kto ustawil miejsce.
  rowne('nieznany obszar znaczy "dotyczy wszystkich"',
    gminyZTytuluEnei(`Obszar ${GMINA_SPOZA_LISTY} dzisiaj`), []);
  sprawdz('wpis z nieznanego obszaru dochodzi do kazdego',
    pasujeDoMiejsca({ source_name: 'Enea Operator', title: `Obszar ${GMINA_SPOZA_LISTY} dzisiaj` },
      { gmina: 'Zielona Góra' }));

  // ODWROTNA STRONA TEJ SAMEJ MONETY, dopisana przy pracach nad Sulechowem.
  // Powyzsze sprawdza, ze NIEznany obszar nikogo nie ucisza. Ponizej - ze
  // kazda gmina, ktora JEST na liscie, zostaje z tytulu Enei rozpoznana.
  // Bez tego dolozenie nowej gminy moglo cicho nie zadzialac wlasnie
  // w kategorii "prad": wpis trafialby do wszystkich zamiast do niej.
  for (const gmina of wszystkieGminy()) {
    rowne(`"Obszar ${gmina} dzisiaj" daje gminę ${gmina}`,
      gminyZTytuluEnei(`Obszar ${gmina} dzisiaj`), [gmina]);
    sprawdz(`wpis Enei z obszaru ${gmina} dochodzi do mieszkańca tej gminy`,
      pasujeDoMiejsca({ source_name: 'Enea Operator', title: `Obszar ${gmina} dzisiaj` },
        { gmina }));
  }
}

function testMzkPonadGminami() {
  // MZK to komunikacja AGLOMERACYJNA - linie jezdza do gmin osciennych.
  // Przypiecie go do samego miasta odebraloby mieszkancom wsi cala
  // kategorie MZK, po cichu. Moje wlasne testy nie mialy ani jednego
  // wpisu MZK - to byla najwieksza dziura w pokryciu.
  const mzk = {
    source_name: 'MZK Zielona Gora', category: 'mzk',
    title: 'Zmiana trasy linii 27', street: 'linia 27',
    description: 'Od poniedziałku autobusy linii 27 pojadą objazdem.',
  };
  rowne('MZK nie jest przypisane do jednej gminy', gminyWpisu(mzk), []);
  for (const gmina of wszystkieGminy()) {
    sprawdz(`komunikat MZK dochodzi do gminy ${gmina}`,
      pasujeDoMiejsca(mzk, { gmina }));
  }
  sprawdz('komunikat MZK dochodzi nawet przy ustawionej ulicy',
    pasujeDoMiejsca(mzk, { gmina: 'Świdnica', ulica: 'Wypoczynek' }));
}

function testUlicaBezLiter() {
  // Znaki sterujace, same cyfry i kropki przechodzily przez test
  // "uzytecznych slow" i zapisywaly sie jako prawdziwe zawezenie,
  // po ktorym nie trafial juz zaden wpis poza drogowymi.
  for (const smiec of ['\u0001\u0002\u0003', '1234', '....', '- - -']) {
    rowne(`ulica ${JSON.stringify(smiec)} jest kasowana`,
      oczyscMiejsce({ gmina: 'Otyń', ulica: smiec }).ulica, '');
  }
  // Prawdziwe nazwy, takze z polskimi znakami, maja przechodzic.
  for (const dobra of ['Wojska Polskiego', 'Kąpielowa 1', 'Łąkowa', 'al. Konstytucji 3 Maja']) {
    rowne(`ulica "${dobra}" przechodzi bez zmian`,
      oczyscMiejsce({ gmina: 'Otyń', ulica: dobra }).ulica, dobra);
  }
}

function uruchomTesty() {
  bledy.length = 0;
  sprawdzonych = 0;
  testBrakMiejscaNicNieZmienia();
  testPrzypisanieGmin();
  testListaGmin();
  testZawezanieDoGminy();
  testDrogiDoWszystkich();
  testZawezanieDoUlicy();
  testZapisGminy();
  testOczyszczanie();
  testZbytKrotkaUlicaNieUcisza();
  testLicznik();
  testZnikniętaGmina();
  testKoncowkiEnei();
  testMzkPonadGminami();
  testUlicaBezLiter();
  return { sprawdzonych, bledy };
}

if (require.main === module) {
  const wynik = uruchomTesty();
  for (const b of wynik.bledy) console.error(`  BLAD: ${b}`);
  console.log(`Sprawdzono ${wynik.sprawdzonych} warunkow, bledow: ${wynik.bledy.length}`);
  if (wynik.bledy.length) process.exitCode = 1;
}

module.exports = { uruchomTesty };
