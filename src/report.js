// report.js — aggregate per-session verdicts into a compliance report.

const C = {
  reset: "\x1b[0m", bold: "\x1b[1m", dim: "\x1b[2m",
  red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m", cyan: "\x1b[36m",
};
const color = (on) => (k, s) => (on ? C[k] + s + C.reset : s);

export function aggregate(rules, sessionResults) {
  // sessionResults: [{ session, verdicts: {ruleId: {verdict, evidence, tier}} }]
  const byRule = {};
  for (const rule of rules) {
    byRule[rule.id] = { rule, followed: 0, violated: 0, na: 0, unclear: 0, evidence: [] };
  }
  for (const { session, verdicts } of sessionResults) {
    for (const [id, v] of Object.entries(verdicts)) {
      const b = byRule[id];
      if (!b) continue;
      if (v.verdict === "followed") b.followed++;
      else if (v.verdict === "violated") { b.violated++; if (v.evidence) b.evidence.push({ session, evidence: v.evidence }); }
      else if (v.verdict === "not-applicable") b.na++;
      else b.unclear++;
    }
  }
  const list = Object.values(byRule);
  const applicable = (b) => b.followed + b.violated;
  const hot = list.filter(b => b.violated > 0).sort((a, b) => b.violated - a.violated);
  const dead = list.filter(b => applicable(b) === 0 && b.na > 0 && b.unclear === 0);
  const solid = list.filter(b => b.violated === 0 && b.followed > 0);
  const adherence = (b) => applicable(b) ? Math.round(100 * b.followed / applicable(b)) : null;
  return { list, hot, dead, solid, adherence };
}

export function terminalReport(agg, meta, { colors = true } = {}) {
  const c = color(colors);
  const L = [];
  L.push(c("bold", `\nabide — rule compliance report`));
  L.push(c("dim", `${meta.ruleFiles.join(", ")} · ${meta.ruleCount} rules · ${meta.sessionCount} session(s) audited${meta.mode ? " · mode " + meta.mode : ""}\n`));

  if (agg.hot.length) {
    L.push(c("red", c("bold", `✗ VIOLATED (${agg.hot.length})`)));
    for (const b of agg.hot) {
      L.push(`  ${c("red", "✗")} [${b.rule.id}] ${b.rule.text.slice(0, 90)}`);
      L.push(c("dim", `      violated ${b.violated}×, followed ${b.followed}× · adherence ${agg.adherence(b)}%`));
      for (const e of b.evidence.slice(0, 2)) L.push(c("yellow", `      ↳ ${e.evidence.slice(0, 110)}`));
      if (["dangerous-command","sensitive-file","forbidden-snippet"].includes(b.rule.kind)) L.push(c("cyan", `      → enforceable: run \`abide enforce ${b.rule.id}\` to convert to a hook`));
    }
    L.push("");
  }
  if (agg.solid.length) {
    L.push(c("green", c("bold", `✓ FOLLOWED (${agg.solid.length})`)));
    for (const b of agg.solid.slice(0, 12)) L.push(`  ${c("green", "✓")} [${b.rule.id}] ${b.rule.text.slice(0, 90)}`);
    if (agg.solid.length > 12) L.push(c("dim", `  … and ${agg.solid.length - 12} more`));
    L.push("");
  }
  if (agg.dead.length) {
    L.push(c("yellow", c("bold", `∅ DEAD WEIGHT (${agg.dead.length}) — never applicable in audited sessions`)));
    for (const b of agg.dead.slice(0, 10)) L.push(`  ${c("dim", "∅")} [${b.rule.id}] ${b.rule.text.slice(0, 90)}${b.rule.scoped ? c("dim", " (path-scoped: loads only for matching files)") : ""}`);
    L.push(c("dim", `  These rules cost context tokens every session and did nothing. Consider pruning or scoping them.`));
    L.push("");
  }
  const unclear = agg.list.filter(b => b.unclear > 0);
  if (unclear.length) L.push(c("dim", `? ${unclear.length} rule(s) unclear — semantic judge skipped, unavailable, or gave no verdict (needs the claude CLI; set ABIDE_CLAUDE_BIN if it's not on PATH)`));
  return L.join("\n");
}

export function markdownReport(agg, meta) {
  const L = [];
  L.push(`# abide compliance report`);
  L.push(`\n*Sources: ${meta.ruleFiles.join(", ")} — ${meta.ruleCount} rules across ${meta.sessionCount} session(s), generated ${new Date().toISOString().slice(0, 10)}${meta.mode ? `, instructions mode \`${meta.mode}\`` : ""}*\n`);
  const row = (b) => `| \`${b.rule.id}\` | ${b.rule.text.replace(/\|/g, "\\|").slice(0, 100)} | ${b.followed} | ${b.violated} | ${b.na} | ${agg.adherence(b) ?? "—"}${agg.adherence(b) !== null ? "%" : ""} |`;
  L.push(`## Violated rules\n`);
  if (!agg.hot.length) L.push(`None. 🎉\n`);
  else {
    L.push(`| id | rule | followed | violated | n/a | adherence |\n|---|---|---|---|---|---|`);
    for (const b of agg.hot) L.push(row(b));
    L.push(`\n### Evidence\n`);
    for (const b of agg.hot) for (const e of b.evidence) L.push(`- \`${b.rule.id}\` (${e.session}): ${e.evidence}`);
  }
  L.push(`\n## Dead-weight rules (never applicable)\n`);
  if (!agg.dead.length) L.push(`None.`);
  else for (const b of agg.dead) L.push(`- \`${b.rule.id}\` ${b.rule.text.slice(0, 120)}`);
  L.push(`\n## Followed rules\n`);
  for (const b of agg.solid) L.push(`- \`${b.rule.id}\` ${b.rule.text.slice(0, 120)}`);
  return L.join("\n") + "\n";
}
