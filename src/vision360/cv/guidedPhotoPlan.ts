/** Ordered spherical capture plan for hands-free room scanning. */
export type GuideTarget={id:string; yaw:number; pitch:number; section:'walls'|'upper'|'lower'|'ceiling'|'floor';yawTolerance:number;pitchTolerance:number};
type Fov={hfov:number;vfov:number};
type GuidedFrame={targetId?:string;guideYaw?:number;transition?:boolean;hfov?:number;vfov?:number};
const DEFAULT_FOV={hfov:65,vfov:50};
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));
export const wrap180=(n:number)=>((n+180)%360+360)%360-180;

/**
 * Capture order at each tripod-free standing point:
 * 1) eye-level wall panorama, 2) upper wall sweep, 3) lower wall sweep,
 * 4) floor sweep + nadir, and finally 5) ceiling sweep + zenith.
 * Every sweep overlaps adjacent images so the stitcher has shared features.
 */
export function guideTargets(origin:number,fov:Fov=DEFAULT_FOV):GuideTarget[]{
  const targets:GuideTarget[]=[];
  const h=clamp(fov.hfov||65,28,110),v=clamp(fov.vfov||50,28,100);
  const horizontalStep=Math.min(42,h*.68);
  const verticalTolerance=Math.min(9,v*.22);
  function ring(section:GuideTarget['section'],pitch:number,level:string,reverse=false){
    const count=Math.max(4,Math.ceil(360*Math.max(.22,Math.cos(pitch*Math.PI/180))/horizontalStep));
    for(let i=0;i<count;i++){
      const j=reverse?count-1-i:i;
      targets.push({id:section+'-'+level+'-'+j,yaw:wrap180(origin+j*360/count),pitch,section,yawTolerance:Math.min(12,180/count*.55),pitchTolerance:verticalTolerance});
    }
  }
  ring('walls',0,'eye');
  ring('upper',32,'upper-1');
  ring('upper',66,'upper-2',true);
  ring('lower',-32,'lower-1',true);
  ring('lower',-66,'lower-2');
  ring('floor',-72,'floor-ring');
  targets.push({id:'floor-nadir',yaw:wrap180(origin),pitch:-88,section:'floor',yawTolerance:180,pitchTolerance:7});
  ring('ceiling',72,'ceiling-ring',true);
  targets.push({id:'ceiling-zenith',yaw:wrap180(origin),pitch:88,section:'ceiling',yawTolerance:180,pitchTolerance:7});
  return targets;
}
export function guideState(frames:GuidedFrame[],fallback:number|undefined,fov:Fov=DEFAULT_FOV){
  const first=frames.find(f=>Number.isFinite(f.guideYaw)&&f.targetId);
  const origin=first?.guideYaw??fallback;
  const done=new Set(frames.filter(f=>!f.transition&&f.targetId).map(f=>f.targetId));
  const targets=guideTargets(origin??0,first?.hfov&&first?.vfov?{hfov:first.hfov,vfov:first.vfov}:fov);
  return {origin,count:targets.filter(t=>done.has(t.id)).length,total:targets.length,next:targets.find(t=>!done.has(t.id))||null,targets,done};
}
export function targetAligned(target:GuideTarget,yaw:number,pitch:number,velocity:number){
  return Math.abs(target.pitch-pitch)<=target.pitchTolerance&&Math.abs(wrap180(target.yaw-yaw))<=target.yawTolerance&&velocity<=13;
}
export function guideInstruction(target:GuideTarget,yaw:number,pitch:number){
  const dy=wrap180(target.yaw-yaw),dp=target.pitch-pitch;
  if(Math.abs(dp)>target.pitchTolerance)return dp>0?'گوشی را کمی بالا بگیرید':'گوشی را کمی پایین بگیرید';
  if(Math.abs(dy)>target.yawTolerance)return dy>0?'آرام به راست بچرخید':'آرام به چپ بچرخید';
  return 'جهت درست است؛ گوشی را ثابت نگه دارید تا عکس خودکار ثبت شود';
}
