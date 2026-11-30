import {test} from 'node:test';
import assert from 'node:assert/strict';
import {courseExamples,courseModel,courseRows,parseCourse,courseResultSql,courseSourceSql,addCourseAction,addCourseFilter,narrowCourseCode,placePrediction,freeSlot,executorPartitionViews,storageAnswers,executionLocations} from '../src/lib/spark-course.ts';
import {resultsAgree} from '../src/lib/spark-lab.ts';
const records=[
  {session_id:1,event_id:1,capacity:400},{session_id:2,event_id:1,capacity:120},
  {session_id:3,event_id:1,capacity:80},{session_id:4,event_id:1,capacity:120},
  {session_id:9,event_id:2,capacity:800},{session_id:10,event_id:2,capacity:120},
  {session_id:14,event_id:2,capacity:80},{session_id:15,event_id:2,capacity:400},
];
test('executor row previews distinguish unassigned, predicted, running and completed inputs',()=>{
  const model=courseModel(addCourseFilter(courseExamples.group),records);
  const state={step:4,phase:0,action:false,predictions:{0:3},running:{},owners:{},done:[] as number[]};
  assert.deepEqual(executorPartitionViews(model,0,state),[]);
  const prediction=executorPartitionViews(model,0,{...state,action:true});assert.deepEqual(prediction[0].rows.map(r=>r.id),[4,15]);assert.match(prediction[0].status,/not dispatched/);
  assert.deepEqual(executorPartitionViews(model,1,{...state,action:true}),[]);
  const assigned={...state,action:true,predictions:{},running:{0:2},owners:{0:0,2:0},done:[0]};
  const views=executorPartitionViews(model,0,assigned);assert.deepEqual(views.map(v=>v.partition),[0,2]);assert.match(views[0].status,/history/);assert.match(views[1].status,/Running/);assert.deepEqual(views[1].rows.map(r=>r.id),[3,14]);
});
test('data journey previews follow accepted owners and represent successive task waves, not cached inputs',()=>{
  const model=courseModel(addCourseFilter(courseExamples.group),records);
  const state={step:5,phase:1,action:true,predictions:{},running:{},owners:{0:1,3:0},done:[]};
  assert.deepEqual(executorPartitionViews(model,0,{...state,phase:0}),[]);
  const left=executorPartitionViews(model,0,state),right=executorPartitionViews(model,1,state);
  assert.deepEqual(left.map(v=>v.partition),[2,3]);assert.deepEqual(right.map(v=>v.partition),[0,1]);assert.match(left[0].status,/task waves/);
  assert.ok(executorPartitionViews(model,1,{...state,phase:3}).every(v=>v.status.includes('history')));
  assert.deepEqual([...left,...right].flatMap(v=>v.rows).map(r=>r.id).sort((a,b)=>a-b),[1,2,3,4,9,10,14,15]);
});
test('eight lesson rows produce four two-row teaching partitions with stable source identities',()=>{
  const model=courseModel(addCourseFilter(courseExamples.group),records);
  assert.deepEqual(model.sim.partitions.map(p=>p.map(row=>row.id)),[[1,2],[9,10],[3,14],[4,15]]);
  assert.equal(model.sim.filtered.flat().length,6);
  assert.equal(model.sim.partials.flat().length,4);
  assert.ok(resultsAgree(model.sim.result,[{event_id:1,total_capacity:640},{event_id:2,total_capacity:1320}]));
});
test('adding a filter changes the recipe and results, not the partition count or action presence',()=>{
  const original=courseModel(courseExamples.group,records),changed=courseModel(addCourseFilter(courseExamples.group),records);
  assert.equal(original.plan.filter,undefined);assert.equal(changed.plan.filter?.value,100);
  assert.equal(changed.sim.partitions.length,4);assert.equal(changed.plan.action,original.plan.action);
  assert.ok(!resultsAgree(original.sim.result,changed.sim.result));
  assert.equal(addCourseFilter(addCourseFilter(courseExamples.group)),addCourseFilter(courseExamples.group));
});
test('lazy code stays action-free until collect is explicitly added',()=>{
  const lazy=parseCourse(courseExamples.lazy);assert.equal(lazy.action,false);
  const action=addCourseAction(courseExamples.lazy);assert.equal(parseCourse(action).action,true);
  assert.equal(addCourseAction(action),action);
});
test('comparison keeps source, predicate and action but removes the exchange',()=>{
  const grouped=addCourseFilter(courseExamples.group),narrow=narrowCourseCode(grouped),model=courseModel(narrow,records);
  assert.equal(model.plan.output.kind,'select');assert.equal(model.plan.filter?.value,100);
  assert.equal(model.plan.action,true);assert.equal(model.sim.edges.length,0);assert.equal(model.sim.result.length,6);
});
test('DuckDB verification uses the identical eight-row source, never the free playground sample',()=>{
  const sql=courseResultSql(parseCourse(addCourseFilter(courseExamples.group)));
  assert.ok(sql.includes(courseSourceSql));assert.doesNotMatch(sql,/LIMIT 24/);
  assert.match(sql,/WHERE "capacity" >= 100/);
});
test('a prediction accepts either ready-task pair and forbids double placement or busy cores',()=>{
  const first=placePrediction({},3,1);assert.equal(first.ok,true);
  assert.equal(placePrediction(first.slots,3,0).ok,false);
  assert.equal(placePrediction(first.slots,2,1).ok,false);
  const second=placePrediction(first.slots,1,0);assert.equal(second.ok,true);
  assert.equal(Object.keys(second.slots).length,2);
  assert.equal(placePrediction({},2,0,[2]).ok,false);
  assert.equal(placePrediction({},1,0,[],{1:1}).ok,false);
  assert.equal(placePrediction({},4,0).ok,false);
});
test('freeing a slot completes work and starts a different pending task without duplicating running work',()=>{
  let state=freeSlot({0:0,1:1},[]);assert.deepEqual(state.done,[0]);assert.deepEqual(state.running,{0:2,1:1});
  state=freeSlot(state.running,state.done);assert.equal(state.started,3);assert.equal(new Set(Object.values(state.running)).size,2);
  const idle=freeSlot({},[0,1,2,3]);assert.equal(idle.finished,undefined);assert.deepEqual(idle.running,{});
});
test('row routing and local-vs-remote fetch honor the learner’s accepted task placement',()=>{
  const model=courseModel(addCourseFilter(courseExamples.group),records);
  const original=executionLocations(model,1),alternative=executionLocations(model,1,{0:1});
  assert.equal(original.mapper,0);assert.equal(original.remote,true);
  assert.equal(alternative.mapper,1);assert.equal(alternative.reducer,1);assert.equal(alternative.remote,false);
  const narrow=courseModel(narrowCourseCode(addCourseFilter(courseExamples.group)),records);
  assert.equal(executionLocations(narrow,1,{0:1}).remote,false);
  assert.throws(()=>executionLocations(model,999));
});
test('course rejects missing/changed lesson data and unsupported code instead of inventing a scenario',()=>{
  assert.throws(()=>courseRows(records.slice(1)));assert.throws(()=>courseRows(records.map(row=>({...row,event_id:1}))));
  assert.throws(()=>parseCourse(courseExamples.group.replace('event_sessions','orders')));
  assert.throws(()=>parseCourse(courseExamples.group.replace('groupBy("event_id")','groupBy("session_id")')));
  assert.throws(()=>parseCourse('import os\nos.system("anything")'));
  assert.deepEqual(storageAnswers(true),['memory','shuffle','driver']);assert.deepEqual(storageAnswers(false),['memory','absent','driver']);
});
