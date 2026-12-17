const store = require("../../store");
Page({
  data:{ item:null, member:false, busy:false, error:"" },
  login:store.login,
  onLoad(query) { this.id = decodeURIComponent(query.id || ""); },
  onShow() { this.reload(); },
  onHide:store.cancel,
  onUnload:store.cancel,
  onPullDownRefresh() { this.reload(); },
  reload() {
    this.setData({item:null});
    store.request(this,{id:this.id},res => {
      this.setData({item:store.product(res.item),member:res.member,busy:false});
    });
  },
  broken(e) {
    if (this.data.item) this.setData({"item.images":this.data.item.images.filter(url => url !== e.currentTarget.dataset.url)});
  },
  preview(e) { wx.previewImage({urls:this.data.item.images,current:e.currentTarget.dataset.url}); }
});
