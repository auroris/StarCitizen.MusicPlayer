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
| `locate`, `hash` | The archive's last 64 KB read once (`readTail` in `zip64-directory.cjs`): where the directory lies, and with the size, the SHA-256 of those bytes is the archive's identity (index layout 9). All a saved or published index costs |
| `parse` | The directory read whole and walked in WebAssembly (`directory-walk.c`), names tested as bytes (`name-test.js`); recordings kept by number (`numbered-names.js`), other kept entries by place (`PlacedEntries`), each made into an entry view (`p4k-entry.js`) when first asked for |
| `scan` | The game-audio XML read (one round), tested for words and parsed for triggers and names (`discovery.js`, `xml-kernel.c`) |
| `dump`, `catalog` | The music soundbanks (one round), the cue graph; the other banks only if a recording is still missing |
| `desktop_media` | Each recording's head (rounds of 512), for its format, length, loops and silence |

| Host | The archive | Reads | Hash of the directory |
| --- | --- | --- | --- |
| Desktop app | An install folder (`desktop/install.cjs`) | Node | In the background, once an index is mounted or made (`directoryCheck` in `install-service.cjs`) |
| CLI, local server | An install folder | Node | Only for `--snapshot`, which keeps it as `directory` |
| Published music site | No archive: an exported catalog's recordings over HTTP | | |
| Web, Chromium | Picked with `showOpenFilePicker`; its handle kept with the install and reopened on the next visit, at once if still allowed, else with one click; the file input otherwise | The archive worker, 8 at once | In the background, by a worker of its own (`directory-check.js`) |
| Web, other browsers | The file input, each visit | The same | The same |

The two web hosts are `browser/web-hosts.js`, which the page asks for once; they differ only in how they get the file. `extractor/` and `browser/archive-session.js` are the same for every host.

## What was built, and what decided it

### Fewer, larger reads, made ahead

A `FileReaderSync` read is a round trip to the browser's process: about 0.3–0.4 ms in Chromium whatever its size. So an entry comes with its local header in one read, entries that lie close together are read as one (`gathered-reads.js`, gaps up to 64 KB), and each round's reads are made ahead, 8 at once (`prefetchReads`), with anything unforeseen read when asked for, so a failure is thrown where it always was.

Recording heads are read in rounds of 512 files (`BATCH` in `recordings.js`), about 36 MB a round. PTU's heads in one round were 234 MB, near the old 256 MB budget past which a round silently went unread ahead; the budget is now 512 MB, at the maintainer's request. Chrome `desktop_media`: 1,116–1,153 ms in rounds against 1,084–1,128 in one.

Chrome 158 first visit to PTU: 8,526–9,094 ms before the rounds and the early start below (`7d2d713`), 6,652–6,932 after, in a busier sitting than the tables further down.

### The directory: tested as bytes, walked in WebAssembly, made into objects late

