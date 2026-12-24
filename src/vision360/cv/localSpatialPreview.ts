import { analyzeFrameQuality, matchFeatureSets, type FeatureSet } from './featureVision';
import { normalizeVec3, rotateVec3, type Mat3, type Vec3 } from './captureMath';

export type SpatialFrame = { key: string; timestampMs: number; width: number; height: number; hfov: number; vfov: number; rotation: Mat3 | null; pitch: number | null; yaw: number | null; sharpness: number };
export type CloudPoint = { x: number; y: number; z: number; color: string };
export type LocalCloud = { points: CloudPoint[]; firstKey: string; secondKey: string; inliers: number; scale: 'relative' };
const dot = (a: Vec3,b: Vec3) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a: Vec3,b: Vec3): Vec3 => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = (a: Vec3) => Math.hypot(...a);
const mul = (a: Vec3,n: number): Vec3 => [a[0]*n,a[1]*n,a[2]*n];
const sub = (a: Vec3,b: Vec3): Vec3 => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
function worldRay(x:number,y:number,width:number,height:number,frame:SpatialFrame):Vec3 {
  const local:Vec3=[(2*x/width-1)*Math.tan(frame.hfov*Math.PI/360),(1-2*y/height)*Math.tan(frame.vfov*Math.PI/360),1];
  return normalizeVec3(rotateVec3(frame.rotation!,normalizeVec3(local)));
}
export function reconstructPair(a:SpatialFrame,b:SpatialFrame,fa:FeatureSet,fb:FeatureSet,rgba:Uint8ClampedArray):LocalCloud|null {
  if (!a.rotation || !b.rotation) return null;
  const pairs=matchFeatureSets(fa,fb,56,0.82).map(m=>{
    const p=fa.keypoints[m.idxA],q=fb.keypoints[m.idxB];
    const u=worldRay(p.x,p.y,fa.width,fa.height,a),v=worldRay(q.x,q.y,fb.width,fb.height,b);
    const n=cross(u,v),length=norm(n);
    return {p,u,v,n:length>0?mul(n,1/length):n,length};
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
    for(const {p,u,v} of bestInliers){
      const c=dot(u,v),den=1-c*c;
      if(den<0.0007)continue;
      const s=(dot(u,t)-c*dot(v,t))/den,d=(c*dot(u,t)-dot(v,t))/den;
      if(s<0.15||d<0.15||s>35||d>35)continue;
      const pa=mul(u,s),pb=sub(mul(v,d),mul(t,-1));
      if(norm(sub(pa,pb))>0.12*Math.min(s,d))continue;
      const ix=Math.max(0,Math.min(fa.width-1,Math.round(p.x))),iy=Math.max(0,Math.min(fa.height-1,Math.round(p.y)));
      const k=(iy*fa.width+ix)*4;
      points.push({x:pa[0],y:pa[1],z:pa[2],color:'rgb('+rgba[k]+','+rgba[k+1]+','+rgba[k+2]+')'});
    }
    return points;
  };
  const pos=triangulate(best),neg=triangulate(mul(best,-1)),points=pos.length>=neg.length?pos:neg;
  if(points.length<12||points.length/bestInliers.length<0.55)return null;
  return {points,firstKey:a.key,secondKey:b.key,inliers:points.length,scale:'relative'};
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
