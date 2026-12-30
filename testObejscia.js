// Czy appka sama obejdzie blokade i czy sama z niej wroci.
//
// Punkt odniesienia to dwie prawdziwe awarie z 30.12.2026:
//   enea - UND_ERR_CONNECT_TIMEOUT, cisza az do timeoutu,
//   otyn - HTTP 403 z LiteSpeeda, niezalezne od naglowka User-Agent.
// Obie wygladaja inaczej, obie znacza to samo: ruch z zagranicy odrzucony.
//
// Testy chodza na PODSTAWIONYM fetchu - zadnej sieci, zadnego czekania.

const {
  pobierzZObejsciem, toWygladaNaBlokade, czasNaProbeBezposrednia,
  adresPrzezPrzekaznik, ustawieniaPrzekaznika, stanObejsc, wyczyscStan,
  ODSTEP_PONOWNEJ_PROBY_MS,
} = require('./pobieranieAwaryjne');

const bledy = [];
let sprawdzonych = 0;
function sprawdz(opis, warunek) {
  sprawdzonych += 1;
  if (!warunek) bledy.push(opis);
}
function rowne(opis, a, b) { sprawdz(`${opis} (bylo: ${a}, oczekiwano: ${b})`, a === b); }

const SRODOWISKO = {
  PRZEKAZNIK_URL: 'https://utrudnienia-zg.pl/przekaznik.php',
  PRZEKAZNIK_HASLO: 'haslo-testowe',
};
const ADRES_ENEI = 'https://wylaczenia.operator.enea.pl/index.php?rejon=1';

/** Podstawiony fetch: oddaje to, co kaze mu scenariusz, i liczy wywolania. */
function udawanyFetch(scenariusz) {
  const wywolania = [];
  const f = async (adres) => {
    wywolania.push(adres);
    const odpowiedz = scenariusz(adres, wywolania.length);
    if (odpowiedz instanceof Error) throw odpowiedz;
    return { status: odpowiedz.status, ok: odpowiedz.status < 400, text: async () => odpowiedz.tekst,
      headers: new Headers(odpowiedz.znacznik ? { 'X-Przekaznik': odpowiedz.znacznik } : {}) };
  };
  f.wywolania = wywolania;
  return f;
}

function bladSieci(kod) {
  const e = new TypeError('fetch failed');
  e.cause = { code: kod };
  return e;
}

// =====================================================================
// 1. Rozpoznanie blokady
// =====================================================================
function testRozpoznanie() {
  sprawdz('timeout polaczenia to blokada',
    toWygladaNaBlokade({ blad: bladSieci('UND_ERR_CONNECT_TIMEOUT') }));
  sprawdz('zerwane polaczenie to blokada',
    toWygladaNaBlokade({ blad: bladSieci('ECONNRESET') }));
  sprawdz('HTTP 403 to blokada', toWygladaNaBlokade({ status: 403 }));
  sprawdz('HTTP 200 to nie blokada', !toWygladaNaBlokade({ status: 200 }));

  // To wazne rozroznienie: 404 i 500 sa problemem TRESCI, nie drogi.
  // Objazd przez przekaznik niczego by nie naprawil, a ukrylby usterke.
  sprawdz('HTTP 404 to NIE blokada', !toWygladaNaBlokade({ status: 404 }));
  sprawdz('HTTP 500 to NIE blokada', !toWygladaNaBlokade({ status: 500 }));
  sprawdz('blad skladni strony to NIE blokada',
    !toWygladaNaBlokade({ blad: new SyntaxError('zly HTML') }));
}

// =====================================================================
// 2. Przejscie na przekaznik - przypadek Enei
// =====================================================================
async function testPrzejsciaEnea() {
  wyczyscStan();
  const f = udawanyFetch((adres) => (adres.includes('przekaznik.php')
    ? { status: 200, tekst: '<h4>Obszar Zielona Góra</h4>' }
    : bladSieci('UND_ERR_CONNECT_TIMEOUT')));

  const w = await pobierzZObejsciem(ADRES_ENEI, { env: SRODOWISKO, fetch: f });
  rowne('po timeoucie tresc przychodzi przekaznikiem', w.droga, 'przekaznik');
  sprawdz('tresc dotarla', w.tekst.includes('Obszar Zielona Góra'));
  rowne('byly dokladnie dwa pobrania: proba i objazd', f.wywolania.length, 2);
  sprawdz('adres przekaznika niesie adres zrodlowy i haslo',
    f.wywolania[1].includes('przekaznik.php')
    && f.wywolania[1].includes(encodeURIComponent(ADRES_ENEI))
    && f.wywolania[1].includes('haslo-testowe'));
  sprawdz('host jest oznaczony jako zablokowany',
    stanObejsc().some((s) => s.host === 'wylaczenia.operator.enea.pl' && s.zablokowany));
}

