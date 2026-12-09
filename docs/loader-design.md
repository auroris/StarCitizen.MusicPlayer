# Loading an archive: what was built and why

How the players open `Data.p4k` and build their index, as built on `optimize-filereader`, with the measurements that decided each part. Every number here is from the game's own archives on the maintainer's PC (Ryzen 7 3700X, 32 GB): LIVE 4.10.201.48085 and PTU 5.0.204.12554, picked from disk, measured 2026-12-09. "Before" is the old indexer, `2ffd75e`, unless a row says otherwise.

## Rules for this work

- **Same answers, same errors.** The catalog is byte for byte what `2ffd75e` builds from the same archive, and fails on the same inputs with the same messages. A deliberate difference goes in [pending-review.md](pending-review.md).
- **As lazy as possible.** No byte is read until something needs it, and no object is made from bytes until something asks for it. An object is a thin view over bytes kept once, filled in when asked. Holding a few hundred megabytes of bytes for this is fine; say how much.
- **Measure, by turns, with ranges.** Runs of the same code differ by a fifth and more. Compare versions interleaved, three or more runs each, and say what a number leaves out.
- **Design decisions** are reviewed before they are built; routine implementation is not.

## The archives

| | LIVE | PTU |
| --- | --- | --- |
| Archive | 162,369,069,056 bytes | 168,041,472,000 bytes |
| Directory | 475,537,875 bytes, 1,399,137 entries | 485,790,901 bytes, 1,428,479 entries |
| Recordings kept by number | 118,484 | 120,020 |
| XML files read / parsed | 2,422 / 58 | 2,460 / 68 |
| XML: CryXML / text | 1,735 (38.7 MB) / 687 (28.7 MB) | 1,786 (39.5 MB) / 674 (27.8 MB) |
| Soundbanks / music banks | 2,410 / 37 | 2,448 / 37 |
| Recordings the catalog plays | 3,437 | 3,471 |
| Entries decrypted | 0 | 0 |
| Other banks read | 0 | 0 |

## The pipeline

Every host runs the same steps from `extractor/`, in rounds (`extractor/rounds.js`): a step names the entries its next round will read before reading any, and then reads them as it always has.

| Stage | What it does |
| --- | --- |
| `locate` | The ZIP64 end records: two small reads |
| `directory`, `hash` | The central directory read whole, and its SHA-256: with the size, the archive's identity (index layout 8). All a saved or published index costs |
| `parse` | The directory walked in WebAssembly (`directory-scan.js`), names tested as bytes (`name-test.js`); recordings kept by number (`numbered-names.js`), other kept entries by place (`PlacedEntries`), each made into an entry view (`p4k-entry.js`) when first asked for |
| `scan` | The game-audio XML read (one round), tested for words and parsed for triggers and names (`discovery.js`, `xml-kernel.c`) |
| `dump`, `catalog` | The music soundbanks (one round), the cue graph; the other banks only if a recording is still missing |
| `desktop_media` | Each recording's head (rounds of 512), for its format, length, loops and silence |

| Host | The archive | Reads | Hash of the directory |
| --- | --- | --- | --- |
| Desktop app | An install folder (`desktop/install.cjs`) | Node | `identify`, streamed through Node's SHA-256 |
| CLI, local server | An install folder | Node | Only for `--snapshot` |
| Published music site | No archive: an exported catalog's recordings over HTTP | | |
| Web, Chromium | Picked with `showOpenFilePicker`; its handle kept with the install and reopened on the next visit, at once if still allowed, else with one click; the file input otherwise | The archive worker, 8 at once | A helper worker reads and hashes it while the archive worker parses |
| Web, other browsers | The file input, each visit | The same | The archive worker reads it once and hashes it, parsing meanwhile |

The two web hosts are `browser/web-hosts.js`, which the page asks for once; nothing else asks which browser it is in. `extractor/` and `browser/archive-session.js` are the same for every host.

## What was built, and what decided it

### Fewer, larger reads, made ahead

A `FileReaderSync` read is a round trip to the browser's process: about 0.3–0.4 ms in Chromium whatever its size. So an entry comes with its local header in one read, entries that lie close together are read as one (`gathered-reads.js`, gaps up to 64 KB), and each round's reads are made ahead, 8 at once (`prefetchReads`), with anything unforeseen read when asked for, so a failure is thrown where it always was.

