"use strict";

// Phone-only views share the existing order, customer and AI draft models.
function phoneOrderMode() {
  return window.matchMedia && window.matchMedia("(max-width: 720px)").matches;
}

function phonePage(title, action, body, footer, back = "closeModal()", id = "") {
  return `<div class="phone-order" ${state.phoneSubmitting ? "inert" : ""} role="dialog" aria-modal="true" aria-label="${html(title)}">
    <div class="po-head"><button aria-label="返回" onclick="${back}">‹</button><strong>${html(title)}</strong><div>${action}</div></div>
    <div class="po-scroll" id="${id}">${body}</div>
    <div class="po-foot">${footer}</div>
  </div>`;
}

function phoneButton(text, action, style = "") {
  return `<button class="${style}" onclick="${action}">${text}</button>`;
}

function phoneCustomerSummary() {
  const c = byId(orderCustomerChoices(), state.selectedCustomerId);
  return `<button class="po-client" onclick="openPhoneCustomer()"><span>${c ? `<b>${html(c.name)}</b>　${html(state.orderPhone || c.phone || "")}<small>${html(state.orderAddress || "本单送货地址待选")}</small>` : "请选择客户与配送信息"}</span><b>${c ? "修改" : "选择"} ›</b></button>`;
}

function openPhoneCustomer() {
  state.modal = { type: "phoneCustomer" };
  state.createCustomerPickerOpen = !state.selectedCustomerId;
  state.createCustomerQuery = "";
  render();
  if (!state.selectedCustomerId) document.getElementById("createCustomerSearch").focus();
}

async function searchPhoneCustomers(input) {
  if (!input.isConnected) return;
  const q = input.value.trim();
  const salesUserId = state.salesUserId;
  try {
    const response = await latestApiFetch("phone-customer-search", "/api/customers" + queryString({ q, salesUserId, page:1, pageSize:30 }));
    if (!response || !response.ok) return;
    const data = await response.json();
    if (!input.isConnected || input.value.trim() !== q || salesUserId !== state.salesUserId) return;
    mergeCustomerCache(data.items);
    refreshCreateCustomerResults();
  } catch (_) {
    if (input.isConnected) showToast("在线搜索失败，暂时只显示已加载客户");
  }
}

function phoneCustomerPage() {
  const c = byId(orderCustomerChoices(), state.selectedCustomerId);
  const addresses = c ? Array.from(new Set([c.address, ...customerOrderAddresses(c.id)].filter(Boolean))) : [];
  const owner = canChooseSalesperson() ? `<label>代下单销售人员<select onchange="setOrderSalesperson(this.value)">${activeSalesUsers().map(u => `<option value="${html(u.id)}" ${state.salesUserId === u.id ? "selected" : ""}>${html(u.name)}</option>`).join("")}</select></label>` : "";
  const choices = addresses.map(value => `<button class="po-address ${state.orderAddress === value ? "chosen" : ""}" data-value="${html(value)}" onclick="state.orderAddress=this.dataset.value;state.createCustomerPickerOpen=false;render()"><span>${html(value)}<small>${c.address === value ? "客户资料地址" : "历史送货地址"}</small></span></button>`);
  const search = `<div class="po-box">${owner}<input id="createCustomerSearch" value="${html(state.createCustomerPickerOpen ? state.createCustomerQuery : "")}" placeholder="搜索客户姓名或电话" autocomplete="off" onfocus="openCreateCustomerPicker()" oninput="updateCreateCustomerSearch(this)" oncompositionstart="this.dataset.composing='true'" oncompositionend="this.dataset.composing='false';updateCreateCustomerSearch(this)" />
    <div id="createCustomerResults" class="${state.createCustomerPickerOpen ? "" : "hidden"}">${renderCreateCustomerResults()}</div></div>`;
  const form = c ? `<div class="po-box"><div class="po-between"><b>${html(c.name)}</b>${phoneButton("换客户", "document.getElementById('createCustomerSearch').focus()")}</div>
    <div class="po-between">送货地址${phoneButton("＋ 新地址", "document.getElementById('orderAddressInput').select()")}</div>
    ${choices.slice(0,2).join("")}${choices.length > 2 ? `<details><summary>更多历史地址</summary>${choices.slice(2).join("")}</details>` : ""}
    <input id="orderAddressInput" aria-label="本单送货地址" placeholder="输入新地址（可留空）" value="${html(state.orderAddress)}" oninput="updateOrderDraftField('address',this.value);document.querySelectorAll('.po-address').forEach(b=>b.classList.toggle('chosen',b.dataset.value===this.value))"></div>
    <div class="po-box"><label>收货人手机号<input type="tel" value="${html(state.orderPhone)}" oninput="updateOrderDraftField('phone',this.value)"></label>
    <label>配送备注<textarea rows="2" placeholder="配送说明、客户要求等" oninput="updateOrderDraftField('remark',this.value)">${html(state.orderRemark)}</textarea></label></div>` : "";
  return phonePage("客户与配送", phoneButton("新增客户", "openModal('customer')"), search + form,
    phoneButton(c ? "确认客户与配送信息" : "选择客户", c ? "closeModal()" : "document.getElementById('createCustomerSearch').focus()", "po-primary"));
}

