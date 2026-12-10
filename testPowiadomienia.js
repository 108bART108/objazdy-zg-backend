// Testy wysylki powiadomien z zawezeniem do wlasnego miejsca.
//
// TEN TEST NICZEGO NIE WYSYLA W SWIAT I NICZEGO NIE ZAPISUJE DO PRAWDZIWEJ
// BAZY. Zaklada wlasna baze w katalogu tymczasowym i podmienia funkcje
// wysylajaca z biblioteki web-push na atrape, ktora tylko zapisuje, do
// kogo poszlo. Dzieki temu idzie przez PRAWDZIWY kod notifySubscribers,
// a nie przez jego uproszczona kopie.
//
// Uruchamia sie recznie (node testPowiadomienia.js), bo siega do bazy.
//
// PO CO TO POWSTALO. Filtr po miejscu jest najgrozniejsza czescia calej
// zmiany: jego blad nie objawia sie niczym. Nikt nie zglosi, ze NIE dostal
// powiadomienia - po prostu uzna, ze nic sie nie dzialo. Dlatego pierwszy
// i najwazniejszy warunek sprawdza, ze subskrybent bez ustawionego miejsca
// dostaje wszystko dokladnie jak przed zmiana.

const path = require('path');
const fs = require('fs');
const os = require('os');

const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'powiadomienia-test-'));
process.env.DB_PATH = path.join(katalog, 'proba.db');

const webpush = require('web-push');
const klucze = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = klucze.publicKey;
process.env.VAPID_PRIVATE_KEY = klucze.privateKey;

// Atrapa wysylki. Podmieniamy metode na wspoldzielonym obiekcie modulu,
// wiec push.js - ktory trzyma referencje do tego samego obiektu - uzyje
// jej, nie wiedzac o niczym.
const wyslaneDo = [];
webpush.sendNotification = async (subskrypcja, payload) => {
  wyslaneDo.push({ endpoint: subskrypcja.endpoint, payload: JSON.parse(payload) });
};

const { db, saveSubscription, miejsceSubskrypcji, getAllSubscriptions } = require('./db');
const { notifySubscribers } = require('./push');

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

function subskrypcja(endpoint) {
  return JSON.stringify({
    endpoint,
    keys: { p256dh: 'BKxQ' + 'A'.repeat(83), auth: 'B'.repeat(22) },
  });
}

// --- wpisy, ktore "wlasnie przyszly ze scrapera" --------------------------

const MIASTO_DROGI = {
  source_name: 'UM Zielona Gora', category: 'drogi',
  title: 'Trwa remont na Waryńskiego', street: 'ul. Waryńskiego',
  description: 'Zmieniona organizacja ruchu w Zielonej Górze.',
};
const MIASTO_WODA = {
  source_name: 'ZWiK Zielona Gora', category: 'wodociagi',
  title: 'Awaria sieci wodociągowej', street: 'ul. Wojska Polskiego 108',
  description: 'Przerwa w dostawie wody na Wojska Polskiego.',
};
const CZERWIENSK_WODA = {
  source_name: 'POMAK Czerwieńsk', category: 'wodociagi',
  title: 'Czerwieńsk: Przerwa w dostawie wody - Płoty', street: 'Płoty',
  description: 'Przerwa w dostawie wody w miejscowości Płoty.',
};
const DROGA_WOJEWODZKA = {
  source_name: 'ZDW Zielona Gora', category: 'drogi',
  title: 'Remont DW 282', street: 'DW 282',
  description: 'Remont drogi wojewódzkiej nr 282 Droszków - Zabór.',
};

async function wyslij(wpisy) {
  wyslaneDo.length = 0;
  const wynik = await notifySubscribers(wpisy);
  return { wynik, odbiorcy: wyslaneDo.map((w) => w.endpoint).sort() };
}

// --- 1. nikomu nic nie znika po wdrozeniu --------------------------------

async function testStarySubskrybentDostajeWszystko() {
  // Wiersz zapisany TAK, JAK ROBIL TO STARY KOD - bez kolumn miejsca.
  // Dokladnie tak wygladaja wszystkie subskrypcje w chwili wdrozenia.
  db.prepare(`
    INSERT INTO push_subscriptions (endpoint, subscription_json, categories)
    VALUES (@e, @s, '')
  `).run({ e: 'stary', s: subskrypcja('stary') });

  const sub = getAllSubscriptions().find((s) => s.endpoint === 'stary');
  rowne('stary wiersz czyta sie jako brak miejsca', miejsceSubskrypcji(sub), null);

  for (const wpis of [MIASTO_DROGI, CZERWIENSK_WODA, DROGA_WOJEWODZKA]) {
    const { odbiorcy } = await wyslij([wpis]);
    sprawdz(`stary subskrybent dostaje wpis "${wpis.title}"`, odbiorcy.includes('stary'));
  }
}

// --- 2. zawezenie do gminy ------------------------------------------------

