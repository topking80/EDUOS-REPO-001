import {test} from "node:test";
import assert from "node:assert/strict";
import {boundaryPaths} from "../src/master-control/console/boundary-map.js";
const ring=(x,y,w)=>[[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
const feature=(type,coordinates)=>({geometry:{type,coordinates}});
test("empty and overlapping districts preserve separate paths",()=>{
 assert.deepEqual(boundaryPaths([]),[]);
 const a=feature("Polygon",[ring(0,0,10)]);
 const paths=boundaryPaths([a,a]);
 assert.equal(paths.length,2);assert.equal(paths[0].d,paths[1].d);
 assert.equal(paths[1].index,1);
});
test("holes and islands use closed even-odd subpaths",()=>{
 const [p]=boundaryPaths([feature("MultiPolygon",[[ring(0,0,10),ring(2,2,2)],[ring(20,20,2)]])]);
 assert.equal(p.fillRule,"evenodd");assert.equal(p.d.match(/ Z/g).length,3);
 assert.doesNotMatch(p.d,/NaN|Infinity/);
});
test("invalid and oversized inputs fail closed",()=>{
 assert.throws(()=>boundaryPaths([feature("Polygon",[[[0,0],[1,0],[1,1],[2,2]]])]));
 assert.throws(()=>boundaryPaths([feature("Polygon",[ring(179,0,2)])]));
 assert.throws(()=>boundaryPaths(Array(101).fill(feature("Polygon",[ring(0,0,1)]))));
 assert.throws(()=>boundaryPaths([], {width:0}));
});
