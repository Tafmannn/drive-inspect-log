/** The desktop Job page's rules: what counts as new damage, what a job made, and what it says when something is missing or did not load. */
import { describe, expect, it } from "vitest";
import { isDelivered, readJob, type DeskJob } from "@/features/control/desktop/job/jobFacts";
import { billingState, jobMoney, type MoneyInput } from "@/features/control/desktop/job/jobMoney";
import { bodyTypeFor, closeUps, compareMarks, pinFor } from "@/features/control/desktop/job/marks";
import { compareMileage, handoverRows } from "@/features/control/desktop/job/handover";
import { checkCount, closingChecks, eventNote, eventTitle, headline, pickupChecks, realBlockers, statusWords, subline, timeline } from "@/features/control/desktop/job/story";
import { PHOTO_TYPES_BY_INSPECTION } from "@/features/inspection/inspectionFormConfig";
import type { DamageItem, Inspection } from "@/lib/types";

const TODAY = "2026-11-20";
const NOW = new Date(`${TODAY}T11:20:00Z`);
const at = (time: string, day = TODAY) => `${day}T${time}:00Z`;

const inspection = (type: "pickup" | "delivery", over: Partial<Inspection> = {}) => ({
  id: type, job_id: "j1", type, inspected_at: at(type === "pickup" ? "08:22" : "10:04"), created_at: at("07:00"), has_damage: false, damage_declaration: "none_found",
  odometer: type === "pickup" ? 42_000 : 42_046, fuel_level_percent: 75, number_of_keys: "2", driver_signature_url: "sig", customer_signature_url: "sig", inspected_by_name: "Sam Reed", customer_name: "Jo Park", ...over,
}) as Inspection;
const photosFor = (...types: ("pickup" | "delivery")[]) => types.flatMap((t) => PHOTO_TYPES_BY_INSPECTION[t].map((p) => ({ id: `${t}-${p.key}`, type: p.key, url: `jobs/${p.key}.jpg`, label: p.label, inspection_id: t })));
const makeJob = (over: Partial<DeskJob> = {}) => ({
  id: "j1", org_id: "o1", client_id: "c1", external_job_number: "AX-1", vehicle_reg: "LN19 FTO", vehicle_make: "Ford", vehicle_model: "Transit", status: "pod_ready",
  driver_id: "sam", driver_name: "Sam Reed", resolvedDriverName: "Sam Reed", client_company: "Demo Motors", pickup_city: "Bristol", pickup_postcode: "BS2 1AA", delivery_city: "Cardiff", delivery_postcode: "CF24 1AA",
  job_date: TODAY, pickup_time_from: null, pickup_time_to: null, delivery_time_from: null, delivery_time_to: null, promise_by_time: null, earliest_delivery_date: null, route_distance_miles: 44, route_eta_minutes: 60,
  completed_at: null, created_at: at("08:00", "2026-11-19"), updated_at: at("10:05"), has_pickup_inspection: true, has_delivery_inspection: true, total_price: 140,
  inspections: [inspection("pickup"), inspection("delivery")], photos: photosFor("pickup", "delivery"), damage_items: [], activity_log: [], ...over,
}) as unknown as DeskJob;
const facts = (over: Partial<DeskJob> = {}) => readJob(makeJob(over), NOW);

let n = 0;
const damage = (stage: "pickup" | "delivery", over: Partial<DamageItem> = {}): DamageItem => ({
  id: `${stage}-${++n}`, inspection_id: stage, x: null, y: null, area: null, location: null, item: null, damage_types: ["Scratch"], notes: null, photo_url: null, created_at: at("08:22"),
  panel_id: "front_left_door", view_id: "left", body_type: "van", severity: "minor", panel_position: { u: 0.5, v: 0.5 }, ...over,
});
const marksOf = (items: DamageItem[], over: Partial<DeskJob> = {}) => compareMarks(facts({ damage_items: items, ...over }));

