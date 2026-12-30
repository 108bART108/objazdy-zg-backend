// Pobieranie z automatycznym objazdem przez przekaznik.
//
// SKAD SIE WZIELO
// ---------------
// 30.12.2026 sonda nr 15 pokazala, ze dwa zrodla nie przyjmuja ruchu
// z Rendera, bo ten stoi za granica:
//
//   enea  - DNS sie rozwiazuje (91.233.18.65 i 91.233.18.110), ale TLS
//           nie nawiazuje sie wcale; polaczenie ginie w timeoucie po
//           10,5 s z kodem UND_ERR_CONNECT_TIMEOUT. Pakiety sa porzucane
//           w ciszy, czyli odrzuca je zapora, a nie serwer.
//   otyn  - serwer odpowiada w 56 ms i zwraca gole HTTP 403 z LiteSpeeda,
//           TAK SAMO po usunieciu nazwy bota z naglowka. Blokada nie
//           dotyczy tego, za kogo sie podajemy, tylko tego, skad pukamy.
//
// Kategoria "prad" byla przez to pusta niemal trzynascie dni, a nikt sie
// o tym nie dowiedzial.
//
// JAK DZIALA OBEJSCIE
// -------------------
// Najpierw zawsze probujemy drogi bezposredniej. Dopiero gdy zawiedzie
// w sposob charakterystyczny dla BLOKADY - cisza do timeoutu, zerwane
// polaczenie albo 403 - siegamy po przekaznik na polskim hostingu
// (przekaznik/przekaznik.php). Host zostaje wtedy oznaczony jako
// zablokowany i kolejne pobrania ida od razu objazdem, zeby nie tracic
// 10 sekund na cykl.
//
// Co ODSTEP_PONOWNEJ_PROBY_MS wracamy jednak do drogi bezposredniej.
// Blokady bywaja zdejmowane i appka ma to zauwazyc SAMA, bez niczyjej
// interwencji - tak samo jak sama zauwazyla, ze ich nie ma.
//
// Bez skonfigurowanego przekaznika modul zachowuje sie dokladnie tak jak
// zwykly fetch: blad leci dalej do wolajacego.

const ODSTEP_PONOWNEJ_PROBY_MS = 6 * 3600 * 1000;   // co 6 h sprawdzamy, czy blokada ustapila
const LIMIT_CZASU_MS = 25000;

// Bledy sieciowe, ktore wygladaja na BLOKADE, a nie na usterke strony.
// 404 czy 500 tu nie naleza - przekaznik by ich nie naprawil, bo problem
// jest po stronie tresci, a nie drogi.
const KODY_BLOKADY = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
]);

const STATUSY_BLOKADY = new Set([403, 451]);

/** Stan hostow: host -> { zablokowanyOd, ostatniaProbaBezposrednia }. */
const stanHostow = new Map();

function stanHosta(host) {
  if (!stanHostow.has(host)) {
    stanHostow.set(host, { zablokowanyOd: null, ostatniaProbaBezposrednia: 0 });
  }
  return stanHostow.get(host);
}

function ustawieniaPrzekaznika(env = process.env) {
  const adres = String(env.PRZEKAZNIK_URL || '').trim();
  const haslo = String(env.PRZEKAZNIK_HASLO || '').trim();
  return adres && haslo ? { adres, haslo } : null;
}

/** Czy ten blad/odpowiedz wyglada na blokade, ktora obejdzie przekaznik. */
function toWygladaNaBlokade({ blad, status }) {
  if (status != null) return STATUSY_BLOKADY.has(status);
  if (!blad) return false;
  const kod = (blad.cause && blad.cause.code) || blad.code || '';
  if (KODY_BLOKADY.has(kod)) return true;
  // AbortError z naszego limitu czasu to tez cisza po drugiej stronie.
  return blad.name === 'AbortError' || blad.name === 'TimeoutError';
}

/** Czy wolno teraz sprobowac drogi bezposredniej. */
function czasNaProbeBezposrednia(stan, teraz = Date.now()) {
  if (!stan.zablokowanyOd) return true;
  return teraz - stan.ostatniaProbaBezposrednia >= ODSTEP_PONOWNEJ_PROBY_MS;
}

function adresPrzezPrzekaznik(przekaznik, adres) {
  const u = new URL(przekaznik.adres);
  u.searchParams.set('u', adres);
  u.searchParams.set('h', przekaznik.haslo);
  return u.toString();
}

/**
 * KTO odmowil: nasz przekaznik (np. zle haslo) czy strona zrodlowa za nim.
 * Oba przypadki moga miec ten sam numer 403, a naprawia sie je inaczej.
 */
