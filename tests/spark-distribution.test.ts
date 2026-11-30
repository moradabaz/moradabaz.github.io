import {test} from 'node:test';import assert from 'node:assert/strict';
import {distributionFrames} from '../src/lib/spark-distribution.ts';
import {courseModel,courseExamples,addCourseFilter,narrowCourseCode} from '../src/lib/spark-course.ts';
const records=[{session_id:1,event_id:1,capacity:400},{session_id:2,event_id:1,capacity:120},{session_id:3,event_id:1,capacity:80},{session_id:4,event_id:1,capacity:120},{session_id:9,event_id:2,capacity:800},{session_id:10,event_id:2,capacity:120},{session_id:14,event_id:2,capacity:80},{session_id:15,event_id:2,capacity:400}];
const code=addCourseFilter(courseExamples.group),model=courseModel(code,records);
test('planning precedes task dispatch, while external input partitions precede reads',()=>{
 const frames=distributionFrames(model,code),kinds=frames.map(f=>f.kind);assert.ok(kinds.indexOf('action')<kinds.indexOf('analyze'));assert.ok(kinds.indexOf('analyze')<kinds.indexOf('optimize'));assert.ok(kinds.indexOf('optimize')<kinds.indexOf('stages'));assert.ok(kinds.indexOf('partitions')<kinds.indexOf('dispatch'));assert.ok(kinds.indexOf('dispatch')<kinds.indexOf('read'));
 for(const f of frames.slice(0,kinds.indexOf('dispatch')))assert.deepEqual(f.owners,{});
 assert.match(frames.find(f=>f.kind==='partitions')!.explanation,/equal size is not guaranteed/);
});
test('one-row read frames preserve source membership and load each of the eight rows exactly once',()=>{
 for(const schedule of ['waves','uneven'] as const){const frames=distributionFrames(model,code,schedule),reads=frames.filter(f=>f.kind==='read');assert.deepEqual(reads.map(f=>f.row).sort((a,b)=>a!-b!),[1,2,3,4,9,10,14,15]);
 for(const f of reads){assert.ok(model.sim.partitions[f.partition!].some(r=>r.id===f.row));assert.equal(f.owners[f.partition!],f.executor);assert.ok(f.active.includes(f.partition!));}
 assert.deepEqual(frames.at(-1)!.loaded,{0:2,1:2,2:2,3:2});}
});
test('both equal and uneven schedules respect one running task per executor and keep waiting tasks unassigned',()=>{
 for(const schedule of ['waves','uneven'] as const){const frames=distributionFrames(model,code,schedule);
 for(const f of frames){assert.ok(f.active.length<=2);assert.equal(new Set(f.active.map(p=>f.owners[p])).size,f.active.length);assert.ok(f.active.every(p=>!f.done.includes(p)));for(const p of Object.keys(f.loaded).map(Number))assert.ok(f.owners[p]!==undefined);}
 const owners=Object.values(frames.at(-1)!.owners);assert.equal(owners.filter(e=>e===0).length,schedule==='waves'?2:3);assert.equal(owners.filter(e=>e===1).length,schedule==='waves'?2:1);}
});
test('frame snapshots do not mutate earlier task ownership or row visibility',()=>{
 const frames=distributionFrames(model,code),dispatch=frames.find(f=>f.kind==='dispatch')!,read=frames.find(f=>f.kind==='read')!;assert.deepEqual(dispatch.loaded,{});assert.deepEqual(dispatch.owners,{0:0,1:1});assert.equal(Object.values(read.loaded).reduce((a,b)=>a+b,0),1);assert.deepEqual(frames[0].owners,{});
});
test('lazy code builds a recipe without dispatch or reads; narrow plans have no grouping exchange',()=>{
 const lazy=distributionFrames(courseModel(courseExamples.lazy,records),courseExamples.lazy);assert.equal(lazy.at(-1)!.kind,'lazy');assert.ok(lazy.every(f=>!f.active.length&&!Object.keys(f.loaded).length&&!f.stages));
 const narrow=narrowCourseCode(code),frames=distributionFrames(courseModel(narrow,records),narrow);assert.match(frames.find(f=>f.kind==='stages')!.explanation,/no grouping exchange/);assert.ok(frames.filter(f=>f.kind==='read').every(f=>f.roles[0]==='source'));
});