describe("marks", () => {
  it("calls a mark new only when nothing like it was recorded on that part at pickup", () => {
    const [fresh, there] = marksOf([damage("pickup"), damage("delivery", { panel_position: { u: 0.55, v: 0.45 } }), damage("delivery", { panel_id: "bonnet", view_id: "front" })]);
    expect(fresh).toMatchObject({ kind: "new", number: 1, place: "Bonnet", pickup: null });
    expect(there).toMatchObject({ kind: "there", number: 2, place: "Front left door (nearside)" });
  });
  it("does not pass off a different kind of damage, or the far end of the panel, as the old mark", () => {
    expect(marksOf([damage("pickup"), damage("delivery", { damage_types: ["Dent"] })])[0].kind).toBe("new");
    expect(marksOf([damage("pickup", { panel_position: { u: 0.1, v: 0.5 } }), damage("delivery", { panel_position: { u: 0.9, v: 0.5 } })])[0].kind).toBe("new");
  });
  it("uses each pickup mark once, so a second scratch on the same door is new", () => {
    const marks = marksOf([damage("pickup"), damage("delivery", { id: "near" }), damage("delivery", { id: "second", panel_position: { u: 0.7, v: 0.5 } })]);
    expect(marks.map((m) => [m.id, m.kind])).toEqual([["second", "new"], ["near", "there"]]);
  });
  it("keeps a pickup mark the delivery did not mention, and flags one that got worse", () => {
    expect(marksOf([damage("pickup")])).toMatchObject([{ kind: "there", delivery: null }]);
    expect(marksOf([damage("pickup"), damage("delivery", { severity: "severe" })])[0]).toMatchObject({ kind: "there", worse: true });
  });
  it("calls nothing new when there is no pickup inspection to compare with", () => {
    expect(marksOf([damage("delivery")], { inspections: [inspection("delivery")] })[0].kind).toBe("unknown");
  });
  it("matches older records by the place written down, and draws no pin for them", () => {
    const old = { panel_id: null, view_id: null, body_type: null, panel_position: null, area: "Nearside", item: "Front Door" };
    const [mark] = marksOf([damage("pickup", old), damage("delivery", old)]);
    expect(mark).toMatchObject({ kind: "there", place: "Nearside, Front Door" });
    expect(bodyTypeFor([mark], null)).toBeNull();
    expect(pinFor(mark, "van")).toBeNull();
  });
  it("puts pins inside the drawing, and finds the part on another side when its own side has no such picture", () => {
    const [a] = marksOf([damage("delivery")]);
    const pin = pinFor(a, "van")!;
    expect(pin.view).toBe("left");
    expect(pin.left).toBeGreaterThan(0); expect(pin.left).toBeLessThan(100); expect(pin.top).toBeGreaterThan(0); expect(pin.top).toBeLessThan(100);
    expect(pinFor(marksOf([damage("delivery", { view_id: "rear" })])[0], "van")?.view).toBe("left");
  });
  it("finds close-ups by their link first, then the older single photo", () => {
    const item = damage("delivery", { id: "d", photo_url: "old.jpg" });
    expect(closeUps(item, []).map((p) => p.url)).toEqual(["old.jpg"]);
    expect(closeUps(item, [{ id: "p", url: "new.jpg", damage_item_id: "d" }] as never).map((p) => p.url)).toEqual(["new.jpg"]);
    expect(closeUps(null, [])).toEqual([]);
  });
});

