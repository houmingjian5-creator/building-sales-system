"use strict";
const crypto = require("crypto");
const D = require("./domain");
const Tasks = require("./tasks");
const Stats = require("./stats");
const personalWechatStatuses = require("./wechat");
const id = () => crypto.randomBytes(16).toString("hex");
const SORTS = {
  sea_desc: "sea_entered_at DESC,r.created_at DESC,r.id DESC",
  sea_asc: "sea_entered_at ASC,r.created_at DESC,r.id DESC",
  created_desc: "r.created_at DESC,r.id DESC",
  created_asc: "r.created_at ASC,r.id ASC",
  followed_desc: "fm.last_followup_at IS NULL ASC,fm.last_followup_at DESC,r.created_at DESC,r.id DESC",
  followed_asc: "fm.last_followup_at IS NULL ASC,fm.last_followup_at ASC,r.created_at DESC,r.id DESC",
  count_desc: "COALESCE(fm.followup_count,0) DESC,r.created_at DESC,r.id DESC",
  count_asc: "COALESCE(fm.followup_count,0) ASC,r.created_at DESC,r.id DESC"
};
module.exports = function service(db, secrets, legacy) {
  const q = db.query;
  function customerFingerprint() {
    const customers = legacy.readDb().customers.map(c => [c.id, c.name || "", c.phone || "", c.ownerId || "", c.contact || "", c.address || "", c.email || ""]);
    customers.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return secrets.hash(JSON.stringify(customers));
  }
  async function audit(c, user, action, leadId, requestId) {
    await q("INSERT INTO lead_audit (id,request_id,actor_id,action,lead_id,created_at) VALUES (?,?,?,?,?,UTC_TIMESTAMP())", [id(), requestId || "", user.id, action, leadId || null], c);
  }
  async function history(c, user, action, row, owner, reason) {
    await q("INSERT INTO lead_assignment_history (id,lead_id,actor_id,actor_name,action,from_owner,to_owner,reason,created_at) VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP())",
      [id(), row.id, user.id, user.name, action, row.owner_id || null, owner || null, D.text(reason, 500)], c);
  }
  async function ready() {
    const rows = await q("SELECT ready,customer_fingerprint FROM lead_settings WHERE id=1");
    if (!rows.length || !rows[0].ready) D.fail(503, "请先完成现有客户关联检查与迁移");
    const pending = await q("SELECT id FROM lead_customer_operations WHERE status='pending' LIMIT 1");
    if (pending.length) D.fail(503, "客户同步待恢复，请联系管理员");
    if (rows[0].customer_fingerprint !== customerFingerprint()) D.fail(503, "客户数据在外呼同步流程之外发生变化，请管理员核对关联后再启用");
  }
  async function capacity(c, owner, excludeId) {
    if (!owner) return;
    const user = legacy.readDb().users.find(u => u.id === owner && u.status === "启用" && D.allowed(u));
    if (!user) D.fail(400, "负责人不存在、已停用或没有资源权限");
    const rows = await q("SELECT COUNT(*) AS n FROM lead_resources WHERE owner_id=? AND id<>?", [owner, excludeId || ""], c);
    if (Number(rows[0].n) >= D.LIMIT) D.fail(409, "该人员私海已达到500条上限");
  }
  async function row(c, leadId, user) {
    const rows = await q("SELECT r.* FROM lead_resources r WHERE r.id=?", [leadId], c);
    if (!rows.length) D.fail(404, "资源不存在");
    if (user) D.own(user, rows[0]);
    return rows[0];
  }
  function payloadPhone(value) { return D.phone(value, legacy.normalizeCustomerPhone); }
  function sortMode(params) { const value = params.get("sort") || "created_desc"; return SORTS[value] ? value : "created_desc"; }
  function addSearch(params, where, args) {
    const keyword = D.text(params.get("q"), 160);
    if (!keyword) return;
    const pattern = "%" + keyword.replace(/[\\%_]/g, "\\$&") + "%";
    const normalized = legacy.normalizeCustomerPhone(keyword);
    where.push("(r.name LIKE ? OR r.phone_key=?)");
    args.push(pattern, secrets.hash(normalized || keyword));
  }
  async function insert(c, input, owner, customerId) {
    const number = payloadPhone(input.phone);
    const leadId = id();
    await q("INSERT INTO lead_resources (id,phone_key,phone_cipher,phone_mask,name,contact,address,source,region,tags,owner_id,customer_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP())",
      [leadId, secrets.hash(number), secrets.encrypt(number), number.slice(0, 3) + "****" + number.slice(-4), D.text(input.name || "未命名", 160), D.text(input.contact, 160), D.text(input.address, 500), D.text(input.source, 160), D.text(input.region, 160), D.tag(input.tags, true), owner || null, customerId || null], c);
    return leadId;
  }
  async function mutate(user, requestId, payload, task) {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(requestId || "")) D.fail(400, "缺少有效操作编号，请刷新后重试");
    const key = secrets.hash(user.id + ":" + requestId);
    const fingerprint = secrets.hash(JSON.stringify(payload));
    return db.transaction(async c => {
      const old = await q("SELECT * FROM lead_requests WHERE request_key=?", [key], c);
      if (old.length) {
        if (old[0].payload_key !== fingerprint) D.fail(409, "操作编号已用于其他请求");
        return JSON.parse(old[0].result_json);
      }
      const result = await task(c);
      await q("INSERT INTO lead_requests VALUES (?,?,?,UTC_TIMESTAMP())", [key, fingerprint, JSON.stringify(result)], c);
      return result;
    });
  }
  async function list(user, params) {
    await ready();
    const page = Math.max(1, Math.min(2500, parseInt(params.get("page"), 10) || 1));
    const size = 20;
    const sort = sortMode(params);
    const scope = params.get("scope") || "public";
    const owner = params.get("owner");
    const where = [], args = [];
    const myWechat = scope === "public" ? await personalWechatStatuses(db, secrets, user.id) : new Map();
    const myWechatFilter = params.get("myWechat");
    if (scope === "public" && myWechatFilter) {
      if (["approved", "not_approved"].indexOf(myWechatFilter) < 0) D.fail(400, "请选择有效的我的加微情况");
      const approvedIds = Array.from(myWechat).filter(entry => entry[1] === "approved").map(entry => entry[0]);
      if (approvedIds.length) {
        where.push("r.id " + (myWechatFilter === "approved" ? "IN" : "NOT IN") + " (" + approvedIds.map(() => "?").join(",") + ")");
        args.push.apply(args, approvedIds);
      } else if (myWechatFilter === "approved") where.push("1=0");
    }
    if (owner && !D.admin(user)) D.fail(403, "只有管理员可以按负责人筛选");
    if (scope === "public") {
      where.push("r.owner_id IS NULL");
    }
    else if (scope === "all" && D.admin(user)) {
      if (owner) { where.push("r.owner_id=?"); args.push(D.text(owner, 64)); }
    }
    else { where.push("r.owner_id=?"); args.push(user.id); }
    addSearch(params, where, args);
    if (scope === "mine" && params.get("followupResults")) {
      const results = Array.from(new Set(D.text(params.get("followupResults"), 160).split(",")));
      if (results.some(result => D.RESULTS.indexOf(result) < 0)) D.fail(400, "请选择有效的跟进结果");
      where.push("(SELECT f.result FROM lead_followups f WHERE f.lead_id=r.id ORDER BY f.created_at DESC,f.id DESC LIMIT 1) IN (" + results.map(() => "?").join(",") + ")");
      args.push.apply(args, results);
    }
    if (scope === "mine" && params.get("wechatStatus")) {
      const wechatStatus = D.wechatStatus(params.get("wechatStatus"));
      if (wechatStatus === "unknown") {
        where.push("(r.consent_status='unknown' OR r.consent_status IS NULL OR TRIM(r.consent_status)='' OR r.consent_status NOT IN (?,?,?,?))");
        args.push.apply(args, D.WECHAT_STATUSES);
      } else {
        where.push("r.consent_status=?");
        args.push(wechatStatus);
      }
    }
    if (params.get("tag") === "unset") where.push("(r.tags IS NULL OR TRIM(r.tags)='')");
    else if (params.get("tag")) { where.push("r.tags=?"); args.push(D.tag(params.get("tag"))); }
    if (params.get("followed") === "yes") where.push("EXISTS(SELECT 1 FROM lead_followups f WHERE f.lead_id=r.id)");
    if (params.get("followed") === "no") where.push("NOT EXISTS(SELECT 1 FROM lead_followups f WHERE f.lead_id=r.id)");
    if (params.get("followedBy")) { where.push("EXISTS(SELECT 1 FROM lead_followups f WHERE f.lead_id=r.id AND f.actor_id=?)"); args.push(D.text(params.get("followedBy"), 64)); }
    ["from", "to"].forEach(key => { if (params.get(key)) { where.push("r.created_at" + (key === "from" ? ">=?" : "<=?")); args.push(D.date(params.get(key))); } });
    const sql = where.length ? " WHERE " + where.join(" AND ") : "";
    const count = await q("SELECT COUNT(*) AS n FROM lead_resources r" + sql, args);
    const rows = await q("SELECT r.*,fm.last_followup_at,COALESCE(fm.followup_count,0) AS followup_count,(SELECT f.content FROM lead_followups f WHERE f.lead_id=r.id ORDER BY f.created_at DESC,f.id DESC LIMIT 1) AS last_followup_content,(SELECT f.result FROM lead_followups f WHERE f.lead_id=r.id ORDER BY f.created_at DESC,f.id DESC LIMIT 1) AS last_followup_result,(SELECT f.actor_name FROM lead_followups f WHERE f.lead_id=r.id ORDER BY f.created_at DESC,f.id DESC LIMIT 1) AS last_followup_actor_name,COALESCE((SELECT MAX(h.created_at) FROM lead_assignment_history h WHERE h.lead_id=r.id AND ((r.owner_id IS NULL AND h.to_owner IS NULL) OR h.to_owner=r.owner_id)),r.created_at) AS sea_entered_at FROM lead_resources r LEFT JOIN (SELECT lead_id,MAX(created_at) AS last_followup_at,COUNT(*) AS followup_count FROM lead_followups GROUP BY lead_id) fm ON fm.lead_id=r.id" + sql + " ORDER BY " + SORTS[sort] + " LIMIT " + size + " OFFSET " + ((page - 1) * size), args);
    const items = rows.map(r => D.publicLead(r, user, secrets));
    if (scope === "public") items.forEach(item => { item.myWechatApproved = myWechat.get(item.id) === "approved"; });
    if (scope === "mine" && rows.some(r => r.customer_id)) {
      const data = legacy.readDb();
      const customers = {};
      (data.customers || []).forEach(customer => { customers[customer.id] = customer; });
      rows.forEach((row, index) => {
        const customer = customers[row.customer_id];
        if (!customer) return;
        const orders = (data.orders || []).filter(order => Tasks.validOrder(order) && legacy.customerOrderMatchesCustomer(data, order, customer));
        const amount = orders.reduce((sum, order) => sum + Number(legacy.effectiveOrderAmount(order) || 0), 0);
        const latest = orders.reduce((day, order) => Math.max(day, Tasks.beijingDay(order.date, true) || 0), 0);
        items[index].customerOrders = { count: orders.length, amount: Math.round(amount * 100) / 100, lastDate: latest ? new Date(latest * 86400000).toISOString().slice(0, 10) : null };
      });
    }
    return { items, total: Number(count[0].n), page, pageSize: size };
  }
  async function tasks(user, params) {
    await ready();
    const sort = sortMode(params);
    const where = ["r.owner_id=?"], args = [user.id];
    addSearch(params, where, args);
    if (params.get("tag") === "unset") where.push("(r.tags IS NULL OR TRIM(r.tags)='')");
    else if (params.get("tag")) { where.push("r.tags=?"); args.push(D.tag(params.get("tag"))); }
    if (params.get("followed") === "yes") where.push("EXISTS(SELECT 1 FROM lead_followups f WHERE f.lead_id=r.id)");
    if (params.get("followed") === "no") where.push("NOT EXISTS(SELECT 1 FROM lead_followups f WHERE f.lead_id=r.id)");
    if (params.get("followedBy")) { where.push("EXISTS(SELECT 1 FROM lead_followups f WHERE f.lead_id=r.id AND f.actor_id=?)"); args.push(D.text(params.get("followedBy"), 64)); }
    ["from", "to"].forEach(function (key) { if (params.get(key)) { where.push("r.created_at" + (key === "from" ? ">=?" : "<=?")); args.push(D.date(params.get(key))); } });
    const sql = " WHERE " + where.join(" AND ");
    const rows = await q("SELECT r.* FROM lead_resources r" + sql, args);
    const followups = await q("SELECT f.lead_id,f.content,f.created_at FROM lead_followups f JOIN lead_resources r ON r.id=f.lead_id WHERE r.owner_id=? ORDER BY f.lead_id,f.created_at,f.id", [user.id]);
    const entries = await q("SELECT h.lead_id,MAX(h.created_at) AS entered_at FROM lead_assignment_history h JOIN lead_resources r ON r.id=h.lead_id WHERE r.owner_id=? AND h.to_owner=? GROUP BY h.lead_id", [user.id, user.id]);
    const followByLead = {}, entryByLead = {};
    followups.forEach(function (item) { (followByLead[item.lead_id] || (followByLead[item.lead_id] = [])).push(item); });
    entries.forEach(function (item) { entryByLead[item.lead_id] = item.entered_at; });
    const data = legacy.readDb(), customers = {};
    (data.customers || []).forEach(function (customer) { customers[customer.id] = customer; });
    const groups = { priority: [], medium: [], pending: [] };
    rows.forEach(function (r) {
      const customer = customers[r.customer_id];
      const orders = customer ? (data.orders || []).filter(function (order) { return legacy.customerOrderMatchesCustomer(data, order, customer); }) : [];
      const resourceFollowups = followByLead[r.id] || [];
      const validOrders = orders.filter(Tasks.validOrder);
      const task = Tasks.classify({ resource: r, followups: resourceFollowups, enteredAt: entryByLead[r.id] || r.created_at, customer: customer, orders: orders });
      if (!task) return;
      const latestFollowup = resourceFollowups.length ? resourceFollowups[resourceFollowups.length - 1] : null;
      groups[task.tier].push(Object.assign(D.publicLead(r, user, secrets), task, {
        reasonShort: Tasks.shortReason(task.reason),
        seaEnteredAt: entryByLead[r.id] || r.created_at,
        lastFollowupContent: latestFollowup ? String(latestFollowup.content || "") : "",
        followupCount: resourceFollowups.length,
        orderAmount: Math.round(validOrders.reduce(function (sum, order) { return sum + Number(legacy.effectiveOrderAmount(order) || 0); }, 0) * 100) / 100,
        orderCount: validOrders.length
      }));
    });
    Object.keys(groups).forEach(function (tier) { groups[tier].sort(function (a, b) { return Tasks.compare(a, b, sort); }); });
    return {
      groups: {
        priority: Object.assign({ tier: "priority" }, Tasks.page(groups.priority, params.get("priorityPage"))),
        medium: Object.assign({ tier: "medium" }, Tasks.page(groups.medium, params.get("mediumPage"))),
        pending: Object.assign({ tier: "pending" }, Tasks.page(groups.pending, params.get("pendingPage")))
      }
    };
  }
  async function detail(user, leadId, page) {
    await ready();
    const r = await row(null, leadId, user);
    const offset = Math.max(0, Math.min(10000, (parseInt(page, 10) || 1) - 1)) * 50;
    const followups = await q("SELECT id,actor_name,method,result,content,next_followup_at,created_at FROM lead_followups WHERE lead_id=? ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET " + offset, [leadId]);
    const movements = await q("SELECT actor_name,action,from_owner,to_owner,reason,created_at FROM lead_assignment_history WHERE lead_id=? ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET " + offset, [leadId]);
    const data = legacy.readDb();
    const customer = data.customers.find(x => x.id === r.customer_id);
    const orders = customer ? data.orders.filter(o => legacy.customerOrderMatchesCustomer(data, o, customer)).map(o => ({ id: o.id, no: o.no, date: o.date, status: o.status, amount: o.amount, type: o.type, salesUserId: o.salesUserId })) : [];
    const current = await row(null, leadId, user);
    if (current.version !== r.version) D.fail(409, "资源已变化，请重新打开详情");
    return { resource: D.publicLead(r, user, secrets), followups, movements, orders: orders.slice(offset, offset + 50), orderTotal: orders.length, historyPage: offset / 50 + 1 };
  }
  async function addResource(user, requestId, input) {
    const name = D.text(input.name, 160), number = payloadPhone(input.phone), tag = D.tag(input.tag);
    if (!name) D.fail(400, "姓名和电话必填");
    const payload = { name, phone: number, tag, claimPublic: Boolean(input.claimPublic) };
    return mutate(user, requestId, payload, async c => {
      const key = secrets.hash(number);
      const matches = await q("SELECT r.* FROM lead_resources r WHERE r.phone_key=? FOR UPDATE", [key], c);
      if (matches.length) {
        const existing = matches[0];
        if (existing.owner_id === user.id) return { status: "existing", resourceId: existing.id };
        if (existing.owner_id) D.fail(409, "该号码已在其他销售私海，请联系管理员调配");
        if (!input.claimPublic) D.fail(409, "该号码在公海，请确认领取");
        if (existing.customer_id) D.fail(409, "正式客户归属请由管理员调整");
        await capacity(c, user.id, existing.id);
        const update = await q("UPDATE lead_resources SET owner_id=?,next_followup_at=NULL,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=? AND version=?", [user.id, existing.id, existing.version], c);
        if (update.affectedRows !== 1) D.fail(409, "资源状态已变化，请重试");
        await history(c, user, "claim", existing, user.id, "手工添加时领取公海同号码资源");
        await audit(c, user, "manual_claim", existing.id, requestId);
        return { status: "claimed", resourceId: existing.id };
      }
      if (legacy.readDb().customers.some(x => legacy.normalizeCustomerPhone(x.phone) === number)) D.fail(409, "该号码已是正式客户，请联系管理员核对关联");
      await capacity(c, user.id);
      const leadId = await insert(c, { name, phone: number, tags: tag }, user.id);
      await history(c, user, "manual_create", { id: leadId }, user.id, "销售手工添加私海资源");
      await audit(c, user, "manual_create", leadId, requestId);
      return { status: "created", resourceId: leadId };
    });
  }
  async function updateTag(user, requestId, leadId, input) {
    const tag = D.tag(input.tag), version = Number(input.version);
    if (!Number.isInteger(version) || version < 1) D.fail(400, "资源版本无效，请重新打开详情");
    return mutate(user, requestId, { leadId, tag, version }, async c => {
      const r = await row(c, leadId, user);
      if (Number(r.version) !== version) D.fail(409, "资源已变化，请重新打开详情");
      const update = await q("UPDATE lead_resources SET tags=?,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=? AND version=?", [tag, r.id, r.version], c);
      if (update.affectedRows !== 1) D.fail(409, "资源已变化，请重新打开详情");
      await audit(c, user, "update_tag", r.id, requestId);
      return { ok: true, tag, version: version + 1 };
    });
  }
  async function updateWechatStatus(user, requestId, leadId, input) {
    if (!input || !Object.prototype.hasOwnProperty.call(input, "wechatStatus")) D.fail(400, "请选择微信状态");
    const wechatStatus = D.wechatStatus(input.wechatStatus), version = Number(input.version);
    if (!Number.isInteger(version) || version < 1) D.fail(400, "资源版本无效，请刷新列表");
    return mutate(user, requestId, { leadId, wechatStatus, version }, async c => {
      const r = await row(c, leadId, user);
      if (Number(r.version) !== version) D.fail(409, "资源已变化，请刷新列表后重试");
      const update = await q("UPDATE lead_resources SET consent_status=?,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=? AND version=?", [wechatStatus, r.id, r.version], c);
      if (update.affectedRows !== 1) D.fail(409, "资源已变化，请刷新列表后重试");
      await audit(c, user, "update_wechat_status", r.id, requestId);
      return { ok: true, wechatStatus, version: version + 1 };
    });
  }
  async function updateResource(user, requestId, leadId, input) {
    const version = Number(input.version), name = D.text(input.name, 160);
    const hasPhone = Object.prototype.hasOwnProperty.call(input, "phone");
    if (!Number.isInteger(version) || version < 1) D.fail(400, "资源版本无效，请重新打开详情");
    if (!name) D.fail(400, "客户姓名必填");
    if (hasPhone && !D.admin(user)) D.fail(403, "销售人员无权修改资源电话");
    const initial = await row(null, leadId, user);
    if (Number(initial.version) !== version) D.fail(409, "资源已变化，请重新打开详情");
    const number = hasPhone ? payloadPhone(input.phone) : secrets.decrypt(initial.phone_cipher);
    if (initial.customer_id) {
      const customerInput = { name: name };
      if (hasPhone) customerInput.phone = number;
      await saveCustomer(user, customerInput, initial.customer_id, requestId, false, version);
      const current = await row(null, leadId, user);
      return { ok: true, name: current.name, phone: secrets.decrypt(current.phone_cipher), version: Number(current.version) };
    }
    return mutate(user, requestId, { leadId: leadId, name: name, phone: number, version: version }, async function (c) {
      const r = await row(c, leadId, user);
      if (Number(r.version) !== version) D.fail(409, "资源已变化，请重新打开详情");
      const phoneKey = secrets.hash(number);
      if (phoneKey !== r.phone_key) {
        const duplicates = await q("SELECT r.id FROM lead_resources r WHERE r.phone_key=? AND r.id<>? FOR UPDATE", [phoneKey, r.id], c);
        if (duplicates.length) D.fail(409, "该电话号码已属于另一条资源");
      }
      const update = await q("UPDATE lead_resources SET name=?,phone_key=?,phone_cipher=?,phone_mask=?,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=? AND version=?", [name, phoneKey, secrets.encrypt(number), number.slice(0, 3) + "****" + number.slice(-4), r.id, r.version], c);
      if (update.affectedRows !== 1) D.fail(409, "资源已变化，请重新打开详情");
      await audit(c, user, "update_resource", r.id, requestId);
      return { ok: true, name: name, phone: number, version: version + 1 };
    });
  }
  async function move(user, requestId, input) {
    const ids = Array.from(new Set(input.ids || [])).sort();
    if (!ids.length || ids.length > 100 || ids.some(v => typeof v !== "string" || v.length > 40)) D.fail(400, "每次请选择1至100条资源");
    if (["claim", "return", "assign", "recycle"].indexOf(input.action) < 0) D.fail(400, "无效流转操作");
    if (["assign", "recycle"].indexOf(input.action) >= 0 && !D.admin(user)) D.fail(403, "只有管理员可以分配或回收");
    return mutate(user, requestId, input, async c => {
      for (const leadId of ids) {
        const r = await row(c, leadId);
        let owner = null;
        if (input.action === "claim") {
          if (r.owner_id) D.fail(409, "资源已被领取，请刷新列表");
          if (r.customer_id) D.fail(409, "正式客户归属请由管理员调整");
          owner = user.id;
        } else if (input.action === "return") {
          D.own(user, r);
          if (r.customer_id) D.fail(403, "正式客户只能由管理员调整所属");
        } else {
          if (r.customer_id) D.fail(409, "请在客户管理中修改正式客户所属，同步其私海归属");
          owner = input.action === "assign" ? D.text(input.ownerId, 64) : null;
          if (input.action === "assign" && !owner) D.fail(400, "请选择负责人");
        }
        await capacity(c, owner, r.id);
        const update = await q("UPDATE lead_resources SET owner_id=?,next_followup_at=NULL,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=? AND version=?", [owner, r.id, r.version], c);
        if (update.affectedRows !== 1) D.fail(409, "资源状态已变化");
        await history(c, user, input.action, r, owner, input.reason);
        await audit(c, user, input.action, r.id, requestId);
      }
      return { ok: true, count: ids.length };
    });
  }
  async function follow(user, requestId, leadId, input) {
    return mutate(user, requestId, { leadId, input }, async c => {
      const r = await row(c, leadId, user);
      if (D.RESULTS.indexOf(input.result) < 0) D.fail(400, "请选择有效跟进结果");
      const content = D.text(input.content, 4000);
      if (!content) D.fail(400, "请填写跟进内容");
      const next = D.date(input.nextFollowupAt);
      await q("INSERT INTO lead_followups VALUES (?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())", [id(), r.id, user.id, user.name, "manual", input.result, content, "unknown", next], c);
      await q("UPDATE lead_resources SET next_followup_at=?,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=?", [next, r.id], c);
      await audit(c, user, "followup", r.id, requestId);
      return { ok: true };
    });
  }
  async function lookup(user, number) {
    await ready();
    const normalized = payloadPhone(number);
    const rows = await q("SELECT r.id,r.owner_id,r.customer_id FROM lead_resources r WHERE r.phone_key=?", [secrets.hash(normalized)]);
    if (!rows.length) {
      if (legacy.readDb().customers.some(x => legacy.normalizeCustomerPhone(x.phone) === normalized)) D.fail(409, "现有客户关联缺失，请联系管理员核对");
      return { location: "new" };
    }
    const r = rows[0];
    const location = !r.owner_id ? "public" : r.owner_id === user.id ? "mine" : "other";
    // A lookup discloses only the membership state, never another salesperson's details.
    return { location, resourceId: location === "other" && !D.admin(user) ? undefined : r.id, ownerId: D.admin(user) ? r.owner_id : undefined };
  }
  async function dial(user, leadId, requestId) {
    return db.transaction(async c => {
      const r = await row(c, leadId, user);
      await audit(c, user, "dial_intent", r.id, requestId);
      return { phone: secrets.decrypt(r.phone_cipher) };
    });
  }
  async function replay(operation) {
    const payload = JSON.parse(secrets.decrypt(operation.payload_cipher));
    const data = legacy.readDb();
    const old = data.customers.find(x => x.id === operation.customer_id);
    if (payload.deleted) {
      if (old) { legacy.preserveCustomerOrderSnapshots(data, old); data.customers = data.customers.filter(x => x.id !== old.id); legacy.writeDb(data); }
    } else {
      const duplicate = data.customers.find(x => x.id !== payload.customer.id && legacy.normalizeCustomerPhone(x.phone) === legacy.normalizeCustomerPhone(payload.customer.phone));
      if (duplicate) D.fail(409, "客户号码冲突，请管理员核对后恢复");
      if (old) Object.assign(old, payload.customer); else data.customers.unshift(payload.customer);
      legacy.writeDb(data);
    }
    await db.transaction(async c => {
      await q("UPDATE lead_customer_operations SET status='done',completed_at=UTC_TIMESTAMP() WHERE id=?", [operation.id], c);
      await q("UPDATE lead_settings SET customer_fingerprint=? WHERE id=1", [customerFingerprint()], c);
    }, { recovery: true });
    return payload.deleted ? { ok: true, customerId: operation.customer_id } : { customer: payload.customer };
  }
  // Caller must hold the legacy mutation queue, including recovery and conversion.
  async function saveCustomer(user, input, customerId, requestId, deleting, expectedLeadVersion) {
    if (!D.allowed(user)) D.fail(403, "没有客户资源操作权限");
    const data = legacy.readDb();
    const old = customerId ? data.customers.find(x => x.id === customerId) : null;
    if (customerId && !old) D.fail(404, "客户不存在");
    if (old && !D.admin(user) && old.ownerId !== user.id) D.fail(403, "无权编辑该客户");
    if (deleting && !D.admin(user)) D.fail(403, "只有管理员可以删除客户");
    if (!D.admin(user) && input.ownerId && input.ownerId !== user.id) D.fail(403, "只有管理员有权限修改客户所属");
    const customer = Object.assign({}, old || { id: id(), createdAt: new Date().toISOString() });
    ["name", "phone", "contact", "address", "email"].forEach(key => { if (input[key] !== undefined) customer[key] = D.text(input[key], key === "address" ? 500 : 160); });
    if (!deleting) { if (!customer.name) D.fail(400, "客户名称必填"); customer.phone = payloadPhone(customer.phone); }
    customer.ownerId = D.admin(user) ? (input.ownerId || customer.ownerId || user.id) : user.id;
    const duplicate = data.customers.find(x => x.id !== customer.id && legacy.normalizeCustomerPhone(x.phone) === legacy.normalizeCustomerPhone(customer.phone));
    if (!deleting && duplicate) D.fail(409, duplicate.ownerId === user.id ? "该客户已在本人名下，请打开原记录" : "客户已在其他人员名下，只有管理员可以调整所属");
    const operation = await db.transaction(async c => {
      const found = await q("SELECT r.* FROM lead_resources r WHERE r.customer_id=? OR r.phone_key=? FOR UPDATE", [customer.id, secrets.hash(customer.phone)], c);
      if (found.length > 1) D.fail(409, "新号码已属于另一资源，不能合并覆盖");
      let r = found[0];
      if (r && expectedLeadVersion !== undefined && Number(r.version) !== Number(expectedLeadVersion)) D.fail(409, "资源已变化，请重新打开详情");
      if (r && r.customer_id && r.customer_id !== customer.id) D.fail(409, "号码已关联其他客户");
      if (r && !old && r.owner_id && r.owner_id !== customer.ownerId) D.fail(409, "资源已在其他人员名下，只有管理员可以先调整所属");
      if (r && !old && !r.owner_id && !input.claimPublic) D.fail(409, "客户在公海，请确认纳入本人名下");
      const customerPhoneKey = secrets.hash(customer.phone);
      if (!deleting) await capacity(c, customer.ownerId, r && r.id);
      if (!r) {
        if (old) D.fail(409, "现有客户尚未关联资源，请先核对迁移");
        r = await row(c, await insert(c, customer, customer.ownerId, customer.id));
      }
      if (deleting) {
        await q("UPDATE lead_resources SET customer_id=NULL,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=?", [r.id], c);
      } else {
        await q("UPDATE lead_resources SET name=?,contact=?,address=?,phone_key=?,phone_cipher=?,phone_mask=?,customer_id=?,owner_id=?,version=version+1,updated_at=UTC_TIMESTAMP() WHERE id=?", [customer.name, customer.contact || "", customer.address || "", secrets.hash(customer.phone), secrets.encrypt(customer.phone), customer.phone.slice(0, 3) + "****" + customer.phone.slice(-4), customer.id, customer.ownerId, r.id], c);
      }
      await history(c, user, deleting ? "unlink_customer" : old ? "update_customer" : "convert_customer", r, r.owner_id === customer.ownerId ? r.owner_id : customer.ownerId, "客户管理同步");
      await audit(c, user, deleting ? "unlink_customer" : "sync_customer", r.id, requestId);
      const op = { id: id(), lead_id: r.id, customer_id: customer.id, payload_cipher: secrets.encrypt(JSON.stringify({ customer, deleted: Boolean(deleting) })) };
      await q("INSERT INTO lead_customer_operations (id,lead_id,customer_id,payload_cipher,created_at) VALUES (?,?,?,?,UTC_TIMESTAMP())", [op.id, op.lead_id, op.customer_id, op.payload_cipher], c);
      return op;
    });
    return replay(operation);
  }
  async function recover(user) {
    if (!D.admin(user)) D.fail(403, "只有管理员可以恢复客户同步");
    const pending = await q("SELECT * FROM lead_customer_operations WHERE status='pending' ORDER BY created_at,id");
    for (const op of pending) await replay(op);
    return { ok: true, recovered: pending.length };
  }
  async function migration(user, apply) {
    if (!D.admin(user)) D.fail(403, "只有管理员可以核对现有客户");
    const data = legacy.readDb(), errors = [], counts = {}, seen = new Set();
    for (const customer of data.customers) {
      let number;
      try { number = payloadPhone(customer.phone); } catch (_) { errors.push({ customerId: customer.id, reason: "号码格式需人工核对" }); continue; }
      if (seen.has(number)) errors.push({ customerId: customer.id, reason: "重复号码" });
      seen.add(number);
      const owner = data.users.find(x => x.id === customer.ownerId && D.allowed(x));
      if (!owner) errors.push({ customerId: customer.id, reason: "负责人缺失或不具备资源权限" });
      counts[customer.ownerId] = (counts[customer.ownerId] || 0) + 1;
    }
    Object.keys(counts).forEach(ownerId => { if (counts[ownerId] > D.LIMIT) errors.push({ ownerId, reason: "现有客户超过500条" }); });
    if (!apply) return { total: data.customers.length, counts, errors, note: "仅读取客户，不修改原数据；启用前需暂停客户写入" };
    if (errors.length) D.fail(409, "存在迁移冲突，请先查看核对报告");
    return db.transaction(async c => {
      const existing = await q("SELECT COUNT(*) AS n FROM lead_resources", [], c);
      if (Number(existing[0].n)) D.fail(409, "资源库非空，不允许重复初始化或覆盖");
      for (const customer of data.customers) {
        const leadId = await insert(c, Object.assign({}, customer, { source: "existing_customer" }), customer.ownerId, customer.id);
        await history(c, user, "migrate_customer", { id: leadId }, customer.ownerId, "现有客户关联初始化");
      }
      await q("UPDATE lead_settings SET ready=1,customer_fingerprint=? WHERE id=1", [customerFingerprint()], c);
      await audit(c, user, "migrate_customers", null, "setup");
      return { ok: true, count: data.customers.length };
    }, { setup: true });
  }
  async function stats(user, params) {
    if (!D.admin(user)) D.fail(403, "只有管理员可以查看外呼数据");
    await ready();
    let range;
    try { range = Stats.period(params || {}, new Date()); }
    catch (error) { D.fail(400, error.message); }
    const requestedOwner = D.text(params && params.get("owner"), 64);
    const ownerId = requestedOwner;
    const ownerResourceWhere = ownerId ? " WHERE owner_id=?" : "", ownerResourceArgs = ownerId ? [ownerId] : [];
    const actorWhere = ownerId ? " AND f.actor_id=?" : "", actorArgs = ownerId ? [ownerId] : [];
    const resources = await q("SELECT owner_id,COUNT(*) total,SUM(customer_id IS NOT NULL) customers FROM lead_resources" + ownerResourceWhere + " GROUP BY owner_id", ownerResourceArgs);
    const today = Stats.beijingDateKey(new Date());
    const monthStart = Stats.mysqlUtc(today.slice(0, 8) + "01");
    const todayStart = Stats.mysqlUtc(today);
    const tomorrowStart = Stats.mysqlUtc(Stats.addDays(today, 1));
    const manualEntries = await q("SELECT actor_id,COUNT(*) monthly, SUM(created_at>=?) today FROM lead_assignment_history WHERE action='manual_create' AND created_at>=? AND created_at<?" + (ownerId ? " AND actor_id=?" : "") + " GROUP BY actor_id", [todayStart, monthStart, tomorrowStart].concat(ownerId ? [ownerId] : []));
    const summary = await q("SELECT COUNT(DISTINCT f.lead_id) followed_customers,COUNT(DISTINCT CASE WHEN f.result='connected' THEN f.lead_id END) connected_customers FROM lead_followups f WHERE f.created_at>=? AND f.created_at<?" + actorWhere, [range.start, range.end].concat(actorArgs));
    const approved = await q("SELECT COUNT(*) total FROM lead_resources WHERE owner_id IS NOT NULL AND consent_status='approved'" + (ownerId ? " AND owner_id=?" : ""), ownerResourceArgs);
    const recent = await q("SELECT f.id,f.actor_id,f.actor_name,f.result,f.content,f.created_at,r.id lead_id,r.name,r.phone_mask,r.consent_status FROM lead_followups f JOIN lead_resources r ON r.id=f.lead_id WHERE f.created_at>=? AND f.created_at<?" + actorWhere + " ORDER BY f.created_at DESC,f.id DESC LIMIT 20", [range.start, range.end].concat(actorArgs));
    const active = await q("SELECT f.actor_id,MAX(f.actor_name) actor_name,COUNT(DISTINCT f.lead_id) followed_customers,COUNT(DISTINCT CASE WHEN f.result='connected' THEN f.lead_id END) connected_customers,MAX(f.created_at) last_followup_at FROM lead_followups f WHERE f.created_at>=? AND f.created_at<?" + actorWhere + " GROUP BY f.actor_id ORDER BY last_followup_at DESC", [range.start, range.end].concat(actorArgs));
    const results = await q("SELECT f.result,COUNT(*) total FROM lead_followups f WHERE f.created_at>=? AND f.created_at<?" + actorWhere + " GROUP BY f.result ORDER BY total DESC", [range.start, range.end].concat(actorArgs));
    const days = Stats.lastSevenDays(new Date()), trendStart = Stats.mysqlUtc(days[0]), trendEnd = Stats.mysqlUtc(Stats.addDays(days[days.length - 1], 1));
    const trendRows = await q("SELECT DATE_FORMAT(CONVERT_TZ(f.created_at,'+00:00','+08:00'),'%Y-%m-%d') day,COUNT(DISTINCT f.lead_id) total FROM lead_followups f WHERE f.created_at>=? AND f.created_at<?" + actorWhere + " GROUP BY day ORDER BY day", [trendStart, trendEnd].concat(actorArgs));
    const linkedResources = await q("SELECT id,customer_id FROM lead_resources WHERE customer_id IS NOT NULL");
    const attributionFollowups = await q("SELECT f.lead_id,f.actor_id,f.created_at FROM lead_followups f JOIN lead_resources r ON r.id=f.lead_id WHERE r.customer_id IS NOT NULL AND f.created_at>=? AND f.created_at<? ORDER BY f.lead_id,f.created_at,f.id", [range.attributionStart, range.end]);
    const data = legacy.readDb();
    const attributedOrders = Stats.attributeOrders({ resources: linkedResources, followups: attributionFollowups, data, period: range, ownerId,
      customerOrderMatchesCustomer: legacy.customerOrderMatchesCustomer, effectiveOrderAmount: legacy.effectiveOrderAmount });
    const trendByDay = new Map(trendRows.map(r => [String(r.day).slice(0, 10), Number(r.total || 0)]));
    return {
      range: { mode: range.mode, from: range.from, to: range.to }, generatedAt: new Date().toISOString(), resources,
      manualEntries: manualEntries.map(r => ({ actorId: r.actor_id, monthly: Number(r.monthly || 0), today: Number(r.today || 0) })),
      kpis: { followedCustomers: Number(summary[0].followed_customers || 0), connectedCustomers: Number(summary[0].connected_customers || 0), approved: Number(approved[0].total || 0), attributedOrders: attributedOrders.count, attributedAmount: attributedOrders.amount },
      recent: recent.map(r => ({ id: r.id, actorId: r.actor_id, actorName: r.actor_name, result: r.result, content: r.content, createdAt: r.created_at, leadId: r.lead_id, name: r.name, phone: r.phone_mask, wechatStatus: D.publicWechatStatus(r.consent_status) })),
      active: active.map(r => ({ actorId: r.actor_id, actorName: r.actor_name, followedCustomers: Number(r.followed_customers || 0), connectedCustomers: Number(r.connected_customers || 0), lastFollowupAt: r.last_followup_at, attributedOrders: Number(attributedOrders.byActor[r.actor_id] || 0) })),
      results: results.map(r => ({ result: r.result, total: Number(r.total || 0) })),
      trend: days.map(day => ({ day, total: trendByDay.get(day) || 0 })),
      note: "跟进促成订单按下单前7天内最后一次跟进归属统计；仅含有效销售订单，不含取消、作废和退货单。"
    };
  }
  async function audits(user, page) {
    if (!D.admin(user)) D.fail(403, "只有管理员可以查看外呼审计");
    const offset = Math.max(0, Math.min(100000, (parseInt(page, 10) || 1) - 1)) * 50;
    return { items: await q("SELECT id,request_id,actor_id,action,lead_id,created_at FROM lead_audit ORDER BY created_at DESC,id DESC LIMIT 50 OFFSET " + offset) };
  }
  return { ready, list, tasks, detail, addResource, updateTag, updateWechatStatus, updateResource, move, follow, lookup, dial, saveCustomer, recover, migration, stats, audits, insert, audit, payloadPhone };
};
