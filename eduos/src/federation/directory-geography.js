// Pure geographic helpers shared by offline staging and Master Control.
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
function validateRing(ring){
 if(!Array.isArray(ring)||ring.length<4||!ring.every(validPoint)||ring[0][0]!==ring.at(-1)[0]||ring[0][1]!==ring.at(-1)[1])throw Error("Invalid linear ring");
 let area=0;
 for(let i=1;i<ring.length;i++){
  const [x,y]=ring[i-1], [u,v]=ring[i];
  if(Math.abs(x-u)>180)throw Error("Antimeridian geometry must be split before staging");
  area+=x*v-u*y;
 }
 if(!Number.isFinite(area)||area===0)throw Error("Degenerate linear ring");
}
export function polygons(geometry){
 if(!geometry||!["Polygon","MultiPolygon"].includes(geometry.type))throw Error("Unsupported boundary geometry");
 const parts=geometry.type==="Polygon"?[geometry.coordinates]:geometry.coordinates;
 if(!Array.isArray(parts)||!parts.length)throw Error("Empty boundary geometry");
 for(const rings of parts){
  if(!Array.isArray(rings)||!rings.length)throw Error("Empty polygon");
  for(const ring of rings)validateRing(ring);
 }
 return parts;
}
// 0 outside, 1 inside, 2 on boundary. Preserve all overlapping candidates.
function ringLocation(ring,x,y){
 let inside=false;
 for(let i=1;i<ring.length;i++){
  const [a,b]=ring[i-1],[c,d]=ring[i];
  const cross=(x-a)*(d-b)-(y-b)*(c-a);
  // Allow roundoff in both cross products, scaled by coordinate magnitude
  // and edge span. Keep the segment bounds exact, even for short edges.
  const tolerance=4*Number.EPSILON*(Math.max(Math.abs(a),Math.abs(c))*Math.abs(d-b)
   +Math.max(Math.abs(b),Math.abs(d))*Math.abs(c-a));
  if(Math.abs(cross)<=tolerance&&x>=Math.min(a,c)&&x<=Math.max(a,c)&&y>=Math.min(b,d)&&y<=Math.max(b,d))return 2;
  if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;
 }
 return inside?1:0;
}
function polygonLocation(rings,x,y){
 const outer=ringLocation(rings[0],x,y);
 if(!outer)return 0;
 if(outer===2)return 2;
 for(const hole of rings.slice(1)){
  const loc=ringLocation(hole,x,y);
  if(loc===2)return 2;
  if(loc===1)return 0;
 }
 return 1;
}
export function geographicCandidates(staged,{longitude,latitude}){
 if(!validPoint([longitude,latitude]))throw Error("Invalid WGS84 coordinates");
 const candidates=[];
 for(const f of staged.features){
  const locations=polygons(f.geometry).map(rings=>polygonLocation(rings,longitude,latitude));
  if(locations.some(Boolean))candidates.push({...f.properties,onBoundary:locations.includes(2)});
 }
 return {candidates,manualSelectionRequired:true,eligibilityVerified:false,productionAuthorized:false};
}
