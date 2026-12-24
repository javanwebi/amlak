import { analyzeFrameQuality, matchFeatureSets, type FeatureSet } from './featureVision';
import { normalizeVec3, rotateVec3, type Mat3, type Vec3 } from './captureMath';

export type SpatialFrame = { key: string; timestampMs: number; width: number; height: number; hfov: number; vfov: number; rotation: Mat3 | null; pitch: number | null; yaw: number | null; sharpness: number; roomId?: string; positionId?: string; doorway?: { x: number; y: number; width: number; height: number; score: number } };
export type CloudPoint = { x: number; y: number; z: number; color: string };
export type LocalCloud = { points: CloudPoint[]; firstKey: string; secondKey: string; inliers: number; pairCount?: number; translation?: Vec3; scale: 'relative' };
/**
 * Select sharp, angularly diverse views from one capture position.
 * A quality-only top-N would cluster near-identical views; this balances
 * sharpness with the minimum angular distance to already selected cameras.
 */
export function selectSpatialFrameKeys(frames:SpatialFrame[],limit=4):string[]{
  const count=Math.max(1,Math.min(12,Math.floor(limit)||4));
  if(frames.length<=count)return frames.map(frame=>frame.key);
  const forward=(frame:SpatialFrame):Vec3=>{
    const m=frame.rotation;
    return m?normalizeVec3([m[2],m[5],m[8]]):[0,0,1];
  };
  const quality=[...frames].map(frame=>Number.isFinite(frame.sharpness)?frame.sharpness:0);
  const minQ=Math.min(...quality),maxQ=Math.max(...quality),range=Math.max(1,maxQ-minQ);
  const qualityScore=(index:number)=>(quality[index]-minQ)/range;
  const selected:number[]=[];
  const remaining=new Set(frames.map((_,index)=>index));
  while(selected.length<count&&remaining.size){
    let best=-1,bestScore=-Infinity;
    for(const index of remaining){
      const direction=forward(frames[index]);
      const separation=selected.length
        ?Math.min(...selected.map(other=>Math.acos(Math.max(-1,Math.min(1,dot(direction,forward(frames[other])))))*180/Math.PI))
        :0;
      const score=selected.length?separation+12*qualityScore(index):qualityScore(index);
      if(score>bestScore){best=index;bestScore=score;}
    }
    if(best<0)break;
    selected.push(best);remaining.delete(best);
  }
  return selected.map(index=>frames[index]).sort((a,b)=>a.timestampMs-b.timestampMs).map(frame=>frame.key);
}

/** Merge sequential pair reconstructions into one approximate, relative world frame. */
export function mergeRelativeClouds(segments:LocalCloud[],voxelSize=0.035):LocalCloud|null{
  if(!segments.length||!Number.isFinite(voxelSize)||voxelSize<=0)return null;
  let origin:Vec3=[0,0,0];
  const voxels=new Map<string,{point:CloudPoint;r:number;g:number;b:number;count:number}>();
  let firstKey='',secondKey='',inliers=0,pairCount=0;
  for(const segment of segments){
    if(!segment.translation)break;
    if(!firstKey)firstKey=segment.firstKey;
    secondKey=segment.secondKey;
    inliers+=segment.inliers;
    pairCount++;
    for(const point of segment.points){
      const world={x:point.x+origin[0],y:point.y+origin[1],z:point.z+origin[2],color:point.color};
      const key=Math.round(world.x/voxelSize)+':'+Math.round(world.y/voxelSize)+':'+Math.round(world.z/voxelSize);
      const rgb=world.color.match(/\d+(?:\.\d+)?/g)?.slice(0,3).map(Number)||[180,180,180];
      const current=voxels.get(key);
      if(current){current.r+=rgb[0];current.g+=rgb[1];current.b+=rgb[2];current.count++;}
      else voxels.set(key,{point:world,r:rgb[0],g:rgb[1],b:rgb[2],count:1});
    }
    origin=[origin[0]+segment.translation[0],origin[1]+segment.translation[1],origin[2]+segment.translation[2]];
  }
  const points=[...voxels.values()].map(({point,r,g,b,count})=>({...point,color:'rgb('+Math.round(r/count)+','+Math.round(g/count)+','+Math.round(b/count)+')'}));
  return points.length>=12&&pairCount
    ?{points,firstKey,secondKey,inliers,pairCount,scale:'relative'}
    :null;
}

