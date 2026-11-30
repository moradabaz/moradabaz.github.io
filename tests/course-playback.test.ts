import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CoursePlayback} from '../src/lib/course-playback.ts';
function setup(){
  let next=0;const timers=new Map<number,{fn:()=>void;delay:number}>(),phases:number[]=[];
  const player=new CoursePlayback(n=>phases.push(n),()=>{}, {schedule:(fn,delay)=>{timers.set(++next,{fn,delay});return next;},cancel:id=>{timers.delete(id as number);}});
  function tick(){const [id,timer]=[...timers.entries()][0];timers.delete(id);timer.fn();}
  return {player,timers,phases,tick};
}
test('slow playback advances exactly one synchronized phase and stops at the last phase',()=>{
  const {player,timers,phases,tick}=setup();player.reset(3,true);
  assert.equal([...timers.values()][0].delay,2000);
  tick();assert.deepEqual(phases,[0,1]);assert.equal(timers.size,1);
  tick();tick();assert.deepEqual(phases,[0,1,2,3]);assert.equal(player.playing,false);assert.equal(timers.size,0);
});
test('pause cancels pending advancement and resume continues from the same phase',()=>{
  const {player,timers,phases,tick}=setup();player.reset(4,true);tick();player.pause();
  assert.equal(timers.size,0);assert.equal(player.phase,1);player.play();tick();assert.deepEqual(phases,[0,1,2]);
});
test('manual next stays paused and cannot advance beyond the last phase',()=>{
  const {player,timers,phases}=setup();player.reset(2,true);player.next();assert.equal(timers.size,0);assert.equal(player.playing,false);
  player.next();player.next();assert.deepEqual(phases,[0,1,2]);assert.equal(player.phase,2);
});
test('previous cancels autoplay and restores the preceding phase without going below zero',()=>{
  const {player,timers,phases,tick}=setup();player.reset(3,true);tick();tick();player.previous();
  assert.equal(player.phase,1);assert.equal(player.playing,false);assert.equal(timers.size,0);
  player.previous();player.previous();assert.deepEqual(phases,[0,1,2,1,0]);
  player.play();tick();assert.equal(player.phase,1);
});
test('previous from completion reopens the last phase and allows forward traversal again',()=>{
  const {player,phases}=setup();player.reset(2);player.next();player.next();player.previous();player.next();assert.deepEqual(phases,[0,1,2,1,2]);
  player.reset(0);player.previous();assert.equal(player.phase,0);assert.equal(player.playing,false);
});
test('speed changes replace one pending tick without skipping a phase or starting paused playback',()=>{
  const {player,timers,tick}=setup();player.reset(3,true);player.setDelay(3000);assert.equal(timers.size,1);assert.equal([...timers.values()][0].delay,3000);
  tick();assert.equal(player.phase,1);player.pause();player.setDelay(1000);assert.equal(timers.size,0);player.play();assert.equal([...timers.values()][0].delay,1000);
  player.setDelay(0);assert.equal(player.delay,1000);
});
test('replay and slide reset discard old ticks, while manual/reduced-motion initialization remains at phase zero',()=>{
  const {player,timers,phases,tick}=setup();player.reset(1,true);tick();player.play();assert.equal(player.phase,0);tick();assert.deepEqual(phases,[0,1,0,1]);
  player.reset(4,false);assert.equal(player.phase,0);assert.equal(timers.size,0);player.next();assert.equal(player.phase,1);
  player.reset(0);player.play();assert.equal(timers.size,0);assert.equal(player.playing,false);
});
