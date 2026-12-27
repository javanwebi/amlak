/** Guided, overlapping capture targets for a room's three-pass scan. */
export type ScanPhase = 'walls' | 'floor' | 'ceiling' | 'complete';
export type GuideTarget = {
  id:string; yaw:number; pitch:number;
  section:'walls'|'upper'|'lower'|'ceiling'|'floor';
  yawTolerance:number; pitchTolerance:number;
};
type Fov={hfov:number;vfov:number};
type GuidedFrame={targetId?:string;guideYaw?:number;transition?:boolean;hfov?:number;vfov?:number};
const DEFAULT_FOV={hfov:65,vfov:50};
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));
export const wrap180=(n:number)=>((n+180)%360+360)%360-180;

function horizontalRing(section:GuideTarget['section'],origin:number,pitch:number,level:string,fov:Fov,reverse=false):GuideTarget[]{
  const h=clamp(fov.hfov||65,28,110);
  const step=Math.min(38,h*.62);
  const count=Math.max(6,Math.ceil(360*Math.max(.22,Math.cos(pitch*Math.PI/180))/step));
  return Array.from({length:count},(_,i)=>{
    const index=reverse?count-1-i:i;
    return {id:section+'-'+level+'-'+index,yaw:wrap180(origin+index*360/count),pitch,section,yawTolerance:Math.min(13,180/count*.75),pitchTolerance:Math.min(10,clamp(fov.vfov||50,28,100)*.22)};
  });
}

/** Walls first, then a dedicated floor sweep, then a dedicated ceiling sweep. */
export function guideTargets(origin:number,fov:Fov=DEFAULT_FOV,phase:ScanPhase='walls',positionIndex=0):GuideTarget[]{
  if(phase==='complete')return [];
  if(phase==='walls'){
    // Every navigation station needs a complete horizon, not just three views.
    return horizontalRing('walls',origin,0,'eye',fov);
  }
  // Pitch spacing adapts to a phone's vertical field of view so narrow lenses
  // do not leave a gap between the horizon, tilted rings and the pole.
  const sign=phase==='floor'?-1:1;
  const section=phase==='floor'?'floor':'ceiling';
  const step=Math.min(42,Math.max(18,clamp(fov.vfov||50,28,100)*.76));
  const result:GuideTarget[]=[];
  for(let angle=step,ring=1;angle<86-step*.55;angle+=step,ring++){
    result.push(...horizontalRing(section,origin,sign*angle,'sweep-'+ring,fov,phase==='ceiling'));
  }
  result.push({id:phase==='floor'?'floor-nadir':'ceiling-zenith',yaw:wrap180(origin),pitch:sign*86,section,yawTolerance:180,pitchTolerance:6});
  return result;
}
export function guideState(frames:GuidedFrame[],fallback:number|undefined,fov:Fov=DEFAULT_FOV,phase:ScanPhase='walls',positionIndex=0){
  const first=frames.find(f=>Number.isFinite(f.guideYaw)&&f.targetId);
  const origin=first?.guideYaw??fallback??0;
  const done=new Set(frames.filter(f=>!f.transition&&f.targetId).map(f=>f.targetId));
  const targets=guideTargets(origin,first?.hfov&&first?.vfov?{hfov:first.hfov,vfov:first.vfov}:fov,phase,positionIndex);
  return {origin,count:targets.filter(t=>done.has(t.id)).length,total:targets.length,next:targets.find(t=>!done.has(t.id))||null,targets,done};
}
export function targetAligned(target:GuideTarget,yaw:number,pitch:number,velocity:number){
  return Math.abs(target.pitch-pitch)<=target.pitchTolerance&&Math.abs(wrap180(target.yaw-yaw))<=target.yawTolerance&&velocity<=13;
}
export function guideInstruction(target:GuideTarget,yaw:number,pitch:number){
  const dy=wrap180(target.yaw-yaw),dp=target.pitch-pitch;
  if(Math.abs(dp)>target.pitchTolerance)return dp>0?'گوشی را کمی بالا بگیرید':'گوشی را کمی پایین بگیرید';
  if(Math.abs(dy)>target.yawTolerance)return dy>0?'آرام به راست بچرخید':'آرام به چپ بچرخید';
  return 'جهت درست است؛ گوشی را ثابت نگه دارید تا تصویر ثبت شود';
}

/** Keep the goal near the centre, with a saturating rather than off-screen marker. */
export function guideOffset(target:GuideTarget|null,yaw:number,pitch:number){
  if(!target)return {x:0,y:0};
  const dx=target.yawTolerance>=180?0:wrap180(target.yaw-yaw);
  const dy=pitch-target.pitch;
  return {x:clamp(dx*.75,-24,24),y:clamp(dy*.75,-24,24)};
}
