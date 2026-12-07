import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ownServer, type OwnServer } from "./support/own-server";
import { pilotBody } from "./support/pilot";

// Week 4's go or no-go: its own kind of work, its own short form, and a named approver's signature.
const PORT = 3128;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "decision");
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown) => fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

async function startedRescue() {
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: false } });
  const reply = await post("/api/desk/rescues", pilotBody());
  expect(reply.status).toBe(200);
  const { rescue } = (await reply.json()) as { rescue: { id: string } };
  expect((await post(`/api/desk/rescues/${rescue.id}/start`, { by: "Dana Okafor" })).status).toBe(200);
  return rescue.id;
}

const go = async (page: Page, path: string) => {
  await page.goto(`${url}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
};

const decide = (id: string, over: Record<string, unknown> = {}) =>
  post("/api/desk/receipts", { decides: id, decision: "no_go", outcome: { type: "decision", summary: "It cost more than it saved.", private: false }, made_by: { name: "Sam Ortiz" }, read_report: true, ...over });

test("week 4's go or no-go is a short form, filed as its own kind, and only a named approver can sign it", async ({ page }) => {
  const id = await startedRescue();
  await go(page, `/rescue/${id}`);
  // The way to it is at the top of the report from the day the rescue starts, and only there.
  await expect(page.getByTestId("decide-early")).toContainText("It's due in week 4. If the answer is clear sooner, write it now.");
  await expect(page.locator(".rescue-verdict").getByRole("link", { name: "Write the go or no-go" })).toBeVisible();
  await expect(page.getByTestId("decision-note")).toHaveText("Write the go or no-go from the top of this page. It's a short form: go or no-go, and why. It's saved as a receipt, and a named approver other than its writer signs it. Once it's signed, this report shows the decision and the rescue is closed.");
  await page.getByRole("link", { name: "Write the go or no-go" }).click();
  await expect(page).toHaveURL(`${url}/rescue/${id}/decide`);
  // It lives under its rescue, so the menu says where you are.
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Pilot rescue" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "This week" })).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Go or no-go on the Invoice Coding Assistant pilot?");
  // A rescue started today is in week 1. A decision can still be written now, long before week 4: the form says
  // which week it is and what's still open, so an early decision is made knowingly.
  await expect(page.getByTestId("decision-timing")).toHaveText("This is week 1 of the plan. 6 of 7 breaks are still open. The receipt will say which week it was written in.");
  // The short form asks only what a decision needs: no kind to pick, no output to paste, no tools, sources, checks or cost.
  for (const gone of ["#d-kind", "#d-paste", "#d-cost", "#d-title"]) await expect(page.locator(gone)).toHaveCount(0);
  await page.getByRole("radio", { name: "No-go. The pilot stops." }).check();
  await page.getByLabel("Why? A sentence or two.").fill("It cost more than it saved.");
  await page.getByLabel("Who is writing this?").selectOption("Sam Ortiz");
  await page.getByRole("button", { name: "Save the decision" }).click();
  // It has to say the report was read, since the report is the decision's source.
  await expect(page.locator("#g-read-error")).toHaveText("Read the rescue report first, then tick this.");
  await expect(page.locator("#g-read")).toBeFocused();
  await page.getByRole("checkbox", { name: "I've read the rescue report for Invoice Coding Assistant." }).check();
  await page.getByRole("button", { name: "Save the decision" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  const receiptId = new URL(page.url()).pathname.split("/").pop()!;

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Go or no-go: Invoice Coding Assistant");
  // Its receipt belongs to the rescue too, so the menu still marks Pilot rescue.
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Pilot rescue" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "This week" })).not.toHaveAttribute("aria-current", "page");
  await expect(page.locator('[data-field="risk_tier"]')).toContainText("High");
  // The receipt says when in the plan it was written. It doesn't claim four weeks ran.
  await expect(page.locator('[data-field="work"]')).toContainText("The go or no-go on the rescue of the Invoice Coding Assistant pilot, written in week 1 of its four-week plan.");
  await expect(page.locator('[data-field="work"]')).not.toContainText("at the end of");
  await expect(page.locator('[data-field="outcome"] dt')).toHaveText("Decision");
  await expect(page.locator('[data-field="outcome"] dd')).toContainText("No-go. It cost more than it saved.");
  await expect(page.locator('[data-field="sources"]')).toContainText("The rescue report for Invoice Coding Assistant");
  // A decision has no tool, checks or cost of its own. Those rows are left out, not shown as missing.
  for (const field of ["made_with", "checks", "cost"]) await expect(page.locator(`[data-field="${field}"]`)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Change this receipt" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to the rescue report" })).toHaveAttribute("href", `/rescue/${id}`);

  // High risk under every policy, and the person who wrote it never signs it. Dana, a named approver, can.
  const refused = await post(`/api/desk/receipts/${receiptId}/stamp`, { approver: "Sam Ortiz", next: { finished: true } });
  expect(refused.status).not.toBe(200);
  expect(JSON.stringify(await refused.json())).toContain("A go or no-go needs a second person. Sam Ortiz wrote it, so someone else signs it.");
  // A no-go stops the pilot, so "nothing next" isn't an answer. Someone winds it down.
  const nothingNext = await post(`/api/desk/receipts/${receiptId}/stamp`, { approver: "Dana Okafor", next: { finished: true } });
  expect(nothingNext.status).toBe(422);
  expect(((await nothingNext.json()) as { fields: Record<string, string> }).fields.next_choice).toBe("A no-go stops the pilot, so someone has to wind it down. Pick who.");
  expect((await post(`/api/desk/receipts/${receiptId}/stamp`, { approver: "Dana Okafor", next: { action: "Wind down the pilot", owner: "Sam Ortiz" } })).status).toBe(200);
});

test("a go or no-go isn't saved without the decision and its reason", async ({ page }) => {
  const id = await startedRescue();
  // Straight to the engine: no decision, a decision that isn't one, and no reason are each refused by name.
  const blank = await decide(id, { decision: "", outcome: { type: "decision", summary: "  ", private: false } });
  expect(blank.status).toBe(422);
  expect(((await blank.json()) as { fields: Record<string, string> }).fields).toEqual({ decision: "Choose go or no-go.", outcome: "Say why, in a sentence or two." });
  expect(((await (await decide(id, { decision: "maybe" })).json()) as { fields: Record<string, string> }).fields).toEqual({ decision: "Choose go or no-go." });
  expect((await decide(id, { outcome: undefined })).status).toBe(422);
  // On the form: each problem sits beside its box, focus goes to the first, and a fixed box clears its message.
  // The old address still leads to the form.
  await go(page, `/receipts/new?decide=${id}`);
  await expect(page).toHaveURL(`${url}/rescue/${id}/decide`);
  await page.getByRole("button", { name: "Save the decision" }).click();
  await expect(page.getByTestId("form-error")).toContainText("3 things need another look. Nothing was saved.");
  await expect(page.locator("#g-decision-error")).toHaveText("Choose go or no-go.");
  await expect(page.locator("#g-why-error")).toHaveText("Say why, in a sentence or two.");
  // Focus went to the first problem. From there on it stays where the person puts it.
  await page.getByRole("radio", { name: "Go. The pilot carries on." }).check();
  await expect(page.locator("#g-decision-error")).toHaveCount(0);
  // Typed a key at a time, the way a person types: a message clearing mid-word must not move the cursor.
  await page.getByLabel("Why? A sentence or two.").click();
  await page.keyboard.type("It pays for itself now.", { delay: 5 });
  await expect(page.getByLabel("Why? A sentence or two.")).toHaveValue("It pays for itself now.");
  await expect(page.getByLabel("Why? A sentence or two.")).toBeFocused();
  await expect(page.locator("#g-why-error")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "I've read the rescue report for Invoice Coding Assistant." }).check();
  await page.getByRole("button", { name: "Save the decision" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  await expect(page.locator('[data-field="outcome"] dd')).toContainText("Go. It pays for itself now.");
});

test("nothing can file a go or no-go as lower-risk work, or other work as a go or no-go", async ({ page }) => {
  const id = await startedRescue();
  // Whatever kind, title or sources the request claims, a go or no-go comes out as its own kind, high risk.
  const made = await decide(id, { kind: "internal_briefing", title: "Just a note", sources: [], risk_tier: undefined });
  expect(made.status).toBe(200);
  const { receipt } = (await made.json()) as { receipt: { id: string; work: { kind: string; title: string; decides: string; decision: string }; risk_tier: { level: string }; status: string } };
  expect(receipt.work.kind).toBe("go_no_go");
  expect(receipt.work.title).toBe("Go or no-go: Invoice Coding Assistant");
  expect(receipt.work.decides).toBe(id);
  expect(receipt.work.decision).toBe("no_go");
  expect(receipt.risk_tier.level).toBe("high");
  expect(receipt.status).toBe("waiting");
  // One at a time: a second is refused while the first waits, and the first can't be edited into something else.
  expect((await decide(id)).status).toBe(409);
  const edit = await post(`/api/desk/receipts/${receipt.id}`, { version: 1, draft: { title: "Changed", kind: "internal_briefing", made_with: [], sources: [], checks: [], cost: {} } });
  expect(edit.status).toBe(409);
  // Ordinary work can't be filed under the decision's kind, and the receipt form doesn't offer it.
  const sneaky = await post("/api/desk/receipts", { title: "Q4 forecast", kind: "go_no_go", made_with: [], sources: [], checks: [], cost: {} });
  expect(sneaky.status).toBe(422);
  expect(((await sneaky.json()) as { fields: { kind: string } }).fields.kind).toContain("written from its rescue report");
  await go(page, "/receipts/new");
  await expect(page.locator('#d-kind option[value="go_no_go"]')).toHaveCount(0);
  await expect(page.locator('#d-kind option[value="internal_briefing"]')).toHaveCount(1);
  // The policy screen does list it, with its tier, so nobody has to guess how a decision is treated.
  await go(page, "/policy");
  await expect(page.getByText("Go or no-go decisions")).toBeVisible();
});

test("a signed go or no-go shows on the report and closes the rescue, and withdrawing it reopens it", async ({ page }) => {
  const id = await startedRescue();
  const made = await decide(id);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  // Written but not signed: the report says it's waiting and links to it. The answer hasn't changed yet.
  await go(page, `/rescue/${id}`);
  await expect(page.getByTestId("decision-pending")).toContainText("A go or no-go is written, by Sam Ortiz, and is waiting for a named approver's stamp.");
  await expect(page.getByRole("link", { name: "Write the go or no-go" })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet known. It broke in seven places.");
  // What happens next is the signature, said at the top, with the way to it.
  await expect(page.getByTestId("pending-next")).toContainText("A named approver signs the go or no-go: Dana Okafor.");
  await expect(page.getByTestId("pending-next")).toContainText("Sam Ortiz wrote it, and it's waiting for a stamp.");
  await expect(page.getByTestId("pending-next").getByRole("link", { name: "Open the go or no-go" })).toHaveAttribute("href", `/receipts/${receipt.id}`);
  await expect(page.locator(".rescue-next")).not.toContainText("Find the sources");

  expect((await post(`/api/desk/receipts/${receipt.id}/stamp`, { approver: "Dana Okafor", next: { action: "Wind down the pilot and tell the AP team", owner: "Sam Ortiz" } })).status).toBe(200);
  await go(page, `/rescue/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("No. The decision is no-go.");
  await expect(page.locator(".rescue-because").first()).toHaveText(/^Dana Okafor signed the decision on \w{3} \d+\. It cost more than it saved\.$/);
  const banner = page.getByTestId("decision-banner");
  await expect(banner).toContainText("No-go. It cost more than it saved.");
  await expect(banner).toContainText(/Dana Okafor signed it on \w{3} \d+, \d{4}\./);
  await expect(page.getByTestId("decision-next")).toHaveText("Wind down the pilot and tell the AP team. Sam Ortiz owns this.");
  await expect(page.getByTestId("decided")).toContainText(/Decided on \w{3} \d+, \d{4}: no-go\./);
  // Closed means nothing left to press, on the screen or behind it.
  await expect(page.getByRole("link", { name: "Write the go or no-go" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set this rescue aside" })).toHaveCount(0);
  await expect(page.getByRole("combobox")).toHaveCount(0);
  // Weeks that haven't happened yet aren't spoken of in the past, and fixes don't say where to do them any more.
  await expect(page.locator(".week-plan")).toContainText("Dana Okafor was to own this week. Nobody does now: the rescue closed with its decision.");
  await expect(page.getByTestId("fixed-count")).toHaveText("1 of 7 was fixed when the rescue closed with its decision. The rest were still open, and nobody is working on them now.");
  await expect(page.locator(".week-plan")).not.toContainText("owned this week");
  await expect(page.getByTestId("where-sources")).toHaveCount(0);
  const owner = await post(`/api/desk/rescues/${id}/owner`, { week: 3, owner: "Sam Ortiz" });
  expect(owner.status).toBe(409);
  expect(((await owner.json()) as { error: string }).error).toBe("This rescue ended with a signed go or no-go, so it doesn't change any more.");
  expect((await post(`/api/desk/rescues/${id}/aside`, { reason: "Changed my mind", by: "Dana Okafor" })).status).toBe(409);
  expect((await decide(id)).status).toBe(409);
  // The report leads to the signed decision, and the decision leads back.
  await banner.getByRole("link", { name: "See the signed decision" }).click();
  await expect(page).toHaveURL(`${url}/receipts/${receipt.id}`);
  await page.getByRole("link", { name: "Back to the rescue report" }).click();
  await expect(page).toHaveURL(`${url}/rescue/${id}`);

  // Withdrawing the decision reopens the rescue. Nothing was stored on the rescue, so there is nothing to undo.
  expect((await post(`/api/desk/receipts/${receipt.id}/withdraw`, { reason: "The spend figure was wrong", by: "Dana Okafor" })).status).toBe(200);
  await go(page, `/rescue/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not yet known. It broke in seven places.");
  await expect(page.getByRole("link", { name: "Write the go or no-go" })).toBeVisible();
  // The report says a decision was signed and withdrawn, by whom and why. It doesn't pretend there never was one.
  await expect(page.getByTestId("decision-withdrawn")).toHaveText(/^A no-go was signed on \w{3} \d+, \d{4}, and Dana Okafor withdrew it on \w{3} \d+, \d{4}\. Their reason: The spend figure was wrong\. So the rescue is open again until a new go or no-go is signed\. See the withdrawn decision$/);
  await expect(page.getByTestId("decision-withdrawn").getByRole("link")).toHaveAttribute("href", `/receipts/${receipt.id}`);
  // Its replacement is the same short form, starting from the old answers.
  await go(page, `/receipts/${receipt.id}`);
  await page.getByRole("link", { name: "Make its replacement" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Go or no-go on the Invoice Coding Assistant pilot?");
  await expect(page.getByTestId("replaces-note")).toContainText("This replaces Go or no-go: Invoice Coding Assistant, which was withdrawn. The reason given for withdrawing it: The spend figure was wrong. This form starts from the old answers, so change what was wrong.");
  await expect(page.getByRole("radio", { name: "No-go. The pilot stops." })).toBeChecked();
  await expect(page.getByLabel("Why? A sentence or two.")).toHaveValue("It cost more than it saved.");
  await page.getByRole("radio", { name: "Go. The pilot carries on." }).check();
  await page.getByLabel("Why? A sentence or two.").fill("With the right spend figure it pays for itself");
  await page.getByLabel("Who is writing this?").selectOption("Sam Ortiz");
  await page.getByRole("checkbox", { name: "I've read the rescue report for Invoice Coding Assistant." }).check();
  await page.getByRole("button", { name: "Save the decision" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  const next = new URL(page.url()).pathname.split("/").pop()!;
  expect((await post(`/api/desk/receipts/${next}/stamp`, { approver: "Dana Okafor", next: { action: "Tell the AP team the pilot carries on", owner: "Sam Ortiz" } })).status).toBe(200);
  await go(page, `/rescue/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Yes. The decision is go.");
  // With a signed decision standing again, the note about the withdrawn one is gone from the report. Its receipt keeps the record.
  await expect(page.getByTestId("decision-withdrawn")).toHaveCount(0);
  await expect(page.getByTestId("decision-next")).toHaveText("Tell the AP team the pilot carries on. Sam Ortiz owns this.");
  // With a second pilot brought in, the list says which one is decided.
  expect((await post("/api/desk/rescues", pilotBody({ pilot: { name: "Contract Clause Finder", lead: "Dana Okafor" } }))).status).toBe(200);
  await go(page, "/rescue");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Two. One is decided.");
  await expect(page.locator(".trail .line").first()).toContainText("Decided: go");
  expect(server.outsideCalls()).toBe("");
});

test("the writer of a go or no-go can't sign it, and a desk with one approver is told how to get a second, not left stuck", async ({ page }) => {
  const id = await startedRescue();
  // Dana is the only named approver. Writing the decision herself, the form says before saving who can sign it.
  await go(page, `/rescue/${id}/decide`);
  await page.getByLabel("Who is writing this?").selectOption("Dana Okafor");
  await expect(page.getByTestId("no-second-approver")).toHaveText("Nobody but Dana Okafor can sign on this desk, and a go or no-go needs someone other than its writer to sign it. You can save it now. Then add a second named approver in Setup, and they sign it.");
  await page.getByLabel("Who is writing this?").selectOption("Sam Ortiz");
  await expect(page.locator("#g-by-note")).toHaveText("Writing it isn't signing it. Someone other than the writer signs it on the next screen: Dana Okafor.");
  await page.getByLabel("Who is writing this?").selectOption("Dana Okafor");
  await page.getByRole("radio", { name: "Go. The pilot carries on." }).check();
  await page.getByLabel("Why? A sentence or two.").fill("It pays for itself.");
  await page.getByRole("checkbox", { name: "I've read the rescue report for Invoice Coding Assistant." }).check();
  await page.getByRole("button", { name: "Save the decision" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  const receiptId = new URL(page.url()).pathname.split("/").pop()!;
  // Saved, waiting, and the page says what to do instead of offering a signature nobody may give.
  await expect(page.getByTestId("needs-second-approver")).toContainText("Nobody else on this desk can sign this yet.");
  await expect(page.getByTestId("needs-second-approver")).toContainText("A go or no-go needs a named approver other than Dana Okafor, who wrote it.");
  await expect(page.locator(".rail-title")).toHaveText("Waiting for a second person");
  await page.getByTestId("needs-second-approver").getByRole("link", { name: "Add a named approver in Setup" }).click();
  await expect(page).toHaveURL(`${url}/setup?back=${receiptId}#people-title`);
  await expect(page.getByTestId("setup-back")).toContainText("To sign the go or no-go, someone other than the person who wrote it needs to be a named approver.");
  // Only one tab is marked, wherever the receipt was left from.
  await expect(page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]')).toHaveText(["Setup"]);
  await page.getByRole("switch", { name: "Sam Ortiz is a named approver" }).click();
  await expect(page.getByTestId("signer-note")).toHaveText("Sam Ortiz is a named approver now.");
  await page.getByTestId("setup-back").getByRole("link", { name: "Back to the go or no-go" }).click();
  await expect(page).toHaveURL(`${url}/receipts/${receiptId}`);
  await expect(page.getByRole("navigation", { name: "Main" }).locator('[aria-current="page"]')).toHaveText(["Pilot rescue"]);
  await expect(page.locator("#signer option")).toHaveText(["Sam Ortiz"]);
  expect((await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: false } })).status).toBe(200);
  await go(page, `/receipts/${receiptId}`);
  await expect(page.locator("[data-approve]")).toHaveCount(0);
  const refused = await post(`/api/desk/receipts/${receiptId}/stamp`, { approver: "Dana Okafor", next: { finished: true } });
  expect(refused.status).toBe(422);
  expect(((await refused.json()) as { fields: Record<string, string> }).fields.approver).toBe("A go or no-go needs a second person. Dana Okafor wrote it, so someone else signs it.");
  // The report says the same at the top.
  await go(page, `/rescue/${id}`);
  await expect(page.getByTestId("pending-next")).toContainText("Add a second named approver, so someone other than Dana Okafor can sign the go or no-go.");
  // Once Sam is a named approver, Sam can sign it, and Dana still can't.
  expect((await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: true } })).status).toBe(200);
  await go(page, `/receipts/${receiptId}`);
  await expect(page.locator("#signer option")).toHaveText(["Sam Ortiz"]);
  expect((await post(`/api/desk/receipts/${receiptId}/stamp`, { approver: "Sam Ortiz", next: { finished: true } })).status).toBe(200);
});