async function testZawezenieDoGminy() {
  saveSubscription('miasto', subskrypcja('miasto'), '', { gmina: 'Zielona Góra' });

  const sub = getAllSubscriptions().find((s) => s.endpoint === 'miasto');
  rowne('miejsce zapisuje sie i odczytuje', miejsceSubskrypcji(sub),
    { gmina: 'Zielona Góra', ulica: '' });

  let r = await wyslij([MIASTO_DROGI]);
  sprawdz('mieszkaniec miasta dostaje remont w mieście', r.odbiorcy.includes('miasto'));

  r = await wyslij([CZERWIENSK_WODA]);
  sprawdz('mieszkaniec miasta NIE dostaje awarii z Czerwieńska',
    !r.odbiorcy.includes('miasto'));
  sprawdz('ale stary subskrybent ją dostaje', r.odbiorcy.includes('stary'));
  rowne('licznik pokazuje pominięcie przez miejsce', r.wynik.pominietoMiejsce, 1);
}

// --- 3. zawezenie do ulicy ------------------------------------------------

async function testZawezenieDoUlicy() {
  saveSubscription('wojska', subskrypcja('wojska'), '',
    { gmina: 'Zielona Góra', ulica: 'Wojska Polskiego' });

  let r = await wyslij([MIASTO_WODA]);
  sprawdz('mieszkaniec Wojska Polskiego dostaje awarię u siebie',
    r.odbiorcy.includes('wojska'));

  r = await wyslij([MIASTO_DROGI]);
  sprawdz('NIE dostaje remontu na Waryńskiego', !r.odbiorcy.includes('wojska'));
  sprawdz('a mieszkaniec całej gminy owszem', r.odbiorcy.includes('miasto'));
}

// --- 4. drogi dochodza do kazdego ----------------------------------------

async function testDrogiDoKazdego() {
  const { odbiorcy, wynik } = await wyslij([DROGA_WOJEWODZKA]);
  for (const kto of ['stary', 'miasto', 'wojska']) {
    sprawdz(`droga wojewódzka dochodzi do "${kto}"`, odbiorcy.includes(kto));
  }
  rowne('przy drodze nikt nie jest pomijany przez miejsce', wynik.pominietoMiejsce, 0);
}

// --- 5. miejsce i kategorie dzialaja razem -------------------------------

async function testMiejsceRazemZKategoriami() {
  // Ktos z Czerwienska, ale tylko prad. Awaria WODY w Czerwiensku ma go
  // ominac przez kategorie, nie przez miejsce.
  saveSubscription('czerw-prad', subskrypcja('czerw-prad'), 'prad', { gmina: 'Czerwieńsk' });

  const r = await wyslij([CZERWIENSK_WODA]);
  sprawdz('wybrana inna kategoria ucina wpis', !r.odbiorcy.includes('czerw-prad'));
  sprawdz('licznik kategorii rośnie, a nie licznik miejsca',
    r.wynik.pominietoKategorie >= 1);
}

// --- 6. zmiana i skasowanie miejsca --------------------------------------

async function testZmianaMiejsca() {
  saveSubscription('miasto', subskrypcja('miasto'), '', { gmina: 'Czerwieńsk' });
  let r = await wyslij([CZERWIENSK_WODA]);
  sprawdz('po zmianie gminy dostaje wpisy z nowej', r.odbiorcy.includes('miasto'));

  // Puste miejsce = powrot do "wszystko".
  saveSubscription('miasto', subskrypcja('miasto'), '', null);
  const sub = getAllSubscriptions().find((s) => s.endpoint === 'miasto');
  rowne('skasowanie miejsca czysci kolumny', miejsceSubskrypcji(sub), null);

  r = await wyslij([MIASTO_DROGI]);
  sprawdz('po skasowaniu miejsca znowu dostaje wszystko', r.odbiorcy.includes('miasto'));
}

// --- 7. smieci z frontu nie uciszaja powiadomien -------------------------

async function testSmieciZFrontu() {
  // Gmina spoza listy musi zostac odrzucona - i wtedy subskrypcja ma
  // dzialac jak bez miejsca, a NIE przestac dzialac w ogole.
  saveSubscription('smieci', subskrypcja('smieci'), '', { gmina: 'Warszawa', ulica: 'Marszałkowska' });
  const sub = getAllSubscriptions().find((s) => s.endpoint === 'smieci');
  rowne('gmina spoza listy nie zapisuje sie wcale', miejsceSubskrypcji(sub), null);

  const r = await wyslij([CZERWIENSK_WODA]);
  sprawdz('po odrzuceniu śmieci subskrybent dostaje wszystko',
    r.odbiorcy.includes('smieci'));
}

async function uruchomTesty() {
  bledy.length = 0;
  sprawdzonych = 0;
  await testStarySubskrybentDostajeWszystko();
  await testZawezenieDoGminy();
  await testZawezenieDoUlicy();
  await testDrogiDoKazdego();
  await testMiejsceRazemZKategoriami();
  await testZmianaMiejsca();
  await testSmieciZFrontu();
  return { sprawdzonych, bledy };
}

if (require.main === module) {
  uruchomTesty().then((wynik) => {
    for (const b of wynik.bledy) console.error(`  BLAD: ${b}`);
    console.log(`Sprawdzono ${wynik.sprawdzonych} warunkow, bledow: ${wynik.bledy.length}`);
    try { fs.rmSync(katalog, { recursive: true, force: true }); } catch { /* nic */ }
    if (wynik.bledy.length) process.exitCode = 1;
  });
}

module.exports = { uruchomTesty };
