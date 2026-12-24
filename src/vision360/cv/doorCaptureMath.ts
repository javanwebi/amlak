import { normalizeVec3, rotateVec3, type Mat3 } from './captureMath';
export function imagePoint(clientX:number,clientY:number,rect:{left:number;top:number;width:number;height:number},imageWidth:number,imageHeight:number){
  if(imageWidth<=0||imageHeight<=0||rect.width<=0||rect.height<=0)return null;
  const scale=Math.min(rect.width/imageWidth,rect.height/imageHeight),w=imageWidth*scale,h=imageHeight*scale;
  const x=(clientX-rect.left-(rect.width-w)/2)/w,y=(clientY-rect.top-(rect.height-h)/2)/h;
  return x>=0&&x<=1&&y>=0&&y<=1?{x,y}:null;
}
export function doorDirection(x:number,y:number,rotation:Mat3,hfov:number,vfov:number){
  const ray=normalizeVec3(rotateVec3(rotation,[(2*x-1)*Math.tan(hfov*Math.PI/360),(1-2*y)*Math.tan(vfov*Math.PI/360),1]));
  return {yaw:Math.atan2(ray[0],ray[2])*180/Math.PI,pitch:Math.asin(Math.max(-1,Math.min(1,ray[1])))*180/Math.PI};
}
