const messages = {
  none:"验证手机号后，系统会匹配门店客户档案。",
  pending:"申请已提交，等待门店核实。请勿重复申请。",
  approved:"已关联门店客户档案。",
  rejected:"申请已退回。请联系门店核实后重新提交。",
  revoked:"原绑定已解除。如需继续使用，请重新申请。"
};
function phoneFailure(detail) {
  const msg = String(detail.errMsg || "");
  const number = [detail.errno, detail.errCode, detail.errcode].find(v => /^-?\d{1,9}$/.test(String(v)));
  const suffix = number === undefined ? "" : "（微信错误码 " + number + "）";
  // Only show known reasons and numeric errors. Never log the phone callback payload.
  let reason = "微信未返回手机号授权码，请稍后重试";
  if (String(number) === "112" || /scope is not declared in the privacy agreement/i.test(msg)) {
    reason = "门店需先在微信隐私指引中声明获取手机号，暂时无法绑定，可返回浏览商品";
  } else if (/privacy|隐私/i.test(msg)) reason = "隐私授权未完成，请查看隐私指引后重试";
  else if (/user (deny|cancel|refuse)|用户拒绝|用户取消/i.test(msg)) reason = "本次手机号授权已取消，可重新授权或返回浏览";
  else if (/no permission|not authorized|无权限|未开通/i.test(msg)) reason = "微信未开放本次调用，请门店检查手机号验证权限";
  else if (/quota|balance|limit exceeded|额度|余额|欠费/i.test(msg)) reason = "请门店检查手机号验证额度和调用限制";
  else if (/network|timeout|网络|超时/i.test(msg)) reason = "微信请求超时或网络异常，请稍后重试";
  else if (/too frequent|频繁/i.test(msg)) reason = "操作频繁，请稍后再试";
  else if (/not support|不支持/i.test(msg)) reason = "当前环境不支持手机号授权，请用新版手机微信重试";
  else if (wx.getAccountInfoSync && wx.getAccountInfoSync().miniProgram.envVersion === "develop") {
    const hint = msg.replace(/^getPhoneNumber:fail\s*/i,"").trim();
    if (/^[a-zA-Z\u4e00-\u9fff :_-]{1,90}$/.test(hint) && !/[a-zA-Z_-]{20,}/.test(hint)) reason += "（" + hint + "）";
  }
  return reason + suffix + "。本次未提交申请。";
}
Page({
  data: { name:"", status:"", message:"", busy:false, error:"", suffix:"" },
  onLoad() { this.refresh(); },
  back() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({url:"/pages/shop/index"});
  },
  refresh() { this.verify(); },
  changeName(event) { this.setData({ name:event.detail.value.trim() }); },
  privacy() {
    const fail = () => wx.showToast({title:"暂时无法打开隐私指引",icon:"none"});
    if (wx.openPrivacyContract) wx.openPrivacyContract({fail});
    else fail();
  },
  bindPhone(event) {
    const detail = event.detail || {};
    if (!detail.code) return this.setData({ error:phoneFailure(detail) });
    this.verify(detail.code);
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
