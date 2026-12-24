import { decodeFeatures,reconstructPair,type SpatialFrame,type LocalCloud,type CloudPoint } from '../cv/localSpatialPreview';
import type { Vec3 } from '../cv/captureMath';

type InputFrame={meta:SpatialFrame;blob:Blob};
const add=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sample=(items:InputFrame[])=>items.length<=4?items:Array.from({length:4},(_,i)=>items[Math.round(i*(items.length-1)/3)]);

self.onmessage=async(e:MessageEvent<{frames:InputFrame[]}>)=>{
  try{
    const groups=new Map<string,InputFrame[]>();
    for(const frame of e.data.frames){
      if(!frame.meta.rotation||!frame.meta.roomId||!frame.meta.positionId)continue;
      const key=frame.meta.roomId+'::'+frame.meta.positionId;
      const group=groups.get(key)||[];
      group.push(frame);groups.set(key,group);
    }
    const byRoom=new Map<string,InputFrame[][]>();
    for(const group of groups.values()){
      const roomId=group[0].meta.roomId!;
      const list=byRoom.get(roomId)||[];list.push(group);byRoom.set(roomId,list);
    }
    const roomGroups=[...byRoom.values()]
      .filter(list=>list.length>=2)
      .sort((a,b)=>b.length-a.length)[0];
    if(!roomGroups)throw new Error('برای بازسازی فضایی، حداقل دو موقعیت عکس‌برداری در یک اتاق لازم است.');
    roomGroups.forEach(group=>group.sort((a,b)=>a.meta.timestampMs-b.meta.timestampMs));
    roomGroups.sort((a,b)=>a[0].meta.timestampMs-b[0].meta.timestampMs);
    const frames=roomGroups.flat();
    const decoded=new Map<string,Awaited<ReturnType<typeof decodeFeatures>>>();
    for(let i=0;i<frames.length;i++){
      decoded.set(frames[i].meta.key,await decodeFeatures(frames[i].blob));
      self.postMessage({type:'decode-progress',done:i+1,total:frames.length});
    }

    // Each adjacent capture position is reconstructed independently, then placed
    // into one shared relative coordinate frame using its estimated translation.
    // The scale is intentionally relative: phone-only web capture has no metric baseline.
    let cameraOrigin:Vec3=[0,0,0];
    const merged=new Map<string,CloudPoint>();
    let firstKey='',lastKey='',totalInliers=0,pairCount=0;
    const pairTotal=roomGroups.length-1;
    for(let g=0;g<pairTotal;g++){
      const left=sample(roomGroups[g]),right=sample(roomGroups[g+1]);
      let best:LocalCloud|null=null;
      for(const a of left)for(const b of right){
        const af=decoded.get(a.meta.key),bf=decoded.get(b.meta.key);
        if(!af||!bf)continue;
        const result=reconstructPair(a.meta,b.meta,af.features,bf.features,af.rgba);
        if(result&&(!best||result.inliers>best.inliers))best=result;
      }
      if(!best||!best.translation){
        self.postMessage({type:'progress',done:g+1,total:pairTotal});
        // A missing link breaks the coordinate chain; do not pretend later clouds align.
        break;
      }
      if(!firstKey)firstKey=best.firstKey;
      lastKey=best.secondKey;
      totalInliers+=best.inliers;
      pairCount++;
      for(const point of best.points){
        const world={x:point.x+cameraOrigin[0],y:point.y+cameraOrigin[1],z:point.z+cameraOrigin[2],color:point.color};
        const voxel=0.035;
        const key=Math.round(world.x/voxel)+':'+Math.round(world.y/voxel)+':'+Math.round(world.z/voxel);
        if(!merged.has(key))merged.set(key,world);
      }
      cameraOrigin=add(cameraOrigin,best.translation);
      self.postMessage({type:'progress',done:g+1,total:pairTotal,pairs:pairCount,points:merged.size});
    }
    const points=[...merged.values()];
    const cloud:LocalCloud|null=points.length>=24&&pairCount>0
      ?{points,firstKey,secondKey:lastKey,inliers:totalInliers,pairCount,scale:'relative'}
      :null;
    self.postMessage({type:'done',cloud});
  }catch(error){
    self.postMessage({type:'error',message:error instanceof Error?error.message:'پردازش ناموفق بود'});
  }
};
