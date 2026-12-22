/*
 * summary.js - the numbers at the top of the page.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StSummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function summarise(transactions) {
    var spend = 0;
    var credits = 0;
    var largest = null;
    var merchants = {};
    var months = {};
    var dates = [];

    transactions.forEach(function (t) {
      if (t.spend > 0) {
        spend += t.spend;
        if (!largest || t.spend > largest.spend) largest = t;
        if (t.merchant) {
          if (!merchants[t.merchant]) merchants[t.merchant] = { key: t.merchant, label: t.description, total: 0, count: 0 };
          merchants[t.merchant].total += t.spend;
          merchants[t.merchant].count += 1;
        }
        if (t.date) {
          var month = t.date.slice(0, 7);
          months[month] = (months[month] || 0) + t.spend;
        }
      } else if (t.credit > 0) {
        credits += t.credit;
      }
      if (t.date) dates.push(t.date);
    });

    var topMerchants = Object.keys(merchants).map(function (k) { return merchants[k]; })
      .sort(function (a, b) { return b.total - a.total; })
      .slice(0, 5);

    var monthKeys = Object.keys(months).sort();
    var averageMonth = monthKeys.length
      ? monthKeys.reduce(function (s, k) { return s + months[k]; }, 0) / monthKeys.length
      : 0;

    return {
      count: transactions.length,
      spend: spend,
      credits: credits,
      net: spend - credits,
      from: dates.length ? dates[0] : '',
      to: dates.length ? dates[dates.length - 1] : '',
      largest: largest,
      topMerchants: topMerchants,
      months: monthKeys.map(function (k) { return { month: k, spend: months[k] }; }),
      averageMonth: averageMonth,
      monthCount: monthKeys.length
    };
  }

  return { summarise: summarise };
});
