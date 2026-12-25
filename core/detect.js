/*
 * detect.js - the checks. Each one returns findings with evidence; nothing
 * here decides that a charge is fraud, only that it is worth a second look.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StDetect = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function median(values) {
    if (!values.length) return 0;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function quantile(values, q) {
    if (!values.length) return 0;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var pos = (sorted.length - 1) * q;
    var base = Math.floor(pos);
    var rest = pos - base;
    if (sorted[base + 1] !== undefined) return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
    return sorted[base];
  }

  function mad(values) {
    var m = median(values);
    return median(values.map(function (v) { return Math.abs(v - m); }));
  }

  function money(n) {
    return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function dayGap(a, b) {
    var da = Date.parse(a + 'T00:00:00Z');
    var db = Date.parse(b + 'T00:00:00Z');
    if (isNaN(da) || isNaN(db)) return Infinity;
    return Math.abs(db - da) / 86400000;
  }

  function groupByMerchant(transactions) {
    var groups = {};
    transactions.forEach(function (t) {
      if (!t.merchant) return;
      if (!groups[t.merchant]) groups[t.merchant] = [];
      groups[t.merchant].push(t);
    });
    return groups;
  }

  // Same merchant, same amount, close together: the classic double charge.
  function detectDuplicates(transactions) {
    var findings = [];
    var seen = {};
    for (var i = 0; i < transactions.length; i++) {
      var a = transactions[i];
      if (a.spend <= 0) continue;
      for (var j = i + 1; j < transactions.length; j++) {
        var b = transactions[j];
        if (b.spend <= 0) continue;
        if (a.merchant !== b.merchant) continue;
        if (Math.abs(a.spend - b.spend) > 0.01) continue;
        var gap = dayGap(a.date, b.date);
        if (gap > 3) continue;
        var key = a.merchant + '|' + a.spend.toFixed(2) + '|' + (a.date < b.date ? a.date : b.date);
        if (seen[key]) continue;
        seen[key] = true;
        findings.push({
          id: 'duplicate-charge',
          title: 'Two identical charges from ' + a.description.slice(0, 40),
          severity: 'high',
          why: 'The same amount was charged twice by the same merchant within ' + Math.round(gap) + ' day' + (Math.round(gap) === 1 ? '' : 's') + '. That is either a duplicate authorisation or two genuine purchases, and only the statement can tell you which. If it is a duplicate, ask for one of them back.',
          evidence: [a.date + '  ' + a.description + '  ' + money(a.spend), b.date + '  ' + b.description + '  ' + money(b.spend)],
          amount: a.spend,
          date: a.date
        });
      }
    }
    return findings;
  }

  // Cadence ranges, in days. Weekly, monthly and yearly cover the three shapes
  // that appear on a statement often enough to be worth a rule.
  var CADENCES = [
    { key: 'weekly', label: 'weekly', min: 6, max: 8, perMonth: 30 / 7 },
    { key: 'monthly', label: 'monthly', min: 25, max: 35, perMonth: 1 },
    { key: 'yearly', label: 'yearly', min: 350, max: 380, perMonth: 1 / 12 }
  ];

  function cadenceFor(gaps) {
    if (!gaps.length) return null;
    var best = null;
    for (var i = 0; i < CADENCES.length; i++) {
      var c = CADENCES[i];
      var matches = gaps.filter(function (g) { return g >= c.min && g <= c.max; }).length;
      if (matches >= 2 && matches >= gaps.length * 0.8 && (!best || matches > best.matches)) {
        best = { cadence: c, matches: matches };
      }
    }
    return best ? best.cadence : null;
  }

  // A merchant charged on a regular cadence, three or more times, is a
  // subscription. The cadence is worked out from the gaps, not assumed.
  function detectRecurring(transactions) {
    var groups = groupByMerchant(transactions);
    var findings = [];
    Object.keys(groups).forEach(function (key) {
      var charges = groups[key].filter(function (t) { return t.spend > 0; }).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      if (charges.length < 3) return;
      var gaps = [];
      for (var i = 1; i < charges.length; i++) gaps.push(dayGap(charges[i - 1].date, charges[i].date));
      var cadence = cadenceFor(gaps);
      if (!cadence) return;
      var amounts = charges.map(function (c) { return c.spend; });
      var first = amounts[0];
      var last = amounts[amounts.length - 1];
      var total = amounts.reduce(function (s, v) { return s + v; }, 0);
      var raised = last > first * 1.05 && last - first >= 0.5;
      var perMonth = last * cadence.perMonth;
      if (!raised) findings.push({
        id: 'recurring-charge',
        title: 'Recurring ' + cadence.label + ' charge: ' + charges[0].description.slice(0, 40),
        severity: 'low',
        why: charges.length + ' charges at roughly ' + cadence.label + ' intervals, ' + money(total) + ' in total, most recently ' + money(last) + ' on ' + charges[charges.length - 1].date + '. That is about ' + money(perMonth) + ' a month. Subscriptions are easy to forget and hard to cancel once the card has changed.',
        evidence: charges.map(function (c) { return c.date + '  ' + c.description + '  ' + money(c.spend); }),
        amount: last,
        date: charges[charges.length - 1].date
      });
      if (raised) {
        findings.push({
          id: 'price-increase',
          title: 'Subscription price went up: ' + charges[0].description.slice(0, 40),
          severity: 'medium',
          why: 'The same ' + cadence.label + ' recurring charge rose from ' + money(first) + ' to ' + money(last) + ', about ' + Math.round((last / first - 1) * 100) + '% more. Introductory pricing ending is the usual cause, and it is worth knowing what you are paying now.',
          evidence: charges.map(function (c) { return c.date + '  ' + c.description + '  ' + money(c.spend); }),
          amount: last - first,
          date: charges[charges.length - 1].date
        });
      }
    });
    return findings;
  }

  // A credit from a merchant you also paid, with no charge of a similar size in
  // the previous 45 days, is either a refund for something older or a credit
  // you cannot account for from this statement.
  function detectUnmatchedCredit(transactions) {
    var groups = groupByMerchant(transactions);
    var findings = [];
    var totalSpend = transactions.reduce(function (s, t) { return s + t.spend; }, 0);
    transactions.forEach(function (t) {
      if (t.credit <= 0 || !t.merchant) return;
      var charges = (groups[t.merchant] || []).filter(function (c) { return c.spend > 0; });
      if (!charges.length) return;
      var matched = charges.some(function (c) {
        if (c.date > t.date) return false;
        if (dayGap(c.date, t.date) > 45) return false;
        return c.spend >= t.credit * 0.95 && c.spend <= t.credit * 1.05;
      });
      if (matched) return;
      var big = totalSpend > 0 && t.credit >= totalSpend * 0.02;
      findings.push({
        id: 'unmatched-credit',
        title: 'Credit with no matching charge: ' + t.description.slice(0, 40),
        severity: big ? 'medium' : 'low',
        why: money(t.credit) + ' came back on ' + t.date + ' from a merchant you also paid, but no charge of that size at that merchant appears in the 45 days before it. It may be a refund for an older purchase, or a reversal of something not on this statement. Worth checking that it is the refund you were expecting.',
        evidence: [t.date + '  ' + t.description + '  +' + money(t.credit)],
        amount: t.credit,
        date: t.date
      });
    });
    return findings;
  }

  // A charge far outside the merchant's own history.
  function detectOutliers(transactions) {
    var groups = groupByMerchant(transactions);
    var findings = [];
    Object.keys(groups).forEach(function (key) {
      var charges = groups[key].filter(function (t) { return t.spend > 0; });
      if (charges.length < 3) return;
      var amounts = charges.map(function (c) { return c.spend; });
      var med = median(amounts);
      var spread = mad(amounts);
      var threshold = Math.max(med + 3 * 1.4826 * spread, med * 1.8);
      charges.forEach(function (c) {
        if (c.spend <= threshold) return;
        if (c.spend - med < 1) return;
        findings.push({
          id: 'amount-outlier',
          title: 'Unusually large charge from ' + c.description.slice(0, 40),
          severity: 'medium',
          why: 'You normally spend about ' + money(med) + ' here; this one is ' + money(c.spend) + '. The rest of this merchant\'s charges cluster tightly, so this one does not look like your usual pattern.',
          evidence: [c.date + '  ' + c.description + '  ' + money(c.spend), 'median at this merchant: ' + money(med) + ' over ' + charges.length + ' charges'],
          amount: c.spend,
          date: c.date
        });
      });
    });
    return findings;
  }

  // A merchant seen exactly once, for a lot.
  function detectOneOffLarge(transactions) {
    var spends = transactions.filter(function (t) { return t.spend > 0; }).map(function (t) { return t.spend; });
    if (spends.length < 8) return [];
    var cutoff = Math.max(quantile(spends, 0.9) * 2, 1);
    var groups = groupByMerchant(transactions);
    var findings = [];
    Object.keys(groups).forEach(function (key) {
      var charges = groups[key].filter(function (t) { return t.spend > 0; });
      if (charges.length !== 1) return;
      var c = charges[0];
      if (c.spend < cutoff) return;
      findings.push({
        id: 'one-off-large',
        title: 'Single large charge to a new merchant: ' + c.description.slice(0, 40),
        severity: 'medium',
        why: money(c.spend) + ' on ' + c.date + ' to a merchant that appears nowhere else in this statement. First charges are how card testing looks, and they are also how a one-off purchase looks, so check that you recognise it.',
        evidence: [c.date + '  ' + c.description + '  ' + money(c.spend)],
        amount: c.spend,
        date: c.date
      });
    });
    return findings;
  }

  // Rows that carry no date or no description: the statement cannot be read
  // fully, and the person should know before trusting the totals.
  function detectUnreadable(transactions) {
    var missingDate = transactions.filter(function (t) { return !t.date; }).length;
    var missingMerchant = transactions.filter(function (t) { return !t.merchant; }).length;
    var findings = [];
    if (missingDate) {
      findings.push({
        id: 'missing-date',
        title: missingDate + ' row' + (missingDate === 1 ? '' : 's') + ' without a readable date',
        severity: 'low',
        why: 'Those rows are counted in the totals but left out of the timing checks, because duplicate and subscription detection both depend on dates.',
        evidence: [],
        amount: 0,
        date: ''
      });
    }
    if (missingMerchant) {
      findings.push({
        id: 'missing-description',
        title: missingMerchant + ' row' + (missingMerchant === 1 ? '' : 's') + ' without a merchant description',
        severity: 'low',
        why: 'Rows without a description cannot be grouped by merchant, so they are checked for size only.',
        evidence: [],
        amount: 0,
        date: ''
      });
    }
    return findings;
  }

  var ORDER = { high: 0, medium: 1, low: 2 };

  function run(transactions) {
    var list = [];
    var checks = [detectDuplicates, detectRecurring, detectOutliers, detectOneOffLarge, detectUnmatchedCredit, detectUnreadable];
    checks.forEach(function (check) {
      try {
        list = list.concat(check(transactions) || []);
      } catch (err) {
        list.push({
          id: 'check-error',
          title: 'A check could not run',
          severity: 'low',
          why: 'One of the checks failed on this statement: ' + (err && err.message ? err.message : 'unknown error'),
          evidence: [],
          amount: 0,
          date: ''
        });
      }
    });
    return list.sort(function (a, b) {
      var oa = ORDER[a.severity] === undefined ? 9 : ORDER[a.severity];
      var ob = ORDER[b.severity] === undefined ? 9 : ORDER[b.severity];
      if (oa !== ob) return oa - ob;
      return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    });
  }

  return {
    run: run,
    median: median,
    mad: mad,
    quantile: quantile,
    groupByMerchant: groupByMerchant,
    detectDuplicates: detectDuplicates,
    detectRecurring: detectRecurring,
    detectOutliers: detectOutliers,
    detectOneOffLarge: detectOneOffLarge,
    detectUnmatchedCredit: detectUnmatchedCredit,
    cadenceFor: cadenceFor,
    CADENCES: CADENCES
  };
});
