import {test} from 'node:test';
import assert from 'node:assert/strict';
import {courseCodeLines,courseCodeFocus} from '../src/lib/spark-code-focus.ts';
import {courseExamples,addCourseFilter} from '../src/lib/spark-course.ts';
const source=addCourseFilter(courseExamples.group),lines=courseCodeLines(source);
const number=(role:string)=>lines.find(line=>line.role===role)!.number;
test('source mapping follows real line numbers, including blank lines and comments',()=>{
  const shifted=courseCodeLines('\n# collect() and <img src=x> are only comment text\n'+source);
  assert.equal(shifted.find(l=>l.role==='source')!.number,number('source')+2);
  assert.equal(shifted[1].role,'comment');
  assert.equal(shifted.map(l=>l.text).join('\n'),'\n# collect() and <img src=x> are only comment text\n'+source);
  assert.equal(courseCodeLines(courseExamples.lazy).some(l=>l.role==='action'),false);
});
test('recipe animation follows the source, filter and grouping statements in order',()=>{
  for(const [phase,role] of [[1,'source'],[2,'filter'],[3,'aggregate']] as const)assert.deepEqual(courseCodeFocus(lines,{step:0,phase,action:false}).active,[number(role)]);
});
test('DAG inspection relates the final operation to its upstream input lines',()=>{
  const focus=courseCodeFocus(lines,{step:1,phase:0,action:false,dependency:true});
  assert.deepEqual(focus.active,[number('aggregate')]);
  assert.deepEqual(focus.related,[number('source'),number('filter')]);
  assert.deepEqual(courseCodeFocus(lines,{step:1,phase:0,action:false,operation:0}).active,[number('source')]);
});
test('tasks reuse transformations; Stage 1 relates to the original grouping, not a fake new line',()=>{
  assert.deepEqual(courseCodeFocus(lines,{step:3,phase:0,action:true,stage:0}).active,[number('source'),number('filter'),number('aggregate')]);
  const final=courseCodeFocus(lines,{step:3,phase:0,action:true,stage:1});
  assert.deepEqual(final.active,[number('aggregate')]);assert.match(final.explanation,/no extra PySpark statement/);
});
test('shuffle write and read share the grouping line while final collection points to the action',()=>{
  for(const phase of [2,3])assert.deepEqual(courseCodeFocus(lines,{step:5,phase,action:true,passes:true}).active,[number('aggregate')]);
  assert.deepEqual(courseCodeFocus(lines,{step:5,phase:4,action:true}).active,[number('action')]);
  assert.deepEqual(courseCodeFocus(lines,{step:5,phase:2,action:true,passes:false}).active,[number('filter')]);
  const narrow=courseCodeLines(courseExamples.narrow),focus=courseCodeFocus(narrow,{step:5,phase:2,action:true,passes:true});assert.equal(narrow.find(l=>l.number===focus.active[0])!.role,'select');assert.match(focus.explanation,/no shuffle data/);
});
test('all focus sets refer to existing statements, exclude imports/comments and distinguish related input',()=>{
  for(let step=0;step<6;step++)for(let phase=0;phase<5;phase++){
    const f=courseCodeFocus(lines,{step,phase,action:true});assert.ok(f.active.length>0);
    assert.ok(f.active.every(n=>!f.related.includes(n)));
    for(const n of [...f.active,...f.related])assert.ok(['source','filter','aggregate','select','action'].includes(lines.find(l=>l.number===n)!.role));
  }
});
