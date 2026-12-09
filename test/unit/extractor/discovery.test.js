import test from "node:test";
import assert from "node:assert/strict";
import { discover } from "../../helpers/steps.js";

const fakeArchive = (entries) => {
  const files = new Map(
    Object.entries(entries).map(([k, v]) => [k, Buffer.from(v, "latin1")]),
  );
  return { files, read: (file) => files.get(file) };
};

const triggers = `<ATLConfig>
  <ATLTrigger atl_name="Play_music_combat"><WwiseEvent wwise_name="Play_music_combat"/></ATLTrigger>
  <WwiseFile wwise_name="Extra.bnk"/>
  <WwiseFile wwise_name="Media/1.wem"/>
</ATLConfig>`;

test("an unselected XML file without a root element is skipped", async () => {
  const { bindings } = await discover(
    fakeArchive({
      "Data/Libs/GameAudio/Empty.xml": '<?xml version="1.0"?><!-- music -->',
      "Data/Libs/GameAudio/Blank.xml": "",
      "Data/Libs/GameAudio/Ships.xml": triggers,
    }),
  );
  assert.equal(bindings.size, 1);
});

test("a selected XML file without a root element still fails the index", async () => {
  await assert.rejects(async () =>
      discover(
        fakeArchive({ "Data/Libs/GameAudio/Music.xml": '<?xml version="1.0"?>' }),
      ),
    /no root element/,
  );
});

test("only collected bank files referenced by music triggers join the banks", async () => {
  const { banks, sourcePaths } = await discover(
    fakeArchive({
      "Data/Libs/GameAudio/Ships.xml": triggers,
      "Data/Sounds/wwise/Extra.bnk": "",
      "Data/Sounds/wwise/Media/1.wem": "",
    }),
  );
  assert.deepEqual([...banks], ["Data/Sounds/wwise/Extra.bnk"]);
  assert.ok(!sourcePaths.has("Data/Sounds/wwise/Media/1.wem"));
});
