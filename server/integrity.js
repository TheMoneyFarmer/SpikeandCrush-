'use strict';

// Integrity detectors (security pass B1.5 collusion, B1.6 bots and EAs).
// Pure functions over match data: they only ever raise flags for a person to
// review in admin (Integrity). Nothing here bans, restricts or changes a
// result. Computer players (personas) are left out of every check.
//
// Input, all for one time window:
//   matches     [{ id, mode, createdAt, players: [{ playerId, rank }] }]   real players only
//   cardEvents  [{ matchId, attackerId, targetId }]
//   trades      [{ playerId, matchId, at (ms), symbol, direction, lots }]
//   logins      [{ playerId, network (already hashed), device (already hashed) }]
// Output: [{ key, kind, playerIds, score, summary, evidence }]

const DEFAULTS = {
  pairMin: 6, // meetings in small or private lobbies before a pair is worth a look
  smallLobby: 3, // "small" = this many real players or fewer
  winTradeMin: 6, // meetings before a lopsided record counts
  winTradeShare: 0.9, // one finishes above the other this often
  cardTargetMin: 4, // matches in which one attacker hit the same target
  gangMin: 3, // matches in which 2+ attackers all hit the same target
  sharedNetworkMatches: 2, // matches played together by accounts on one network
  regularMinGaps: 20, // gaps needed before judging regularity
  regularCv: 0.08, // spread of gaps (stdev / mean) below this is machine-like
  fastGapMs: 120, // two separate actions closer than this
  fastMin: 8, // ... this many times
  nonstopHours: 20, // distinct hours with trades inside one 24-hour day
  sequenceLen: 6, // first N actions of a match compared across matches
  sequenceMin: 4, // identical openings in this many matches
};

const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

