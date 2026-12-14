import fs from "node:fs";
import assert from "node:assert/strict";
const code = fs
  .readFileSync(new URL("../src/entry.mjs", import.meta.url), "utf8")
  .replace(
    "import { awaitOperation } from 'echo:plugin-sdk';",
    "const awaitOperation = (v)=>Promise.resolve(v);",
  );
const { activate } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
const commands = {},
  tracks = [],
  pages = [],
  requests = [],
  downloaded = [];
const grant = {
  id: "A",
  file: { grantId: "A", revision: "1", path: "" },
  kind: "directory",
  access: "read-write",
  available: true,
};
let state;
for (let i = 0; i < 503; i++)
  tracks.push({
    hash: "AA" + i,
    title: "Song-" + i,
    artist: "sample",
    albumId: "9",
    songId: "10",
  });
const ctx = {
  active: true,
  onDispose() {},
  registerCommand(k, cmd) {
    commands[k] = cmd;
  },
  ui: {
    setState(v) {
      state = v;
    },
    registerPage: () => true,
    registerSidebarItem: () => true,
    registerPlayerbarAction: () => true,
    registerSongMenuItem: () => true,
  },
  io: {
    readValue(key) {
      return key === "directoryId"
        ? "A"
        : key === "settings"
          ? { quality: "flac", writeLyrics: false }
          : undefined;
    },
    writeValue() {},
  },
  toast: { info() {}, success() {}, warning: console.warn },
  playlist: {
    snapshot: [
      { active: false, count: 9, key: "wrong" },
      { active: true, count: 503, key: "test" },
    ],
    tracks(k, off, n) {
      assert.equal(k, "test");
      pages.push(off);
      return tracks.slice(off, off + n);
    },
  },
  files: {
    listGrants() {
      return [grant];
    },
    listFiles() {
      return {
        entries: tracks
          .slice(0, 501)
          .map((t) => ({
            file: { ...grant.file, path: "sample - " + t.title + ".mp3" },
          })),
      };
    },
    stat() {
      return Promise.reject(
        Object.assign(new Error("missing"), { code: "NotFound" }),
      );
    },
  },
  kugou: {
    request(name, a) {
      if (name === "songPrivileges")
        return [
          {
            variants: [
              { quality: "high", level: 6, hash: "hires" },
              { quality: "flac", level: 5, hash: "flac" },
              { quality: "320", level: 4, hash: "hq" },
            ],
          },
        ];
      if (name === "playbackSource") {
        requests.push(a.hash);
        return a.quality === "flac"
          ? { urls: [] }
          : { urls: ["https://example.invalid/audio.mp3"] };
      }
      throw Error(name);
    },
  },
  downloads: {
    list() {
      return [];
    },
    start(options) {
      downloaded.push(options);
      const id = String(downloaded.length);
      const result = { file: options.target, bytes: 2048 };
      return {
        id,
        active: true,
        changed: { connect() {} },
        snapshot: {
          id,
          state: "completed",
          name: options.name,
          sourceKey: options.sourceKey,
          target: options.target,
          result,
        },
        wait: () => result,
      };
    },
  },
};
await activate(ctx);
const result = await commands["download.queue"]();
await new Promise((r) => setImmediate(r));
assert.deepEqual(pages, [0, 500]);
assert.deepEqual(result, { added: 2, skipped: 501 });
assert.deepEqual(requests.sort(), ["flac", "flac", "hq", "hq"]);
assert.equal(state.completedCount, 2);
assert.deepEqual(
  downloaded.map((d) => d.target.path),
  ["sample - Song-501.mp3", "sample - Song-502.mp3"],
);
console.log(
  "PASS: queue pagination, deduplication, quality fallback, file extensions and completion",
);
