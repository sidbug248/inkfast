import { expect, test } from "@playwright/test";
import { csvBody, pilotBody } from "./support/pilot";
import { ownServer, type OwnServer } from "./support/own-server";

// The import's two routes, on a real, empty desk with its own server and folder.
const PORT = 3121;
let server: OwnServer;
let url = "";

test.beforeEach(async () => {
  server = await ownServer(PORT, "rescue-routes");
  url = server.url;
});
test.afterEach(async () => {
  await server.stop();
});

const post = (path: string, data: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data) });

async function setUpDesk() {
  await post("/api/desk/setup", { company: { name: "Northwind Finance", time_zone: "America/Chicago" } });
  await post("/api/desk/setup", { person: { name: "Dana Okafor", role: "Controller", can_sign: true } });
  await post("/api/desk/setup", { person: { name: "Sam Ortiz", role: "AP Lead", can_sign: false } });
}

test("the review reads the folder and keeps nothing; bringing it in keeps the rescue", async () => {
  await setUpDesk();
  const review = await post("/api/desk/rescues/review", pilotBody());
  expect(review.status).toBe(200);
  const reviewed = (await review.json()) as { read: { pieces: unknown[]; spend: { cents: number } }; sheets: { name: string; as: string }[]; files: unknown[] };
  expect(reviewed.read.pieces).toHaveLength(5);
  expect(reviewed.read.spend.cents).toBe(442000);
  expect(reviewed.sheets.map((sheet) => sheet.as).sort()).toEqual(["log", "spend"]);
  expect(reviewed.files).toHaveLength(10);

  const kept = await post("/api/desk/rescues", pilotBody());
  expect(kept.status).toBe(200);
  const { rescue } = (await kept.json()) as { rescue: { id: string; receipts: string[] } };
  expect(rescue.id).toMatch(/^p-/);
  expect(rescue.receipts).toHaveLength(5);
  // Nothing left this computer while it read and rebuilt.
  expect(server.outsideCalls()).toBe("");
});

test("an import that claims a tier, a status or a signature is refused or ignored, never obeyed", async () => {
  await setUpDesk();
  const sneaky = pilotBody({ files: [], csvs: [csvBody("log.csv", "What was made,Risk tier,Status\nThe work,low,stamped\n")] }) as Record<string, unknown>;
  const kept = await post("/api/desk/rescues", { ...sneaky, risk_tier: { level: "low" }, status: "stamped" });
  expect(kept.status).toBe(200);
  const { rescue } = (await kept.json()) as { rescue: { id: string; receipts: string[] } };
  const [id] = rescue.receipts;
  // A rebuilt receipt has no verify page and no proof to share.
  expect((await fetch(`${url}/verify/${id}`)).status).toBe(404);
  expect((await fetch(`${url}/verify/${id}/proof.json`)).status).toBe(404);
  expect((await fetch(`${url}/verify/${id}/opengraph-image`)).status).toBe(404);
  // And it can't be signed through the desk's own route.
  const stamp = await post(`/api/desk/receipts/${id}/stamp`, { approver: "Dana Okafor", next: { action: "Ship it", owner: "Dana Okafor" } });
  expect(stamp.status).toBeGreaterThanOrEqual(400);
  expect(((await stamp.json()) as { error: string }).error).toMatch(/rebuilt receipt/);
});

test("the routes only answer the desk itself", async () => {
  await setUpDesk();
  for (const path of ["/api/desk/rescues/review", "/api/desk/rescues"]) {
    const other = await post(path, pilotBody(), { Origin: "https://elsewhere.example" });
    expect(other.status).toBe(403);
    const form = await fetch(`${url}${path}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify(pilotBody()) });
    expect(form.status).toBe(403);
  }
});

test("refusals say what to do, field by field", async () => {
  const noPeople = await post("/api/desk/rescues/review", pilotBody());
  expect(noPeople.status).toBe(422);
  expect(((await noPeople.json()) as { error: string }).error).toBe("Add the people on your desk first, in Setup. The rescue's lead has to be one of them.");
  await setUpDesk();
  const noName = await post("/api/desk/rescues/review", pilotBody({ pilot: { lead: "Dana Okafor" } }));
  expect(noName.status).toBe(422);
  expect(((await noName.json()) as { fields: Record<string, string> }).fields).toEqual({ name: "Say what the pilot was called." });
  const twoLogs = await post("/api/desk/rescues/review", pilotBody({ files: [], csvs: [csvBody("a.csv", "What was made\nOne\n", "log"), csvBody("b.csv", "What was made\nTwo\n", "log")] }));
  expect(((await twoLogs.json()) as { error: string }).error).toBe("Pick one pilot log. Read the other as a file.");
});

test("Larkmoor doesn't take a real pilot", async () => {
  await setUpDesk();
  await post("/api/desk/viewing", { viewing: "demo" });
  const reply = await post("/api/desk/rescues", pilotBody());
  expect(reply.status).toBe(409);
  expect(((await reply.json()) as { error: string }).error).toBe("Larkmoor is a sample. Bring a pilot in on your own desk.");
});
