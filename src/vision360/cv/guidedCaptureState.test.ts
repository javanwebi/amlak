import test from 'node:test';
import assert from 'node:assert/strict';
import { updateCaptureHold, countTransitionFrames, canConfirmArrival, targetAligned, targetMarker } from './guidedCaptureState.ts';
test('capture requires uninterrupted stable samples',()=>{
  let h=updateCaptureHold(null,'a',1000,900);
  h=updateCaptureHold(h.hold,'a',1480,900);assert.equal(h.ready,false);
  h=updateCaptureHold(h.hold,'a',1960,900);assert.equal(h.ready,true);
  h=updateCaptureHold(h.hold,'a',4000,900);assert.equal(h.ready,false);
  h=updateCaptureHold(h.hold,'b',4480,900);assert.equal(h.ready,false);
});
test('only current source transition frames establish arrival eligibility',()=>{
 const door={sourceId:'a',time:100};
 const frames=[{roomId:'a',timestampMs:90,transition:true},{roomId:'b',timestampMs:110,transition:true},{roomId:'a',timestampMs:120},{roomId:'a',timestampMs:130,transition:true}];
 assert.equal(countTransitionFrames(frames,door),1);
 assert.equal(canConfirmArrival(frames,door),false);
 assert.equal(canConfirmArrival([...frames,{roomId:'a',timestampMs:140,transition:true}],door),true);
});
test('misaligned guide stays visibly outside the reticle',()=>{
 assert.equal(targetAligned(10,0),false);
 assert.ok(targetMarker(10,0).x>100);
 assert.ok(targetMarker(0,20).y<0);
 assert.deepEqual(targetMarker(0,0),{x:50,y:50});
 assert.equal(targetAligned(-9,9),true);
});
