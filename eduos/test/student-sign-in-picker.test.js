import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source=readFileSync(new URL("../public/api-bridge.js",import.meta.url),"utf8");
function fixture(request){
  const API={actor:{role:"superintendent"},request},posts=[];
  const ctx={API,URLSearchParams,Option:class{constructor(text,value){Object.assign(this,{text,value});}},
    post:async(...args)=>posts.push(args),notify(){},openTab(){}};
  const part=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
  vm.runInNewContext(part("async function signInPage","function renderExt")+
    part("async function submitExt",'if(kind==="invite-create")')+"}",ctx);
  const school={value:"A"},button={},elements={namedItem(k){return this[k];}};
  const boxes=["userId","studentId"].map(picker=>{
    elements[picker]={options:[],replaceChildren(){this.options=[];this.value="";},add(o){this.options.push(o);},focus(){}};
    const nodes={};
    return {dataset:{picker},querySelector(key){return nodes[key]??={focus(){}};}};
  });
  const form={elements,dataset:{form:"student-account-link"},querySelector(){return button;}};
  const root={isConnected:true,querySelector:k=>k.includes("School")?school:form,querySelectorAll:()=>boxes};
  ctx.studentSignIns(root);
  return {school,boxes,elements,form,posts,ctx};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const page=(data,offset=0,nextOffset=null)=>({data,page:{offset,nextOffset}});
const account=id=>({id,status:"active",memberships:[{role:"pupil",status:"active",schoolId:"A"}]});

test("page two excludes linked IDs and posts only the selected pair",async()=>{
  const paths=[];
  const f=fixture(async path=>{
    paths.push(path);
    if(path.startsWith("/api/student-accounts"))return page([{user_id:"u20",student_id:"s20"}]);
    const offset=Number(new URL(path,"https://demo.example").searchParams.get("offset"));
    return page(Array.from({length:offset?2:20},(_,i)=>path.startsWith("/api/users")?
      account("u"+(offset+i)):{id:"s"+(offset+i),school_id:"A"}),offset,offset?null:20);
  });
  await tick();
  for(const box of f.boxes)await box.querySelector("[data-next]").onclick();
  await tick();
  assert.ok(paths.some(p=>p.includes("ids=u20%2Cu21")));
  for(const [key,id] of [["userId","u21"],["studentId","s21"]]){
    const field=f.elements[key];
    assert.deepEqual(field.options.map(o=>o.value),["",id]);
    field.value=id;
  }
  await f.ctx.submitExt(f.form,{userId:"u21",studentId:"s21"});
  assert.equal(JSON.stringify(f.posts),JSON.stringify([["/api/students/s21/account",{userId:"u21"}]]));
});

test("old school results are discarded and failed checks never enable a choice",async()=>{
  let resolveOld;
  const f=fixture(async path=>{
    if(path.startsWith("/api/users?schoolId=A"))return new Promise(resolve=>{resolveOld=resolve;});
    if(path.startsWith("/api/users"))throw Error("offline");
    return page([]);
  });
  f.school.value="B";f.school.onchange();
  resolveOld(page([account("late")]));
  await tick();
  assert.equal(f.elements.userId.options.length,0);
  assert.match(f.boxes[0].querySelector("[role=status]").textContent,/retry/);
  assert.equal(f.form.canLink(),false);
});

test("search resets the page and rejects a truncated link check",async()=>{
  const paths=[];
  const f=fixture(async path=>{
    paths.push(path);
    if(path.includes("ids="))return page([],0,1);
    return page(path.startsWith("/api/users")?[account("u")]:[]);
  });
  const box=f.boxes[0];
  box.querySelector("input").value=" Ann & Lee ";
  box.onsubmit({preventDefault(){},stopPropagation(){}});
  await tick();
  assert.ok(paths.includes("/api/users?schoolId=A&q=Ann+%26+Lee&offset=0&limit=20&role=pupil"));
  assert.equal(f.elements.userId.disabled,true);
  assert.match(box.querySelector("[role=status]").textContent,/retry/);
});