function phoneTotal(text, price) {
  return `<span><small>${text}</small><strong>${money(price)}</strong></span>`;
}

function phonePhoto(item) {
  return item && item.imageUrl ? `<img class="po-photo" src="${html(item.imageUrl)}" loading="lazy" alt="">` : "";
}

function phoneCart() {
  const isReturn = state.orderType === "return";
  const summary = phoneTotal(`${state.cart.length} 种商品 · ${mobileCartItemCount()} 件`, cartTotal());
  const title = isReturn ? "核对退货" : "核对订单";
  if (!state.mobileCartOpen) return `<div class="po-foot po-bar"><button class="mobile-cart-summary" onclick="toggleMobileCart()">${summary}</button>${phoneButton(title + "　›", "toggleMobileCart()", "po-primary mobile-cart-open")}</div>`;
  const edit = state.phoneCartEdit;
  const rows = edit ? state.cart.map(cartLine).join("") : state.cart.map(item => {
    const d = cartItemDisplay(item);
    const price = signedOrderPrice(d.product || d, item.price);
    return `<div class="po-line">${phonePhoto(d.product)}<span>${html(d.name)}<small>${html(d.spec)}　${money(price)} × ${Number(item.quantity)} ${html(d.unit)}</small>${!d.available ? "商品不可用，请编辑删除" : ""}</span><b>${money(price * item.quantity)}</b></div>`;
  }).join("");
  const body = `<div class="po-box">${phoneCustomerSummary()}${state.orderRemark ? `<p>${html(state.orderRemark)}</p>` : ""}</div>
    <div class="po-box"><div class="po-between"><b>商品明细</b>${phoneButton(edit ? "完成编辑" : "编辑数量与单价 ›", "state.phoneCartEdit=!state.phoneCartEdit;render()")}</div>
    <div class="mobile-cart-lines">${rows || "还没有选择商品"}</div><div class="po-between"><small>共 ${state.cart.length} 种</small>${phoneButton("＋ 继续添加", "closeMobileCart()")}</div></div>
    <div class="po-box"><div class="po-between">${isReturn ? "退货单金额" : "订单金额"}<b>${money(cartTotal())}</b></div>${isReturn ? "<small>退货商品按负价，运费及搬运费按正价</small>" : "付款状态　未付款"}</div>`;
  const submit = state.phoneSubmitting ? phoneButton("提交中…", "", "po-primary") :
    !state.cart.length ? phoneButton("选择商品", "closeMobileCart()", "po-primary") :
    !state.selectedCustomerId ? phoneButton("选择客户", "openPhoneCustomer()", "po-primary") :
    phoneButton(isReturn ? "生成退货单" : "提交订单", "submitPhoneOrder()", "po-primary");
  return phonePage(isReturn ? title : "核对销售单", phoneButton("存清单", "savePhoneCart()"), body, summary + submit, "closeMobileCart()", "cartItemsScroller");
}

function savePhoneCart() {
  if (!persistCart(state.orderType, true)) return;
  showToast("商品清单已存到本机，配送信息仅本次保留");
}

async function submitPhoneOrder() {
  if (state.phoneSubmitting) return;
  state.phoneSubmitting = true;
  try {
    render();
    await saveOrder();
  } finally {
    state.phoneSubmitting = false;
    render();
  }
}

