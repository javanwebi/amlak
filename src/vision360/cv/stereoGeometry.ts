import type { Vec3 } from './captureMath';
import type { CloudPoint, LocalCloud, SpatialFrame } from './localSpatialPreview';

export type StereoFrame = SpatialFrame & { slotId?: string; viewpoint?: 'primary' | 'offset' };
export type StereoPair<T extends StereoFrame = StereoFrame> = { roomId: string; slotId: string; primary: T; offset: T };
export type SpatialTrack = { frameKey: string; featureIndex: number; point: CloudPoint };
export type RoomTransform = { roomId: string; scale: number; translation: Vec3 };
export type RegisteredLink = { sourceId: string; targetId: string; inliers: number; residual: number };
export type RoomRegistration = { referenceRoomId: string; rooms: RoomTransform[]; links: RegisteredLink[] };
export type PointMatch = { source: Vec3; target: Vec3 };

const dot=(a:Vec3,b:Vec3)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const add=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const mul=(a:Vec3,s:number):Vec3=>[a[0]*s,a[1]*s,a[2]*s];
const norm=(a:Vec3)=>Math.hypot(...a);
const unit=(a:Vec3)=>mul(a,1/(norm(a)||1));
const distance=(a:Vec3,b:Vec3)=>norm(sub(a,b));
const median=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]||0;};
export const cloudVec=(p:CloudPoint):Vec3=>[p.x,p.y,p.z];
export function transformPoint(point:Vec3, transform:Pick<RoomTransform,'scale'|'translation'>):Vec3 {
  return add(mul(point,transform.scale),transform.translation);
}

/** The same direction has to be photographed from both physical viewpoints.
 * Never infer stereo from elapsed time or adjacent panorama rotation frames.
 */
export function selectStereoPairs<T extends StereoFrame>(frames:readonly T[], maxPairs=48):StereoPair<T>[] {
  const rooms=new Map<string,Map<string,{primary?:T;offset?:T}>>();
  for(const f of frames){
    if(f.transition||!f.rotation||!f.slotId||!/^(h|u|l|zenith|nadir)_\d+$/.test(f.slotId)||!f.viewpoint)continue;
    const id=f.roomId||'entry';const slots=rooms.get(id)||new Map<string,{primary?:T;offset?:T}>();rooms.set(id,slots);
    const pair=slots.get(f.slotId)||{};
    const current=pair[f.viewpoint];
    if(!current||f.sharpness>current.sharpness)pair[f.viewpoint]=f;
    slots.set(f.slotId,pair);
  }
  const groups=[...rooms].map(([roomId,slots])=>{
    const matched=[...slots].flatMap(([slotId,p])=>p.primary&&p.offset&&p.primary.key!==p.offset.key&&p.offset.timestampMs>p.primary.timestampMs?[{roomId,slotId,primary:p.primary,offset:p.offset}]:[]);
    // Alternate across wall, upper and lower views before using the remaining
    // pairs. Large houses retain depth evidence across elevations.
    const rings=['h','u','l','zenith','nadir'].map(r=>matched.filter(p=>p.slotId.startsWith(r+'_')));
    const spread:StereoPair<T>[]=[];
    for(let i=0;i<Math.max(...rings.map(r=>r.length));i++)for(const ring of rings)if(ring[i])spread.push(ring[i]);
    return spread;
  });
  const selected:StereoPair<T>[]=[];
  for(let i=0;selected.length<maxPairs;i++){
    const round=groups.flatMap(group=>group[i]?[group[i]]:[]);
    if(!round.length)break;
    selected.push(...round.slice(0,maxPairs-selected.length));
  }
  return selected;
}

/** Two positions have ONE shared translation vector, regardless of camera heading.
 * Independent unit baselines from unrelated adjacent frames cannot be fused.
 */
