// Sonda nr 15 - dlaczego milcza ENEA i OTYN. TYLKO DO ODCZYTU: nic nie
// zapisuje, nie dotyka bazy, nie zmienia zadnego pliku.
//     node sonda15.js
//
// PO CO:
//
// ENEA. W logach z 30.12.2026 w kazdym cyklu leci "[enea] blad pobierania:
// fetch failed", a licznik pokazuje 1830 pustych cykli z rzedu - czyli
// przy cyklu co 10 minut okolo 12,7 dnia. Cala kategoria "prad" jest pusta
// od polowy grudnia. "fetch failed" to blad na poziomie SIECI, nie kod
// HTTP: node nie dostal zadnej odpowiedzi. Moze to byc nieistniejaca juz
// nazwa hosta, zerwane TLS, timeout albo blokada adresow IP Rendera.
// Z samego logu tego nie odroznimy - stad ta sonda.
//
// OTYN. Tu jest odwrotnie: serwer ODPOWIADA, ale "HTTP 403", czyli
// swiadomie odmawia. Trzeba zobaczyc, CO odpowiada - czy to zapora typu
// Cloudflare, czy regula na serwerze gminy. Od tego zalezy, czy jest tu
// cokolwiek do naprawienia po naszej stronie, czy trzeba po prostu
// napisac do gminy, tak jak do PZZD i IMGW.
//
// CZEGO SONDA NIE ROBI: nie podszywa sie pod przegladarke, zeby obejsc
// zapore. Scraper przedstawia sie uczciwie i tak ma zostac - jesli gmina
// nas blokuje swiadomie, odpowiedzia jest pismo do gminy, a nie udawanie
// kogos innego. Jedyny naglowek, ktory sonda sprawdza dodatkowo, to
// zwykly Accept bez nazwy bota - i tylko po to, zeby ustalic, czy blokada
// dotyczy NAS, czy wszystkich.
//
// WYNIK WKLEJ W ROZMOWIE.

const dns = require('dns').promises;
const tls = require('tls');
const cheerio = require('cheerio');

const NAGLOWKI = {
  'User-Agent': 'UtrudnieniaZG/1.0 (+https://utrudnienia-zg.pl; info@utrudnienia-zg.pl)',
  'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pl-PL,pl;q=0.9',
};

const LIMIT_MS = 25000;
const PAUZA_MS = 600;

const czekaj = (ms) => new Promise((r) => setTimeout(r, ms));
const skroc = (t, n) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

/* ------------------------------------------------------------------ */

async function sprawdzDns(host) {
  try {
    const adresy = await dns.lookup(host, { all: true });
    return adresy.map((a) => `${a.address} (IPv${a.family})`).join(', ');
  } catch (err) {
    return `NIE ROZWIAZUJE SIE: ${err.code || err.message}`;
  }
}

function sprawdzTls(host) {
  return new Promise((gotowe) => {
    const start = Date.now();
    const polaczenie = tls.connect(
      { host, port: 443, servername: host, rejectUnauthorized: false, timeout: 12000 },
      () => {
        const cert = polaczenie.getPeerCertificate(true);
        const lancuch = [];
        let biezacy = cert;
        const widziane = new Set();
        while (biezacy && biezacy.subject && !widziane.has(biezacy.fingerprint)) {
          widziane.add(biezacy.fingerprint);
          lancuch.push(`"${(biezacy.subject && biezacy.subject.CN) || '?'}" <- "${(biezacy.issuer && biezacy.issuer.CN) || '?'}"`);
          biezacy = biezacy.issuerCertificate;
        }
        const wynik = {
          ok: true,
          ms: Date.now() - start,
          wazny: polaczenie.authorized ? 'tak' : `NIE (${polaczenie.authorizationError})`,
          do: cert && cert.valid_to,
          lancuch,
        };
        polaczenie.end();
        gotowe(wynik);
      },
    );
    polaczenie.on('error', (e) => gotowe({ ok: false, powod: `${e.code || ''} ${e.message}`.trim() }));
    polaczenie.on('timeout', () => { polaczenie.destroy(); gotowe({ ok: false, powod: 'przekroczony czas' }); });
  });
}

async function pobierz(adres, naglowki = NAGLOWKI) {
  const sterownik = new AbortController();
  const stoper = setTimeout(() => sterownik.abort(), LIMIT_MS);
  const start = Date.now();
  try {
    const odp = await fetch(adres, { headers: naglowki, redirect: 'follow', signal: sterownik.signal });
    const tekst = await odp.text();
    return {
      ok: true, status: odp.status, adresKoncowy: odp.url, ms: Date.now() - start,
      naglowkiOdp: {
        server: odp.headers.get('server'),
        'content-type': odp.headers.get('content-type'),
        'cf-ray': odp.headers.get('cf-ray'),
        'x-powered-by': odp.headers.get('x-powered-by'),
      },
      tekst,
    };
  } catch (err) {
    return {
      ok: false, ms: Date.now() - start,
      blad: `${err.name}: ${err.message}`,
      kod: (err.cause && (err.cause.code || err.cause.message)) || null,
    };
  } finally {
    clearTimeout(stoper);
  }
}

/* ------------------------------------------------------------------ */

