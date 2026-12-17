"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const catalog = require("../public/catalog");
const root = path.resolve(__dirname, "..");
assert.strictEqual(path.dirname(root), fs.realpathSync(require("os").tmpdir()));
assert(path.basename(root).startsWith("building-sales-check-"), "Use npm test in an isolated copy");
const server = require("../server");
const dbFile = path.join(root, "data/db.json");
const original = fs.readFileSync(dbFile);
const fixture = {
  users: ["管理员", "销售人员"].map((role, index) => ({ id: String(index), status: "启用", role })),
  customers: [], orders: [{id:"old", salesName:"test", salesPhone:"", amount:25}],
  products: [{ id:"old", name:"测试", status:"在售", price:25, cost:10, stock:3, unit:"袋", cat1:"水电" }]
};
function request(token, url, method, body, status) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname:"127.0.0.1", port:server.address().port, path:"/api/"+url,
      method, headers:{ authorization:"Bearer "+token, "Content-Type":"application/json" } }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("end", () => {
        if (res.statusCode !== status) return reject(new Error(url + " returned " + res.statusCode + ", expected " + status));
        resolve(JSON.parse(text));
      });
    });
    req.on("error",reject);
    req.end(JSON.stringify(body));
  });
}
async function run() {
  assert.strictEqual(catalog.retail(25, {}),27.5);
  assert.strictEqual(catalog.retail(0.15, {}),0.17);
  assert.strictEqual(catalog.retail(32, {retailMarkup:0}),32);
  fs.writeFileSync(dbFile,JSON.stringify(fixture));
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const admin = server.createSession("0"), sales = server.createSession("1");
  const list = filter => request(admin,"products?page=1&listing="+filter,"GET",undefined,200);
  assert.strictEqual((await list("on")).total,0);
  assert.strictEqual((await list("off")).retailMarkup,10);
  const change = { id:"old", listed:true };
  await request(sales,"catalog/listing","PUT",change,403);
  await request(sales,"catalog/markup","PUT",{rate:12},403);
  await request(admin,"catalog/markup","PUT",{rate:-1},400);
  await request(admin,"catalog/markup","PUT",{rate:15},200);
  await request(admin,"catalog/listing","PUT",change,200);
  const result = await list("on");
  assert.strictEqual(result.total,1);
  assert.strictEqual(result.retailMarkup,15);
  const p = fixture.products[0];
  await request(admin,"products/old","PUT",{...p, miniDescription:"测试介绍"},200);
  const existing = JSON.parse(fs.readFileSync(dbFile));
  assert.strictEqual(existing.products[0].miniListed,true);
  const buffer = await server.buildProductWorkbook([p]);
  const imported = await server.parseProductWorkbook(buffer,existing);
  assert.strictEqual(imported[0].miniDescription,"测试介绍");
  assert.strictEqual(imported[0].miniListed,true);
  await request(admin,"products/old","PUT",{...p,miniDescription:"长".repeat(501)},400);
  await request(admin,"products/old","PUT",{...p,status:"停用"},200);
  await request(admin,"catalog/listing","PUT",change,400);
  await request(admin,"products/old","PUT",p,200);
  assert.strictEqual((await list("on")).total,0);
  const after = JSON.parse(fs.readFileSync(dbFile));
  assert.deepStrictEqual(after.orders,fixture.orders);
  for (const key of ["cost","price","stock"]) assert.strictEqual(after.products[0][key],p[key]);
  console.log("Catalog pricing, permissions, import and listing tests passed");
}
run().catch(error => { console.error(error); process.exitCode=1; }).finally(() => {
  if (server.listening) server.close();
  fs.writeFileSync(dbFile,original);
});
