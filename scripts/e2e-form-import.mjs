// Headless E2E for the form-response import and per-quarter constraints (אילוצים לרבעון).
// Creates "e2e-f*" workers (archived at the end) and quarter 2100-Q1. Run it against a TEST database, not production.
// Usage: BASE_URL=http://localhost:3000 ADMIN_PASSWORD=... node scripts/e2e-form-import.mjs
import { chromium } from "playwright";
const B = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.ADMIN_PASSWORD ?? "admin123";
const Q = "2100-Q1";
const browser = await chromium.launch();
const results = [];
const check = (name, ok, extra = "") => {
  results.push(!!ok);
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra);
};
const seen = (loc) => loc.first().waitFor({ timeout: 5000 }).then(() => true, () => false);

async function open(viewport) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript((q) => localStorage.setItem("selectedQuarter", q), Q);
  const ok = (await ctx.request.post(B + "/api/auth", { data: { worker_id: "admin", password: PASSWORD } })).ok();
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errs = [];
  page.on("pageerror", (e) => errs.push(e.message));
  return { ctx, page, errs, ok };
}

// twice: answered twice · opposite: wants to avoid a day the admin noted they like · manual: date also added by hand
const NAME = { twice: "e2e טופס כפול", opposite: "e2e טופס הפוך", manual: "e2e טופס ידני" };
const STANDING = { twice: null, opposite: "מעדיף לעבוד בימי ראשון, שני", manual: null };
const id = (k) => `e2e-f-${k}`;
const CSV = [
  "חותמת זמן,שם,ענף,אילוצים",
  `01/12/2099,${NAME.twice},א,"לא יכול 5.1-7.1\nבלי ימי שני"`,
  `02/12/2099,${NAME.twice},א,"מעדיף לעבוד 7.1"`,
  `01/12/2099,${NAME.opposite},א,"בלי ימי שני"`,
  `01/12/2099,${NAME.manual},א,"לא יכול 10.1"`,
].join("\n");

const D = await open({ width: 1280, height: 900 });
const M = await open({ width: 390, height: 844 });
const api = D.ctx.request;
const getJson = async (p) => (await api.get(B + p)).json();
const patch = (k, data) => api.patch(`${B}/api/workers/${id(k)}`, { data });
const standing = async (k) => (await getJson("/api/workers?include_exempt=true")).find((w) => w.worker_id === id(k)).standing_constraints;
const note = async (k) => (await getJson(`/api/workers/quarter-notes?quarter_id=${Q}&worker_id=${id(k)}`))[0]?.notes ?? null;
const dates = async (k) =>
  (await getJson(`/api/availability?all=true&quarter_id=${Q}`)).filter((a) => a.worker_id === id(k)).map((a) => `${a.date.slice(5)} ${a.status}`).join(", ");

