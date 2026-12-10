// Amethyst Browser Extension - Shadow-DOM Overlays

(function (root) {
  "use strict";

  const HOST_ID = "amethyst-ext-root";
  const TOAST_DISMISS_MS = 6000;

  const FALLBACK_TOKENS_CSS = `
:root,
:host {
  color-scheme: dark;
  --win: #0A0A0F;
  --panel: #111112;
  --surf: #171718;
  --surf2: #1D1D1F;
  --surf3: #262628;
  --line: #262628;
  --line2: #1F1F21;
  --ink: #F2F2F3;
  --mute: #9A9AA0;
  --mute2: #6C6C72;
  --blue: #3B82F6;
  --blue-ink: #7AA9FA;
  --soft: rgba(59, 130, 246, .16);
  --ok: #3DD16F;
  --okbg: rgba(61, 209, 111, .14);
  --err: #FF6B61;
  --errbg: rgba(255, 69, 58, .14);
  --warn: #F5A623;
  --warnbg: rgba(245, 166, 35, .14);
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}

.glass {
  background: rgba(32, 32, 35, .86);
  -webkit-backdrop-filter: blur(28px) saturate(180%);
  backdrop-filter: blur(28px) saturate(180%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, .06),
    0 0 0 1px rgba(255, 255, 255, .07),
    0 18px 48px rgba(0, 0, 0, .55);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-family: var(--font-sans);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  user-select: none;
  text-decoration: none;
  cursor: pointer;
  background: var(--surf2);
  color: var(--ink);
  transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease;
}
.btn:active:not(:disabled) { transform: scale(0.98); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn.p { background: var(--blue); color: #FFFFFF; border-color: rgba(255, 255, 255, .08); }
.btn.p:hover:not(:disabled) { background: #2563EB; }
.btn.s { background: var(--surf2); color: var(--ink); border-color: var(--line); }
.btn.s:hover:not(:disabled) { background: var(--surf3); }
.btn.t { background: var(--soft); color: var(--blue-ink); border-color: rgba(59, 130, 246, .28); }
.btn.t:hover:not(:disabled) { background: rgba(59, 130, 246, .24); }
.btn.g { background: transparent; color: var(--mute); border-color: transparent; }
.btn.g:hover:not(:disabled) { background: var(--surf2); color: var(--ink); }
.btn.d { background: var(--errbg); color: var(--err); border-color: rgba(255, 107, 97, .28); }
.btn.d:hover:not(:disabled) { background: rgba(255, 69, 58, .22); }
.mono { font-family: var(--font-mono); }
.clamp1, .clamp2, .clamp3 {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.clamp1 { -webkit-line-clamp: 1; }
.clamp2 { -webkit-line-clamp: 2; }
.clamp3 { -webkit-line-clamp: 3; }
button:focus-visible,
a:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
summary:focus-visible,
[role="button"]:focus-visible,
[tabindex]:focus-visible,
.btn:focus-visible {
  outline: 2px solid var(--blue-ink);
  outline-offset: 2px;
  transition: none;
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}
`;

  const OVERLAY_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  color-scheme: dark;
  font-family: var(--font-sans);
  color: var(--ink);
  -webkit-font-smoothing: antialiased;
}

.amethyst-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-family: var(--font-sans);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.4;
}

.amethyst-layer *,
.amethyst-layer *::before,
.amethyst-layer *::after {
  box-sizing: border-box;
}

.amethyst-layer button,
.amethyst-layer input {
  font-family: var(--font-sans);
  margin: 0;
}

.amethyst-layer button:focus-visible,
.amethyst-layer input:focus-visible,
.amethyst-layer [role="button"]:focus-visible,
.amethyst-layer [role="menuitem"]:focus-visible,
.amethyst-layer [role="radio"]:focus-visible,
.amethyst-layer [tabindex]:focus-visible {
  outline: 2px solid var(--blue-ink);
  outline-offset: 2px;
  transition: none;
}

