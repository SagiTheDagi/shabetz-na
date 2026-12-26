// Headless E2E for exemption expiry (תוקף פטור): workers list, inspector, mobile detail, dashboard, assign screens.
// Creates "e2e-x*" workers (archived at the end) and quarter 2099-Q1. Run it against a TEST database, not production.
// Usage: BASE_URL=http://localhost:3000 ADMIN_PASSWORD=... node scripts/e2e-exemption.mjs
import { chromium } from "playwright";
const B = process.env.BASE_URL ?? "http://localhost:3000";
const PASSWORD = process.env.ADMIN_PASSWORD ?? "admin123";
const browser = await chromium.launch();
const results = [];
const check = (name, ok, extra = "") => {
  results.push(!!ok);
  console.log(ok ? "PASS" : "FAIL", name, ok ? "" : extra);
};
const iso = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const inDays = (n) => iso(new Date(Date.now() + n * 86_400_000));
const show = (s) => s.split("-").reverse().join("/");
const Q = "2099-Q1";
// perm: no expiry, soon: ends in 10 days, past: ended yesterday, mid: ends between the two 2099 shifts
const EXPIRY = { perm: null, soon: inDays(10), past: inDays(-1), mid: "2099-01-20" };
const id = (k) => `e2e-x-${k}`;
const name = (k) => `e2e פטור ${k}`;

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
const seen = (loc) => loc.first().waitFor({ timeout: 5000 }).then(() => true, () => false);

const D = await open({ width: 1280, height: 900 });
const api = D.ctx.request;
const stored = async (k) => (await (await api.get(B + "/api/workers?include_exempt=true&include_archived=true")).json()).find((w) => w.worker_id === id(k));
const patch = (k, data) => api.patch(`${B}/api/workers/${id(k)}`, { data });
const exempt = (k) => patch(k, { is_archived: false, is_exempt: true, exemption_reason: "e2e", exemption_expires_at: EXPIRY[k] });

