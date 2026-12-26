/*
 * app.js - wire the page to the three core modules.
 *
 * The file is read with FileReader and stays in this tab. There is no fetch,
 * no XMLHttpRequest and no storage of the statement.
 */
(function () {
  'use strict';

  var csv = document.getElementById('csv');
  var result = document.getElementById('result');
  var count = document.getElementById('count');
  var file = document.getElementById('file');

  var SAMPLE = [
    'date,description,amount',
    '2023-12-20,Namecheap,-1299.00',
    '2024-12-20,Namecheap,-1299.00',
    '2025-12-20,Namecheap,-1299.00',
    '2026-09-04,SWIGGY BANGALORE,-412.00',
    '2026-09-05,Spotify India,-119.00',
    '2026-09-09,Big Bazaar,-780.00',
    '2026-09-14,UBER INDIA,-233.50',
    '2026-09-21,Amazon India,-1299.00',
    '2026-10-05,Spotify India,-119.00',
    '2026-10-08,Big Bazaar,-820.00',
    '2026-10-11,SWIGGY BANGALORE,-389.00',
    '2026-10-14,Netflix,-199.00',
    '2026-10-16,Netflix,-199.00',
    '2026-10-19,Big Bazaar,-790.00',
    '2026-10-25,UBER INDIA,-187.00',
    '2026-11-02,Amazon India,-349.00',
    '2026-11-02,Myntra,-1899.00',
    '2026-11-05,Spotify India,-149.00',
    '2026-11-07,Big Bazaar,-810.00',
    '2026-11-12,SWIGGY BANGALORE,-455.00',
    '2026-11-18,Croma Electronics,-18999.00',
    '2026-11-21,Amazon India,349.00',
    '2026-11-24,UBER INDIA,-212.00',
    '2026-11-27,Big Bazaar,-8600.00',
    '2026-12-04,Milk Delivery,-60.00',
    '2026-12-02,SWIGGY BANGALORE,-398.00',
    '2026-12-05,Spotify India,-149.00',
    '2026-12-09,UBER INDIA,-240.00',
    '2026-12-11,Milk Delivery,-60.00',
    '2026-12-12,Myntra,1499.00',
    '2026-12-18,Milk Delivery,-60.00'
  ].join('\n');

  function escapeHtml(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function money(n) {
    return Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function severityLabel(severity) {
    if (severity === 'high') return 'Check this';
    if (severity === 'medium') return 'Worth a look';
    return 'For information';
  }

  function renderTiles(sum) {
    return '<div class="tiles">' +
      '<div class="tile"><div class="k">Spent</div><div class="v">' + money(sum.spend) + '</div><div class="s">' + sum.count + ' rows</div></div>' +
      '<div class="tile"><div class="k">Money in</div><div class="v">' + money(sum.credits) + '</div><div class="s">refunds and credits</div></div>' +
      '<div class="tile"><div class="k">Net out</div><div class="v">' + money(sum.net) + '</div><div class="s">over ' + sum.monthCount + ' month' + (sum.monthCount === 1 ? '' : 's') + '</div></div>' +
      '<div class="tile"><div class="k">Largest</div><div class="v">' + money(sum.largest ? sum.largest.spend : 0) + '</div><div class="s">' + escapeHtml(sum.largest ? sum.largest.description.slice(0, 22) : '-') + '</div></div>' +
      '</div>';
  }

  function renderFindings(list) {
    if (!list.length) {
      return '<p class="empty">No duplicates, no recurring charges and nothing outside your own pattern in this file. That is not proof the statement is clean, only that these checks found nothing.</p>';
    }
    return '<ul class="findings">' + list.map(function (f) {
      var evidence = (f.evidence || []).length
        ? '<ul class="evidence">' + f.evidence.map(function (line) { return '<li>' + escapeHtml(line) + '</li>'; }).join('') + '</ul>'
        : '';
      return '<li class="sev-' + escapeHtml(f.severity) + '">' +
        '<h3><span class="chip">' + escapeHtml(severityLabel(f.severity)) + '</span>' + escapeHtml(f.title) + '</h3>' +
        '<p>' + escapeHtml(f.why) + '</p>' + evidence + '</li>';
    }).join('') + '</ul>';
  }

  function render(raw) {
    if (!raw || !String(raw).trim()) {
      result.innerHTML = '<p class="empty">Nothing to read yet. Add a statement first.</p>';
      count.textContent = '';
      return;
    }
    var parsed = window.StParse.normalise(raw);
    if (!parsed.ok) {
      result.innerHTML = '<p class="empty">' + escapeHtml(parsed.error || 'That file could not be read.') + '</p>';
      count.textContent = '';
      return;
    }
    var sum = window.StSummary.summarise(parsed.transactions);
    var findings = window.StDetect.run(parsed.transactions);

    var range = sum.from ? '<p class="range">' + escapeHtml(sum.from) + ' to ' + escapeHtml(sum.to) + ', ' + sum.count + ' transactions read.</p>' : '';
    var notes = parsed.notes && parsed.notes.length
      ? '<div class="notes"><strong>How this file was read</strong><ul>' + parsed.notes.map(function (n) { return '<li>' + escapeHtml(n) + '</li>'; }).join('') + '</ul></div>'
      : '';

    result.innerHTML = renderTiles(sum) + range + renderFindings(findings) + notes;
    count.textContent = findings.length + ' finding' + (findings.length === 1 ? '' : 's');
  }

  document.getElementById('read').addEventListener('click', function () {
    render(csv.value);
  });

  document.getElementById('sample').addEventListener('click', function () {
    csv.value = SAMPLE;
    render(csv.value);
  });

  document.getElementById('clear').addEventListener('click', function () {
    csv.value = '';
    file.value = '';
    render('');
    csv.focus();
  });

  file.addEventListener('change', function () {
    var chosen = file.files && file.files[0];
    if (!chosen) return;
    var reader = new FileReader();
    reader.onload = function () {
      csv.value = String(reader.result || '');
      render(csv.value);
    };
    reader.readAsText(chosen);
  });

  csv.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') render(csv.value);
  });

  window.StatementSenseSample = SAMPLE;

  if (/[?&]sample=1/.test(location.search)) {
    csv.value = SAMPLE;
    render(csv.value);
  }
})();
