import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpark, simulateSpark, sparkExamples, resultSql, sampleSql, bucket, resultsAgree, type InputRow } from '../src/lib/spark-lab.ts';
const config={inputs:4,buckets:3,executors:1,cores:2};
const rows:InputRow[]=[
  {id:1,values:{session_id:1,event_id:10,capacity:100}},
  {id:2,values:{session_id:2,event_id:20,capacity:50}},
  {id:3,values:{session_id:3,event_id:10,capacity:200}},
  {id:4,values:{session_id:4,event_id:20,capacity:300}},
  {id:5,values:{session_id:5,event_id:10,capacity:400}},
  {id:6,values:{session_id:6,event_id:null,capacity:120}},
  {id:7,values:{session_id:7,event_id:30,capacity:null}},
];
test('example plans distinguish a lazy recipe, a narrow pipeline and grouped exchange',()=>{
  assert.equal(parseSpark(sparkExamples.lazy).action,false);
  assert.equal(parseSpark(sparkExamples.shuffle).output.kind,'aggregate');
  assert.equal(parseSpark(sparkExamples.narrow).output.kind,'select');
  assert.equal(parseSpark(sparkExamples.orders).table,'orders');
  assert.equal(simulateSpark(parseSpark(sparkExamples.lazy),rows,config).frames.length,1);
});
test('grouped sum preserves provenance and partial aggregation reduces shuffle records',()=>{
  const sim=simulateSpark(parseSpark(sparkExamples.shuffle),rows,config);
  assert.ok(resultsAgree(sim.result,[{event_id:10,total_capacity:700},{event_id:20,total_capacity:300},{event_id:null,total_capacity:120}]));
  assert.equal(sim.filtered.flat().length,5);
  assert.ok(sim.partials.flat().length<5);
  assert.deepEqual(sim.edges.flatMap(edge=>edge.partials.flatMap(p=>p.ids)).sort((a,b)=>a-b),[1,3,4,5,6]);
  for(const edge of sim.edges)for(const partial of edge.partials)assert.equal(edge.to,bucket(partial.key,config.buckets));
  assert.equal(sim.frames.at(-1)?.kind,'complete');
});
test('slot-constrained waves never schedule more work than the executor cores',()=>{
  const sim=simulateSpark(parseSpark(sparkExamples.shuffle),rows,config);
  assert.ok(sim.frames.some(f=>f.maps===2));
  for(const frame of sim.frames){assert.ok(frame.running.length<=2);assert.equal(new Set(frame.running.map(t=>`${t.executor}/${t.slot}`)).size,frame.running.length);if(frame.running.some(t=>t.stage===1))assert.equal(frame.maps,config.inputs);}
  assert.equal(sim.frames.at(-1)?.maps,4);assert.equal(sim.frames.at(-1)?.reduces,3);
});
test('narrow operations need no shuffle and preserve SQL NULL filter semantics',()=>{
  const sim=simulateSpark(parseSpark(sparkExamples.narrow),rows,config);
  assert.equal(sim.edges.length,0);assert.ok(!sim.frames.some(f=>f.kind==='shuffle'||f.kind==='reduce'));
  assert.equal(sim.result.length,5);assert.ok(!sim.result.some(row=>row.session_id===7));
});
test('empty input partitions and all-filtered input do not fabricate aggregate rows',()=>{
  const plan=parseSpark(sparkExamples.shuffle.replace('>= 100','> 10000'));
  const sim=simulateSpark(plan,rows,config);
  assert.deepEqual(sim.result,[]);assert.equal(sim.edges.length,0);assert.equal(sim.frames.at(-1)?.reduces,3);
});
test('sum of all NULL values is NULL, and count counts rows including NULL keys',()=>{
  const nullRow:InputRow={id:1,values:{session_id:1,event_id:null,capacity:null}};
  const sum=parseSpark(sparkExamples.shuffle.replace('filtered = df.filter("capacity >= 100")','filtered = df.filter("session_id >= 0")'));
  assert.deepEqual(simulateSpark(sum,[nullRow],config).result,[{event_id:null,total_capacity:null}]);
  const count=parseSpark('df = spark.table("event_sessions")\nresult = df.groupBy("event_id").count()\nresult.collect()');
  assert.deepEqual(simulateSpark(count,[nullRow],config).result,[{event_id:null,count:1}]);
});
test('DuckDB verification reads precisely the same bounded sample',()=>{
  const plan=parseSpark(sparkExamples.orders);
  assert.match(sampleSql(plan),/FROM "orders" ORDER BY ALL LIMIT 24$/);
  assert.match(resultSql(plan),/WHERE "status" = 'paid' GROUP BY "customer_id" ORDER BY ALL/);
  assert.match(resultSql(plan),/FROM \(SELECT .*LIMIT 24\) AS lab_input/);
});
test('unsupported or unsafe Python cannot become an invented execution',()=>{
  for(const source of [sparkExamples.shuffle+'\nresult.collect()',sparkExamples.shuffle.replace('event_sessions','not_a_table'),sparkExamples.shuffle.replace('capacity','missing'),sparkExamples.shuffle.replace('result.collect()','result.show()'),'import os\nos.system("anything")',sparkExamples.shuffle.replace('result.collect()','result.join(df).collect()'),sparkExamples.narrow.replace('"session_id", "event_id", "capacity"','"session_id", "session_id"')]) assert.throws(()=>parseSpark(source));
  assert.throws(()=>simulateSpark(parseSpark(sparkExamples.shuffle),rows,{...config,inputs:0}));
});
test('result comparison retains duplicates, ignores order and detects changed values',()=>{
  assert.ok(resultsAgree([{a:1},{a:2}],[{a:2n},{a:1n}]));
  assert.equal(resultsAgree([{a:1},{a:1}],[{a:1}]),false);
  assert.equal(resultsAgree([{a:null}],[{a:0}]),false);
});
