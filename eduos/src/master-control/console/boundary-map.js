// Pure SVG path projection for reviewed WGS84 district boundaries.
// No network, location collection, or enrollment decisions.
export function boundaryPaths(features, {width=640,height=360,padding=16}={}) {
  if (!Array.isArray(features) || features.length>100 || ![width,height,padding].every(Number.isFinite) ||
      padding<0 || width<=2*padding || height<=2*padding || width>4096 || height>4096) throw Error("Invalid map input");
  if (!features.length) return [];
  let west=180,east=-180,south=90,north=-90,count=0;
  const parts=features.map(f=>{
    const g=f.geometry;
    const polygons=g?.type==="Polygon"?[g.coordinates]:g?.type==="MultiPolygon"?g.coordinates:null;
    if (!Array.isArray(polygons)||!polygons.length) throw Error("Invalid geometry");
    for(const polygon of polygons){
      if(!Array.isArray(polygon)||!polygon.length) throw Error("Invalid polygon");
      for(const ring of polygon){
        if(!Array.isArray(ring)||ring.length<4) throw Error("Invalid ring");
        let prev=null;
        for(const p of ring){
          if(++count>200000 || !Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>90) throw Error("Invalid or oversized geometry");
          if(prev&&Math.abs(p[0]-prev[0])>180) throw Error("Unsplit antimeridian");
          west=Math.min(west,p[0]);east=Math.max(east,p[0]);south=Math.min(south,p[1]);north=Math.max(north,p[1]);prev=p;
        }
        if(ring[0][0]!==prev[0]||ring[0][1]!==prev[1]) throw Error("Open ring");
      }
    }
    return polygons;
  });
  if(east===west||north===south) throw Error("Degenerate extent");
  const scale=Math.min((width-2*padding)/(east-west),(height-2*padding)/(north-south));
  const x0=(width-(east-west)*scale)/2,y0=(height-(north-south)*scale)/2;
  const point=([x,y])=>((x-west)*scale+x0).toFixed(3)+" "+((north-y)*scale+y0).toFixed(3);
  return parts.map((polygons,index)=>({index,fillRule:"evenodd",d:polygons.flatMap(p=>p.map(r=>"M "+r.slice(0,-1).map(point).join(" L ")+" Z")).join(" ")}));
}
