import { analyzeFrameQuality, matchFeatureSets, type FeatureSet } from './featureVision';
import { normalizeVec3, rotateVec3, type Mat3, type Vec3 } from './captureMath';
import type { RoomRegistration, SpatialTrack } from './stereoGeometry';

export type SpatialFrame = { key: string; timestampMs: number; width: number; height: number; hfov: number; vfov: number; rotation: Mat3 | null; pitch: number | null; yaw: number | null; sharpness: number; roomId?: string; transition?: boolean; breakBefore?: boolean; doorway?: { x: number; y: number; width: number; height: number; score: number } };
export type CloudPoint = { x: number; y: number; z: number; color: string };
export type RoomCloud = { roomId: string; points: CloudPoint[]; firstKey: string; lastKey: string; pairCount: number; inliers: number; scale: 'relative'; frameLinks?: FrameLinkRecord[] };
export type FrameLinkRecord = { fromKey: string; toKey: string; fromRoomId: string; toRoomId: string; boundary: boolean; decision: 'connected' | 'uncertain' | 'disconnected'; confidence: number; matchedFeatures: number; inliers: number; meanAngularErrorDeg: number; parallaxScore: number; spatialCoverage: number; reason: string };
export type LocalCloud = { points: CloudPoint[]; firstKey: string; secondKey: string; inliers: number; scale: 'relative'; roomClouds?: RoomCloud[]; frameLinks?: FrameLinkRecord[]; translationDirection?: Vec3; tracks?: SpatialTrack[]; registration?: RoomRegistration };

/**
 * Select temporally distributed, orientation-calibrated frames without mixing
 * rooms or doorway-transition footage. Round-robin room sampling prevents the
 * first room from consuming the entire on-device processing budget.
 */
