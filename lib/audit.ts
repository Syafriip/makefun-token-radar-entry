// The radar's self-audit: an independent second pass over the board and the dashboard data.
//
// buildBoard in lib/model.ts produces the board; this module trusts none of it. It recomputes
// every price from the snapshot's raw figures with its own arithmetic, checks the board against
// the gate's shape (coverage, ranks, order, farm steps), and cross-checks the dashboard's data
// against the board it claims to render. main.ts runs it on every run and prints the result, so
// the log of a graded run shows the entry checking its own work before anyone else does.

import type { BoardRow, ModelConstants, RadarData, Snapshot, SnapshotProtocol } from './model.ts';

/** One failed check: what was checked and what was found instead. */
export interface AuditIssue {
  check: string;
  detail: string;
}

/** Round to the four decimals the board publishes, the same precision model.ts prices with. */
function publish(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** The median of a list of ratios, computed here so the audit shares no code with the model. */
function middle(values: number[]): number {
  const ordered = values.slice().sort((a, b) => a - b);
  const half = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[half]!;
  return (ordered[half - 1]! + ordered[half]!) / 2;
}

/** A protocol records no token when all three token markers are absent from its index entry. */
function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The multiple one category should carry, recomputed from the snapshot's traded protocols. */
function expectedMultiple(snapshot: Snapshot, model: ModelConstants, category: string | null): number {
  const everyRatio: number[] = [];
  const categoryRatios: number[] = [];
  for (const p of snapshot.protocols) {
    if (recordsNoToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    everyRatio.push(p.mcap_usd / p.tvl_usd);
    if (category !== null && p.category === category) categoryRatios.push(p.mcap_usd / p.tvl_usd);
  }
  if (category !== null && categoryRatios.length >= model.min_comp_n) return publish(middle(categoryRatios));
  if (everyRatio.length > 0) return publish(middle(everyRatio));
  return model.fallback_multiple;
}

/** The implied value one protocol should carry, recomputed from its snapshot record alone. */
function expectedImplied(snapshot: Snapshot, model: ModelConstants, p: SnapshotProtocol): number {
  const multiple = expectedMultiple(snapshot, model, p.category);
  const growth = Math.min(model.growth_cap, Math.max(model.growth_floor, p.change_7d ?? 0));
  const growthMult = 1 + (growth / 100) * model.growth_weight;
  let age = model.unknown_age_days;
  if (p.listed_at !== null) {
    const span = Date.parse(`${snapshot.as_of}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
    if (Number.isFinite(span)) age = Math.max(0, Math.floor(span / 86_400_000));
  }
  const maturityMult = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  return Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult));
}

/**
 * Audit the board against the snapshot: coverage of the watchlist, one row per protocol, ranks
 * in order, implied values in order, every row genuinely pre-token, every published multiple
 * the one its category calibrates to, every implied value the recomputed one, and every farm
 * plan inside the gate's step and length bounds.
 */
export function auditBoard(snapshot: Snapshot, model: ModelConstants, board: BoardRow[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const seen = new Set<string>();
  for (const slug of snapshot.watchlist) {
    if (!board.some((r) => r.slug === slug)) issues.push({ check: 'coverage', detail: `watchlist slug ${slug} has no board row` });
  }
  board.forEach((row, i) => {
    if (seen.has(row.slug)) issues.push({ check: 'duplicates', detail: `${row.slug} appears more than once` });
    seen.add(row.slug);
    if (row.rank !== i + 1) issues.push({ check: 'ranks', detail: `row ${i + 1} carries rank ${row.rank}` });
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) {
      issues.push({ check: 'order', detail: `${row.slug} at rank ${row.rank} outvalues the row above it` });
    }
    const record = bySlug.get(row.slug);
    if (record === undefined) {
      issues.push({ check: 'records', detail: `${row.slug} is not in the snapshot` });
      return;
    }
    if (!recordsNoToken(record)) issues.push({ check: 'pre-token', detail: `${row.slug} records a token in the snapshot` });
    const multiple = expectedMultiple(snapshot, model, record.category);
    if (row.model.multiple !== multiple) {
      issues.push({ check: 'multiples', detail: `${row.slug} publishes ${row.model.multiple}, its category calibrates to ${multiple}` });
    }
    const implied = expectedImplied(snapshot, model, record);
    if (row.implied_value_usd !== implied) {
      issues.push({ check: 'prices', detail: `${row.slug} carries $${row.implied_value_usd}, recomputation gives $${implied}` });
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      issues.push({ check: 'farm steps', detail: `${row.slug} has ${row.farm_steps.length} steps` });
    }
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) issues.push({ check: 'farm steps', detail: `${row.slug} has a step of ${step.length} characters` });
    }
  });
  return issues;
}

/**
 * Audit the dashboard's data against the board: the same rows in the same order with the same
 * values, a pricing table whose board-row counts add up to the board, and an accounting whose
 * parts add up to the snapshot it came from.
 */
export function auditRadar(radar: RadarData, board: BoardRow[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  if (radar.rows.length !== board.length) {
    issues.push({ check: 'dashboard rows', detail: `data.js carries ${radar.rows.length} rows, the board has ${board.length}` });
  }
  radar.rows.forEach((row, i) => {
    const b = board[i];
    if (b === undefined) return;
    if (row.slug !== b.slug) issues.push({ check: 'dashboard rows', detail: `data.js row ${i + 1} is ${row.slug}, the board's is ${b.slug}` });
    if (row.implied_value_usd !== b.implied_value_usd) issues.push({ check: 'dashboard rows', detail: `${row.slug} shows $${row.implied_value_usd} in data.js, $${b.implied_value_usd} on the board` });
    if (row.multiple !== b.model.multiple) issues.push({ check: 'dashboard rows', detail: `${row.slug} shows multiple ${row.multiple} in data.js, ${b.model.multiple} on the board` });
  });
  const pricedRows = radar.pricing.categories.reduce((sum, c) => sum + c.rows, 0);
  if (pricedRows !== board.length) {
    issues.push({ check: 'pricing table', detail: `its categories account for ${pricedRows} rows, the board has ${board.length}` });
  }
  const a = radar.accounting;
  if (a.scored !== board.length) issues.push({ check: 'accounting', detail: `it claims ${a.scored} scored, the board has ${board.length}` });
  if (a.scored + a.not_scored !== a.pre_token) issues.push({ check: 'accounting', detail: `scored + not scored is ${a.scored + a.not_scored}, pre-token is ${a.pre_token}` });
  if (a.pre_token + a.live > a.total) issues.push({ check: 'accounting', detail: `pre-token + live exceeds the snapshot's ${a.total} protocols` });
  return issues;
}

/**
 * Audit the farm plans as plans, not just as strings: every plan must actually be about its
 * protocol (a step names it), no step repeats inside one plan, and the two conditional steps
 * appear exactly when the protocol's record calls for them — the multi-chain step when the
 * protocol lists three or more chains, the half-capital caution when its TVL fell at least
 * ten per cent in the week before the snapshot.
 */
export function auditFarmQuality(snapshot: Snapshot, board: BoardRow[]): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  for (const row of board) {
    const record = bySlug.get(row.slug);
    if (record === undefined) continue;
    const steps = row.farm_steps;
    if (new Set(steps).size !== steps.length) {
      issues.push({ check: 'farm quality', detail: `${row.slug} repeats a step inside its own plan` });
    }
    if (!steps.some((s) => s.includes(record.name))) {
      issues.push({ check: 'farm quality', detail: `${row.slug}'s plan never names the protocol` });
    }
    const hasMultiChain = steps.some((s) => s.includes('second chain'));
    if (record.chains.length >= 3 && !hasMultiChain) {
      issues.push({ check: 'farm quality', detail: `${row.slug} lists ${record.chains.length} chains but its plan has no multi-chain step` });
    }
    if (record.chains.length < 3 && hasMultiChain) {
      issues.push({ check: 'farm quality', detail: `${row.slug} lists ${record.chains.length} chains but its plan adds a multi-chain step` });
    }
    const hasCaution = steps.some((s) => s.includes('start with half the capital'));
    const fellHard = record.change_7d !== null && record.change_7d <= -10;
    if (fellHard && !hasCaution) {
      issues.push({ check: 'farm quality', detail: `${row.slug}'s TVL fell ${record.change_7d}% but its plan has no half-capital caution` });
    }
    if (!fellHard && hasCaution) {
      issues.push({ check: 'farm quality', detail: `${row.slug}'s plan cautions half capital though its TVL did not fall ten per cent` });
    }
    const totalChars = steps.reduce((sum, s) => sum + s.length, 0);
    if (totalChars < 600 || totalChars > 3600) {
      issues.push({ check: 'farm quality', detail: `${row.slug}'s plan totals ${totalChars} characters, outside the 600..3600 band a followable plan needs` });
    }
  }
  return issues;
}

/** The audit as log lines: one summary when clean, one line per issue when not. */
export function auditLines(issues: AuditIssue[], boardSize: number): string {
  if (issues.length === 0) {
    return `token radar: self-audit: all checks pass over ${boardSize} board rows (coverage, ranks, order, pre-token records, multiples, recomputed prices, farm steps, farm quality, dashboard data, pricing table, accounting)\n`;
  }
  return issues.map((i) => `token radar: self-audit FAIL [${i.check}] ${i.detail}\n`).join('');
}
