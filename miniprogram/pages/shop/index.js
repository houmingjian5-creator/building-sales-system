const store = require("../../store");
Page({
  data:{ q:"", cat:"", sub:"", categories:[], subs:[], items:[], total:0, member:false, busy:false, error:"" },
  login:store.login,
  onShow() {
    if (!this.loaded || this.token !== (getApp().globalData.token || "") || Date.now()-this.loaded > 60000) this.reload();
  },
  onHide() {
    clearTimeout(this.timer);
    if (this.data.busy || this.queued) this.loaded = 0;
    store.cancel.call(this);
  },
  onUnload() { this.onHide(); },
  onPullDownRefresh() { this.reload(); },
  onReachBottom() {
    if (!this.data.busy && !this.data.error && this.data.items.length < this.data.total) this.load(true);
  },
  search(e) {
    clearTimeout(this.timer);
    store.cancel.call(this);
    this.setData({q:e.detail.value, cat:"", sub:"", items:[], total:0, busy:true, error:""});
    this.queued = true;
    this.timer = setTimeout(() => this.reload(),280);
  },
  clear() { this.setData({q:"",cat:"",sub:""}); this.reload(); },
  category(e) { this.setData({cat:e.currentTarget.dataset.value,sub:""}); this.reload(); },
  subcategory(e) { this.setData({sub:e.currentTarget.dataset.value}); this.reload(); },
  reload() {
    clearTimeout(this.timer);
    this.queued = false;
    this.setData({items:[], total:0, member:!!getApp().globalData.token});
    this.load(false);
  },
  retry() { this.load(this.data.items.length > 0); },
  load(more) {
    const {q,cat,sub,items,member} = this.data;
    store.request(this,{q,cat,sub,offset:more ? items.length : 0},result => {
      if (more && result.member !== member) return this.reload();
      this.token = getApp().globalData.token || "";
      this.loaded = Date.now();
      const update = {total:result.total, member:result.member, busy:false,
        categories:result.categories, subs:result.subs};
      if (more) {
        if (!result.items.length) update.total = items.length;
        result.items.forEach((p,i) => { update["items["+(items.length+i)+"]"] = store.product(p); });
      } else update.items = result.items.map(store.product);
      this.setData(update);
    });
  },
  broken(e) { this.setData({["items["+e.currentTarget.dataset.index+"].cover"]:""}); },
  detail(e) { wx.navigateTo({url:"/pages/detail/index?id="+encodeURIComponent(e.currentTarget.dataset.id)}); }
});