// One receipt per active AI session. A separately requested copy becomes an
// independent cart addition. Revisions replace only the current contribution.
function aiCartPlan(entries, previous, cart) {
  const next = new Map();
  entries.forEach(e => next.set(e.productId, (next.get(e.productId) || 0) + Number(e.quantity)));
  const ids = new Set([...next.keys(), ...previous.keys()]);
  return Array.from(ids, productId => {
    const line = cart.find(item => item.productId === productId);
    const before = line ? Number(line.quantity) : 0;
    const old = previous.get(productId);
    const quantity = next.get(productId) || 0;
    const retained = old ? Math.min(before, old.remaining) : 0;
    const after = old && old.quantity === quantity ? before : before - retained + quantity;
    return { productId, before, after, quantity, remaining: old && old.quantity === quantity ? retained : quantity };
  });
}

function limitAiContribution(productId, quantity) {
  if (!state.aiApplied || state.aiDraftOrderType !== state.orderType) return;
  const old = state.aiApplied.get(productId);
  if (old) old.remaining = Math.min(old.remaining, quantity);
}

function commitAiEntries(entries, extra) {
  if (state.aiLoading || !entries.length || state.aiDraftCustomerId !== state.selectedCustomerId ||
      state.aiDraftOrderType !== state.orderType) return false;
  if (state.aiSourceDirty) return alert("材料已修改，请先重新识别。");
  if (entries.some(e => {
    const product = byId(products, e.productId);
    return !product || !isProductActive(product);
  })) return alert("商品不可用，请重新选择。");
  const previous = state.aiApplied || new Map();
  const plan = aiCartPlan(entries, extra ? new Map() : previous, state.cart);
  const changes = plan.filter(row => row.before !== row.after);
  if (!extra && previous.size && !changes.length && !phoneOrderMode()) {
    alert("此清单已经填入，数量未重复添加。");
  }
  if (previous.size && changes.length) {
    const diff = changes.map(row => {
      const p = byId(products, row.productId) || cartItemForProduct(row.productId);
      return `${p.name} ${p.spec || ""}　${row.before} → ${row.after}${p.unit || ""}`;
    }).join("\n");
    if (!confirm((extra ? "确认再加一份？" : "确认更新购物车数量？") + "\n" + diff)) return false;
  }
  const applied = new Map();
  plan.forEach(row => {
    const line = cartItemForProduct(row.productId);
    if (!row.after) state.cart = state.cart.filter(item => item.productId !== row.productId);
    else if (line) line.quantity = row.after;
    else addDraftLine(row.productId, row.after);
    if (row.quantity) applied.set(row.productId, row);
  });
  state.aiApplied = applied;
  if (!extra && previous.size) state.aiLearnPairs = state.aiLearnPairs.filter(pair => !previous.has(pair.productId));
  entries.forEach(entry => rememberAiChoice(entry.rawName, entry.productId, entry.learnAlias));
  persistCart(state.orderType, true);
  return true;
}

function phoneAiSourceBody() {
  const g = state.aiGroups.find(group => group.id === state.aiActiveGroupId) || state.aiGroups[0];
  const c = byId(customers, state.selectedCustomerId);
  const tabs = state.aiGroups.length > 1 ? `<div class="po-tabs">${state.aiGroups.map((group, i) =>
    phoneButton(html(group.cat2 || group.cat1 || "分类 " + (i + 1)), `setAiActiveGroup(${jsArg(group.id)})`, g === group ? "chosen" : "")).join("")}</div>` : "";
  const body = `<div class="po-note">${html(c ? c.name + "　·　" + (state.orderAddress || "地址待选") : "未选客户，可在核对订单时选择")}</div>
    ${tabs}<div class="po-box"><div class="po-between"><b>材料清单</b>${phoneButton("粘贴", "pastePhoneMaterials()")}</div>
    <textarea id="phoneMaterials" rows="6" placeholder="粘贴微信文字，例如：热水管12根，弯头30个" oninput="updateAiGroupText(${jsArg(g.id)},this.value);clearPhoneError()">${html(g.content)}</textarea>
    <div class="po-between"><small>同一分类的材料一起填写</small>${phoneButton("清空", "clearPhoneMaterials()")}</div>
    <b>材料分类　<span class="po-muted">必选</span></b>
    <div class="po-tabs">${productPrimaryCategories().map(cat => phoneButton(html(cat), `setAiGroupCategory(${jsArg(g.id)},${jsArg(cat)})`, g.cat1 === cat ? "chosen" : "")).join("")}</div>
    <select aria-label="二级分类" onchange="setAiGroupSubcategory(${jsArg(g.id)},this.value)"><option value="">二级分类　不限</option>${productSubcategoriesFor(g.cat1).map(cat => `<option ${g.cat2 === cat ? "selected" : ""}>${html(cat)}</option>`).join("")}</select>
    ${state.aiError ? `<p role="alert">${html(state.aiError)}</p>` : ""}</div>
    <div class="po-box po-between">${phoneButton("＋ 添加其他分类的清单", "addAiGroup()")}${tabs ? phoneButton("移除本组", `if(confirm('移除本组材料？'))removeAiGroup(${jsArg(g.id)})`) : ""}</div>
    ${phoneButton("清空并关闭", "requestClearAiOrder()", "po-danger")}`;
  return body;
}