Recording heads are read in rounds of 512 files (`BATCH` in `recordings.js`), about 36 MB a round. PTU's heads in one round were 234 MB, near the old 256 MB budget past which a round silently went unread ahead; the budget is now 512 MB, at the maintainer's request. Chrome `desktop_media`: 1,116–1,153 ms in rounds against 1,084–1,128 in one.

Chrome 158 first visit to PTU: 8,526–9,094 ms before the rounds and the early start below (`7d2d713`), 6,652–6,932 after, in a busier sitting than the tables further down.

### The directory: tested as bytes, walked in WebAssembly, made into objects late

Names the index has no use for are turned away while still bytes; the records are walked and their names tested in a WebAssembly module assembled in script (`directory-scan.js`, `wasm-module.js`); the 120,000 recordings are kept as places and numbers, and every kept entry is a view made when first asked for. CLI `parse` 245–257 ms for 1.4 million entries.

### Hashing: a helper only where the digest holds its thread

`test/perf/digest-overlap.js` on LIVE, five rounds each:

| | Chrome 158 | Firefox 162 |
| --- | --- | --- |
| `digest` alone / `parse` alone | 408–430 / 308–315 ms | 424–483 / 318–380 ms |
| The digest asked for, then the parse | 726–751 | 501–539 |
| 300 ms of arithmetic with the digest | 698–739 | 467–517 |
| Read, hash, parse in one worker | 1,237–1,257 | 1,463–1,514 |
| A helper sent a copy | 1,021–1,113 | 1,274–1,391 |
| A helper reading its own copy | 942–1,050 | 2,253–2,316 |

Chromium's digest holds the thread that asks for it, so a helper that reads the directory itself is the fastest there. Firefox's runs beside the worker's own work, and two workers reading the same `File` at once take about as long as reading it twice. So the helper runs only where `navigator.userAgentData` exists (Chromium; chosen by engine, since nothing says whether a digest holds its thread), and elsewhere the archive worker reads once and parses while it hashes. Firefox first visit: 3,752–4,215 ms, against 4,002–4,169 with the helper and 4,941–5,407 with the archive worker posting a copy to it, which was dropped. The double read's cost varies with the machine's state (the helper's own read was 0.85–0.97 s in one sitting and 2.2–2.4 s in another); one read is never worse.

### Starting the index while the directory is hashed

When no saved or published index has the archive's size, none can be its own (`indexNeeded` in `browser/archive-index.js`), and the page asks for the index at once. A saved or published visit reads and makes nothing more than before.

### Published indexes at the current layout

LIVE 4.10.201.48085 and PTU 5.0.204.12554 are published at layout 8, so a first visit to either downloads its index. The old LIVE snapshot (layout 6) had LIVE's size and so held back the early start without ever being usable.

### Saving the index after the player starts

The save (230–383 ms) runs once the player is up; the version list is refreshed after it. An ordering change: Chrome published visit 1,683–2,039 ms against 1,748–1,878, Firefox 1,773–2,376 against 1,991–2,581.

### The XML: a kernel in C, the parsers as the judge

Of the scan's work once a file is in hand, the text test (a Latin-1 string and four expressions over 70 MB of unpacked XML) and `xml()` (75–85% of it text XML through fast-xml-parser) were the most. A single test of the union of the two expressions saved 10–50 ms. What did the rest is `extractor/xml-kernel.c`, built with clang into WebAssembly (`npm run build:xml-kernel`, which writes `extractor/xml-kernel-wasm.js`; the build is committed, so nothing else needs a compiler):

- One pass over a file's bytes finds the content words (`XML_WORDS` in `discovery.js`) and, for a file worth parsing, only the elements `game-audio-xml.js` reads (`READ_ELEMENTS`), as offsets that `extractor/xml-kernel.js` makes into nodes. Nothing game-specific is compiled in.
- CryXML is walked with every check `readCryXml` makes. Text XML is read only within a strict subset pinned to fast-xml-parser 5.12.1 (the comment at the head of `xml-kernel.c` lists it). Anything else, broken or merely unusual, it is not sure of, and `extractor/xml.js` reads it as before.
- Export artifacts, which need whole trees, use the parsers throughout.
- `--snapshot`, and any index with `SC_MUSIC_VERIFY_XML=1`, reads every parsed file both ways and fails, naming the file, where they differ (`looker` in `discovery.js`). The published snapshots came out byte for byte the same with it on.