test("on a desk with only one person, a go or no-go plainly waits for a second person, with no way to sign it alone", async ({ page }) => {
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  const { rescue } = (await (await post("/api/desk/rescues", pilotBody())).json()) as { rescue: { id: string } };
  expect((await post(`/api/desk/rescues/${rescue.id}/start`, { by: "Dana Okafor" })).status).toBe(200);
  await go(page, `/rescue/${rescue.id}/decide`);
  await expect(page.getByTestId("no-second-approver")).toHaveText("You're the only person on this desk. A go or no-go needs a second person to sign it, so you can't sign this one yourself. You can save it now. It waits until you add a second person in Setup as a named approver.");
  await page.getByRole("radio", { name: "Go. The pilot carries on." }).check();
  await page.getByLabel("Why? A sentence or two.").fill("It pays for itself.");
  await page.getByRole("checkbox", { name: "I've read the rescue report for Invoice Coding Assistant." }).check();
  await page.getByRole("button", { name: "Save the decision" }).click();
  await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
  const receiptId = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.locator(".rail-title")).toHaveText("Waiting for a second person");
  await expect(page.getByTestId("needs-second-approver")).toContainText("You're the only person on this desk, so this waits for a second person.");
  await expect(page.getByTestId("needs-second-approver")).toContainText("There's no way to sign it alone.");
  // No signing form, no override, and the server refuses it whatever is sent.
  await expect(page.locator("[data-approve]")).toHaveCount(0);
  await expect(page.locator("#signer")).toHaveCount(0);
  const refused = await post(`/api/desk/receipts/${receiptId}/stamp`, { approver: "Dana Okafor", next: { finished: true } });
  expect(refused.status).toBe(422);
  await expect(page.getByTestId("needs-second-approver").getByRole("link", { name: "Add a second person in Setup" })).toHaveAttribute("href", `/setup?back=${receiptId}#people-title`);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  await go(page, `/rescue/${rescue.id}`);
  await expect(page.getByTestId("pending-next")).toContainText("Waiting for a second person. You're the only person on this desk, so nobody can sign the go or no-go yet.");
  expect(server.outsideCalls()).toBe("");
});

