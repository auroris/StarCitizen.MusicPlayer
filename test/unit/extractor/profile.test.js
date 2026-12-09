import test from "node:test";
import assert from "node:assert/strict";
import { profiler, profileRows, staged } from "../../../extractor/profile.ts";

// A clock the test moves by hand.
function clock() {
  let time = 0;
  return { now: () => time, pass: (ms) => (time += ms) };
}

test("stages are timed in order, each with what was counted during it", () => {
  const c = clock(), profile = profiler(c.now);
  const read = profile.count("read", (length) => (c.pass(2), Buffer.alloc(length)));
  const inflate = profile.count("inflate", () => (c.pass(5), new Uint8Array(1000).buffer));
  read(100); // before any stage: counted in none
  profile.stage("locate");
  read(30);
  read(70);
  c.pass(1);
  profile.stage("scan");
  c.pass(10);
  inflate();
  profile.stage();
  c.pass(100);
  profile.stage("media");
  read(1048576);
  assert.deepEqual(profile.report().stages, [
    { stage: "locate", ms: 5, read: { calls: 2, bytes: 100, ms: 4 } },
    { stage: "scan", ms: 15, inflate: { calls: 1, bytes: 1000, ms: 5 } },
    // Under way: as far as it has got.
    { stage: "media", ms: 2, read: { calls: 1, bytes: 1048576, ms: 2 } },
  ]);
  assert.deepEqual(profileRows(profile.report(), "worker"), [
    { where: "worker", stage: "locate", ms: 5, reads: 2, "read MB": 0, "read ms": 4 },
    { where: "worker", stage: "scan", ms: 15, inflates: 1, "inflate MB": 0, "inflate ms": 5 },
    { where: "worker", stage: "media", ms: 2, reads: 1, "read MB": 1, "read ms": 2 },
  ]);
  assert.deepEqual(profileRows({ stages: [{ stage: "open", ms: 1.26 }] }), [{ stage: "open", ms: 1.3 }]);
});

test("a call that throws is counted, and its error passed on", () => {
  const c = clock(), profile = profiler(c.now);
  const read = profile.count("read", () => {
    c.pass(3);
    throw Error("Invalid archive range");
  });
  profile.stage("open");
  assert.throws(read, /Invalid archive range/);
  assert.deepEqual(profile.report().stages, [{ stage: "open", ms: 3, read: { calls: 1, bytes: 0, ms: 3 } }]);
});

test("notes say what the stages do not, and a report is a copy", () => {
  const profile = profiler(clock().now);
  profile.note("otherBanks", { read: 0 });
  const report = profile.report();
  assert.deepEqual(report, { stages: [], notes: { otherBanks: { read: 0 } } });
  profile.note("later", 1);
  profile.stage("x");
  assert.deepEqual(report, { stages: [], notes: { otherBanks: { read: 0 } } });
});

test("a staged reporter starts a stage at each new step and passes progress on", () => {
  const c = clock(), profile = profiler(c.now), heard = [];
  const report = staged(profile, (progress) => heard.push(progress.step));
  report({ step: "scan" });
  c.pass(4);
  report({ step: "dump", done: 0, total: 2 });
  c.pass(1);
  report({ step: "dump", done: 1, total: 2 });
  c.pass(1);
  report({ step: "catalog" });
  // The same step again later is a stage of its own.
  report({ step: "dump", done: 0, total: 9 });
  c.pass(7);
  profile.stage();
  assert.deepEqual(heard, ["scan", "dump", "dump", "catalog", "dump"]);
  assert.deepEqual(profile.report().stages.map(({ stage, ms }) => [stage, ms]),
    [["scan", 4], ["dump", 2], ["catalog", 0], ["dump", 7]]);
  // Without a reporter it only marks the stages.
  staged(profile)({ step: "desktop_media" });
  assert.equal(profile.report().stages.at(-1).stage, "desktop_media");
});
