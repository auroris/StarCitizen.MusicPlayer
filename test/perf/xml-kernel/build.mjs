// Builds kernel.wasm from kernel.c with clang, for wasm32, no libc, no
// runtime. The .wasm is committed, so nothing else needs a compiler.
//
//   node test/perf/xml-kernel/build.mjs
//
// CLANG names the compiler; by default LLVM's Windows install. Built with
// clang 23.1.7 (LLVM's Windows release, installed with
// `winget install --id LLVM.LLVM -e`); another version may give other bytes.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const clang = process.env.CLANG ?? (process.platform === "win32" ? "C:\\Program Files\\LLVM\\bin\\clang.exe" : "clang");
if (path.isAbsolute(clang) && !existsSync(clang)) {
  console.error(`No clang at ${clang}: install LLVM, or name it with CLANG.`);
  process.exit(2);
}
console.log(execFileSync(clang, ["--version"], { encoding: "utf8" }).split("\n")[0]);
execFileSync(clang, [
  "--target=wasm32", "-nostdlib", "-O3", "-flto",
  "-fno-builtin", "-ffreestanding",
  "-Wall", "-Wextra", "-Werror",
  "-Wl,--no-entry", "-Wl,--export-dynamic", "-Wl,--strip-all", "-Wl,--lto-O3",
  // The script lays out its buffers from heap() on, and grows memory itself.
  "-Wl,--initial-memory=1048576", "-Wl,-z,stack-size=65536",
  "-o", path.join(here, "kernel.wasm"), path.join(here, "kernel.c"),
], { stdio: "inherit" });
console.log("Wrote " + path.join(here, "kernel.wasm"));
