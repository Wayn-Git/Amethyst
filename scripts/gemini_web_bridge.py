#!/usr/bin/env python3
"""
gemini_web_bridge.py
Bridge to query Google Gemini (including Gemini 4 Neon) running in an active Chrome web session via CDP.
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import sys
import time
from typing import Dict, List, Optional

try:
    from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright
except ImportError:
    print("Error: playwright is not installed. Install with: pip install playwright", file=sys.stderr)
    sys.exit(1)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("gemini-bridge")

DEFAULT_CDP_URL = "http://localhost:9222"
GEMINI_URL = "https://gemini.google.com/u/1/app?pli=1&pageId=none"


class GeminiWebBridge:
    def __init__(self, cdp_url: str = DEFAULT_CDP_URL, timeout_sec: int = 120):
        self.cdp_url = cdp_url
        self.timeout_sec = timeout_sec
        self.playwright = None
        self.browser: Optional[Browser] = None
        self.context: Optional[BrowserContext] = None
        self.page: Optional[Page] = None

    @staticmethod
    def _ensure_chrome_running(port: int = 9222):
        import socket
        import subprocess
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(0.5)
        res = sock.connect_ex(("127.0.0.1", port))
        sock.close()
        if res != 0:
            logger.info(f"Port {port} not listening. Auto-launching chrome-gemini...")
            subprocess.Popen(
                ["/home/wayne/.local/bin/chrome-gemini"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            start_t = time.time()
            while time.time() - start_t < 15:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(0.5)
                if s.connect_ex(("127.0.0.1", port)) == 0:
                    s.close()
                    logger.info(f"Chrome auto-launched successfully on port {port}.")
                    time.sleep(1.0)
                    return
                s.close()
                time.sleep(0.5)
            raise TimeoutError(f"Timed out waiting for Chrome to start on port {port}.")

    def connect(self) -> Page:
        """Connects to running Chrome via CDP and locates or opens the Gemini tab."""
        self._ensure_chrome_running()
        if not self.playwright:
            self.playwright = sync_playwright().start()

        logger.info(f"Connecting to Chrome DevTools at {self.cdp_url}...")
        try:
            self.browser = self.playwright.chromium.connect_over_cdp(self.cdp_url)
        except Exception as e:
            raise ConnectionError(
                f"Could not connect to Chrome at {self.cdp_url}: {e}"
            ) from e

        if not self.browser.contexts:
            raise RuntimeError("No browser contexts found in Chrome.")

        self.context = self.browser.contexts[0]

        # Search for existing Gemini tab
        target_page = None
        for page in self.context.pages:
            if "gemini.google.com" in page.url:
                target_page = page
                logger.info(f"Found existing Gemini tab: {page.url}")
                break

        if not target_page:
            logger.info(f"No active Gemini tab found. Navigating to {GEMINI_URL}...")
            target_page = self.context.new_page()
            target_page.goto(GEMINI_URL, wait_until="domcontentloaded")
            target_page.wait_for_timeout(3000)

        self.page = target_page
        self.page.bring_to_front()
        return self.page

    def _get_input_element(self) -> any:
        """Locates the prompt input box on Gemini."""
        selectors = [
            'rich-textarea div[contenteditable="true"]',
            'div[contenteditable="true"][role="textbox"]',
            'div[contenteditable="true"]',
            'div.ql-editor',
            'textarea[aria-label*="prompt"]',
        ]
        for sel in selectors:
            loc = self.page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                return loc
        return None

    def _get_send_button(self) -> any:
        """Locates the send button."""
        selectors = [
            'button[aria-label*="Send message"]',
            'button[aria-label*="Send prompt"]',
            'button[aria-label*="Send"]',
            'button.send-button',
            'button[mattooltip*="Send"]',
        ]
        for sel in selectors:
            loc = self.page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                return loc
        return None

    def _count_model_responses(self) -> int:
        """Counts how many model-response elements exist currently on the page."""
        return self.page.locator("model-response").count()

    def ask(self, prompt: str, code_only: bool = False) -> str:
        """Sends a prompt to Gemini and waits for response text."""
        if not self.page or self.page.is_closed():
            self.connect()

        initial_count = self._count_model_responses()

        # Locate prompt input
        input_elem = self._get_input_element()
        if not input_elem:
            raise RuntimeError("Could not find prompt input field on Gemini. Is the tab loaded?")

        logger.info("Focusing input and entering prompt...")
        input_elem.click()
        self.page.wait_for_timeout(300)

        # Fill via javascript / text to handle large multi-line prompts smoothly
        escaped_prompt = json.dumps(prompt)
        self.page.evaluate(
            f"""
            const el = document.querySelector('rich-textarea div[contenteditable="true"]') || document.querySelector('div[contenteditable="true"]');
            if (el) {{
                el.focus();
                el.innerText = {escaped_prompt};
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
            }}
            """
        )
        self.page.wait_for_timeout(400)

        # Trigger send
        send_btn = self._get_send_button()
        if send_btn and send_btn.is_enabled():
            send_btn.click()
        else:
            # Fallback to pressing Enter
            logger.info("Send button not active or not found, pressing Enter...")
            input_elem.press("Enter")

        logger.info("Prompt dispatched. Waiting for response generation to start...")

        # Wait for a new model-response container to appear
        start_time = time.time()
        while time.time() - start_time < 30:
            if self._count_model_responses() > initial_count:
                break
            self.page.wait_for_timeout(500)

        logger.info("Response started. Waiting for completion...")

        # Wait until generation finishes (Stop button disappears and text stabilizes)
        last_text = ""
        stable_count = 0
        timeout = self.timeout_sec
        gen_start = time.time()

        while time.time() - gen_start < timeout:
            # Check if stop button is visible
            stop_btn = self.page.locator('button[aria-label*="Stop"]').first
            is_generating = stop_btn.count() > 0 and stop_btn.is_visible()

            # Read latest response content
            latest_response = self.page.locator("model-response").last
            if latest_response.count() > 0:
                current_text = latest_response.inner_text().strip()
                if current_text and current_text == last_text and not is_generating:
                    stable_count += 1
                    if stable_count >= 3:  # Stable for ~1.5 seconds
                        break
                else:
                    stable_count = 0
                    last_text = current_text

            self.page.wait_for_timeout(500)

        # Extract markdown content from message-content
        latest_response = self.page.locator("model-response").last
        content_loc = latest_response.locator("message-content").first
        if content_loc.count() > 0:
            result_text = content_loc.inner_text().strip()
        else:
            result_text = latest_response.inner_text().strip()

        if code_only:
            result_text = self._extract_code_blocks(result_text)

        return result_text

    @staticmethod
    def _extract_code_blocks(text: str) -> str:
        """Extracts fenced code blocks from markdown."""
        code_blocks = re.findall(r"```(?:\w+)?\n(.*?)```", text, re.DOTALL)
        if code_blocks:
            return "\n\n".join(b.strip() for b in code_blocks)
        return text

    def close(self):
        """Disconnects without closing the user's Chrome browser."""
        if self.browser:
            try:
                self.browser.close()
            except Exception:
                pass
        if self.playwright:
            try:
                self.playwright.stop()
            except Exception:
                pass