const ENEA = [
  'https://wylaczenia.operator.enea.pl/index.php?rejon=1',   // adres w enea.js
  'https://wylaczenia.operator.enea.pl/',
  'https://www.operator.enea.pl/',
];

const OTYN = [
  'https://www.otyn.pl/',
];

async function zbadajAdres(adres, opis) {
  console.log(`\n--- ${opis}\n    ${adres}`);
  const host = new URL(adres).hostname;

  console.log(`  DNS: ${await sprawdzDns(host)}`);
  const t = await sprawdzTls(host);
  console.log(t.ok
    ? `  TLS: polaczone w ${t.ms} ms, certyfikat wazny: ${t.wazny}, do: ${t.do}\n       ${t.lancuch.join('\n       ')}`
    : `  TLS: NIE DA SIE POLACZYC - ${t.powod}`);

  const odp = await pobierz(adres);
  if (!odp.ok) {
    console.log(`  HTTP: BLAD po ${odp.ms} ms - ${odp.blad}`);
    if (odp.kod) console.log(`        kod: ${odp.kod}`);
    console.log('        (tak wlasnie wyglada "fetch failed" z logow)');
    return null;
  }

  console.log(`  HTTP ${odp.status} w ${odp.ms} ms, ${odp.tekst.length} znakow`);
  if (odp.adresKoncowy !== adres) console.log(`  przekierowanie na: ${odp.adresKoncowy}`);
  for (const [k, v] of Object.entries(odp.naglowkiOdp)) if (v) console.log(`  ${k}: ${v}`);
  return odp;
}

async function main() {
  console.log('='.repeat(72));
  console.log('SONDA 15 - Enea i Otyn');
  console.log(new Date().toISOString());
  console.log('='.repeat(72));

  console.log(`\n\n${'#'.repeat(72)}`);
  console.log('# ENEA - kategoria "prad", milczy od okolo 12,7 dnia');
  console.log('#'.repeat(72));

  for (const adres of ENEA) {
    const odp = await zbadajAdres(adres, 'adres Enei');
    if (odp && odp.status === 200) {
      // Scraper szuka naglowkow <h4> z nazwa obszaru - sprawdzamy, czy
      // strona nadal tak wyglada, czy przebudowali ja na JavaScript.
      const $ = cheerio.load(odp.tekst);
      const h4 = $('h4');
      console.log(`  naglowkow <h4> na stronie: ${h4.length} ${h4.length ? '(scraper tego szuka)' : '<- SCRAPER NIE ZNAJDZIE NIC'}`);
      if (h4.length) {
        console.log(`  pierwsze trzy: ${h4.slice(0, 3).map((_, el) => skroc($(el).text(), 50)).get().join(' | ')}`);
      }
      const maSkrypty = /<script[^>]*src=/i.test(odp.tekst);
      const slowa = ['wylacz', 'wyłącz', 'przerw', 'obszar', 'rejon'];
      const trafione = slowa.filter((w) => odp.tekst.toLowerCase().includes(w));
      console.log(`  slowa kluczowe w tresci: ${trafione.join(', ') || 'ZADNEGO'}`);
      console.log(`  strona doklada skrypty: ${maSkrypty ? 'tak (tresc moze powstawac dopiero w przegladarce)' : 'nie'}`);
      console.log(`  poczatek tresci: ${skroc($('body').text(), 220)}`);
    }
    await czekaj(PAUZA_MS);
  }

  console.log(`\n\n${'#'.repeat(72)}`);
  console.log('# OTYN - HTTP 403, serwer swiadomie odmawia');
  console.log('#'.repeat(72));

  for (const adres of OTYN) {
    const odp = await zbadajAdres(adres, 'strona gminy Otyn');
    if (odp) {
      console.log(`  CO ODPOWIADA SERWER:\n  ${skroc(cheerio.load(odp.tekst)('body').text(), 400)}`);
    }
    await czekaj(PAUZA_MS);

    // Czy blokada dotyczy NAS (nazwa bota w User-Agent), czy wszystkich.
    // Nie podszywamy sie pod przegladarke - pytamy bez nazwy bota.
    console.log('\n  --- to samo zapytanie bez nazwy bota w naglowku ---');
    const bezNazwy = await pobierz(adres, { Accept: 'text/html', 'Accept-Language': 'pl-PL,pl;q=0.9' });
    console.log(bezNazwy.ok
      ? `  HTTP ${bezNazwy.status}, ${bezNazwy.tekst.length} znakow`
      : `  BLAD: ${bezNazwy.blad}`);
    if (bezNazwy.ok && bezNazwy.status === 200) {
      console.log('  WNIOSEK: blokada dotyczy naszego User-Agenta, nie adresu IP.');
      console.log('  Nie zmieniamy go po cichu - to jest material na pismo do gminy,');
      console.log('  z prosba o wpuszczenie bota albo o kanal RSS.');
    } else if (bezNazwy.ok) {
      console.log(`  WNIOSEK: blokada nie zalezy od naszej nazwy (nadal ${bezNazwy.status}).`);
    }
  }

  console.log(`\n\n${'='.repeat(72)}`);
  console.log('KONIEC SONDY 15. Nic nie zostalo zapisane ani zmienione.');
  console.log('='.repeat(72));
}

main().catch((err) => {
  console.error('sonda przerwana:', err);
  process.exit(1);
});