describe("pickup against delivery", () => {
  it("asks about mileage that went down, or is far from the route either way", () => {
    expect(compareMileage(100, 90, 40)).toEqual({ note: "10 miles lower at delivery", tone: "look" });
    expect(compareMileage(0, 46, 44)).toEqual({ note: "46 miles, route is 44", tone: "ok" });
    expect(compareMileage(0, 80, 44).tone).toBe("look");
    expect(compareMileage(0, 20, 44).tone).toBe("look");
    expect(compareMileage(0, 1, null)).toEqual({ note: "1 mile", tone: "ok" });
  });
  it("never guesses a reading that is missing", () => {
    expect(compareMileage(null, 10, 44)).toEqual({ note: "Not recorded at pickup", tone: "none" });
    expect(compareMileage(null, null, 44)).toEqual({ note: "Not recorded", tone: "none" });
  });
  it("brings a changed checklist item up beside the readings and leaves the rest folded away", () => {
    const { main, rest } = handoverRows(facts({ inspections: [inspection("pickup", { tool_kit: "Yes", handbook: "Yes" }), inspection("delivery", { tool_kit: "No", handbook: "Yes" })] }));
    expect(main.map((r) => r.label)).toEqual(["Time", "Mileage", "Fuel", "Keys", "Tool kit"]);
    expect(main[4]).toMatchObject({ note: "Changed", tone: "look" });
    expect(rest).toMatchObject([{ label: "Handbook", note: "Same" }]);
  });
  it("shows nothing before any inspection", () => expect(handoverRows(facts({ inspections: [] }))).toEqual({ main: [], rest: [] }));
});

describe("closing checks", () => {
  const checks = (over: Partial<DeskJob> = {}, acknowledged: string[] = []) => { const f = facts(over); return closingChecks(f, compareMarks(f), acknowledged); };
  const unsigned = { inspections: [inspection("pickup"), inspection("delivery", { customer_signature_url: null })] };

  it("passes a complete job and says so", () => {
    const list = checks({ promise_by_time: "10:30" });
    expect(list.every((c) => c.state === "pass")).toBe(true);
    expect(checkCount(list)).toBe("6 of 6 passed");
    expect(headline(facts(), list, null)).toBe("Ready to review. Everything needed to close is on file.");
  });
  it("puts what stops it closing first, and lets an acknowledgement move it out of the way without calling it passed", () => {
    const list = checks(unsigned);
    expect(list[0]).toMatchObject({ code: "missing_customer_signature", state: "fail" });
    expect(headline(facts(unsigned), list, null)).toBe("Not ready to close. The customer signature is missing.");
    const after = checks(unsigned, ["missing_customer_signature"]);
    expect(after.find((c) => c.code)?.state).toBe("accepted");
    expect(checkCount(after)).toBe("4 of 5 passed");
    expect(headline(facts(unsigned), after, null)).toBe("Ready to review. You acknowledged one missing item.");
  });
  it("does not count a check it cannot judge", () => {
    const time = checks().find((c) => c.key === "time")!;
    expect(time).toMatchObject({ state: "none", detail: "Today 10:04. No time was agreed" });
    expect(checkCount(checks())).toBe("5 of 5 passed");
  });
  it("names a new mark, a late delivery and a photo nobody took", () => {
    const list = checks({ damage_items: [damage("delivery")], promise_by_time: "09:50", photos: photosFor("pickup", "delivery").slice(1) as never });
    const detail = (key: string) => list.find((c) => c.key === key);
    expect(detail("condition")).toMatchObject({ state: "look", detail: "One new mark: scratch, front left door (nearside)" });
    expect(detail("time")).toMatchObject({ state: "look", detail: "14m after the agreed 09:50" });
    expect(detail("photos")).toMatchObject({ state: "look", detail: "6 at pickup and 7 at delivery. Not taken: front at pickup" });
  });
  it("does not judge an agreed time against a delivery on another day", () => {
    expect(checks({ promise_by_time: "09:00", job_date: "2026-11-19" }).find((c) => c.key === "time")?.state).toBe("none");
  });

  describe("when part of the job did not load", () => {
    it("never calls unread photos missing", () => {
      const f = facts({ photos: [], notLoaded: ["photos"] });
      expect(realBlockers(f)).toEqual([]);
      const list = closingChecks(f, []);
      expect(list.filter((c) => c.title.includes("hotos"))).toEqual([{ key: "unread:photos", state: "none", title: "Photos", detail: "Couldn't be loaded" }]);
      expect(headline(f, list, null)).toBe("Not checked yet. The photos couldn't be loaded.");
      expect(checkCount(list)).toBe("Some couldn't be loaded");
    });
    it("still reports photos that really are missing", () => expect(realBlockers(facts({ photos: [] }))).toEqual(["missing_pickup_photos", "missing_delivery_photos"]));
    it("does not turn unread inspections into missing ones, or read anything into them", () => {
      const f = facts({ inspections: [], notLoaded: ["inspections"] });
      const list = closingChecks(f, []);
      expect(list.map((c) => c.key)).toEqual(["unread:pickup", "unread:delivery", "photos"]);
      expect(timeline(f).map((s) => s.when)).toEqual(["Sam Reed", "Time not loaded", "Time not loaded", "Waiting 1h 15m", "Not yet"]);
    });
    it("does not say the vehicle is unmarked when the damage did not load", () => {
      const f = facts({ notLoaded: ["damage"] });
      expect(closingChecks(f, []).filter((c) => c.title === "Vehicle condition")).toEqual([{ key: "unread:damage", state: "none", title: "Vehicle condition", detail: "Couldn't be loaded" }]);
    });
  });

  it("checks the pickup records while the job is on the road", () => {
    const road = facts({ status: "in_transit", has_delivery_inspection: false, inspections: [inspection("pickup")], photos: [] });
    expect(pickupChecks(road).map((c) => [c.key, c.state])).toEqual([["missing_pickup_photos", "fail"], ["inspection", "pass"]]);
  });
});

