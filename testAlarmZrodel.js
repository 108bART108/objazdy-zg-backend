// Czy alarm o milczacym zrodle w ogole kogos obudzi.
//
// Punkt odniesienia to prawdziwa awaria: Enea przestala odpowiadac
// 17 grudnia 2026, a 30 grudnia licznik pokazywal 1830 pustych cykli.
// Przez te prawie trzynascie dni poszlo DOKLADNIE JEDNO powiadomienie,
// w pierwszej godzinie, i nikt go juz nie pamietal.
const { czyAlarmowac, dniCiszy } = require('./scrapeAll');

const bledy = [];
let sprawdzonych = 0;
function sprawdz(opis, warunek) {
  sprawdzonych += 1;
  if (!warunek) bledy.push(opis);
}
function rowne(opis, a, b) { sprawdz(`${opis} (bylo: ${a}, oczekiwano: ${b})`, a === b); }

// --- prog pierwszego alarmu ---
rowne('siedem pustych cykli to za malo na alarm',
  czyAlarmowac({ emptyStreak: 7, alreadyAlerted: false }), null);
rowne('osiem pustych cykli wywoluje pierwszy alarm',
  czyAlarmowac({ emptyStreak: 8, alreadyAlerted: false }), 'pierwszy');
rowne('po wyslaniu pierwszego alarmu nie powtarzamy go w kolejnym cyklu',
  czyAlarmowac({ emptyStreak: 9, alreadyAlerted: true }), null);

// --- przypomnienia ---
rowne('po dobie (144 cykle od progu) przychodzi przypomnienie',
  czyAlarmowac({ emptyStreak: 8 + 144, alreadyAlerted: true }), 'przypomnienie');
rowne('po dwoch dobach kolejne przypomnienie',
  czyAlarmowac({ emptyStreak: 8 + 288, alreadyAlerted: true }), 'przypomnienie');
rowne('miedzy przypomnieniami jest cisza',
  czyAlarmowac({ emptyStreak: 8 + 143, alreadyAlerted: true }), null);

// --- dzialajace zrodlo nigdy nie alarmuje ---
rowne('zrodlo bez pustych cykli nie alarmuje',
  czyAlarmowac({ emptyStreak: 0, alreadyAlerted: false }), null);

// --- przebieg awarii Enei od poczatku do 30.12.2026 ---
let alerted = false;
let powiadomien = 0;
for (let cykl = 1; cykl <= 1830; cykl += 1) {
  const rodzaj = czyAlarmowac({ emptyStreak: cykl, alreadyAlerted: alerted });
  if (rodzaj) {
    powiadomien += 1;
    if (rodzaj === 'pierwszy') alerted = true;
  }
}
sprawdz(`przez 1830 cykli przychodzi kilkanascie powiadomien, nie jedno (bylo: ${powiadomien})`,
  powiadomien >= 12 && powiadomien <= 14);

// --- licznik dni ---
rowne('1830 cykli to okolo 12,7 dnia', dniCiszy(1830), 12.7);
rowne('144 cykle to jedna doba', dniCiszy(144), 1);

if (bledy.length) {
  console.error('BLEDY:');
  for (const b of bledy) console.error('  - ' + b);
  process.exit(1);
}
console.log(`Sprawdzono ${sprawdzonych} warunkow, bledow: 0`);
