/*
 * parse.js - read a bank or card statement CSV into normalised transactions.
 *
 * Everything is string handling: no dependencies, no network, no guessing at
 * the user's bank beyond what the file itself shows.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // RFC4180-ish CSV: quoted fields, doubled quotes inside them, CRLF or LF.
  function parseCSV(text) {
    var src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += ch;
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field); field = '';
      } else if (ch === '\n') {
        row.push(field); field = '';
        rows.push(row); row = [];
      } else {
        field += ch;
      }
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) {
      return r.length > 1 || (r.length === 1 && r[0].trim() !== '');
    });
  }

  function looksLikeHeader(row) {
    if (!row || !row.length) return false;
    var hits = 0;
    for (var i = 0; i < row.length; i++) {
      var cell = String(row[i] || '').toLowerCase();
      if (/(date|description|details|narrative|merchant|payee|amount|debit|credit|value|category|type|balance)/.test(cell)) hits++;
    }
    return hits >= 2;
  }

  function findColumn(header, patterns) {
    for (var p = 0; p < patterns.length; p++) {
      for (var i = 0; i < header.length; i++) {
        if (patterns[p].test(String(header[i] || '').toLowerCase())) return i;
      }
    }
    return -1;
  }

  var COL = {
    date: [/^date$/, /transaction date/, /posted/, /^date\b/],
    description: [/description/, /details/, /narrative/, /merchant/, /payee/, /particulars/, /^name$/],
    amount: [/^amount$/, /amount/, /^value$/, /value/],
    debit: [/debit/, /withdrawal/, /money out/, /paid out/],
    credit: [/credit/, /deposit/, /money in/, /paid in/],
    category: [/category/, /^type$/],
    balance: [/balance/]
  };

  function detectColumns(header) {
    var cols = {};
    Object.keys(COL).forEach(function (key) {
      cols[key] = findColumn(header, COL[key]);
    });
    if (cols.amount === cols.balance) cols.amount = -1;
    return cols;
  }

  function parseAmount(raw) {
    var text = String(raw === undefined || raw === null ? '' : raw).trim();
    if (!text) return null;
    var negative = false;
    if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
    if (/-\s*$/.test(text)) { negative = true; }
    text = text.replace(/[^0-9.,\-]/g, '');
    if (!text) return null;
    // 1.234,56 style: comma as decimal separator when it is the last separator
    var lastComma = text.lastIndexOf(',');
    var lastDot = text.lastIndexOf('.');
    if (lastComma !== -1 && lastComma > lastDot) {
      // 1,234,567 is thousands; 1,23 is a decimal comma
      if (/^\d{1,3}(,\d{3})+$/.test(text)) text = text.replace(/,/g, '');
      else text = text.replace(/\./g, '').replace(',', '.');
    } else {
      text = text.replace(/,/g, '');
    }
    var value = parseFloat(text);
    if (isNaN(value)) return null;
    if (/^-/.test(text)) negative = true;
    value = Math.abs(value);
    return negative ? -value : value;
  }

  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

  // Returns { iso, ambiguous } or null. dayFirst decides 03/04/2026.
  function parseDate(raw, dayFirst) {
    var text = String(raw || '').trim();
    if (!text) return null;
    var m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return { iso: pad(m[1]) + '-' + pad(m[2]) + '-' + pad(m[3]), ambiguous: false };
    m = text.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (m) {
      var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      var year = parseInt(m[3], 10);
      if (year < 100) year += 2000;
      var day, month;
      if (a > 12 && b <= 12) { day = a; month = b; }
      else if (b > 12 && a <= 12) { day = b; month = a; }
      else if (dayFirst) { day = a; month = b; }
      else { day = b; month = a; }
      var ambiguous = !(a > 12 || b > 12);
      return { iso: year + '-' + pad(month) + '-' + pad(day), ambiguous: ambiguous };
    }
    m = text.match(/^(\d{1,2})[\s\-]([A-Za-z]{3,})[\s\-,]+(\d{2,4})/);
    if (m) {
      var mon = MONTHS[m[2].slice(0, 3).toLowerCase()];
      if (mon === undefined) return null;
      var y = parseInt(m[3], 10);
      if (y < 100) y += 2000;
      return { iso: y + '-' + pad(mon + 1) + '-' + pad(parseInt(m[1], 10)), ambiguous: false };
    }
    m = text.match(/^([A-Za-z]{3,})[\s\-](\d{1,2}),?[\s\-]+(\d{2,4})/);
    if (m) {
      var mon2 = MONTHS[m[1].slice(0, 3).toLowerCase()];
      if (mon2 === undefined) return null;
      var y2 = parseInt(m[3], 10);
      if (y2 < 100) y2 += 2000;
      return { iso: y2 + '-' + pad(mon2 + 1) + '-' + pad(parseInt(m[2], 10)), ambiguous: false };
    }
    return null;
  }

  function pad(n) {
    var s = String(n);
    return s.length === 1 ? '0' + s : s;
  }

  var NOISE_PREFIX = /^(pos|upi|neft|imps|ach|card|visa|mastercard|debit|payment to|purchase at|txn|txn id)\s+/;

  function merchantKey(description) {
    return String(description || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s*]/g, ' ')
      .replace(/\b\d{4,}\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(NOISE_PREFIX, '')
      .trim();
  }

  function daysBetween(a, b) {
    var da = Date.parse(a + 'T00:00:00Z');
    var db = Date.parse(b + 'T00:00:00Z');
    if (isNaN(da) || isNaN(db)) return Infinity;
    return Math.abs(db - da) / 86400000;
  }

  // Decide how this file expresses spend. Returns 'signed' (negatives are
  // spend), 'positive-spend' (all positive, no type column) or 'typed'.
  function detectSign(rows, cols) {
    if (cols.debit !== -1 || cols.credit !== -1) return 'typed';
    if (cols.amount === -1) return 'signed';
    var positives = 0, negatives = 0, seen = 0;
    for (var i = 0; i < rows.length; i++) {
      var v = parseAmount(rows[i][cols.amount]);
      if (v === null) continue;
      seen++;
      if (v > 0) positives++; else if (v < 0) negatives++;
    }
    if (!seen) return 'signed';
    if (negatives === 0 && positives > 0) return 'positive-spend';
    return 'signed';
  }

  // No header row: infer the columns from what the cells look like.
  function inferColumns(rows) {
    var width = 0;
    rows.forEach(function (r) { if (r.length > width) width = r.length; });
    var stats = [];
    for (var c = 0; c < width; c++) stats.push({ index: c, dates: 0, amounts: 0, text: 0 });
    rows.slice(0, 25).forEach(function (row) {
      for (var c = 0; c < width; c++) {
        var cell = String(row[c] === undefined ? '' : row[c]).trim();
        if (!cell) continue;
        if (parseDate(cell, false)) stats[c].dates++;
        else if (parseAmount(cell) !== null) stats[c].amounts++;
        else if (/[a-z]/i.test(cell)) stats[c].text++;
      }
    });
    function best(key) {
      var winner = -1, score = 0;
      stats.forEach(function (s) { if (s[key] > score) { score = s[key]; winner = s.index; } });
      return winner;
    }
    var dateCol = best('dates');
    var amountCol = -1, amountScore = 0;
    stats.forEach(function (s) {
      if (s.index === dateCol) return;
      if (s.amounts > amountScore) { amountScore = s.amounts; amountCol = s.index; }
    });
    var descCol = -1, textScore = 0;
    stats.forEach(function (s) {
      if (s.index === dateCol || s.index === amountCol) return;
      if (s.text > textScore) { textScore = s.text; descCol = s.index; }
    });
    return { date: dateCol, description: descCol, amount: amountCol, debit: -1, credit: -1, category: -1, balance: -1 };
  }

  function normalise(text) {
    var rows = parseCSV(text);
    if (!rows.length) {
      return { ok: false, error: 'The file looks empty.', transactions: [], columns: {}, notes: [] };
    }
    var hasHeader = looksLikeHeader(rows[0]);
    var header = hasHeader ? rows[0] : rows[0].map(function (_, i) { return 'column ' + (i + 1); });
    var body = hasHeader ? rows.slice(1) : rows;
    var cols = hasHeader ? detectColumns(header) : inferColumns(body);
    var notes = [];

    if (cols.description === -1 && cols.amount === -1) {
      return { ok: false, error: 'I could not find a description or an amount column in the first row.', transactions: [], columns: cols, notes: notes };
    }

    var sign = detectSign(body, cols);
    if (sign === 'positive-spend') notes.push('Every amount in the file is positive and there is no debit or credit column, so positive amounts are read as spending.');
    if (!hasHeader) notes.push('The first row did not look like a header, so columns were matched by position.');

    var ambiguousDates = 0;
    var dayFirst = false;
    // pick day-first when any file date has a first part above 12
    for (var r = 0; r < body.length && !dayFirst; r++) {
      var raw = String(body[r][cols.date] || '');
      var m = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-]/);
      if (m && parseInt(m[1], 10) > 12) dayFirst = true;
    }

    var transactions = [];
    for (var i = 0; i < body.length; i++) {
      var row = body[i];
      if (!row || !row.length) continue;
      var description = cols.description !== -1 ? String(row[cols.description] || '').trim() : '';
      var amount = null;
      if (sign === 'typed') {
        var debit = cols.debit !== -1 ? parseAmount(row[cols.debit]) : null;
        var credit = cols.credit !== -1 ? parseAmount(row[cols.credit]) : null;
        if (debit !== null && debit !== 0) amount = -Math.abs(debit);
        else if (credit !== null && credit !== 0) amount = Math.abs(credit);
      } else {
        amount = cols.amount !== -1 ? parseAmount(row[cols.amount]) : null;
        if (amount !== null && sign === 'positive-spend') amount = -Math.abs(amount);
      }
      if (amount === null) continue;
      var date = cols.date !== -1 ? parseDate(row[cols.date], dayFirst) : null;
      if (date && date.ambiguous) ambiguousDates++;
      if (!description && amount === 0) continue;
      transactions.push({
        date: date ? date.iso : '',
        description: description,
        merchant: merchantKey(description),
        amount: amount,
        spend: amount < 0 ? -amount : 0,
        credit: amount > 0 ? amount : 0,
        category: cols.category !== -1 ? String(row[cols.category] || '').trim() : '',
        raw: row.join(',')
      });
    }

    if (ambiguousDates) {
      notes.push(ambiguousDates + ' date' + (ambiguousDates === 1 ? '' : 's') + ' could be read day-first or month-first; ' + (dayFirst ? 'this file was read day-first.' : 'this file was read month-first because no day in it is above 12.'));
    }

    transactions.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });

    return {
      ok: transactions.length > 0,
      error: transactions.length ? '' : 'No transaction rows could be read from this file.',
      transactions: transactions,
      columns: cols,
      notes: notes
    };
  }

  return {
    parseCSV: parseCSV,
    looksLikeHeader: looksLikeHeader,
    detectColumns: detectColumns,
    inferColumns: inferColumns,
    parseAmount: parseAmount,
    parseDate: parseDate,
    merchantKey: merchantKey,
    daysBetween: daysBetween,
    normalise: normalise
  };
});
