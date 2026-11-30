// Test minimum 6 kart w zakladce (30.11.2026: w Wodociagach byly 2 karty,
// choc w bazie lezalo 71 wpisow - reszta to zakonczone awarie).
//
// TEN TEST NICZEGO NIE ZAPISUJE DO PRAWDZIWEJ BAZY - zaklada wlasna, pusta,
// w katalogu tymczasowym. Uruchamia sie recznie: node testMinimumWpisow.js

const path = require('path');
const fs = require('fs');
const os = require('os');

const katalog = fs.mkdtempSync(path.join(os.tmpdir(), 'minimum-test-'));
process.env.DB_PATH = path.join(katalog, 'proba.db');

const { upsertMany, listUtrudnienia, listDlaAdmina, ukryjWpis } = require('./db');

const bledy = [];
let sprawdzonych = 0;
function sprawdz(opis, warunek) { sprawdzonych += 1; if (!warunek) bledy.push(opis); }
function rowne(opis, mam, oczekuje) {
  sprawdzonych += 1;
  if (mam !== oczekuje) bledy.push(`${opis} - jest "${mam}", powinno byc "${oczekuje}"`);
}

const DZIEN = 24 * 3600 * 1000;
const iso = (dniTemu) => new Date(Date.now() - dniTemu * DZIEN).toISOString();

function woda(nr, dniTemu, extra = {}) {
  return {
    source_url: `https://www.zwik.zgora.pl/test/${nr}`,
    source_name: 'ZWiK Zielona Gora',
    category: 'wodociagi',
    title: `Awaria sieci wodociagowej ul. Testowa ${nr}`,
    street: `ul. Testowa ${nr}`,
    description: `Przerwa w dostawie wody na ul. Testowej ${nr}. Trwaja prace naprawcze sieci.`,
    published_at: iso(dniTemu),
    ...extra,
  };
}

function droga(nr) {
  return {
    source_url: `https://www.zielona-gora.pl/test/droga-${nr}`,
    source_name: 'UM Zielona Gora',
    category: 'drogi',
    title: `Remont ul. Drogowej ${nr}`,
    street: `ul. Drogowa ${nr}`,
    description: `Od poniedzialku remont ulicy Drogowej ${nr}. Przewidziano objazdy dla kierowcow.`,
    published_at: iso(nr),
  };
}

// 2 aktualne awarie, 8 zakonczonych (starszych niz 7 dni), 1 sprzed 90 dni,
// 1 zakonczona, ale zdjeta recznie z panelu, i 8 aktualnych drog.
upsertMany([
  woda(1, 0), woda(2, 1),
  ...[3, 4, 5, 6, 7, 8, 9, 10].map((n) => woda(n, 8 + n)),
  woda(99, 90),
  woda(50, 8.5),
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(droga),
]);

const reczny = listDlaAdmina({ limit: 500 }).find((w) => w.title.endsWith('Testowa 50'));
ukryjWpis(reczny.id, 'test');

const lista = listUtrudnienia({ category: 'wodociagi' });
rowne('zakladka Wodociagi ma co najmniej 6 kart', lista.length, 6);
sprawdz('najpierw ida aktualne awarie',
  lista[0].title.endsWith('Testowa 1') && lista[1].title.endsWith('Testowa 2'));
sprawdz('aktualne NIE sa oznaczone jako zakonczone',
  !lista[0].zakonczony && !lista[0].description.startsWith('✅'));
sprawdz('dopelnienie jest oznaczone flaga i napisem w opisie',
  lista.slice(2).every((w) => w.zakonczony === true && w.description.startsWith('✅ Zakończone. ')));
sprawdz('dopelnienie bierze najnowsze zakonczone',
  lista[2].title.endsWith('Testowa 3') && lista[5].title.endsWith('Testowa 6'));
sprawdz('nie wraca wpis zdjety recznie z panelu',
  !lista.some((w) => w.title.endsWith('Testowa 50')));

// Prawie pusta baza: wpis sprzed 90 dni nie powinien wypelniac zakladki.
const wszystkie = listUtrudnienia({ category: 'wodociagi', limit: 50 });
sprawdz('wpis sprzed 90 dni nie trafia do dopelnienia',
  !wszystkie.some((w) => w.title.endsWith('Testowa 99')));

const szukanie = listUtrudnienia({ category: 'wodociagi', search: 'Testowa' });
rowne('przy szukaniu nie ma dopelnienia - tylko to, co trwa', szukanie.length, 2);

const drogi = listUtrudnienia({ category: 'drogi' });
rowne('pelna zakladka Drogi bez zmian (8 aktualnych)', drogi.length, 8);
sprawdz('w pelnej zakladce nic nie jest oznaczone jako zakonczone',
  drogi.every((w) => !w.zakonczony));

fs.rmSync(katalog, { recursive: true, force: true });
for (const b of bledy) console.log('  BLAD:', b);
console.log(`Sprawdzono ${sprawdzonych} warunkow, bledow: ${bledy.length}`);
process.exit(bledy.length ? 1 : 0);
