// Conservative planar checks on already structurally validated WGS84 rings.
// Not a substitute for robust GEOS validation of an authoritative release.
const same=(a,b)=>a[0]===b[0]&&a[1]===b[1];
const orient=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const on=(a,b,c)=>orient(a,b,c)===0&&c[0]>=Math.min(a[0],b[0])&&c[0]<=Math.max(a[0],b[0])&&c[1]>=Math.min(a[1],b[1])&&c[1]<=Math.max(a[1],b[1]);
function intersects(a,b,c,d){
 if(Math.max(a[0],b[0])<Math.min(c[0],d[0])||Math.max(c[0],d[0])<Math.min(a[0],b[0])||Math.max(a[1],b[1])<Math.min(c[1],d[1])||Math.max(c[1],d[1])<Math.min(a[1],b[1]))return false;
 const x=orient(a,b,c),y=orient(a,b,d),u=orient(c,d,a),v=orient(c,d,b);
 return (x>0&&y<0||x<0&&y>0)&&(u>0&&v<0||u<0&&v>0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);
}
function inside(r,p,tick){
 let hit=false;
 for(let i=1;i<r.length;i++){
  tick();
  const a=r[i-1],b=r[i];
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit;
 }
 return hit;
}
function inPolygon(rings,p,tick){return inside(rings[0],p,tick)&&!rings.slice(1).some(r=>inside(r,p,tick));}
function ringsMeet(a,b,tick){
 for(let i=1;i<a.length;i++)for(let j=1;j<b.length;j++){tick();if(intersects(a[i-1],a[i],b[j-1],b[j]))return true;}
 return false;
}
export function validateBoundaryTopology(parts,{maxChecks=5_000_000}={}){
 if(!Number.isSafeInteger(maxChecks)||maxChecks<1)throw Error("Invalid topology work budget");
 let checks=0;
 const tick=()=>{if(++checks>maxChecks)throw Error("Topology work budget exceeded; external validation required");};
 for(const rings of parts){
  for(const r of rings){
   const n=r.length-1;
   for(let i=0;i<n;i++){
    tick();
    const a=r[i],b=r[i+1],c=r[(i+2)%n];
    if(same(a,b))throw Error("Duplicate consecutive topology vertex");
    if(orient(a,b,c)===0&&(on(a,b,c)||on(b,c,a)))throw Error("Overlapping adjacent topology edges");
    for(let j=i+2;j<n;j++){
     if(i===0&&j===n-1)continue;
     tick();
     if(intersects(a,b,r[j],r[j+1]))throw Error("Self-intersecting topology ring");
    }
   }
  }
  for(let i=1;i<rings.length;i++){
   const h=rings[i];
   if(ringsMeet(rings[0],h,tick)||!inside(rings[0],h[0],tick))throw Error("Hole outside or touching exterior topology ring");
   for(let j=1;j<i;j++){
    const other=rings[j];
    if(ringsMeet(h,other,tick)||inside(h,other[0],tick)||inside(other,h[0],tick))throw Error("Intersecting or nested topology holes");
   }
  }
 }
 for(let i=0;i<parts.length;i++)for(let j=0;j<i;j++){
  const a=parts[i],b=parts[j];
  for(const x of a)for(const y of b)if(ringsMeet(x,y,tick))throw Error("Touching or intersecting topology polygon parts require review");
  if(inPolygon(a,b[0][0],tick)||inPolygon(b,a[0][0],tick))throw Error("Overlapping topology polygon interiors");
 }
 return {checks,policy:"conservative-planar-v1"};
}
