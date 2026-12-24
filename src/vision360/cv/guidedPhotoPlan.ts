/** A deterministic, lens-aware plan for fixed-point spherical image capture. */
export type GuideTarget={id:string; yaw:number; pitch:number; section:'walls'|'upper'|'lower'|'ceiling'|'floor';yawTolerance:number;pitchTolerance:number};
type Fov={hfov:number;vfov:number};
type GuidedFrame={targetId?:string;guideYaw?:number;transition?:boolean;hfov?:number;vfov?:number};
const DEFAULT_FOV={hfov:65,vfov:50};
export const wrap180=(n:number)=>((n+180)%360+360)%360-180;
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));
export function guideTargets(origin:number,fov:Fov=DEFAULT_FOV):GuideTarget[]{
  const targets:GuideTarget[]=[];
  const h=clamp(fov.hfov||65,28,110),v=clamp(fov.vfov||50,28,100);
  const step=Math.min(42,v*.72),levels=Math.max(1,Math.ceil(72/step)-1),verticalStep=78/(levels+1);
  function ring(section:GuideTarget['section'],pitch:number,level:number,reverse=false){
    const count=Math.max(4,Math.ceil(360*Math.cos(pitch*Math.PI/180)/Math.min(45,h*.68)));
    for(let i=0;i<count;i++){const j=reverse?count-1-i:i;targets.push({id:section+'-'+level+'-'+j,yaw:wrap180(origin+j*360/count),pitch,section,yawTolerance:Math.min(12,180/count*.55),pitchTolerance:Math.min(10,verticalStep*.3)});}
  }
  ring('walls',0,0);
  for(let i=1;i<=levels;i++)ring('upper',i*verticalStep,i,i%2===1);
  for(let i=1;i<=levels;i++)ring('lower',-i*verticalStep,i,i%2===0);
  targets.push({id:'ceiling',yaw:origin,pitch:82,section:'ceiling',yawTolerance:180,pitchTolerance:9},{id:'floor',yaw:origin,pitch:-82,section:'floor',yawTolerance:180,pitchTolerance:9});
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
  return 'جهت درست است؛ دکمه «ثبت این جهت» را بزنید';
}