Names the index has no use for are turned away while still bytes. The records are walked and checked, their names tested and the numbered recordings told apart in `extractor/directory-walk.c` (built with clang beside the XML kernel; `directory-walk.js` hands it the directory a megabyte at a time, so it holds about 1.5 MB whatever the directory's size). It answers with two lists: the places of the records to keep, and the places and numbers of the recordings, which `numbered-names.js` keeps as two typed arrays. Every kept entry is a view made when first asked for. With a filter that has no byte test (`--keep-research`), every record is handed back and the filter's script decides. A player without WebAssembly says it cannot read the archive; the script walk lives on only in `test/directory-walk.test.js`, as the reference the module is held to.

The C walk replaced a module assembled by hand in script. It is about 2% slower (CLI `parse`, by turns: LIVE 241 ms by hand against 246–248, PTU 246–247 against 251–253; Chrome 158 first visit `parse` 587–630 against 589–638 and Firefox 162 741–761 against 745–758, the same within noise), kept for one readable module in place of about 300 lines of hand-assembled code. The hand assembler now builds only the web worker's AES.

### Identity: the tail, and the directory checked afterwards

An archive is its size and the SHA-256 of its last 64 KB (65,664 bytes, which hold the directory's end records), read once in every host (index layout 9). An index no longer waits on the 463 MB directory being read and hashed: a saved or published index is mounted as soon as the tail is in, once a sample of its recordings is found where it says. A few seconds after the player starts, the directory is read and hashed by a worker of its own and compared with `directory`, the hash each index keeps: once for each saved index, and again only when the file's last-modified time changes (a changed time never stops an index opening, so a copied or touched archive still opens at once). An index built here gets its `directory` then. One that differs is counted on the install row with both hashes and in the `?profile` output, removed, distrusted if it was published, and the person is asked to open the archive again. The desktop app does the same once an install's index is mounted or made, keeping the hash and the modification time beside its recorded entries, and forgets an index that differs. The CLI's `--snapshot` writes both hashes. Old saved indexes (layout 8 and before) load as versions but are never mounted.

PTU, by turns, three runs each, against `6ffca83` (directory hashed first):

| | Before | Tail identity | Background check, after |
| --- | --- | --- | --- |
| Chrome 158, saved visit | 1,359–1,399 ms | 664–678 ms | 722–800 ms |
| Chrome 158, published visit | 1,581–1,710 | 911–932 | |
| Firefox 162, saved visit | 1,480–1,595 | 662–669 | 824–839 |
| Firefox 162, published visit | 1,792–1,986 | 940–948 | |

The catalog hash was the same in every run, and the CLI's and the desktop worker's catalogs are still byte for byte `2ffd75e`'s.

This replaced two earlier answers to the cost of the hash. One read the directory in a helper worker beside the archive worker in Chromium, whose digest holds the thread that asks for it (`test/perf/digest-overlap.js`: in Chrome a helper reading its own copy took 942–1,050 ms against 1,237–1,257 for read, hash and parse in one worker; in Firefox, whose digest leaves its worker free and where two workers reading one `File` at once take twice as long, 2,253–2,316 against 1,463–1,514). The other mounted a saved index when the SHA-256 of the end records matched, with the size and last-modified time, and hashed afterwards: Chrome saved visit 669–819 ms. The tail identity does the same for published indexes too, and in every host.

### Published indexes at the current layout

LIVE 4.10.201.48085 and PTU 5.0.204.12554 are published at layout 9, so a first visit to either downloads its index, found by the tail alone.

### Reopening the archive in Chromium

Checked by hand in Chrome 158: the first visit picks the file; the next shows **Reopen Data.p4k**, whose click brings Chrome's plain "Allow" prompt; the one after brings the three-way prompt, and "Allow on every visit" makes later visits open the archive with no click. The three-way prompt comes only once a site has a stored handle and an earlier grant made through that prompt, which the picker's own grant is not ([Chrome's account of it](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)), so the third visit is the first that can offer it. Nothing in `web-hosts.js` changes that.

### Saving the index after the player starts

The save (230–383 ms) runs once the player is up; the version list is refreshed after it. An ordering change: Chrome published visit 1,683–2,039 ms against 1,748–1,878, Firefox 1,773–2,376 against 1,991–2,581.

### The XML: read in C, fast-xml-parser as the judge

Of the scan's work once a file is in hand, the text test (a Latin-1 string and four expressions over 70 MB of unpacked XML) and the parse (75–85% of it text XML through fast-xml-parser) were the most. A single test of the union of the two expressions saved 10–50 ms. What did the rest is `extractor/xml-kernel.c`, built with clang into WebAssembly (`npm run build:wasm`; the build is committed, so nothing else needs a compiler), which is now the players' only reader of text XML:

- One pass over a file's bytes finds the content words (`XML_WORDS` in `discovery.js`) and, for a file worth parsing, only the elements `game-audio-xml.js` reads (`READ_ELEMENTS`), as offsets that `extractor/xml-kernel.js` makes into nodes; or, for `extractor/xml.js`, every element with its attributes and its first run of text. Nothing game-specific is compiled in.
- CryXML is walked with every check `readCryXml` makes; one it would refuse is left to `cryxml.js` to say why. Text XML is read as XML: either quote, the five named entities and character references (flagged in a record, and decoded in script only for the values that have them), comments, CDATA and processing instructions (skipped), a byte order mark. Anything else (a DOCTYPE, a broken or unclosed tag, a bad entity, a second root, nesting past 1,024) is an error for that file, saying what.
- fast-xml-parser is a development dependency, kept as the judge (`extractor/xml-oracle.js`): `--snapshot`, and any index with `SC_MUSIC_VERIFY_XML=1`, reads every parsed file both ways and fails, naming the file, where they differ (`looker` in `discovery.js`). The published snapshots came out byte for byte the same with it on. Where the two read made-up files differently by design (character references, which fast-xml-parser leaves as written; names it refuses or renames; deep nesting), XML's reading is the kernel's.

Checked by `test/perf/xml-kernel/differential.js`: every XML file of both archives, all parsed, no file the kernel cannot read and no disagreement; and every text file's whole tree from `xml()` is the same as fast-xml-parser's (687 and 674 files; 292–324 ms against 1,130–1,196 ms under Node). `fuzz.js` runs 44,000 made-up and spoiled files through it and checks that it always comes back, with records whole and inside the file. `test/xml-kernel.test.js` has a case for each rule.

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
| Lazy bank objects, or a bank parser in C | The music banks are 3.5 MB, read and unpacked in 2 ms (Node; in Chrome `dump` waits 25–29 ms on its 30 reads). Walking their chunks takes 3–5 ms, parsing their 23,296 objects 139–193 ms, and the cue graph 49–99 ms (Node, PTU); Chrome `dump` is 201–202 ms and `catalog` 64–71. The catalog keeps 16,895 of the 23,031 distinct objects (every object of a music-suite bank among them) and writes each in full, so leaving the rest unparsed could save at most 40–50 ms, under the 0.1 s that would pay for the change; a parser in C would still have to make the kept objects |
| AES in plain script; first-letter name matching; a byte test for the XML in script; a dedicated reader thread; a hash table for the numbered recordings | Slower, or no faster, or open to crafted archives (see the history of `name-test.js`, `numbered-names.js`, `browser/aes.js`) |

## Where the time goes now

PTU, by turns, three runs each:

| | Chrome 158 | Firefox 162 |
| --- | --- | --- |
| Saved here | 664–678 ms | 662–669 ms |
| Published | 911–932 | 940–948 |
| First, building | 3,325–3,675 | 3,238–3,324 |

A saved visit is now mostly the saved index read from IndexedDB (about 0.2–0.3 s) and the player started (about 0.3 s); a published one adds the download (about 0.4 s). A first visit is mostly `parse` (0.6 s in Chrome, 0.75 s in Firefox, the directory's read included), `scan` (0.5–0.7 s) and `desktop_media` (0.8–1.1 s). On a first visit in Chrome, `scan` is mostly waiting on its reads ahead (about 0.5 s for about 1,860 reads) and `desktop_media` is about 0.85–1.2 s of 3,600 reads.

The CLI, which the desktop index worker runs: `directory` 139–148 ms, `parse` 245–257, `scan` 342–349, `dump` 176–206, `catalog` 78–89, `desktop_media` 212–256. The desktop app's `identify` now reads and hashes 64 KB.

## Open

- **A WebAssembly-only directory walk** in the players, the script walk kept as the tests' reference. Low priority.
- **A streamed directory** parsed as it lands (up to about 0.35 s in Chrome). Small.
- Chrome's wait on the XML reads ahead (about 0.5 s) is left alone until there is an idea with numbers.

## Checking a change

The scripts are in `test/perf/` ([developing.md](developing.md#measuring-without-a-real-archive)). With the game's archive, `first-visit.js` and `digest-overlap.js` wait for it to be picked (always for an archive over 4 GB); Playwright's `setInputFiles` can pick it, and drives the installed Firefox through `firefox.launch({ channel: "moz-firefox" })`. Two builds that print the same catalog hash made the same catalog; for the CLI, compare the files `--index-only` writes with those of `2ffd75e`.
