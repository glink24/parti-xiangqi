import { build as esbuild } from "esbuild";
import { defineConfig, type Plugin } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

function partiWorker(): Plugin {
  return {
    name: "parti-worker",
    async closeBundle() {
      const outfile = resolve("dist/room.worker.js");
      await esbuild({
        entryPoints: [resolve("src/worker.ts")],
        outfile,
        bundle: true,
        format: "esm",
        target: "es2022",
        external: ["@parti/worker-sdk"],
        minifyIdentifiers: false,
        minifySyntax: true,
        minifyWhitespace: true,
      });
      const source = await readFile(outfile, "utf8");
      const canonicalSource = source.replace(
        /^import\{defineRoom\}from["']@parti\/worker-sdk["'];?/,
        "import { defineRoom } from '@parti/worker-sdk';\n",
      );
      await writeFile(
        outfile,
        canonicalSource.replace(
          /export\{([^}]+)\s+as\s+default\};?\s*$/,
          "export default $1;",
        ),
      );
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [partiWorker()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    target: "es2022",
  },
});
