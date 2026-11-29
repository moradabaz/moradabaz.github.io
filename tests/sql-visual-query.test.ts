import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visualQuery } from '../src/lib/sql-visual-query.ts';
import { blockSQL, type BlockState } from '../src/lib/sql-blocks.ts';
import { decimalText } from '../src/lib/sql-decimal.ts';
import { explainCalculation, type Calculation } from '../src/lib/sql-explanation.ts';
import { projectedInputs, columnRoles } from '../src/lib/sql-projection.ts';
import { gridInputValue, gridResultValue, compactGridValue } from '../src/lib/sql-grid-values.ts';
import { explainCell, type CellInspection } from '../src/lib/sql-cell-inspection.ts';
import { highlightSql } from '../src/lib/sql-highlighting.ts';
import { dailyOrders7dSql } from '../src/lib/sql-examples.ts';
import { gridPage, calendarRows, GRID_PAGE_SIZE } from '../src/lib/sql-grid-page.ts';
test('frame focus includes all seven inputs across a fixed page boundary', () => {
  const ids = Array.from({length:683},(_,i)=>i+1);
  const members = [7,8,9,10,11,12,13];
  const page = gridPage(ids,13,members);
  assert.ok(members.every(id=>page.ids.includes(id)));
  assert.equal(page.ids.length,12);
  assert.equal(page.start,6);
  assert.ok(gridPage(ids,683,[677,678,679,680,681,682,683]).ids.includes(683));
  assert.equal(gridPage(ids,1,[1]).start,0);
  assert.ok(gridPage(ids,400,ids).ids.includes(400));
  assert.equal(ids.length,683);
});
test('date navigation uses single valid evaluated calendar keys, preserving ties and gaps', () => {
  const rows = [{id:3,key:'["2025-01-10"]'},{id:4,key:'["2025-01-10"]'},{id:9,key:'["2025-01-20"]'}];
  assert.deepEqual(calendarRows(rows),[{id:3,date:'2025-01-10'},{id:4,date:'2025-01-10'},{id:9,date:'2025-01-20'}]);
  for (const key of ['[null]','["2025-02-30"]','["2025-01-10", "a"]','["2025-01-10T12:00:00"]','[123]','invalid']) assert.deepEqual(calendarRows([{id:1,key}]),[]);
});
test('CTE plans inspect only the final window over the complete daily relation', () => {
  const plan = visualQuery(dailyOrders7dSql);
  assert.ok(plan);
  assert.equal(plan.inputRelation,'daily');
  assert.equal(plan.cteInput,true);
  assert.equal(plan.fn,'AVG');
  assert.equal(plan.resultColumn,'moving_avg_7d');
  assert.equal(plan.frameKind,'range');
  assert.match(plan.frameClause,/INTERVAL 6 DAYS PRECEDING/);
  for (const sql of [plan.sql,plan.matrixSql,plan.checkSql]) {
    assert.match(sql,/^WITH latest_orders/);
    assert.match(sql,/QUALIFY ROW_NUMBER\(\)/);
    assert.match(sql,/LEFT JOIN orders_per_day/);
  }
  assert.match(plan.sql,/FROM daily AS __lab_source/);
  assert.match(plan.matrixSql,/list\(__lab_id\) OVER \([\s\S]*RANGE BETWEEN INTERVAL 6 DAYS PRECEDING AND CURRENT ROW/);
  assert.doesNotMatch(plan.matrixSql,/LIMIT 12|LIMIT 60/);
  assert.equal(visualQuery('WITH a AS (SELECT * FROM sales) SELECT SUM(a.amount) OVER () AS n FROM a JOIN sales b USING(id)'),null);
  assert.equal(visualQuery('WITH a AS (SELECT * FROM sales) SELECT SUM(amount) OVER () AS n, AVG(amount) OVER () AS m FROM a'),null);
});
test('grid pages slice display identities without mutating full frame inputs', () => {
  const ids = Array.from({length:683},(_,i)=>i+1);
  const first = gridPage(ids,1), middle = gridPage(ids,13), last = gridPage(ids,683);
  assert.equal(first.ids.length,GRID_PAGE_SIZE);
  assert.equal(first.previous,undefined); assert.equal(first.next,13);
  assert.deepEqual(middle.ids,[13,14,15,16,17,18,19,20,21,22,23,24]);
  assert.equal(middle.previous,1);assert.equal(middle.next,25);
  assert.equal(last.next,undefined);assert.equal(last.ids.at(-1),683);
  assert.equal(ids.length,683);
  assert.deepEqual(gridPage([9,2,7],2).ids,[9,2,7]);
});
test('large frame explanations abbreviate text while keeping the full AVG denominator', () => {
  const explanation = explainCalculation({fn:'AVG',argument:'order_count',countStar:false,offset:1,current:683,
    members:Array.from({length:683},(_,i)=>({id:i+1,value:1})),peers:1,result:'1',reference:true});
  assert.match(explanation,/683 rows in total/);
  assert.match(explanation,/671 additional non-null inputs/);
  assert.match(explanation,/\/ 683 = 1/);
  assert.ok(explanation.length < 1000);
});
test('SQL colouring preserves exact text, quoted content and unfinished edits', () => {
  for (const sql of [
    `select SUM(amount) OVER (PARTITION BY "order" ORDER BY id ROWS 1 PRECEDING) AS v FROM sales WHERE amount > 1.2e-3`,
    `-- SELECT SUM(x)\nSELECT 'it''s <script>alert(1)</script>', $$FROM <b>$$, $tag$SELECT$tag$ /* WHERE */`,
    `SELECT 'unfinished\nstring`, `SELECT "unfinished`, `SELECT 1 /* unfinished\ncomment`,
    `SELECT café, 你好, .5, $1, '😀'\r\nFROM sales\t`,
  ]) assert.equal(highlightSql(sql).map(token => token.text).join(''),sql);
  const tokens = highlightSql(`select SUM(x), 'FROM', "ORDER", 1.5e-2 -- SELECT\nFROM t`);
  for (const [text,kind] of [['select','keyword'],['SUM','function'],["'FROM'",'string'],['"ORDER"','identifier'],['1.5e-2','number'],['-- SELECT','comment'],['FROM','keyword']]) {
    assert.ok(tokens.some(token => token.text === text && token.kind === kind),`${text}: ${kind}`);
  }
});
const cell: CellInspection = {output:2,input:1,ids:[1,2,3],members:[1,2],peers:[2],fn:'SUM',view:'actual',ordered:true,frameKind:'rows',frameClause:'ROWS BETWEEN 1 PRECEDING AND CURRENT ROW',offset:1,countStar:false,inputValue:100,inputKey:'100',outputKey:'50'};
test('cell inspection explains concrete ROWS bounds and excluded positions', () => {
  assert.match(explainCell(cell),/positions 1–2.*inside/);
  assert.match(explainCell({...cell,input:3}),/excluded.*after the end/);
});
test('cell inspection distinguishes RANGE peers, direction and reference frames', () => {
  assert.match(explainCell({...cell,input:3,peers:[2,3],members:[1,2,3],frameKind:'range',frameClause:'range between unbounded preceding and current row'}),/all peers/);
  assert.match(explainCell({...cell,input:3,view:'stair'}),/comes after.*excluded/);
  assert.match(explainCell({...cell,view:'square',members:[1,2,3]}),/whole-partition frame.*reference frame/);
});
test('cell inspection handles offsets, empty frames and NULL aggregate inputs', () => {
  assert.match(explainCell({...cell,fn:'LAG',offset:2,output:1,members:[]}),/position does not exist/);
  assert.match(explainCell({...cell,members:[]}),/empty frame/);
  assert.match(explainCell({...cell,inputValue:null}),/belongs to the frame but is ignored/);
  assert.match(explainCell({...cell,fn:'COUNT',countStar:true,inputValue:null}),/counts this row as 1/);
});
test('cell inspection describes ranking context without implying aggregation', () => {
  assert.match(explainCell({...cell,fn:'ROW_NUMBER'}),/ranking context, not an aggregate frame/);
  assert.match(explainCell({...cell,fn:'RANK',input:2}),/same peer group/);
  assert.match(explainCell({...cell,fn:'RANK',input:3}),/follows the current peer group/);
});
test('grid values distinguish input operands, COUNT units, order keys and results', () => {
  const sum=visualQuery('SELECT id, SUM(amount) OVER (ORDER BY id) AS total FROM sales')!;
  const row={__lab_argument:'123.4500',total:'200.0000',__lab_square_value:'475.0000',__lab_stair_value:'200.0000'};
  assert.equal(gridInputValue(sum,row),'123.4500');
  assert.equal(gridResultValue(sum,row,'actual'),'200.0000');
  assert.equal(gridResultValue(sum,row,'square'),'475.0000');
  const count=visualQuery('SELECT COUNT(*) OVER () AS n FROM sales')!;
  assert.equal(gridInputValue(count,{__lab_argument:null}),'1');
  const rank=visualQuery('SELECT RANK() OVER (ORDER BY amount DESC NULLS LAST, id) AS r FROM sales')!;
  assert.equal(gridInputValue(rank,{__lab_order_values:'["100","2"]'}),'100 · 2');
  assert.equal(gridResultValue(rank,{r:2},'square'),'—');
  assert.equal(gridInputValue(sum,{__lab_argument:null}),'NULL');
  assert.equal(compactGridValue('x'.repeat(100)).length,40);
  assert.match(rank.sql,/to_json\(\[CAST\(\(amount\) AS VARCHAR\), CAST\(\(id\) AS VARCHAR\)\]\) AS __lab_order_values/);
});
test('input columns follow SELECT aliases; hidden window dependencies stay out', () => {
  const plan = visualQuery('SELECT s.session_id AS session, s.capacity AS seats, SUM(s.capacity) OVER (PARTITION BY event_id ORDER BY session_ts_utc) AS total FROM event_sessions s ORDER BY session_id')!;
  const result = projectedInputs(plan,['session','seats','total'],[{source:3,full:{session_id:3,event_id:1,capacity:80,session_ts_utc:'2025-03-11',base_price_eur:85},projected:{p0:'3',p1:'80'}}]);
  assert.deepEqual(result.columns.map(c=>c.name),['session','seats']);
  assert.deepEqual(result.columns[1].roles,['value']);
  assert.equal(result.rows[0].seats,'80');
  assert.ok(!Object.hasOwn(result.rows[0],'base_price_eur'));
  assert.deepEqual(plan.roles.partition,['event_id']);
  assert.deepEqual(plan.roles.order,['session_ts_utc']);
});
test('selected expressions are evaluated as selected, not replaced by their raw inputs', () => {
  const plan = visualQuery('SELECT capacity * 2 AS doubled, \'capacity\' AS label, SUM(capacity) OVER () AS total FROM event_sessions')!;
  const result=projectedInputs(plan,['doubled','label','total'],[{source:1,full:{capacity:80},projected:{p0:'160',p1:'capacity'}}]);
  assert.equal(result.rows[0].doubled,'160');
  assert.deepEqual(result.columns[0].roles,['value dependency']);
  assert.deepEqual(result.columns[1].roles,[]);
});
test('star deliberately selects all fields and window-only SELECT shows no input fields', () => {
  const star=visualQuery('SELECT *, SUM(amount) OVER (ORDER BY id) AS total FROM sales')!;
  assert.deepEqual(projectedInputs(star,['id','amount','total'],[{source:1,full:{id:1,amount:100},projected:{}}]).columns.map(c=>c.name),['id','amount']);
  const only=visualQuery('SELECT COUNT(*) OVER () AS total FROM sales')!;
  assert.deepEqual(projectedInputs(only,['total'],[{source:1,full:{id:1,amount:100},projected:{}}]).columns,[]);
  assert.deepEqual(columnRoles(star,['id']),['order']);
  assert.throws(()=>projectedInputs(star,['id','amount','total_1'],[{source:1,full:{id:1,amount:100},projected:{}}]),/ambiguous/);
});
const calculation: Calculation = { fn:'SUM',argument:'amount',countStar:false,offset:1,current:3,members:[{id:1,value:'100'},{id:2,value:null},{id:3,value:'25'}],peers:1,result:'125',reference:false };
test('explains exact SUM and AVG terms, skipping NULL inputs', () => {
  assert.match(explainCalculation(calculation),/100 \+ 25 = 125/);
  assert.match(explainCalculation(calculation),/1 NULL/);
  assert.match(explainCalculation({...calculation,fn:'AVG',result:'62.5'}),/\(100 \+ 25\) \/ 2 = 62.5/);
});
test('distinguishes COUNT star, COUNT column and all-null aggregates', () => {
  assert.match(explainCalculation({...calculation,fn:'COUNT',countStar:true,result:'3'}),/every included row: 3 = 3/);
  assert.match(explainCalculation({...calculation,fn:'COUNT',result:'2'}),/non-null values: 2 = 2/);
  assert.match(explainCalculation({...calculation,members:[{id:2,value:null}],result:'NULL'}),/no non-null inputs/);
});
test('explains ranking gaps and offset defaults without inventing aggregates', () => {
  assert.match(explainCalculation({...calculation,fn:'RANK',peers:2,result:'2'}),/Rank = 1 \+ 1 = 2/);
  assert.match(explainCalculation({...calculation,fn:'ROW_NUMBER',result:'3'}),/3 position\(s\)/);
  assert.match(explainCalculation({...calculation,fn:'LAG',members:[],result:'-1'}),/specified default, or NULL: -1/);
  assert.match(explainCalculation({...calculation,fn:'LEAD',members:[{id:4,value:null}],result:'NULL'}),/row exists but its value is NULL/);
  assert.match(explainCalculation({...calculation,fn:'RANK',reference:true}),/not how RANK calculates/);
});
test('visual metadata evaluates the original argument and peer group in DuckDB', () => {
  const plan = visualQuery('SELECT id, SUM(CAST(amount AS DECIMAL(18,2))) OVER (ORDER BY order_n) AS v FROM sales ORDER BY id')!;
  assert.equal(plan.argument,'CAST(amount AS DECIMAL(18,2))');
  assert.match(plan.sql,/CAST\(amount AS DECIMAL\(18,2\)\) AS __lab_argument/);
  assert.match(plan.sql,/RANGE BETWEEN CURRENT ROW AND CURRENT ROW/);
  assert.equal(visualQuery('SELECT COUNT(*) OVER () AS n FROM sales')!.countStar,true);
});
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