function phoneAiSource() {
  return phonePage("AI 开单", phoneButton("暂存", "minimizeAiOrderModal()"), phoneAiSourceBody(),
    phoneButton(state.aiDraft ? "重新识别" : "开始识别", "analyzeAiOrder()", "po-primary"),
    state.aiDraft && !state.aiSourceDirty ? "state.aiSourceEditorOpen=false;render()" : "minimizeAiOrderModal()");
}

async function pastePhoneMaterials() {
  const field = document.getElementById("phoneMaterials");
  try {
    const text = await navigator.clipboard.readText();
    if (!field.isConnected) return;
    field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
    field.dispatchEvent(new Event("input"));
  } catch (_) {
    field.focus();
    showToast("请长按输入框粘贴");
  }
}

function clearPhoneError() {
  const message = document.querySelector(".phone-order [role=alert]");
  if (message) message.remove();
}

function clearPhoneMaterials() {
  const field = document.getElementById("phoneMaterials");
  if (field.value && confirm("清空当前分类的文字？")) {
    field.value = "";
    field.dispatchEvent(new Event("input"));
  }
}

function phoneAiStatus(items) {
  const done = items.filter(i => i.status === "confirmed");
  const pending = items.length - done.length;
  const sum = done.reduce((total,i) => total + signedOrderPrice(i, i.price || 0) * Number(i.quantity), 0);
  return phoneTotal(`已确认小计 · ${done.length} 项`, sum) + (pending ?
    phoneButton(`处理下一项 (${pending})`, "nextPhoneIssue()", "po-primary") :
    phoneButton(state.aiApplied ? "核对修改" : "加入并核对订单", "applyAiDraft()", "po-primary"));
}

function phoneInlineQuantity(input) {
  updateAiDraftQuantity(input.dataset.key, input.value);
  setQuantityInputValidity(input);
  const items = aiDraftItems(state.aiDraft);
  document.querySelector(".phone-order .po-foot").innerHTML = phoneAiStatus(items);
  document.getElementById("poPending").textContent = items.filter(i => i.status !== "confirmed").length;
  input.closest(".po-box").querySelector(".po-label").textContent = isPositiveInteger(input.value) ? "已补数量" : "补数量";
}

function phoneAiReview(items) {
  const pending = items.filter(i => i.status !== "confirmed");
  const rows = items.map((i,index) => {
    const done = i.status === "confirmed";
    if (done && state.aiReviewFilter === "issues" && pending.length) return "";
    const key = jsArg(i.key);
    const chosen = i.selectedProductId || i.productId;
    const action = chosen ? "补数量" : i.aiType === "unmatched" ? "搜索商品" : "选型号";
    const title = html(i.rawName || i.name) + " " + (i.requestedQuantity ? html(aiRequestedQuantityText(i)) : "");
    const detail = done ? `<b>${money(signedOrderPrice(i,i.price || 0) * i.quantity)}</b>` :
      chosen ? `<input class="po-qty" data-key="${html(i.key)}" aria-label="补数量" type="number" min="1" inputmode="numeric" placeholder="输入数量" oninput="phoneInlineQuantity(this)">` :
      phoneButton(action + " ›", `editPhoneAi(${key})`, "po-soft");
    return `<div class="po-box"><div class="po-between"><b>${index + 1}　${title}</b><span class="po-label ${done ? "ok" : ""}">${done ? "已匹配" : action}</span></div>
      <div class="po-between">${phonePhoto(i)}<span>${html(aiNavMatchText(i))}<small>${html(i.spec || "")} ${done ? money(i.price) + " × " + Number(i.quantity) : ""} ${html(i.unit || "")}</small></span>${detail}</div>
      ${i.conversion || i.quantityError ? `<small>${html(aiConversionText(i))}</small>` : ""}
      <div class="po-between">${phoneButton("移除", `removePhoneAi(${key})`, "po-danger")}${chosen ? phoneButton("更换商品 / 数量 ›", `editPhoneAi(${key})`) : ""}</div></div>`;
  }).join("");
  const source = state.aiGroups.map(g => html(g.content)).join("<br>");
  const body = `<div class="po-box"><div class="po-between"><b>原始清单</b>${phoneButton("修改原文 ›", "state.aiSourceEditorOpen=true;render()")}</div><div class="po-source">${source}</div></div>
    ${state.aiProgress ? `<details><summary>识别详情${state.aiProgress.groups.some(g=>g.status==="fallback") ? " · 含本地匹配，请核对" : ""}</summary>${aiProgressHtml()}</details>` : ""}
    <div class="po-between po-filter"><b>共 ${items.length} 项　待处理 <span id="poPending">${pending.length}</span> 项</b>${phoneButton(state.aiReviewFilter === "issues" ? "显示全部" : "只看待处理", state.aiReviewFilter === "issues" ? "setAiReviewFilter('all')" : "setAiReviewFilter('issues')")}</div>
    ${rows}${phoneButton("清空并关闭","requestClearAiOrder()","po-danger")}`;
  return phonePage("核对识别结果", phoneButton("暂存","minimizeAiOrderModal()"), body, phoneAiStatus(items), "minimizeAiOrderModal()");
}