describe("headline, sub line and steps", () => {
  const say = (over: Partial<DeskJob>, billing: Parameters<typeof headline>[2] = null) => headline(facts({ has_pickup_inspection: false, has_delivery_inspection: false, inspections: [], photos: [], ...over }), [], billing);
  it("says what is happening at each stage", () => {
    expect(say({ status: "draft" })).toBe("Not ready to run. Some booking details are still needed.");
    expect(say({ status: "ready_for_pickup", driver_id: null, driver_name: null, resolvedDriverName: null, pickup_time_from: "14:00" })).toBe("No driver yet. Collection is due today at 14:00.");
    expect(say({ status: "assigned", job_date: null })).toBe("Booked in, with no collection date.");
    expect(say({ status: "assigned", job_date: "2026-11-19" })).toBe("Not collected yet. It was due yesterday, no time set.");
    expect(say({ status: "pickup_in_progress" })).toBe("Collecting now in Bristol.");
    expect(say({ status: "in_transit", has_pickup_inspection: true, inspections: [inspection("pickup", { inspected_at: at("11:00") })] })).toBe("On the road. Expected in Cardiff around 12:00.");
    expect(say({ status: "in_transit", has_pickup_inspection: true, inspections: [inspection("pickup", { inspected_at: at("07:00") })], promise_by_time: "10:00" })).toBe("Running late. It was due in Cardiff by 10:00.");
    expect(say({ status: "cancelled", cancellation_reason: "client sold the car" } as never)).toBe("Cancelled. Client sold the car.");
  });
  it("leads a closed job with whether it can be paid", () => {
    expect(say({ status: "completed", completed_at: at("10:30") }, "not-invoiced")).toBe("Closed. It isn't on any invoice yet.");
    expect(say({ status: "completed", completed_at: at("10:30") }, "invoiced")).toBe("Closed and invoiced.");
    expect(say({ status: "completed", completed_at: at("10:30") })).toBe("Closed today at 10:30.");
  });
  it("names the vehicle, client, route and driver", () => expect(subline(facts())).toBe("Ford Transit for Demo Motors, Bristol to Cardiff, driven by Sam Reed"));
  it("marks each step with a recorded time or says there is none", () => {
    expect(timeline(facts()).map((s) => [s.label, s.when, s.state])).toEqual([
      ["Assigned", "Sam Reed", "done"], ["Collected", "Today 08:22", "done"], ["Delivered", "Today 10:04", "done"], ["POD review", "Waiting 1h 16m", "now"], ["Closed", "Not yet", "next"],
    ]);
    expect(timeline(facts({ inspections: [], has_pickup_inspection: false })).map((s) => s.when)[1]).toBe("Time not recorded");
  });
  it("ends at the point a stopped job stopped", () => {
    const steps = timeline(facts({ status: "aborted", inspections: [], activity_log: [{ id: "1", action: "job_aborted", created_at: at("09:10") }] as never }));
    expect(steps.map((s) => [s.label, s.when, s.state])).toEqual([["Assigned", "Sam Reed", "done"], ["Aborted", "Today 09:10", "stopped"]]);
  });
  it("knows which stages have been delivered", () => expect((["planned", "road", "review", "closed", "stopped"] as const).filter(isDelivered)).toEqual(["review", "closed"]));
});

