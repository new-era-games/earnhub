import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// The readiness numbers are computed, not typed. This keeps someone from editing
// a percentage in a report without editing the item that backs it.
describe('readiness report', () => {
  const run = (args = []) => execFileSync('node', ['scripts/readiness.mjs', ...args], { encoding: 'utf8' });

  it('computes both numbers from the item list', () => {
    const out = run(['--json']);
    const report = JSON.parse(out);
    assert.equal(report.items.length, 24);
    assert.ok(report.engineering.percent > 0 && report.engineering.percent <= 100);
    assert.ok(report.launch.percent >= 0 && report.launch.percent <= 100);
    assert.ok(report.engineering.percent >= report.launch.percent,
      'launch readiness can never exceed engineering readiness');
    assert.equal(
      report.launch.ready,
      report.items.filter((i) => i.eng === 'done' && i.ops === 'done').length,
    );
  });

  it('every item carries evidence and a named operational state', () => {
    const report = JSON.parse(run(['--json']));
    for (const item of report.items) {
      assert.ok(item.id && item.title, 'every item is named');
      assert.ok(item.evidence && item.evidence.length > 10, `${item.id} needs evidence`);
      assert.ok(['done', 'blocked-owner', 'blocked-external', 'not-started'].includes(item.ops), item.id);
      assert.ok(['done', 'partial', 'missing'].includes(item.eng), item.id);
    }
  });

  it('the markdown table lists every item and both percentages', () => {
    const md = run(['--markdown']);
    const report = JSON.parse(run(['--json']));
    for (const item of report.items) assert.ok(md.includes(item.title), item.title);
    assert.match(md, /Engineering readiness: \*\*\d/);
    assert.match(md, /Launch readiness: \*\*\d/);
  });
});
