import test from "node:test";
import assert from "node:assert/strict";
import {createEffect,validEffect,editEffect,effectPlacement,effectStrip} from "../public/app/creative-effects-model.js";
test("independent frames and workspace palette",()=>{
 const a=createEffect("Star bloom"),b=createEffect("Star bloom");
 assert.deepEqual(a.map(f=>f.filter(c=>c!=="Transparent").length),[1,5,9,4]);
 assert.ok(editEffect(a,0,0,0,"Violet"));
 assert.equal(a[1][0],"Transparent");assert.equal(b[0][0],"Transparent");
 assert.ok(editEffect(a,0,0,0,"Transparent"));assert.deepEqual(a,b);
 assert.equal(createEffect("constructor"),null);
});
test("invalid bounds, frame, color and rate rejected",()=>{
 const a=createEffect(),before=JSON.stringify(a);
 for(const args of [[-1,0,0,"Gold"],[4,0,0,"Gold"],[0,-1,0,"Gold"],[0,8,0,"Gold"],[0,0,8,"Gold"],[0,0,0.5,"Gold"],["0",0,0,"Gold"],[0,0,0,"constructor"],[0,0,0,{}]])assert.equal(editEffect(a,...args),false);
 assert.equal(JSON.stringify(a),before);assert.equal(validEffect(Array(4)),false);
 assert.equal(validEffect([Array(64),...a.slice(1)]),false);assert.equal(effectStrip([[]]),null);
 for(const rate of [0,5,60,"8",NaN])assert.equal(effectPlacement(a,rate),null);
});
test("strip coordinates and exclusive frame boundaries",()=>{
 const a=createEffect();for(let i=0;i<4;i++)assert.ok(editEffect(a,i,i,7-i,"Gold"));
 const strip=effectStrip(a),meta=effectPlacement(a,8);
 assert.equal(strip.length,256);assert.deepEqual([meta.width,meta.height,meta.frameRate],[32,8,8]);
 assert.equal(meta.origin,"top-left");assert.equal(meta.image,"EduOS-effects.png");
 assert.deepEqual(meta.frames.map(f=>[f.x,f.y,f.width,f.height,f.startFrame,f.endFrame]),[[0,0,8,8,0,1],[8,0,8,8,1,2],[16,0,8,8,2,3],[24,0,8,8,3,4]]);
 assert.equal(strip.filter(c=>c==="Gold").length,4);
 for(let i=0;i<4;i++)assert.equal(strip[(7-i)*32+i*8+i],"Gold");
});

test("Sparkle ring generates six repeatable strips with independent held frames",()=>{
  const strips = new Set();
  for (const ink of ["Gold","Teal","Violet"]) for (const spread of ["Tight","Wide"]) {
    const make = () => createEffect("Sparkle ring",ink,spread);
    const frames = make(), strip = effectStrip(frames);
    assert.deepEqual(frames,make());
    assert.equal(new Set(frames).size,4);
    strips.add(JSON.stringify(strip));
    const offsets = spread === "Wide" ? [0,1,2,3] : [0,1,1,2];
    strip.forEach((color,index)=>{
      const x=index%8, y=Math.floor(index/32), step=offsets[Math.floor(index%32/8)];
      const dx=Math.abs(x-3.5)-0.5, dy=Math.abs(y-3.5)-0.5;
      assert.equal(color,Math.min(dx,dy)===0 && Math.max(dx,dy)===step ? ink : "Transparent");
    });
    assert.ok(editEffect(frames,2,0,0,"White"));
    assert.equal(frames[1][0],"Transparent");
    assert.equal(make()[2][0],"Transparent");
  }
  assert.equal(strips.size,6);
});

test("Sparkle ring refuses missing or invalid settings",()=>{
  for (const value of [undefined,null,0,{},["Gold"],"White","Transparent","constructor","wide"]) {
    assert.equal(createEffect("Sparkle ring",value,"Wide"),null);
    assert.equal(createEffect("Sparkle ring","Gold",value),null);
  }
});