try {
  check("login", D.ok);
  // an eligible rank + shift type, else "not eligible" outranks the exemption text
  const [pair] = (await (await api.get(B + "/api/eligibility")).json()).filter((e) => e.priority);
  for (const k of Object.keys(EXPIRY)) {
    await api.post(B + "/api/workers", { data: { worker_id: id(k), name: name(k), rank_id: pair.rank_id } }); // 409 if exists
    const r = await exempt(k);
    if (!r.ok()) check(`seed ${k}`, false, await r.text());
  }
  await api.post(B + "/api/quarters", { data: { quarter_id: Q, start_date: "2099-01-01", end_date: "2099-03-31" } }); // 409 if exists
  if (!(await (await api.get(`${B}/api/shifts?quarter_id=${Q}`)).json()).length)
    await api.post(B + "/api/shifts", { data: { quarter_id: Q, dates: ["2099-01-10", "2099-02-10"].map((date) => ({ date, shift_type_id: pair.shift_type_id, is_weekend: false })) } });

  // ---------------- Workers list + inspector (desktop) ----------------
  const { page } = D;
  const row = (k) => page.locator("tbody tr", { hasText: name(k) });
  await page.goto(B + "/admin/workers");
  check("D perm badge", await seen(row("perm").getByText("פטור", { exact: true })));
  check("D soon badge", await seen(row("soon").getByText(`פטור עד ${show(EXPIRY.soon)}`)));
  check("D past = active + expired hint", (await seen(row("past").getByText("פעיל", { exact: true }))) && (await seen(row("past").getByText(`פטור פג ב-${show(EXPIRY.past)}`))));
  await page.goto(B + "/admin/workers?status=exempt");
  await seen(row("perm"));
  check("D exempt filter excludes expired", (await row("soon").count()) === 1 && (await row("past").count()) === 0);

  const dateInput = page.getByLabel("תוקף פטור", { exact: true });
  const saveBtn = page.getByRole("button", { name: /שמ(ור|ירה|ירת)/ }).first();
  await page.goto(`${B}/admin/workers?worker=${id("perm")}`);
  await dateInput.waitFor();
  await dateInput.click();
  await page.keyboard.type("15");
  await page.keyboard.press("Tab");
  check("D half-typed date is flagged", (await dateInput.getAttribute("aria-invalid")) === "true");
  await page.getByRole("button", { name: "סוף השנה" }).click();
  check("D preset fills the date", (await dateInput.inputValue()) === `${inDays(0).slice(0, 4)}-12-31`, await dateInput.inputValue());
  await saveBtn.click();
  await page.waitForTimeout(500);
  check("D expiry saved", (await stored("perm")).exemption_expires_at?.endsWith("-12-31"), JSON.stringify(await stored("perm")));
  await page.getByRole("button", { name: "ללא תפוגה" }).click();
  await saveBtn.click();
  await page.waitForTimeout(500);
  check("D 'no expiry' saved as null", (await stored("perm")).exemption_expires_at === null);

  // ---------------- Dashboard ----------------
  await page.goto(B + "/admin");
  const soonCard = page.locator("section", { hasText: "פטורים שמסתיימים בקרוב" });
  check("D dashboard lists soon", await seen(soonCard.getByText(name("soon"))));
  check("D dashboard omits perm/past/mid", !/(perm|past|mid)/.test(await soonCard.innerText()));

  // ---------------- Assign: same worker, shift before vs after the expiry ----------------
  const shifts = await (await api.get(`${B}/api/shifts?quarter_id=${Q}`)).json();
  const midOn = async (date) => {
    const s = shifts.find((x) => x.date === date);
    return (await (await api.get(`${B}/api/assignments/warnings?shift_date_id=${s.shift_date_id}`)).json()).find((w) => w.worker_id === id("mid"));
  };
  check("API exempt_on_date per shift", (await midOn("2099-01-10")).exempt_on_date === 1 && (await midOn("2099-02-10")).exempt_on_date === 0);
  const M = await open({ width: 390, height: 844 });
  for (const [label, p, search] of [["D", page, /חיפוש/], ["M", M.page, /חיפוש לפי שם/]]) {
    // shifts are listed by date: index 0 = 10/01, 1 = 10/02
    for (const [i, text] of ["פטור עד 20/01/2099", "פטור הסתיים ב-20/01/2099"].entries()) {
      await p.goto(B + "/admin/assign");
      if (label === "D") await p.getByText("משמרת:", { exact: true }).nth(i).click();
      else await p.getByRole("button", { name: /^משמרת\s*לא שובץ/ }).nth(i).click();
      const box = p.getByPlaceholder(search).last();
      await box.fill(name("mid"));
      check(`${label} assign: ${text}`, await seen(p.getByText(text)), (await p.innerText("body")).slice(0, 600));
    }
  }

  // ---------------- Mobile list + detail ----------------
  const m = M.page;
  await m.goto(B + "/admin/workers");
  check("M list badges", (await seen(m.getByText(`פטור עד ${show(EXPIRY.soon)}`))) && (await seen(m.getByText("פטור פג"))));
  await m.goto(`${B}/admin/workers/${id("soon")}`);
  const mDate = m.getByLabel("תוקף פטור", { exact: true });
  await mDate.fill("2099-05-05");
  await m.getByRole("button", { name: "שמירת שינויים" }).click();
  await m.waitForTimeout(500);
  check("M expiry saved", (await stored("soon")).exemption_expires_at === "2099-05-05");
  check("M header badge follows the saved date", await seen(m.getByText("פטור עד 05/05/2099", { exact: true })));
  // archiving must not save, or be blocked by, unsaved edits
  await mDate.fill("2098-01-01");
  await m.getByRole("button", { name: "העברה לארכיון" }).click();
  await m.getByRole("button", { name: "שחזור מארכיון" }).waitFor();
  let s = await stored("soon");
  check("M archive saves only the flag", s.is_archived === 1 && s.exemption_expires_at === "2099-05-05", JSON.stringify(s));
  await m.getByRole("button", { name: "שחזור מארכיון" }).click();
  await m.getByRole("button", { name: "העברה לארכיון" }).waitFor();
  check("M unsaved edit survives archive/restore", (await mDate.inputValue()) === "2098-01-01");
  await m.locator("div.min-h-14", { hasText: "פטור ממשמרות" }).getByRole("switch").click();
  await m.getByRole("button", { name: "שמירת שינויים" }).click();
  await m.waitForTimeout(500);
  s = await stored("soon");
  check("M un-exempt clears reason and expiry", s.is_exempt === 0 && s.exemption_reason === null && s.exemption_expires_at === null, JSON.stringify(s));
  check("no page errors", !D.errs.length && !M.errs.length, [...D.errs, ...M.errs].slice(0, 3).join(" | "));
} catch (e) {
  check("completed", false, e.message);
} finally {
  for (const k of Object.keys(EXPIRY)) await patch(k, { is_archived: true }).catch(() => {});
  await browser.close();
}
const failed = results.filter((r) => !r).length;
console.log(failed ? `${failed} FAILED` : `ALL PASS (${results.length})`);
process.exitCode = failed ? 1 : 0;
