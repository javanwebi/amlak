import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guideTargets,
  guideState,
  targetAligned,
  guideInstruction,
  type GuideTarget,
} from './guidedPhotoPlan';
import { mergeRelativeClouds, type LocalCloud } from './localSpatialPreview';

const fov={hfov:65,vfov:50};

test('first wall position requests a complete overlapping horizon sweep',()=>{
  const targets=guideTargets(25,fov,'walls',0);
  assert.ok(targets.length>=6);
  assert.ok(targets.every(target=>target.section==='walls'));
  assert.equal(new Set(targets.map(target=>target.id)).size,targets.length);
  assert.ok(targets.some(target=>Math.abs(target.yaw-25)<1));
});

test('later perimeter positions use a short three-view sweep',()=>{
  const targets=guideTargets(90,fov,'walls',1);
  assert.equal(targets.length,3);
  assert.deepEqual(targets.map(target=>target.id),[
    'walls-path-left','walls-path-center','walls-path-right',
  ]);
  assert.ok(targets.every(target=>target.section==='walls'));
});

test('floor and ceiling passes explicitly include nadir and zenith',()=>{
  const floor=guideTargets(0,fov,'floor');
  const ceiling=guideTargets(0,fov,'ceiling');
  assert.ok(floor.some(target=>target.id==='floor-nadir'&&target.pitch===-86));
  assert.ok(ceiling.some(target=>target.id==='ceiling-zenith'&&target.pitch===86));
  assert.ok(floor.every(target=>target.section==='floor'));
  assert.ok(ceiling.every(target=>target.section==='ceiling'));
});

test('guide state advances only after all targets in the current phase are saved',()=>{
  const targets=guideTargets(0,fov,'walls',1);
  const frames=targets.slice(0,2).map((target,index)=>({
    targetId:target.id,guideYaw:0,transition:false,hfov:65,vfov:50,
  }));
  const partial=guideState(frames,0,fov,'walls',1);
  assert.equal(partial.count,2);
  assert.equal(partial.next?.id,'walls-path-right');
  const complete=guideState([...frames,{targetId:targets[2].id,transition:false}],0,fov,'walls',1);
  assert.equal(complete.next,null);
  const transitionOnly=guideState([{targetId:targets[2].id,transition:true}],0,fov,'walls',1);
  assert.equal(transitionOnly.count,0);
});

test('target alignment checks both angle and movement stability',()=>{
  const target:GuideTarget={id:'center',yaw:0,pitch:0,section:'walls',yawTolerance:10,pitchTolerance:8};
  assert.equal(targetAligned(target,5,3,4),true);
  assert.equal(targetAligned(target,25,3,4),false);
  assert.equal(targetAligned(target,5,3,14),false);
});

test('guidance tells the user which way to correct the phone',()=>{
  const target:GuideTarget={id:'upper-right',yaw:30,pitch:20,section:'upper',yawTolerance:8,pitchTolerance:6};
  assert.equal(guideInstruction(target,0,0),'گوشی را کمی بالا بگیرید');
  assert.equal(guideInstruction(target,30,20),'جهت درست است؛ گوشی را ثابت نگه دارید تا عکس خودکار ثبت شود');
});

test('sequential pair clouds merge into one shared relative coordinate frame',()=>{
  const makeSegment=(firstKey:string,secondKey:string,translation:[number,number,number],offset=0):LocalCloud=>({
    firstKey,secondKey,translation,inliers:12,scale:'relative',
    points:Array.from({length:12},(_,i)=>({x:offset+i*.08,y:0,z:1,color:'rgb(20,30,40)'})),
  });
  const merged=mergeRelativeClouds([
    makeSegment('a','b',[1,0,0]),
    makeSegment('b','c',[0,0,1]),
  ]);
  assert.ok(merged);
  assert.equal(merged.pairCount,2);
  assert.equal(merged.firstKey,'a');
  assert.equal(merged.secondKey,'c');
  assert.ok(merged.points.some(point=>point.x>=1&&point.z>=1));
  assert.ok(merged.points.length>=24);
});

test('cloud merge stops at the first segment without a translation',()=>{
  const points=Array.from({length:12},(_,i)=>({x:i*.1,y:0,z:1,color:'rgb(1,2,3)'}));
  const merged=mergeRelativeClouds([
    {points,firstKey:'a',secondKey:'b',inliers:12,translation:[1,0,0],scale:'relative'},
    {points,firstKey:'b',secondKey:'c',inliers:12,scale:'relative'},
  ]);
  assert.ok(merged);
  assert.equal(merged.pairCount,1);
  assert.equal(merged.secondKey,'b');
});
