// Launch Radar dashboard. Everything renders from window.RADAR (data.js,
// written by main.ts beside this page); the page itself fetches nothing.
(function () {
  'use strict';
  var data = window.RADAR || { rows: [], calibration: [], universe: {}, asOf: 'unknown', source: '', floorUsd: 0, watchlistCount: 0, globalMultiple: 0 };
  var rows = data.rows || [];
  if (!rows.length) {
    document.getElementById('rows').innerHTML =
      '<p class="empty">No board data loaded. Run main.ts first; it writes data.js beside this page.</p>';
    document.getElementById('detail').innerHTML = '<h2>No protocol selected</h2>';
    return;
  }
  var maxImplied = Math.max.apply(null, rows.map(function (r) { return r.implied; }));
  var state = { q: '', category: 'all', chain: 'all', set: 'all', risk: 'all', mintvl: '0', sort: 'rank', selected: rows[0].slug };

  function $(id) { return document.getElementById(id); }
  function money(v) {
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
    return '$' + v;
  }
  function pct(v) {
    if (v === null || v === undefined) return '<span class="flat">n/a</span>';
    var cls = v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // Header + summary strip: the universe, what was filtered out, and why.
  $('asof').innerHTML = '<strong>Snapshot ' + esc(data.asOf) + '</strong>' + esc(data.source.split(',')[0]) +
    '<br>watchlist floor ' + money(data.floorUsd) + ' TVL';
  var watchlistRows = rows.filter(function (r) { return r.watchlist; }).length;
  var totalImplied = rows.reduce(function (sum, r) { return sum + r.implied; }, 0);
  var stats = [
    [data.universe.protocols, 'protocols in the sealed snapshot'],
    [data.universe.noToken, 'record no token (gecko id and symbol both null)'],
    [data.universe.candidates, 'launch candidates after removing wrapped / staked / bridged products'],
    [watchlistRows + ' / ' + data.watchlistCount, 'watchlist protocols on this board'],
    [money(totalImplied), 'combined implied launch value of the board'],
    [data.globalMultiple.toFixed(2) + 'x', 'global median mcap/TVL of ' + data.universe.tokenPeers + ' token-bearing peers'],
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div class="stat"><b>' + s[0] + '</b><span>' + s[1] + '</span></div>';
  }).join('');

  // Calibration chips: the multiples are shown, not hidden in the model.
  $('calibration').innerHTML = data.calibration.map(function (c) {
    return '<span title="peer median ' + c.medianRatio.toFixed(2) + 'x, shrunk toward the global median">' +
      esc(c.category) + ' <b>' + c.multiple.toFixed(2) + 'x</b> · ' + c.peers + ' peers</span>';
  }).join('');

  function fillSelect(id, values, allLabel) {
    $(id).innerHTML = '<option value="all">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }
  fillSelect('category', Array.from(new Set(rows.map(function (r) { return r.category; }))).sort(), 'All categories');
  fillSelect('chain', Array.from(new Set(rows.flatMap(function (r) { return r.chains; }))).sort(), 'All chains');

  function visible() {
    var q = state.q.trim().toLowerCase();
    var gradeRank = { A: 1, B: 2, C: 3, D: 4 };
    var list = rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (state.risk !== 'all' && gradeRank[r.riskGrade] > gradeRank[state.risk]) return false;
      if (state.set === 'watchlist' && !r.watchlist) return false;
      if (state.set === 'early' && (r.watchlist || r.tvl >= data.floorUsd)) return false;
      if (state.set === 'momentum' && (r.change7d === null || r.change7d < 5)) return false;
      if (state.set === 'overdue' && r.ageYears < 2.5) return false;
      if (state.set === 'steady' && r.signals.indexOf('Steady TVL') < 0) return false;
      if (state.set === 'spike' && (r.change7d === null || r.change7d < 50)) return false;
      if (state.set === 'outflow' && (r.change7d === null || r.change7d > -10)) return false;
      if (r.tvl < Number(state.mintvl || 0)) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = {
      rank: function (r) { return r.rank; },
      tvl: function (r) { return -r.tvl; },
      change: function (r) { return -(r.change7d === null ? -999 : r.change7d); },
      age: function (r) { return -r.ageYears; },
      confidence: function (r) { return -r.confidence; },
      pool: function (r) { return -r.poolUsd; },
      risk: function (r) { return r.riskScore; },
      band: function (r) { return -(r.impliedHigh / Math.max(1, r.implied)); },
    }[state.sort] || function (r) { return r.rank; };
    return list.sort(function (a, b) { return key(a) - key(b) || a.rank - b.rank; });
  }

  function renderBoard() {
    var list = visible();
    $('count').textContent = list.length + ' of ' + rows.length + ' protocols';
    $('empty').hidden = list.length > 0;
    // Render the whole filtered list: silently truncating at an arbitrary
    // row would hide ranked protocols the count line claims to show.
    $('rows').innerHTML = list.map(function (r) {
      var tags = r.signals.slice(0, 2).map(function (s) {
        return '<span class="tag' + (s === 'Watchlist' ? ' watch' : '') + '">' + esc(s) + '</span>';
      }).join('');
      return '<div class="row' + (r.slug === state.selected ? ' selected' : '') + '" data-slug="' + esc(r.slug) + '" tabindex="0">' +
        '<span class="rank">' + r.rank + '</span>' +
        '<span><span class="name">' + esc(r.name) + '</span><br><span class="sub">' + esc(r.category) + ' · ' +
          esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</span></span>' +
        '<span class="num value">' + money(r.implied) +
          '<span class="bar"><i style="width:' + Math.max(2, Math.round(100 * Math.sqrt(r.implied / maxImplied))) + '%"></i></span></span>' +
        '<span class="num">' + money(r.tvl) + '</span>' +
        '<span class="num">' + pct(r.change7d) + '</span>' +
        '<span class="num">' + r.multiple.toFixed(2) + 'x</span>' +
        '<span class="grade ' + r.riskGrade + '">' + r.riskGrade + '</span>' +
        '<span class="tags">' + tags + '</span></div>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('.row'), function (el) {
      function pick() { state.selected = el.getAttribute('data-slug'); renderBoard(); renderDetail(); }
      el.addEventListener('click', pick);
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter') pick(); });
    });
  }

  function factor(label, value, lo, hi) {
    var width = Math.round(100 * Math.min(1, Math.max(0, (value - lo) / (hi - lo))));
    return '<div class="factor"><span>' + label + '</span><span class="track"><i style="width:' + width +
      '%"></i></span><b>' + value.toFixed(2) + 'x</b></div>';
  }

  function renderDetail() {
    var r = rows.find(function (x) { return x.slug === state.selected; }) || rows[0];
    var facts = [
      [money(r.implied), 'implied launch value (rank #' + r.rank + ')'],
      [money(r.impliedLow) + ' – ' + money(r.impliedHigh), 'scenario band (widens as confidence falls)'],
      [money(r.poolUsd), 'illustrative pool at 8% community allocation'],
      [money(r.tvl), 'TVL in snapshot'],
      [r.ageYears.toFixed(1) + ' years', 'tracked while recording no token' + (r.listedAt ? ' (since ' + r.listedAt + ')' : ' (listing date unreported)')],
      [r.confidence + ' / 100', 'model confidence (' + r.peerCount + ' category peers)'],
      [r.riskGrade + ' · ' + r.riskScore + ' pts', 'risk grade and risk points'],
    ];
    var tierLabel = r.tier === 'watchlist' ? 'Watchlist protocol'
      : r.tier === 'fallback' ? 'Fallback row (board filler, labelled)' : 'Early candidate';
    var tokenLabel = r.tokenRecorded
      ? 'Token already recorded in the snapshot — shown separately, not a pre-token find'
      : 'Records no token in the snapshot';
    $('detail').innerHTML =
      '<div class="kicker">' + tierLabel + ' · ' + esc(r.category) + '</div>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<div class="meta">' + tokenLabel + ' · ' + esc(r.chains.join(', ') || 'no chains recorded') + ' · 7-day TVL ' + pct(r.change7d) + '</div>' +
      '<div class="facts">' + facts.map(function (f) {
        return '<div class="fact"><b>' + f[0] + '</b><span>' + f[1] + '</span></div>';
      }).join('') + '</div>' +
      '<h3>Value build-up</h3>' +
      factor('Category multiple', r.multiple, 0, 1.2) +
      factor('Momentum', r.momentum, 0.8, 1.2) +
      factor('Maturity', r.maturity, 0.8, 1.3) +
      factor('Breadth', r.breadth, 0.9, 1.15) +
      factor('Risk discount', r.riskDiscount, 0.6, 1) +
      '<p class="peer-note">Category multiple ' + r.multiple.toFixed(2) + 'x from ' + r.peerCount +
        ' token-bearing peer(s)' + (r.peerMedian !== null && r.peerMedian !== undefined
          ? ' (peer median ' + r.peerMedian.toFixed(2) + 'x, shrunk toward the global median)' : ' (global multiple)') + '.</p>' +
      '<h3>Why risk grade ' + r.riskGrade + '</h3>' +
      '<ul class="reasons">' + (r.riskReasons || []).map(function (s) {
        return '<li>' + esc(s) + '</li>';
      }).join('') + '</ul>' +
      ((r.dataFlags && r.dataFlags.length)
        ? '<h3>Data gaps</h3><ul class="reasons flags">' + r.dataFlags.map(function (s) {
            return '<li>' + esc(s) + '</li>';
          }).join('') + '</ul>'
        : '') +
      '<h3>Farm plan</h3>' +
      '<div class="plan-meta"><span>Working capital ' + esc(r.farmCost) + '</span><span>Duration ' + esc(r.farmWeeks) + '</span></div>' +
      '<ol class="plan">' + r.farmSteps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
  }

  ['q', 'category', 'chain', 'set', 'risk', 'mintvl', 'sort'].forEach(function (id) {
    $(id).addEventListener('input', function () { state[id] = $(id).value; renderBoard(); });
    $(id).addEventListener('change', function () { state[id] = $(id).value; renderBoard(); });
  });
  $('reset').addEventListener('click', function () {
    state = { q: '', category: 'all', chain: 'all', set: 'all', risk: 'all', mintvl: '0', sort: 'rank', selected: state.selected };
    ['q', 'category', 'chain', 'set', 'risk', 'mintvl', 'sort'].forEach(function (id) { $(id).value = state[id]; });
    renderBoard();
  });

  // Screenshot presets: ?slug=<slug> opens a detail view, ?set=momentum or
  // ?category=<name> opens a filtered board. Same code path as clicking.
  var params = new URLSearchParams(location.search);
  if (params.get('view') === 'compact') document.body.classList.add('compact');
  ['category', 'chain', 'set', 'risk', 'mintvl', 'sort'].forEach(function (id) {
    if (params.get(id)) { state[id] = params.get(id); $(id).value = state[id]; }
  });
  if (params.get('q')) { state.q = params.get('q'); $('q').value = state.q; }
  if (params.get('slug') && rows.some(function (r) { return r.slug === params.get('slug'); })) {
    state.selected = params.get('slug');
  }
  renderBoard();
  renderDetail();
  // A deep link to one protocol opens its detail view: board beside the
  // full panel, summary sections folded away.
  if (params.get('slug')) document.body.classList.add('focus');
})();
