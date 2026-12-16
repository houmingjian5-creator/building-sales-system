"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const read = name => fs.readFileSync(path.join(__dirname, "../public", name), "utf8");
const page = read("index.html");
assert(page.includes("mobile-order.css?v="));
assert(page.indexOf("mobile-order.js?v=") >= 0 && page.indexOf("mobile-order.js?v=") < page.indexOf("app.js?v="));
const state = {
  cart: [{ productId:"pipe", quantity:1, price:19 }],
  selectedCustomerId:"a", aiDraftCustomerId:"a", orderType:"sale", aiDraftOrderType:"sale",
  aiLearnPairs:[]
};
const products = [{ id:"pipe", name:"水管", price:25 }, { id:"elbow", name:"弯头", price:3 }];
let accept = true;
let prompts = 0;
const scope = {
  state, products,
  window:{ matchMedia:()=>({ matches:true, addListener() {} }) },
  byId:(list,id)=>list.find(p=>p.id===id),
  cartItemForProduct:id=>state.cart.find(line=>line.productId===id),
  isProductActive:p=>p.status!=="停用",
  isPositiveInteger:v=>Number.isInteger(Number(v)) && Number(v)>0,
  cartSnapshot:()=>({}), persistCart:()=>true, alert:()=>false,
  confirm:()=>{ prompts++; return accept; }
};
const app = read("app.js");
vm.runInNewContext(app.slice(app.indexOf("function addDraftLine("),app.indexOf("function aiDraftEntryKey(")),scope);
vm.runInNewContext(read("mobile-order.js"),scope);
const apply = (rows,extra=false)=>scope.commitAiEntries(rows.map(([productId,quantity])=>({productId,quantity,rawName:productId})),extra);
const count = id=>scope.cartItemForProduct(id).quantity;

assert(apply([["pipe",5],["pipe",7]]));
assert.strictEqual(count("pipe"),13);
assert(apply([["pipe",12]]));
assert.strictEqual(count("pipe"),13);
assert.strictEqual(prompts,0);
accept=false;
assert(!apply([["pipe",8],["elbow",2]]));
assert.strictEqual(count("pipe"),13);
assert.strictEqual(state.cart.length,1);
accept=true;
assert(apply([["pipe",8],["elbow",2]]));
assert.strictEqual(count("pipe"),9);
assert.strictEqual(scope.cartItemForProduct("pipe").price,19);
assert(apply([["pipe",8],["elbow",2]],true));
assert.strictEqual(count("pipe"),17);
assert.strictEqual(count("elbow"),4);
assert(apply([["elbow",4]]));
assert.strictEqual(count("pipe"),9);
assert.strictEqual(count("elbow"),6);
scope.limitAiContribution("elbow",0);
scope.cartItemForProduct("elbow").quantity=1;
assert(apply([["pipe",2]]));
assert.strictEqual(count("elbow"),1);
assert.strictEqual(count("pipe"),11);
state.selectedCustomerId="b";
assert(!apply([["pipe",20]]));
state.selectedCustomerId="a";
state.orderType="return";
assert(!apply([["pipe",20]]));
state.orderType="sale";
state.aiSourceDirty=true;
assert(!apply([["pipe",20]]));
state.aiSourceDirty=false;
assert(!apply([["pipe",20],["missing",1]]));
assert.strictEqual(count("pipe"),11);
console.log("Mobile order and AI cart revision tests passed");
