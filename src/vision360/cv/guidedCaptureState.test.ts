import test from 'node:test';
import assert from 'node:assert/strict';
import { updateCaptureHold, countTransitionFrames, canConfirmArrival, targetAligned, targetMarker, leftwardTargetPlan, canCaptureGuided, screenGuideMarker } from './guidedCaptureState.ts';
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

test('explicit anchor gates capture and horizon sweeps left',()=>{
 const plan=leftwardTargetPlan([{id:'h_0',ring:'horizon',yawDeg:0,pitchDeg:0,labelFa:''},{id:'h_1',ring:'horizon',yawDeg:40,pitchDeg:0,labelFa:''},{id:'u_0',ring:'upper',yawDeg:20,pitchDeg:40,labelFa:''},{id:'l_0',ring:'lower',yawDeg:20,pitchDeg:-40,labelFa:''}]);
 assert.deepEqual(plan.map(s=>s.id),['h_0','h_1','l_0','u_0']);assert.equal(plan[1].yawDeg,-40);
 assert.equal(canCaptureGuided(null,false),false);assert.equal(canCaptureGuided(0,false),true);assert.equal(canCaptureGuided(null,true),true);
 assert.equal(screenGuideMarker(-40,0).x,7);assert.deepEqual(screenGuideMarker(0,0),{x:50,y:50});
});

test('generic quaternion sensor matches W3C screen orientation and rejects invalid values',async()=>{
 const {quaternionOrientationToCameraPose,w3cOrientationToCameraPose,rotationGeodesicAngleDeg}=await import('./captureMath.ts');
 const q=[Math.SQRT1_2,0,0,Math.SQRT1_2];
 for(const screen of [0,90,180,270]){
   const a=quaternionOrientationToCameraPose(q,screen,0);
   const b=w3cOrientationToCameraPose({alphaDeg:0,betaDeg:90,gammaDeg:0,screenAngleDeg:screen,yawZeroWorldDeg:0});
   assert.ok(a);assert.ok(rotationGeodesicAngleDeg(a.rotCamToWorld,b.rotCamToWorld)<.001);
 }
 assert.equal(quaternionOrientationToCameraPose([0,0,0,0]),null);
});

test('camera fallback automatically starts after a short sensor grace period',async()=>{
 const {shouldStartVisualFallback}=await import('./guidedCaptureState.ts');
 assert.equal(shouldStartVisualFallback(1299,false,false,false),false);
 assert.equal(shouldStartVisualFallback(1300,false,false,false),true);
 assert.equal(shouldStartVisualFallback(4999,false,false,true),false);
 assert.equal(shouldStartVisualFallback(5000,false,false,true),true);
 assert.equal(shouldStartVisualFallback(10000,true,false,false),false);
 assert.equal(shouldStartVisualFallback(10000,false,true,false),false);
});

test('camera projection starts at tapped ray and next horizon target appears left',async()=>{
 const {projectGuidedPoint}=await import('./guidedCaptureState.ts');
 const {eulerToRotMatrix}=await import('./captureMath.ts');
 const v={width:390,height:844,imageWidth:1080,imageHeight:1920,hfov:48,vfov:74};
 const origin=eulerToRotMatrix(0,0,0);
 const start=projectGuidedPoint(0,0,origin,v);
 assert.equal(start.x,50);assert.equal(start.y,50);assert.equal(start.aligned,true);
 const left=projectGuidedPoint(-36,0,origin,v);assert.ok(left.x<20);assert.equal(left.aligned,false);
 const moved=projectGuidedPoint(-36,0,eulerToRotMatrix(-36,0,0),v);assert.equal(moved.aligned,true);
 const high=projectGuidedPoint(0,30,origin,v);assert.ok(high.y<50);assert.equal(high.aligned,false);
 const behind=projectGuidedPoint(180,0,origin,v);assert.equal(behind.aligned,false);
});

test('center click is an aligned first ray at any absolute phone pitch',async()=>{
 const {createGuideFrame,projectGuideFramePoint,startFrameDifference}=await import('./guidedCaptureState.ts');
 const {eulerToRotMatrix}=await import('./captureMath.ts');
 const v={width:390,height:844,imageWidth:1080,imageHeight:1920,hfov:48,vfov:74};
 for(const pitch of [0,45,75,-70]){
   const camera=eulerToRotMatrix(26,pitch,13);
   const frame=createGuideFrame(camera,.5,.5,v.hfov,v.vfov);
   assert.equal(projectGuideFramePoint(frame,0,0,camera,v).aligned,true);
   assert.ok(projectGuideFramePoint(frame,-36,0,camera,v).x<20);
 }
 assert.equal(startFrameDifference(new Uint8Array([10,20]),new Uint8Array([12,24])),3);
 assert.equal(startFrameDifference(new Uint8Array([10]),new Uint8Array([10,20])),Infinity);
});

test('image tracking follows actual shifted textured pixels and rejects a blank image',async()=>{
 const {matchGuideFlow}=await import('./guideOpticalFlow.ts');
 const w=160,h=120,a=new Uint8Array(w*h),b=new Uint8Array(w*h);
 let seed=123;
 for(let i=0;i<a.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;a[i]=seed>>>24;}
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)b[y*w+x]=x>=6?a[y*w+x-6]:0;
 const {source,target,matches}=matchGuideFlow({gray:a,width:w,height:h},{gray:b,width:w,height:h});
 assert.ok(matches.length>=7);
 assert.ok(matches.every(m=>Math.abs(target.keypoints[m.idxB].x-source.keypoints[m.idxA].x-6)<=1));
 assert.equal(matchGuideFlow({gray:new Uint8Array(w*h),width:w,height:h},{gray:new Uint8Array(w*h),width:w,height:h}).matches.length,0);
});
