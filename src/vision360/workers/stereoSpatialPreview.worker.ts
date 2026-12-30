import { decodeFeatures, reconstructPair, type LocalCloud, type RoomCloud } from '../cv/localSpatialPreview';
import { matchFeatureSets } from '../cv/featureVision';
import { angularDistanceSphericalDeg } from '../cv/captureMath';
import { selectStereoPairs, consensusBaseline, estimateRoomAlignment, composeRoomTransform, cloudVec, type StereoFrame, type StereoPair, type SpatialTrack, type RoomTransform, type RoomRegistration, type PointMatch } from '../cv/stereoGeometry';

type InputFrame={meta:StereoFrame;blob:Blob};
type DoorEdge={sourceId:string;targetId:string;arrivalTime?:number};
type Decoded=Awaited<ReturnType<typeof decodeFeatures>>;
type RoomResult={cloud:RoomCloud;tracks:Map<string,Map<number,SpatialTrack>>;frames:StereoFrame[]};

self.onmessage=async(e:MessageEvent<{frames:InputFrame[];doors:DoorEdge[]}>)=>{
 try{
  const {frames,doors}=e.data;
  const pairs=selectStereoPairs(frames.map(f=>f.meta));
  if(!pairs.length)throw Error('برای بازسازی عمق، از هر فضا باید هم نمای اول و هم نمای دوم از یک موقعیت متفاوت ثبت شود.');
  const blobs=new Map(frames.map(f=>[f.meta.key,f.blob])),decoded=new Map<string,Decoded>();
  const selected=[...new Set(pairs.flatMap(p=>[p.primary.key,p.offset.key]))];
  for(const key of selected){
    const blob=blobs.get(key);if(!blob)continue;
    decoded.set(key,await decodeFeatures(blob));
    self.postMessage({type:'progress',stage:'decode',done:decoded.size,total:selected.length});
  }
  const groups=new Map<string,StereoPair[]>();
  for(const p of pairs){const group=groups.get(p.roomId)||[];group.push(p);groups.set(p.roomId,group);}
  const results=new Map<string,RoomResult>();
  let done=0;
  for(const [roomId,group] of groups){
    const reconstruct=(p:StereoPair, baseline?:NonNullable<LocalCloud['translationDirection']>)=>{
      const a=decoded.get(p.primary.key),b=decoded.get(p.offset.key);
      return a&&b?reconstructPair(p.primary,p.offset,a.features,b.features,a.rgba,baseline):null;
    };
    const candidates=group.map(p=>reconstruct(p));
    const baseline=consensusBaseline(candidates);
    const points:RoomCloud['points']=[],tracks=new Map<string,Map<number,SpatialTrack>>(),roomFrames:StereoFrame[]=[];
    let pairCount=0;
    for(let i=0;i<group.length;i++){
      const p=group[i];
      // Re-triangulate against exactly the same baseline in every direction.
      const result=baseline?reconstruct(p,baseline):null;
      if(result){
        points.push(...result.points);pairCount++;roomFrames.push(p.primary,p.offset);
        for(const t of result.tracks||[]){const map=tracks.get(t.frameKey)||new Map();map.set(t.featureIndex,t);tracks.set(t.frameKey,map);}
      }
      self.postMessage({type:'progress',stage:'triangulate',done:++done,total:pairs.length});
    }
    if(pairCount>=2&&points.length>=24){
      results.set(roomId,{cloud:{roomId,points,firstKey:group[0].primary.key,lastKey:group[group.length-1].offset.key,pairCount,inliers:points.length,scale:'relative'},tracks,frames:roomFrames});
    }
  }
  const roomClouds=[...results.values()].map(r=>r.cloud);
  if(!roomClouds.length)throw Error('جابه‌جایی واقعی دوربین یا هم‌پوشانی کافی تشخیص داده نشد. تصاویر ذخیره‌اند؛ در برداشت بعدی از نقطه دوم واقعی عکس بگیرید.');
  const referenceRoomId=results.has('entry')?'entry':roomClouds[0].roomId;
  const transforms=new Map<string,RoomTransform>([[referenceRoomId,{roomId:referenceRoomId,scale:1,translation:[0,0,0]}]]);
  const links:RoomRegistration['links']=[];
  // Find shared reconstructed points on both sides of confirmed doors. Never
  // place a room based solely on the doorway tap or arbitrary floor-plan spacing.
  for(const door of doors||[]){
    if(door.arrivalTime===undefined)continue;
    const source=results.get(door.sourceId),target=results.get(door.targetId),parent=transforms.get(door.sourceId);
    if(!source||!target||!parent||transforms.has(door.targetId))continue;
    const views=source.frames.flatMap(a=>target.frames.map(b=>({a,b,angle:angularDistanceSphericalDeg(a.yaw||0,a.pitch||0,b.yaw||0,b.pitch||0)}))).filter(v=>v.angle<38).sort((a,b)=>a.angle-b.angle);
    const matches:PointMatch[]=[],used=new Set<string>(),usedViews=new Set<string>();
    for(const {a,b} of views){
      if(usedViews.has(a.key)||usedViews.size>=8)continue;usedViews.add(a.key);
      const af=decoded.get(a.key),bf=decoded.get(b.key),at=source.tracks.get(a.key),bt=target.tracks.get(b.key);
      if(!af||!bf||!at||!bt)continue;
      for(const m of matchFeatureSets(af.features,bf.features,48,.76)){
        const p=at.get(m.idxA),q=bt.get(m.idxB);
        if(!p||!q)continue;
        const id=[p.point.x,p.point.y,p.point.z,q.point.x,q.point.y,q.point.z].map(v=>Math.round(v*20)).join(':');
        if(used.has(id))continue;used.add(id);
        matches.push({source:cloudVec(p.point),target:cloudVec(q.point)});
      }
    }
    const relation=estimateRoomAlignment(matches);
    if(!relation)continue;
    transforms.set(door.targetId,composeRoomTransform(parent,door.targetId,relation));
    links.push({sourceId:door.sourceId,targetId:door.targetId,inliers:relation.inliers,residual:relation.residual});
  }
  const primary=results.get(referenceRoomId)!.cloud;
  const cloud:LocalCloud={points:primary.points,firstKey:primary.firstKey,secondKey:primary.lastKey,inliers:roomClouds.reduce((n,r)=>n+r.inliers,0),scale:'relative',roomClouds,registration:{referenceRoomId,rooms:[...transforms.values()],links}};
  self.postMessage({type:'done',cloud});
 }catch(error){self.postMessage({type:'error',message:error instanceof Error?error.message:'بازسازی فضایی ناموفق بود.'});}
};
