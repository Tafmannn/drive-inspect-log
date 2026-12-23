import { expect, it } from "vitest";
import { inStandardOrder } from "@/lib/photoOrder";

it("puts a late photo in its usual place and leaves extras last, oldest first", () => {
  const p = (type: string, created_at: string) => ({ type, created_at });
  const uploaded = [
    p("pickup_other", "2"), p("pickup_other", "1"), p("pickup_fuel_gauge", "1"),
    p("pickup_exterior_passenger_side", "1"), p("pickup_exterior_rear", "1"),
    p("pickup_exterior_front", "1"), p("pickup_exterior_driver_side", "9"),
  ];
  expect(inStandardOrder(uploaded).map((x) => x.type.replace(/pickup_(exterior_)?/, "") + x.created_at)).toEqual([
    "front1", "rear1", "driver_side9", "passenger_side1", "fuel_gauge1", "other1", "other2",
  ]);
  expect(uploaded[0].type).toBe("pickup_other");
});
