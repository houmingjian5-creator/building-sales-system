"use strict";

const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const alerts = [];
const context = vm.createContext({
  console: console, URLSearchParams: URLSearchParams, setTimeout: function () {},
  alert: function (message) { alerts.push(message); }, render: function () {},
  html: function (value) { return String(value == null ? "" : value); },
  document: { querySelectorAll: function () { return []; }, getElementById: function () { return null; } },
  state: { user: { id: "a" }, route: "leads", leadsCapability: { enabled: false } }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "public", "leads.js"), "utf8"), context);

function selectedWechatOption(expression) {
  const options = vm.runInContext(expression, context);
  const selected = Array.from(options.matchAll(/<option value="([^"]*)" selected>/g), match => match[1]);
  assert.strictEqual(selected.length, 1, "exactly one WeChat option must be selected");
  return selected[0];
}
assert.strictEqual(selectedWechatOption("leadWechatOptions(undefined,true)"), "", "an untouched search must include all WeChat statuses");
assert.strictEqual(selectedWechatOption("leadWechatOptions('',true)"), "", "searching again must not silently switch all statuses to unknown");
assert.strictEqual(selectedWechatOption("leadWechatOptions('unknown',true)"), "unknown", "explicit unknown filter remains available");
assert.strictEqual(selectedWechatOption("leadWechatOptions('approved',true)"), "approved");
assert.strictEqual(selectedWechatOption("leadWechatOptions(undefined,false)"), "unknown", "an unset resource editor still displays unknown");

vm.runInContext("leadsState.selected=[]; leadSelect('a',true); leadSelect('b',true); leadSelect('a',false)", context);
assert.deepStrictEqual(Array.from(vm.runInContext("leadsState.selected", context)), ["b"]);

vm.runInContext("leadsState.selected=['old']; leadSelectPage({checked:true,dataset:{leadPageIds:'p1,p2'}})", context);
assert.deepStrictEqual(Array.from(vm.runInContext("leadsState.selected", context)), ["old", "p1", "p2"]);
vm.runInContext("leadSelectPage({checked:false,dataset:{leadPageIds:'p1,p2'}})", context);
assert.deepStrictEqual(Array.from(vm.runInContext("leadsState.selected", context)), ["old"], "unselect page keeps selections from other pages");

vm.runInContext("leadsState.selected=Array.from({length:90},(_,i)=>'x'+i)", context);
vm.runInContext("leadSelectPage({checked:true,dataset:{leadPageIds:Array.from({length:20},(_,i)=>'p'+i).join(',')}})", context);
assert.strictEqual(vm.runInContext("leadsState.selected.length", context), 90, "over-limit page select changes nothing");
assert(alerts.some(function (message) { return message.indexOf("超过100条") >= 0; }));

vm.runInContext("leadsState.selected=['cross-page']; leadPage(1)", context);
assert.deepStrictEqual(Array.from(vm.runInContext("leadsState.selected", context)), ["cross-page"], "ordinary paging preserves selection");
vm.runInContext("leadTaskPage('priority',1)", context);
assert.deepStrictEqual(Array.from(vm.runInContext("leadsState.selected", context)), ["cross-page"], "task group paging preserves selection");
vm.runInContext("jumpInput={value:'7'}; document.getElementById=id=>jumpInput; leadsState.page=1; leadPageJump(12)", context);
assert.strictEqual(vm.runInContext("leadsState.page", context), 7, "ordinary page jump accepts an arbitrary valid page");
vm.runInContext("jumpInput.value='3'; leadsState.taskPages.priority=1; leadTaskPageJump('priority',5)", context);
assert.strictEqual(vm.runInContext("leadsState.taskPages.priority", context), 3, "task tier page jump updates that tier only");
vm.runInContext("jumpInput.value='9'; leadsState.taskPages.priority=3; leadTaskPageJump('priority',5)", context);
assert.strictEqual(vm.runInContext("leadsState.taskPages.priority", context), 3, "out-of-range page jump changes nothing");
assert(alerts.some(function (message) { return message.indexOf("1至5") >= 0; }));
vm.runInContext("pageBox={dataset:{leadPageIds:'p1,p2'},checked:false,indeterminate:false}; rowBox={dataset:{leadId:'p1'},checked:false}; document.querySelectorAll=s=>s==='[data-lead-page-select]'?[pageBox]:s==='[data-lead-id]'?[rowBox]:[]; leadsState.selected=['p1']; leadSyncSelectionControls()", context);
assert.strictEqual(vm.runInContext("pageBox.indeterminate", context), true, "partially selected page has an indeterminate checkbox");
assert.strictEqual(vm.runInContext("rowBox.checked", context), true);
vm.runInContext("leadsState.selected=['kept']; leadSort('count_desc')", context);
assert.strictEqual(vm.runInContext("leadsState.selected.length", context), 0, "sort changes clear selection");
vm.runInContext("leadsState.selected=['kept']; leadOwnerFilter('b')", context);
assert.strictEqual(vm.runInContext("leadsState.selected.length", context), 0, "owner filter changes clear selection");
vm.runInContext("leadTab('mine')", context);
assert.strictEqual(vm.runInContext("leadsState.selected.length", context), 0, "tab changes clear selection");
vm.runInContext("leadsState.filters={sort:'count_desc',tag:'工人'}; leadTab('public'); leadsState.filters={sort:'sea_asc',followed:'yes'}; leadTab('mine')", context);
assert.strictEqual(vm.runInContext("leadsState.filters.sort", context), "count_desc", "returning to a lead tab restores its session filters");
assert.strictEqual(vm.runInContext("leadsState.filters.tag", context), "工人");
const mineList = vm.runInContext("renderLeadMineList([{id:'mine-1',name:'王师傅',phone:'13800000001',tags:'工人',wechatStatus:'agreed_pending',lastFollowupAt:'2026-09-14T00:00:00Z',lastFollowupContent:'确认明天下午送样',followupCount:3,createdAt:'2026-09-01T00:00:00Z'}])", context);
assert(mineList.includes("lead-list-mine") && mineList.includes("确认明天下午送样") && mineList.includes("3 次") && mineList.includes("同意但未通过") && mineList.includes("leadWechatStatusSave"));
const taskList = vm.runInContext("renderLeadTaskList([{id:'task-1',name:'陈经理',phone:'13900000001',reason:'最近有效订单距今26天，订单后尚未跟进',reasonShort:'订单后26天未跟进',tags:'装修公司负责人/工长',orderAmount:12860,orderCount:3,lastOrderAt:'2026/8/19',lastFollowupAt:null,lastFollowupContent:'',followupCount:0}],'priority')", context);
assert(taskList.includes("lead-list-tasks") && taskList.includes("订单后26天未跟进") && taskList.includes("¥12,860.00") && taskList.includes("暂无跟进内容"));
const jumpUi = vm.runInContext("renderLeadPageJump('lead-page-jump',2,51,20,'leadPageJump')", context);
assert(jumpUi.includes('max="3"') && jumpUi.includes("跳转"));

