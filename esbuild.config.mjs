import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";

const production = process.argv[2] === "production";

/** Local time, not UTC: this is read next to file timestamps in a file manager. */
function buildStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}


const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  // `obsidian` and the Node builtins are supplied by the host at runtime.
  // Nothing else should end up bundled here: a Node-only package would
  // silently break the plugin on mobile.
  external: ["obsidian", "electron", ...builtins],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js",
  minify: production,
  // Stamped into the bundle so `main.js` differs on every build. Obsidian Sync
  // has nothing to carry when a rebuild produces a byte-identical file, which
  // is exactly the trap hit on 2026-09-04.
  define: {
    __BUILD_STAMP__: JSON.stringify(buildStamp()),
  },
});

if (production) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}