// =====================================================================
// 3. Przejscie na przekaznik - przypadek Otynia (HTTP 403)
// =====================================================================
async function testPrzejsciaOtyn() {
  wyczyscStan();
  const f = udawanyFetch((adres) => (adres.includes('przekaznik.php')
    ? { status: 200, tekst: '<html>komunikaty gminy</html>' }
    : { status: 403, tekst: '403 Forbidden ... LiteSpeed Web Server' }));

  const w = await pobierzZObejsciem('https://www.otyn.pl/', { env: SRODOWISKO, fetch: f });
  rowne('po 403 tresc przychodzi przekaznikiem', w.droga, 'przekaznik');
  sprawdz('tresc dotarla', w.tekst.includes('komunikaty gminy'));
}

// =====================================================================
// 4. Kolejne pobrania ida juz od razu objazdem
// =====================================================================
async function testBezPowtarzaniaProb() {
  wyczyscStan();
  const f = udawanyFetch((adres) => (adres.includes('przekaznik.php')
    ? { status: 200, tekst: 'tresc' }
    : bladSieci('UND_ERR_CONNECT_TIMEOUT')));

  await pobierzZObejsciem(ADRES_ENEI, { env: SRODOWISKO, fetch: f, teraz: 1000 });
  const poPierwszym = f.wywolania.length;
  await pobierzZObejsciem(ADRES_ENEI, { env: SRODOWISKO, fetch: f, teraz: 2000 });

  rowne('drugie pobranie nie traci czasu na droge bezposrednia',
    f.wywolania.length - poPierwszym, 1);
  sprawdz('drugie pobranie poszlo przekaznikiem',
    f.wywolania[f.wywolania.length - 1].includes('przekaznik.php'));
}

// =====================================================================
// 5. SAMOLECZENIE: po czasie wracamy na droge bezposrednia
// =====================================================================
async function testPowrotuPoUstapieniu() {
  wyczyscStan();
  let blokada = true;
  const f = udawanyFetch((adres) => {
    if (adres.includes('przekaznik.php')) return { status: 200, tekst: 'z przekaznika' };
    return blokada ? bladSieci('UND_ERR_CONNECT_TIMEOUT') : { status: 200, tekst: 'bezposrednio' };
  });

  const start = 1_000_000;
  const w1 = await pobierzZObejsciem(ADRES_ENEI, { env: SRODOWISKO, fetch: f, teraz: start });
  rowne('na poczatku idziemy objazdem', w1.droga, 'przekaznik');

  // Zapora zdjeta, ale nie minal jeszcze czas na ponowna probe.
  blokada = false;
  const w2 = await pobierzZObejsciem(ADRES_ENEI, { env: SRODOWISKO, fetch: f, teraz: start + 60_000 });
  rowne('przed uplywem odstepu nadal objazd', w2.droga, 'przekaznik');

  // Po odstepie appka sama sprawdza droge bezposrednia.
  const w3 = await pobierzZObejsciem(ADRES_ENEI,
    { env: SRODOWISKO, fetch: f, teraz: start + ODSTEP_PONOWNEJ_PROBY_MS + 1 });
  rowne('po odstepie wracamy na droge bezposrednia', w3.droga, 'bezposrednio');
  sprawdz('host przestal byc oznaczony jako zablokowany',
    !stanObejsc().some((s) => s.host === 'wylaczenia.operator.enea.pl' && s.zablokowany));
}

// =====================================================================
// 6. Bez przekaznika zachowanie sie NIE zmienia
// =====================================================================
async function testBezPrzekaznika() {
  wyczyscStan();
  const f = udawanyFetch(() => bladSieci('UND_ERR_CONNECT_TIMEOUT'));
  let zlapany = null;
  try {
    await pobierzZObejsciem(ADRES_ENEI, { env: {}, fetch: f });
  } catch (err) { zlapany = err; }
  sprawdz('bez przekaznika blad leci dalej, tak jak dotad', zlapany !== null);
  rowne('i nie bylo proby objazdu', f.wywolania.length, 1);

  rowne('sam adres bez hasla to nie konfiguracja',
    ustawieniaPrzekaznika({ PRZEKAZNIK_URL: 'https://x.pl/p.php' }), null);
  sprawdz('komplet zmiennych daje konfiguracje',
    ustawieniaPrzekaznika(SRODOWISKO) !== null);
}

