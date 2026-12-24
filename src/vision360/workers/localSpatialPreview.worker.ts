import { decodeFeatures,reconstructPair, type SpatialFrame,type LocalCloud } from '../cv/localSpatialPreview';

self.onmessage=async(e:MessageEvent<{frames:Array<{meta:SpatialFrame;blob:Blob}>}>)=>{
  try{
    const frames=e.data.frames;
    const groups=new Map<string,Array<{meta:SpatialFrame;blob:Blob}>>();
    for(const frame of frames){
      if(!frame.meta.rotation||!frame.meta.roomId||!frame.meta.positionId)continue;
      const key=frame.meta.roomId+'::'+frame.meta.positionId;
      const group=groups.get(key)||[];
      group.push(frame);groups.set(key,group);
    }
    const byRoom=new Map<string,Array<Array<{meta:SpatialFrame;blob:Blob}>>>();
    for(const group of groups.values()){
      const roomId=group[0].meta.roomId!;
      const list=byRoom.get(roomId)||[];list.push(group);byRoom.set(roomId,list);
    }
    const pairs:Array<[typeof frames[number],typeof frames[number]]>=[];
    for(const roomGroups of byRoom.values()){
      roomGroups.sort((a,b)=>a[0].meta.timestampMs-b[0].meta.timestampMs);
      for(let g=0;g<roomGroups.length-1;g++){
        const a=roomGroups[g],b=roomGroups[g+1];
        const sample=(items:typeof frames)=>items.length<=4?items:Array.from({length:4},(_,i)=>items[Math.round(i*(items.length-1)/3)]);
        for(const left of sample(a))for(const right of sample(b))pairs.push([left,right]);
      }
    }
    if(!pairs.length)throw new Error('برای بازسازی فضایی، حداقل دو موقعیت عکس‌برداری در یک فضا لازم است.');
    // Decode each image once; pairwise re-decoding is expensive on mobile devices.
    const decoded=new Map<string,Awaited<ReturnType<typeof decodeFeatures>>>();
    for(let i=0;i<frames.length;i++){
      decoded.set(frames[i].meta.key,await decodeFeatures(frames[i].blob));
      self.postMessage({type:'decode-progress',done:i+1,total:frames.length});
    }
    let best:LocalCloud|null=null;
    for(let i=0;i<pairs.length;i++){
      const [a,b]=pairs[i],af=decoded.get(a.meta.key),bf=decoded.get(b.meta.key);
      if(!af||!bf)continue;
      const result=reconstructPair(a.meta,b.meta,af.features,bf.features,af.rgba);
      if(result&&(!best||result.inliers>best.inliers))best=result;
      self.postMessage({type:'progress',done:i+1,total:pairs.length});
    }
    self.postMessage({type:'done',cloud:best});
  }catch(error){self.postMessage({type:'error',message:error instanceof Error?error.message:'پردازش ناموفق بود'});}
};
