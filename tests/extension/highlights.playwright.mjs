import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../apps/web/node_modules/playwright-core/index.mjs";

const SHARED_JS_PATH = fileURLToPath(
  new URL("../../apps/extension/lib/shared.js", import.meta.url)
);
const HIGHLIGHTS_JS_PATH = fileURLToPath(
  new URL("../../apps/extension/content/highlights.js", import.meta.url)
);
const CONTENT_CSS_PATH = fileURLToPath(
  new URL("../../apps/extension/content.css", import.meta.url)
);

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const cacheRoot = join(process.env.HOME || "", ".cache", "ms-playwright");
  if (!existsSync(cacheRoot)) return null;
  const dirs = readdirSync(cacheRoot)
    .filter((d) => d.startsWith("chromium-") || d.startsWith("chromium_headless_shell-"))
    .sort((a, b) => {
      const aPrimary = a.startsWith("chromium-") ? 0 : 1;
      const bPrimary = b.startsWith("chromium-") ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.localeCompare(a);
    });
  for (const dir of dirs) {
    for (const candidate of [
      "chrome-linux64/chrome",
      "chrome-linux/chrome",
      "chrome-headless-shell-linux64/chrome-headless-shell",
      "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
    ]) {
      const exe = join(cacheRoot, dir, candidate);
      if (existsSync(exe)) return exe;
    }
  }
  return null;
}

const sharedJs = readFileSync(SHARED_JS_PATH, "utf8");
const highlightsJs = readFileSync(HIGHLIGHTS_JS_PATH, "utf8");
const contentCss = readFileSync(CONTENT_CSS_PATH, "utf8");

let browser;

test.before(async () => {
  const executablePath = findChromium();
  assert.ok(executablePath, "Chromium binary not found in ~/.cache/ms-playwright");
  browser = await chromium.launch({ executablePath, headless: true });
});

test.after(async () => {
  await browser?.close();
});

