import type { LocalCloud, CloudPoint } from './localSpatialPreview';

/**
 * Converts a relative sparse point cloud into a lightweight Gaussian-splat-compatible
 * PLY for interactive inspection. This is a visualization proxy, not photogrammetric
 * surface reconstruction and not a metrically calibrated 3DGS training result.
 */
export function createGaussianPreviewPly(cloud:LocalCloud,maxPoints=6000):Blob{
  if(!cloud.points.length)throw new Error('ابرنقاط خالی است.');
  const limit=Math.max(12,Math.min(12000,Math.floor(maxPoints)||6000));
  const source=cloud.points;
  const points:CloudPoint[]=source.length<=limit
    ?source
    :Array.from({length:limit},(_,i)=>source[Math.round(i*(source.length-1)/(limit-1))]);
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(const p of points){
    min[0]=Math.min(min[0],p.x);min[1]=Math.min(min[1],p.y);min[2]=Math.min(min[2],p.z);
    max[0]=Math.max(max[0],p.x);max[1]=Math.max(max[1],p.y);max[2]=Math.max(max[2],p.z);
  }
  const diagonal=Math.hypot(max[0]-min[0],max[1]-min[1],max[2]-min[2])||1;
  const cell=Math.max(0.002,diagonal/Math.cbrt(points.length)*0.8);
  const cellOf=(v:number)=>Math.floor(v/cell);
  const key=(x:number,y:number,z:number)=>x+':'+y+':'+z;
  const buckets=new Map<string,number[]>();
  const cells=points.map(p=>[cellOf(p.x),cellOf(p.y),cellOf(p.z)] as const);
  cells.forEach(([x,y,z],i)=>{const k=key(x,y,z),bucket=buckets.get(k)||[];bucket.push(i);buckets.set(k,bucket);});
  const rows:string[]=[];
  for(let i=0;i<points.length;i++){
    const p=points[i],[cx,cy,cz]=cells[i];
    let nearest=Infinity;
    for(let radius=1;radius<=3&&nearest===Infinity;radius++){
      for(let dx=-radius;dx<=radius;dx++)for(let dy=-radius;dy<=radius;dy++)for(let dz=-radius;dz<=radius;dz++){
        const bucket=buckets.get(key(cx+dx,cy+dy,cz+dz));if(!bucket)continue;
        for(const j of bucket){if(j===i)continue;const q=points[j],d=Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);if(d>1e-6&&d<nearest)nearest=d;}
      }
    }
    const radius=Math.max(0.006,Math.min(0.12,Number.isFinite(nearest)?nearest*0.52:cell*0.45));
    const rgb=p.color.match(/\d+(?:\.\d+)?/g)?.slice(0,3).map(v=>Math.max(0,Math.min(255,Math.round(Number(v)))))||[180,180,180];
    // The bundled PLY reader applies the COLMAP Y/Z flip; write the inverse here
    // so the points retain their existing world orientation after parsing.
    rows.push([p.x,-p.y,-p.z,Math.log(radius),Math.log(radius),Math.log(radius),1,0,0,0,8,...rgb].join(' '));
  }
  const header=[
    'ply','format ascii 1.0',
    'comment generated from relative phone-capture point cloud',
    'comment visualization proxy only; not a watertight mesh or metric reconstruction',
    'element vertex '+points.length,
    'property float x','property float y','property float z',
    'property float scale_0','property float scale_1','property float scale_2',
    'property float rot_0','property float rot_1','property float rot_2','property float rot_3',
    'property float opacity','property uchar red','property uchar green','property uchar blue',
    'end_header',
  ].join('\n');
  return new Blob([header+'\n'+rows.join('\n')+'\n'],{type:'application/octet-stream'});
}
