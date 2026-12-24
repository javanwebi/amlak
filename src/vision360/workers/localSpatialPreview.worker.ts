import { decodeFeatures,reconstructPair,mergeRelativeClouds,selectSpatialFrameKeys,type SpatialFrame,type LocalCloud } from '../cv/localSpatialPreview';

type InputFrame={meta:SpatialFrame;blob:Blob};
const sample=(items:InputFrame[])=>{const keys=new Set(selectSpatialFrameKeys(items.map(item=>item.meta),4));return items.filter(item=>keys.has(item.meta.key));};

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

    // Reconstruct each adjacent pair of capture positions. Translation direction
    // places each segment into one shared relative coordinate frame.
    const segments:LocalCloud[]=[];
    const pairTotal=roomGroups.length-1;
    for(let g=0;g<pairTotal;g++){
      const left=sample(roomGroups[g]),right=sample(roomGroups[g+1]);
      let best:LocalCloud|null=null;
      for(const a of left)for(const b of right){
        const af=decoded.get(a.meta.key),bf=decoded.get(b.meta.key);
        if(!af||!bf)continue;
        const result=reconstructPair(a.meta,b.meta,af.features,bf.features,af.rgba,bf.rgba);
        if(result&&(!best||result.inliers>best.inliers))best=result;
      }
      if(!best||!best.translation){
        self.postMessage({type:'progress',done:g+1,total:pairTotal,pairs:segments.length,points:0});
        break;
      }
      segments.push(best);
      const partial=mergeRelativeClouds(segments);
      self.postMessage({type:'progress',done:g+1,total:pairTotal,pairs:segments.length,points:partial?.points.length||0});
    }
    const cloud=mergeRelativeClouds(segments);
    self.postMessage({type:'done',cloud});
  }catch(error){
    self.postMessage({type:'error',message:error instanceof Error?error.message:'پردازش ناموفق بود'});
  }
};
