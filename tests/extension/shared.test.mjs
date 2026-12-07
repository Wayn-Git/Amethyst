import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shared = require("../../apps/extension/lib/shared.js");

test("extractItemId reads top-level id and legacy wrapped item.id", () => {
  assert.equal(shared.extractItemId({ id: 42, title: "Essay" }), 42);
  assert.equal(shared.extractItemId({ item: { id: 99 } }), 99);
  assert.equal(shared.extractItemId(null), null);
});

test("normalizeUrlKey strips hash fragments and trailing slash", () => {
  assert.equal(
    shared.normalizeUrlKey("https://example.com/essays/quiet/#section-2"),
    "https://example.com/essays/quiet"
  );
  assert.equal(
    shared.normalizeUrlKey("https://example.com/"),
    "https://example.com/"
  );
});

test("parseTagInput normalizes hashes, commas, whitespace, and duplicates", () => {
  assert.deepEqual(
    shared.parseTagInput("#Design, essays , #design  calm-ui"),
    ["design", "essays", "calm-ui"]
  );
});

test("buildCapturePayload shapes Note, Highlight, and Quote modes", () => {
  const base = {
    selectionText: "Software that respects you saves what matters.",
    pageUrl: "https://example.com/quiet",
    pageTitle: "Why quiet software wins",
    siteName: "Example Journal",
    tags: ["design"],
    collectionId: 7,
    collectionTitle: "Reading",
  };
  const note = shared.buildCapturePayload({ ...base, mode: "note" });
  assert.equal(note.kind, "note");
  assert.equal(note.collection_id, 7);
  assert.deepEqual(note.tags, ["design"]);
  assert.equal(note.extra_data.capture_mode, "note");
  assert.match(note.text, /Why quiet software wins/);

  const hl = shared.buildCapturePayload({ ...base, mode: "highlight" });
  assert.equal(hl.kind, "note");
  assert.deepEqual(hl.tags, ["design", "highlight"]);
  assert.equal(hl.extra_data.capture_mode, "highlight");

  const quote = shared.buildCapturePayload({ ...base, mode: "quote" });
  assert.equal(quote.kind, "note");
  assert.deepEqual(quote.tags, ["design", "quote"]);
  assert.equal(quote.extra_data.capture_mode, "quote");
});

test("buildAskAgentPrompt formats selection with source context", () => {
  const prompt = shared.buildAskAgentPrompt({
    selectionText: "Quiet software wins.",
    pageTitle: "Essay",
    pageUrl: "https://example.com/quiet",
  });
  assert.match(prompt, /Quiet software wins\./);
  assert.match(prompt, /https:\/\/example\.com\/quiet/);
});

test("manifest.json lists ordered content scripts and web_accessible_resources", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../../apps/extension/manifest.json", import.meta.url), "utf8")
  );
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.content_scripts[0].js, [
    "lib/shared.js",
    "content/highlights.js",
    "content/overlays.js",
    "content.js",
  ]);
  const war = manifest.web_accessible_resources?.[0]?.resources || [];
  assert.ok(war.includes("styles/tokens.css"));
});

test("escapeHtml escapes HTML special characters safely", () => {
  assert.equal(
    shared.escapeHtml('<script>alert("x" & \'y\')</script>'),
    "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;"
  );
  assert.equal(shared.escapeHtml(null), "");
});

test("buildContextDescriptor slices exact text and 32-char prefix/suffix", () => {
  const text = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const desc = shared.buildContextDescriptor(text, 36, 46);
  assert.equal(desc.exact, "ABCDEFGHIJ");
  assert.equal(desc.prefix.length, 32);
  assert.equal(desc.prefix, "456789abcdefghijklmnopqrstuvwxyz");
  assert.equal(desc.suffix, "KLMNOPQRSTUVWXYZ0123456789");
});

test("buildCapturePayload ignores whitespace-only collectionId", () => {
  const payload = shared.buildCapturePayload({
    mode: "note",
    selectionText: "Some passage",
    pageUrl: "https://example.com/quiet",
    pageTitle: "Quiet",
    collectionId: "   ",
  });
  assert.equal("collection_id" in payload, false);
});