try {
  check("login", D.ok && M.ok);
  const [pair] = (await getJson("/api/eligibility")).filter((e) => e.priority);
  await api.post(B + "/api/quarters", { data: { quarter_id: Q, start_date: "2100-01-01", end_date: "2100-03-31" } }); // 409 if exists
  for (const k of Object.keys(NAME)) {
    await api.post(B + "/api/workers", { data: { worker_id: id(k), name: NAME[k], rank_id: pair.rank_id } }); // 409 if exists
    await patch(k, { is_archived: false, standing_constraints: STANDING[k] });
  }
  await api.put(B + "/api/workers/quarter-notes", { data: { quarter_id: Q, notes: Object.keys(NAME).map((k) => ({ worker_id: id(k), notes: k === "twice" ? "הוקלד ידנית" : "" })) } });

  // ---------------- Import screen ----------------
  const { page } = D;
  await page.goto(B + "/admin/settings");
  await page.getByRole("tab", { name: "ייבוא אילוצים" }).click();
  await page.waitForLoadState("networkidle"); // workers are matched when the file is read
  await page.locator('input[type="file"]').first().setInputFiles({ name: "form.csv", mimeType: "text/csv", buffer: Buffer.from("\ufeff" + CSV) });
  check("4 answers, all matched", await seen(page.getByText("נמצאו 4 תגובות (4 שויכו אוטומטית)")));
  check("two answers of one worker are marked", await seen(page.getByText("תשובה 2 מתוך 2")));
  check("dates counted once per worker", await seen(page.getByText("4 תאריכי אילוץ פעונחו")));
  check("both standing requests flagged, incl. the opposite one", await seen(page.getByText("2 בקשות לאילוץ קבוע חדש")));

  const rowOf = (k) => page.locator("div.rounded-lg.border.transition-all", { hasText: NAME[k] });
  await rowOf("opposite").getByLabel("הוסף לאילוצים קבועים").check();
  await rowOf("manual").getByTitle("מתאריך", { exact: true }).fill("2100-01-10");
  await rowOf("manual").getByRole("button", { name: "הוסף", exact: true }).click();
  check("manual date is listed", await seen(page.getByText("ידני", { exact: true })));
  check("manual copy of a parsed date is not counted twice", await seen(page.getByText("4 תאריכי אילוץ פעונחו")));

  // ---------------- Partial failure, then a re-run ----------------
  const importBtn = page.getByRole("button", { name: /אישור וייבוא אילוצים/ });
  const NOTES_API = "**/api/workers/quarter-notes";
  await page.route(NOTES_API, (r) => r.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
  await importBtn.click();
  check("failed part is reported", await seen(page.getByText(/הייבוא הושלם חלקית/)));
  check("rows stay for a re-run", await importBtn.isVisible());
  await page.unroute(NOTES_API);
  await importBtn.click();
  check("re-run succeeds", await seen(page.getByText(/עודכנו 3 עובדים/)));
  check("later answer wins on a shared date", (await dates("twice")) === "01-05 unavailable, 01-06 unavailable, 01-07 prefer_work", await dates("twice"));
  check("manual + parsed date saved once", (await dates("manual")) === "01-10 unavailable", await dates("manual"));
  check("approved request appended once", (await standing("opposite")) === `${STANDING.opposite}\nבלי ימי שני`, await standing("opposite"));
  check("unapproved request is not standing", (await standing("twice")) === null, await standing("twice"));
  check("unapproved request added to the existing quarter text", (await note("twice")) === "הוקלד ידנית\n---\nבקשה לאילוץ קבוע (לא אושר): בלי ימי שני", await note("twice"));

  // ---------------- Quarter constraints: desktop inspector ----------------
  await page.goto(`${B}/admin/workers?worker=${id("twice")}`);
  const dNote = page.getByPlaceholder(/למשל: 1-3\/7/);
  await dNote.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("textarea")].some((t) => t.value.includes("לא אושר"))).catch(() => {});
  check("D inspector shows the quarter's text", (await dNote.inputValue()).includes("בלי ימי שני"), await dNote.inputValue());
  await dNote.fill("הערה מהמחשב");
  await page.getByRole("button", { name: /שמ(ור|ירה|ירת)/ }).first().click();
  check("D quarter text saved", (await seen(page.getByText("האילוצים לרבעון נשמרו"))) && (await note("twice")) === "הערה מהמחשב", await note("twice"));

  // ---------------- Quarter constraints: mobile, network failure ----------------
  const m = M.page;
  await m.goto(`${B}/admin/workers/${id("twice")}`);
  const mNote = m.locator("label, div", { hasText: `אילוצים לרבעון ${Q}` }).last().locator("textarea").or(m.getByLabel(`אילוצים לרבעון ${Q}`)).first();
  await mNote.waitFor();
  await m.waitForFunction(() => [...document.querySelectorAll("textarea")].some((t) => t.value === "הערה מהמחשב")).catch(() => {});
  await mNote.fill("הערה מהנייד");
  const mSave = m.getByRole("button", { name: "שמירת שינויים" });
  await m.route(NOTES_API, (r) => r.abort());
  await mSave.click();
  check("M network failure is reported", await seen(m.getByText("שמירת הערות הרבעון נכשלה")));
  check("M edit survives and can be saved again", (await mNote.inputValue()) === "הערה מהנייד" && (await mSave.isEnabled()));
  await m.unroute(NOTES_API);
  await mSave.click();
  check("M retry saves", (await seen(m.getByText("נשמר", { exact: true }))) && (await note("twice")) === "הערה מהנייד", await note("twice"));
  check("no page errors", !D.errs.length && !M.errs.length, [...D.errs, ...M.errs].slice(0, 3).join(" | "));
} catch (e) {
  check("completed", false, e.message);
} finally {
  for (const k of Object.keys(NAME)) await patch(k, { is_archived: true }).catch(() => {});
  await browser.close();
}
const failed = results.filter((r) => !r).length;
console.log(failed ? `${failed} FAILED` : `ALL PASS (${results.length})`);
process.exitCode = failed ? 1 : 0;
