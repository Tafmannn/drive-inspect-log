import { describe, expect, it } from "vitest";
import { suggestEmailCorrection } from "@/lib/emailTypo";

describe("suggestEmailCorrection", () => {
  it.each([
    ["jo@gmial.com", "jo@gmail.com"],
    ["jo@gmai.com", "jo@gmail.com"],
    ["jo@gmail.con", "jo@gmail.com"],
    ["jo@gmail.co", "jo@gmail.com"],
    ["Jo.Smith@hotmial.co.uk", "Jo.Smith@hotmail.co.uk"],
    ["jo@outlok.com", "jo@outlook.com"],
    ["jo@yahoo.co.uj", "jo@yahoo.co.uk"],
    ["jo@btinternet.con", "jo@btinternet.com"],
    ["accounts@acme-motors.con", "accounts@acme-motors.com"],
  ])("suggests %s → %s", (input, expected) => {
    expect(suggestEmailCorrection(input)).toBe(expected);
  });

  it.each([
    "jo@gmail.com", "jo@mail.com", "jo@live.co.uk", "jo@me.com", "jo@gmx.com",
    "accounts@axentravehicles.com", "ap@cje.example", "not-an-email", "",
    // A typo before the @ cannot be detected (the AX26-1011 case).
    "axentravehiclelosgistics@gmail.com",
  ])("leaves %s alone", (input) => {
    expect(suggestEmailCorrection(input)).toBeNull();
  });
});
