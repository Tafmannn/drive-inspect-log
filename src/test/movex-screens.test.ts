// Movex app screenshots → booking details. Positions follow the real screens; the people and places are made up.
import { describe, expect, it } from "vitest";
import { readMovexScreens, tidyRegistration, wrongJob, type ReadLine, type ScreenReading } from "@/features/movex/lib/movexScreens";
import { redMarks } from "@/features/movex/lib/readScreens";

const left = (text: string, y: number, x0 = 95): ReadLine => ({ text, confidence: 95, x0, x1: x0 + 150, y0: y, y1: y + 25 });
const right = (text: string, y: number, confidence = 95): ReadLine => ({ text, confidence, x0: 640, x1: 905, y0: y, y1: y + 25 });
const heading = (text: string, y: number) => left(text, y, 69);
const screen = (plain: ReadLine[], labels: ReadLine[], marks: number[] = []): ScreenReading => ({ plain, contrast: labels, redMarks: marks });
const ROUTE = { from: "L1 1AA", to: "S41 1AA" };

const top = screen([left("AA73AAA", 600, 88), left("2600001", 673, 88), right("2600001", 1862), heading("Job Details", 1713)], [left("Job ID", 1862)]);
const vehicle = screen([
  heading("Vehicles Details", 910), left("VEHICLE 1", 1141, 138), left("BMW", 1241, 138), left("y 4 IX XDRIVE40", 1286, 139), left("ESTATE", 1343, 139),
  left("AA73AAA / WBY00000000000000", 1404, 138), left("£ 30000", 1459, 138), { ...left("BLUE", 1585, 786), x1: 862 }, { ...left("Colour", 1622, 788), x1: 859 }, right("£90 (inc. fuel)", 666),
], [left("Price", 668), left("Contact", 2043)]);
const stops = screen([
  heading("Collection Details", 420), right("Ann Example", 568), right("Test Audi", 686), right("41 Example Ln, Liverpool", 804), right("Liverpool", 922), right("L1 1AA", 1040, 60), right("01510000001", 1181), right("tomorrow", 1320),
  heading("Delivery Details", 1594), right("Bob Example", 1744), right("TEST BMW", 1862), right("CHESTERFIELD", 1896), right("Example Park", 2013),
], [["Contact", 569], ["Company", 687], ["Address", 804], ["City/Town", 923], ["Postcode", 1039], ["Telephone", 1173], ["Date", 1318], ["Contact", 1744], ["Company", 1880], ["Address", 2031]].map(([t, y]) => left(t as string, y as number)));
const end = screen([
  right("01510000001", 433), right("tomorrow", 571), heading("Delivery Details", 845), right("Bob Example", 995), right("TEST BMW", 1114), right("CHESTERFIELD", 1148),
  right("Example Park", 1265), right("Example Road", 1299), right("CHESTERFIELD", 1419), right("S41 1AA", 1536), right("01246000002", 1677), right("4th Jan", 1814),
], [["Telephone", 424], ["Date", 570], ["Contact", 995], ["Company", 1131], ["Address", 1283], ["City/Town", 1419], ["Postcode", 1536], ["Telephone", 1669], ["Date", 1814]].map(([t, y]) => left(t as string, y as number)));