function removePhoneAi(key) {
  if (!confirm("从本次识别结果中移除这项商品？")) return;
  findAiDraftEntry(key).item.userDeleted = true;
  markAiDraftModified();
  render();
}

function nextPhoneIssue() {
  const next = aiDraftItems(state.aiDraft).find(i => i.status !== "confirmed");
  if (next) editPhoneAi(next.key);
  else render();
}

function editPhoneAi(key) {
  state.aiActiveResultKey = key;
  state.phoneBackup = { ...findAiDraftEntry(key).item };
  state.aiMobileEditorOpen = true;
  render();
}

function cancelPhoneAiEdit() {
  const entry = findAiDraftEntry(state.aiActiveResultKey);
  if (entry && state.phoneBackup) entry.list[entry.index] = state.phoneBackup;
  state.phoneBackup = null;
  state.aiMobileEditorOpen = false;
  render();
}

function confirmPhoneAiEdit() {
  const item = aiDraftItems(state.aiDraft).find(i => i.key === state.aiActiveResultKey);
  if (!item || item.status !== "confirmed") return alert("请选择商品并填写正整数数量");
  state.phoneBackup = null;
  state.aiMobileEditorOpen = false;
  nextPhoneIssue();
}

function stepPhoneQuantity(delta) {
  const input = document.getElementById("poEditQty");
  input.value = Math.max(1, Number(input.value) + delta);
  phoneEditQuantity(input);
}

function phoneEditQuantity(input) {
  const key = state.aiActiveResultKey;
  updateAiDraftQuantity(key, input.value);
  setQuantityInputValidity(input);
  const item = findAiDraftEntry(key).item;
  document.getElementById("poLineSum").textContent = money(signedOrderPrice(item,item.price) * (isPositiveInteger(input.value) ? Number(input.value) : 0));
  document.getElementById("poConversion").textContent = aiConversionText(item);
}

