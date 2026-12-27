import test from 'node:test';
import assert from 'node:assert/strict';
import {
  guideTargets,
  guideState,
  targetAligned,
  guideInstruction,
  guideOffset,
  type GuideTarget,
} from './guidedPhotoPlan';
import { mergeRelativeClouds, selectSpatialFrameKeys, type LocalCloud, type SpatialFrame } from './localSpatialPreview';
import { createGaussianPreviewPly } from './gaussianPreviewPly';
import { parseGaussianPlyBuffer } from '../spatial3d/splatParser';

const fov={hfov:65,vfov:50};

test('spatial frame selection balances sharpness with camera-angle coverage',()=>{
  const frame=(key:string,yaw:number,sharpness:number):SpatialFrame=>({
    key,timestampMs:sharpness,width:320,height:240,hfov:65,vfov:50,
    rotation:[Math.cos(yaw*Math.PI/180),0,Math.sin(yaw*Math.PI/180),0,1,0,-Math.sin(yaw*Math.PI/180),0,Math.cos(yaw*Math.PI/180)],
    pitch:0,yaw,sharpness,
  });
  const frames=[
    frame('front-sharp',0,100),
    frame('front-near-duplicate',8,98),
    frame('right',90,82),
    frame('back',180,76),
    frame('left',270,70),
  ];
  const selected=selectSpatialFrameKeys(frames,4);
  assert.equal(selected.length,4);
  assert.ok(selected.includes('front-sharp'));
  assert.ok(selected.includes('right'));
  assert.ok(selected.includes('back'));
  assert.ok(selected.includes('left'));
  assert.ok(!selected.includes('front-near-duplicate'));
});

test('first wall position requests a complete overlapping horizon sweep',()=>{
  const targets=guideTargets(25,fov,'walls',0);
  assert.ok(targets.length>=6);
  assert.ok(targets.every(target=>target.section==='walls'));
  assert.equal(new Set(targets.map(target=>target.id)).size,targets.length);
  assert.ok(targets.some(target=>Math.abs(target.yaw-25)<1));
});

test('every perimeter position provides a full overlapping horizon',()=>{
  const targets=guideTargets(90,fov,'walls',1);
  assert.ok(targets.length>=10);
  assert.deepEqual(targets,guideTargets(90,fov,'walls',0));
  assert.ok(targets.every(target=>target.section==='walls'));
});
test('guide marker stays within 24 pixels of the centre',()=>{
  const target=guideTargets(0,fov,'walls',0)[0];
  assert.deepEqual(guideOffset(target,0,0),{x:0,y:0});
  assert.equal(Math.abs(guideOffset(target,170,75).x),24);
  assert.equal(Math.abs(guideOffset(target,170,75).y),24);
});
test('floor and ceiling passes explicitly include nadir and zenith',()=>{
  const floor=guideTargets(0,fov,'floor');
  const ceiling=guideTargets(0,fov,'ceiling');
  assert.ok(floor.some(target=>target.id==='floor-nadir'&&target.pitch===-86));
  assert.ok(ceiling.some(target=>target.id==='ceiling-zenith'&&target.pitch===86));
  assert.ok(floor.every(target=>target.section==='floor'));
  assert.ok(ceiling.every(target=>target.section==='ceiling'));
});

test('narrow vertical lenses request enough tilted rings to cover floor and ceiling',()=>{
  for(const phase of ['floor','ceiling'] as const){
    const pitches=[0,...new Set(guideTargets(0,{hfov:45,vfov:30},phase).map(t=>Math.abs(t.pitch)))].sort((a,b)=>a-b);
    assert.ok(pitches.length>=4);
    assert.ok(pitches.slice(1).every((p,i)=>p-pitches[i]<=30));
  }
});
test('guide state advances only after all targets in the current phase are saved',()=>{
  const targets=guideTargets(0,fov,'walls',1);
  const frames=targets.slice(0,2).map((target,index)=>({
    targetId:target.id,guideYaw:0,transition:false,hfov:65,vfov:50,
  }));
  const partial=guideState(frames,0,fov,'walls',1);
  assert.equal(partial.count,2);
  assert.equal(partial.next?.id,targets[2].id);
  const complete=guideState(targets.map(t=>({targetId:t.id,guideYaw:0,transition:false})),0,fov,'walls',1);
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
  assert.equal(guideInstruction(target,30,20),'جهت درست است؛ گوشی را ثابت نگه دارید تا تصویر ثبت شود');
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

test('Gaussian PLY preview round-trips through the bundled viewer parser',async()=>{
  const points=Array.from({length:30},(_,i)=>({
    x:(i%5)*0.12,y:Math.floor(i/5)*0.09,z:(i%3)*0.07,
    color:'rgb(40,120,210)',
  }));
  const cloud:LocalCloud={points,firstKey:'a',secondKey:'b',inliers:30,pairCount:1,translation:[1,0,0],scale:'relative'};
  const blob=createGaussianPreviewPly(cloud);
  const text=await blob.text();
  assert.match(text,/comment visualization proxy only/);
  assert.match(text,/element vertex 30/);
  const parsed=parseGaussianPlyBuffer(await blob.arrayBuffer(),true);
  assert.equal(parsed.count,30);
  assert.ok(Math.abs(parsed.positions[0]-points[0].x)<1e-5);
  assert.ok(Math.abs(parsed.positions[1]-points[0].y)<1e-5);
  assert.ok(Math.abs(parsed.positions[2]-points[0].z)<1e-5);
  assert.ok(parsed.scales[0]>0);
  assert.equal(parsed.colors[0],40);
  assert.equal(parsed.colors[1],120);
  assert.equal(parsed.colors[2],210);
});

test('Gaussian PLY export rejects empty clouds and caps oversized point sets',async()=>{
  assert.throws(()=>createGaussianPreviewPly({points:[],firstKey:'a',secondKey:'b',inliers:0,scale:'relative'}));
  const points=Array.from({length:100},(_,i)=>({x:i*.01,y:0,z:0,color:'rgb(1,2,3)'}));
  const blob=createGaussianPreviewPly({points,firstKey:'a',secondKey:'b',inliers:100,scale:'relative'},24);
  assert.match(await blob.text(),/element vertex 24/);
});

test('relative cloud merge averages colors for points sharing a voxel',()=>{
  const aPoints=Array.from({length:12},(_,i)=>({x:0.01+i*0.2,y:0.01,z:0.01,color:'rgb(20,40,60)'}));
  const bPoints=Array.from({length:12},(_,i)=>({x:-0.99+i*0.2,y:0.01,z:0.01,color:'rgb(100,120,140)'}));
  const a:LocalCloud={points:aPoints,firstKey:'a',secondKey:'b',inliers:12,translation:[1,0,0],scale:'relative'};
  const b:LocalCloud={points:bPoints,firstKey:'b',secondKey:'c',inliers:12,translation:[0,0,1],scale:'relative'};
  const merged=mergeRelativeClouds([a,b],0.1);
  assert.ok(merged);
  const fused=merged.points.find(p=>Math.abs(p.x-0.01)<1e-6&&Math.abs(p.z-0.01)<1e-6);
  assert.equal(fused?.color,'rgb(60,80,100)');
});
