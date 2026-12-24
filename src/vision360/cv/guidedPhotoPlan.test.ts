import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guideTargets,
  guideState,
  targetAligned,
  guideInstruction,
  type GuideTarget,
} from './guidedPhotoPlan';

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
