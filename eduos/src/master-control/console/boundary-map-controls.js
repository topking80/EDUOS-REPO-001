import {boundaryPaths} from "./boundary-map.js";

export function mapViewport(zoom=1,x=320,y=180) {
  if (![zoom,x,y].every(Number.isFinite)) throw Error("Invalid viewport");
  zoom=Math.max(1,Math.min(8,zoom));
  const w=640/zoom,h=360/zoom;
  x=Math.max(w/2,Math.min(640-w/2,x));
  y=Math.max(h/2,Math.min(360-h/2,y));
  return {zoom,x,y,viewBox:[x-w/2,y-h/2,w,h].join(" ")};
}

// Takes reviewed features supplied by the caller; never fetches or assigns a district.
export function boundaryMapControls(features, doc=document) {
  const root=doc.createElement("section");
  root.setAttribute("aria-label","District boundary preview");
  const el=(tag,label)=>{const n=doc.createElement(tag);n.textContent=label;return n;};
  const status=el("p","Select a district to highlight. This is not an eligibility decision.");
  status.setAttribute("role","status");
  const svg=doc.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("width","100%");svg.setAttribute("role","img");
  svg.setAttribute("aria-label","Geographic district outlines; equivalent selection controls below");
  let paths;
  try {paths=boundaryPaths(features);} catch {root.append(el("p","Boundary preview unavailable."));return root;}
  if(!paths.length){root.append(el("p","No boundaries available."));return root;}
  let view=mapViewport();
  const update=(z,x,y)=>{view=mapViewport(z,x,y);svg.setAttribute("viewBox",view.viewBox);};
  update(1,320,180);
  const controls=doc.createElement("div");
  const button=(label,action)=>{const b=el("button",label);b.type="button";b.addEventListener("click",action);return b;};
  controls.append(button("Zoom in",()=>update(view.zoom*2,view.x,view.y)),
    button("Zoom out",()=>update(view.zoom/2,view.x,view.y)),
    button("Left",()=>update(view.zoom,view.x-160/view.zoom,view.y)),
    button("Right",()=>update(view.zoom,view.x+160/view.zoom,view.y)),
    button("Up",()=>update(view.zoom,view.x,view.y-90/view.zoom)),
    button("Down",()=>update(view.zoom,view.x,view.y+90/view.zoom)),
    button("Reset map",()=>update(1,320,180)));
  const list=doc.createElement("ul"), shapes=[], buttons=[];
  const select=index=>{
    shapes.forEach((p,i)=>{p.setAttribute("fill-opacity",i===index?"0.65":"0.12");p.setAttribute("stroke-width",i===index?"3":"1");});
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(i===index)));
    status.textContent="Highlighted: "+buttons[index].textContent+". Verify independently.";
  };
  for(const p of paths){
    const meta=features[p.index].properties||{};
    const label=[meta.ncesLeaId,meta.jurisdiction,meta.boundaryKind].filter(Boolean).join(" · ")||"Boundary "+(p.index+1);
    const shape=doc.createElementNS("http://www.w3.org/2000/svg","path");
    for(const [k,v] of Object.entries({d:p.d,"fill-rule":p.fillRule,fill:"currentColor",stroke:"currentColor","fill-opacity":"0.12","stroke-width":"1","vector-effect":"non-scaling-stroke"}))shape.setAttribute(k,v);
    shape.addEventListener("click",()=>select(p.index));
    shapes.push(shape);svg.append(shape);
    const b=button(label,()=>select(p.index));b.setAttribute("aria-pressed","false");buttons.push(b);
    const li=doc.createElement("li");li.append(b);list.append(li);
  }
  root.append(controls,svg,status,list);return root;
}
