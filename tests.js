/*
 * tests.js - node tests.js
 *
 * Every assertion names the behaviour it protects. No framework, no deps.
 */
'use strict';

var parse = require('./core/parse.js');
var detect = require('./core/detect.js');
var summary = require('./core/summary.js');

var passed = 0, failed = 0, failures = [];
function ok(name, cond, detail) {
  if (cond) passed++;
  else { failed++; failures.push(name + (detail ? ' (' + detail + ')' : '')); }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, 'got ' + JSON.stringify(actual) + ', wanted ' + JSON.stringify(expected));
}
function has(list, id) { return list.some(function (f) { return f.id === id; }); }

// --- CSV ---------------------------------------------------------------

var csv = parse.parseCSV('date,description,amount\n2026-12-01,Coffee,-4.50\n2026-12-02,"Swiggy, Koramangala",-320\n');
eq('csv row count', csv.length, 3);
eq('csv header cell', csv[0][1], 'description');
eq('quoted comma kept inside field', csv[2][1], 'Swiggy, Koramangala');
eq('csv amount cell', csv[2][2], '-320');

var quoted = parse.parseCSV('a,b\n"he said ""hi""",2\n');
eq('escaped quotes', quoted[1][0], 'he said "hi"');

var crlf = parse.parseCSV('a,b\r\n1,2\r\n');
eq('crlf handled', crlf.length, 2);
eq('crlf last cell', crlf[1][1], '2');

var blank = parse.parseCSV('a,b\n\n1,2\n');
eq('blank line dropped', blank.length, 2);

ok('header detected', parse.looksLikeHeader(['Date', 'Description', 'Amount']));
ok('data row is not a header', !parse.looksLikeHeader(['2026-12-01', 'Coffee', '-4.50']));

var cols = parse.detectColumns(['Transaction Date', 'Narrative', 'Debit', 'Credit']);
eq('date column found', cols.date, 0);
eq('description column found', cols.description, 1);
eq('debit column found', cols.debit, 2);
eq('credit column found', cols.credit, 3);

// --- amounts -----------------------------------------------------------

eq('plain amount', parse.parseAmount('45.00'), 45);
eq('thousands separator', parse.parseAmount('1,234.56'), 1234.56);
eq('currency symbol stripped', parse.parseAmount('₹1,200'), 1200);
eq('currency code stripped', parse.parseAmount('AED 50.25'), 50.25);
eq('parentheses mean negative', parse.parseAmount('(45.00)'), -45);
eq('trailing minus means negative', parse.parseAmount('45.00-'), -45);
eq('european decimal comma', parse.parseAmount('1.234,56'), 1234.56);
eq('empty amount is null', parse.parseAmount(''), null);
eq('garbage amount is null', parse.parseAmount('n/a'), null);
eq('negative sign kept', parse.parseAmount('-320.10'), -320.1);

// --- dates -------------------------------------------------------------

eq('iso date', parse.parseDate('2026-12-01').iso, '2026-12-01');
eq('iso date with time', parse.parseDate('2026-12-01T10:22:00Z').iso, '2026-12-01');
eq('day first when day above 12', parse.parseDate('25/12/2026', false).iso, '2026-12-25');
eq('month first when second part above 12', parse.parseDate('12/25/2026', true).iso, '2026-12-25');
eq('day first flag respected', parse.parseDate('03/04/2026', true).iso, '2026-04-03');
eq('month first default', parse.parseDate('03/04/2026', false).iso, '2026-03-04');
ok('ambiguous date flagged', parse.parseDate('03/04/2026', true).ambiguous);
eq('day month name', parse.parseDate('12 Dec 2026').iso, '2026-12-12');
eq('month name first', parse.parseDate('Dec 12, 2026').iso, '2026-12-12');
eq('two digit year', parse.parseDate('12/12/26', true).iso, '2026-12-12');
eq('unreadable date is null', parse.parseDate('soon'), null);

// --- merchant keys -----------------------------------------------------

eq('merchant key lowercases', parse.merchantKey('SWIGGY'), 'swiggy');
eq('merchant key drops reference numbers', parse.merchantKey('SWIGGY 44556677'), 'swiggy');
eq('merchant key drops pos prefix', parse.merchantKey('POS SWIGGY BANGALORE'), 'swiggy bangalore');
eq('merchant key keeps words', parse.merchantKey('Amazon India Marketplace'), 'amazon india marketplace');

// --- normalise ---------------------------------------------------------

