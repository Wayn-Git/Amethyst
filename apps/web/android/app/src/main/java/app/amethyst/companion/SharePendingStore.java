package app.amethyst.companion;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;

/**
 * Thread-safe SharedPreferences queue bridging ShareReceiverActivity and ShareSaveService.
 */
public final class SharePendingStore {

    static final String PREFS_NAME = "amethyst_bg_share_queue";
    static final String KEY_QUEUE = "pending_shares";
    static final String KEY_LAST_COMPLETED_AT = "last_completed_at";

    static final class Entry {
        final String text;
        final String title;
        final String url;

        Entry(String text, String title, String url) {
            this.text = text != null ? text : "";
            this.title = title != null ? title : "";
            this.url = url != null ? url : "";
        }
    }

    private SharePendingStore() {}

    public static synchronized void enqueue(Context context, String text, String title, String url) {
        if (context == null) {
            return;
        }
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        enqueue(prefs, text, title, url);
    }

    static synchronized void enqueue(SharedPreferences prefs, String text, String title, String url) {
        if (prefs == null) {
            return;
        }
        String safeText = text != null ? text : "";
        String safeTitle = title != null ? title : "";
        String safeUrl = url != null ? url : "";
        if (safeText.trim().isEmpty() && safeTitle.trim().isEmpty() && safeUrl.trim().isEmpty()) {
            return;
        }
        List<Entry> entries = parseEntries(prefs.getString(KEY_QUEUE, "[]"));
        entries.add(new Entry(safeText, safeTitle, safeUrl));
        prefs.edit().putString(KEY_QUEUE, serializeEntries(entries)).commit();
    }

    public static synchronized String drainAll(Context context) {
        if (context == null) {
            return "[]";
        }
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return drainAll(prefs);
    }

    static synchronized String drainAll(SharedPreferences prefs) {
        if (prefs == null) {
            return "[]";
        }
        List<Entry> entries = parseEntries(prefs.getString(KEY_QUEUE, "[]"));
        if (entries.isEmpty()) {
            return "[]";
        }
        prefs.edit().putString(KEY_QUEUE, "[]").commit();
        return serializeEntries(entries);
    }

    public static synchronized int size(Context context) {
        if (context == null) {
            return 0;
        }
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return size(prefs);
    }

    static synchronized int size(SharedPreferences prefs) {
        if (prefs == null) {
            return 0;
        }
        return parseEntries(prefs.getString(KEY_QUEUE, "[]")).size();
    }

    public static synchronized void markCompleted(Context context) {
        if (context == null) {
            return;
        }
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putLong(KEY_LAST_COMPLETED_AT, System.currentTimeMillis()).apply();
    }

    public static synchronized long getLastCompletedAt(Context context) {
        if (context == null) {
            return 0L;
        }
        SharedPreferences prefs = context.getApplicationContext()
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getLong(KEY_LAST_COMPLETED_AT, 0L);
    }

    static String serializeEntries(List<Entry> entries) {
        StringBuilder sb = new StringBuilder();
        sb.append('[');
        for (int i = 0; i < entries.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            Entry e = entries.get(i);
            sb.append("{\"text\":");
            appendJsonString(sb, e.text);
            sb.append(",\"title\":");
            appendJsonString(sb, e.title);
            sb.append(",\"url\":");
            appendJsonString(sb, e.url);
            sb.append('}');
        }
        sb.append(']');
        return sb.toString();
    }

