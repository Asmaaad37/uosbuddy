import { describe, expect, it } from "vitest";
import { duration, nowNext, pakistanMonday, pakistanNow, toWeekItems, type WeekItem } from "./week";

const item = (day: number, start: number, end: number, title = "Class"): WeekItem => ({
  key: `${day}-${start}`,
  title,
  room: "MAB CR-160",
  teacher: null,
  day,
  start_min: start,
  end_min: end,
  own: false,
});

describe("Pakistan time", () => {
  it("uses Asia/Karachi whatever the device's zone", () => {
    // 2026-11-18 03:30 UTC is Wednesday 08:30 in Pakistan (UTC+5).
    expect(pakistanNow(new Date("2026-11-18T03:30:00Z"))).toEqual({ day: 2, min: 510 });
    // 2026-11-22 20:00 UTC is Monday 01:00 in Pakistan.
    expect(pakistanNow(new Date("2026-11-22T20:00:00Z"))).toEqual({ day: 0, min: 60 });
  });
});

describe("Pakistan time at the edges (launch fix 10)", () => {
  it("rolls over at midnight in Pakistan, not UTC", () => {
    // Friday 4 Dec 2026, 23:59 in Pakistan = 18:59 UTC.
    expect(pakistanNow(new Date("2026-12-04T18:59:00Z"))).toEqual({ day: 4, min: 1439 });
    // One minute later it's Saturday 00:00 in Pakistan, still Friday in UTC.
    expect(pakistanNow(new Date("2026-12-04T19:00:00Z"))).toEqual({ day: 5, min: 0 });
    // Sunday 23:59 → Monday 00:00.
    expect(pakistanNow(new Date("2026-12-06T18:59:00Z"))).toEqual({ day: 6, min: 1439 });
    expect(pakistanNow(new Date("2026-12-06T19:00:00Z"))).toEqual({ day: 0, min: 0 });
  });

  it("handles Friday's long prayer break between classes", () => {
    const friday = [item(4, 480, 570, "Morning"), item(4, 870, 960, "After Jumu'ah")];
    // 13:00 on Friday: the morning class is over and the next one starts at 14:30.
    expect(nowNext(friday, { day: 4, min: 780 })).toMatchObject({
      state: "next",
      item: { title: "After Jumu'ah" },
      minutesUntil: 90,
    });
    expect(nowNext(friday, { day: 4, min: 1439 })).toEqual({ state: "done" });
  });

  it("starts the next day fresh at midnight", () => {
    const week = [item(4, 480, 570), item(5, 540, 600, "Saturday lab")];
    // Saturday 00:00: Friday's classes no longer count; Saturday's first is next.
    expect(nowNext(week, { day: 5, min: 0 })).toMatchObject({
      state: "next",
      item: { title: "Saturday lab" },
      minutesUntil: 540,
    });
    // Sunday: no classes, nothing to show.
    expect(nowNext(week, { day: 6, min: 0 })).toEqual({ state: "none" });
  });
});

describe("Pakistan Monday", () => {
  it("is the Monday of the week in Pakistan", () => {
    // Wednesday 26 Nov 2026, 10:00 in Pakistan.
    expect(pakistanMonday(new Date("2026-11-26T05:00:00Z"))).toBe("2026-11-23");
    // Sunday 29 Nov, 23:30 in Pakistan: still the same week.
    expect(pakistanMonday(new Date("2026-11-29T18:30:00Z"))).toBe("2026-11-23");
    // Monday 30 Nov, 00:30 in Pakistan (still Sunday in UTC): the new week.
    expect(pakistanMonday(new Date("2026-11-29T19:30:00Z"))).toBe("2026-11-30");
  });
});

describe("now and next", () => {
  const week = [item(0, 480, 570, "Databases"), item(0, 600, 690, "Networks"), item(1, 480, 570)];

  it("names the class that's on now", () => {
    expect(nowNext(week, { day: 0, min: 500 })).toMatchObject({
      state: "now",
      item: { title: "Databases" },
      minutesLeft: 70,
    });
  });
  it("names the next class today, between classes", () => {
    expect(nowNext(week, { day: 0, min: 575 })).toMatchObject({
      state: "next",
      item: { title: "Networks" },
      minutesUntil: 25,
    });
  });
  it("ends at the class's end minute (back-to-back classes)", () => {
    const backToBack = [item(0, 480, 570, "A"), item(0, 570, 660, "B")];
    expect(nowNext(backToBack, { day: 0, min: 570 })).toMatchObject({
      state: "now",
      item: { title: "B" },
    });
  });
  it("is done after the last class, and none on a free day", () => {
    expect(nowNext(week, { day: 0, min: 700 })).toEqual({ state: "done" });
    expect(nowNext(week, { day: 4, min: 500 })).toEqual({ state: "none" });
  });
});

describe("week items", () => {
  it("merges official and own classes in time order", () => {
    const items = toWeekItems(
      [
        {
          id: "o1",
          course_title: "Databases",
          course_code: "CMPC-5203",
          room_label: "MAB CR-160",
          room_id: null,
          teacher_name: "Iqra Waheed",
          day: 0,
          start_min: 600,
          end_min: 690,
          practical: false,
          group_label: null,
          follow_id: null,
        },
      ],
      [{ id: "p1", day: 0, start_min: 480, end_min: 540, label: "Library", room: null }],
    );
    expect(items.map((i) => [i.title, i.own])).toEqual([
      ["Library", true],
      ["Databases", false],
    ]);
  });
  it("formats durations", () => {
    expect(duration(25)).toBe("25 min");
    expect(duration(60)).toBe("1 h");
    expect(duration(90)).toBe("1 h 30 min");
  });
});
