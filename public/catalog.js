/* Shared by the sales UI and the Node service. No customer-specific prices. */
const catalog = {
  validRate(value) {
    return Number.isInteger(value) && value >= 0 && value <= 100;
  },
  rate(settings) {
    return catalog.validRate(settings.retailMarkup) ? settings.retailMarkup : 10;
  },
  retail(price, settings) {
    // Work in cents so half-cent cases round up consistently.
    const cents = Math.round(Number(price) * 100);
    return Math.round(cents * (100 + catalog.rate(settings)) / 100) / 100;
  },
  listed(product) {
    return product.miniListed === true && (product.status || "在售") === "在售";
  },
  validate(payload) {
    if (payload.miniListed !== undefined && typeof payload.miniListed !== "boolean") return "请选择上架状态";
    if (payload.miniDescription !== undefined &&
        (typeof payload.miniDescription !== "string" || payload.miniDescription.length > 500)) return "商品介绍不能超过 500 字";
    return "";
  }
};
if (typeof module !== "undefined") module.exports = catalog;