context.isAdmin = () => false;
const publicCard = vm.runInContext("leadsState.tab='public'; leadsState.selected=['card-1']; renderLeadResourceCard({id:'card-1',name:'王师傅',phone:'138****0001',tags:'工人',region:'旧地区',nextFollowupAt:'2026-12-20T00:00:00Z',lastFollowupByName:'销售甲',lastFollowupAt:'2026-12-10T02:30:00Z',myWechatApproved:true})", context);
assert(publicCard.includes("标签：工人") && publicCard.includes("上次跟进人：销售甲") && publicCard.includes("上次跟进时间：2026-12-10 10:30"));
assert(!publicCard.includes("旧地区") && !publicCard.includes("下次跟进："));
assert(publicCard.includes('for="lead-card-choice-card-1"') && publicCard.includes('id="lead-card-choice-card-1"') && publicCard.includes('<span>王师傅</span>'), "clicking the name must activate the associated native checkbox");
assert(publicCard.includes('checked') && publicCard.includes('我已加微信'), "card refresh preserves selection and personal WeChat badge");
const allCard = vm.runInContext("leadsState.tab='all'; renderLeadResourceCard({id:'card-2',name:'未跟进客户',phone:'139****0002'})", context);
assert(allCard.includes("上次跟进人：暂无") && allCard.includes("上次跟进时间：未跟进"), "all resources use the same card fields with clear empty values");
const resultList = vm.runInContext("renderLeadMineList([{id:'latest',name:'客户',phone:'13800000000',lastFollowupResult:'no_answer',lastFollowupContent:'下午再联系',createdAt:'2026-12-10T00:00:00Z'}])", context);
assert(resultList.indexOf('<span>跟进结果</span>') < resultList.indexOf('<span>最近跟进内容</span>'));
assert(resultList.includes('lead-result-no_answer') && resultList.includes("下午再联系"));
assert(!resultList.includes("录入时间"), "private list no longer includes creation time");
const resultPicker = vm.runInContext("renderLeadResultFilter('connected,no_answer')", context);
assert.strictEqual((resultPicker.match(/ checked/g) || []).length, 2, "result filter restores multiple selected values");
assert(resultPicker.includes("拒绝联系") && resultPicker.includes("清空") && resultPicker.includes("确定"));
assert(vm.runInContext("leadResultPill('')", context).includes("未跟进"), "an absent result is not an effective connection");
vm.runInContext(`
  resultBoxes=[{value:'connected',checked:true},{value:'no_answer',checked:true},{value:'busy',checked:false}];
  resultSummary={textContent:''};
  document.querySelectorAll=selector=>selector==='[data-lead-result-option]:checked'?resultBoxes.filter(el=>el.checked):selector==='[data-lead-result-option]'?resultBoxes:[];
  document.querySelector=()=>resultSummary;
  document.getElementById=id=>({value:id==='lead-filter-q'?'客户':''});
  leadsState.tab='mine'; leadsState.page=4;
  leadFilter();
`, context);
assert.strictEqual(vm.runInContext("leadsState.filters.followupResults", context), "connected,no_answer", "submit sends all selected result values");
assert.strictEqual(vm.runInContext("leadsState.page", context), 1);
vm.runInContext("leadClearResultFilter();leadFilter()", context);
assert.strictEqual(vm.runInContext("leadsState.filters.followupResults", context), "", "clearing result choices restores all results");
assert.strictEqual(vm.runInContext("resultSummary.textContent", context), "全部跟进结果（可多选）");

console.log("lead cross-page selection and 100-item limit tests passed");
