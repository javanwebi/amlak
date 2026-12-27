import test from 'node:test';
import assert from 'node:assert/strict';
import { assessStationOverlap, stationsConnected } from './stationOverlap';
import type { FeatureSet } from './featureVision';

function fixture(variant:'same'|'shift'|'random'|'cluster'|'wrongGeometry'):FeatureSet{
  const width=360,height=300;let seed=variant==='random'?555:123;
  const descriptors=new Uint32Array(24*8);for(let i=0;i<descriptors.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;descriptors[i]=seed;}
  const keypoints=Array.from({length:24},(_,i)=>{let x=35+(i%6)*52,y=35+Math.floor(i/6)*68;if(variant==='shift'){x=x*.9+23;y=y*.9+11;}if(variant==='cluster'){x=10+(i%6)*3;y=10+Math.floor(i/6)*3;}if(variant==='wrongGeometry'){x=30+((i*7)%23)*13;y=20+((i*13)%23)*10;}return {x,y,score:50,angle:0};});
  return {width,height,keypoints,descriptors};
}

test('visual overlap accepts distributed consistent shifted features',()=>{const r=assessStationOverlap(fixture('same'),fixture('shift'));assert.equal(r.verified,true);assert.ok(r.inliers>=20);});
test('an unchanged view is not a new station',()=>assert.equal(assessStationOverlap(fixture('same'),fixture('same')).verified,false));
test('visual overlap rejects unrelated descriptors',()=>assert.equal(assessStationOverlap(fixture('same'),fixture('random')).verified,false));
test('visual overlap rejects geometrically inconsistent matches',()=>assert.equal(assessStationOverlap(fixture('same'),fixture('wrongGeometry')).verified,false));
test('visual overlap rejects localized repeated features',()=>assert.equal(assessStationOverlap(fixture('cluster'),fixture('cluster')).verified,false));
test('verified station links connect the entrance to every station',()=>{assert.equal(stationsConnected(['a','b','c'],[{from:'a',to:'b',verified:true},{from:'b',to:'c',verified:true}]),true);assert.equal(stationsConnected(['a','b','c'],[{from:'a',to:'b',verified:true},{from:'b',to:'c',verified:false}]),false);assert.equal(stationsConnected(['a'],[]),true);assert.equal(stationsConnected(['a','a'],[]),false);});

test('image pipeline matches overlapping translated camera-like texture and rejects unrelated pixels',async()=>{
  const {stationFrameFeatures}=await import('./stationOverlap');
  const width=360,height=300;
  function texture(seed:number){const img=new Uint8ClampedArray(width*height*4);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;seed=(Math.imul(seed,1664525)+1013904223)>>>0;const shade=20+(seed>>>24)*.8;img[i]=shade;img[i+1]=shade;img[i+2]=shade;img[i+3]=255;}return img;}
  const image=texture(123),translated=new Uint8ClampedArray(image.length);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(y*width+x)*4;const ax=x-13,ay=y-9;if(ax>=0&&ay>=0){const j=(ay*width+ax)*4;translated.set(image.subarray(j,j+4),i);}else{translated[i+3]=255;}}
  const a=stationFrameFeatures(image,width,height),b=stationFrameFeatures(translated,width,height),unrelated=stationFrameFeatures(texture(12345),width,height);
  assert.equal(assessStationOverlap(a,b).verified,true);
  assert.equal(assessStationOverlap(a,unrelated).verified,false);
});