describe("reading Movex screenshots", () => {
  const read = readMovexScreens([end, stops, vehicle, top], ROUTE); // any order
  it("puts every detail in the right place", () => {
    expect(read).toMatchObject({
      jobId: "2600001", price: 90,
      pickup: { contact_name: "Ann Example", company: "Test Audi", address_line1: "41 Example Ln", city: "Liverpool", postcode: "L1 1AA", contact_phone: "01510000001" },
      delivery: { contact_name: "Bob Example", company: "TEST BMW CHESTERFIELD", address_line1: "Example Park", address_line2: "Example Road", city: "Chesterfield", postcode: "S41 1AA", contact_phone: "01246000002" },
      cars: [{ vehicle_reg: "AA73AAA", vehicle_make: "BMW", vehicle_model: "IX XDRIVE40", vehicle_colour: "Blue", isReturn: false }],
    });
  });
  it("trusts a faint postcode that matches the email, and an address cut off by the edge", () => expect([...read.unsure]).toEqual([]));
  it("keeps a model name that really starts with a number", () => {
    const s = { ...vehicle, plain: vehicle.plain.map((l) => (l.text.startsWith("y 4 IX") ? { ...l, text: "y 3 SERIES 320D" } : l)) };
    expect(readMovexScreens([s], ROUTE).cars[0].vehicle_model).toBe("3 SERIES 320D");
  });
  it("finds the return car by its marker only", () => {
    const two = (marks: number[]) => screen([heading("Vehicles Details", 236), left("VEHICLE 1", 422, 138), left("VAUXHALL", 522, 138), left("CORSA", 576, 138), left("AA11AAA / VXK00000000000", 694, 138),
      left("VEHICLE 2", 1180, 138), left("FORD", 1280, 138), left("ECOSPORT ST-LINE", 1324, 139), left("BB22BBB / WFO00000000000", 1442, 138)], [], marks);
    expect(readMovexScreens([two([1130])], ROUTE).cars.map((c) => [c.vehicle_reg, c.vehicle_make, c.isReturn])).toEqual([["AA11AAA", "Vauxhall", false], ["BB22BBB", "Ford", true]]);
    expect(readMovexScreens([two([])], ROUTE).cars.every((c) => !c.isReturn)).toBe(true);
  });
  it("points out two pictures that disagree, and leaves out a phone number it can't read", () => {
    const other = { ...end, plain: end.plain.map((l) => (l.text === "Bob Example" ? { ...l, text: "Rob Sample" } : l.text === "01246000002" ? { ...l, text: "0124600O0" } : l)) };
    const r = readMovexScreens([stops, other], ROUTE);
    expect(r.unsure.has("delivery.contact_name")).toBe(true);
    expect(r.delivery.contact_phone).toBeUndefined();
  });
  it("doesn't take the customer's details for a collection contact", () => {
    const r = readMovexScreens([screen([heading("Customer Details", 300), right("Someone Else", 450)], [left("Contact", 450)])], ROUTE);
    expect(r.pickup).toEqual({}); expect(r.delivery).toEqual({});
  });
  it("refuses another job's pictures", () => {
    const job = { movexJobId: "2600001", ...ROUTE };
    expect(wrongJob(read, job)).toBeNull();
    expect(wrongJob(read, { ...job, movexJobId: "2600002" })).toMatch(/2600001, not 2600002/);
    expect(wrongJob({ ...read, jobId: null }, { ...job, from: "LS1 1AA" })).toMatch(/don't match this job/);
  });
  it("sorts out letters and numbers in a registration", () => {
    expect(tidyRegistration("AB7ЗCDE".replace("З", "3"))).toBe("AB73CDE");
    expect(tidyRegistration("ABZ2CDE")).toBe("AB22CDE");
    expect(tidyRegistration("A1 ABC")).toBe("A1ABC");
  });
  it("sees a red ring but not red words", () => {
    const w = 1200, h = 400, data = new Uint8ClampedArray(w * h * 4).fill(255);
    const red = (x: number, y: number) => data.set([172, 55, 40, 255], (y * w + x) * 4);
    for (let y = 100; y < 170; y++) for (let x = 950; x < 1018; x++) { const r = Math.hypot(x - 984, y - 134); if (r > 28 && r < 34) red(x, y); }
    for (let y = 300; y < 330; y++) for (let x = 950; x < 1000; x++) red(x, y);
    expect(redMarks(data, w, h)).toHaveLength(1);
    expect(redMarks(data, w, h)[0]).toBeCloseTo((134 / 1200) * 1000, -1);
  });
});
