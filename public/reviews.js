"use strict";
let reviewData = null;
let reviewTab = "pending";
let reviewQuery = "";
const reviewLabels = { pending:"待审核", approved:"已绑定", rejected:"已退回", revoked:"已解除" };

function clearReviews() {
  reviewData = null;
  reviewTab = "pending";
  reviewQuery = "";
}

async function fetchReviews(input) {
  const session = state.user;
  if (!isAdmin()) return;
  const res = await latestApiFetch(input ? "review-save" : "review-list", "/api/mini/reviews", input ? {
    method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(input)
  } : {});
  if (!res || state.user !== session) return;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "加载审核记录失败");
  reviewData = data;
  if (state.route === "reviews") render();
}

function ownerOptions() {
  return reviewData.owners.map(u => `<option value="${html(u.id)}" ${u.id === reviewData.ownerId ? "selected" : ""}>${html(u.name)}</option>`).join("");
}

function reviewCards() {
  const list = reviewData.items.filter(b => b.status === reviewTab &&
    [b.name,b.phone,b.customerName,b.ownerName].join(" ").includes(reviewQuery.trim()));
  if (!list.length) return '<div class="review-empty">暂无符合条件的申请</div>';
  return list.map(b => {
    const pending = b.status === "pending";
    let fields = "";
    if (pending && !b.conflict) {
      fields = b.candidates.length ? `<label>关联同号客户（保留原归属）
        <select class="select" name="customerId" required><option value="">选择已核实的客户</option>
        ${b.candidates.map(c => `<option value="${html(c.id)}">${html(c.name)} · ${html(c.ownerName || "待分配")} · ${html(String(c.id).slice(-6))}</option>`).join("")}</select></label>`
        : `<label>新建客户名称<input class="input" name="customerName" maxlength="60" value="${html(b.name)}" required /></label>
           <label>所属销售<select class="select" name="ownerId" required>${ownerOptions()}</select></label>`;
    }
    return `<form class="card review-card" onsubmit="event.preventDefault();reviewAction(this,'approve',${jsArg(b.id)})">
      <div><strong>${html(b.customerName || b.name)}</strong>　${html(b.phone)}
      <p class="hint">${html(b.reason)} · ${html(new Date(b.updatedAt).toLocaleString("zh-CN"))}</p>
      <p>${pending ? "接收人" : "负责人"}　${html(b.ownerName || "待设置")}</p>
      ${b.conflict ? '<b>该号码已绑定其他微信，请先核实原绑定。</b>' : ""}</div>
      <div class="review-fields">${fields}</div><div class="review-actions">
      ${pending ? `<button type="button" class="btn" onclick="reviewAction(this.form,'reject',${jsArg(b.id)})">退回</button>
        ${b.conflict ? "" : '<button class="btn primary">通过并绑定</button>'}` : ""}
      ${b.status === "approved" ? `<button class="btn" type="button" onclick="reviewAction(this.form,'revoke',${jsArg(b.id)})">解除绑定</button>` : ""}
      </div></form>`;
  }).join("");
}

function renderReviews() {
  if (!isAdmin()) return "";
  if (!reviewData) return '<div class="hint">正在加载申请…</div>';
  return `<div class="reviews">
    <form class="review-settings" onsubmit="event.preventDefault();reviewAction(this,'default')">
      <label>默认负责人 <select class="select" name="ownerId" required>${ownerOptions()}</select></label>
      <button class="btn">保存设置</button>
      <button type="button" class="btn" onclick="loadRouteData('reviews')">刷新申请</button>
    </form>
    <p class="hint">新客户由默认负责人接收。老客户优先跟随档案所属销售，销售停用时转给默认负责人。</p>
    ${reviewData.configured ? "" : '<p class="review-notice">尚未配置微信登录，暂时无法接收小程序申请。可以先设置默认负责人。</p>'}
    <div class="review-tabs">${Object.keys(reviewLabels).map(k => `<button class="btn ${reviewTab === k ? "primary" : ""}" onclick="reviewTab='${k}';render()">${reviewLabels[k]} ${reviewData.items.filter(b => b.status === k).length}</button>`).join("")}</div>
    <input class="input" placeholder="搜索客户、电话或负责人" value="${html(reviewQuery)}" oninput="reviewQuery=this.value;document.getElementById('reviewCards').innerHTML=reviewCards()" />
    <div id="reviewCards">${reviewCards()}</div></div>`;
}

async function reviewAction(form, action, id) {
  if (form.dataset.saving) return;
  const row = reviewData.items.find(b => b.id === id);
  const messages = { default:"保存默认负责人", reject:"退回此申请", revoke:"解除微信绑定（保留客户与订单）", approve:"已核实客户身份，确认通过并绑定" };
  if (!confirm(messages[action] + "？")) return;
  const fields = form.elements;
  form.dataset.saving = "1";
  try {
    await fetchReviews({ action, id, updatedAt:row && row.updatedAt, ownerId:fields.ownerId && fields.ownerId.value,
      customerId:fields.customerId && fields.customerId.value, name:fields.customerName && fields.customerName.value });
    showToast("操作已保存");
  } catch (error) { alert(error.message); }
  finally { delete form.dataset.saving; }
}