async function setupFixturePage(html) {
  const page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${contentCss}</style></head><body>${html}</body></html>`);
  await page.addScriptTag({ content: sharedJs });
  await page.addScriptTag({ content: highlightsJs });
  return page;
}

test("cross-element capture, wrap, duplicate-restore guard, clear & restore, and clean unwrap", async () => {
  const originalTargetHtml =
    "Before <em>Software that respects</em> you <strong>saves what matters</strong> and gets out.";
  const originalText =
    "Before Software that respects you saves what matters and gets out.";

  const page = await setupFixturePage(
    `<div id="amethyst-ext-root">Ignored extension UI</div><article id="article"><p id="target">${originalTargetHtml}</p></article><script>window.__ignored = "script text";</script><style>.ignored { color: red; }</style><noscript>noscript text</noscript>`
  );

  try {
    const res = await page.evaluate((origHtml) => {
      const target = document.getElementById("target");
      const emText = target.querySelector("em").firstChild;
      const strongText = target.querySelector("strong").firstChild;

      const range = document.createRange();
      range.setStart(emText, 0);
      range.setEnd(strongText, strongText.nodeValue.length);

      const descriptor = globalThis.AmethystHighlights.captureDescriptorFromRange(range);
      const firstMark = globalThis.AmethystHighlights.wrapRange(range, {
        highlightId: "hl-1",
        collectionTitle: "Reading",
      });

      const marksAfterWrap = Array.from(
        document.querySelectorAll('mark.amethyst-saved-mark[data-amethyst-id="hl-1"]')
      ).map((m) => m.textContent);
      const pillsAfterWrap = document.querySelectorAll(".amethyst-saved-pill");
      const pillAfterFinalMark =
        document.querySelectorAll('mark.amethyst-saved-mark[data-amethyst-id="hl-1"]')[
          marksAfterWrap.length - 1
        ]?.nextElementSibling === pillsAfterWrap[0];
      const foundBeforeRestore = globalThis.AmethystHighlights.findHighlightById("hl-1");

      const record = {
        highlightId: "hl-1",
        collectionTitle: "Reading",
        ...descriptor,
      };

      const duplicateRestoreCount = globalThis.AmethystHighlights.restoreHighlights([record]);
      const pillCountAfterDupRestore = document.querySelectorAll(".amethyst-saved-pill").length;

      // Attempt duplicate wrap on an already-marked range with another ID
      const dupRange = document.createRange();
      const firstExistingMark = document.querySelector('mark[data-amethyst-id="hl-1"]');
      dupRange.selectNodeContents(firstExistingMark);
      const dupWrapResult = globalThis.AmethystHighlights.wrapRange(dupRange, {
        highlightId: "hl-dup",
      });
      const nestedMarks = document.querySelectorAll("mark mark").length;
      const pillCountAfterDupWrap = document.querySelectorAll(".amethyst-saved-pill").length;

      // Clear DOM back to original HTML and restore
      target.innerHTML = origHtml;
      const marksAfterReset = document.querySelectorAll(".amethyst-saved-mark").length;
      const restoredCount = globalThis.AmethystHighlights.restoreHighlights([record]);

      const marksAfterRestore = Array.from(
        document.querySelectorAll('mark.amethyst-saved-mark[data-amethyst-id="hl-1"]')
      ).map((m) => m.textContent);
      const emMarkText = target.querySelector("em mark")?.textContent || null;
      const strongMarkText = target.querySelector("strong mark")?.textContent || null;
      const pillCountAfterRestore = document.querySelectorAll(
        'sup.amethyst-saved-pill[data-amethyst-pill="hl-1"]'
      ).length;
      const pillAttrs = (() => {
        const p = document.querySelector('sup.amethyst-saved-pill[data-amethyst-pill="hl-1"]');
        return p
          ? {
              text: p.textContent,
              role: p.getAttribute("role"),
              tabindex: p.getAttribute("tabindex"),
            }
          : null;
      })();

      // Remove highlight and confirm clean unwrap + normalization
      const removed = globalThis.AmethystHighlights.removeHighlight("hl-1");
      const removedAgain = globalThis.AmethystHighlights.removeHighlight("hl-1");
      const marksAfterRemove = document.querySelectorAll(".amethyst-saved-mark").length;
      const pillsAfterRemove = document.querySelectorAll(".amethyst-saved-pill").length;
      const foundAfterRemove = globalThis.AmethystHighlights.findHighlightById("hl-1");
      const finalTextContent = target.textContent;
      const emChildCount = target.querySelector("em").childNodes.length;
      const strongChildCount = target.querySelector("strong").childNodes.length;

      return {
        descriptor,
        firstMarkTag: firstMark?.tagName || null,
        firstMarkId: firstMark?.dataset?.amethystId || null,
        foundMatchesFirst: foundBeforeRestore === firstMark,
        marksAfterWrap,
        pillCountAfterWrap: pillsAfterWrap.length,
        pillAfterFinalMark,
        duplicateRestoreCount,
        pillCountAfterDupRestore,
        dupWrapResultIsNull: dupWrapResult === null,
        nestedMarks,
        pillCountAfterDupWrap,
        marksAfterReset,
        restoredCount,
        marksAfterRestore,
        emMarkText,
        strongMarkText,
        pillCountAfterRestore,
        pillAttrs,
        removed,
        removedAgain,
        marksAfterRemove,
        pillsAfterRemove,
        foundAfterRemoveIsNull: foundAfterRemove === null,
        finalTextContent,
        emChildCount,
        strongChildCount,
      };
    }, originalTargetHtml);

    assert.deepEqual(res.descriptor, {
      exact: "Software that respects you saves what matters",
      prefix: "Before ",
      suffix: " and gets out.",
    });
    assert.equal(res.firstMarkTag, "MARK");
    assert.equal(res.firstMarkId, "hl-1");
    assert.equal(res.foundMatchesFirst, true);
    assert.equal(res.marksAfterWrap.join(""), "Software that respects you saves what matters");
    assert.equal(res.marksAfterWrap.length, 3);
    assert.equal(res.pillCountAfterWrap, 1);
    assert.equal(res.pillAfterFinalMark, true);
    assert.equal(res.duplicateRestoreCount, 0);
    assert.equal(res.pillCountAfterDupRestore, 1);
    assert.equal(res.dupWrapResultIsNull, true);
    assert.equal(res.nestedMarks, 0);
    assert.equal(res.pillCountAfterDupWrap, 1);
    assert.equal(res.marksAfterReset, 0);
    assert.equal(res.restoredCount, 1);
    assert.deepEqual(res.marksAfterRestore, res.marksAfterWrap);
    assert.equal(res.emMarkText, "Software that respects");
    assert.equal(res.strongMarkText, "saves what matters");
    assert.equal(res.pillCountAfterRestore, 1);
    assert.deepEqual(res.pillAttrs, { text: "saved", role: "button", tabindex: "0" });
    assert.equal(res.removed, true);
    assert.equal(res.removedAgain, false);
    assert.equal(res.marksAfterRemove, 0);
    assert.equal(res.pillsAfterRemove, 0);
    assert.equal(res.foundAfterRemoveIsNull, true);
    assert.equal(res.finalTextContent, originalText);
    assert.equal(res.emChildCount, 1);
    assert.equal(res.strongChildCount, 1);
  } finally {
    await page.close();
  }
});

test("TextQuote context scoring disambiguates duplicate occurrences and ignores existing saved pills", async () => {
  const page = await setupFixturePage(`
    <article id="multi">
      <p id="p1">First case where someone saves what matters in passing.</p>
      <p id="p2">Middle case where Software that respects you saves what matters and gets out quietly.</p>
      <p id="p3">Final case where anyone saves what matters later on.</p>
    </article>
  `);

  try {
    const res = await page.evaluate(() => {
      const p2 = document.getElementById("p2");
      const textNode = p2.firstChild;
      const targetStr = "saves what matters";
      const idx = textNode.nodeValue.indexOf(targetStr);

      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + targetStr.length);
      const desc = globalThis.AmethystHighlights.captureDescriptorFromRange(range);

      // Capture a second descriptor in the same paragraph before mutating
      const adjStr = "Software that respects";
      const adjIdx = textNode.nodeValue.indexOf(adjStr);
      const adjRange = document.createRange();
      adjRange.setStart(textNode, adjIdx);
      adjRange.setEnd(textNode, adjIdx + adjStr.length);
      const adjDesc = globalThis.AmethystHighlights.captureDescriptorFromRange(adjRange);

      const restoredFirst = globalThis.AmethystHighlights.restoreHighlights([
        { highlightId: "hl-ctx", ...desc },
      ]);
      const p1Marks = document.querySelectorAll("#p1 mark").length;
      const p2Marks = Array.from(document.querySelectorAll("#p2 mark")).map((m) => m.textContent);
      const p3Marks = document.querySelectorAll("#p3 mark").length;

      // Restore adjacent highlight + unmatched highlight while first highlight & pill are present
      const restoredSecond = globalThis.AmethystHighlights.restoreHighlights([
        { highlightId: "hl-adj", ...adjDesc },
        {
          highlightId: "hl-missing",
          exact: "completely missing passage",
          prefix: "none",
          suffix: "none",
        },
      ]);

      const adjMarkText = document.querySelector('mark[data-amethyst-id="hl-adj"]')?.textContent || null;

      // Unwrap both and verify exact original text
      globalThis.AmethystHighlights.removeHighlight("hl-ctx");
      globalThis.AmethystHighlights.removeHighlight("hl-adj");

      return {
        desc,
        restoredFirst,
        p1Marks,
        p2Marks,
        p3Marks,
        restoredSecond,
        adjMarkText,
        p2RestoredText: p2.textContent,
        p2ChildCount: p2.childNodes.length,
      };
    });

    assert.equal(res.desc.exact, "saves what matters");
    assert.ok(res.desc.prefix.endsWith("Software that respects you "));
    assert.ok(res.desc.suffix.startsWith(" and gets out quietly."));
    assert.equal(res.restoredFirst, 1);
    assert.equal(res.p1Marks, 0);
    assert.deepEqual(res.p2Marks, ["saves what matters"]);
    assert.equal(res.p3Marks, 0);
    assert.equal(res.restoredSecond, 1);
    assert.equal(res.adjMarkText, "Software that respects");
    assert.equal(
      res.p2RestoredText,
      "Middle case where Software that respects you saves what matters and gets out quietly."
    );
    assert.equal(res.p2ChildCount, 1);
  } finally {
    await page.close();
  }
});

test("Element-anchored Range capture and content.css styles, focus-visible, and motion constraints", async () => {
  assert.doesNotMatch(contentCss, /transition\s*:\s*all\b/i);
  assert.doesNotMatch(contentCss, /transition[^;]*\b(width|height|top|left)\b/i);
  assert.doesNotMatch(
    contentCss,
    /transition-property\s*:\s*(?!(?:none|transform|opacity)(?:\s*,\s*(?:transform|opacity))*\s*;)/i
  );
  const transitionMatches = [...contentCss.matchAll(/transition\s*:\s*([^;]+);/gi)];
  assert.ok(transitionMatches.length > 0, "expected explicit transition rule");
  for (const [, rawValue] of transitionMatches) {
    const trimmed = rawValue.trim().toLowerCase();
    if (trimmed === "none") continue;
    const withoutParens = trimmed.replace(/\([^)]*\)/g, "");
    for (const part of withoutParens.split(",")) {
      const prop = part.trim().split(/\s+/)[0];
      assert.ok(
        prop === "transform" || prop === "opacity",
        `disallowed CSS transition property "${prop}" in "${rawValue.trim()}"`
      );
    }
  }
  assert.match(contentCss, /#amethyst-ext-root\s*\{[^}]*all\s*:\s*initial/i);
  assert.match(contentCss, /\.amethyst-saved-pill:focus-visible/);
  assert.match(contentCss, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/);

  const page = await setupFixturePage(
    `<div id="amethyst-ext-root" style="display:none"></div><p id="target" style="font-family: Georgia, serif; color: rgb(26, 26, 28);">Before <em>Software that respects</em> you.</p>`
  );

  try {
    const wrapInfo = await page.evaluate(() => {
      const em = document.querySelector("#target em");
      const range = document.createRange();
      range.selectNodeContents(em);
      const desc = globalThis.AmethystHighlights.captureDescriptorFromRange(range);
      const mark = globalThis.AmethystHighlights.wrapRange(range, {
        highlightId: "hl-css",
      });
      const pill = document.querySelector('sup.amethyst-saved-pill[data-amethyst-pill="hl-css"]');
      const markStyle = getComputedStyle(mark);
      const pillStyle = getComputedStyle(pill);
      return {
        desc,
        markBg: markStyle.backgroundColor,
        markRadius: markStyle.borderTopLeftRadius,
        pillBg: pillStyle.backgroundColor,
        pillColor: pillStyle.color,
        pillFontSize: pillStyle.fontSize,
        pillFontWeight: pillStyle.fontWeight,
        pillCursor: pillStyle.cursor,
        pillFontStyle: pillStyle.fontStyle,
        pillPosition: pillStyle.position,
        pillTop: pillStyle.top,
      };
    });

    assert.equal(wrapInfo.desc.exact, "Software that respects");
    assert.equal(wrapInfo.desc.prefix, "Before ");
    assert.equal(wrapInfo.desc.suffix, " you.");
    assert.equal(wrapInfo.markBg, "rgba(250, 204, 21, 0.45)");
    assert.equal(wrapInfo.markRadius, "2px");
    assert.equal(wrapInfo.pillBg, "rgb(59, 130, 246)");
    assert.equal(wrapInfo.pillColor, "rgb(255, 255, 255)");
    assert.equal(wrapInfo.pillFontSize, "10px");
    assert.equal(wrapInfo.pillFontWeight, "700");
    assert.equal(wrapInfo.pillCursor, "pointer");
    assert.equal(wrapInfo.pillFontStyle, "normal");
    assert.equal(wrapInfo.pillPosition, "static");
    assert.equal(wrapInfo.pillTop, "auto");

    await page.keyboard.press("Tab");
    const focusInfo = await page.evaluate(() => {
      const active = document.activeElement;
      const style = active ? getComputedStyle(active) : null;
      return {
        tagName: active?.tagName || null,
        pillId: active?.dataset?.amethystPill || null,
        outlineStyle: style?.outlineStyle || null,
      };
    });

    assert.equal(focusInfo.tagName, "SUP");
    assert.equal(focusInfo.pillId, "hl-css");
    assert.notEqual(focusInfo.outlineStyle, "none");
  } finally {
    await page.close();
  }
});

test("partial mid-node cross-element slice splits and normalizes cleanly", async () => {
  const originalHtml =
    "Before <em>Software that respects</em> you <strong>saves what matters</strong> and gets out.";
  const originalText =
    "Before Software that respects you saves what matters and gets out.";

  const page = await setupFixturePage(`<p id="target">${originalHtml}</p>`);
  try {
    const res = await page.evaluate(() => {
      const target = document.getElementById("target");
      const emText = target.querySelector("em").firstChild;
      const strongText = target.querySelector("strong").firstChild;

      const range = document.createRange();
      range.setStart(emText, emText.nodeValue.indexOf("respects"));
      range.setEnd(strongText, "saves".length);

      const desc = globalThis.AmethystHighlights.captureDescriptorFromRange(range);
      globalThis.AmethystHighlights.wrapRange(range, { highlightId: "hl-mid" });

      const wrappedText = Array.from(
        document.querySelectorAll('mark[data-amethyst-id="hl-mid"]')
      )
        .map((m) => m.textContent)
        .join("");

      const pill = document.querySelector('[data-amethyst-pill="hl-mid"]');
      const emBeforeText = target.querySelector("em").firstChild.nodeValue;
      const strongAfterText = pill.nextSibling.nodeValue;

      const removed = globalThis.AmethystHighlights.removeHighlight("hl-mid");
      return {
        desc,
        wrappedText,
        emBeforeText,
        strongAfterText,
        removed,
        restoredText: target.textContent,
        emChildCount: target.querySelector("em").childNodes.length,
        strongChildCount: target.querySelector("strong").childNodes.length,
      };
    });

    assert.deepEqual(res.desc, {
      exact: "respects you saves",
      prefix: "Before Software that ",
      suffix: " what matters and gets out.",
    });
    assert.equal(res.wrappedText, "respects you saves");
    assert.equal(res.emBeforeText, "Software that ");
    assert.equal(res.strongAfterText, " what matters");
    assert.equal(res.removed, true);
    assert.equal(res.restoredText, originalText);
    assert.equal(res.emChildCount, 1);
    assert.equal(res.strongChildCount, 1);
  } finally {
    await page.close();
  }
});

test("restoreHighlights with matchUrl: true normalizes hash/trailing-slash and skips non-matching URLs", async () => {
  const page = await setupFixturePage(
    `<article><p id="p1">Alpha sentence stays unmatched.</p><p id="p2">Beta sentence matches across hash.</p><p id="p3">Gamma sentence matches across slash.</p></article>`
  );

  try {
    const res = await page.evaluate(() => {
      const records = [
        {
          highlightId: "hl-other-url",
          url: "https://example.com/essays/different",
          exact: "Alpha sentence",
          prefix: "",
          suffix: " stays unmatched.",
        },
        {
          highlightId: "hl-hash-match",
          url: "https://example.com/essays/quiet#section-2",
          exact: "Beta sentence",
          prefix: "",
          suffix: " matches across hash.",
        },
        {
          highlightId: "hl-slash-match",
          url: "https://example.com/essays/quiet/",
          exact: "Gamma sentence",
          prefix: "",
          suffix: " matches across slash.",
        },
      ];

      const restoredCount = globalThis.AmethystHighlights.restoreHighlights(records, {
        matchUrl: true,
        currentUrl: "https://example.com/essays/quiet#top",
      });

      return {
        restoredCount,
        otherFound: globalThis.AmethystHighlights.findHighlightById("hl-other-url") !== null,
        hashFound: globalThis.AmethystHighlights.findHighlightById("hl-hash-match")?.textContent || null,
        slashFound:
          globalThis.AmethystHighlights.findHighlightById("hl-slash-match")?.textContent || null,
        pillCount: document.querySelectorAll(".amethyst-saved-pill").length,
      };
    });

    assert.equal(res.restoredCount, 2);
    assert.equal(res.otherFound, false);
    assert.equal(res.hashFound, "Beta sentence");
    assert.equal(res.slashFound, "Gamma sentence");
    assert.equal(res.pillCount, 2);
  } finally {
    await page.close();
  }
});
