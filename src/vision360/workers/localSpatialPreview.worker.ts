import { decodeFeatures,reconstructPair,type SpatialFrame,type LocalCloud,type FrameLinkRecord } from '../cv/localSpatialPreview';
import { evaluateStationLink } from '../cv/stationLinking';

self.onmessage=async(e:MessageEvent<{frames:Array<{meta:SpatialFrame;blob:Blob}>}>)=>{
  try{
    const frames=e.data.frames;
    let best:LocalCloud|null=null;
    const frameLinks:FrameLinkRecord[]=[];
    for(let i=0;i<frames.length-1;i++){
      const a=frames[i],b=frames[i+1];
      if(!a.meta.rotation||!b.meta.rotation)continue;
      const af=await decodeFeatures(a.blob),bf=await decodeFeatures(b.blob);
      const evidence=evaluateStationLink({
        previous:af.features,next:bf.features,
        previousRotation:a.meta.rotation,nextRotation:b.meta.rotation,
        previousHfovDeg:a.meta.hfov,nextHfovDeg:b.meta.hfov,
      });
      frameLinks.push({
        fromKey:a.meta.key,toKey:b.meta.key,decision:evidence.decision,
        confidence:evidence.confidence,matchedFeatures:evidence.matchedFeatures,
        inliers:evidence.inliers,meanAngularErrorDeg:evidence.meanAngularErrorDeg,
        parallaxScore:evidence.parallaxScore,spatialCoverage:evidence.spatialCoverage,
        reason:evidence.reason,
      });
      const result=reconstructPair(a.meta,b.meta,af.features,bf.features,af.rgba);
      if(result&&(!best||result.inliers>best.inliers))best=result;
      self.postMessage({type:'progress',done:i+1,total:frames.length-1});
    }
    if(best)best.frameLinks=frameLinks;
    self.postMessage({type:'done',cloud:best,frameLinks});
  }catch(error){
    self.postMessage({type:'error',message:error instanceof Error?error.message:'پردازش ناموفق بود'});
  }
};