test("signing a no-go asks who winds the pilot down, and the report says who", async ({ page }) => {
  const id = await startedRescue();
  const made = await decide(id);
  const { receipt } = (await made.json()) as { receipt: { id: string } };
  await go(page, `/receipts/${receipt.id}`);
  const wind = page.getByTestId("wind-down");
  await expect(wind.locator("legend")).toHaveText("A no-go stops the pilot. Who winds it down?");
  await expect(page.getByRole("radio", { name: "Nothing next, this is finished." })).toHaveCount(0);
  await expect(page.getByLabel("What winding it down means")).toHaveValue("Wind down the Invoice Coding Assistant pilot and tell the people who used it.");
  await expect(page.getByLabel("Who winds it down")).toHaveValue("");
  await page.locator("[data-approve]").click();
  await expect(page.locator("#next-owner-error")).toHaveText("Pick who winds the pilot down.");
  await expect(page.getByLabel("Who winds it down")).toBeFocused();
  await page.getByLabel("Who winds it down").selectOption("Sam Ortiz");
  await page.locator("[data-approve]").click();
  await expect(page.getByTestId("announcer")).toContainText("Next: Wind down the Invoice Coding Assistant pilot and tell the people who used it. Sam Ortiz owns this");
  await go(page, `/rescue/${id}`);
  await expect(page.getByTestId("decision-next")).toHaveText("Wind down the Invoice Coding Assistant pilot and tell the people who used it. Sam Ortiz owns this.");
});

