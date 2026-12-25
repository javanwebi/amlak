import { eulerToRotMatrix, projectPixelToRay, rotateVec3, sphericalDirection } from './cv/captureMath';
import type { CaptureRing, VisionFrameRecord } from './types';

type RGB = [number, number, number];
type Box = { min: [number,number,number]; max: [number,number,number]; color: RGB; mat: number };
export type DemoRoom = 'front_door' | 'entrance_hall' | 'living_room';
const W = 1280, H = 640;
const clampColor = (n: number) => Math.max(0, Math.min(255, n));
const frac = (x: number) => x - Math.floor(x);
const hash = (x: number, y: number, seed: number) => frac(Math.sin(x*127.1+y*311.7+seed*74.7)*43758.5453);
const box = (min: Box['min'], max: Box['max'], color: RGB, mat=0): Box => ({min,max,color,mat});
function furniture(room: DemoRoom): Box[] {
  const door = [
    box([-0.95,0,3.83],[0.95,2.52,3.98],[108,76,48],2),
    box([-1.07,0,3.76],[-0.95,2.65,4],[178,144,107]),
    box([0.95,0,3.76],[1.07,2.65,4],[178,144,107]),
    box([-1.07,2.51,3.76],[1.07,2.65,4],[178,144,107]),
    box([0.69,1.05,3.67],[0.82,1.12,3.82],[217,179,93]),
  ];
  const windows = [
    box([-3.97,1.12,-1.85],[-3.91,2.56,1.5],[150,202,214],3),
    box([-3.9,1.08,-1.9],[-3.79,1.18,1.55],[188,147,98]),
    box([-3.9,2.5,-1.9],[-3.79,2.6,1.55],[188,147,98]),
    box([-3.88,1.12,-0.23],[-3.79,2.56,-0.12],[188,147,98]),
  ];
  const decor = [
    box([1.55,1.18,3.88],[2.65,2.16,3.96],[162,104,75],4),
    box([-3.06,1.22,-3.96],[-1.85,2.22,-3.88],[93,134,119],4),
    box([-0.54,2.75,-0.54],[0.54,2.89,0.54],[239,210,155],5),
    box([2.62,0,-2.91],[3.1,0.64,-2.45],[149,92,55],2),
    box([2.52,0.64,-3.03],[3.2,1.58,-2.33],[75,111,75],4),
  ];
  if(room==='front_door') return [...door,...decor,
    box([-3.85,0,1.55],[-2.8,0.65,3.45],[150,119,78],2),
    box([-3.85,0.65,1.55],[-2.8,0.79,3.45],[191,163,116]),
    box([2.3,0,-0.42],[3.6,0.49,0.42],[139,96,59],2),
    box([-0.9,0.01,1.48],[0.9,0.035,3.03],[143,94,58],4),
  ];
  if(room==='entrance_hall') return [...door,...windows,...decor,
    box([2.9,0,-1.85],[3.84,0.88,0.96],[143,105,73],2),
    box([2.84,0.85,-1.95],[3.9,0.98,1.06],[206,179,130]),
    box([-0.95,0.01,-2.5],[0.95,0.034,2.5],[155,117,82],4),
    box([-3.88,0,-2.95],[-2.65,0.55,-0.8],[189,164,119]),
  ];
  return [...door,...windows,...decor,
    box([-2.9,0,-3.64],[1.6,0.48,-2.33],[165,142,107]),
    box([-2.95,0.45,-3.78],[1.65,1.2,-3.25],[191,169,134],4),
    box([-2.95,0.44,-3.28],[-2.5,0.98,-2.3],[180,154,118]),
    box([1.2,0.44,-3.28],[1.65,0.98,-2.3],[180,154,118]),
    box([-2.1,0.48,-3.3],[-1.47,0.93,-2.95],[126,147,125],4),
    box([0.35,0.48,-3.3],[1.0,0.93,-2.95],[136,98,74],4),
    box([-0.9,0.0,0.55],[1.05,0.13,1.5],[115,79,51],2),
    box([-0.98,0.53,0.47],[1.13,0.65,1.58],[160,119,75],2),
    box([-0.8,0.12,0.66],[-0.64,0.54,0.8],[110,74,45]),
    box([0.78,0.12,1.26],[0.94,0.54,1.4],[110,74,45]),
    box([-2.24,0.006,-2.8],[2.2,0.026,2.5],[162,121,94],4),
  ];
}
function renderPixel(dir: number[], objects: Box[], seed: number): RGB {
  const origin=[0,1.55,0]; let t=1e6, axis=0, col:RGB=[229,220,203], mat=0;
  // Room shell; ray exits the enclosing 8 x 8 x 3.1 m room.
  for(let k=0;k<3;k++){
    const d=dir[k]; if(Math.abs(d)<1e-8)continue;
    const edge=k===1?(d>0?3.1:0):(d>0?4:-4);
    const v=(edge-origin[k])/d;
    if(v<t && v>0){t=v;axis=k;mat=k===1?(d>0?5:1):0;col=k===1?(d>0?[235,229,212]:[169,131,92]):([224+(k===2?5:0),215,194] as RGB);}
  }
  for(const o of objects){
    let lo=-Infinity,hi=Infinity,a=0;
    for(let k=0;k<3;k++){
      const d=dir[k]; if(Math.abs(d)<1e-8){if(origin[k]<o.min[k]||origin[k]>o.max[k]){lo=Infinity;break;}continue;}
      const p=(o.min[k]-origin[k])/d,q=(o.max[k]-origin[k])/d;
      const enter=Math.min(p,q),exit=Math.max(p,q);
      if(enter>lo){lo=enter;a=k;}
      hi=Math.min(hi,exit);if(lo>hi)break;
    }
    if(lo>0 && lo<=hi && lo<t){t=lo;axis=a;col=o.color;mat=o.mat;}
  }
  const x=origin[0]+dir[0]*t,y=origin[1]+dir[1]*t,z=origin[2]+dir[2]*t;
  const u=axis===0?z:x,v=axis===1?z:y;
  let shade=axis===1?(dir[1]<0?0.98:0.93):axis===0?0.9:1;
  let texture=(hash(Math.floor(u*38),Math.floor(v*38),seed+mat)-0.5)*15;
  if(mat===1){const a=Math.floor(u*2.7),b=Math.floor(v*2.7);texture+=(hash(a,b,seed)-0.5)*26; if(frac(u*2.7)<0.035||frac(v*2.7)<0.035) texture-=35;}
  else if(mat===2){ texture+=(Math.sin(u*105+Math.sin(v*6)*2)+Math.sin(u*43))*7; if(frac(u*4)<0.03)texture-=20;}
  else if(mat===3){texture+=Math.sin(u*4+v*5)*17;if(frac(u*2)<0.04||frac(v*2)<0.035)texture-=42;}
  else if(mat===4){const a=Math.floor(u*12),b=Math.floor(v*12);texture+=(hash(a,b,seed+7)-0.5)*58;if(frac(u*6)<0.035||frac(v*8)<0.035)texture-=20;}
  else if(mat===0){texture+=(hash(Math.floor(u*2),Math.floor(v*2),seed)-0.5)*15; if(y<0.12||y>3.02)texture-=26; if(frac(u*1.6)<0.025&&y>0.14&&y<0.24)texture-=28;}
  else {texture+=(hash(Math.floor(u*5),Math.floor(v*5),seed)-0.5)*28; if(frac(u*1.7)<0.035 || frac(v*1.7)<0.035)texture-=20;}
  shade*=0.96-0.045*Math.min(4,Math.hypot(x,z))+(y*0.025);
  return [clampColor(col[0]*shade+texture),clampColor(col[1]*shade+texture),clampColor(col[2]*shade+texture)];
}
function canvasFor(w:number,h:number) {
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas در این مرورگر در دسترس نیست.');
  return {canvas,ctx};
}
function jpeg(canvas:HTMLCanvasElement):Promise<Blob>{
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('ساخت تصویر ناموفق بود.')),'image/jpeg',0.9));
}
export async function makeDemoPanorama(room:DemoRoom) {
  const {canvas,ctx}=canvasFor(W,H),image=ctx.createImageData(W,H);
  const objects=furniture(room),seed=room==='front_door'?1:room==='entrance_hall'?2:3;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const d=sphericalDirection((x+0.5)/W*360-180,90-(y+0.5)/H*180);
    const rgb=renderPixel(d,objects,seed);const i=(y*W+x)*4;
    image.data[i]=rgb[0];image.data[i+1]=rgb[1];image.data[i+2]=rgb[2];image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  return {image,blob:await jpeg(canvas)};
}
export async function makeDemoFrames(source:ImageData) {
  const poses:{yaw:number,pitch:number,ring:CaptureRing}[]=[];
  for(let yaw=0;yaw<360;yaw+=45)poses.push({yaw,pitch:0,ring:'horizon'});
  // Overlapping oblique captures reach both poles without relying on feature-poor straight-up/straight-down views.
  for(let yaw=0;yaw<360;yaw+=45){poses.push({yaw:yaw+22.5,pitch:43,ring:'upper'},{yaw:yaw+22.5,pitch:-43,ring:'lower'});}
  const width=384,height=384,hfov=108;
  const frames:Array<{record:VisionFrameRecord;blob:Blob}>=[];
  for(const [idx,p] of poses.entries()){
    const {canvas,ctx}=canvasFor(width,height),image=ctx.createImageData(width,height);
    const rot=eulerToRotMatrix(p.yaw,p.pitch,0);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const ray=rotateVec3(rot,projectPixelToRay(x+0.5,y+0.5,width,height,hfov,0,0));
      const yaw=Math.atan2(ray[0],ray[2]),pitch=Math.asin(Math.max(-1,Math.min(1,ray[1])));
      const sx=(Math.floor((yaw/(2*Math.PI)+0.5)*source.width)+source.width)%source.width;
      const sy=Math.max(0,Math.min(source.height-1,Math.floor((0.5-pitch/Math.PI)*source.height)));
      const a=(sy*source.width+sx)*4,b=(y*width+x)*4;
      image.data[b]=source.data[a];image.data[b+1]=source.data[a+1];image.data[b+2]=source.data[a+2];image.data[b+3]=255;
    }
    ctx.putImageData(image,0,0);
    const id='demo-frame-'+idx;
    frames.push({record:{id,projectId:'vision360-fixture-only',spaceId:'living_room',slotId:id,ring:p.ring,sensorYawDeg:p.yaw,sensorPitchDeg:p.pitch,sensorRollDeg:0,hfovDeg:hfov,vfovDeg:hfov,width,height,imageBlobKey:id,metrics:{sharpnessScore:0,lumaMean:0,overexposedRatio:0,underexposedRatio:0,stabilityScore:0,angularVelocityDegPerSec:0,keypointCount:0,overlapEstimatePct:0,passed:false,warnings:['Synthetic test frame; not camera quality certified.']},capturedAt:new Date().toISOString()},blob:await jpeg(canvas)});
    if(idx%4===0)await new Promise<void>(r=>setTimeout(r,0));
  }
  return frames;
}