export function selectSpatialPreviewFrames<T extends SpatialFrame>(
  frames: readonly T[],
  maxPerRoom = 24,
  maxTotal = 96
): T[] {
  const allGroups = new Map<string, T[]>();
  const validGroups = new Map<string, T[]>();
  for (const frame of frames) {
    const roomId = frame.roomId || 'entry';
    const all = allGroups.get(roomId) || [];
    all.push(frame);
    allGroups.set(roomId, all);
    if (!frame.transition && frame.rotation && frame.yaw !== null && frame.pitch !== null && Number.isFinite(frame.timestampMs)) {
      const valid = validGroups.get(roomId) || [];
      valid.push(frame);
      validGroups.set(roomId, valid);
    }
  }

  const sampledGroups = Array.from(validGroups.entries()).map(([roomId, group]) => {
    const ordered = [...group].sort((a, b) => a.timestampMs - b.timestampMs);
    const transitions = (allGroups.get(roomId) || []).filter(frame => frame.transition).sort((a, b) => a.timestampMs - b.timestampMs);
    const runs: T[][] = [];
    let run: T[] = [];
    for (const frame of ordered) {
      const previous = run[run.length - 1];
      const crossedTransition = Boolean(previous && transitions.some(
        transition => transition.timestampMs > previous.timestampMs && transition.timestampMs < frame.timestampMs
      ));
      const temporalGap = Boolean(previous && frame.timestampMs - previous.timestampMs > 1600);
      if (previous && (crossedTransition || temporalGap)) {
        runs.push(run);
        run = [];
      }
      run.push(frame);
    }
    if (run.length) runs.push(run);

    // Keep short, contiguous clips instead of sparsely sampling an entire long
    // recording. Adjacent frames preserve parallax for two-view reconstruction.
    const windowSize = Math.min(8, Math.max(3, maxPerRoom));
    const maxWindows = Math.max(1, Math.floor(maxPerRoom / windowSize));
    const candidates = runs.flatMap((items, runIndex) => {
      if (items.length <= windowSize) return [{ items, runIndex, start: 0 }];
      const count = Math.min(maxWindows, Math.max(1, Math.floor(items.length / windowSize)));
      return Array.from({ length: count }, (_, index) => {
        const start = count === 1 ? Math.floor((items.length - windowSize) / 2)
          : Math.round(index * (items.length - windowSize) / (count - 1));
        return { items: items.slice(start, start + windowSize), runIndex, start };
      });
    });
    const selected: T[] = [];
    for (const candidate of candidates) {
      if (selected.length >= maxPerRoom) break;
      for (let index = 0; index < candidate.items.length && selected.length < maxPerRoom; index++) {
        const frame = candidate.items[index];
        const previous = selected[selected.length - 1];
        const startsNewClip = index === 0 && Boolean(previous) &&
          (candidate.runIndex !== candidates[0]?.runIndex ||
            frame.timestampMs - previous.timestampMs > 1600);
        selected.push(startsNewClip ? ({ ...frame, breakBefore: true } as T) : frame);
      }
    }
    return selected;
  });

  const selected: T[] = [];
  for (let index = 0; selected.length < maxTotal; index++) {
    let added = false;
    for (const group of sampledGroups) {
      if (index < group.length && selected.length < maxTotal) {
        selected.push(group[index]);
        added = true;
      }
    }
    if (!added) break;
  }
  return selected.sort((a, b) => a.timestampMs - b.timestampMs);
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
export function reconstructPair(a:SpatialFrame,b:SpatialFrame,fa:FeatureSet,fb:FeatureSet,rgba:Uint8ClampedArray,fixedTranslation?:Vec3):LocalCloud|null {
  if (!a.rotation || !b.rotation) return null;
  const pairs=matchFeatureSets(fa,fb,56,0.82).map(m=>{
    const p=fa.keypoints[m.idxA],q=fb.keypoints[m.idxB];
    const u=worldRay(p.x,p.y,fa.width,fa.height,a),v=worldRay(q.x,q.y,fb.width,fb.height,b);
    const n=cross(u,v),length=norm(n);
    return {p,u,v,n:length>0?mul(n,1/length):n,length,idxA:m.idxA,idxB:m.idxB};
  }).filter(p=>p.length>0.025 && p.length<0.7);
  if(pairs.length<16)return null;
  let best:Vec3|null=fixedTranslation?normalizeVec3(fixedTranslation):null,bestInliers:typeof pairs=best?pairs.filter(p=>Math.abs(dot(p.n,best!))<0.065):[];
  // Calibrated two-view epipolar geometry; choose a consensus translation direction.
  if(!fixedTranslation)for(let i=0;i<Math.min(pairs.length,48);i++){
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
    const points:CloudPoint[]=[],tracks:SpatialTrack[]=[];
    for(const {p,u,v,idxA,idxB} of bestInliers){
      const c=dot(u,v),den=1-c*c;
      if(den<0.0007)continue;
      const s=(dot(u,t)-c*dot(v,t))/den,d=(c*dot(u,t)-dot(v,t))/den;
      if(s<0.15||d<0.15||s>35||d>35)continue;
      const pa=mul(u,s),pb=sub(mul(v,d),mul(t,-1));
      if(norm(sub(pa,pb))>0.12*Math.min(s,d))continue;
      const ix=Math.max(0,Math.min(fa.width-1,Math.round(p.x))),iy=Math.max(0,Math.min(fa.height-1,Math.round(p.y)));
      const k=(iy*fa.width+ix)*4;
      const point={x:(pa[0]+pb[0])/2,y:(pa[1]+pb[1])/2,z:(pa[2]+pb[2])/2,color:'rgb('+rgba[k]+','+rgba[k+1]+','+rgba[k+2]+')'};
      points.push(point);tracks.push({frameKey:a.key,featureIndex:idxA,point},{frameKey:b.key,featureIndex:idxB,point});
    }
    return {points,tracks};
  };
  const pos=triangulate(best),neg=fixedTranslation?null:triangulate(mul(best,-1));
  const positive=!neg||pos.points.length>=neg.points.length;
  const result=positive?pos:neg!;
  if(result.points.length<12||result.points.length/bestInliers.length<0.55)return null;
  const translationDirection=positive?best:mul(best,-1);
  return {...result,firstKey:a.key,secondKey:b.key,inliers:result.points.length,scale:'relative',translationDirection};
}

/** Fuse consecutive two-view reconstructions into the longest connected room-local sequence.
 * Translation is unit-baseline only: output is relative, not metric.
 */
export function fuseRelativeRoomSequence(
  roomId: string,
  frames: readonly SpatialFrame[],
  pairs: readonly (LocalCloud | null)[]
): RoomCloud | null {
  if (frames.length < 2 || pairs.length !== frames.length - 1) return null;
  type Segment = { points: CloudPoint[]; firstKey: string; lastKey: string; pairCount: number; inliers: number; origin: Vec3 };
  const segments: Segment[] = [];
  let current: Segment | null = null;
  for (let i = 0; i < pairs.length; i++) {
    const a = frames[i], b = frames[i + 1], pair = pairs[i];
    const sameRoom = (a.roomId || 'entry') === roomId && (b.roomId || 'entry') === roomId;
    if (!sameRoom || a.transition || b.transition || b.breakBefore || !pair?.translationDirection ||
        pair.firstKey !== a.key || pair.secondKey !== b.key) {
      if (current) segments.push(current);
      current = null;
      continue;
    }
    if (!current) current = { points: [], firstKey: a.key, lastKey: b.key, pairCount: 0, inliers: 0, origin: [0, 0, 0] };
    for (const point of pair.points) current.points.push({
      x: point.x + current.origin[0],
      y: point.y + current.origin[1],
      z: point.z + current.origin[2],
      color: point.color,
    });
    current.lastKey = b.key;
    current.pairCount++;
    current.inliers += pair.inliers;
    current.origin = [
      current.origin[0] + pair.translationDirection[0],
      current.origin[1] + pair.translationDirection[1],
      current.origin[2] + pair.translationDirection[2],
    ];
  }
  if (current) segments.push(current);
  const best = segments.sort((a, b) => b.pairCount - a.pairCount || b.points.length - a.points.length)[0];
  if (!best || best.pairCount < 1 || best.points.length < 12) return null;
  return { roomId, points: best.points, firstKey: best.firstKey, lastKey: best.lastKey, pairCount: best.pairCount, inliers: best.inliers, scale: 'relative' };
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
