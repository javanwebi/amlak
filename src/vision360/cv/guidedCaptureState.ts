import { sphericalDirection, rotateVec3, transposeMat3, eulerToRotMatrix, multiplyMat3, type Mat3 } from './captureMath';
// Pure capture-state rules shared by the camera and regression tests.
export type CaptureHold = { id: string; since: number; lastSample: number };
export function updateCaptureHold(previous: CaptureHold | null, id: string, now: number, duration: number) {
  // A suspended tab, stalled camera or missed samples cannot count as steady time.
  const continuous = previous?.id === id && now >= previous.lastSample && now - previous.lastSample <= 750;
  const hold = { id, since: continuous ? previous.since : now, lastSample: now };
  return { hold, ready: now - hold.since >= duration };
}
export function countTransitionFrames(frames: ReadonlyArray<{transition?: boolean; roomId?: string; timestampMs: number}>, door: {sourceId: string; time: number}): number {
  return frames.filter(f => f.transition && f.roomId === door.sourceId && f.timestampMs >= door.time).length;
}
export function canConfirmArrival(frames: Parameters<typeof countTransitionFrames>[0], door: Parameters<typeof countTransitionFrames>[1]): boolean {
  return countTransitionFrames(frames, door) >= 2;
}
export function targetAligned(yawDelta: number, pitchDelta: number): boolean {
  // Keep yaw tolerance even at the poles: both pole orientations are required.
  return Math.abs(yawDelta) <= 9 && Math.abs(pitchDelta) <= 9;
}
export function targetMarker(yawDelta: number, pitchDelta: number) {
  // Outside the ring until aligned, including large offsets. At alignment
  // center the dot within the reticle rather than clamping it inside always.
  if (targetAligned(yawDelta, pitchDelta)) return {x: 50 + yawDelta * 2, y: 50 - pitchDelta * 2};
  const magnitude = Math.max(Math.abs(yawDelta), Math.abs(pitchDelta), 10);
  return {x:50 + 86*yawDelta/magnitude, y:50 - 86*pitchDelta/magnitude};
}

export function leftwardTargetPlan<T extends {id:string;ring:string;yawDeg:number;pitchDeg:number;labelFa:string}>(slots:readonly T[]):T[]{
 const order=['horizon','lower','nadir','upper','zenith'];
 return slots.map(slot=>({...slot,yawDeg:-slot.yawDeg,labelFa:slot.ring==='horizon'?(slot.id==='h_0'?'نقطه شروع':'چرخش به چپ'):slot.ring==='lower'||slot.ring==='nadir'?'پوشش کف':'پوشش سقف'})).sort((a,b)=>order.indexOf(a.ring)-order.indexOf(b.ring));
}
export function canCaptureGuided(origin:number|null,transition:boolean){return transition||origin!==null;}
export function screenGuideMarker(yawDelta:number,pitchDelta:number){
 if(targetAligned(yawDelta,pitchDelta))return {x:50+yawDelta*.52,y:50-pitchDelta*.42};
 const scale=Math.max(1.25,18/Math.max(Math.abs(yawDelta),Math.abs(pitchDelta)));
 return {x:Math.max(7,Math.min(93,50+yawDelta*scale)),y:Math.max(20,Math.min(70,50-pitchDelta*scale))};
}

/** Never require repeated permission clicks: choose camera tracking once the camera is ready. */
export function shouldStartVisualFallback(cameraReadyMs:number,hasFreshPose:boolean,hasAnchor:boolean,permissionPending:boolean){
  return !hasFreshPose&&!hasAnchor&&cameraReadyMs>=(permissionPending?5000:1300);
}

export type GuideViewport={width:number;height:number;imageWidth:number;imageHeight:number;hfov:number;vfov:number};
/** Project a world direction through the actual cover-cropped camera preview.
 * Off-screen directions remain at the corresponding screen edge. Only the same
 * projected center test is used to trigger capture. */
export function projectGuidedPoint(yaw:number,pitch:number,rotation:Mat3,v:GuideViewport){
 const {width:w,height:h,imageWidth:iw,imageHeight:ih,hfov,vfov}=v;
 if(!(w>0&&h>0&&iw>0&&ih>0&&hfov>0&&vfov>0))return {x:50,y:50,aligned:false,distance:Infinity};
 const ray=rotateVec3(transposeMat3(rotation),sphericalDirection(yaw,pitch));
 const scale=Math.max(w/iw,h/ih),hw=iw*scale/2,hh=ih*scale/2;
 const forward=ray[2]>.01;
 const tx=Math.tan(hfov*Math.PI/360),ty=Math.tan(vfov*Math.PI/360);
 let dx:number,dy:number;
 if(forward){dx=ray[0]/ray[2]*hw/tx;dy=-ray[1]/ray[2]*hh/ty;}
 else{
   const horizontal=Math.abs(ray[0])<.001?-1:Math.sign(ray[0]);
   dx=Math.abs(ray[0])>=Math.abs(ray[1])?horizontal*w:ray[0]*w;
   dy=Math.abs(ray[1])>Math.abs(ray[0])?-Math.sign(ray[1])*h:-ray[1]*h;
 }
 const distance=forward?Math.hypot(dx,dy):Infinity;
 const radius=Math.min(34,w*.09,h*.055);
 const bound=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
 return {x:bound(50+100*dx/w,6,94),y:bound(50+100*dy/h,18,77),aligned:forward&&distance<=radius,distance};
}

/** A tap defines a camera-relative guide, even if the absolute phone pitch is unknown. */
export function createGuideFrame(rotation:Mat3,x:number,y:number,hfov:number,vfov:number):Mat3{
 const rx=(2*x-1)*Math.tan(hfov*Math.PI/360),ry=(1-2*y)*Math.tan(vfov*Math.PI/360);
 const yaw=Math.atan2(rx,1)*180/Math.PI;
 const pitch=Math.atan2(ry,Math.hypot(rx,1))*180/Math.PI;
 return multiplyMat3(rotation,eulerToRotMatrix(yaw,pitch,0));
}
export function projectGuideFramePoint(frame:Mat3,yaw:number,pitch:number,rotation:Mat3,v:GuideViewport){
 const ray=rotateVec3(frame,sphericalDirection(yaw,pitch));
 return projectGuidedPoint(Math.atan2(ray[0],ray[2])*180/Math.PI,Math.atan2(ray[1],Math.hypot(ray[0],ray[2]))*180/Math.PI,rotation,v);
}
/** Mean pixel difference against the user-selected camera image; not a pose estimate. */
export function startFrameDifference(a:Uint8Array,b:Uint8Array):number{
 if(!a.length||a.length!==b.length)return Infinity;
 let sum=0;for(let i=0;i<a.length;i++)sum+=Math.abs(a[i]-b[i]);return sum/a.length;
}
