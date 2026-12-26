import test from "node:test";
import assert from "node:assert/strict";
import { localDateInZone, localDateTimeToIso, shiftDate } from "../public/date-time.js";

test("formats and shifts calendar dates without browser timezone drift", () => {
  const instant = new Date("2026-12-20T02:00:00.000Z");
  assert.equal(localDateInZone(instant, "America/Los_Angeles"), "2026-12-19");
  assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDate("2027-01-01", -1), "2026-12-31");
});

test("converts hospital-local times to UTC and rejects daylight-saving gaps", () => {
  assert.equal(
    localDateTimeToIso("2026-12-20T09:30", "America/New_York"),
    "2026-12-20T14:30:00.000Z"
  );
  assert.throws(
    () => localDateTimeToIso("2026-03-08T02:30", "America/New_York"),
    /daylight-saving time change/
  );
  assert.throws(
    () => localDateTimeToIso("2026-12-20T09:30", "Not/AZone"),
    RangeError
  );
});
