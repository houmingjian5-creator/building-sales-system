"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const root = path.resolve(__dirname, "..");
assert.strictEqual(path.dirname(root), fs.realpathSync(require("os").tmpdir()));
assert(path.basename(root).startsWith("building-sales-check-"), "Use npm test in an isolated copy");
const server = require("../server");
const dbFile = path.join(root, "data/db.json");
const original = fs.readFileSync(dbFile);
const wx = require("../mini/wechat");
const fixture = {
  users: ["管理员","销售人员","销售人员"].map((role,i)=>({ id:String(i), name:"用户"+i, status:"启用",role })),
  customers: [{id:"c",name:"测试",ownerId:"1",phone:"13800000000"},
    {id:"d",name:"同号1",phone:"13800000002",ownerId:"2"},
    {id:"e",name:"同号2",phone:"13800000002",ownerId:"1"}],
  orders: ["待确认","已确认","已发货","已完成","已取消","已退货"].map((status,i)=>({
    id:"o"+i, status, no:"ORD"+i, salesUserId:"1", customerId:"c", items:[], amount:20
  })), products:[
    {id:"one",name:"测试木板",cat1:"木",cat2:"板材",spec:"15mm",aliases:["测试关键词"],price:10.05,cost:3,stock:10,
      miniListed:true,imageFiles:["aa.png","bb.jpg"]},
    {id:"hidden",miniListed:false,imageFile:"cc.png",price:1},
    {id:"off",status:"停售",miniListed:true,price:1},
    ...Array.from({length:24},(_,i)=>({id:"f"+i,cat1:"水电",miniListed:true,name:"管件",price:0}))
  ]
};
function request(token, url, method, body, status) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname:"127.0.0.1", port:server.address().port, path:"/api/"+url,
      method, headers:{ authorization:"Bearer "+token, "X-Mini-Token":token, "Content-Type":"application/json" } }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("end", () => {
        if (res.statusCode !== status) return reject(new Error(method+" "+url+" "+JSON.stringify(body)+" "+text+" returned " + res.statusCode + ", expected " + status));
        resolve(res.headers["content-type"].startsWith("image/") ? text : JSON.parse(text));
      });
    });
    req.on("error",reject);
    req.end(method === "DELETE" ? undefined : JSON.stringify(body));
  });
}
async function run() {
  fs.writeFileSync(dbFile, JSON.stringify(fixture));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const admin = server.createSession("0"), sales = server.createSession("1"), other = server.createSession("2");
  const order = (id, body, status=403, token=sales, method="PATCH") => request(token,"orders/o"+id,method,body,status);
  for (const id of [0,1]) {
    for (const status of ["已发货","已完成","已取消","已退货","伪造"]) await order(id,{status});
  }
  for (const id of [2,3,4,5]) {
    for (const status of ["待确认","已确认"]) await order(id,{status,remark:"不得写入"});
  }
  for (const id of [1,2,3,4,5]) await order(id,{},403,sales,"DELETE");
  for (const method of ["PUT","PATCH"]) {
    for (const body of [{remark:"X"},{payStatus:"已付款"},{actualPaidAmount:20},{items:[]}]) await order(3,body,403,sales,method);
  }
  await order(0,{status:"已确认"},403,other);
  await order(0,{},403,other,"DELETE");
  await order(0,{status:"已确认"},200);
  await order(0,{},403,sales,"DELETE");
  await order(0,{status:"待确认"},200);
  await order(0,{},200,sales,"DELETE");
  await order(2,{remark:"允许修改内容"},200);
  await order(1,{status:"已完成"},200,admin);
  await order(1,{remark:"旧页面修改"});
  const read = () => JSON.parse(fs.readFileSync(dbFile));
  assert.strictEqual(read().orders[1].remark,undefined);
  assert.strictEqual(read().orders[3].payStatus,undefined);
  await order(3,{status:"已发货"},200,admin);

  const review = (input,status=200,token=admin) => request(token,"mini/reviews",input?"POST":"GET",input,status);
  const bind = (code,phoneCode,status=200) => request("","mini/bind","POST",
    {code,phoneCode,name:"示例",phone:"13800000000",customerId:"c",openid:"fake"},status);
  wx.configured = () => false;
  const shop = (token="",query="",status=200) => request(token,"mini/catalog?"+query,"GET",undefined,status);
  const list = await shop();
  assert.strictEqual(list.total,25);
  assert.strictEqual(list.items.length,24);
  assert.deepStrictEqual(list.categories,["木","水电"]);
  assert.strictEqual((await shop("","offset=24")).items.length,1);
  assert.strictEqual(list.items[1].price,null);
  assert.strictEqual(list.items[0].images.length,1);
  assert.strictEqual(list.items[0].price,11.06);
  const guest = await shop(admin,"id=one&member=true");
  assert.strictEqual(guest.member,false);
  assert.strictEqual(guest.item.description,"");
  assert.strictEqual(guest.item.images.length,2);
  for (const key of ["cost","stock","aliases","sale","retail"]) assert(!(key in guest.item));
  await shop("","id=hidden",404);
  await shop("","id=off",404);
  const filtered = await shop("","q="+encodeURIComponent("测试关键词 15MM")+"&cat="+encodeURIComponent("木"));
  assert.deepStrictEqual(filtered.subs,["板材"]);
  assert.strictEqual(filtered.total,1);
  const dir = path.join(root,"data/product-images");
  fs.mkdirSync(dir,{recursive:true});
  for (const file of ["aa.png","cc.png"]) fs.writeFileSync(path.join(dir,file),"sample");
  await request("","mini/images/cc.png","GET",undefined,404);
  assert.strictEqual(await request("","mini/images/aa.png","GET",undefined,200),"sample");
  await bind("a","x",503);
  await review(undefined,403,sales);
  await review({action:"default",ownerId:"2"},403,sales);
  await review({action:"default",ownerId:"2"});
  wx.configured = () => true;
  wx.identity = async code => "key-"+code;
  wx.phone = async code => { if (code === "invalid") throw Error(); return "1380000000"+code; };
  await bind("a","invalid",400);
  assert.strictEqual((await bind("a")).status,"none");
  assert.strictEqual((await bind("a","0")).status,"approved");
  assert.strictEqual((await bind("a","1")).status,"approved");
  assert.strictEqual((await bind("b","0")).status,"pending");
  assert.strictEqual((await bind("b")).token,undefined);
  const verified = (await bind("a")).token;
  assert(verified);
  assert.strictEqual((await shop(verified,"id=one")).item.price,10.05);
  assert.strictEqual((await shop("fake")).member,false);
  await request(admin,"catalog/markup","PUT",{rate:20},200);
  assert.strictEqual((await shop()).items[0].price,12.06);
  assert.strictEqual((await shop(verified)).items[0].price,10.05);
  assert.strictEqual((await bind("c","1")).status,"pending");
  assert.strictEqual((await bind("d","2")).status,"pending");
  const data = await review();
  assert(!JSON.stringify(data).includes("key-"));
  assert.strictEqual(data.items.length,4);
  const old = data.items.find(b=>b.status==="approved");
  assert.strictEqual(old.ownerName,"用户1");
  const conflict = data.items.find(b=>b.conflict);
  await review({ ...conflict, action:"approve", customerId:"c" },409);
  const fresh = data.items.find(b=>b.phone.endsWith("1"));
  assert.strictEqual(fresh.ownerName,"用户2");
  await review({ ...fresh, action:"approve",customerId:"c" },409);
  const decision = { ...fresh, action:"approve",ownerId:"1",name:"新客户" };
  await review(decision);
  await review(decision,409);
  assert.strictEqual(read().customers.length,4);
  assert.strictEqual(read().customers[0].ownerId,"1");
  assert.strictEqual((await bind("c")).status,"approved");
  const multi = data.items.find(b=>b.phone.endsWith("2"));
  await review({ ...multi,action:"approve",customerId:"d" });
  assert.strictEqual((await bind("d")).status,"approved");
  await review({ ...old,action:"revoke" });
  assert.strictEqual((await shop(verified)).member,false);
  await request(admin,"catalog/listing","PUT",{id:"one",listed:false},200);
  await shop(verified,"id=one",404);
  await request("","mini/images/aa.png","GET",undefined,404);
  assert.strictEqual((await bind("a")).status,"revoked");
  await review({ ...conflict,action:"reject" });
  assert.strictEqual((await bind("b")).status,"rejected");
  await request(admin,"customers/"+read().customers[0].id,"PATCH",{phone:"13800000003"},200);
  assert.strictEqual((await bind("c")).status,"revoked");
  console.log("Sales order permissions and WeChat binding lifecycle passed");
}
run().catch(error => { console.error(error); process.exitCode=1; }).finally(() => {
  if (server.listening) server.close();
  fs.writeFileSync(dbFile,original);
});
