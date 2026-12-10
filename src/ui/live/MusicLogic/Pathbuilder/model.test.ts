import test from "node:test";
import assert from "node:assert/strict";
import { formatRoute, shortBreadcrumbs, trimSharedPrefix } from "./model.ts";

test("trimSharedPrefix drops leading shared path segments while keeping at least one part", () => {
  assert.deepEqual(
    trimSharedPrefix([
      "Nyx System · Delamar/Levski · Combat · Flight · Part 1 of 10",
      "Nyx System · Delamar/Levski · Combat · Flight · Part 2 of 10",
    ]),
    {
      shared: "Nyx System · Delamar/Levski · Combat · Flight",
      short: ["Part 1 of 10", "Part 2 of 10"],
    },
  );
  assert.deepEqual(trimSharedPrefix(["Nyx System · TSG", "Nyx System · TSG · Combat 1"]), {
    shared: "Nyx System",
    short: ["TSG", "TSG · Combat 1"],
  });
  assert.deepEqual(trimSharedPrefix(["Arrival", "Relays", "Escort"]), {
    shared: "",
    short: ["Arrival", "Relays", "Escort"],
  });
  assert.deepEqual(trimSharedPrefix(["Nyx System · TSG"]), {
    shared: "",
    short: ["Nyx System · TSG"],
  });
});

test("formatRoute factors out the shared prefix across hops", () => {
  assert.equal(
    formatRoute([
      "Nyx System · TSG · TSG 1 Arrive · Combat 1",
      "Nyx System · TSG · TSG 1 Arrive · Ambient",
      "Nyx System · TSG · TSG 1 Arrive · Combat 2",
    ]),
    "Route · Nyx System · TSG · TSG 1 Arrive — Combat 1 → Ambient → Combat 2",
  );
  assert.equal(formatRoute(["Nyx System · TSG · Combat 1"]), "Route · Nyx System · TSG · Combat 1");
  assert.equal(formatRoute([]), "");
});

test("shortBreadcrumbs strips outer ancestor prefixes and keeps full tooltips", () => {
  assert.deepEqual(
    shortBreadcrumbs([
      ["1", "Front End · Character Customizer/Front"],
      ["2", "Front End"],
    ]),
    [
      ["1", "Character Customizer/Front", "Front End · Character Customizer/Front"],
      ["2", "Front End", "Front End"],
    ],
  );
  assert.deepEqual(
    shortBreadcrumbs([
      ["1", "Nyx System · TSG · TSG 1 Arrive"],
      ["2", "Nyx System · TSG"],
      ["3", "Nyx System"],
    ]),
    [
      ["1", "TSG 1 Arrive", "Nyx System · TSG · TSG 1 Arrive"],
      ["2", "TSG", "Nyx System · TSG"],
      ["3", "Nyx System", "Nyx System"],
    ],
  );
  assert.deepEqual(shortBreadcrumbs([["10", "Mission"]]), [["10", "Mission", "Mission"]]);
});
