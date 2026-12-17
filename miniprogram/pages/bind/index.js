const messages = {
  none:"验证手机号后，系统会匹配门店客户档案。",
  pending:"申请已提交，等待门店核实。请勿重复申请。",
  approved:"已关联门店客户档案。",
  rejected:"申请已退回。请联系门店核实后重新提交。",
  revoked:"原绑定已解除。如需继续使用，请重新申请。"
};
Page({
  data: { name:"", status:"", message:"", busy:false, error:"", suffix:"" },
  onLoad() { this.refresh(); },
  back() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({url:"/pages/shop/index"});
  },
  refresh() { this.verify(); },
  changeName(event) { this.setData({ name:event.detail.value.trim() }); },
  bindPhone(event) {
    if (!event.detail.code) return this.setData({ error:"未授权手机号，未提交绑定申请。" });
    this.verify(event.detail.code);
  },
  verify(phoneCode) {
    if (this.data.busy) return;
    this.setData({ busy:true, error:"" });
    const fail = () => this.setData({ busy:false, error:"验证未完成，请检查网络或稍后重试。" });
    wx.login({
      timeout:10000,
      fail,
      success: result => {
        if (!result.code) return fail();
        const data = { code:result.code };
        if (phoneCode) Object.assign(data,{ phoneCode, name:this.data.name });
        wx.request({
          url:getApp().globalData.apiBase + "/api/mini/bind", method:"POST", data, timeout:25000, fail,
          success: res => {
            const state = res.data || {};
            if (res.statusCode !== 200 || !messages[state.status]) {
              return this.setData({ busy:false, error:state.message || "服务暂不可用，请稍后重试。" });
            }
            getApp().globalData.token = state.token || "";
            this.setData({ busy:false, status:state.status, message:messages[state.status], suffix:state.suffix || "" });
          }
        });
      }
    });
  }
});