test("a rescue that hasn't started, or was set aside, has no go or no-go to write", async ({ page }) => {
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  const reply = await post("/api/desk/rescues", pilotBody());
  const { rescue } = (await reply.json()) as { rescue: { id: string } };
  const early = await decide(rescue.id, { made_by: { name: "Dana Okafor" } });
  expect(early.status).toBe(409);
  expect(((await early.json()) as { error: string }).error).toBe("Start the rescue first. The go or no-go comes at the end of it.");
  // The address typed by hand lands on the report, which says what to do first.
  await go(page, `/receipts/new?decide=${rescue.id}`);
  await expect(page).toHaveURL(`${url}/rescue/${rescue.id}`);
  expect((await decide("p-nothere", { made_by: { name: "Dana Okafor" } })).status).toBe(422);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the go or no-go form and its receipt pass axe and fit a 320px screen, ${colorScheme}`, async ({ browser }) => {
    const id = await startedRescue();
    const context = await browser.newContext({ colorScheme, viewport: { width: 320, height: 800 } });
    const page = await context.newPage();
    const check = async (what: string) => {
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(results.violations.map((v) => `${what}, ${colorScheme}: ${v.id}`)).toEqual([]);
      expect(await page.locator("body").innerText()).not.toContain("—");
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide, `${what} scrolls sideways at 320px`).toBeLessThanOrEqual(0);
    };
    await go(page, `/receipts/new?decide=${id}`);
    await check("the form, empty");
    await page.getByRole("button", { name: "Save the decision" }).click();
    await expect(page.getByTestId("form-error")).toBeVisible();
    await check("the form, refused");
    await page.getByRole("radio", { name: "Go. The pilot carries on." }).check();
    await page.getByLabel("Why? A sentence or two.").fill("It pays for itself now.");
    await page.getByRole("checkbox", { name: "I've read the rescue report for Invoice Coding Assistant." }).check();
    await page.getByRole("button", { name: "Save the decision" }).click();
    await expect(page).toHaveURL(/\/receipts\/r-[a-z2-7]+\?saved=1/);
    await check("the decision's receipt");
    await context.close();
  });
}
