package app.amethyst.companion;

import static org.junit.Assert.*;

import org.junit.Test;

public class ShareHelpersUnitTest {

    @Test
    public void extractSharePayloadHandlesEmptyAndFallbacks() {
        ShareReceiverActivity.SharePayload empty =
            ShareReceiverActivity.extractSharePayload("  \n\t  ", null, "   ", null);
        assertTrue(empty.isEmpty());

        ShareReceiverActivity.SharePayload fromText =
            ShareReceiverActivity.extractSharePayload(
                " https://x.com/example/status/123 ",
                "Subject Title",
                "Fallback Title",
                null
            );
        assertFalse(fromText.isEmpty());
        assertEquals("https://x.com/example/status/123", fromText.text);
        assertEquals("Subject Title", fromText.title);
        assertEquals("", fromText.url);

        ShareReceiverActivity.SharePayload fromDataFallback =
            ShareReceiverActivity.extractSharePayload(null, null, "Page Title", "https://example.com/article");
        assertFalse(fromDataFallback.isEmpty());
        assertEquals("https://example.com/article", fromDataFallback.text);
        assertEquals("Page Title", fromDataFallback.title);
        assertEquals("", fromDataFallback.url);

        ShareReceiverActivity.SharePayload withDistinctDataUrl =
            ShareReceiverActivity.extractSharePayload("Read this", null, null, "https://example.com/a");
        assertEquals("Read this", withDistinctDataUrl.text);
        assertEquals("https://example.com/a", withDistinctDataUrl.url);
    }

    @Test
    public void splitCiphertextAndIvMatchesAparajitaDelimiter() {
        String valid = "ZW5jcnlwdGVk\u0010aXYxMjM";
        String[] parts = AmethystSecureStore.splitCiphertextAndIv(valid);
        assertNotNull(parts);
        assertEquals("ZW5jcnlwdGVk", parts[0]);
        assertEquals("aXYxMjM", parts[1]);

        assertNull(AmethystSecureStore.splitCiphertextAndIv(null));
        assertNull(AmethystSecureStore.splitCiphertextAndIv(""));
        assertNull(AmethystSecureStore.splitCiphertextAndIv("no-delimiter"));
        assertNull(AmethystSecureStore.splitCiphertextAndIv("\u0010onlyIv"));
        assertNull(AmethystSecureStore.splitCiphertextAndIv("onlyData\u0010"));
        assertNull(AmethystSecureStore.splitCiphertextAndIv("a\u0010b\u0010c"));
    }

    @Test
    public void workerServiceHelpersFormatAndEscapeSafely() {
        assertEquals(0, ShareSaveService.clampPercent(-15));
        assertEquals(42, ShareSaveService.clampPercent(42));
        assertEquals(100, ShareSaveService.clampPercent(150));

        assertEquals("Saving to Amethyst\u2026", ShareSaveService.buildProgressTitle("  "));
        assertEquals("Saving: Reel", ShareSaveService.buildProgressTitle(" Reel "));
        assertEquals("Saved to Amethyst", ShareSaveService.buildCompletionTitle(null));
        assertEquals("Saved: Article", ShareSaveService.buildCompletionTitle(" Article "));

        assertTrue(ShareSaveService.isOfflineError("Unable to resolve host example.com"));
        assertTrue(ShareSaveService.isOfflineError("Socket timed out"));
        assertFalse(ShareSaveService.isOfflineError("HTTP 401 unauthorized"));

        assertFalse(ShareSaveService.isRunning());
        assertTrue(ShareSaveService.isAuthError("HTTP 401 unauthorized"));
        assertTrue(ShareSaveService.isAuthError("Re-scan QR on your PC"));
        assertTrue(ShareSaveService.isAuthError("Invalid auth token"));
        assertFalse(ShareSaveService.isAuthError("Unable to resolve host"));
        assertEquals("Save failed \u2014 re-scan QR on PC", ShareSaveService.buildFailToastMessage("Re-scan QR on your PC"));
        assertEquals("Save failed \u2014 re-scan QR on PC", ShareSaveService.buildFailToastMessage("HTTP 401"));
        assertEquals("Save failed \u2014 saved offline", ShareSaveService.buildFailToastMessage("Network unreachable"));
        assertEquals("Save failed \u2014 saved offline", ShareSaveService.buildFailToastMessage(null));

        assertTrue(ShareSaveService.isJsonContentType("application/json; charset=utf-8"));
        assertTrue(ShareSaveService.isJsonContentType("application/problem+json"));
        assertFalse(ShareSaveService.isJsonContentType("text/html"));

        assertEquals("null", ShareSaveService.quoteJsString(null));
        assertEquals(
            "\"a\\\"b\\\\c\\nd\\u003c/script>\\u2028\"",
            ShareSaveService.quoteJsString("a\"b\\c\nd</script>\u2028")
        );
    }

    @Test
    public void httpSchemeOriginAndRedirectHelpersBehaveCorrectly() {
        assertTrue(ShareSaveService.isAllowedHttpUrl("HTTPS://EXAMPLE.COM/path"));
        assertTrue(ShareSaveService.isAllowedHttpUrl("  http://localhost:8000/api "));
        assertFalse(ShareSaveService.isAllowedHttpUrl("file:///etc/passwd"));
        assertFalse(ShareSaveService.isAllowedHttpUrl("javascript:alert(1)"));
        assertFalse(ShareSaveService.isAllowedHttpUrl(null));

        assertTrue(ShareSaveService.isSameOrigin("https://x.com/a", "HTTPS://X.COM:443/b"));
        assertFalse(ShareSaveService.isSameOrigin("https://t.co/abc", "https://x.com/alice/status/1"));
        assertFalse(ShareSaveService.isSameOrigin("http://example.com/a", "https://example.com/a"));

        assertFalse(ShareSaveService.shouldStripHeaderOnRedirect(true, "Authorization"));
        assertTrue(ShareSaveService.shouldStripHeaderOnRedirect(false, "Authorization"));
        assertTrue(ShareSaveService.shouldStripHeaderOnRedirect(false, "cookie"));
        assertFalse(ShareSaveService.shouldStripHeaderOnRedirect(false, "User-Agent"));

        assertTrue(ShareSaveService.shouldFollowRedirect("GET", 301));
        assertTrue(ShareSaveService.shouldFollowRedirect("GET", 302));
        assertTrue(ShareSaveService.shouldFollowRedirect("HEAD", 308));
        assertFalse(ShareSaveService.shouldFollowRedirect("POST", 302));
        assertFalse(ShareSaveService.shouldFollowRedirect("GET", 200));
    }
}