def serve_http_server(bridge: GeminiWebBridge, port: int = 8088):
    """Starts a minimal local HTTP server for pipelines."""
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path == "/generate" or self.path == "/v1/chat/completions":
                content_len = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(content_len).decode("utf-8")
                try:
                    data = json.loads(body)
                    prompt = data.get("prompt")
                    if not prompt and "messages" in data:
                        # OpenAI format
                        prompt = "\n".join(
                            f"{m.get('role', 'user')}: {m.get('content', '')}" for m in data["messages"]
                        )
                    code_only = bool(data.get("code_only", False))

                    if not prompt:
                        self.send_response(400)
                        self.end_headers()
                        self.wfile.write(b'{"error": "prompt is required"}')
                        return

                    logger.info(f"Incoming HTTP request with prompt length {len(prompt)}")
                    response_text = bridge.ask(prompt, code_only=code_only)

                    resp_data = {
                        "text": response_text,
                        "choices": [{"message": {"role": "assistant", "content": response_text}}],
                    }
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps(resp_data).encode("utf-8"))
                except Exception as e:
                    logger.error(f"Error handling request: {e}", exc_info=True)
                    self.send_response(500)
                    self.end_headers()
                    self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
            else:
                self.send_response(404)
                self.end_headers()

    server = HTTPServer(("127.0.0.1", port), Handler)
    logger.info(f"Serving Gemini Web Bridge API at http://127.0.0.1:{port}/generate")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("Stopping server...")
        server.server_close()


def main():
    parser = argparse.ArgumentParser(description="Gemini Web Bridge (Chrome CDP)")
    parser.add_argument("prompt", nargs="?", help="Prompt to send to Gemini")
    parser.add_argument("--cdp-url", default=DEFAULT_CDP_URL, help=f"CDP URL (default: {DEFAULT_CDP_URL})")
    parser.add_argument("--code-only", action="store_true", help="Extract only code blocks from response")
    parser.add_argument("--interactive", action="store_true", help="Run in interactive CLI loop")
    parser.add_argument("--serve", action="store_true", help="Run local HTTP server endpoint on --port")
    parser.add_argument("--port", type=int, default=8088, help="Port for HTTP server (default: 8088)")
    args = parser.parse_args()

    bridge = GeminiWebBridge(cdp_url=args.cdp_url)

    try:
        bridge.connect()
    except Exception as e:
        print(f"\n❌ Connection failed: {e}\n", file=sys.stderr)
        sys.exit(1)

    if args.serve:
        serve_http_server(bridge, port=args.port)
        return

    if args.interactive:
        print("\n=== Gemini Web Interactive Session ===")
        print("Type 'exit' or 'quit' to end.\n")
        while True:
            try:
                user_input = input("\nYou > ").strip()
                if not user_input:
                    continue
                if user_input.lower() in ("exit", "quit"):
                    break
                reply = bridge.ask(user_input, code_only=args.code_only)
                print(f"\nGemini >\n{reply}")
            except (KeyboardInterrupt, EOFError):
                break
        bridge.close()
        return

    if args.prompt:
        output = bridge.ask(args.prompt, code_only=args.code_only)
        print(output)
        bridge.close()
    else:
        parser.print_help()
        bridge.close()


if __name__ == "__main__":
    main()
