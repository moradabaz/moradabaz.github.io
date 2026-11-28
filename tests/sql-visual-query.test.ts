import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visualQuery } from '../src/lib/sql-visual-query.ts';
import { blockSQL, type BlockState } from '../src/lib/sql-blocks.ts';
import { decimalText } from '../src/lib/sql-decimal.ts';
test('Arrow decimals remain exact and display without JSON quotes', () => {
  assert.equal(decimalText('1200',0),'1200');
  assert.equal(decimalText('12345',2),'123.45');
  assert.equal(decimalText('-1',3),'-0.001');
  assert.equal(decimalText('900719925474099312345',2),'9007199254740993123.45');
  assert.equal(decimalText('123',-2),'12300');
});

const columns = [{name:'session_id',type:'BIGINT'},{name:'event_id',type:'BIGINT'},{name:'capacity',type:'BIGINT'},{name:'name',type:'VARCHAR'}];
const state: BlockState = {table:'event_sessions',sample:true,fn:'SUM',value:'capacity',columns:['session_id','capacity'],partition:'event_id',order:'capacity',direction:'DESC',frame:'moving',offset:1,filter:''};
for (const fn of ['SUM','AVG','COUNT','ROW_NUMBER','RANK','LAG','LEAD']) {
  test(`block-generated ${fn} is executable visual SQL`, () => {
    const sql = blockSQL({...state,fn,value:fn === 'COUNT' ? '*' : 'capacity'}, columns);
    assert.ok(visualQuery(sql));
    assert.match(sql,/FROM "lab_sample_event_sessions"/);
    if (fn === 'RANK') assert.match(sql,/ORDER BY "capacity" DESC\n/);
    if (fn === 'LAG') assert.match(sql,/LAG\("capacity", 1\)/);
  });
}
test('builder validates value types, columns and required ordering', () => {
  assert.throws(()=>blockSQL({...state,value:'name'},columns),/numeric/);
  assert.throws(()=>blockSQL({...state,value:'missing'},columns),/Unknown column/);
  assert.throws(()=>blockSQL({...state,fn:'LEAD',order:''},columns),/ORDER BY/);
  assert.match(blockSQL({...state,sample:false,order:'',partition:''},columns),/OVER \(\)/);
});
test('output LIMIT defaults to 10 and can be removed without changing the window', () => {
  const limited = blockSQL(state, columns), unlimited = blockSQL({...state,limit:null},columns);
  assert.match(limited, /LIMIT 10;$/);
  assert.doesNotMatch(unlimited, /LIMIT/);
  assert.equal(limited.replace('\nLIMIT 10',''), unlimited);
  const plan = visualQuery(limited)!;
  assert.doesNotMatch(plan.matrixSql, /LIMIT/);
  assert.match(plan.matrixSql, /__lab_square_value/);
  assert.match(plan.matrixSql, /__lab_stair_value/);
});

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