function collusion(matches, cardEvents = [], logins = [], opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const flags = [];

  // 1 and 2: the same two players together again and again in small or
  // private lobbies, and one of them nearly always ahead of the other.
  const pairs = new Map(); // key -> { a, b, matches: [], aAhead: 0 }
  for (const m of matches) {
    const ps = m.players.filter((p) => p.playerId);
    if (ps.length < 2 || (ps.length > o.smallLobby && m.mode !== 'private')) continue;
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const [x, y] = ps[i].playerId < ps[j].playerId ? [ps[i], ps[j]] : [ps[j], ps[i]];
        const k = pairKey(x.playerId, y.playerId);
        const rec = pairs.get(k) || { a: x.playerId, b: y.playerId, matches: [], aAhead: 0, ranked: 0 };
        rec.matches.push({ id: m.id, mode: m.mode, at: m.createdAt });
        if (Number.isFinite(x.rank) && Number.isFinite(y.rank) && x.rank !== y.rank) {
          rec.ranked++;
          if (x.rank < y.rank) rec.aAhead++;
        }
        pairs.set(k, rec);
      }
    }
  }
  for (const [k, p] of pairs) {
    const ids = p.matches.map((m) => m.id);
    const dates = p.matches.map((m) => m.at).filter(Boolean).sort();
    if (p.matches.length >= o.pairMin) {
      flags.push({
        key: `pair:${k}`,
        kind: 'repeat_pair',
        playerIds: [p.a, p.b],
        score: Math.min(1, p.matches.length / (o.pairMin * 3)),
        summary: `Played each other ${p.matches.length} times in small or private lobbies`,
        evidence: { matches: ids.slice(0, 20), count: p.matches.length, first: dates[0] || null, last: dates[dates.length - 1] || null },
      });
    }
    if (p.ranked >= o.winTradeMin) {
      const share = Math.max(p.aAhead, p.ranked - p.aAhead) / p.ranked;
      if (share >= o.winTradeShare) {
        const winner = p.aAhead >= p.ranked - p.aAhead ? p.a : p.b;
        flags.push({
          key: `wintrade:${k}`,
          kind: 'win_trading',
          playerIds: [winner, winner === p.a ? p.b : p.a],
          score: share,
          summary: `One finished above the other in ${Math.round(share * 100)}% of ${p.ranked} meetings`,
          evidence: { matches: ids.slice(0, 20), meetings: p.ranked, aheadShare: Math.round(share * 100) / 100, first: dates[0] || null, last: dates[dates.length - 1] || null },
        });
      }
    }
  }

  // 3: one attacker hitting the same target across many matches, and groups
  // of attackers ganging up on the same target in the same matches.
  const hits = new Map(); // attacker|target -> Set(matchId)
  const byMatchTarget = new Map(); // matchId|target -> Set(attacker)
  for (const e of cardEvents) {
    if (!e.attackerId || !e.targetId || e.attackerId === e.targetId) continue;
    const k = `${e.attackerId}|${e.targetId}`;
    (hits.get(k) || hits.set(k, new Set()).get(k)).add(e.matchId);
    const mk = `${e.matchId}|${e.targetId}`;
    (byMatchTarget.get(mk) || byMatchTarget.set(mk, new Set()).get(mk)).add(e.attackerId);
  }
  for (const [k, set] of hits) {
    if (set.size < o.cardTargetMin) continue;
    const [attacker, target] = k.split('|');
    flags.push({
      key: `target:${k}`,
      kind: 'card_targeting',
      playerIds: [attacker, target],
      score: Math.min(1, set.size / (o.cardTargetMin * 3)),
      summary: `Aimed sabotage cards at the same player in ${set.size} different matches`,
      evidence: { matches: [...set].slice(0, 20), count: set.size },
    });
  }
  const gangs = new Map(); // sorted attackers|target -> Set(matchId)
  for (const [mk, attackers] of byMatchTarget) {
    if (attackers.size < 2) continue;
    const [matchId, target] = mk.split('|');
    const gk = `${[...attackers].sort().join(',')}|${target}`;
    (gangs.get(gk) || gangs.set(gk, new Set()).get(gk)).add(matchId);
  }
  for (const [gk, set] of gangs) {
    if (set.size < o.gangMin) continue;
    const [attackers, target] = gk.split('|');
    flags.push({
      key: `gang:${gk}`,
      kind: 'card_gang',
      playerIds: [...attackers.split(','), target],
      score: Math.min(1, set.size / (o.gangMin * 3)),
      summary: `${attackers.split(',').length} players all hit the same target in ${set.size} matches`,
      evidence: { matches: [...set].slice(0, 20), count: set.size, target },
    });
  }

  // 4: accounts on the same network or device that play each other.
  const keyOf = new Map(); // playerId -> Set(network/device keys)
  for (const l of logins) {
    if (!l.playerId) continue;
    const set = keyOf.get(l.playerId) || new Set();
    if (l.network) set.add(`n:${l.network}`);
    if (l.device) set.add(`d:${l.device}`);
    keyOf.set(l.playerId, set);
  }
  for (const [k, p] of pairs) {
    const a = keyOf.get(p.a);
    const b = keyOf.get(p.b);
    if (!a || !b) continue;
    const shared = [...a].filter((x) => b.has(x));
    if (!shared.length || p.matches.length < o.sharedNetworkMatches) continue;
    flags.push({
      key: `shared:${k}`,
      kind: 'shared_network',
      playerIds: [p.a, p.b],
      score: shared.some((x) => x.startsWith('d:')) ? 0.9 : 0.6,
      summary: `Same ${shared.some((x) => x.startsWith('d:')) ? 'device' : 'network'} and played each other ${p.matches.length} times`,
      evidence: { matches: p.matches.map((m) => m.id).slice(0, 20), count: p.matches.length, sameDevice: shared.some((x) => x.startsWith('d:')) },
    });
  }
  return flags;
}

function stats(xs) {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
  return { mean, cv: mean ? sd / mean : 0 };
}

