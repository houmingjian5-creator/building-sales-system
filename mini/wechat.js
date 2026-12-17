"use strict";
const https = require("https");
const crypto = require("crypto");
const appid = process.env.CDJ_WX_APPID;
const secret = process.env.CDJ_WX_SECRET;
let access;
function configured() { return Boolean(appid && secret); }

// Keep credentials and temporary codes out of request logs and error responses.
function call(path, body) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("微信验证失败，请重新授权"));
    const req = https.request({ hostname: "api.weixin.qq.com", path,
      method: body ? "POST" : "GET", headers: { "content-type": "application/json" }
    }, res => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("error", fail);
      res.on("data", part => { raw += part; });
      res.on("end", () => {
        try {
          const data = JSON.parse(raw);
          if (res.statusCode !== 200 || !data || data.errcode) return fail();
          resolve(data);
        } catch (error) { fail(); }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error("timeout")), 7000);
    req.on("close", () => clearTimeout(timer));
    req.on("error", fail);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
async function identity(code) {
  const query = new URLSearchParams({ appid, secret, js_code: code, grant_type: "authorization_code" });
  const data = await call("/sns/jscode2session?" + query);
  if (!data.openid || !data.session_key) throw new Error("登录失效");
  return crypto.createHash("sha256").update(appid + ":" + data.openid).digest("hex");
}
async function phone(code) {
  if (!access || access.until < Date.now()) {
    const token = await call("/cgi-bin/stable_token", { grant_type: "client_credential", appid, secret });
    if (!token.access_token) throw new Error("授权失败");
    access = { value: token.access_token, until: Date.now() + (Number(token.expires_in || 300) - 120) * 1000 };
  }
  let data;
  try {
    data = await call("/wxa/business/getuserphonenumber?access_token=" + encodeURIComponent(access.value), { code });
  } catch (error) {
    access = null;
    throw error;
  }
  const info = data.phone_info;
  if (!info || !info.watermark || info.watermark.appid !== appid ||
      String(info.countryCode) !== "86" || !/^1[3-9]\d{9}$/.test(info.purePhoneNumber)) throw new Error("手机号验证失败");
  return info.purePhoneNumber;
}
module.exports = { configured, identity, phone };
