const assert = require("assert");
const fs = require("fs");
const path = require("path");
const server = require("../server");
const serverSource = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");

const products = [{ id: "p1", name: "商品库原名", spec: "旧规格", unit: "袋", price: 20, status: "在售" }];
const changed = server.orderItemsFromPayload([
  { productId: "p1", name: "订单专用名称", spec: "修改后规格", quantity: 2, price: 18 }
], products, true);
assert.strictEqual(changed[0].name, "订单专用名称", "编辑订单应保存该订单自己的商品名称");
assert.strictEqual(changed[0].spec, "修改后规格", "编辑订单应保存该订单自己的规格");
assert.strictEqual(products[0].name, "商品库原名", "修改订单不得更改商品库名称");
assert.strictEqual(server.orderItemsFromPayload([{ productId: "p1", name: "伪造名称", quantity: 1, price: 20 }], products)[0].name, "商品库原名", "新订单仍应从商品库建立商品快照");
assert(serverSource.includes("order.items = orderItemsFromPayload(payload.items, db.products, true)"), "订单编辑接口必须保存修改后的商品名称快照");
assert.deepStrictEqual(server.invalidOrderItemNameIndexes([{ name: "有效名称" }, { name: "  " }, { name: "超长".repeat(101) }]), [1, 2], "订单名称不得为空或超长");

const app = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const detailSource = app.slice(app.indexOf("function orderItemDetails("), app.indexOf("function showToast("));
const textSource = app.slice(app.indexOf("function buildOrderText("), app.indexOf("function fallbackCopyText("));
const editedOrder = { id: "o1", phone: "13800000000", address: "收货地址", items: changed };
const buildText = new Function("products", "byId", "orderForDocument", "orderCustomerForDisplay", "orderAddressForDisplay", `${detailSource}\n${textSource}\nreturn buildOrderText;`)(
  products,
  (list, id) => list.find((item) => item.id === id),
  () => editedOrder,
  () => ({ phone: "13800000000" }),
  (order) => order.address
);
assert(buildText("o1").includes("订单专用名称（修改后规格）  2袋"), "订单详情导出的文字版应使用保存后的商品名称和规格");
assert(!buildText("o1").includes("商品库原名"), "文字版不得重新读取商品库原名");
editedOrder.items = server.orderItemsFromPayload([{ productId: "p1", name: "无规格商品", spec: "", quantity: 1, price: 18 }], products, true);
assert(buildText("o1").includes("无规格商品  1袋"), "清空订单规格后文字版不得恢复商品库旧规格");
assert(!buildText("o1").includes("旧规格"), "空规格也是有效的订单快照");
assert(app.includes('id="editOrderItemName${index}"') && app.includes('id="editOrderItemSpec${index}"'), "编辑订单应能逐项修改商品名称和规格");
assert(app.includes('function updateEditOrderLineText('), "编辑时应同步更新订单商品快照");

console.log("Order item name snapshot and text export tests passed");
