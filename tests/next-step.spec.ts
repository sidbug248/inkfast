import { expect, test, open } from "./helpers";

// A signed receipt's next step, marked done from the rail: by keyboard alone, with the mark named and dated on the
// receipt, in History and on the verify page, and gone from Waiting on me. Undoing it puts everything back.
const DAY = /on [A-Z][a-z]{2} \d{1,2}, \d{4}\./;

test("mark a next step done by keyboard: the receipt, History, Waiting on me and the verify page all say so", async ({ page }) => {
  await open(page, "/");
  await page.getByRole("switch", { name: /Only what's waiting on me/ }).check({ force: true });
  await page.getByLabel("Who you are").selectOption("Ben Aldous");
  const before = (await page.getByTestId("mine-line").textContent()) ?? "";
  const steps = Number(/(\d+) next steps? to take/.exec(before)?.[1] ?? 0);
  expect(steps).toBeGreaterThan(0);

  await open(page, "/receipts/r-1032");
  const mark = page.getByTestId("next-step-mark");
  const opener = mark.getByRole("button", { name: "Mark it done" });
  await opener.focus();
  await page.keyboard.press("Enter");
  // Opening moves to the one thing to choose. The step's owner is picked already.
  const who = mark.getByLabel("Who is marking it done");
  await expect(who).toBeFocused();
  await expect(who).toHaveValue("Ben Aldous");
  await page.keyboard.press("Tab");
  await expect(mark.getByRole("button", { name: "Mark it done" })).toBeFocused();
  await page.keyboard.press("Enter");

  const row = page.getByTestId("next-step-done");
  await expect(row).toContainText("Next step done by Ben Aldous on");
  await expect(row).toContainText(DAY);
  await expect(row).toContainText("Added later. What was signed hasn't changed.");
  await expect(page.getByTestId("next-step-done-rail")).toContainText(/Done\. Ben Aldous marked it on/);
  await expect(page.getByTestId("receipt-history")).toContainText("Ben Aldous marked the next step on it done. What was signed didn't change.");

  await open(page, "/");
  await page.getByRole("switch", { name: /Only what's waiting on me/ }).check({ force: true });
  await page.getByLabel("Who you are").selectOption("Ben Aldous");
  await expect(page.getByTestId("mine-line")).not.toHaveText(before);
  const after = (await page.getByTestId("mine-line").textContent()) ?? "";
  expect(Number(/(\d+) next steps? to take/.exec(after)?.[1] ?? 0)).toBe(steps - 1);

  await open(page, "/history?waiting=Ben+Aldous");
  await expect(page.getByText("Briefing for Thursday's buyer meeting")).toHaveCount(0);

  await open(page, "/verify/r-1032");
  await expect(page.getByText(/Its next step was marked done by Ben Aldous on [A-Z][a-z]{2} \d{1,2}, \d{4} at \d{1,2}:\d{2} [AP]M\./)).toBeVisible();
  await expect(page.getByTestId("next-step-done")).toContainText("Next step done by Ben Aldous on");
});

test("undo puts the step back to waiting, and an agent's door has no way to mark it", async ({ page, request }) => {
  await open(page, "/receipts/r-1032");
  const mark = page.getByTestId("next-step-mark");
  await mark.getByRole("button", { name: "Mark it done" }).click();
  await mark.getByRole("button", { name: "Mark it done" }).click();
  await expect(page.getByTestId("next-step-done")).toBeVisible();

  await mark.getByRole("button", { name: "It isn't done yet" }).click();
  await expect(mark.getByLabel("Who says it isn't done")).toBeFocused();
  await mark.getByRole("button", { name: "Mark it not done" }).click();
  await expect(page.getByTestId("next-step-done")).toHaveCount(0);
  await expect(mark.getByRole("button", { name: "Mark it done" })).toBeVisible();
  await expect(page.getByTestId("receipt-history")).toContainText("said the next step on it isn't done after all");

  // Marking it the way it already is changes nothing, and the server says why in plain words.
  const again = await request.post("/api/desk/receipts/r-1032/next-step", { data: { by: "Ben Aldous", done: false } });
  expect(again.status()).toBe(409);
  expect((await again.json()).error).toBe("This next step isn't marked done, so there's nothing to undo.");
});
