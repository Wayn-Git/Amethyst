package app.amethyst.companion;

import static org.junit.Assert.*;

import android.content.SharedPreferences;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.Test;

public class SharePendingStoreTest {

    private static final class InMemorySharedPreferences implements SharedPreferences {
        private final Map<String, Object> data = new HashMap<>();

        @Override
        public Map<String, ?> getAll() {
            return new HashMap<>(data);
        }

        @Override
        public String getString(String key, String defValue) {
            Object val = data.get(key);
            return val instanceof String ? (String) val : defValue;
        }

        @Override
        @SuppressWarnings("unchecked")
        public Set<String> getStringSet(String key, Set<String> defValues) {
            Object val = data.get(key);
            return val instanceof Set ? new HashSet<>((Set<String>) val) : defValues;
        }

        @Override
        public int getInt(String key, int defValue) {
            Object val = data.get(key);
            return val instanceof Integer ? (Integer) val : defValue;
        }

        @Override
        public long getLong(String key, long defValue) {
            Object val = data.get(key);
            return val instanceof Long ? (Long) val : defValue;
        }

        @Override
        public float getFloat(String key, float defValue) {
            Object val = data.get(key);
            return val instanceof Float ? (Float) val : defValue;
        }

        @Override
        public boolean getBoolean(String key, boolean defValue) {
            Object val = data.get(key);
            return val instanceof Boolean ? (Boolean) val : defValue;
        }

        @Override
        public boolean contains(String key) {
            return data.containsKey(key);
        }

        @Override
        public Editor edit() {
            return new Editor() {
                private final Map<String, Object> pending = new HashMap<>();
                private final Set<String> removals = new HashSet<>();
                private boolean clear = false;

                @Override
                public Editor putString(String key, String value) {
                    pending.put(key, value);
                    removals.remove(key);
                    return this;
                }

                @Override
                public Editor putStringSet(String key, Set<String> values) {
                    pending.put(key, values != null ? new HashSet<>(values) : null);
                    return this;
                }

                @Override
                public Editor putInt(String key, int value) {
                    pending.put(key, value);
                    return this;
                }

                @Override
                public Editor putLong(String key, long value) {
                    pending.put(key, value);
                    return this;
                }

                @Override
                public Editor putFloat(String key, float value) {
                    pending.put(key, value);
                    return this;
                }

                @Override
                public Editor putBoolean(String key, boolean value) {
                    pending.put(key, value);
                    return this;
                }

                @Override
                public Editor remove(String key) {
                    removals.add(key);
                    pending.remove(key);
                    return this;
                }

                @Override
                public Editor clear() {
                    clear = true;
                    pending.clear();
                    removals.clear();
                    return this;
                }

                @Override
                public boolean commit() {
                    apply();
                    return true;
                }

                @Override
                public void apply() {
                    if (clear) {
                        data.clear();
                    }
                    for (String rem : removals) {
                        data.remove(rem);
                    }
                    data.putAll(pending);
                }
            };
        }

        @Override
        public void registerOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener listener) {}

        @Override
        public void unregisterOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener listener) {}
    }

    @Test
    public void enqueueAndDrainAllPreservesOrderAndClearsQueue() {
        SharedPreferences prefs = new InMemorySharedPreferences();
        assertEquals(0, SharePendingStore.size(prefs));
        assertEquals("[]", SharePendingStore.drainAll(prefs));

        SharePendingStore.enqueue(prefs, "https://x.com/alice/status/1", "First Post", "");
        SharePendingStore.enqueue(prefs, "Line 1\nLine \"2\" \\ slash", "Note\tTitle", "https://example.com");

        assertEquals(2, SharePendingStore.size(prefs));

        String drained = SharePendingStore.drainAll(prefs);
        assertEquals(0, SharePendingStore.size(prefs));
        assertEquals("[]", SharePendingStore.drainAll(prefs));

        List<SharePendingStore.Entry> parsed = SharePendingStore.parseEntries(drained);
        assertEquals(2, parsed.size());
        assertEquals("https://x.com/alice/status/1", parsed.get(0).text);
        assertEquals("First Post", parsed.get(0).title);
        assertEquals("", parsed.get(0).url);

        assertEquals("Line 1\nLine \"2\" \\ slash", parsed.get(1).text);
        assertEquals("Note\tTitle", parsed.get(1).title);
        assertEquals("https://example.com", parsed.get(1).url);
    }

    @Test
    public void enqueueIgnoresBlankEntriesAndRecoversFromCorruptedJson() {
        SharedPreferences prefs = new InMemorySharedPreferences();
        SharePendingStore.enqueue(prefs, "   \n\t ", "  ", "   ");
        assertEquals(0, SharePendingStore.size(prefs));

        prefs.edit().putString(SharePendingStore.KEY_QUEUE, "{not-valid-json").commit();
        assertEquals(0, SharePendingStore.size(prefs));

        SharePendingStore.enqueue(prefs, "Recovered share", "", "");
        assertEquals(1, SharePendingStore.size(prefs));
        List<SharePendingStore.Entry> entries = SharePendingStore.parseEntries(SharePendingStore.drainAll(prefs));
        assertEquals(1, entries.size());
        assertEquals("Recovered share", entries.get(0).text);
    }
}
