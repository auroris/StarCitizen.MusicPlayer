import test from "node:test";
import assert from "node:assert/strict";
import { chainCountText, chainSummary, groupChains, shortStartName, splitChainName, type ChainItem } from "./model.ts";

const piece = (segment: number) => ({ segment, target: segment, sync: { groups: {}, parameters: {} } });

function makeItem(name: string, opts: Partial<ChainItem> = {}): ChainItem {
  const { group, title } = splitChainName(name);
  const id = opts.id ?? 1;
  return {
    id,
    name,
    group,
    title,
    songs: opts.songs ?? 4,
    loops: opts.loops ?? 1,
    hasOpening: opts.hasOpening ?? true,
    starts: opts.starts ?? [{ id: id * 10, name: title + " Start", piece: piece(id * 10) }],
    primary: opts.primary ?? piece(id * 10),
    primaryName: opts.primaryName ?? title + " Start",
  };
}

test("chainSummary pluralizes songs, openings, loops, and continuous loops cleanly", () => {
  assert.equal(chainSummary({ songs: 1, loops: 0, hasOpening: true, starts: [{ id: 1, name: "A", piece: piece(1) }] }), "1 song · 1 opening");
  assert.equal(chainSummary({ songs: 23, loops: 2, hasOpening: true, starts: [{ id: 1, name: "A", piece: piece(1) }, { id: 2, name: "B", piece: piece(2) }] }), "23 songs · 2 openings · 2 loops");
  assert.equal(chainSummary({ songs: 3, loops: 1, hasOpening: false, starts: [] }), "3 songs · Loops continuously");
  assert.equal(chainCountText(5, 5), "5 chains");
  assert.equal(chainCountText(1, 1), "1 chain");
  assert.equal(chainCountText(2, 10), "2 of 10 chains");
});

test("groupChains groups by top-level area, prioritizes openings, and matches start track names", () => {
  const items = [
    makeItem("Stanton System · Ambient Loop", { id: 1, hasOpening: false, starts: [] }),
    makeItem("Nyx System · Delamar/Levski · Combat", { id: 2, hasOpening: true }),
    makeItem("Nyx System · Armistice Loop", { id: 3, hasOpening: false, starts: [] }),
    makeItem("Nyx System · TSG", {
      id: 4,
      hasOpening: true,
      starts: [{ id: 40, name: "TSG 1 Arrive · Ambient", piece: piece(40) }],
      primaryName: "TSG 1 Arrive · Ambient",
    }),
    makeItem("Standalone Chain", { id: 5, hasOpening: true }),
  ];

  const grouped = groupChains(items, "", "all");
  assert.deepEqual(grouped.map((g) => g.name), ["Nyx System", "Stanton System", "Other"]);
  assert.deepEqual(
    grouped[0].items.map((i) => i.title),
    ["Delamar/Levski · Combat", "TSG", "Armistice Loop"],
    "authored openings sort ahead of continuous loops within an area",
  );

  assert.equal(groupChains(items, "", "openings").flatMap((g) => g.items).length, 3);
  assert.equal(groupChains(items, "", "loops").flatMap((g) => g.items).length, 2);

  const byStart = groupChains(items, "arrive", "all");
  assert.deepEqual(byStart.flatMap((g) => g.items.map((i) => i.title)), ["TSG"]);
});

test("groupChains omits group headings when no item has a multi-part path", () => {
  const items = [
    makeItem("Calm", { id: 1, hasOpening: false, starts: [] }),
    makeItem("Combat", { id: 2, hasOpening: true }),
  ];
  const grouped = groupChains(items, "", "all");
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].name, "");
  assert.deepEqual(grouped[0].items.map((i) => i.title), ["Combat", "Calm"]);
});

test("shortStartName strips redundant chain or area prefixes", () => {
  assert.equal(
    shortStartName("Nyx System · Delamar/Levski · Combat", "Nyx System", "Nyx System · Delamar/Levski · Combat · Part 3 of 5"),
    "Part 3 of 5",
  );
  assert.equal(
    shortStartName("Nyx System · TSG", "Nyx System", "Nyx System · TSG 1 Arrive · Ambient"),
    "TSG 1 Arrive · Ambient",
  );
  assert.equal(shortStartName("Combat", "", "Combat · Part 1 of 2"), "Part 1 of 2");
  assert.equal(shortStartName("Mission", "", "Arrival"), "Arrival");
});
