"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
for (const route of require("../miniprogram/app.json").pages) {
  const file = path.join(__dirname, "../miniprogram", route);
  for (const ext of [".js",".wxml",".wxss",".json"]) assert(fs.existsSync(file+ext),route+ext);
  JSON.parse(fs.readFileSync(file+".json","utf8"));
}
const requests = [];
const app = { globalData:{apiBase:"https://example.invalid"} };
global.getApp = () => app;
global.wx = {
  request:r => requests.push(r), stopPullDownRefresh:()=>{},
  login:r => r.success({code:"test"})
};
let page;
global.Page = config => {
  page = Object.assign(config,{ setData(update) { Object.assign(this.data,update); } });
};
const product = {id:"1",price:7,images:[],cat:"木"};
const data = {member:false,items:[product],categories:["木"],subs:[],total:2};
function finish(req,body) { req.success({statusCode:200,data:body}); }
require("../miniprogram/pages/shop/index");
const shop = page;
shop.onShow();
const stale = requests.shift();
shop.search({detail:{value:"木 & 15"}});
shop.reload();
assert(requests[0].url.includes(encodeURIComponent("木 & 15")));
finish(requests.shift(),data);
finish(stale,{member:false,items:[]});
assert.strictEqual(shop.data.items[0].amount,"7.00");
shop.onHide();
require("../miniprogram/pages/bind/index");
page.onLoad();
const binding = page;
for (const detail of [{errno:112},{errMsg:"getPhoneNumber:fail api scope is not declared in the privacy agreement"}]) {
  binding.bindPhone({detail});
  assert(binding.data.error.includes("声明获取手机号") && !binding.data.error.includes("重试"));
}
for (const [msg,reason] of [["user deny","已取消"],["privacy","隐私"],["jsapi has no permission","权限"],["quota","额度"],["network","网络"],["unknown","授权码"]]) {
  binding.bindPhone({detail:{errMsg:"getPhoneNumber:fail "+msg,errno:102,encryptedData:"sensitive"}});
  assert(binding.data.error.includes(reason) && binding.data.error.includes("102"));
  assert(!binding.data.error.includes("sensitive"));
}
assert.strictEqual(requests.length,1);
finish(requests.shift(),{status:"none"});
binding.changeName({detail:{value:"测试"}});
binding.bindPhone({detail:{code:"valid-phone-code"}});
assert.strictEqual(requests[0].data.phoneCode,"valid-phone-code");
finish(requests.shift(),{status:"approved",token:"verified"});
shop.onShow();
assert.strictEqual(requests[0].header["X-Mini-Token"],"verified");
finish(requests.shift(),Object.assign({},data,{member:true}));
shop.onReachBottom();
finish(requests.shift(),data);
assert.strictEqual(shop.data.items.length,0);
assert.strictEqual(app.globalData.token,"");
finish(requests.shift(),data);
assert.strictEqual(shop.data.member,false);
require("../miniprogram/pages/detail/index");
page.onLoad({id:"one%2Ftwo"});
page.onShow();
assert(requests[0].url.endsWith("id=one%2Ftwo"));
finish(requests.shift(),{member:false,item:Object.assign({},product,{price:null,images:["/a.png"]})});
assert.strictEqual(page.data.item.amount,"");
assert.strictEqual(page.data.item.cover,"https://example.invalid/a.png");
console.log("Mini shop page search, binding, session expiry and details passed");
