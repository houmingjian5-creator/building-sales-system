"use strict";
const wx = require("./wechat");
module.exports = function createBindings(deps) {
  const { readDb, writeDb, requireAdmin, readBody, sendJson, sendError, enqueueDbMutation,
    normalizeCustomerPhone, newId, appendAuditLog, auditActor, loginRateKey } = deps;
  const active = u => u.status === "启用" && ["销售人员", "管理员", "超级管理员"].includes(u.role);
  const owner = (db, id) => db.users.find(u => u.id === id && active(u));
  const fallback = db => owner(db, db.miniOwnerId) || db.users.find(u => active(u) && u.role === "超级管理员")
    || db.users.find(u => active(u) && u.role === "管理员");
  const rows = db => db.miniBindings || [];
  const matches = (db, phone) => db.customers.filter(c => normalizeCustomerPhone(c.phone) === phone);
  const linked = (db, row) => row && row.status === "approved" &&
    db.customers.find(c => c.id === row.customerId && normalizeCustomerPhone(c.phone) === row.phone);
  const taken = (db, row) => rows(db).some(b => b !== row && b.phone === row.phone && linked(db, b));
  const assigned = (db, row) => owner(db, (linked(db, row) || {}).ownerId) || fallback(db);
  const now = () => new Date().toISOString();

  function invalidate(db) {
    for (const row of rows(db)) {
      if (row.status === "approved" && !linked(db, row)) {
        row.status = "revoked";
        row.updatedAt = now();
        row.reason = "客户档案已删除或电话已变更";
      }
    }
  }
  function status(db, row) {
    if (!row) return { status: "none" };
    return { status: row.status === "approved" && !linked(db, row) ? "revoked" : row.status,
      suffix: row.phone.slice(-4) };
  }
  function persist(db, row, action, actor) {
    writeDb(db);
    appendAuditLog(Object.assign(actor ? auditActor(actor) : { actorName:"小程序" }, {
      action, entityType:"客户审核", entityId:row ? row.id : "默认负责人",
      after:row ? { status:row.status, customerId:row.customerId || "", ownerId:(assigned(db,row)||{}).id } :
        { ownerId:db.miniOwnerId }
    }));
  }

  // Only called after both one-time codes have been verified by WeChat.
  function apply(db, key, phone, name) {
    if (!db.miniBindings) db.miniBindings = [];
    let row = rows(db).find(b => b.key === key);
    if (row && (linked(db, row) || row.status === "pending")) return status(db, row);
    const priorReview = Boolean(row) || rows(db).some(b => b.phone === phone);
    if (!row) {
      row = { id:newId(), key };
      db.miniBindings.unshift(row);
    }
    const candidates = matches(db, phone);
    const auto = !priorReview && candidates.length === 1 && !taken(db,row);
    Object.assign(row, { name, phone, updatedAt:now(), customerId:auto ? candidates[0].id : "",
      status:auto ? "approved" : "pending", reason:auto ? "手机号唯一匹配" :
        priorReview ? "已有申请或绑定记录" : candidates.length ? "多个同号档案" : "新客户" });
    persist(db, row, auto ? "自动绑定" : "提交绑定");
    return status(db, row);
  }

  function review(db, input, actor) {
    if (input.action === "default") {
      if (!owner(db,input.ownerId)) return "请选择有效负责人";
      db.miniOwnerId = input.ownerId;
      persist(db, null, "设置负责人", actor);
      return;
    }
    const row = rows(db).find(b => b.id === input.id);
    if (!row || row.updatedAt !== input.updatedAt) return "申请已变更，请刷新";
    if (input.action === "revoke" && row.status === "approved") {
      row.status = "revoked";
      row.reason = "管理员解除绑定";
    } else if (input.action === "reject" && row.status === "pending") {
      row.status = "rejected";
      row.reason = "管理员退回";
    } else if (input.action === "approve" && row.status === "pending") {
      if (taken(db,row)) return "该手机号已有绑定，请核实身份并先解除原绑定";
      const candidates = matches(db,row.phone);
      let customer = candidates.find(c => c.id === input.customerId);
      if (!customer) {
        if (input.customerId || candidates.length) return "请核实并选择同号客户档案";
        if (!owner(db,input.ownerId)) return "请选择有效的所属销售";
        const name = String(input.name || "").trim();
        if (!name || name.length > 60) return "客户名称须为 1 至 60 字";
        customer = { id:newId(), name, phone:row.phone, contact:row.name, email:"", address:"",
          ownerId:input.ownerId, createdAt:now() };
        db.customers.unshift(customer);
      }
      row.status = "approved";
      row.reason = "人工核实";
      row.customerId = customer.id;
    } else return "申请状态已变化，请刷新";
    row.updatedAt = now();
    persist(db,row,row.reason,actor);
  }

  function summary(db) {
    return { configured:wx.configured(), ownerId:(fallback(db)||{}).id,
      owners:db.users.filter(active).map(u => ({ id:u.id, name:u.name })),
      items:rows(db).map(row => {
        const c = linked(db,row);
        return { id:row.id, name:row.name, phone:row.phone, status:status(db,row).status,
          updatedAt:row.updatedAt, reason:row.reason, customerName:c && c.name,
          ownerName:(assigned(db,row)||{}).name, conflict:row.status === "pending" && taken(db,row),
          candidates:row.status !== "pending" ? [] : matches(db,row.phone).map(item => ({
            id:item.id, name:item.name, ownerName:(owner(db,item.ownerId)||fallback(db)||{}).name
          })) };
      }).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)) };
  }
  const store = require("./store")(deps,linked);
  const limits = new Map();
  async function handle(req,res,url) {
    const admin = url.pathname === "/api/mini/reviews";
    res.setHeader("cache-control","no-store");
    if (url.pathname === "/api/mini/catalog" || url.pathname.startsWith("/api/mini/images/")) return store.handle(req,res,url);
    if (!admin && url.pathname !== "/api/mini/bind") return sendError(res,404,"接口不存在");
    if (admin) {
      const user = requireAdmin(req,res);
      if (!user) return;
      if (req.method === "GET") return sendJson(res,200,summary(readDb()));
      if (req.method !== "POST") return sendError(res,405,"请求方式错误");
      const input = await readBody(req);
      const db = readDb();
      const error = review(db,input || {},user);
      return error ? sendError(res,409,error) : sendJson(res,200,summary(db));
    }
    if (req.method !== "POST") return sendError(res,405,"请求方式错误");
    if (!wx.configured()) return sendError(res,503,"微信绑定尚未启用");
    const key = loginRateKey(req,"mini");
    const time = Date.now();
    for (const [id,item] of limits) if (item.until <= time) limits.delete(id);
    const limit = limits.get(key) || { count:0, until:time+60000 };
    if (++limit.count > 30 || limits.size > 3000) return sendError(res,429,"请稍后再试");
    limits.set(key,limit);
    const body = await readBody(req);
    const codeValid = v => typeof v === "string" && v.length > 0 && v.length <= 512;
    if (!body || !codeValid(body.code)) return sendError(res,400,"请使用微信登录");
    let identity,phone;
    const name = String(body.name || "").trim();
    try {
      identity = await wx.identity(body.code);
      if (body.phoneCode === undefined) {
        const db = readDb();
        return sendJson(res,200,store.login(identity,status(db,rows(db).find(b => b.key === identity))));
      }
      if (!codeValid(body.phoneCode) || !name || name.length > 60) return sendError(res,400,"请填写称呼并授权手机号");
      phone = await wx.phone(body.phoneCode);
    } catch (error) { return sendError(res,400,"微信验证失败，请重新登录并授权手机号"); }
    const result = await enqueueDbMutation(() => apply(readDb(),identity,phone,name));
    return sendJson(res,200,store.login(identity,result));
  }
  return { handle, invalidate, assigned, linked };
};
