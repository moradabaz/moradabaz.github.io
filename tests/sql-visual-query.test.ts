import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visualQuery } from '../src/lib/sql-visual-query.ts';

for (const fn of ['SUM', 'AVG', 'COUNT', 'ROW_NUMBER', 'RANK', 'LAG', 'LEAD']) {
  test(`recognizes ${fn} on filtered, aliased Fever tables`, () => {
    const args = ['ROW_NUMBER', 'RANK'].includes(fn) ? '' : fn === 'COUNT' ? '*' : ['LAG','LEAD'].includes(fn) ? 's.capacity, 2, 0' : 's.capacity';
    const plan = visualQuery(`SELECT session_id, ${fn}(${args}) OVER (PARTITION BY event_id ORDER BY capacity DESC, session_id) AS answer FROM event_sessions AS s WHERE event_id = 1 ORDER BY session_id LIMIT 10;`);
    assert.ok(plan);
    assert.equal(plan.fn, fn);
    assert.equal(plan.resultColumn, 'answer');
    assert.match(plan.checkSql, /WHERE event_id = 1/);
    assert.doesNotMatch(plan.checkSql, /LIMIT/);
    if (fn === 'LAG') assert.match(plan.sql, /ROWS BETWEEN 2 PRECEDING AND 2 PRECEDING/);
    if (fn === 'LEAD') assert.match(plan.sql, /ROWS BETWEEN 2 FOLLOWING AND 2 FOLLOWING/);
  });
}
test('does not invent visualizations for unsupported query shapes', () => {
  for (const sql of [
    'WITH x AS (SELECT * FROM orders) SELECT * FROM x',
    'SELECT a.*, SUM(a.amount) OVER () AS total FROM sales a JOIN sales b ON a.id=b.id',
    'SELECT SUM(amount) OVER () + 1 AS total FROM sales',
    'SELECT SUM(amount) OVER () AS a, AVG(amount) OVER () AS b FROM sales',
    'SELECT LAG(amount, amount) OVER (ORDER BY id) AS a FROM sales',
    'SELECT DISTINCT SUM(amount) OVER () AS a FROM sales',
  ]) assert.equal(visualQuery(sql), null, sql);
});
test('supports quoted names, comments, peers and explicit frames', () => {
  const plan = visualQuery('SELECT id, SUM(amount) OVER (PARTITION BY customer ORDER BY order_n RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS "Total" FROM "sales" -- comment\nORDER BY id;');
  assert.ok(plan);
  assert.equal(plan.resultColumn, 'Total');
  assert.match(plan.sql, /list\(__lab_id\) OVER \(PARTITION BY customer ORDER BY order_n RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW\)/);
});
