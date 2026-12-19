// Check for help before a tool starts or its prerequisite build replaces files.
import { spawnSync } from "node:child_process";
import { showHelp } from "./help.ts";

// Run the Node entry points directly so arguments survive spaces on Windows and Linux.
function run(...args: string[]) {
  const result = spawnSync(process.execPath, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const [tool, ...args] = process.argv.slice(2);
switch (tool) {
  case "electron":
    showHelp("desktop");
    run("node_modules/electron/cli.js", ...args);
    break;
  case "electron-builder":
    showHelp(args.includes("--win") ? "release:windows" : "release:linux");
    run("browser/build-renderer.ts");
    run("node_modules/electron-builder/cli.js", ...args);
    break;
  case "--test":
    showHelp("test");
    run("--test", ...args);
    break;
  case "playwright":
    showHelp("test:browser");
    run("browser/build.js");
    run("node_modules/@playwright/test/cli.js", ...args);
    break;
  case "tsc":
    showHelp("typecheck");
    run("node_modules/typescript/bin/tsc", ...args);
    break;
  default:
    throw Error("Unknown tool " + tool);
}
