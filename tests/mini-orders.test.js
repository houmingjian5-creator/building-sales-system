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
  })), products:[]
};
function request(token, url, method, body, status) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname:"127.0.0.1", port:server.address().port, path:"/api/"+url,
      method, headers:{ authorization:"Bearer "+token, "Content-Type":"application/json" } }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("end", () => {
        if (res.statusCode !== status) return reject(new Error(method+" "+url+" "+JSON.stringify(body)+" "+text+" returned " + res.statusCode + ", expected " + status));
        resolve(JSON.parse(text));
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