var single = parse.normalise([
  'date,description,amount',
  '2026-12-01,Coffee,-4.50',
  '2026-12-02,Salary,50000',
  '2026-12-03,Swiggy,-320'
].join('\n'));
ok('signed file reads as signed', single.ok);
eq('transaction count', single.transactions.length, 3);
eq('negative amount stays negative', single.transactions[0].amount, -4.5);
eq('spend derived from negative', single.transactions[0].spend, 4.5);
eq('credit derived from positive', single.transactions[1].credit, 50000);
eq('transactions sorted by date', single.transactions[0].date, '2026-12-01');

var card = parse.normalise([
  'Date,Details,Amount',
  '01/12/2026,Coffee,4.50',
  '02/12/2026,Swiggy,320'
].join('\n'));
eq('all-positive file treated as spend', card.transactions[0].amount, -4.5);
ok('note explains the assumption', card.notes.join(' ').indexOf('positive amounts are read as spending') !== -1);

var typed = parse.normalise([
  'Date,Description,Debit,Credit',
  '2026-12-01,Rent,15000,',
  '2026-12-02,Refund,,200'
].join('\n'));
eq('debit becomes spend', typed.transactions[0].amount, -15000);
eq('credit becomes income', typed.transactions[1].amount, 200);

var noHeader = parse.normalise('2026-12-01,Coffee,-4.50\n2026-12-02,Tea,-1.50');
ok('headerless file still reads', noHeader.ok);
ok('headerless note present', noHeader.notes.join(' ').indexOf('did not look like a header') !== -1);

var empty = parse.normalise('');
ok('empty file is not ok', !empty.ok);
ok('empty file explains itself', empty.error.length > 10);

// --- detection ---------------------------------------------------------

function txn(date, description, amount) {
  return {
    date: date,
    description: description,
    merchant: parse.merchantKey(description),
    amount: amount,
    spend: amount < 0 ? -amount : 0,
    credit: amount > 0 ? amount : 0,
    category: ''
  };
}

var dup = [txn('2026-12-01', 'Netflix', -199), txn('2026-12-02', 'Netflix', -199)];
ok('duplicate within three days found', has(detect.run(dup), 'duplicate-charge'));
var notDup = [txn('2026-12-01', 'Netflix', -199), txn('2026-12-09', 'Netflix', -199)];
ok('same charge a week apart is not a duplicate', !has(detect.run(notDup), 'duplicate-charge'));
var diffAmount = [txn('2026-12-01', 'Netflix', -199), txn('2026-12-01', 'Netflix', -249)];
ok('different amounts are not duplicates', !has(detect.run(diffAmount), 'duplicate-charge'));

var sub = [
  txn('2026-09-05', 'Spotify', -119),
  txn('2026-10-05', 'Spotify', -119),
  txn('2026-11-05', 'Spotify', -119),
  txn('2026-12-05', 'Spotify', -119)
];
ok('monthly charges detected as recurring', has(detect.run(sub), 'recurring-charge'));
ok('no price increase when the price is flat', !has(detect.run(sub), 'price-increase'));

var raised = [
  txn('2026-09-05', 'Spotify', -119),
  txn('2026-10-05', 'Spotify', -119),
  txn('2026-11-05', 'Spotify', -149)
];
ok('price rise detected', has(detect.run(raised), 'price-increase'));

var twoOnly = [txn('2026-11-05', 'Spotify', -119), txn('2026-12-05', 'Spotify', -119)];
ok('two charges are not enough for a subscription', !has(detect.run(twoOnly), 'recurring-charge'));

var irregular = [txn('2026-09-05', 'Cafe', -100), txn('2026-09-07', 'Cafe', -100), txn('2026-09-09', 'Cafe', -100)];
ok('irregular intervals are not a subscription', !has(detect.run(irregular), 'recurring-charge'));

var outlier = [
  txn('2026-10-01', 'Big Bazaar', -800),
  txn('2026-10-08', 'Big Bazaar', -820),
  txn('2026-10-15', 'Big Bazaar', -790),
  txn('2026-10-22', 'Big Bazaar', -810),
  txn('2026-10-29', 'Big Bazaar', -9000)
];
ok('large outlier at a known merchant found', has(detect.run(outlier), 'amount-outlier'));

var steady = [
  txn('2026-10-01', 'Big Bazaar', -800),
  txn('2026-10-08', 'Big Bazaar', -820),
  txn('2026-10-15', 'Big Bazaar', -790)
];
ok('no outlier when amounts are steady', !has(detect.run(steady), 'amount-outlier'));