@keyframes amethyst-enter {
  from {
    opacity: 0;
    transform: translateY(4px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* Selection Toolbar */
.toolbar {
  position: fixed;
  pointer-events: auto;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 5px;
  border-radius: 14px;
  white-space: nowrap;
  color: var(--ink);
  font-family: var(--font-sans);
  animation: amethyst-enter 140ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.toolbar-caret {
  position: absolute;
  width: 12px;
  height: 12px;
  background: rgba(32, 32, 35, .95);
  transform: rotate(45deg);
  border-radius: 2px;
  pointer-events: none;
}

.toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 38px;
  padding: 0 14px;
  border-radius: 9px;
  border: none;
  background: transparent;
  color: var(--ink);
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  transition: transform 120ms cubic-bezier(0.22, 1, 0.36, 1), opacity 120ms ease;
}

.toolbar-btn:hover {
  background: rgba(255, 255, 255, .08);
}

.toolbar-btn:active {
  transform: scale(0.97);
}

.toolbar-btn-primary {
  background: var(--blue);
  color: #FFFFFF;
}

.toolbar-btn-primary:hover {
  background: #2563EB;
}

.toolbar-sep {
  width: 1px;
  height: 20px;
  background: rgba(255, 255, 255, .14);
  margin: 0 4px;
  flex-shrink: 0;
}

.toolbar-more {
  display: inline-flex;
  width: 30px;
  height: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--mute);
  cursor: pointer;
  transition: transform 120ms ease, opacity 120ms ease;
}

.toolbar-more:hover {
  background: rgba(255, 255, 255, .08);
  color: var(--ink);
}

.toolbar-more:active {
  transform: scale(0.96);
}

/* Overflow Menu */
.overflow-menu {
  position: fixed;
  pointer-events: auto;
  z-index: 25;
  min-width: 224px;
  padding: 5px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--ink);
  animation: amethyst-enter 120ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.overflow-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  transition: transform 120ms ease, opacity 120ms ease;
}

.overflow-item:hover {
  background: rgba(255, 255, 255, .08);
}

.overflow-item:active {
  transform: scale(0.99);
}

.overflow-item-danger {
  color: var(--mute);
}

.overflow-sep {
  height: 1px;
  background: rgba(255, 255, 255, .1);
  margin: 3px 6px;
}

/* Save Selection Popover */
.popover {
  position: fixed;
  pointer-events: auto;
  z-index: 30;
  width: min(480px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  border-radius: 14px;
  padding: 18px;
  color: var(--ink);
  font-family: var(--font-sans);
  animation: amethyst-enter 160ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.popover-caret {
  position: absolute;
  width: 14px;
  height: 14px;
  background: rgba(32, 32, 35, .95);
  transform: rotate(45deg);
  border-radius: 2px;
  pointer-events: none;
}

.popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.popover-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 800;
  color: var(--ink);
}

.popover-brand-icon {
  display: flex;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--blue);
  color: #FFFFFF;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.popover-close {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--surf2);
  color: var(--ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 120ms ease, opacity 120ms ease;
}

.popover-close:hover {
  background: var(--surf3);
}

.popover-section {
  margin-top: 14px;
}

.popover-label {
  font-size: 11px;
  letter-spacing: .06em;
  color: var(--mute2);
  font-weight: 600;
  text-transform: uppercase;
}

.popover-quote-box {
  margin-top: 8px;
  padding: 12px;
  border-radius: 12px;
  background: var(--surf2);
  border: 1px solid var(--line);
  font-size: 15px;
  line-height: 22px;
  letter-spacing: -.011em;
  color: var(--ink);
  max-height: 112px;
  overflow-y: auto;
  word-break: break-word;
}

.popover-from-row {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  min-width: 0;
}

.popover-favicon-box {
  display: flex;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--surf3);
  align-items: center;
  justify-content: center;
  color: var(--mute);
  flex-shrink: 0;
  overflow: hidden;
}

.popover-favicon-img {
  width: 16px;
  height: 16px;
  object-fit: contain;
  border-radius: 3px;
}

.popover-from-meta {
  min-width: 0;
  flex: 1;
}

.popover-from-title {
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.popover-from-host {
  font-size: 12px;
  color: var(--mute);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.segmented {
  margin-top: 8px;
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: var(--surf2);
  border: 1px solid var(--line);
  width: min(300px, 100%);
}

.seg-btn {
  flex: 1;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 12px;
  border-radius: 6px;
  border: none;
  font-size: 12.5px;
  font-weight: 600;
  background: transparent;
  color: var(--mute);
  cursor: pointer;
  transition: transform 120ms ease, opacity 120ms ease;
}

.seg-btn:hover {
  color: var(--ink);
}

.seg-btn.active {
  background: var(--surf3);
  color: var(--ink);
}

.chip-row {
  margin-top: 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}

.chip {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  border: none;
  background: var(--surf3);
  color: var(--mute);
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: transform 120ms ease, opacity 120ms ease;
}

.chip:hover {
  color: var(--ink);
}

.chip:active {
  transform: scale(0.97);
}

.chip.selected {
  background: var(--blue);
  color: #FFFFFF;
}

.chip-tag-selected {
  background: var(--soft);
  color: var(--blue-ink);
  box-shadow: inset 0 0 0 1px rgba(59, 130, 246, .35);
}

.chip-action-blue {
  background: var(--blue);
  color: #FFFFFF;
}

.chip-hash {
  color: var(--blue-ink);
  margin-right: 1px;
}

.chip.selected .chip-hash {
  color: #FFFFFF;
}

.inline-input-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.inline-input {
  height: 26px;
  width: 132px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid rgba(59, 130, 246, .5);
  background: var(--surf2);
  color: var(--ink);
  font-size: 12.5px;
  outline: none;
}

.inline-input::placeholder {
  color: var(--mute2);
}

.inline-error {
  margin-top: 6px;
  font-size: 12px;
  color: var(--err);
}

.popover-actions {
  margin-top: 18px;
  display: flex;
  gap: 8px;
}

.popover-submit {
  flex: 1;
  height: 38px;
  font-size: 13px;
  font-weight: 600;
}

.popover-cancel {
  height: 38px;
  font-size: 13px;
  font-weight: 600;
}

/* Saved Toast */
.toast {
  position: fixed;
  right: 28px;
  bottom: 28px;
  pointer-events: auto;
  width: min(400px, calc(100vw - 28px));
  border-radius: 14px;
  padding: 14px;
  z-index: 30;
  color: var(--ink);
  font-family: var(--font-sans);
  animation: amethyst-enter 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.toast-top {
  display: flex;
  gap: 12px;
  align-items: center;
}

.toast-icon {
  display: flex;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.toast-icon-success {
  background: var(--okbg);
  color: var(--ok);
}

.toast-icon-queued {
  background: var(--warnbg);
  color: var(--warn);
}

.toast-icon-error {
  background: var(--errbg);
  color: var(--err);
}

.toast-body {
  flex: 1;
  min-width: 0;
}

.toast-heading {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.3;
}

.toast-preview {
  font-size: 12px;
  color: var(--mute);
  margin-top: 1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.toast-undo {
  height: 30px;
  padding: 0 10px;
  font-size: 12.5px;
  font-weight: 600;
}

.toast-actions {
  margin-top: 12px;
  display: flex;
  gap: 8px;
}

.toast-action-btn {
  height: 32px;
  flex: 1;
  font-size: 12.5px;
  font-weight: 600;
}

@media (prefers-reduced-motion: reduce) {
  .amethyst-layer *,
  .amethyst-layer *::before,
  .amethyst-layer *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
    scroll-behavior: auto !important;
  }
}
`;

  const ICONS = {
    diamond:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12l4 6-10 11L2 10z"></path><path d="M2 10h20M9 4l-2 6 5 11 5-11-2-6"></path></svg>',
    diamondSm:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h12l4 6-10 11L2 10z"></path><path d="M2 10h20M9 4l-2 6 5 11 5-11-2-6"></path></svg>',
    sparkle:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z"></path><path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z"></path></svg>',
    note:
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"></path><path d="M14 3v5h5M9 13h7M9 17h5"></path></svg>',
    dots:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1.3"></circle><circle cx="12" cy="12" r="1.3"></circle><circle cx="19" cy="12" r="1.3"></circle></svg>',
    close:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>',
    globe:
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"></path></svg>',
    check:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
    checkLg:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>',
    clock:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>',
    alert:
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 8v5M12 16.5h.01"></path></svg>',
    external:
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"></path></svg>',
  };

  let hostEl = null;
  let shadowRoot = null;
  let tokensStyleEl = null;
  let selectionLayerEl = null;
  let toastLayerEl = null;
  let callbacks = {};
  let listenersBound = false;

  let activeToolbarEl = null;
  let activeOverflowEl = null;
  let activePopoverEl = null;
  let activeToastEl = null;
  let toastTimer = null;
  let toastPaused = false;
  let currentContext = null;
  let currentRect = null;

  function getShared() {
    return root.AmethystExtShared || {};
  }

  function makeSvgSpan(svgMarkup, className) {
    const span = document.createElement("span");
    if (className) span.className = className;
    span.style.display = "inline-flex";
    span.style.alignItems = "center";
    span.style.justifyContent = "center";
    span.innerHTML = svgMarkup;
    return span;
  }

  function sanitizeHttpUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
    try {
      const parsed = new URL(rawUrl, window.location.href);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString();
      }
    } catch {
      return "";
    }
    return "";
  }

  function formatHost(url) {
    if (!url) return "";
    try {
      return new URL(url, window.location.href).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function ensureShadowHost() {
    if (hostEl && hostEl.isConnected && shadowRoot) {
      return shadowRoot;
    }

    let existing = document.getElementById(HOST_ID);
    if (!existing) {
      existing = document.createElement("div");
      existing.id = HOST_ID;
      const mountParent = document.documentElement || document.body;
      mountParent.appendChild(existing);
    }

    hostEl = existing;
    shadowRoot = existing.shadowRoot || existing.attachShadow({ mode: "open" });

    if (!shadowRoot.querySelector("style[data-amethyst-tokens]")) {
      tokensStyleEl = document.createElement("style");
      tokensStyleEl.setAttribute("data-amethyst-tokens", "true");
      tokensStyleEl.textContent = FALLBACK_TOKENS_CSS;
      shadowRoot.appendChild(tokensStyleEl);
    } else {
      tokensStyleEl = shadowRoot.querySelector("style[data-amethyst-tokens]");
    }

    if (!shadowRoot.querySelector("style[data-amethyst-overlay-css]")) {
      const overlayStyleEl = document.createElement("style");
      overlayStyleEl.setAttribute("data-amethyst-overlay-css", "true");
      overlayStyleEl.textContent = OVERLAY_CSS;
      shadowRoot.appendChild(overlayStyleEl);
    }

    if (!shadowRoot.querySelector(".amethyst-layer")) {
      const layer = document.createElement("div");
      layer.className = "amethyst-layer";

      selectionLayerEl = document.createElement("div");
      selectionLayerEl.setAttribute("data-layer", "selection");
      toastLayerEl = document.createElement("div");
      toastLayerEl.setAttribute("data-layer", "toast");

      layer.appendChild(selectionLayerEl);
      layer.appendChild(toastLayerEl);
      shadowRoot.appendChild(layer);
    } else {
      selectionLayerEl = shadowRoot.querySelector('[data-layer="selection"]');
      toastLayerEl = shadowRoot.querySelector('[data-layer="toast"]');
    }

    return shadowRoot;
  }

  async function loadTokensStylesheet() {
    ensureShadowHost();
    if (
      typeof chrome === "undefined" ||
      !chrome.runtime ||
      typeof chrome.runtime.getURL !== "function" ||
      typeof fetch !== "function"
    ) {
      return;
    }
    try {
      const url = chrome.runtime.getURL("styles/tokens.css");
      const res = await fetch(url);
      if (res && res.ok) {
        const cssText = await res.text();
        if (cssText && cssText.trim() && tokensStyleEl) {
          tokensStyleEl.textContent = cssText;
        }
      }
    } catch {
      // Keep FALLBACK_TOKENS_CSS when fetch is blocked by CSP or test harness.
    }
  }

  function bindGlobalListeners() {
    if (listenersBound) return;
    listenersBound = true;

    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          if (activeOverflowEl) {
            closeOverflowMenu();
            return;
          }
          if (activePopoverEl || activeToolbarEl) {
            hideSelectionUI();
            return;
          }
          if (activeToastEl) {
            hideToast();
          }
        }
      },
      true
    );

    document.addEventListener(
      "mousedown",
      (e) => {
        if (!activeToolbarEl && !activePopoverEl && !activeOverflowEl) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        if (hostEl && (path.includes(hostEl) || e.target === hostEl)) {
          return;
        }
        const targetEl = e.target && e.target.nodeType === 1 ? e.target : null;
        if (targetEl && targetEl.closest && targetEl.closest(".amethyst-saved-pill")) {
          return;
        }
        hideSelectionUI();
      },
      true
    );

    window.addEventListener(
      "scroll",
      () => {
        if (activeToolbarEl && !activePopoverEl) {
          hideSelectionUI();
        }
      },
      { passive: true }
    );
  }

  async function init(nextCallbacks) {
    callbacks = nextCallbacks || {};
    ensureShadowHost();
    bindGlobalListeners();
    await loadTokensStylesheet();
  }

  function closeOverflowMenu() {
    if (activeOverflowEl) {
      activeOverflowEl.remove();
      activeOverflowEl = null;
    }
    if (activeToolbarEl) {
      const moreBtn = activeToolbarEl.querySelector('[data-action="overflow"]');
      if (moreBtn) moreBtn.setAttribute("aria-expanded", "false");
    }
  }

  function hideSelectionUI(options) {
    closeOverflowMenu();
    if (selectionLayerEl) {
      selectionLayerEl.textContent = "";
    }
    activeToolbarEl = null;
    activePopoverEl = null;
    if (!(options && options.preserveRange) && typeof callbacks.onDismissSelection === "function") {
      callbacks.onDismissSelection();
    }
  }

  function hideToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastPaused = false;
    if (toastLayerEl) {
      toastLayerEl.textContent = "";
    }
    activeToastEl = null;
  }

  function positionBoxNearRect(el, rect, options) {
    const pad = 12;
    const gap = options && Number.isFinite(options.gap) ? options.gap : 10;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const box = el.getBoundingClientRect();
    const width = box.width || (options && options.fallbackWidth) || 320;
    const height = box.height || (options && options.fallbackHeight) || 48;

    let left;
    let top;
    let placedBelow = false;

    if (rect && (rect.width > 0 || rect.height > 0)) {
      const anchorCenterX = rect.left + rect.width / 2;
      const desiredLeft =
        options && options.alignCenter
          ? anchorCenterX - width / 2
          : rect.left - 20;
      left = clamp(desiredLeft, pad, Math.max(pad, vw - width - pad));

      top = rect.top - height - gap;
      if (top < pad) {
        top = rect.bottom + gap;
        placedBelow = true;
      }
      top = clamp(top, pad, Math.max(pad, vh - height - pad));

      if (options && options.caretEl) {
        const caretSize = options.caretSize || 12;
        const caretLeft = clamp(
          anchorCenterX - left - caretSize / 2,
          16,
          Math.max(16, width - 28)
        );
        options.caretEl.style.left = `${caretLeft}px`;
        if (placedBelow) {
          options.caretEl.style.top = `-${caretSize / 2}px`;
          options.caretEl.style.bottom = "auto";
        } else {
          options.caretEl.style.bottom = `-${caretSize / 2}px`;
          options.caretEl.style.top = "auto";
        }
      }
    } else {
      left = Math.max(pad, Math.round((vw - width) / 2));
      top = clamp(Math.round((vh - height) / 3), pad, Math.max(pad, vh - height - pad));
      if (options && options.caretEl) {
        options.caretEl.style.display = "none";
      }
    }

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function showOverflowMenu(anchorBtn) {
    if (activeOverflowEl) {
      closeOverflowMenu();
      return;
    }
    ensureShadowHost();

    const menu = document.createElement("div");
    menu.className = "overflow-menu glass";
    menu.setAttribute("role", "menu");

    const items = [
      { id: "save-with-link", label: "Save selection with link" },
      { id: "save-page", label: "Save page" },
      { id: "copy-quote", label: "Copy quote" },
      { separator: true },
      { id: "disable-site", label: "Disable toolbar on this site", subtle: true },
      { id: "open-options", label: "Extension options" },
    ];

    for (const item of items) {
      if (item.separator) {
        const sep = document.createElement("div");
        sep.className = "overflow-sep";
        sep.setAttribute("role", "separator");
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = item.subtle ? "overflow-item overflow-item-danger" : "overflow-item";
      btn.setAttribute("role", "menuitem");
      btn.dataset.overflow = item.id;
      btn.textContent = item.label;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const ctx = currentContext;
        hideSelectionUI({ preserveRange: true });
        if (typeof callbacks.onOverflowAction === "function") {
          callbacks.onOverflowAction(item.id, ctx);
        }
      });
      menu.appendChild(btn);
    }

    selectionLayerEl.appendChild(menu);
    activeOverflowEl = menu;
    anchorBtn.setAttribute("aria-expanded", "true");

    const anchorRect = anchorBtn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const pad = 12;

    const left = clamp(
      anchorRect.right - menuRect.width,
      pad,
      Math.max(pad, vw - menuRect.width - pad)
    );
    let top = anchorRect.bottom + 8;
    if (top + menuRect.height > vh - pad) {
      top = Math.max(pad, anchorRect.top - menuRect.height - 8);
    }
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function showToolbar(rect, context) {
    ensureShadowHost();
    hideSelectionUI({ preserveRange: true });
    currentContext = context || {};
    currentRect = rect || null;

    const toolbar = document.createElement("div");
    toolbar.className = "toolbar glass";
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "Amethyst selection actions");

    const caret = document.createElement("i");
    caret.className = "toolbar-caret";
    caret.setAttribute("aria-hidden", "true");
    toolbar.appendChild(caret);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "toolbar-btn toolbar-btn-primary";
    saveBtn.dataset.action = "quick-save";
    saveBtn.appendChild(makeSvgSpan(ICONS.diamond));
    const saveLabel = document.createElement("span");
    saveLabel.textContent = "Save";
    saveBtn.appendChild(saveLabel);
    saveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const ctx = currentContext;
      hideSelectionUI({ preserveRange: true });
      if (typeof callbacks.onQuickSave === "function") {
        callbacks.onQuickSave(ctx);
      }
    });

    const askBtn = document.createElement("button");
    askBtn.type = "button";
    askBtn.className = "toolbar-btn";
    askBtn.dataset.action = "ask-agent";
    askBtn.appendChild(makeSvgSpan(ICONS.sparkle));
    const askLabel = document.createElement("span");
    askLabel.textContent = "Ask Agent";
    askBtn.appendChild(askLabel);
    askBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const ctx = currentContext;
      hideSelectionUI();
      if (typeof callbacks.onAskAgent === "function") {
        callbacks.onAskAgent(ctx);
      }
    });

    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "toolbar-btn";
    noteBtn.dataset.action = "note";
    noteBtn.appendChild(makeSvgSpan(ICONS.note));
    const noteLabel = document.createElement("span");
    noteLabel.textContent = "Note";
    noteBtn.appendChild(noteLabel);
    noteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const ctx = currentContext;
      const anchor = currentRect;
      hideSelectionUI({ preserveRange: true });
      if (typeof callbacks.onOpenPopover === "function") {
        callbacks.onOpenPopover(anchor, ctx);
      }
    });

    const sep = document.createElement("span");
    sep.className = "toolbar-sep";
    sep.setAttribute("aria-hidden", "true");

    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "toolbar-more";
    moreBtn.dataset.action = "overflow";
    moreBtn.setAttribute("aria-label", "More actions");
    moreBtn.setAttribute("aria-haspopup", "menu");
    moreBtn.setAttribute("aria-expanded", "false");
    moreBtn.appendChild(makeSvgSpan(ICONS.dots));
    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      showOverflowMenu(moreBtn);
    });

    toolbar.appendChild(saveBtn);
    toolbar.appendChild(askBtn);
    toolbar.appendChild(noteBtn);
    toolbar.appendChild(sep);
    toolbar.appendChild(moreBtn);

    selectionLayerEl.appendChild(toolbar);
    activeToolbarEl = toolbar;

    positionBoxNearRect(toolbar, rect, {
      caretEl: caret,
      caretSize: 12,
      gap: 10,
      alignCenter: true,
      fallbackWidth: 330,
      fallbackHeight: 48,
    });
  }

  function showSavePopover(rect, context, data) {
    ensureShadowHost();
    hideSelectionUI({ preserveRange: true });

    const ctx = context || {};
    const info = data || {};
    currentContext = ctx;
    currentRect = rect || null;

    const collections = Array.isArray(info.collections) ? info.collections.slice() : [];
    const availableTags = Array.isArray(info.tags)
      ? info.tags.map((t) => (typeof t === "string" ? t : t && t.name)).filter(Boolean)
      : [];

    let selectedMode = "note";
    let selectedCollectionId =
      info.defaultCollectionId !== undefined && info.defaultCollectionId !== null
        ? info.defaultCollectionId
        : null;
    if (
      selectedCollectionId !== null &&
      !collections.some((c) => String(c.id) === String(selectedCollectionId))
    ) {
      selectedCollectionId = null;
    }
    const selectedTags = new Set();

    const popover = document.createElement("div");
    popover.className = "popover glass";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Save selection");

    const caret = document.createElement("i");
    caret.className = "popover-caret";
    caret.setAttribute("aria-hidden", "true");
    popover.appendChild(caret);

    // Header
    const head = document.createElement("div");
    head.className = "popover-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "popover-title-wrap";
    titleWrap.appendChild(makeSvgSpan(ICONS.diamondSm, "popover-brand-icon"));
    const titleSpan = document.createElement("span");
    titleSpan.textContent = "Save selection";
    titleWrap.appendChild(titleSpan);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "popover-close";
    closeBtn.dataset.action = "close-popover";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.appendChild(makeSvgSpan(ICONS.close));
    closeBtn.addEventListener("click", () => hideSelectionUI());

    head.appendChild(titleWrap);
    head.appendChild(closeBtn);
    popover.appendChild(head);

    // Selected text
    const selSec = document.createElement("div");
    selSec.className = "popover-section";
    const selLabel = document.createElement("div");
    selLabel.className = "popover-label";
    selLabel.textContent = "Selected text";
    const quoteBox = document.createElement("div");
    quoteBox.className = "popover-quote-box";
    const selText = String(ctx.text || "").trim();
    quoteBox.textContent = selText ? `“${selText}”` : "";
    selSec.appendChild(selLabel);
    selSec.appendChild(quoteBox);
    popover.appendChild(selSec);

    // From
    const fromSec = document.createElement("div");
    fromSec.className = "popover-section";
    const fromLabel = document.createElement("div");
    fromLabel.className = "popover-label";
    fromLabel.textContent = "From";
    const fromRow = document.createElement("div");
    fromRow.className = "popover-from-row";
    const favBox = document.createElement("span");
    favBox.className = "popover-favicon-box";
    const safeFavicon = sanitizeHttpUrl(ctx.favicon);
    if (safeFavicon) {
      const img = document.createElement("img");
      img.className = "popover-favicon-img";
      img.src = safeFavicon;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", () => {
        favBox.textContent = "";
        favBox.appendChild(makeSvgSpan(ICONS.globe));
      });
      favBox.appendChild(img);
    } else {
      favBox.appendChild(makeSvgSpan(ICONS.globe));
    }

    const fromMeta = document.createElement("div");
    fromMeta.className = "popover-from-meta";
    const fromTitle = document.createElement("div");
    fromTitle.className = "popover-from-title";
    fromTitle.textContent = ctx.title || ctx.siteName || formatHost(ctx.url) || "Current page";
    const fromHost = document.createElement("div");
    fromHost.className = "popover-from-host";
    fromHost.textContent = formatHost(ctx.url) || ctx.siteName || "";
    fromMeta.appendChild(fromTitle);
    fromMeta.appendChild(fromHost);

    fromRow.appendChild(favBox);
    fromRow.appendChild(fromMeta);
    fromSec.appendChild(fromLabel);
    fromSec.appendChild(fromRow);
    popover.appendChild(fromSec);

    // Save as segmented control
    const modeSec = document.createElement("div");
    modeSec.className = "popover-section";
    const modeLabel = document.createElement("div");
    modeLabel.className = "popover-label";
    modeLabel.textContent = "Save as";
    const segmented = document.createElement("div");
    segmented.className = "segmented";
    segmented.setAttribute("role", "radiogroup");
    segmented.setAttribute("aria-label", "Save as");

    const modeDefs = [
      { id: "note", label: "Note", cta: "Save note" },
      { id: "highlight", label: "Highlight", cta: "Save highlight" },
      { id: "quote", label: "Quote", cta: "Save quote" },
    ];
    const modeButtons = [];
    let submitLabelEl = null;

    function updateModeUI() {
      for (const btn of modeButtons) {
        const active = btn.dataset.mode === selectedMode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-checked", active ? "true" : "false");
        btn.tabIndex = active ? 0 : -1;
      }
      const activeDef = modeDefs.find((m) => m.id === selectedMode) || modeDefs[0];
      if (submitLabelEl) submitLabelEl.textContent = activeDef.cta;
    }

    for (const def of modeDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn";
      btn.dataset.mode = def.id;
      btn.setAttribute("role", "radio");
      btn.textContent = def.label;
      btn.addEventListener("click", () => {
        selectedMode = def.id;
        updateModeUI();
      });
      btn.addEventListener("keydown", (e) => {
        const idx = modeButtons.indexOf(btn);
        if (idx < 0) return;
        let nextIdx = -1;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          nextIdx = (idx + 1) % modeButtons.length;
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          nextIdx = (idx - 1 + modeButtons.length) % modeButtons.length;
        } else if (e.key === "Home") {
          nextIdx = 0;
        } else if (e.key === "End") {
          nextIdx = modeButtons.length - 1;
        }
        if (nextIdx >= 0) {
          e.preventDefault();
          e.stopPropagation();
          const nextBtn = modeButtons[nextIdx];
          selectedMode = nextBtn.dataset.mode;
          updateModeUI();
          nextBtn.focus();
        }
      });
      modeButtons.push(btn);
      segmented.appendChild(btn);
    }

    modeSec.appendChild(modeLabel);
    modeSec.appendChild(segmented);
    popover.appendChild(modeSec);

    // Collection
    const colSec = document.createElement("div");
    colSec.className = "popover-section";
    const colLabel = document.createElement("div");
    colLabel.className = "popover-label";
    colLabel.textContent = "Collection";
    const colRow = document.createElement("div");
    colRow.className = "chip-row";
    const colErrorEl = document.createElement("div");
    colErrorEl.className = "inline-error";
    colErrorEl.style.display = "none";

    let showNewColInput = false;

    function renderCollections() {
      colRow.textContent = "";
      for (const col of collections) {
        const chip = document.createElement("button");
        chip.type = "button";
        const isSel = selectedCollectionId !== null && String(selectedCollectionId) === String(col.id);
        chip.className = isSel ? "chip selected" : "chip";
        chip.dataset.collectionId = String(col.id);
        chip.textContent = col.title;
        chip.addEventListener("click", () => {
          selectedCollectionId = isSel ? null : col.id;
          renderCollections();
        });
        colRow.appendChild(chip);
      }

      if (showNewColInput) {
        const wrap = document.createElement("span");
        wrap.className = "inline-input-row";
        const input = document.createElement("input");
        input.type = "text";
        input.className = "inline-input";
        input.dataset.role = "new-collection-input";
        input.placeholder = "Collection name";
        input.setAttribute("aria-label", "New collection name");

        const commitCollection = async () => {
          const name = input.value.trim();
          if (!name) {
            showNewColInput = false;
            renderCollections();
            return;
          }
          colErrorEl.style.display = "none";
          if (typeof callbacks.onCreateCollection !== "function") {
            showNewColInput = false;
            renderCollections();
            return;
          }
          input.disabled = true;
          let res = null;
          let errMsg = "";
          try {
            res = await callbacks.onCreateCollection(name);
          } catch (err) {
            errMsg = err && err.message ? err.message : "Could not create collection";
          } finally {
            input.disabled = false;
          }
          if (res && res.success && res.collection) {
            collections.push(res.collection);
            selectedCollectionId = res.collection.id;
            showNewColInput = false;
            renderCollections();
          } else {
            colErrorEl.textContent = (res && res.error) || errMsg || "Could not create collection";
            colErrorEl.style.display = "block";
            input.focus();
          }
        };

        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            commitCollection();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            showNewColInput = false;
            colErrorEl.style.display = "none";
            renderCollections();
          }
        });

        wrap.appendChild(input);
        colRow.appendChild(wrap);
        setTimeout(() => input.focus(), 0);
      } else {
        const newBtn = document.createElement("button");
        newBtn.type = "button";
        newBtn.className = "chip";
        newBtn.dataset.action = "add-collection-toggle";
        newBtn.textContent = "+ New";
        newBtn.addEventListener("click", () => {
          showNewColInput = true;
          colErrorEl.style.display = "none";
          renderCollections();
        });
        colRow.appendChild(newBtn);
      }
    }

    colSec.appendChild(colLabel);
    colSec.appendChild(colRow);
    colSec.appendChild(colErrorEl);
    popover.appendChild(colSec);

    // Tags
    const tagSec = document.createElement("div");
    tagSec.className = "popover-section";
    const tagLabel = document.createElement("div");
    tagLabel.className = "popover-label";
    tagLabel.textContent = "Tags";
    const tagRow = document.createElement("div");
    tagRow.className = "chip-row";

    let showNewTagInput = false;
    let pendingTagInputEl = null;

    function addParsedTags(rawValue) {
      const shared = getShared();
      const parsed =
        typeof shared.parseTagInput === "function"
          ? shared.parseTagInput(rawValue)
          : String(rawValue || "")
              .split(/[\s,]+/)
              .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
              .filter(Boolean);
      for (const tagName of parsed) {
        if (!availableTags.includes(tagName)) {
          availableTags.push(tagName);
        }
        selectedTags.add(tagName);
      }
    }

    function renderTags() {
      tagRow.textContent = "";
      pendingTagInputEl = null;

      for (const tagName of availableTags) {
        const chip = document.createElement("button");
        chip.type = "button";
        const isSel = selectedTags.has(tagName);
        chip.className = isSel ? "chip chip-tag-selected" : "chip";
        chip.dataset.tag = tagName;

        const hash = document.createElement("span");
        hash.className = "chip-hash";
        hash.textContent = "#";
        const textNode = document.createTextNode(tagName);
        chip.appendChild(hash);
        chip.appendChild(textNode);

        chip.addEventListener("click", () => {
          if (selectedTags.has(tagName)) {
            selectedTags.delete(tagName);
          } else {
            selectedTags.add(tagName);
          }
          renderTags();
        });
        tagRow.appendChild(chip);
      }

      if (showNewTagInput) {
        const input = document.createElement("input");
        input.type = "text";
        input.className = "inline-input";
        input.dataset.role = "new-tag-input";
        input.placeholder = "#tag";
        input.setAttribute("aria-label", "Add tag");
        pendingTagInputEl = input;

        const commitTags = () => {
          if (input.value.trim()) {
            addParsedTags(input.value);
          }
          showNewTagInput = false;
          renderTags();
        };

        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            e.stopPropagation();
            commitTags();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            showNewTagInput = false;
            renderTags();
          }
        });
        tagRow.appendChild(input);
        setTimeout(() => input.focus(), 0);
      } else {
        const addTagBtn = document.createElement("button");
        addTagBtn.type = "button";
        addTagBtn.className = "chip chip-action-blue";
        addTagBtn.dataset.action = "add-tag-toggle";
        addTagBtn.textContent = "+ Tag";
        addTagBtn.addEventListener("click", () => {
          showNewTagInput = true;
          renderTags();
        });
        tagRow.appendChild(addTagBtn);
      }
    }

    tagSec.appendChild(tagLabel);
    tagSec.appendChild(tagRow);
    popover.appendChild(tagSec);

    // Footer buttons
    const actions = document.createElement("div");
    actions.className = "popover-actions";

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "btn p popover-submit";
    submitBtn.dataset.action = "submit-popover";
    submitBtn.appendChild(makeSvgSpan(ICONS.check));
    submitLabelEl = document.createElement("span");
    submitBtn.appendChild(submitLabelEl);

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn s popover-cancel";
    cancelBtn.dataset.action = "cancel-popover";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => hideSelectionUI());

    function handleSubmit() {
      if (pendingTagInputEl && pendingTagInputEl.value.trim()) {
        addParsedTags(pendingTagInputEl.value);
      }
      const chosenCol =
        selectedCollectionId !== null
          ? collections.find((c) => String(c.id) === String(selectedCollectionId)) || null
          : null;
      const payloadArgs = {
        mode: selectedMode,
        collectionId: chosenCol ? chosenCol.id : null,
        collectionTitle: chosenCol ? chosenCol.title : "",
        tags: Array.from(selectedTags),
        context: ctx,
      };
      hideSelectionUI({ preserveRange: true });
      if (typeof callbacks.onSubmitPopover === "function") {
        callbacks.onSubmitPopover(payloadArgs);
      }
    }

    submitBtn.addEventListener("click", handleSubmit);
    popover.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        handleSubmit();
      }
    });

    actions.appendChild(submitBtn);
    actions.appendChild(cancelBtn);
    popover.appendChild(actions);

    renderCollections();
    renderTags();
    updateModeUI();

    selectionLayerEl.appendChild(popover);
    activePopoverEl = popover;

    positionBoxNearRect(popover, rect, {
      caretEl: caret,
      caretSize: 14,
      gap: 12,
      alignCenter: false,
      fallbackWidth: 480,
      fallbackHeight: 420,
    });
  }

  function scheduleToastTimer() {
    if (toastTimer) clearTimeout(toastTimer);
    if (toastPaused || !activeToastEl) return;
    toastTimer = setTimeout(() => {
      hideToast();
    }, TOAST_DISMISS_MS);
  }

  function showSavedToast(toastData) {
    ensureShadowHost();
    hideToast();

    const data = toastData || {};
    const status = data.status === "queued" || data.status === "error" ? data.status : "success";

    const toast = document.createElement("div");
    toast.className = "toast glass";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");

    const top = document.createElement("div");
    top.className = "toast-top";

    const iconBox = document.createElement("span");
    iconBox.dataset.status = status;
    if (status === "queued") {
      iconBox.className = "toast-icon toast-icon-queued";
      iconBox.appendChild(makeSvgSpan(ICONS.clock));
    } else if (status === "error") {
      iconBox.className = "toast-icon toast-icon-error";
      iconBox.appendChild(makeSvgSpan(ICONS.alert));
    } else {
      iconBox.className = "toast-icon toast-icon-success";
      iconBox.appendChild(makeSvgSpan(ICONS.checkLg));
    }

    const body = document.createElement("div");
    body.className = "toast-body";

    const heading = document.createElement("div");
    heading.className = "toast-heading";
    if (status === "queued") {
      heading.textContent = data.collectionTitle
        ? `Queued for ${data.collectionTitle}`
        : "Queued offline";
    } else if (status === "error") {
      heading.textContent = data.title || "Could not save";
    } else {
      heading.textContent = data.collectionTitle
        ? `Saved to ${data.collectionTitle}`
        : "Saved to Library";
    }

    const preview = document.createElement("div");
    preview.className = "toast-preview clamp1";
    const rawPreview = String(data.preview || data.title || "").trim();
    preview.textContent = rawPreview ? (data.selectionText ? `“${rawPreview}”` : rawPreview) : "";

    body.appendChild(heading);
    body.appendChild(preview);
    top.appendChild(iconBox);
    top.appendChild(body);

    if (status !== "error") {
      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "btn g toast-undo";
      undoBtn.dataset.action = "toast-undo";
      undoBtn.textContent = "Undo";
      undoBtn.addEventListener("click", () => {
        hideToast();
        if (typeof callbacks.onToastUndo === "function") {
          callbacks.onToastUndo(data);
        }
      });
      top.appendChild(undoBtn);
    }

    toast.appendChild(top);

    if (status !== "error") {
      const actions = document.createElement("div");
      actions.className = "toast-actions";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn s toast-action-btn";
      openBtn.dataset.action = "toast-open";
      openBtn.appendChild(makeSvgSpan(ICONS.external));
      const openText = document.createElement("span");
      openText.textContent = "Open in Amethyst";
      openBtn.appendChild(openText);
      openBtn.addEventListener("click", () => {
        if (typeof callbacks.onToastOpen === "function") {
          callbacks.onToastOpen(data);
        }
      });

      const askBtn = document.createElement("button");
      askBtn.type = "button";
      askBtn.className = "btn t toast-action-btn";
      askBtn.dataset.action = "toast-ask-agent";
      askBtn.appendChild(makeSvgSpan(ICONS.sparkle));
      const askText = document.createElement("span");
      askText.textContent = "Ask Agent";
      askBtn.appendChild(askText);
      askBtn.addEventListener("click", () => {
        if (typeof callbacks.onToastAskAgent === "function") {
          callbacks.onToastAskAgent(data);
        }
      });

      actions.appendChild(openBtn);
      actions.appendChild(askBtn);
      toast.appendChild(actions);
    }

    toast.addEventListener("mouseenter", () => {
      toastPaused = true;
      if (toastTimer) clearTimeout(toastTimer);
    });
    toast.addEventListener("mouseleave", () => {
      toastPaused = false;
      scheduleToastTimer();
    });
    toast.addEventListener("focusin", () => {
      toastPaused = true;
      if (toastTimer) clearTimeout(toastTimer);
    });
    toast.addEventListener("focusout", (e) => {
      if (!toast.contains(e.relatedTarget)) {
        toastPaused = false;
        scheduleToastTimer();
      }
    });

    toastLayerEl.appendChild(toast);
    activeToastEl = toast;
    toastPaused = false;
    scheduleToastTimer();
  }

  const api = {
    init,
    showToolbar,
    showSavePopover,
    showSavedToast,
    hideSelectionUI,
    hideToast,
  };

  root.AmethystOverlays = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
