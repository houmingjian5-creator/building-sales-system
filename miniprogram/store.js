function request(page, params, success) {
  const app = getApp().globalData;
  const token = app.token || "";
  const query = Object.keys(params).map(k => k+"="+encodeURIComponent(params[k])).join("&");
  const serial = page.serial = (page.serial || 0) + 1;
  const current = () => page.serial === serial && token === (app.token || "");
  page.setData({ busy:true, error:"" });
  function fail(message) {
    if (current()) page.setData({ busy:false, error:message });
  }
  wx.request({
    url:app.apiBase + "/api/mini/catalog?" + query,
    header:token ? {"X-Mini-Token":token} : {},
    timeout:12000,
    success(res) {
      if (!current()) return;
      if (res.statusCode !== 200 || !res.data || typeof res.data.member !== "boolean") {
        return fail((res.data && res.data.message) || "商品加载失败，请重试");
      }
      if (!res.data.member) app.token = "";
      success(res.data);
    },
    fail() { fail("暂时连不上门店，请检查网络后重试"); },
    complete() { if (page.serial === serial) wx.stopPullDownRefresh(); }
  });
}

function product(item) {
  const images = item.images.map(path => getApp().globalData.apiBase + path);
  return Object.assign({}, item, { images, cover:images[0] || "",
    label:(item.sub || item.cat).slice(0,4),
    amount:item.price === null ? "" : Number(item.price).toFixed(2) });
}
function login() { wx.navigateTo({url:"/pages/bind/index"}); }
function cancel() { this.serial = (this.serial || 0) + 1; }
module.exports = {request,product,login,cancel};
