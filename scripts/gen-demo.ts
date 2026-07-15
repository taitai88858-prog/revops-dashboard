import fs from "fs";
import path from "path";
import {
  parseArrTab,
  parseAeAttainmentTab,
  parsePipelineTab,
  parsePipelineWowTab,
} from "../src/lib/parse";
import {
  parseQuery1,
  parseQuery2,
  computeWinRates,
  computeAgingBuckets,
  rankOpenDeals,
  buildTrendEvents,
  computeForecast,
  computeWinRateAndCycle,
  computeAcvDistribution,
} from "../src/lib/deals";

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "../../raw-rows.json"), "utf-8"));

const arr = parseArrTab(raw["ARR & recurring revenue"]);
const aeAttainment = parseAeAttainmentTab(raw["AE attainment"]);
const pipeline = parsePipelineTab(raw["Pipeline"]);
const pipelineWow = parsePipelineWowTab(raw["Pipeline - WoW"]);
const openDeals = parseQuery1(raw["Query 1"]);
const closedDeals = parseQuery2(raw["Query 2"]);

const winRates = computeWinRates(closedDeals);
const dealHealth = computeAgingBuckets(openDeals);
const rankedDeals = rankOpenDeals(openDeals);
const trendEvents = buildTrendEvents(openDeals, closedDeals);
const forecast = computeForecast(openDeals, winRates.rates);
const winRateYtd = computeWinRateAndCycle(closedDeals, new Date().getUTCFullYear());
const acv = computeAcvDistribution(closedDeals);

const now = new Date();
const byOwner: Record<string, { openCount: number; openArr: number; staleCount: number; staleArr: number }> = {};
for (const d of openDeals) {
  if (!byOwner[d.owner]) byOwner[d.owner] = { openCount: 0, openArr: 0, staleCount: 0, staleArr: 0 };
  byOwner[d.owner].openCount += 1;
  byOwner[d.owner].openArr += d.arr;
  const ref = d.lastStageChangeDate ?? d.createdDate;
  const days = ref ? Math.floor((now.getTime() - ref.getTime()) / 86400000) : 0;
  if (days > 60) {
    byOwner[d.owner].staleCount += 1;
    byOwner[d.owner].staleArr += d.arr;
  }
}

let payload: any = {
  updatedAt: new Date().toISOString(),
  demo: true,
  arr,
  aeAttainment,
  pipeline,
  pipelineWow,
  dealHealth,
  rankedDeals,
  trendEvents,
  forecast,
  winRates: { derived: winRates.derived, n: winRates.n, overall: winRates.overall },
  winRateYtd,
  acv,
  whoDoesWhat: byOwner,
};

// ---------- ANONYMIZATION ----------
const SCALE = 0.87;

const nameMap: Record<string, string> = {};
const demoNames = [
  "Alex Carter", "Riley Morgan", "Jordan Blake", "Sam Whitfield", "Casey Nguyen",
  "Drew Ellison", "Taylor Reed", "Quinn Harper", "Avery Stone", "Jamie Lowell",
  "Morgan Vale", "Rowan Pierce", "Skyler Nash", "Emerson Cole", "Parker Lane",
];
let nameIdx = 0;
function anonName(real: string): string {
  if (!real || real === "Unassigned" || real === "TOTAL") return real;
  if (!nameMap[real]) {
    nameMap[real] = demoNames[nameIdx % demoNames.length] + (nameIdx >= demoNames.length ? ` ${Math.floor(nameIdx / demoNames.length) + 1}` : "");
    nameIdx++;
  }
  return nameMap[real];
}

const FIRST = ["Northwind", "Bluefin", "Copperleaf", "Summit", "Harborline", "Redwood", "Lighthouse", "Ironwood", "Golden Gate", "Silverbrook", "Stonebridge", "Maple & Main", "Driftwood", "Lantern", "Wildflower"];
const SECOND = ["Bistro", "Hospitality Group", "Kitchens", "Coffee Co", "Eatery", "Restaurant Group", "Diner Collective", "Grill", "Foods", "Provisions", "Tavern Group", "Bakehouse"];
let dealIdx = 0;
const dealNameMap: Record<string, string> = {};
function anonDeal(real: string): string {
  if (!dealNameMap[real]) {
    const f = FIRST[dealIdx % FIRST.length];
    const s = SECOND[Math.floor(dealIdx / FIRST.length) % SECOND.length];
    dealNameMap[real] = `${f} ${s} #${100 + dealIdx}`;
    dealIdx++;
  }
  return dealNameMap[real];
}

