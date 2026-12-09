"use strict";
// Successful status changes already have an immutable audit actor/lead and a
// matching idempotent result. Read that pair rather than the shared resource
// status, which can subsequently be changed by a different salesperson.
module.exports = async function personalWechatStatuses(db, secrets, actorId) {
  const audits = await db.query("SELECT id,lead_id,request_id,created_at FROM lead_audit WHERE actor_id=? AND action='update_wechat_status' ORDER BY created_at,id", [actorId]);
  const keys = Array.from(new Set(audits.map(a => secrets.hash(actorId + ":" + a.request_id))));
  const results = new Map();
  for (let start = 0; start < keys.length; start += 200) {
    const batch = keys.slice(start, start + 200);
    const rows = await db.query("SELECT request_key,result_json FROM lead_requests WHERE request_key IN (" + batch.map(() => "?").join(",") + ")", batch);
    rows.forEach(row => {
      try {
        const result = typeof row.result_json === "string" ? JSON.parse(row.result_json) : row.result_json;
        if (result && result.ok && ["unknown", "rejected", "agreed_pending", "approved"].indexOf(result.wechatStatus) >= 0 && Number.isInteger(Number(result.version))) results.set(row.request_key, result);
      } catch (_) { /* Unverifiable history must not become an approval. */ }
    });
  }
  const latest = new Map();
  audits.forEach(audit => {
    const result = results.get(secrets.hash(actorId + ":" + audit.request_id));
    const old = latest.get(audit.lead_id);
    // Resource versions establish ordering even for changes within one second.
    if (result && (!old || Number(result.version) > Number(old.version))) latest.set(audit.lead_id, result);
  });
  return new Map(Array.from(latest, ([leadId, result]) => [leadId, result.wechatStatus]));
};
