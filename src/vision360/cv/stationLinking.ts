import { estimateRotationRansac, matchFeatureSets, type FeatureSet } from './featureVision';
import { multiplyMat3, projectPixelToRay, radToDeg, rotateVec3, transposeMat3, type Mat3 } from './captureMath';
export type StationLinkDecision = 'connected' | 'uncertain' | 'disconnected';
export interface StationLinkEvidence { decision: StationLinkDecision; matchedFeatures: number; inliers: number; inlierRatio: number; meanAngularErrorDeg: number; parallaxScore: number; spatialCoverage: number; confidence: number; reason: string; }
export function classifyStationLinkEvidence(input:{matchedFeatures:number;inliers:number;meanAngularErrorDeg:number;parallaxScore:number;spatialCoverage:number}):StationLinkEvidence{
 const inlierRatio=input.matchedFeatures>0?input.inliers/input.matchedFeatures:0;
 const enough=input.matchedFeatures>=18&&input.inliers>=12,distributed=input.spatialCoverage>=0.18;
 const geometry=input.meanAngularErrorDeg<=2.6&&inlierRatio>=0.38,parallax=input.parallaxScore>=0.12;
 let decision:StationLinkDecision='uncertain',reason='شواهد تصویری برای تأیید پیوند کافی نیست.';
 if(enough&&distributed&&geometry&&parallax){decision='connected';reason='هم‌پوشانی تصویری توزیع‌شده و اختلاف منظر، پیوند را پشتیبانی می‌کند.';}
 else if(input.matchedFeatures>=18&&input.inliers<6){decision='disconnected';reason='تطبیق پایدار تصویری بین دو فریم پیدا نشد.';}
 const confidence=Math.max(0,Math.min(1,inlierRatio*.35+Math.min(1,input.inliers/30)*.25+Math.min(1,input.spatialCoverage/.5)*.2+Math.min(1,input.parallaxScore/.35)*.2));
 return {...input,decision,inlierRatio,confidence,reason};
}
function spatialCoverage(features:FeatureSet,indices:number[]):number{
 const occupied=new Set<number>(),cols=4,rows=3;
 for(const index of indices){const p=features.keypoints[index];if(!p)continue;const x=Math.max(0,Math.min(cols-1,Math.floor(p.x/features.width*cols)));const y=Math.max(0,Math.min(rows-1,Math.floor(p.y/features.height*rows)));occupied.add(y*cols+x);}
 return occupied.size/(cols*rows);
}
export function evaluateStationLink(input:{previous:FeatureSet;next:FeatureSet;previousRotation:Mat3;nextRotation:Mat3;previousHfovDeg:number;nextHfovDeg:number}):StationLinkEvidence{
 const matches=matchFeatureSets(input.previous,input.next,62,.82);
 if(matches.length<5)return classifyStationLinkEvidence({matchedFeatures:matches.length,inliers:0,meanAngularErrorDeg:999,parallaxScore:0,spatialCoverage:0});
 const expected=multiplyMat3(transposeMat3(input.nextRotation),input.previousRotation);
 const geometry=estimateRotationRansac(input.previous,input.next,matches,input.previousHfovDeg,input.nextHfovDeg,-.06,.015,180,2.6,expected,45);
 if(geometry.inliers.length<5)return classifyStationLinkEvidence({matchedFeatures:matches.length,inliers:geometry.inliers.length,meanAngularErrorDeg:999,parallaxScore:0,spatialCoverage:0});
 const errors:number[]=[];
 for(const m of geometry.inliers){const a=input.previous.keypoints[m.idxA],b=input.next.keypoints[m.idxB];const ra=projectPixelToRay(a.x,a.y,input.previous.width,input.previous.height,input.previousHfovDeg);const rb=projectPixelToRay(b.x,b.y,input.next.width,input.next.height,input.nextHfovDeg);const pred=rotateVec3(geometry.rotAtoB,ra);const dot=Math.max(-1,Math.min(1,pred[0]*rb[0]+pred[1]*rb[1]+pred[2]*rb[2]));errors.push(radToDeg(Math.acos(dot)));}
 errors.sort((a,b)=>a-b);const median=errors[Math.floor(errors.length/2)]??999;
 return classifyStationLinkEvidence({matchedFeatures:matches.length,inliers:geometry.inliers.length,meanAngularErrorDeg:geometry.meanErrorDeg,parallaxScore:Math.max(0,Math.min(1,median/2.6)),spatialCoverage:spatialCoverage(input.previous,geometry.inliers.map(m=>m.idxA))});
}
