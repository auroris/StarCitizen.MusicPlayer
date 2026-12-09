import test from "node:test";
import assert from "node:assert/strict";
import { xml } from "../../../extractor/xml.ts";
import { declaredNames, triggerEvents, referencedFiles } from "../../../extractor/game-audio-xml.ts";

test("game audio declarations retain document order and direct trigger ownership", () => {
  const root = xml(Buffer.from(`<ATLConfig>
    <WwiseState wwise_name="Combat"><WwiseValue wwise_name="Active"/></WwiseState>
    <WwiseSwitch wwise_name="Zone"/><WwiseRtpc wwise_name="Speed"/>
    <ATLTrigger atl_name="Outer">
      <WwiseEvent wwise_name="Start"/>
      <Group><WwiseEvent wwise_name="Unbound"/></Group>
      <ATLTrigger atl_name="Inner"><WwiseEvent wwise_name="Stop"/></ATLTrigger>
    </ATLTrigger>
    <WwiseFile/><WwiseFile wwise_name="Media/Score.bnk"/>
  </ATLConfig>`));
  assert.deepEqual([...declaredNames(root)], ["Combat", "Active", "Zone", "Speed"]);
  assert.deepEqual([...triggerEvents(root)].map(({ trigger, event }) =>
    [trigger.atl_name, event.wwise_name]), [["Outer", "Start"], ["Inner", "Stop"]]);
  assert.deepEqual([...referencedFiles(root)], ["Media/Score.bnk"]);
});
