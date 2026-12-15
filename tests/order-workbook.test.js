const assert = require("assert");
const XlsxPopulate = require("xlsx-populate");
const server = require("../server");

async function sheetFor(order) {
  const buffer = await server.buildOrderWorkbook(server.publicOrder(order), [
    { id: "p1", name: "产品库新名称", unit: "件", cost: 88 }
  ]);
  const book = await XlsxPopulate.fromDataAsync(buffer);
  assert.strictEqual(book.sheets().length, 1);
  return book.sheet(0);
}

async function run() {
  const order = {
    no: "ORD001", date: "2026/12/15", customerName: "测试客户", address: "测试地址",
    salesName: "原销售", salesPhone: "01234567890", remark: "送货前联系\n请核对",
    items: [{ productId: "p1", name: "改名商品", spec: "001", unit: "根", quantity: 220, price: 3.4 }],
    amount: 748, costControl: { note: "内部成本备注" }
  };
  const sale = await sheetFor(order);
  assert.strictEqual(sale.name(), "销售订单");
  assert.strictEqual(sale.cell("A2").value(), "客户：测试客户");
  assert.strictEqual(sale.cell("D2").value(), "单号：ORD001");
  assert(sale.cell("D3").value().includes("原销售") && sale.cell("D3").value().includes(order.salesPhone));
  assert.strictEqual(sale.cell("A4").value(), "地址：测试地址");
  assert.deepStrictEqual(sale.range("A6:G6").value()[0], [1, "改名商品", "001", "根", 220, 3.4, 748]);
  assert.strictEqual(sale.cell("G7").value(), 748);
  assert.strictEqual(sale.cell("A8").value(), "备注：" + order.remark);
  assert(!JSON.stringify(sale.usedRange().value()).includes("内部成本备注"));
  const adjusted = await sheetFor({ ...order, actualPaidAmount: 0 });
  assert.strictEqual(adjusted.cell("G7").value(), 748);
  assert.strictEqual(adjusted.cell("G8").value(), 0);
  const refund = await sheetFor({
    ...order, no: "TH001", items: order.items.concat([
      { name: "运费", quantity: 1, price: -15 },
      { name: "=1+2", quantity: 3, price: 0.1 }
    ]), actualReturnAmount: -730
  });
  assert.strictEqual(refund.name(), "退货单");
  assert.deepStrictEqual(refund.range("F6:G8").value(), [[-3.4, -748], [15, 15], [-0.1, -0.3]]);
  assert.strictEqual(refund.cell("B8").value(), "=1+2");
  assert(!refund.cell("B8").formula());
  assert.strictEqual(refund.cell("G9").value(), -733.3);
  assert.strictEqual(refund.cell("G10").value(), -730);
  console.log("Order workbook round-trip tests passed");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
