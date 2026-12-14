
import fs from "node:fs";
import assert from "node:assert/strict";

const code = fs
  .readFileSync(new URL("../src/entry.mjs", import.meta.url), "utf8")
  .replace(
    "import { awaitOperation } from 'echo:plugin-sdk';",
    "const awaitOperation = (value) => Promise.resolve(value);",
  );
const { activate } = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);

const audioFile = {
  grantId: "music-grant",
  revision: "rev-1",
  path: "Artist/Track.flac",
};

function makeSnapshot(overrides = {}) {
  return {
    id: "download-1",
    name: "Artist - Track",
    state: "completed",
    sourceKey: "echo-music-download-next:ABC123:higher",
    target: audioFile,
    result: { file: audioFile, bytes: 4096 },
    canPause: false,
    canResume: false,
    canRetry: false,
    ...overrides,
  };
}

async function createHarness(options = {}) {
  const commands = {};
  const deleted = [];
  const removed = [];
  const persisted = [];
  const snapshot = options.snapshot || makeSnapshot();
  const grant = {
    id: "music-grant",
    file: { grantId: "music-grant", revision: "rev-1", path: "" },
    kind: "directory",
    access: "read-write",
    available: true,
    revoked: false,
  };
  let state = null;
  const ctx = {
    active: true,
    onDispose() {},
    registerCommand(name, callback) { commands[name] = callback; },
    ui: {
      setState(value) { state = value; },
      registerPage() { return true; },
      registerSidebarItem() { return true; },
      registerSongMenuItem() { return true; },
      registerPlayerbarAction() { return true; },
    },
    io: {
      readValue(key) {
        if (key === "settings") return options.settings || {};
        if (key === "directoryId") return "music-grant";
        if (key === "directoryLabel") return "Music";
        return {};
      },
      writeValue(key, value) {
        persisted.push({ key, value: structuredClone(value) });
        return Promise.resolve();
      },
    },
    files: {
      listGrants() { return [grant]; },
      deleteFile(file) {
        deleted.push(file.path);
        if (options.deleteError && options.deleteError(file)) {
          return Promise.reject(Object.assign(new Error("Access denied"), { code: "PermissionDenied" }));
        }
        return Promise.resolve();
      },
    },
    downloads: {
      list() { return [snapshot]; },
      get(id) { assert.equal(id, snapshot.id); return snapshot; },
      remove(id) { removed.push(id); return Promise.resolve(); },
    },
    playlist: { snapshot: [] },
    player: { snapshot: {}, hasTrack: false },
    kugou: { request() { throw new Error("Unexpected Kugou request in delete test"); } },
    toast: { info() {}, success() {}, warning() {} },
  };
  await activate(ctx);
  return { commands, deleted, removed, persisted, get state() { return state; } };
}

await (async function testDefaultKeepsLocalFiles() {
  const h = await createHarness();
  assert.equal(h.state.deleteLocalOnRemove, false);
  await h.commands["download.remove"]({ id: "download-1" });
  assert.deepEqual(h.deleted, []);
  assert.deepEqual(h.removed, ["download-1"]);
})();

await (async function testEnabledDeletesAudioAndSidecars() {
  const h = await createHarness({ settings: { deleteLocalOnRemove: true } });
  await h.commands["download.remove"]({ id: "download-1" });
  assert.deepEqual(h.deleted, [
    "Artist/Track.flac",
    "Artist/Track.lrc",
    "Artist/Track.jpg",
    "Artist/Track.jpeg",
    "Artist/Track.png",
    "Artist/Track.webp",
  ]);
  assert.deepEqual(h.removed, ["download-1"]);
})();

await (async function testSettingCanBeEnabledAndPersisted() {
  const h = await createHarness();
  await h.commands["download.settings"]({ deleteLocalOnRemove: true });
  assert.equal(h.state.deleteLocalOnRemove, true);
  assert.equal(h.persisted.at(-1).value.deleteLocalOnRemove, true);
  await h.commands["download.remove"]({ id: "download-1" });
  assert.equal(h.deleted[0], "Artist/Track.flac");
})();

await (async function testExplicitFalseProtectsAutomaticCleanup() {
  const h = await createHarness({ settings: { deleteLocalOnRemove: true } });
  await h.commands["download.remove"]({ id: "download-1", deleteLocal: false });
  assert.deepEqual(h.deleted, []);
  assert.deepEqual(h.removed, ["download-1"]);
})();

await (async function testIncompleteTasksNeverDeleteTargetFiles() {
  const h = await createHarness({
    settings: { deleteLocalOnRemove: true },
    snapshot: makeSnapshot({ state: "failed", result: null }),
  });
  await h.commands["download.remove"]({ id: "download-1" });
  assert.deepEqual(h.deleted, []);
  assert.deepEqual(h.removed, ["download-1"]);
})();

await (async function testDeleteFailurePreservesHistoryRecord() {
  const h = await createHarness({
    settings: { deleteLocalOnRemove: true },
    deleteError: (file) => file.path.endsWith(".lrc"),
  });
  await assert.rejects(
    h.commands["download.remove"]({ id: "download-1" }),
    /删除本地文件失败/,
  );
  assert.deepEqual(h.deleted, ["Artist/Track.flac", "Artist/Track.lrc"]);
  assert.deepEqual(h.removed, []);
})();

console.log("PASS: local-file deletion policy, sidecars, safety defaults and failure handling");
