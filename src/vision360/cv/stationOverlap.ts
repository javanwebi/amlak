import { extractFeaturesFromRgba, matchFeatureSets, type FeatureSet } from './featureVision';

export type StationEvidence = { matches: number; inliers: number; ratio: number; spread: number; displacement: number; score: number; verified: boolean };
const empty: StationEvidence = {matches:0,inliers:0,ratio:0,spread:0,displacement:0,score:0,verified:false};

/** A bounded similarity consensus (translation, rotation and scale). Rejects isolated
 * matches and repeated patterns, but is evidence of overlap, not a metric distance. */
export function assessStationOverlap(a:FeatureSet,b:FeatureSet):StationEvidence {
  const matches=matchFeatureSets(a,b,78,.82).slice(0,100);
  if(matches.length<12)return {...empty,matches:matches.length};
  const points=matches.map(m=>({ax:a.keypoints[m.idxA].x/a.width,ay:a.keypoints[m.idxA].y/a.height,bx:b.keypoints[m.idxB].x/b.width,by:b.keypoints[m.idxB].y/b.height}));
  let best:typeof points=[];
  // Deterministic bounded sampling; use widely separated features.
  for(let i=0;i<Math.min(points.length,48);i++)for(let j=i+1;j<Math.min(points.length,48);j+=2){
    const p=points[i],q=points[j],dx=q.ax-p.ax,dy=q.ay-p.ay,ex=q.bx-p.bx,ey=q.by-p.by,d=dx*dx+dy*dy;
    if(d<.015)continue;
    const u=(dx*ex+dy*ey)/d,v=(dx*ey-dy*ex)/d,scale=Math.hypot(u,v);
    if(scale<.48||scale>2.1)continue;
    const tx=p.bx-u*p.ax+v*p.ay,ty=p.by-v*p.ax-u*p.ay;
    const inliers=points.filter(k=>Math.hypot(u*k.ax-v*k.ay+tx-k.bx,v*k.ax+u*k.ay+ty-k.by)<.045);
    if(inliers.length>best.length)best=inliers;
  }
  if(!best.length)return {...empty,matches:matches.length};
  const cells=new Set(best.map(p=>Math.min(3,Math.floor(p.ax*4))+':'+Math.min(3,Math.floor(p.ay*4))));
  const targetCells=new Set(best.map(p=>Math.min(3,Math.floor(p.bx*4))+':'+Math.min(3,Math.floor(p.by*4))));
  const spread=Math.min(cells.size,targetCells.size),ratio=best.length/matches.length;
  const displacements=best.map(p=>Math.hypot(p.ax-p.bx,p.ay-p.by)).sort((a,b)=>a-b);
  const displacement=displacements[Math.floor(displacements.length/2)];
  // Avoid accepting an almost-identical repeated view as a new station. This
  // is a screening heuristic; it does not prove a physical baseline.
  const verified=best.length>=12&&ratio>=.45&&spread>=5&&displacement>=.012;
  return {matches:matches.length,inliers:best.length,ratio,spread,displacement,score:best.length*ratio*Math.min(1,spread/8),verified};
}

export function stationFrameFeatures(rgba:Uint8ClampedArray,width:number,height:number){
  return extractFeaturesFromRgba(rgba,width,height,360,240);
}

export function stationsConnected(ids:string[],edges:Array<{from:string;to:string;verified:boolean}>):boolean{
  if(!ids.length||new Set(ids).size!==ids.length)return false;
  const allowed=new Set(ids),seen=new Set([ids[0]]);let changed=true;
  while(changed){changed=false;for(const e of edges){if(!e.verified||!allowed.has(e.from)||!allowed.has(e.to)||e.from===e.to)continue;if(seen.has(e.from)!==seen.has(e.to)){seen.add(e.from);seen.add(e.to);changed=true;}}}
  return seen.size===ids.length;
}
