// Rozmowa z API WordPressa SuPeKom na podstawionym pobieraniu - bez sieci.
// Osobny plik, bo jest asynchroniczny, a kontrola startowa jest synchroniczna.
const { wpisyZWordpressa, ZRODLA } = require('./gminy');
const { wszystkieGminy, gminyWpisu } = require('./miejsca');

const bledy = [];
let sprawdzonych = 0;
function sprawdz(opis, warunek) { sprawdzonych += 1; if (!warunek) bledy.push(opis); }

const SULECHOW = ZRODLA.find((z) => z.gmina === 'Sulechów');
const TERAZ = Date.parse('2026-12-30T19:00:00Z');

(async () => {
  // Brak kategorii: glosny blad, a nie pobranie wszystkich wpisow (przetargow).
  let blad = '';
  try { await wpisyZWordpressa(SULECHOW, async () => '[]', TERAZ); } catch (e) { blad = e.message; }
  sprawdz('brak kategorii daje czytelny blad', blad.includes('przerwy-w-dostawie-wody'));

  const pytania = [];
  const pobierz = async (u) => {
    pytania.push(u);
    return u.includes('/categories?') ? '[{"id":17,"slug":"przerwy-w-dostawie-wody"}]'
      : '[{"id":1,"date_gmt":"2026-12-18T20:01:50","link":"https://www.supekom.pl/x/","title":{"rendered":"Awaria &#8211; Sulech&oacute;w"},"content":{"rendered":"<p>a</p>"}}]';
  };
  const wpisy = await wpisyZWordpressa(SULECHOW, pobierz, TERAZ);
  sprawdz('pyta tylko o swoja kategorie', pytania[1].includes('categories=17&'));
  sprawdz('pyta o ostatnie 60 dni', pytania[1].includes('after=2026-10-31T19:00:00&'));
  sprawdz('tytul ma zwykle znaki zamiast kodow HTML', wpisy[0].title === 'Awaria – Sulechów');
  await wpisyZWordpressa(SULECHOW, pobierz, TERAZ);
  sprawdz('numer kategorii pobiera tylko raz', pytania.filter((u) => u.includes('/categories?')).length === 1);

  sprawdz('Sulechów jest na liscie gmin', wszystkieGminy().includes('Sulechów'));
  sprawdz('wpis SuPeKom nalezy do Sulechowa',
    gminyWpisu({ source_name: SULECHOW.zrodlo, title: 'x' }).join() === 'Sulechów');
  sprawdz('Enea "Obszar Sulechów" nalezy do Sulechowa',
    gminyWpisu({ source_name: 'Enea Operator', title: 'Obszar Sulechów dzisiaj' }).join() === 'Sulechów');

  for (const b of bledy) console.log(`BLAD ${b}`);
  console.log(`Sprawdzono ${sprawdzonych} warunkow, bledow: ${bledy.length}`);
  process.exit(bledy.length ? 1 : 0);
})();