function opisBleduPrzekaznika(wynik, host) {
  if (wynik.znacznik === 'ok') {
    return `${host} odmowil takze przekaznikowi: HTTP ${wynik.status}`;
  }
  if (wynik.znacznik === 'odmowa' && wynik.tekst.trim() === '403') {
    return `przekaznik odrzucil haslo (HTTP ${wynik.status}) - sprawdz PRZEKAZNIK_HASLO`;
  }
  if (wynik.znacznik) {
    return `przekaznik oddal HTTP ${wynik.status} dla ${host}: ${wynik.tekst.trim()}`;
  }
  return `przekaznik oddal HTTP ${wynik.status} dla ${host}`;
}

async function jednoPobranie(adres, naglowki, fetchImpl) {
  const sterownik = new AbortController();
  const stoper = setTimeout(() => sterownik.abort(), LIMIT_CZASU_MS);
  try {
    const odp = await fetchImpl(adres, { headers: naglowki, redirect: 'follow', signal: sterownik.signal });
    const tekst = await odp.text();
    const znacznik = (odp.headers && odp.headers.get && odp.headers.get('x-przekaznik')) || '';
    return { status: odp.status, ok: odp.ok, tekst, znacznik };
  } finally {
    clearTimeout(stoper);
  }
}

/**
 * Pobiera adres, w razie blokady obchodzac go przekaznikiem.
 *
 * @returns {Promise<{tekst: string, status: number, droga: 'bezposrednio'|'przekaznik'}>}
 * @throws gdy obie drogi zawioda albo przekaznika nie ma
 */
async function pobierzZObejsciem(adres, opcje = {}) {
  const naglowki = opcje.naglowki || {};
  const env = opcje.env || process.env;
  const fetchImpl = opcje.fetch || fetch;
  const teraz = opcje.teraz || Date.now();
  const host = new URL(adres).hostname;
  const stan = stanHosta(host);
  const przekaznik = ustawieniaPrzekaznika(env);

  let bladBezposredni = null;

  if (czasNaProbeBezposrednia(stan, teraz)) {
    stan.ostatniaProbaBezposrednia = teraz;
    try {
      const wynik = await jednoPobranie(adres, naglowki, fetchImpl);
      if (!toWygladaNaBlokade({ status: wynik.status })) {
        if (stan.zablokowanyOd) {
          console.log(`[obejscie] ${host}: blokada ustapila, wracam na droge bezposrednia`);
          stan.zablokowanyOd = null;
        }
        return { ...wynik, droga: 'bezposrednio' };
      }
      bladBezposredni = new Error(`HTTP ${wynik.status}`);
    } catch (err) {
      if (!toWygladaNaBlokade({ blad: err })) throw err;
      bladBezposredni = err;
    }

    if (!stan.zablokowanyOd) {
      stan.zablokowanyOd = teraz;
      console.warn(`[obejscie] ${host}: droga bezposrednia zablokowana (${bladBezposredni.message}) `
        + `- ${przekaznik ? 'przechodze na przekaznik' : 'BRAK PRZEKAZNIKA, zrodlo bedzie milczec'}`);
    }
  }

  if (!przekaznik) {
    throw bladBezposredni || new Error(`host ${host} zablokowany, a przekaznik nie jest skonfigurowany`);
  }

  // Przekaznik przyjmuje wylacznie https. Bez tego warunku zapasowy adres
  // "http://" dawal mylace HTTP 400, ktore zaslanialo prawdziwy powod.
  if (new URL(adres).protocol !== 'https:') {
    throw bladBezposredni || new Error(`${host}: przekaznik obsluguje tylko https`);
  }

  const wynik = await jednoPobranie(adresPrzezPrzekaznik(przekaznik, adres), naglowki, fetchImpl);
  if (!wynik.ok) {
    throw new Error(opisBleduPrzekaznika(wynik, host));
  }
  return { ...wynik, droga: 'przekaznik' };
}

/** Do podgladu w panelu i w testach. */
function stanObejsc() {
  return [...stanHostow.entries()].map(([host, s]) => ({
    host,
    zablokowany: Boolean(s.zablokowanyOd),
    zablokowanyOd: s.zablokowanyOd ? new Date(s.zablokowanyOd).toISOString() : null,
  }));
}

/** Tylko do testow - czysci pamiec stanu miedzy przypadkami. */
function wyczyscStan() {
  stanHostow.clear();
}

module.exports = {
  pobierzZObejsciem,
  toWygladaNaBlokade,
  czasNaProbeBezposrednia,
  ustawieniaPrzekaznika,
  adresPrzezPrzekaznik,
  stanObejsc,
  wyczyscStan,
  ODSTEP_PONOWNEJ_PROBY_MS,
};