// =====================================================================
// 7. Bledy, ktorych objazd NIE naprawi, lecą dalej bez objazdu
// =====================================================================
async function testBledowNieBlokujacych() {
  wyczyscStan();
  const f = udawanyFetch(() => ({ status: 500, tekst: 'blad serwera' }));
  const w = await pobierzZObejsciem(ADRES_ENEI, { env: SRODOWISKO, fetch: f });
  rowne('HTTP 500 zostaje na drodze bezposredniej', w.droga, 'bezposrednio');
  rowne('i nie uruchamia przekaznika', f.wywolania.length, 1);
}

// =====================================================================
function testOdstepu() {
  const stan = { zablokowanyOd: 1000, ostatniaProbaBezposrednia: 1000 };
  sprawdz('tuz po blokadzie nie probujemy od nowa',
    !czasNaProbeBezposrednia(stan, 1000 + 60_000));
  sprawdz('po szesciu godzinach probujemy',
    czasNaProbeBezposrednia(stan, 1000 + ODSTEP_PONOWNEJ_PROBY_MS + 1));
  sprawdz('host, ktory nigdy nie byl zablokowany, zawsze probuje bezposrednio',
    czasNaProbeBezposrednia({ zablokowanyOd: null, ostatniaProbaBezposrednia: 0 }, 99));

  const a = adresPrzezPrzekaznik({ adres: 'https://utrudnienia-zg.pl/p.php', haslo: 'x y' }, ADRES_ENEI);
  sprawdz('haslo ze spacja jest poprawnie zakodowane w adresie', a.includes('h=x+y') || a.includes('h=x%20y'));
}

// =====================================================================
// 8. Blad ma mowic, KTO odmowil (log z 30.12.2026: "HTTP 400" bez powodu)
// =====================================================================
async function bladDla(adres, odpowiedzPrzekaznika) {
  wyczyscStan();
  const f = udawanyFetch((a) => (a.includes('przekaznik.php') ? odpowiedzPrzekaznika : { status: 403, tekst: '' }));
  try {
    await pobierzZObejsciem(adres, { env: SRODOWISKO, fetch: f });
    return { opis: '', f };
  } catch (err) { return { opis: err.message, f }; }
}
async function testOpisuBledow() {
  const OTYN = 'https://www.otyn.pl/';
  const haslo = await bladDla(OTYN, { status: 403, tekst: '403', znacznik: 'odmowa' });
  sprawdz('zle haslo jest nazwane po imieniu', haslo.opis.includes('PRZEKAZNIK_HASLO'));
  const gmina = await bladDla(OTYN, { status: 403, tekst: '<h1>403 Forbidden</h1>', znacznik: 'ok' });
  sprawdz('odmowa gminy nie udaje zlego hasla',
    gmina.opis.includes('odmowil takze przekaznikowi') && !gmina.opis.includes('HASLO'));
  const siec = await bladDla(OTYN, { status: 502, tekst: 'nie udalo sie pobrac: timeout', znacznik: 'blad-zrodla' });
  sprawdz('powod z przekaznika trafia do logu', siec.opis.includes('timeout'));
  sprawdz('haslo nigdy nie trafia do tresci bledu',
    [haslo, gmina, siec].every((b) => !b.opis.includes(SRODOWISKO.PRZEKAZNIK_HASLO)));
  const http = await bladDla('http://www.otyn.pl/', { status: 400, tekst: 'tylko https', znacznik: 'odmowa' });
  rowne('adres http:// w ogole nie idzie na przekaznik', http.f.wywolania.length, 1);
}

(async () => {
  testRozpoznanie();
  await testPrzejsciaEnea();
  await testPrzejsciaOtyn();
  await testBezPowtarzaniaProb();
  await testPowrotuPoUstapieniu();
  await testBezPrzekaznika();
  await testBledowNieBlokujacych();
  testOdstepu();
  await testOpisuBledow();

  if (bledy.length) {
    console.error('BLEDY:');
    for (const b of bledy) console.error('  - ' + b);
    process.exit(1);
  }
  console.log(`Sprawdzono ${sprawdzonych} warunkow, bledow: 0`);
})();
