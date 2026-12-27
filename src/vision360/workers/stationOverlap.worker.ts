import { assessStationOverlap, stationFrameFeatures, type StationEvidence } from '../cv/stationOverlap';

type Pixels={rgba:Uint8ClampedArray;width:number;height:number};
type Request={current:Pixels;candidates:Array<Pixels&{key:string;yaw:number}>};
export type StationOverlapResult={evidence:StationEvidence;yaw:number;frameKey:string};
self.onmessage=(event:MessageEvent<Request>)=>{
  try{
    const {current,candidates}=event.data;
    const features=stationFrameFeatures(current.rgba,current.width,current.height);
    let best:StationOverlapResult|undefined;
    for(const c of candidates){const evidence=assessStationOverlap(stationFrameFeatures(c.rgba,c.width,c.height),features);if(evidence.verified&&(!best||evidence.score>best.evidence.score))best={evidence,yaw:c.yaw,frameKey:c.key};if(best&&best.evidence.inliers>=24)break;}
    self.postMessage({best:best||null});
  }catch(error){self.postMessage({error:error instanceof Error?error.message:'Visual overlap failed'});}
};
