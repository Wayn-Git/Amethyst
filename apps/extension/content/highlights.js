// Amethyst Browser Extension - Persistent Inline Highlights Engine

(function (root) {
  "use strict";

  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "TEXTAREA",
    "SELECT",
    "OPTION",
  ]);

  const INVALID_MARK_PARENTS = new Set([
    "UL",
    "OL",
    "DL",
    "TABLE",
    "THEAD",
    "TBODY",
    "TFOOT",
    "TR",
    "COLGROUP",
  ]);

  function getShared() {
    return root.AmethystExtShared || {};
  }

  function normalizeHighlightId(value) {
    if (value === undefined || value === null || value === "") return "";
    return String(value);
  }

  function escapeSelectorValue(value) {
    const str = String(value);
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(str);
    }
    return str.replace(/["\\]/g, "\\$&");
  }

  function isInsideRoot(node, rootEl) {
    let cur = node;
    while (cur) {
      if (cur === rootEl) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function shouldSkipElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.id === "amethyst-ext-root") return true;
    return Boolean(el.classList && el.classList.contains("amethyst-saved-pill"));
  }

  /**
   * Walk text nodes inside rootEl (defaulting to document.body) and build
   * a linear character-offset map for capture and TextQuote resolution.
   */
  function buildTextMap(rootEl) {
    const container = rootEl || document.body;
    if (!container) {
      return { fullText: "", segments: [], byNode: new Map() };
    }

    const segments = [];
    const byNode = new Map();
    const parts = [];
    let offset = 0;

    const walker = document.createTreeWalker(
      container,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            return shouldSkipElement(node)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP;
          }
          if (node.nodeType === Node.TEXT_NODE) {
            return node.nodeValue && node.nodeValue.length > 0
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_SKIP;
        },
      }
    );

    let current = walker.nextNode();
    while (current) {
      const value = current.nodeValue;
      const seg = {
        node: current,
        start: offset,
        end: offset + value.length,
      };
      segments.push(seg);
      byNode.set(current, seg);
      parts.push(value);
      offset += value.length;
      current = walker.nextNode();
    }

    return {
      fullText: parts.join(""),
      segments,
      byNode,
    };
  }

  function resolvePointOffset(map, container, offset) {
    if (!container || map.segments.length === 0) return null;

    if (container.nodeType === Node.TEXT_NODE) {
      const seg = map.byNode.get(container);
      if (seg) {
        const clamped = Math.max(0, Math.min(container.nodeValue.length, offset));
        return seg.start + clamped;
      }
    }

    const point = document.createRange();
    try {
      point.setStart(container, offset);
      point.collapse(true);
    } catch {
      return null;
    }

    const segStart = document.createRange();
    let lo = 0;
    let hi = map.segments.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      segStart.setStart(map.segments[mid].node, 0);
      segStart.collapse(true);
      if (point.compareBoundaryPoints(Range.START_TO_START, segStart) <= 0) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }

    if (lo === 0) return 0;
    if (lo >= map.segments.length) return map.fullText.length;
    return map.segments[lo].start;
  }

  function getOffsetsFromRange(map, range) {
    if (!range || typeof range.startContainer === "undefined" || range.collapsed) {
      return null;
    }
    const body = document.body;
    if (!body) return null;
    if (!isInsideRoot(range.startContainer, body) || !isInsideRoot(range.endContainer, body)) {
      return null;
    }

    const startOffset = resolvePointOffset(map, range.startContainer, range.startOffset);
    const endOffset = resolvePointOffset(map, range.endContainer, range.endOffset);
    if (startOffset === null || endOffset === null || startOffset >= endOffset) {
      return null;
    }

    const exact = map.fullText.slice(startOffset, endOffset);
    if (!exact || !exact.trim()) return null;

    return { startOffset, endOffset };
  }

  function buildDescriptor(fullText, startOffset, endOffset) {
    const shared = getShared();
    if (typeof shared.buildContextDescriptor === "function") {
      return shared.buildContextDescriptor(fullText, startOffset, endOffset);
    }
    return {
      exact: fullText.slice(startOffset, endOffset),
      prefix: fullText.slice(Math.max(0, startOffset - 32), startOffset),
      suffix: fullText.slice(endOffset, Math.min(fullText.length, endOffset + 32)),
    };
  }

  /**
   * Capture a TextQuote descriptor ({ exact, prefix, suffix }) from a DOM Range.
   */
  function captureDescriptorFromRange(range) {
    const map = buildTextMap(document.body);
    const offsets = getOffsetsFromRange(map, range);
    if (!offsets) return null;
    return buildDescriptor(map.fullText, offsets.startOffset, offsets.endOffset);
  }

  function scoreCandidate(fullText, start, end, prefix, suffix) {
    let score = 0;

    if (prefix) {
      const before = fullText.slice(Math.max(0, start - prefix.length), start);
      if (before === prefix) {
        score += prefix.length * 4 + 50;
      } else {
        let contiguous = 0;
        const maxLen = Math.min(before.length, prefix.length);
        while (
          contiguous < maxLen &&
          before[before.length - 1 - contiguous] === prefix[prefix.length - 1 - contiguous]
        ) {
          contiguous += 1;
        }
        score += contiguous * 3;
        const tail = prefix.slice(-Math.min(16, prefix.length));
        const wideBefore = fullText.slice(Math.max(0, start - prefix.length - 8), start);
        if (tail.length >= 4 && wideBefore.includes(tail)) {
          score += tail.length;
        }
      }
    }

    if (suffix) {
      const after = fullText.slice(end, Math.min(fullText.length, end + suffix.length));
      if (after === suffix) {
        score += suffix.length * 4 + 50;
      } else {
        let contiguous = 0;
        const maxLen = Math.min(after.length, suffix.length);
        while (contiguous < maxLen && after[contiguous] === suffix[contiguous]) {
          contiguous += 1;
        }
        score += contiguous * 3;
        const head = suffix.slice(0, Math.min(16, suffix.length));
        const wideAfter = fullText.slice(end, Math.min(fullText.length, end + suffix.length + 8));
        if (head.length >= 4 && wideAfter.includes(head)) {
          score += head.length;
        }
      }
    }

    return score;
  }

  /**
   * Locate the best-scoring occurrence of a TextQuote descriptor inside a text map.
   */
  function resolveDescriptor(descriptor, map) {
    if (!descriptor || typeof descriptor.exact !== "string") return null;
    const exact = descriptor.exact;
    if (!exact || !exact.trim()) return null;

    const prefix = typeof descriptor.prefix === "string" ? descriptor.prefix : "";
    const suffix = typeof descriptor.suffix === "string" ? descriptor.suffix : "";
    const fullText = map.fullText;

    const candidates = [];
    let searchFrom = 0;
    while (searchFrom <= fullText.length - exact.length) {
      const idx = fullText.indexOf(exact, searchFrom);
      if (idx === -1) break;
      candidates.push({ startOffset: idx, endOffset: idx + exact.length });
      searchFrom = idx + 1;
    }

    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    let best = candidates[0];
    let bestScore = -1;
    for (const candidate of candidates) {
      const candidateScore = scoreCandidate(
        fullText,
        candidate.startOffset,
        candidate.endOffset,
        prefix,
        suffix
      );
      if (candidateScore > bestScore) {
        bestScore = candidateScore;
        best = candidate;
      }
    }
    return best;
  }

  /**
   * Find the first <mark> element belonging to highlightId.
   */
  function findHighlightById(highlightId) {
    const id = normalizeHighlightId(highlightId);
    if (!id) return null;
    const escaped = escapeSelectorValue(id);
    return document.querySelector(`mark.amethyst-saved-mark[data-amethyst-id="${escaped}"]`);
  }

  function wrapMapSlice(map, startOffset, endOffset, meta) {
    const highlightId = normalizeHighlightId(meta && meta.highlightId);
    if (!highlightId) return null;

    const existing = findHighlightById(highlightId);
    if (existing) return existing;

    const collectionTitle =
      meta && meta.collectionTitle ? String(meta.collectionTitle).trim() : "";

    const slices = [];
    for (const seg of map.segments) {
      if (seg.end <= startOffset) continue;
      if (seg.start >= endOffset) break;

      const parentEl = seg.node.parentElement;
      if (parentEl && parentEl.closest(".amethyst-saved-mark")) {
        continue;
      }

      const localStart = Math.max(0, startOffset - seg.start);
      const localEnd = Math.min(seg.node.nodeValue.length, endOffset - seg.start);
      if (localEnd <= localStart) continue;

      if (parentEl && INVALID_MARK_PARENTS.has(parentEl.tagName)) {
        const piece = seg.node.nodeValue.slice(localStart, localEnd);
        if (!piece.trim()) continue;
      }

      slices.push({ node: seg.node, localStart, localEnd });
    }

    if (slices.length === 0) return null;

    const marks = [];
    for (const slice of slices) {
      let target = slice.node;
      if (!target.parentNode) continue;

      if (slice.localEnd < target.nodeValue.length) {
        target.splitText(slice.localEnd);
      }
      if (slice.localStart > 0) {
        target = target.splitText(slice.localStart);
      }

      const mark = document.createElement("mark");
      mark.className = "amethyst-saved-mark";
      mark.dataset.amethystId = highlightId;
      if (collectionTitle) {
        mark.dataset.amethystCollection = collectionTitle;
      }

      const parent = target.parentNode;
      if (!parent) continue;
      parent.replaceChild(mark, target);
      mark.appendChild(target);
      marks.push(mark);
    }

    if (marks.length === 0) return null;

    const pill = document.createElement("sup");
    pill.className = "amethyst-saved-pill";
    pill.dataset.amethystPill = highlightId;
    pill.setAttribute("role", "button");
    pill.setAttribute("tabindex", "0");
    pill.setAttribute(
      "aria-label",
      collectionTitle ? `Saved to ${collectionTitle}` : "Saved highlight"
    );
    if (collectionTitle) {
      pill.dataset.amethystCollection = collectionTitle;
    }
    pill.textContent = "saved";

    const lastMark = marks[marks.length - 1];
    lastMark.parentNode.insertBefore(pill, lastMark.nextSibling);

    return marks[0];
  }

  /**
   * Wrap a DOM Range (including cross-element ranges) in <mark> + <sup>saved</sup>.
   */
  function wrapRange(range, meta) {
    const highlightId = normalizeHighlightId(meta && meta.highlightId);
    if (!highlightId) return null;

    const existing = findHighlightById(highlightId);
    if (existing) return existing;

    const map = buildTextMap(document.body);
    const offsets = getOffsetsFromRange(map, range);
    if (!offsets) return null;

    return wrapMapSlice(map, offsets.startOffset, offsets.endOffset, meta);
  }

  function recordMatchesPageUrl(record, currentUrl) {
    if (!record || !record.url || !currentUrl) return true;
    const shared = getShared();
    if (typeof shared.normalizeUrlKey !== "function") return true;
    return shared.normalizeUrlKey(record.url) === shared.normalizeUrlKey(currentUrl);
  }

  /**
   * Restore persisted TextQuote highlight records onto the current document.
   * Returns the count of newly wrapped highlights.
   */
  function restoreHighlights(records, options) {
    if (!Array.isArray(records) || records.length === 0) return 0;

    const matchUrl = Boolean(options && options.matchUrl);
    const currentUrl =
      options && options.currentUrl
        ? options.currentUrl
        : typeof window !== "undefined" && window.location
          ? window.location.href
          : "";

    let restored = 0;
    let map = null;

    for (const record of records) {
      if (!record || typeof record !== "object") continue;
      if (matchUrl && !recordMatchesPageUrl(record, currentUrl)) continue;

      const highlightId = normalizeHighlightId(record.highlightId);
      if (!highlightId) continue;
      if (findHighlightById(highlightId)) continue;

      if (!map) {
        map = buildTextMap(document.body);
      }

      const resolved = resolveDescriptor(record, map);
      if (!resolved) continue;

      const mark = wrapMapSlice(map, resolved.startOffset, resolved.endOffset, {
        highlightId,
        collectionTitle: record.collectionTitle,
      });

      if (mark) {
        restored += 1;
        map = null;
      }
    }

    return restored;
  }

  /**
   * Unwrap all <mark> elements and remove the <sup>saved</sup> pill for highlightId.
   */
  function removeHighlight(highlightId) {
    const id = normalizeHighlightId(highlightId);
    if (!id) return false;
    const escaped = escapeSelectorValue(id);
    const marks = Array.from(
      document.querySelectorAll(`mark.amethyst-saved-mark[data-amethyst-id="${escaped}"]`)
    );
    const pills = Array.from(
      document.querySelectorAll(`[data-amethyst-pill="${escaped}"]`)
    );

    if (marks.length === 0 && pills.length === 0) return false;

    for (const pill of pills) {
      pill.remove();
    }

    const parentsToNormalize = new Set();
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parentsToNormalize.add(parent);
      if (mark.childNodes.length === 1) {
        parent.replaceChild(mark.firstChild, mark);
      } else {
        while (mark.firstChild) {
          parent.insertBefore(mark.firstChild, mark);
        }
        parent.removeChild(mark);
      }
    }

    for (const parent of parentsToNormalize) {
      parent.normalize();
    }

    return true;
  }

  const api = {
    captureDescriptorFromRange,
    wrapRange,
    restoreHighlights,
    removeHighlight,
    findHighlightById,
  };

  root.AmethystHighlights = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
