const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "public", "app.js"), "utf8");
const styles = fs.readFileSync(path.join(root, "public", "styles.css"), "utf8");
const motion = fs.readFileSync(path.join(root, "public", "motion.css"), "utf8");

assert(
  !/class="modal-backdrop"[^>]*onclick=/.test(app),
  "Modal backdrops must not close dialogs and discard unsaved work."
);
assert(
  /function resetOrderDraft[\s\S]*?state\.orderAddress = ""/.test(app),
  "Selecting a customer must start with a blank order address."
);
assert(
  app.includes("customerOrderAddresses") && app.includes("address-history-menu"),
  "Create and edit order forms must expose customer address history."
);
assert(
  app.includes('class="doc-remark"') && styles.includes(".doc-remark"),
  "Sales order documents must render the saved order remark."
);
assert(
  app.includes('class="order-document-table"') && styles.includes(".doc-preview .order-document-table") && styles.includes("table-layout: fixed"),
  "Order document tables must stay within the preview when the dialog becomes narrow."
);
assert(
  styles.includes(".order-document-table th:nth-child(2)") && styles.includes("white-space: normal") && styles.includes("overflow-wrap: anywhere"),
  "Long product names must wrap inside their table cell instead of widening the document."
);
assert(
  app.includes('销售电话：</strong>${html(') && app.includes('s.phone) || "-")}'),
  "Sales order documents must show the salesperson login phone in full."
);
assert(
  app.includes("drawWrappedText(ctx, remark"),
  "Image exports must render wrapped remarks."
);
assert(
  app.includes("function isSafariBrowser()") &&
  app.includes('triggerBrowserDownload(filename, canvas.toDataURL("image/png"))'),
  "Safari image exports must avoid temporary blob navigation and download from a canvas data URL."
);
assert(
  app.includes("setTimeout(() => URL.revokeObjectURL(url), 60000)"),
  "Blob download URLs must remain available while browsers hand them to their download process."
);
const safariDetectorSource = app.slice(
  app.indexOf("function isSafariBrowser()"),
  app.indexOf("function downloadBlob(")
);
const detectSafari = new Function("navigator", `${safariDetectorSource}; return isSafariBrowser();`);
assert.strictEqual(
  detectSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15" }),
  true,
  "Desktop Safari must use the data URL image download path."
);
assert.strictEqual(
  detectSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/129.0.0.0 Safari/537.36" }),
  false,
  "Chrome on macOS must keep using the blob download path."
);
const iosDetectorSource = app.slice(
  app.indexOf("function isIOSBrowser()"),
  app.indexOf("function dataUrlToBlob(")
);
const detectIOS = new Function("navigator", `${iosDetectorSource}; return isIOSBrowser();`);
assert.strictEqual(
  detectIOS({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", platform: "iPhone", maxTouchPoints: 5 }),
  true,
  "Safari on iPhone must use the native image share path."
);
assert.strictEqual(
  detectIOS({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 0 }),
  false,
  "Desktop Safari must not be mistaken for an iOS device."
);
const macSafariDetectorSource = app.slice(
  app.indexOf("function isSafariBrowser()"),
  app.indexOf("function dataUrlToBlob(")
);
const detectMacSafari = new Function("navigator", `${macSafariDetectorSource}; return isMacSafariBrowser();`);
assert.strictEqual(
  detectMacSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 0 }),
  true,
  "Mac Safari must use the in-page image preview."
);
assert.strictEqual(
  detectMacSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/129.0.0.0 Safari/537.36", platform: "MacIntel", maxTouchPoints: 0 }),
  false,
  "Chrome on a Mac must keep its existing download flow."
);
assert.strictEqual(
  detectMacSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 5 }),
  false,
  "An iPad requesting a desktop site must keep the iOS share flow."
);
assert(
  app.includes('showMacSafariImageSavePreview(filename, canvas.toDataURL("image/png"))') &&
  app.includes('backdrop.querySelectorAll(".mac-safari-image-save-close")') &&
  styles.includes(".mac-safari-image-save-modal"),
  "Mac Safari must show a closable image preview without navigating away from the order detail."
);
const macPreviewSource = app.slice(
  app.indexOf("function showMacSafariImageSavePreview("),
  app.indexOf("function shareOrderImageOnIOS(")
);
const originalOrderDetail = { id: "order-detail" };
const pageElements = [originalOrderDetail];
const closeButtons = [{ addEventListener(event, handler) { this.onClick = handler; } }];
const fakeDocument = {
  createElement() {
    const element = {
      querySelectorAll() { return closeButtons; },
      remove() { pageElements.splice(pageElements.indexOf(this), 1); }
    };
    return element;
  },
  body: { appendChild(element) { pageElements.push(element); } }
};
const showMacPreview = new Function("document", "html", `${macPreviewSource}; return showMacSafariImageSavePreview;`)(fakeDocument, String);
showMacPreview("订单.png", "data:image/png;base64,AAAA");
assert.strictEqual(pageElements.length, 2, "Mac Safari preview must be added above the current order detail.");
assert(pageElements[1].innerHTML.includes("data:image/png;base64,AAAA"));
closeButtons[0].onClick();
assert.deepStrictEqual(pageElements, [originalOrderDetail], "Closing the preview must leave the original order detail intact.");
assert(
  app.includes("function shareOrderImageOnIOS(") && app.includes("navigator.share(shareData)") && app.includes("showIOSImageSavePreview(filename, dataUrl)") && styles.includes(".ios-image-save-modal"),
  "iOS image exports must use the native share sheet with a long-press save fallback."
);
const documentModalSource = app.slice(app.indexOf("function documentModal"), app.indexOf("function userModal"));
assert(
  documentModalSource.includes("orderForDocument(id)") && documentModalSource.includes("if (!order)") && documentModalSource.includes("orderCustomerForDisplay(order)"),
  "Order details must render from the order customer snapshot even when the customer page has not been loaded."
);
assert(
  !documentModalSource.includes("byId(customers, order.customerId)"),
  "Order details must not depend on the lazily loaded global customer list."
);
const testOrder = {
  id: "order-lazy-customer",
  no: "ORD-LAZY-CUSTOMER",
  customerId: "customer-not-loaded",
  customerName: "订单快照客户",
  customerPhone: "13800000000",
  customerAddress: "订单快照地址",
  salesUserId: "sales-1",
  date: "2026/8/11",
  status: "待确认",
  amount: 100,
  items: []
};
const renderDocumentWithoutCustomers = new Function(
  "orderForDocument", "byId", "salesUsers", "orderCustomerForDisplay", "getDisplayRows", "html", "svgIcon", "money", "orderAddressForDisplay", "amountToChinese", "effectiveOrderAmount",
  `${app.slice(app.indexOf("function orderSalespersonForDisplay("), app.indexOf("function documentModal("))}\n${documentModalSource}; return documentModal;`
)(
  (id) => id === testOrder.id ? testOrder : null,
  (list, id) => list.find((item) => item.id === id),
  [{ id: "sales-1", name: "测试销售", phone: "13900000000" }],
  (order) => ({ name: order.customerName, phone: order.customerPhone, address: order.customerAddress }),
  () => [],
  (value) => String(value == null ? "" : value),
  () => "<svg></svg>",
  (value) => `¥${Number(value || 0)}`,
  (order, customer) => order.address || customer.address || "",
  () => "壹佰元整",
  (order) => Number(order.amount || 0)
);
assert(
  renderDocumentWithoutCustomers(testOrder.id).includes("订单快照客户"),
  "The order detail modal must open from order snapshot data before customers are loaded."
);
assert.strictEqual(
  renderDocumentWithoutCustomers(testOrder.id).split("downloadOrderWorkbook('order-lazy-customer', this)").length - 1, 2,
  "Both desktop and mobile exports must target the open order."
);

assert(
  app.includes("syncOrderPopoverLayer") && app.includes("has-open-popover"),
  "Opening an order popover must elevate its containing order card."
);
assert(
  styles.includes(".order-card.order-card-polished.has-open-popover") && styles.includes("z-index: 100"),
  "Open order popovers must render above following order cards."
);
assert(
  !motion.includes(".order-card:hover"),
  "Order cards must not rise when hovered."
);

console.log("Order document and modal regression tests passed");