var oneOff = [];
for (var i = 1; i <= 10; i++) oneOff.push(txn('2026-11-' + (i < 10 ? '0' + i : i), 'Cafe ' + i, -50));
oneOff.push(txn('2026-11-20', 'Luxury Watches', -25000));
ok('single large new merchant found', has(detect.run(oneOff), 'one-off-large'));

var noFindings = [txn('2026-12-01', 'Cafe', -50)];
eq('a single small charge raises nothing', detect.run(noFindings).length, 0);

var broken = detect.run([{ date: null, description: null, merchant: null, spend: 0, credit: 0 }]);
ok('malformed rows do not crash detection', Array.isArray(broken));

ok('findings sorted with strong first', (function () {
  var mixed = detect.run(dup.concat(sub));
  return mixed.length > 1 && mixed[0].severity === 'high';
})());

// --- cadence and unmatched credits (added Dec 2026) --------------------

var weekly = [
  txn('2026-11-02', 'Milk Delivery', -60),
  txn('2026-11-09', 'Milk Delivery', -60),
  txn('2026-11-16', 'Milk Delivery', -60),
  txn('2026-11-23', 'Milk Delivery', -60)
];
var weeklyFindings = detect.run(weekly);
ok('weekly charges detected as recurring', has(weeklyFindings, 'recurring-charge'));
ok('weekly cadence named in the title', weeklyFindings.some(function (f) { return f.id === 'recurring-charge' && /weekly/.test(f.title); }));

var yearly = [
  txn('2024-03-01', 'Domain Renewal', -900),
  txn('2025-03-02', 'Domain Renewal', -900),
  txn('2026-03-01', 'Domain Renewal', -900)
];
ok('yearly charges detected as recurring', detect.run(yearly).some(function (f) { return f.id === 'recurring-charge' && /yearly/.test(f.title); }));

eq('cadence for monthly gaps', detect.cadenceFor([30, 31]).key, 'monthly');
eq('cadence for weekly gaps', detect.cadenceFor([7, 7, 8]).key, 'weekly');
eq('no cadence for mixed gaps', detect.cadenceFor([3, 40]), null);
eq('no cadence for one gap', detect.cadenceFor([7]), null);

var refundMatched = [
  txn('2026-11-10', 'Amazon India', -1299),
  txn('2026-11-20', 'Amazon India', 1299)
];
ok('credit matching an earlier charge is not flagged', !has(detect.run(refundMatched), 'unmatched-credit'));

var refundUnmatched = [
  txn('2026-10-01', 'Amazon India', -1299),
  txn('2026-12-20', 'Amazon India', 1299)
];
ok('credit with no nearby matching charge is flagged', has(detect.run(refundUnmatched), 'unmatched-credit'));

var salaryOnly = [txn('2026-12-01', 'Salary December', 50000)];
ok('a credit from a merchant you never paid is not flagged', !has(detect.run(salaryOnly), 'unmatched-credit'));

var bigRefund = [
  txn('2026-11-01', 'Croma Electronics', -5000),
  txn('2026-12-01', 'Croma Electronics', 4000)
];
var bigFinding = detect.run(bigRefund).filter(function (f) { return f.id === 'unmatched-credit'; })[0];
eq('a large unmatched credit is medium severity', bigFinding ? bigFinding.severity : 'missing', 'medium');

// --- summary -----------------------------------------------------------

var sum = summary.summarise([
  txn('2026-11-01', 'Rent', -15000),
  txn('2026-11-05', 'Swiggy', -300),
  txn('2026-12-01', 'Rent', -15000),
  txn('2026-12-03', 'Swiggy', -400),
  txn('2026-12-04', 'Refund', 500)
]);
eq('total spend', sum.spend, 30700);
eq('total credits', sum.credits, 500);
eq('net spend', sum.net, 30200);
eq('date range start', sum.from, '2026-11-01');
eq('date range end', sum.to, '2026-12-04');
eq('largest charge merchant', sum.largest.merchant, 'rent');
eq('top merchant is the biggest total', sum.topMerchants[0].key, 'rent');
eq('months counted', sum.monthCount, 2);
eq('average month', Math.round(sum.averageMonth), 15350);
eq('empty summary is safe', summary.summarise([]).count, 0);

// --- report ------------------------------------------------------------

console.log('');
if (failed) {
  console.log('FAILED ' + failed + ' of ' + (passed + failed));
  failures.forEach(function (f) { console.log('  - ' + f); });
  process.exit(1);
}
console.log('All ' + passed + ' tests passed.');