describe("what the job made", () => {
  const input = (over: Partial<MoneyInput> = {}): MoneyInput => ({ price: 140, routeMiles: 44, hasDriver: true, expenses: [{ category: "Fuel", amount: 20 }], recharged: 0, pay: { rate: 50, basis: "per_job" }, ...over });
  it("adds up only when the price, driver pay and fuel are all known", () => {
    expect(jobMoney(input())).toMatchObject({ left: 70, why: null, fuelMissing: false });
    expect(jobMoney(input({ expenses: [] }))).toMatchObject({ left: null, fuelMissing: true, why: "The total stays blank until fuel is recorded, so a missing amount never counts as £0." });
    expect(jobMoney(input({ pay: { rate: null, basis: null } })).left).toBeNull();
    expect(jobMoney(input({ price: 0 }))).toMatchObject({ left: null, lines: expect.arrayContaining([expect.objectContaining({ key: "price", amount: null, blank: "Not set" })]) });
  });
  it("says a cost could not be loaded instead of leaving it out", () => {
    const money = jobMoney(input({ expenses: null }));
    expect(money).toMatchObject({ left: null, why: "There is no total because some costs couldn't be loaded." });
    expect(money.lines.find((l) => l.key === "fuel")).toMatchObject({ amount: null, blank: "Couldn't be loaded" });
  });
  it("shows no total and no reason while it is still checking", () => expect(jobMoney(input({ expenses: undefined }))).toMatchObject({ left: null, why: null }));
  it("groups other costs, and adds what was billed on to the client", () => {
    const money = jobMoney(input({ expenses: [{ category: "Fuel", amount: 20 }, { category: "Tolls", amount: 5 }, { category: "Tolls", amount: 3 }], recharged: 8 }));
    expect(money.lines.find((l) => l.label === "Tolls")?.amount).toBe(8);
    expect(money.left).toBe(70);
  });
  it("names the first thing between a closed job and being paid", () => {
    const job = { status: "completed", total_price: 140, client_id: "c1" };
    expect(billingState({ ...job, status: "pod_ready" }, false, false)).toBeNull();
    expect(billingState(job, undefined, false)).toBeNull();
    expect(billingState(job, true, undefined)).toBe("invoiced");
    expect(billingState({ ...job, total_price: null }, false, false)).toBe("no-price");
    expect(billingState({ ...job, client_id: null }, false, false)).toBe("no-client");
    expect(billingState(job, false, undefined)).toBeNull();
    expect(billingState(job, false, true)).toBe("their-invoice");
    expect(billingState(job, false, false)).toBe("not-invoiced");
  });
});

describe("history", () => {
  it("puts events and statuses in plain words", () => {
    expect(eventTitle("admin_status_change")).toBe("Status changed");
    expect(eventTitle("something_new")).toBe("Something new");
    expect(statusWords("in_transit")).toBe("in transit");
    expect(statusWords("pod_ready")).toBe("POD ready");
  });
  it("shows what a person wrote and hides the app's own records", () => {
    expect(eventNote({ notes: " Gate locked " })).toBe("Gate locked");
    expect(eventNote({ notes: '{"a":1}' })).toBeNull();
    expect(eventNote({ notes: "Admin changed status from A to B" })).toBeNull();
    expect(eventNote({ notes: null })).toBeNull();
  });
});