// B1.6: trading that looks like a script, not a person. Aggregate timing only.
function botPatterns(trades, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const flags = [];
  const byPlayer = new Map();
  for (const t of trades) {
    if (!t.playerId || !Number.isFinite(t.at)) continue;
    (byPlayer.get(t.playerId) || byPlayer.set(t.playerId, []).get(t.playerId)).push(t);
  }
  for (const [playerId, list] of byPlayer) {
    list.sort((a, b) => a.at - b.at);
    const byMatch = new Map();
    for (const t of list) (byMatch.get(t.matchId) || byMatch.set(t.matchId, []).get(t.matchId)).push(t);

    // Gaps between actions inside each match.
    const gaps = [];
    for (const ts of byMatch.values()) for (let i = 1; i < ts.length; i++) gaps.push(ts[i].at - ts[i - 1].at);
    const meaningful = gaps.filter((g) => g > 0 && g < 10 * 60 * 1000);
    if (meaningful.length >= o.regularMinGaps) {
      const { mean, cv } = stats(meaningful);
      if (cv < o.regularCv) {
        flags.push({ key: `regular:${playerId}`, kind: 'bot_regular', playerIds: [playerId], score: Math.min(1, (o.regularCv - cv) / o.regularCv + 0.5), summary: `Actions come at near-identical intervals (about every ${Math.round(mean / 100) / 10}s, spread ${Math.round(cv * 100)}%)`, evidence: { gaps: meaningful.length, meanMs: Math.round(mean), spread: Math.round(cv * 1000) / 1000 } });
      }
    }
    const fast = gaps.filter((g) => g >= 0 && g < o.fastGapMs).length;
    if (fast >= o.fastMin) {
      flags.push({ key: `fast:${playerId}`, kind: 'bot_fast', playerIds: [playerId], score: Math.min(1, fast / (o.fastMin * 3)), summary: `${fast} pairs of separate actions under ${o.fastGapMs} ms apart`, evidence: { count: fast, thresholdMs: o.fastGapMs } });
    }

    // Activity across almost every hour of a single day.
    const hoursByDay = new Map();
    for (const t of list) {
      const d = new Date(t.at);
      const day = d.toISOString().slice(0, 10);
      (hoursByDay.get(day) || hoursByDay.set(day, new Set()).get(day)).add(d.getUTCHours());
    }
    const nonstop = [...hoursByDay].filter(([, h]) => h.size >= o.nonstopHours);
    if (nonstop.length) {
      flags.push({ key: `nonstop:${playerId}`, kind: 'bot_nonstop', playerIds: [playerId], score: 0.7, summary: `Traded in ${Math.max(...nonstop.map(([, h]) => h.size))} different hours of one day`, evidence: { days: nonstop.map(([d, h]) => ({ day: d, hours: h.size })) } });
    }

    // The same opening moves in many matches.
    const openings = new Map();
    for (const [matchId, ts] of byMatch) {
      if (ts.length < o.sequenceLen) continue;
      const sig = ts.slice(0, o.sequenceLen).map((t) => `${t.symbol}:${t.direction}:${t.lots}`).join(',');
      (openings.get(sig) || openings.set(sig, []).get(sig)).push(matchId);
    }
    for (const [, ms] of openings) {
      if (ms.length >= o.sequenceMin) {
        flags.push({ key: `sequence:${playerId}`, kind: 'bot_sequence', playerIds: [playerId], score: Math.min(1, ms.length / (o.sequenceMin * 2)), summary: `Opened ${ms.length} matches with the same ${o.sequenceLen} trades in the same order`, evidence: { matches: ms.slice(0, 20), count: ms.length } });
        break;
      }
    }
  }
  return flags;
}

const KIND_LABELS = {
  repeat_pair: 'Same pair, many small games',
  win_trading: 'Possible win-trading',
  card_targeting: 'Repeated card targeting',
  card_gang: 'Group card targeting',
  shared_network: 'Same network or device',
  bot_regular: 'Machine-regular timing',
  bot_fast: 'Inhumanly fast actions',
  bot_nonstop: 'Round-the-clock activity',
  bot_sequence: 'Repeated identical openings',
};

module.exports = { collusion, botPatterns, KIND_LABELS, DEFAULTS };