function phoneAiEditor(items, i) {
  const options = [i.selectedProductId || i.productId ? aiDraftProduct(i) : null, ...(i.candidates || []), ...(i.suggestions || [])]
    .filter(Boolean).filter((p,n,all) => all.findIndex(o => o.productId === p.productId) === n);
  const selected = i.selectedProductId || i.productId;
  const key = jsArg(i.key);
  const search = `<details class="po-box" ${options.length ? "" : "open"}><summary>搜索其他商品</summary>
    ${aiSearchScopeControls(i.key,i.rawName,i.cat1 || "",i.cat2 || "",i.orderIndex)}
    <input data-ai-manual-input="${html(i.key)}" placeholder="输入商品名称、规格、品牌" oninput="refreshAiManualSearch(${key},${jsArg(i.rawName)},${jsArg(i.orderIndex)})">
    <div data-ai-manual-results="${html(i.key)}"></div></details>`;
  const warnings = (i.parseWarnings || []).map(html).join("；");
  const body = `<div class="po-note">原文　${html(i.sourceText || i.rawName)}　${html(aiRequestedQuantityText(i))}<br>${html([i.brand,i.specText].filter(Boolean).join(" "))} ${warnings}</div>
    ${options.map(p=>aiCandidateOption(p,i.key,i.rawName,i.orderIndex,selected)).join("")}
    ${search}
    ${selected ? `<div class="po-box"><div class="po-between">开单数量<span class="po-edit-box">${phoneButton("−","stepPhoneQuantity(-1)")}<input id="poEditQty" aria-label="开单数量" class="po-qty" type="number" min="1" inputmode="numeric" value="${html(i.quantity || "")}" oninput="phoneEditQuantity(this)">${phoneButton("＋","stepPhoneQuantity(1)")}</span>${html(i.unit)}</div>
    <small id="poConversion">${html(aiConversionText(i))}</small>
    <div class="po-between">单价 ${money(i.price)}<b id="poLineSum">${money(signedOrderPrice(i,i.price) * Number(i.quantity || 0))}</b></div>
    ${renderAiAliasConsent(i.key,i.rawName,selected)}</div>` : ""}`;
  const next = items.find(x=> x.key !== i.key && x.status !== "confirmed");
  return phonePage("选择商品型号", `${items.indexOf(i)+1} / ${items.length} 项`,
    body + (next ? `<div class="po-note">下一项　${html(next.rawName || next.name)}</div>` : ""),
    phoneButton(next ? "确认并处理下一项 ›" : "确认并返回核对", "confirmPhoneAiEdit()", "po-primary"), "cancelPhoneAiEdit()");
}

function phoneAiModal() {
  if (state.aiCloseConfirmOpen) {
    return phonePage("清空 AI 内容？", "", `<div class="po-box">原始文字、识别进度与人工调整将被清空，已加入购物车的商品会保留。</div>`,
      phoneButton("继续保留", "cancelClearAiOrder()") + phoneButton("清空并关闭","clearAiOrderSession()","po-danger"), "cancelClearAiOrder()");
  }
  if (state.aiLoading) return phonePage("正在识别", phoneButton("暂存", "minimizeAiOrderModal()"), aiProgressHtml(), phoneButton("停止并清空","requestClearAiOrder()","po-danger"), "minimizeAiOrderModal()");
  const items = state.aiDraft ? aiDraftItems(state.aiDraft) : [];
  if (!items.length && state.aiDraft && !state.aiError && !state.aiSourceDirty) state.aiError = "没有可加入的商品，请调整清单后重新识别";
  if (!items.length || state.aiSourceEditorOpen || state.aiSourceDirty) return phoneAiSource();
  if (state.aiApplied && !state.phoneRevising) {
    const rows = Array.from(state.aiApplied.values()).map(row => {
      const p = byId(products,row.productId) || cartItemForProduct(row.productId) || {};
      return `<div class="po-line">${html(p.name || "商品")} ${html(p.spec)}<b>${row.quantity} ${html(p.unit)}</b></div>`;
    }).join("");
    const body = `<div class="po-done">✓ 这份清单已加入订单<small>再次打开不会重复添加</small></div>
      <div class="po-box"><b>上次填入</b>${rows}<small>如已手动调整，以购物车为准</small></div>
      <div class="po-box">${phoneButton("修改已填入的清单 ›","state.phoneRevising=true;render()")}<hr>
      ${phoneButton("再加一份 ›","applyAiDraft(true)")}</div>${phoneButton("清空并关闭","requestClearAiOrder()","po-danger")}`;
    return phonePage("AI 开单", phoneButton("关闭","minimizeAiOrderModal()"), body,
      phoneButton("去核对订单","openPhoneReview()", "po-primary"), "minimizeAiOrderModal()");
  }
  const active = items.find(i => i.key === state.aiActiveResultKey);
  return active && state.aiMobileEditorOpen ? phoneAiEditor(items, active) : phoneAiReview(items);
}

function openPhoneReview() {
  state.modal = null;
  state.phoneCartEdit = false;
  state.mobileCartOpen = true;
  render();
}

const orderViewport = window.matchMedia("(max-width: 720px)");
orderViewport.addListener(() => {
  if (!state.user || !["create","returns"].includes(state.route)) return;
  if (state.modal && state.modal.type === "phoneCustomer") state.modal = null;
  if (state.phoneBackup) cancelPhoneAiEdit();
  else render();
});
