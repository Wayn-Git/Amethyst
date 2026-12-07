// Amethyst Browser Extension - Shared Pure Helpers

(function (root) {
  "use strict";

  /**
   * Normalize a URL into a canonical comparison key by stripping hash
   * fragments and removing a trailing slash on non-root paths.
   */
  function normalizeUrlKey(rawUrl) {
    if (typeof rawUrl !== "string") return "";
    const trimmed = rawUrl.trim();
    if (!trimmed) return "";

    try {
      const parsed = new URL(trimmed);
      parsed.hash = "";
      if (parsed.pathname.length > 1) {
        parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
      }
      return parsed.toString();
    } catch {
      const withoutHash = trimmed.split("#")[0];
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]+\/$/.test(withoutHash)) {
        return withoutHash;
      }
      return withoutHash.replace(/\/+$/, "") || withoutHash;
    }
  }

  /**
   * Extract an item ID from either a top-level `{ id }` response
   * or a legacy wrapped `{ item: { id } }` response.
   */
  function extractItemId(apiResponse) {
    if (!apiResponse || typeof apiResponse !== "object") return null;
    if (apiResponse.id !== undefined && apiResponse.id !== null && apiResponse.id !== "") {
      return apiResponse.id;
    }
    if (
      apiResponse.item &&
      typeof apiResponse.item === "object" &&
      apiResponse.item.id !== undefined &&
      apiResponse.item.id !== null &&
      apiResponse.item.id !== ""
    ) {
      return apiResponse.item.id;
    }
    return null;
  }

  /**
   * Parse tag input into normalized, lowercase, deduplicated tag names.
   */
  function parseTagInput(raw) {
    if (Array.isArray(raw)) {
      return parseTagInput(raw.join(" "));
    }
    if (typeof raw !== "string") return [];
    const seen = new Set();
    const out = [];
    for (const token of raw.split(/[\s,]+/)) {
      const clean = token.trim().replace(/^#+/, "").toLowerCase();
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  /**
   * Shape a POST /api/library capture payload for Note, Highlight, or Quote mode.
   */
  function buildCapturePayload({
    mode = "note",
    selectionText = "",
    pageUrl = "",
    pageTitle = "",
    siteName = "",
    tags = [],
    collectionId = null,
    collectionTitle = "",
    quickNote = "",
  } = {}) {
    const normalizedMode = String(mode || "note").trim().toLowerCase() || "note";
    const selection = String(selectionText || "").trim();
    const url = String(pageUrl || "").trim();
    const titleText = String(pageTitle || "").trim();
    const site = String(siteName || "").trim();
    const noteText = String(quickNote || "").trim();
    const colTitle = String(collectionTitle || "").trim();

    const normalizedTags = parseTagInput(tags);
    if (normalizedMode === "highlight" && !normalizedTags.includes("highlight")) {
      normalizedTags.push("highlight");
    } else if (normalizedMode === "quote" && !normalizedTags.includes("quote")) {
      normalizedTags.push("quote");
    }

    let title = titleText || url || "Note";
    if (normalizedMode === "quote") {
      title = titleText ? `Quote: ${titleText}` : "Quote";
    } else if (normalizedMode === "highlight") {
      title = titleText ? `Highlight: ${titleText}` : "Highlight";
    }

    const bodyParts = [];
    if (noteText) {
      bodyParts.push(noteText);
    }
    if (selection) {
      if (normalizedMode === "quote" || normalizedMode === "highlight") {
        bodyParts.push(`> ${selection}`);
      } else {
        bodyParts.push(selection);
      }
    }

    const sourceLabel = titleText || site || url;
    if (url) {
      bodyParts.push(`Source: [${sourceLabel}](${url})`);
    } else if (sourceLabel) {
      bodyParts.push(`Source: ${sourceLabel}`);
    }

    const payload = {
      kind: "note",
      title,
      text: bodyParts.join("\n\n"),
      tags: normalizedTags,
      extra_data: {
        capture_mode: normalizedMode,
        source_url: url,
        source_title: titleText,
        site_name: site,
        selection_text: selection,
      },
    };

    if (noteText) {
      payload.notes = noteText;
      payload.extra_data.quick_note = noteText;
    } else if (url) {
      payload.notes = `Captured ${normalizedMode} from ${url}`;
    }

    if (
      collectionId !== undefined &&
      collectionId !== null &&
      String(collectionId).trim() !== "" &&
      typeof collectionId !== "boolean"
    ) {
      const numericId = Number(collectionId);
      payload.collection_id = Number.isFinite(numericId) ? numericId : collectionId;
    }
    if (colTitle) {
      payload.collection = colTitle;
      payload.extra_data.collection_title = colTitle;
    }

    return payload;
  }

  /**
   * Format an "Ask Amethyst" agent prompt with selection and source context.
   */
  function buildAskAgentPrompt({ selectionText = "", pageTitle = "", pageUrl = "" } = {}) {
    const selection = String(selectionText || "").trim();
    const title = String(pageTitle || "").trim();
    const url = String(pageUrl || "").trim();
    const sourceParts = [title, url].filter(Boolean);
    const sourceLine = sourceParts.length ? `From: ${sourceParts.join(" — ")}` : "";

    if (selection && sourceLine) {
      return `${sourceLine}\n\n> ${selection}\n\nExplain or analyze this passage.`;
    }
    if (selection) {
      return `> ${selection}\n\nExplain or analyze this passage.`;
    }
    return sourceLine;
  }

  /**
   * Escape HTML special characters for safe template interpolation.
   */
  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * Build a text-quote anchor descriptor with 32-character prefix and suffix.
   */
  function buildContextDescriptor(fullText, startOffset, endOffset) {
    const text = typeof fullText === "string" ? fullText : String(fullText ?? "");
    const len = text.length;
    const rawStart = Number.isFinite(startOffset) ? Math.trunc(startOffset) : 0;
    const rawEnd = Number.isFinite(endOffset) ? Math.trunc(endOffset) : rawStart;
    const start = Math.max(0, Math.min(len, rawStart));
    const end = Math.max(start, Math.min(len, rawEnd));

    return {
      exact: text.slice(start, end),
      prefix: text.slice(Math.max(0, start - 32), start),
      suffix: text.slice(end, Math.min(len, end + 32)),
    };
  }

  const api = {
    normalizeUrlKey,
    extractItemId,
    parseTagInput,
    buildCapturePayload,
    buildAskAgentPrompt,
    escapeHtml,
    buildContextDescriptor,
  };

  root.AmethystExtShared = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
