import {test} from "node:test";
import assert from "node:assert/strict";
import {mapViewport,boundaryMapControls} from "../src/master-control/console/boundary-map-controls.js";
test("viewport clamps zoom and pan and resets",()=>{
 assert.equal(mapViewport().viewBox,"0 0 640 360");
 assert.equal(mapViewport(99,-1,999).viewBox,"0 315 80 45");
 assert.equal(mapViewport(0,0,0).viewBox,"0 0 640 360");
 assert.throws(()=>mapViewport(NaN));
});
function node(tag){return {tag,children:[],attrs:{},events:{},append(...kids){this.children.push(...kids);},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,v){this.events[k]=v;}};}
const doc={createElement:node,createElementNS:(_,tag)=>node(tag)};
const feature={properties:{ncesLeaId:"0100001"},geometry:{type:"Polygon",coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}};
test("list controls highlight overlapping paths without assigning districts",()=>{
 const root=boundaryMapControls([feature,feature],doc);
 const [controls,svg,status,list]=root.children;
 const b=list.children[1].children[0];b.events.click();
 assert.equal(b.attrs["aria-pressed"],"true");
 assert.equal(list.children[0].children[0].attrs["aria-pressed"],"false");
 assert.equal(svg.children[1].attrs["stroke-width"],"3");
 assert.match(status.textContent,/Verify independently/);
 controls.children[0].events.click();assert.notEqual(svg.attrs.viewBox,"0 0 640 360");
 controls.children.at(-1).events.click();assert.equal(svg.attrs.viewBox,"0 0 640 360");
});
test("empty and invalid geometry have explicit fallback",()=>{
 assert.match(boundaryMapControls([],doc).children[0].textContent,/No boundaries/);
 assert.match(boundaryMapControls([{}],doc).children[0].textContent,/unavailable/);
});