export function consensusBaseline(pairs:readonly (LocalCloud|null)[]):Vec3|null {
  const values=pairs.flatMap(p=>p?.translationDirection&&p.points.length>=12?[p]:[]);
  if(values.length<2)return null;
  const cutoff=Math.cos(20*Math.PI/180);
  let best:typeof values=[];
  for(const candidate of values){
    const u=unit(candidate.translationDirection!);
    const inliers=values.filter(p=>dot(u,unit(p.translationDirection!))>=cutoff);
    if(inliers.length>best.length)best=inliers;
  }
  if(best.length<2||best.length<Math.ceil(values.length*.6))return null;
  return unit(best.reduce<Vec3>((sum,p)=>add(sum,unit(p.translationDirection!)),[0,0,0]));
}

/** Robust registration of two local clouds sharing visible 3D features.
 * IMU orientation provides a common axis convention. Reject rather than
 * invent an orientation, scale, or translation when evidence is inconsistent.
 */
export function estimateRoomAlignment(matches:readonly PointMatch[]):{scale:number;translation:Vec3;inliers:number;residual:number}|null{
  const valid=matches.filter(m=>[...m.source,...m.target].every(Number.isFinite)).slice(0,160);
  if(valid.length<8)return null;
  const center=valid[Math.floor(valid.length/2)].source;
  const spread=median(valid.map(m=>distance(m.source,center)));
  if(spread<.15)return null;
  const tolerance=Math.min(.65,Math.max(.12,spread*.10));
  let best: {scale:number;translation:Vec3;indices:number[];residual:number}|null=null;
  for(let i=0;i<valid.length;i+=2)for(let j=i+1;j<valid.length;j+=3){
    const a=valid[i],b=valid[j],ds=sub(b.source,a.source),dt=sub(b.target,a.target);
    const denom=dot(dt,dt);
    if(denom<.04||norm(ds)<.2)continue;
    const scale=dot(ds,dt)/denom;
    if(scale<.15||scale>6||norm(sub(ds,mul(dt,scale)))>tolerance*1.5)continue;
    const translation=sub(a.source,mul(a.target,scale));
    const errors=valid.map(m=>distance(m.source,add(mul(m.target,scale),translation)));
    const indices=errors.flatMap((error,k)=>error<=tolerance?[k]:[]);
    const residual=median(indices.map(k=>errors[k]));
    if(!best||indices.length>best.indices.length||(indices.length===best.indices.length&&residual<best.residual))best={scale,translation,indices,residual};
  }
  if(!best||best.indices.length<8||best.indices.length<Math.ceil(valid.length*.6))return null;
  const inliers=best.indices.map(i=>valid[i]);
  const anchor=inliers[0].target;
  const axis=inliers.reduce<Vec3>((longest,m)=>norm(sub(m.target,anchor))>norm(longest)?sub(m.target,anchor):longest,[0,0,0]);
  if(norm(axis)<.3||!inliers.some(m=>{const v=sub(m.target,anchor);return norm(sub(v,mul(axis,dot(v,axis)/dot(axis,axis))))>.12;}))return null;
  const sourceMean=mul(inliers.reduce<Vec3>((s,m)=>add(s,m.source),[0,0,0]),1/inliers.length);
  const targetMean=mul(inliers.reduce<Vec3>((s,m)=>add(s,m.target),[0,0,0]),1/inliers.length);
  let numerator=0,denominator=0;
  for(const m of inliers){const ds=sub(m.source,sourceMean),dt=sub(m.target,targetMean);numerator+=dot(ds,dt);denominator+=dot(dt,dt);}
  if(denominator<.15)return null;
  const scale=numerator/denominator;
  if(scale<.15||scale>6)return null;
  const translation=sub(sourceMean,mul(targetMean,scale));
  const errors=valid.map(m=>distance(m.source,add(mul(m.target,scale),translation)));
  const accepted=errors.filter(error=>error<=tolerance);
  if(accepted.length<8||accepted.length<Math.ceil(valid.length*.6))return null;
  return {scale,translation,inliers:accepted.length,residual:median(accepted)};
}
export function composeRoomTransform(parent:RoomTransform, childId:string, relative:{scale:number;translation:Vec3}):RoomTransform{
  return {roomId:childId,scale:parent.scale*relative.scale,translation:transformPoint(relative.translation,parent)};
}