    private static void appendJsonString(StringBuilder sb, String value) {
        if (value == null) {
            sb.append("\"\"");
            return;
        }
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"':
                    sb.append("\\\"");
                    break;
                case '\\':
                    sb.append("\\\\");
                    break;
                case '\b':
                    sb.append("\\b");
                    break;
                case '\f':
                    sb.append("\\f");
                    break;
                case '\n':
                    sb.append("\\n");
                    break;
                case '\r':
                    sb.append("\\r");
                    break;
                case '\t':
                    sb.append("\\t");
                    break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                    break;
            }
        }
        sb.append('"');
    }

    static List<Entry> parseEntries(String raw) {
        List<Entry> result = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) {
            return result;
        }
        try {
            JsonParser parser = new JsonParser(raw);
            parser.skipWhitespace();
            if (!parser.consume('[')) {
                return result;
            }
            parser.skipWhitespace();
            if (parser.peek() == ']') {
                return result;
            }
            while (!parser.eof()) {
                parser.skipWhitespace();
                Entry entry = parser.readEntryObject();
                if (entry != null) {
                    result.add(entry);
                }
                parser.skipWhitespace();
                if (parser.consume(',')) {
                    continue;
                }
                if (parser.consume(']')) {
                    break;
                }
                break;
            }
        } catch (Exception ignored) {
            return new ArrayList<>();
        }
        return result;
    }

    private static final class JsonParser {
        private final String input;
        private int pos;

        JsonParser(String input) {
            this.input = input;
        }

        boolean eof() {
            return pos >= input.length();
        }

        char peek() {
            return eof() ? '\0' : input.charAt(pos);
        }

        void skipWhitespace() {
            while (!eof()) {
                char c = input.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
                    pos++;
                } else {
                    break;
                }
            }
        }

        boolean consume(char expected) {
            if (!eof() && input.charAt(pos) == expected) {
                pos++;
                return true;
            }
            return false;
        }

        Entry readEntryObject() {
            if (!consume('{')) {
                throw new IllegalStateException("Expected '{'");
            }
            String text = "";
            String title = "";
            String url = "";
            skipWhitespace();
            if (consume('}')) {
                return new Entry(text, title, url);
            }
            while (!eof()) {
                skipWhitespace();
                String key = readString();
                skipWhitespace();
                if (!consume(':')) {
                    throw new IllegalStateException("Expected ':'");
                }
                skipWhitespace();
                String val = readNullableStringOrSkip();
                if ("text".equals(key)) {
                    text = val != null ? val : "";
                } else if ("title".equals(key)) {
                    title = val != null ? val : "";
                } else if ("url".equals(key)) {
                    url = val != null ? val : "";
                }
                skipWhitespace();
                if (consume(',')) {
                    continue;
                }
                if (consume('}')) {
                    break;
                }
                throw new IllegalStateException("Expected ',' or '}'");
            }
            return new Entry(text, title, url);
        }

        String readNullableStringOrSkip() {
            if (peek() == '"') {
                return readString();
            }
            if (input.startsWith("null", pos)) {
                pos += 4;
                return "";
            }
            skipValue();
            return "";
        }

        String readString() {
            if (!consume('"')) {
                throw new IllegalStateException("Expected '\"'");
            }
            StringBuilder sb = new StringBuilder();
            while (!eof()) {
                char c = input.charAt(pos++);
                if (c == '"') {
                    return sb.toString();
                }
                if (c == '\\') {
                    if (eof()) {
                        throw new IllegalStateException("Unterminated escape");
                    }
                    char esc = input.charAt(pos++);
                    switch (esc) {
                        case '"':
                        case '\\':
                        case '/':
                            sb.append(esc);
                            break;
                        case 'b':
                            sb.append('\b');
                            break;
                        case 'f':
                            sb.append('\f');
                            break;
                        case 'n':
                            sb.append('\n');
                            break;
                        case 'r':
                            sb.append('\r');
                            break;
                        case 't':
                            sb.append('\t');
                            break;
                        case 'u':
                            if (pos + 4 > input.length()) {
                                throw new IllegalStateException("Invalid unicode escape");
                            }
                            String hex = input.substring(pos, pos + 4);
                            pos += 4;
                            sb.append((char) Integer.parseInt(hex, 16));
                            break;
                        default:
                            sb.append(esc);
                            break;
                    }
                } else {
                    sb.append(c);
                }
            }
            throw new IllegalStateException("Unterminated string");
        }

        void skipValue() {
            skipWhitespace();
            char c = peek();
            if (c == '"') {
                readString();
            } else if (c == '{') {
                pos++;
                int depth = 1;
                while (!eof() && depth > 0) {
                    char next = peek();
                    if (next == '"') {
                        readString();
                    } else if (next == '{') {
                        depth++;
                        pos++;
                    } else if (next == '}') {
                        depth--;
                        pos++;
                    } else {
                        pos++;
                    }
                }
            } else if (c == '[') {
                pos++;
                int depth = 1;
                while (!eof() && depth > 0) {
                    char next = peek();
                    if (next == '"') {
                        readString();
                    } else if (next == '[') {
                        depth++;
                        pos++;
                    } else if (next == ']') {
                        depth--;
                        pos++;
                    } else {
                        pos++;
                    }
                }
            } else {
                while (!eof()) {
                    char next = peek();
                    if (next == ',' || next == '}' || next == ']') {
                        break;
                    }
                    pos++;
                }
            }
        }
    }
}
