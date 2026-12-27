import { decodeFeatures,reconstructPair, type SpatialFrame,type LocalCloud } from '../cv/localSpatialPreview';
self.onmessage=async(e:MessageEvent<{frames:Array<{meta:SpatialFrame;blob:Blob}>}>)=>{
  try{
    const frames=e.data.frames;
    let best:LocalCloud|null=null;
    for(let i=0;i<frames.length-1;i++){
      const a=frames[i],b=frames[i+1];
      if(!a.meta.rotation||!b.meta.rotation||a.meta.transition||b.meta.transition||(a.meta.roomId||'entry')!==(b.meta.roomId||'entry'))continue;
      const af=await decodeFeatures(a.blob),bf=await decodeFeatures(b.blob);
      const result=reconstructPair(a.meta,b.meta,af.features,bf.features,af.rgba);
      if(result&&(!best||result.inliers>best.inliers))best=result;
      self.postMessage({type:'progress',done:i+1,total:frames.length-1});
    }
    self.postMessage({type:'done',cloud:best});
  }catch(error){self.postMessage({type:'error',message:error instanceof Error?error.message:'پردازش ناموفق بود'});}
};
