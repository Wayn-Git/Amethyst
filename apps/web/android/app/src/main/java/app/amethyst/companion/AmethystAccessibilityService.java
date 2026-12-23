package app.amethyst.companion;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;

/**
 * Accessibility service entry so Amethyst appears in Android Accessibility settings
 * for user-approved remote control and automation features.
 */
public class AmethystAccessibilityService extends AccessibilityService {

    private static volatile AmethystAccessibilityService instance;

    public static AmethystAccessibilityService getInstance() {
        return instance;
    }

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Passive unless a user-initiated remote action queries UI context.
    }

    @Override
    public void onInterrupt() {
        // Nothing queued to cancel.
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        if (instance == this) {
            instance = null;
        }
        return super.onUnbind(intent);
    }
}
