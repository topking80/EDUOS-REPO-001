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
