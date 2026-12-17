"use strict";
const crypto = require("crypto");
const catalog = require("../public/catalog");

module.exports = function store(deps, linked) {
  const { readDb, productImageFiles, dbVersion, serveImage, sendError, sendJson } = deps;
  const sessions = new Map();
  let cache;

  function login(identity, result) {
    if (result.status !== "approved") return result;
    const db = readDb();
    const row = (db.miniBindings || []).find(b => b.key === identity);
    if (!linked(db, row)) return { status:"revoked" };
    const token = crypto.randomBytes(32).toString("hex");
    const now = Date.now();
    for (const [id, entry] of sessions) if (entry.until <= now) sessions.delete(id);
    if (sessions.size >= 5000) sessions.delete(sessions.keys().next().value);
    sessions.set(token, { identity, version:row.updatedAt, until:now + 2*3600000 });
    return Object.assign({},result,{ token });
  }

  // Rebuild only when the database changes, including listing and binding changes.
  function snapshot() {
    const version = dbVersion();
    if (cache && version === cache.version) return cache;
    const db = readDb();
    const active = new Map();
    for (const row of db.miniBindings || []) if (linked(db,row)) active.set(row.key,row.updatedAt);
    const images = new Set();
    const products = db.products.filter(catalog.listed).map(p => {
      const files = productImageFiles(p);
      files.forEach(f => images.add(f));
      const cat = p.cat1 || "其他";
      const sub = p.cat2 && p.cat2 !== cat ? p.cat2 : "";
      const search = [p.name,p.code,p.brand,p.spec,cat,sub,p.aliases].join(" ").toLowerCase();
      const price = Number(p.price);
      const valid = Number.isFinite(price) && price > 0;
      return { search, sale:valid ? price : null, retail:valid ? catalog.retail(price,db) : null,
        description:p.miniDescription || "", images:files.map(f => "/api/mini/images/"+f),
        info:{ id:String(p.id), code:p.code || "", name:p.name || "未命名商品", brand:p.brand || "",
          cat, sub, spec:p.spec || "", unit:p.unit || "件" } };
    });
    cache = { version, active, images, products };
    return cache;
  }

  function handle(req,res,url) {
    if (req.method !== "GET") return sendError(res,405,"请求方式错误");
    const { products, active, images } = snapshot();
    if (url.pathname.startsWith("/api/mini/images/")) {
      const file = url.pathname.slice("/api/mini/images/".length);
      if (!images.has(file)) return sendError(res,404,"商品图片不存在");
      return serveImage(res,file);
    }
    const token = req.headers["x-mini-token"];
    const session = sessions.get(token);
    const member = Boolean(session && session.until > Date.now() && active.has(session.identity)
      && active.get(session.identity) === session.version);
    const params = url.searchParams;
    const detail = params.has("id");
    function display(p) {
      return Object.assign({},p.info,{ price:member ? p.sale : p.retail,
        images:detail ? p.images : p.images.slice(0,1) },detail ? { description:p.description } : {});
    }
    if (detail) {
      const p = products.find(item => item.info.id === params.get("id"));
      if (!p) return sendError(res,404,"商品已下架或不存在");
      return sendJson(res,200,{ member, item:display(p) });
    }
    const terms = (params.get("q") || "").slice(0,60).trim().toLowerCase().split(/\s+/);
    const cat = params.get("cat"), sub = params.get("sub");
    const categories = new Set(), subs = new Set();
    const matches = products.filter(p => {
      if (!terms.every(term => p.search.includes(term))) return false;
      categories.add(p.info.cat);
      if (cat && cat !== p.info.cat) return false;
      if (cat && p.info.sub) subs.add(p.info.sub);
      return !sub || sub === p.info.sub;
    });
    const offset = Math.max(0,parseInt(params.get("offset"),10)||0);
    return sendJson(res,200,{ member, categories:Array.from(categories), subs:Array.from(subs),
      total:matches.length, items:matches.slice(offset,offset+24).map(display) });
  }
  return { login, handle };
};