const money = (n: number) => Math.round(n * SCALE);

// arr points
for (const list of [payload.arr.monthly, payload.arr.weekly]) {
  for (const p of list) {
    p.newARR = money(p.newARR);
    p.newBusiness = money(p.newBusiness);
    p.expansion = money(p.expansion);
    p.renewals = money(p.renewals);
    p.activeARR = money(p.activeARR);
    p.churnedARR = money(p.churnedARR);
  }
}
// ae attainment
for (const r of payload.aeAttainment.reps) {
  r.name = anonName(r.name);
  r.quota = money(r.quota);
  r.actual = money(r.actual);
}
for (const m of payload.aeAttainment.monthlyTeamActual) m.actual = money(m.actual);
// pipeline sections
for (const rows of Object.values(payload.pipeline.metricSections) as any[]) {
  for (const row of rows) {
    if (row.kind === "currency") row.value = money(row.value);
  }
}
for (const rows of Object.values(payload.pipeline.breakdownSections) as any[]) {
  for (const row of rows) row.arr = money(row.arr);
}
for (const row of payload.pipeline.stageWeights) {
  row.arr = money(row.arr);
  row.weighted = money(row.weighted);
}
for (const row of payload.pipeline.aeBreakdown) {
  row.name = anonName(row.name);
  if (row.quota != null) row.quota = money(row.quota);
  row.actual = money(row.actual);
}
payload.pipeline.filterRep = anonName(payload.pipeline.filterRep);
// pipelineWow
payload.pipelineWow.filterRep = anonName(payload.pipelineWow.filterRep);
for (const w of payload.pipelineWow.weeks) {
  if (w.metric.includes("($)")) {
    w.values = w.values.map((v: number | null) => (v == null ? null : money(v)));
  }
}
for (const key of ["newOppsMom", "newArrMom"]) {
  const table = payload.pipelineWow[key];
  const newReps: Record<string, number[]> = {};
  for (const [name, vals] of Object.entries(table.reps) as [string, number[]][]) {
    newReps[anonName(name)] = key === "newArrMom" ? vals.map(money) : vals;
  }
  table.reps = newReps;
}
// deal health, ranked deals, trend events
for (const b of payload.dealHealth) b.arr = money(b.arr);
for (const d of payload.rankedDeals) {
  d.name = anonDeal(d.name);
  d.owner = anonName(d.owner);
  d.arr = money(d.arr);
}
for (const e of payload.trendEvents) {
  e.owner = anonName(e.owner);
  e.arr = money(e.arr);
}
// forecast
payload.forecast.rawTotal = money(payload.forecast.rawTotal);
payload.forecast.weightedTotal = money(payload.forecast.weightedTotal);
for (const v of Object.values(payload.forecast.byStage) as any[]) {
  v.raw = money(v.raw);
  v.weighted = money(v.weighted);
}
// acv
payload.acv.avg = money(payload.acv.avg);
payload.acv.median = money(payload.acv.median);
for (const b of payload.acv.buckets) b.arr = money(b.arr);
// whoDoesWhat
const newOwners: Record<string, any> = {};
for (const [name, v] of Object.entries(payload.whoDoesWhat) as [string, any][]) {
  newOwners[anonName(name)] = { ...v, openArr: money(v.openArr), staleArr: money(v.staleArr) };
}
payload.whoDoesWhat = newOwners;

fs.mkdirSync(path.join(__dirname, "../src/data"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "../src/data/demo-snapshot.json"), JSON.stringify(payload));
console.log("snapshot written:", Object.keys(payload).join(", "));
console.log("names mapped:", Object.keys(nameMap).length, "deals renamed:", dealIdx);
