import test from "node:test";
import assert from "node:assert/strict";
import { Reader } from "../../../extractor/bank-reader.ts";
import { base, props, children, source, states } from "../../../extractor/bank-blocks.ts";
import * as B from "../../helpers/bank-builder.js";

const label = (value, text) => ({ value, label: text });
const read = (fn, bytes) => {
  const r = new Reader(bytes), n = {};
  fn(r, n);
  assert.equal(r.pos, bytes.length, "block consumed exactly");
  return n;
};

test("an empty node base yields only its parent and virtual queue behaviour", () => {
  const n = read(base, B.base({ parent: -1, virtualQueue: 2 }));
  assert.deepEqual(n, { parent: [-1], eVirtualQueueBehavior: label(2, "Resume") });
  assert.deepEqual(Object.keys(n), ["parent", "eVirtualQueueBehavior"]);
});

test("a node base reads its effects and skips 3D paths and aux sends before its state chunks", () => {
  const n = read(base, B.base({
    fx: { slots: [{ id: 1 }, { index: 1, id: 2 }] },
    parent: 8,
    props: [[0, -6]],
    positioning: { bits: 0x23, paths: [2, 1] },
    aux: true,
    states: { props: [[0, 2, 1]], groups: [{ id: 5, states: [] }] },
    rtpc: [{ rtpcId: 3 }],
  }));
  assert.deepEqual(Object.keys(n),
    ["NodeInitialFxParams", "parent", "pProps", "eVirtualQueueBehavior", "stateProps", "pStateChunks", "pRTPCMgr"]);
  assert.deepEqual(n.NodeInitialFxParams.pFXChunk.FXChunk.map((s) => [s.uFXIndex, s.fxID]), [[0, 1], [1, 2]]);
  assert.deepEqual(n.pProps, { AkPropBundle: { pID: label(0, "Volume"), pValue: -6 } });
  assert.deepEqual(n.stateProps, {
    AkStatePropertyInfo: { PropertyId: label(0, "Volume"), accumType: label(2, "Additive"), inDb: 1 },
  });
  assert.deepEqual(n.pStateChunks, {
    AkStateGroupChunk: { ulStateGroupID: 5, eStateSyncType: label(0, "Immediate"), ulNumStates: 0 },
  });
  assert.equal(n.pRTPCMgr.RTPC.RTPCID, 3);
});

test("positioning without the 3D bits reads no extra bytes", () => {
  const n = read(base, B.base({ positioning: { bits: 0x20 } }));
  assert.deepEqual(n.parent, [0]);
  const m = read(base, B.base({ positioning: { bits: 0x03 } }));
  assert.deepEqual(m.parent, [0]);
});

test("property bundles append plain then ranged entries under pProps", () => {
  const n = read((r, o) => {
    props(r, o);
    props(r, o, true);
  }, Buffer.concat([B.props([[59, ["u32", 1000]]]), B.rangeProps([[0, -1, 1]])]));
  assert.deepEqual(n.pProps, [
    { AkPropBundle: { pID: label(59, "TransitionTime"), pValue: 1000 } },
    { AkPropBundle: { pID: label(0, "Volume"), min: -1, max: 1 } },
  ]);
  assert.deepEqual(read(props, B.props()), {});
});

test("state property bundles name properties as an object's own are named, with float values", () => {
  const n = read((r, o) => props(r, o, false, true), B.stateProps([[2, 12], [999, 1]]));
  assert.deepEqual(n.pProps, {
    AkPropBundle: [
      { pID: label(2, "LPF"), pValue: 12 },
      { pID: label(999, "?"), pValue: 1 },
    ],
  });
});

test("state chunks keep each state's properties inside the state", () => {
  const n = read(states, B.states({
    groups: [{ id: 1, sync: 3, states: [{ id: 2, props: [] }, { id: 3, props: [[0, -96]] }] }],
  }));
  assert.deepEqual(n.pStateChunks.AkStateGroupChunk.pStates.AkState, [
    { ulStateID: 2, "AkPropBundle<float,unsigned short>": { cProps: 0 } },
    {
      ulStateID: 3,
      "AkPropBundle<float,unsigned short>": {
        cProps: 1,
        pProps: { AkPropBundle: { pID: label(0, "Volume"), pValue: -96 } },
      },
    },
  ]);
});

test("children keep the count and the id list", () => {
  assert.deepEqual(read(children, B.children()), { Children: { ulNumChilds: 0 } });
  assert.deepEqual(read(children, B.children([4, 5])),
    { Children: { ulNumChilds: 2, ulChildID: [4, 5] }, children: [4, 5] });
});

test("sources record their media and skip plugin parameters only for plugin sources", () => {
  assert.deepEqual(read(source, B.source({ plugin: 0x00040001, media: 9 })), { media: [9] });
  assert.deepEqual(read(source, B.source({ plugin: 0x00650002, media: 9, blob: Buffer.alloc(7) })),
    { media: [9] });
});
