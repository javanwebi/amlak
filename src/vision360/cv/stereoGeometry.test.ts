import assert from 'node:assert/strict';
import {test} from 'node:test';
import {eulerToRotMatrix,rotateVec3,transposeMat3,type Vec3,type Mat3} from './captureMath';
import {reconstructPair,type LocalCloud} from './localSpatialPreview';
import type {FeatureSet} from './featureVision';
import {selectStereoPairs,consensusBaseline,estimateRoomAlignment,composeRoomTransform,transformPoint,type StereoFrame} from './stereoGeometry';
const I:Mat3=[1,0,0,0,1,0,0,0,1];
const frame=(key:string,roomId:string,viewpoint:'primary'|'offset',slotId:string,time:number):StereoFrame=>({key,roomId,viewpoint,slotId,timestampMs:time,width:320,height:320,hfov:90,vfov:90,rotation:I,pitch:0,yaw:0,sharpness:80});
const basePoints:Vec3[]=Array.from({length:36},(_,i)=>[(i%6-2.5)*.5,(Math.floor(i/6)-2.5)*.42,4+(i%5)*.45]);
function features(points:Vec3[],camera:Vec3):FeatureSet{
 const descriptors=new Uint32Array(points.length*8);let seed=75429;
 for(let i=0;i<descriptors.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;descriptors[i]=seed;}
 return{width:320,height:320,descriptors,keypoints:points.map(p=>({x:160+(p[0]-camera[0])*160/(p[2]-camera[2]),y:160-(p[1]-camera[1])*160/(p[2]-camera[2]),score:100,angle:0}))};
}
const rgba=new Uint8ClampedArray(320*320*4).fill(120);
test('long capture times do not break paired viewpoints and rooms never mix',()=>{
 const a=frame('a','entry','primary','h_0',100),b=frame('b','entry','offset','h_0',30000);
 const c=frame('c','bed','offset','h_0',32000);
 const d={...frame('d','entry','offset','h_1',34000),transition:true};
 assert.deepEqual(selectStereoPairs([a,c,b,d]).map(p=>[p.primary.key,p.offset.key]),[['a','b']]);
});
test('triangulation recovers synthetic relative depth and rejects pure rotation',()=>{
 const a=frame('a','entry','primary','h_0',100),b=frame('b','entry','offset','h_0',5000);
 const fa=features(basePoints,[0,0,0]),fb=features(basePoints,[1,0,0]);
 const pair=reconstructPair(a,b,fa,fb,rgba);
 assert.ok(pair);assert.ok(pair.translationDirection![0]>.99);
 const fixed=reconstructPair(a,b,fa,fb,rgba,[1,0,0]);
 assert.ok(fixed);assert.ok(fixed.points.length>=30);
 for(const track of fixed.tracks!.filter(t=>t.frameKey==='a')){
  const p=basePoints[track.featureIndex];
  assert.ok(Math.hypot(track.point.x-p[0],track.point.y-p[1],track.point.z-p[2])<.02);
 }
 assert.equal(reconstructPair(a,b,fa,fa,rgba),null);
});
test('shared translation consensus requires more than one direction and rejects conflicting baselines',()=>{
 const make=(direction:Vec3):LocalCloud=>({points:Array.from({length:20},()=>({x:0,y:0,z:2,color:'#fff'})),firstKey:'a',secondKey:'b',inliers:20,scale:'relative',translationDirection:direction});
 assert.equal(consensusBaseline([make([1,0,0])]),null);
 assert.equal(consensusBaseline([make([1,0,0]),make([-1,0,0])]),null);
 const c=consensusBaseline([make([1,0,0]),make([.99,.08,0]),make([0,0,1])]);
 assert.ok(c&&c[0]>.99);
});
test('room registration estimates relative scale and translation and rejects unrelated landmarks',()=>{
 const translation:Vec3=[3,.5,-2];
 const matches=basePoints.map(p=>({target:p,source:transformPoint(p,{scale:1.7,translation})}));
 matches.push({source:[100,100,100],target:[1,1,1]},{source:[-100,-100,-100],target:[2,2,2]});
 const result=estimateRoomAlignment(matches);
 assert.ok(result);assert.ok(Math.abs(result.scale-1.7)<.01);
 for(let i=0;i<3;i++)assert.ok(Math.abs(result.translation[i]-translation[i])<.01);
 const absolute=composeRoomTransform({roomId:'a',scale:2,translation:[1,0,0]},'b',result);
 assert.ok(Math.abs(absolute.scale-3.4)<.02);
 assert.equal(estimateRoomAlignment(basePoints.map((p,i)=>({target:p,source:[i*3,Math.sin(i)*12,Math.cos(i*7)*10]}))),null);
 assert.equal(estimateRoomAlignment(Array.from({length:12},(_,i)=>({source:[i+2,0,0],target:[i,0,0]}))),null);
});

test('opposite-facing photographs reconstruct the same world translation',()=>{
 const rotation=eulerToRotMatrix(180,0,0);
 const a={...frame('a','entry','primary','h_5',100),rotation,yaw:180};
 const b={...frame('b','entry','offset','h_5',5000),rotation,yaw:180};
 const world=basePoints.map(p=>rotateVec3(rotation,p));
 const local=world.map(p=>rotateVec3(transposeMat3(rotation),p));
 const cameraLocal=rotateVec3(transposeMat3(rotation),[1,0,0]);
 const pair=reconstructPair(a,b,features(local,[0,0,0]),features(local,cameraLocal),rgba);
 assert.ok(pair&&pair.translationDirection![0]>.99);
 const track=pair.tracks!.find(t=>t.frameKey==='a')!;
 const expected=world[track.featureIndex];
 assert.ok(Math.hypot(track.point.x-expected[0],track.point.y-expected[1],track.point.z-expected[2])<.02);
});