const dot = (a: Vec3,b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Vec3,b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = (a: Vec3) => Math.hypot(...a);
const mul = (a: Vec3,n: number): Vec3 => [a[0]*n,a[1]*n,a[2]*n];
const sub = (a: Vec3,b: Vec3): Vec3 => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
function worldRay(x:number,y:number,width:number,height:number,frame:SpatialFrame):Vec3 {
  const local:Vec3=[(2*x/width-1)*Math.tan(frame.hfov*Math.PI/360),(1-2*y/height)*Math.tan(frame.vfov*Math.PI/360),1];
  return normalizeVec3(rotateVec3(frame.rotation!,normalizeVec3(local)));
}
export function reconstructPair(a:SpatialFrame,b:SpatialFrame,fa:FeatureSet,fb:FeatureSet,rgba:Uint8ClampedArray,rgbaB?:Uint8ClampedArray):LocalCloud|null {
  if (!a.rotation || !b.rotation) return null;
  const pairs=matchFeatureSets(fa,fb,56,0.82).map(m=>{
    const p=fa.keypoints[m.idxA],q=fb.keypoints[m.idxB];
    const u=worldRay(p.x,p.y,fa.width,fa.height,a),v=worldRay(q.x,q.y,fb.width,fb.height,b);
    const n=cross(u,v),length=norm(n);
    return {p,q,u,v,n:length>0?mul(n,1/length):n,length};
  }).filter(p=>p.length>0.025 && p.length<0.7);
  if(pairs.length<16)return null;
  let best:Vec3|null=null,bestInliers:typeof pairs=[];
  // Calibrated two-view epipolar geometry; choose a consensus translation direction.
  for(let i=0;i<Math.min(pairs.length,48);i++){
    for(let j=i+1;j<Math.min(pairs.length,48);j+=3){
      const t=cross(pairs[i].n,pairs[j].n);
      if(norm(t)<0.15)continue;
      const direction=normalizeVec3(t);
      const inliers=pairs.filter(p=>Math.abs(dot(p.n,direction))<0.045);
      if(inliers.length>bestInliers.length){best=direction;bestInliers=inliers;}
    }
  }
  if(!best||bestInliers.length<14||bestInliers.length/pairs.length<0.52)return null;
  const triangulate=(t:Vec3)=>{
    const points:CloudPoint[]=[];
    for(const {p,q,u,v} of bestInliers){
      const c=dot(u,v),den=1-c*c;
      if(den<0.0007)continue;
      const s=(dot(u,t)-c*dot(v,t))/den,d=(c*dot(u,t)-dot(v,t))/den;
      if(s<0.15||d<0.15||s>35||d>35)continue;
      const pa=mul(u,s),pb=sub(mul(v,d),mul(t,-1));
      if(norm(sub(pa,pb))>0.12*Math.min(s,d))continue;
      const ix=Math.max(0,Math.min(fa.width-1,Math.round(p.x))),iy=Math.max(0,Math.min(fa.height-1,Math.round(p.y)));
      const k=(iy*fa.width+ix)*4;
      let red=rgba[k],green=rgba[k+1],blue=rgba[k+2];
      if(rgbaB){
        const j=(Math.max(0,Math.min(fb.height-1,Math.round(q.y)))*fb.width+Math.max(0,Math.min(fb.width-1,Math.round(q.x))))*4;
        red=(red+rgbaB[j])/2;green=(green+rgbaB[j+1])/2;blue=(blue+rgbaB[j+2])/2;
      }
      points.push({x:pa[0],y:pa[1],z:pa[2],color:'rgb('+Math.round(red)+','+Math.round(green)+','+Math.round(blue)+')'});
    }
    return points;
  };
  const pos=triangulate(best),neg=triangulate(mul(best,-1)),points=pos.length>=neg.length?pos:neg;
  if(points.length<12||points.length/bestInliers.length<0.55)return null;
  return {points,firstKey:a.key,secondKey:b.key,inliers:points.length,translation:pos.length>=neg.length?best:mul(best,-1),scale:'relative'};
}
export async function decodeFeatures(blob:Blob){
  const bitmap=await createImageBitmap(blob);
  try{
    const scale=Math.min(1,320/Math.max(bitmap.width,bitmap.height));
    const w=Math.max(1,Math.round(bitmap.width*scale)),h=Math.max(1,Math.round(bitmap.height*scale));
    const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
    if(!ctx)throw new Error('Canvas unavailable');
    ctx.drawImage(bitmap,0,0,w,h);
    const rgba=ctx.getImageData(0,0,w,h).data;
    const {features}=analyzeFrameQuality(rgba,w,h);
    // Feature extractor can internally resize; map sampled colors into that feature coordinate system.
    if(features.width===w&&features.height===h)return {features,rgba};
    const c=new OffscreenCanvas(features.width,features.height),cc=c.getContext('2d',{willReadFrequently:true})!;
    cc.drawImage(canvas,0,0,features.width,features.height);
    return {features,rgba:cc.getImageData(0,0,features.width,features.height).data};
  }finally{bitmap.close();}
}

// Conservative rectangular-opening heuristic. It nominates candidates only,
// not semantic room/door recognition. The user can inspect the actual frame.
export function findOpeningCandidate(rgba:Uint8ClampedArray,w:number,h:number):SpatialFrame['doorway']{
  if(w<80||h<80)return undefined;
  const gray=new Float32Array(w*h);
  for(let i=0;i<gray.length;i++)gray[i]=rgba[4*i]*0.299+rgba[4*i+1]*0.587+rgba[4*i+2]*0.114;
  let best:SpatialFrame['doorway'];
  const sample=(x:number,y:number)=>gray[Math.max(0,Math.min(h-1,y))*w+Math.max(0,Math.min(w-1,x))];
  const step=Math.max(3,Math.floor(w/48)),end=Math.floor(h*0.9);
  for(let top=Math.floor(h*.12);top<Math.floor(h*.46);top+=Math.max(5,Math.round(h*.09))){
    const edge=new Float32Array(w);
    for(let x=3;x<w-3;x++){
      let total=0,n=0;for(let y=top+4;y<end;y+=3){total+=Math.abs(sample(x-2,y)-sample(x+2,y));n++;}
      edge[x]=total/Math.max(1,n);
    }
    for(let left=Math.floor(w*.12);left<Math.floor(w*.62);left+=step){
      if(edge[left]<20)continue;
      for(let right=left+Math.floor(w*.17);right<Math.min(w*.9,left+w*.55);right+=step){
        if(edge[right]<20)continue;
        let head=0,dark=0,n=0;
        for(let x=left+3;x<right-3;x+=3){head+=Math.abs(sample(x,top-3)-sample(x,top+3));n++;}
        head/=Math.max(1,n);
        if(head<15)continue;
        n=0;for(let y=top+10;y<end;y+=4){dark+=(sample(left-3,y)+sample(right+3,y)-sample(left+5,y)-sample(right-5,y))/2;n++;}
        dark/=Math.max(1,n);
        if(dark<9)continue;
        const score=(Math.min(edge[left],edge[right])*0.45+head*.3+dark*.25);
        if(score>28&&(!best||score>best.score))best={x:left/w,y:top/h,width:(right-left)/w,height:(end-top)/h,score};
      }
    }
  }
  return best;
}