It was checked by `test/perf/xml-kernel/differential.js` (every XML file of both archives, all parsed: no disagreement, not sure of 12 files in each, 0.07% of the bytes and none that the index parses), `fuzz.js` (88,000 made-up and spoiled files, including the names fast-xml-parser refuses or renames and nesting 90–300 deep: no disagreement) and `test/xml-kernel.test.js`. Run the first two after any change to the kernel or to fast-xml-parser.

| By turns, against `0f7c514` | Before | With the kernel |
| --- | --- | --- |
| CLI `scan` | 507–537 ms | 342–349 ms |
| Chrome 158 `scan` | 1,019–1,128 | 687–804 |
| Firefox 162 `scan` | 839–871 | 511–517 |
| Chrome first visit | 3,844–4,302 | 3,584–3,988 |
| Firefox first visit | 3,636–3,775 | 3,399–3,550 |

## Measured and not built

| Idea | Why not |
| --- | --- |
| Reading with several workers | `test/perf/head-reads.js`, the 3,474 recording heads: Chrome 8 in flight from one worker 703–1,085 ms, 8 reader workers 699–972; Firefox 465–468 against 393–433. The rounds already read 8 at once |
| A smaller head window | In Chrome a read costs its round trip: 4 KB 624–857 ms, 64 KB 914–979 for all the heads. What each head needs is 5.2 KB at the median but over 16 KB for a tenth, which would then cost a second read. `RECORDING_HEAD` stays 64 KB |
| WebCrypto AES | Nothing the index reads is encrypted |
| A lazy CryXML reader | CryXML is 28–44 ms of `xml()` |
| Unpacking in the kernel | The copies around the decompressor are well under the 100 ms that would pay for it |
| A text-XML parser of our own | Parity risk; fast-xml-parser stays the judge of every file the kernel is not sure of |
| AES in plain script; first-letter name matching; a byte test for the XML in script; a dedicated reader thread; a hash table for the numbered recordings | Slower, or no faster, or open to crafted archives (see the history of `name-test.js`, `numbered-names.js`, `browser/aes.js`) |

## Where the time goes now

PTU, by turns, three runs each:

| | Chrome 158 | Firefox 162 |
| --- | --- | --- |
| Saved here | 1,563–1,637 ms | 1,444–1,492 ms |
| Published | 1,683–2,039 | 1,773–2,376 |
| First, building | 3,584–3,988 | 3,399–3,550 |

A saved visit is the directory read and hashed (811–903 ms), the saved index read from IndexedDB (198–289) and the player started (289–360). A published one adds the download (412–449). On a first visit in Chrome, `scan` is mostly waiting on its reads ahead (about 0.5 s for about 1,860 reads) and `desktop_media` is about 0.85–1.2 s of 3,600 reads.

The CLI, which the desktop index worker runs: `directory` 139–148 ms, `parse` 245–257, `scan` 342–349, `dump` 176–206, `catalog` 78–89, `desktop_media` 212–256. The desktop app's `identify` hashes the directory in 246–267 ms first.

## Open

- **Identity hint (the maintainer's decision).** On a saved visit, mount the index this browser made at once when the file's name, size and last-modified time match its install row, check plausibility, and verify the directory hash in the background, rebuilding and saying so on a mismatch. It would remove about 0.85 s of a 1.5 s saved visit; it changes how an archive is trusted.
- **Chrome's permission prompts** for a kept file handle, checked by hand.
- **A WebAssembly-only directory walk** in the players, the script walk kept as the tests' reference. Low priority.
- **A streamed directory** parsed as it lands (up to about 0.35 s in Chrome), and the **desktop app reading the directory once** (about 0.15 s). Small.
- Chrome's wait on the XML reads ahead (about 0.5 s) is left alone until there is an idea with numbers.

## Checking a change

The scripts are in `test/perf/` ([developing.md](developing.md#measuring-without-a-real-archive)). With the game's archive, `first-visit.js` and `digest-overlap.js` wait for it to be picked (always for an archive over 4 GB); Playwright's `setInputFiles` can pick it, and drives the installed Firefox through `firefox.launch({ channel: "moz-firefox" })`. Two builds that print the same catalog hash made the same catalog; for the CLI, compare the files `--index-only` writes with those of `2ffd75e`.
