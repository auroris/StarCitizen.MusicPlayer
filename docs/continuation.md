# Continuation: archive loading speed

A handover note for the work on branch `optimize-filereader`: making `Data.p4k` open and index faster, in the web player above all. Written 2026-12-08 on a computer with no real `Data.p4k`, so everything below was measured on made-up archives. Read this first when picking the work up again; delete it once the lists are done or moved elsewhere.

Companion documents:

- [Profiling the index](developing.md#profiling-the-index): how to get stage timings from the web player, the desktop app and the CLI.
- [Pending review](pending-review.md): behaviour changes that need a real archive to settle, with the commands to settle them.
- [Loader design](loader-design.md): a proposed redesign of the loader around reading and making only what is needed, with what to prototype first. The speed-ups below that it covers (parsing while hashing, letting the directory go) are better decided as part of it.

## Where it stands

Four commits on the branch, on top of `2ffd75e` (the "old indexer" in every comparison here):

| Commit | What it did |
| --- | --- |
| `d23d58c` Reuse snapshots and speed archive indexing | The web player opens a picked archive from a published snapshot of the same archive when there is one. Both players identify an archive the same way (size, SHA-256 of the central directory, index layout 8). The archive is read in few, larger reads. Music soundbanks are read first and the others only when needed. Stage profiling. `--snapshot` for the CLI. |
| `e3b32b5` Speed up archive name filtering and AES decryption | Names the index has no use for are turned away while still bytes (`extractor/name-test.js`). The web worker decrypts in a WebAssembly function it assembles itself (`browser/aes.js`); `@noble/ciphers` is gone. |
| `53449bd` Keep numbered recordings lazy during indexing | Recordings (`<number>.wem`) are kept as a number and a record offset, and made into names and entries only when asked for (`extractor/numbered-names.js`). |
| `9023b3c` Avoid hash collisions in numbered-name lookup | That table's look-up is a counting sort and a binary search, after a review showed a crafted archive could make a hash table take minutes. |

Uncommitted when this was written:

- this file;
- `test/perf/`, the scripts that made the numbers below (see [Measuring without a real archive](developing.md#measuring-without-a-real-archive));
- `test/desktop-index.test.js`, and `test/helpers/p4k-builder.js` made able to hand an archive over a piece at a time (it writes the same bytes as before);
- in `docs/developing.md`, a section on those scripts and one corrected sentence about read costs.

Also:

- **Tests:** 1,379, of which 1,376 pass and 3 are marked todo from before this work. `npm test`.
- **Not done anywhere:** a run against a real archive, in any player. The desktop app itself has not been launched with these changes; its install identification and index worker run under Node in `test/desktop-index.test.js`, and that is all.

## How the work has been done

These are the maintainer's standing requests for this work. A new session does not know them unless it reads them here.

- **Commits are the maintainer's.** The assistant does not commit or push; it leaves changes in the working tree and says what they are.
- **Same answers, same errors.** Each speed-up keeps the catalog byte for byte what `2ffd75e` builds from the same archive, and fails on the same inputs with the same messages. A deliberate difference is written up in [Pending review](pending-review.md) instead of being decided without an archive to check it on.
- **Keep the bytes, make objects late.** For anything read from disk, hold the bytes and build JavaScript objects only for the parts that are asked for. Holding a few hundred megabytes of buffer for this is fine; say how much.
- **Measure, and say what a number leaves out.** Timings on the laptop swung 20 to 40% between runs. Compare variants interleaved, several times each, and quote ranges.
- **Independent review** of anything subtle was run on an Opus subagent, at the maintainer's request, with the code and the claim to break, not the conclusion.

## What a first visit costs now

First visit with no saved or published index, so the page builds its own. Made-up 1.14 GB archive: a 346 MB directory of 1.2 million entries, 490,000 of them recordings named by number; 1,201 game-audio XML files (20 MB unpacked); 801 soundbanks; 300 music recordings.

| | Old indexer `2ffd75e` | Before `53449bd` | Now |
| --- | --- | --- | --- |
| Chromium 152 | 5.0 s | 1.75–2.7 s | 1.0–1.6 s |
| Firefox 161 | 6.9 s | 2.5–3.0 s | 1.75–1.9 s |
| CLI, which is the desktop app's path | 2.5 s | not run | 0.7 s |

The low end of each range is a quiet machine, the high end a busy one. The catalog was identical in every cell.

Where the time goes now, by profile stage:

| Stage | Chromium | Firefox | What it is |
| --- | --- | --- | --- |
| `directory` | 75–130 ms | 400–550 ms | One read of the 346 MB directory |
| `hash` | 275–415 ms | 320–360 ms | Its SHA-256, by the browser, off the worker's thread |
| `parse` | 240–375 ms | 300–315 ms | The directory walked, names tested, recordings noted |
| `scan` | 200–330 ms | 195–215 ms | The XML files read, unpacked and looked into |
| `dump`, `catalog` | about 10 ms | about 13 ms | The music soundbank, the cue graph |
| `desktop_media` | 100–150 ms | 85–115 ms | 300 recording heads, one read each |
| Page: save index, start player | about 75 ms | about 65 ms | |

**What this fixture leaves out.** The game's music is about 1,700 recordings, not 300, and each costs one read of about 0.4 ms in Chromium, so expect `desktop_media` nearer 0.7 s on a real archive and a first visit of roughly 1.5 to 2 s. How many XML files and soundbanks a real archive has, how they are packed, and what share of its names are recordings are all unknown here. An earlier figure of 0.84 s came from a fixture with a 60,000-entry directory and should not be quoted.

**The path that matters most** is not this one. With a published snapshot of the same archive, the page needs only `directory` and `hash` and a 1.7 MB download; with an index saved on an earlier visit, the same without the download. Neither parses anything.

## First things to do with a real archive

1. **Profile a first visit and an index.** Open the web player with `?profile`, pick `Data.p4k`, and keep the `Archive profile:` line from the console. For the CLI:

   ```powershell
   $env:SC_MUSIC_PROFILE = "1"; npm run extract -- --install "<folder containing Data.p4k>" --index-only --output after.json
   ```

   Keep its `Index profile:` line. What to read in them:

   | Read | It tells |
   | --- | --- |
   | `externalRecordings` in the `index` note | How many recordings the directory holds, so how much `53449bd` saved |
   | `parse` against `hash` | Whether parsing during the hash (below) would help or hurt |
   | `scan`: its time, `inflate` bytes, `xmlRead`, `xmlParsed`, read count | How much XML there is, and whether those files lie together (few reads) or scattered (about one read each) |
   | `desktop_media`: reads and time | The per-recording read cost on a real disk |
   | `otherBanks` note | Whether the index still went through every soundbank, and for which recordings |
   | `directory` bytes | How large the real directory is |

2. **Compare the catalog with the old indexer's** and settle the soundbank question: the steps are in [Pending review](pending-review.md). One comparison covers every change on this branch.
3. **Re-export the published snapshots.** The two in `snapshots/` are index layouts 6 and 7, so the web player uses them only to name a build, never to skip indexing. A layout 8 snapshot makes a first visit to that build open without building anything:

   ```powershell
   npm run extract -- --install "<folder containing Data.p4k>" --snapshot --output snapshots/<name>.json.gz
   ```

4. **Launch the desktop app** (`npm run desktop`, add an install, play something) and run `npm run smoke`.
5. **Try Firefox with a real file.** The Firefox numbers above came from a headless run on a file fetched into memory, not one picked from disk.

## Speed-ups not started

**Done: the browser's own text decoder for the XML scan (web only).** `browser/latin1.js` now makes the worker's Latin-1 strings with `new TextDecoder("windows-1252")` and maps the 27 characters it puts in place of bytes 0x80–0x9F back to those bytes; one regular expression (`/[^\0-\xff]/`) says whether any is there. The table for mapping back is read from the decoder itself when the module loads, and the decoder is used only if every other byte decodes to itself and those 27 to distinct characters above U+00FF; otherwise the string is made from the bytes' code points as before. `test/browser-buffer.test.js` checks all 256 byte values, alone and among others, against Node's `Buffer`, and the fallback. In Chromium 158, 20 MB of XML in 1,200 files took 4–6 ms against 49–51 ms (four interleaved rounds), and `first-visit.js` on the made-up archive, five runs of each build by turns, gave `scan` 179–214 ms against 213–291 ms with the same catalog hash. Not yet timed in Firefox. The made-up XML is plain ASCII, so the mapping back is exercised only by the test.

**Done: the directory scan in WebAssembly.** `extractor/directory-scan.js` walks the directory's records in a small WebAssembly module and, for each, runs a name-test.js filter's byte test; `central-directory.js` uses it for any filter `nameTest` made (so `musicPath`, in all three players). For a name that passes, the module also does what script did next for a recording: `numbered-names.js`'s `take()` test (a number from 0 to 2^32 − 1 spelled as that number is, the ending, the folders safe) and `p4k-entry.js`'s `checkEntryAt` (the extra fields walked both ways, the flags field, the three ZIP64 values). A recording that passes both reaches script only as a place and a number, which `numbered.add()` notes; any other kept record, including a recording whose entry would fail, goes through the same script as before, so it fails with the same message and in the same order. The automaton comes from name-test.js's own tables (`test.bytes.tables`), widened to a row of 256 steps a state so a step is one addition and one load, with the endings compiled in. The directory is copied into the module a megabyte at a time, so the scan holds about 3 MB, let go when it ends. The helpers that assemble a module, now with named blocks and 64-bit numbers, moved from `browser/aes.js` to `extractor/wasm-module.js`; the AES module's bytes are unchanged. Without WebAssembly, or for a filter with no tables, the walk stays in script. `test/directory-scan.test.js` checks it against script across the 1 MB pieces, for other words and endings, on broken directories, and on 60,000 records made to try every turn of `take()` and `checkEntryAt`.

Measured on the made-up archive, the `parse` stage, by turns: CLI 246–287 ms → 175–185 ms (four each, against the walk alone in WebAssembly; it was 260–273 ms in script); Chromium 158 `first-visit.js` 221–254 ms → 169–198 ms (five each; 245–262 ms in script); `test/perf/wasm-scan.js` under Node, the whole read 257–280 ms in script against 157–166 ms. The catalog hash was the same in every run, and the CLI's `--index-only` file is byte for byte the one `2ffd75e` writes. What is left: the copy into the module, 27–35 ms, and the walk itself, about 100 ms. The copy could only be saved by reading the directory into the module's memory in the first place, which the web worker cannot do (`FileReaderSync` hands back a new buffer), so it was left; the desktop app and the CLI could, for about 30 ms.

Measured in trials; none is built into the players. In the order I would take them:

1. **Parsing the directory while it is hashed.** `open` in `browser/archive-session.js` waits for the hash with the worker's thread idle, and `parse` now takes about as long as `hash`. Starting the parse before the wait would make a first-visit build cost the longer of the two, not their sum: up to 0.25 s saved. The risk is the saved and published paths, which need no parse: where script is slow next to hashing, `open` would answer later than it does today. Decide from a real profile (step 1 above).
2. **Letting the directory go once an index is built (web).** The worker keeps the archive, and so the directory's bytes, in case `index` is called again. Dropping it after the catalog is built would give back about 330 MB for the rest of the visit, at the price of reading the directory again on a second `index` of the same file; `indexable()` already does that when the directory is gone. The maintainer said keeping the bytes is fine, so this is a choice, not a fix.
3. **A byte test for the research filter.** `--keep-research` uses a filter with no byte test (`archiveFilter(false)` in `extractor/cli-options.js`), so that run still makes every name in the directory and keeps no recording by number. It is the slowest way to open an archive and the least used.

## Tried and dropped

So that nobody spends an afternoon on them again:

| Idea | What happened |
| --- | --- |
| AES rewritten in plain script | No faster than the library it was to replace: about 60 MB/s against its 65–95 MB/s. The WebAssembly function measured 3.3 times the library in the same sitting. (`test/perf/aes.js` times it beside Node's own; the megabytes a second it prints have ranged from 170 to 320 with what else the machine was doing.) |
| A name matcher that looks at first letters, then checks words | Saved 0.1 s; the letters words begin with are too common. The table-driven one in `name-test.js` saved about 0.4 s. |
| Testing an XML file's bytes for the words, instead of making a string | Slower than the string and regular expression on the desktop (95 ms against 18 ms for 20 MB), and barely faster in the worker. The browser's decoder, now in `browser/latin1.js`, was the better route. |
| Reading with several workers, or many reads at once | 1,700 reads of 70 KB in Chromium: one worker 630–750 ms, the same reads all asked for at once 616–726 ms, four workers 439–553 ms, eight no better than four. The browser makes them one after another. |
| A dedicated reader thread, or a WebAssembly module that reads the file | WebAssembly cannot open files, and the cost is the round trip per read, not the thread making it. Fewer, larger reads is the lever (see the read costs in [Profiling the index](developing.md#profiling-the-index)). |
| A hash table for the numbered recordings | Fine on honest numbers, minutes on numbers chosen to collide. Replaced in `9023b3c`. |

Already native or WebAssembly, so nothing to gain: SHA-256, Zstandard, audio decoding (vgmstream), encoding (ffmpeg).

## Checking a change without a real archive

The scripts are in `test/perf/`, with the commands in [Measuring without a real archive](developing.md#measuring-without-a-real-archive). How they were used for the numbers above:

- **A game-shaped archive**, from `make-archive.js`. An archive with a small directory hides the directory's costs entirely, which is how the 0.84 s figure came about.
- **Three builds side by side.** The old indexer (a checkout of `2ffd75e`), the code before the change, and the code after, each built with `npm run build` and served by `first-visit.js --site <its dist/web> --port <its own>`, so each keeps its own saved indexes.
- **The same catalog.** `first-visit.js` prints a hash of the catalog the page built; the three must agree. For the CLI, the files `--index-only` writes are compared by hash. The desktop path is `test/desktop-index.test.js`.
- **By turns, several times.** One run of each build, then again: a build's own runs differ by more than some of the changes saved.
- **Chromium:** by hand, the address `first-visit.js` prints, each run in a new tab with the last one closed first. The browser has room for only one or two fetched archives of this size, and a run that finds none says so.
- **Firefox:** `first-visit.js --firefox`, headless on an empty profile of its own each run, which leaves any Firefox already open alone.
- **The directory alone:** `directory.js`, under Node's `Buffer` and the web worker's, which do not cost the same.

## Where things are

| For | Look in |
| --- | --- |
| The index's steps, shared by all three players | `extractor/catalog.js`, `discovery.js`, `recordings.js` |
| The directory: walking it, testing names, keeping recordings by number | `extractor/central-directory.js`, `directory-scan.js`, `name-test.js`, `numbered-names.js`, `p4k-entry.js` |
| Reading entries in few reads | `extractor/archive-entry.js`, `gathered-reads.js` |
| The web worker's steps, runnable under Node | `browser/archive-session.js`; its wiring in `browser/archive-worker.js` |
| Which index a picked archive opens with | `browser/archive-index.js`, `browser/published.js`, `browser/start.js` |
| Stage timing | `extractor/profile.js` |
| Tests of the above | `test/archive-reads.test.js`, `archive-session.test.js`, `archive-index.test.js`, `numbered-names.test.js`, `name-test.test.js`, `aes.test.js`, `gathered-reads.test.js`, `recording-heads.test.js`, `bank-scan.test.js`, `directory-scan.test.js` |
