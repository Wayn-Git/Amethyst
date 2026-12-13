import AppButton from '../../components/ui/AppButton.jsx'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'

export default function AppearanceSettingsScreen({
  appearance,
  onUpdateAppearance,
  onBack,
  onToast,
}) {
  const activeTheme = appearance?.theme || 'light'
  const textSize = appearance?.textSize || 'standard'
  const reduced = appearance?.reducedMotion || 'system'

  return (
    <Phase3SkyShell
      title="Appearance"
      subtitle="Theme and language"
      onBack={onBack}
      screenName="settings-appearance"
    >
      <h2 className="m2-section-h2">Theme</h2>
      <div className="m2-group m3-group" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Phase3Segmented
          label="App theme"
          value={activeTheme}
          onChange={(v) => {
            onUpdateAppearance({ theme: v })
            onToast({ message: `Theme set to ${v === 'system' ? 'System' : 'Light'}`, tone: 'neutral' })
          }}
          options={[
            { id: 'system', label: 'System' },
            { id: 'light', label: 'Light' },
          ]}
        />
        <p className="m5-helper-note">
          Light tokens are verified for contrast across all screens. Dark theme is not available yet.
        </p>
      </div>

      <h2 className="m2-section-h2">Text size</h2>
      <div className="m2-group m3-group" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Phase3Segmented
          label="Text size"
          value={textSize}
          onChange={(v) => {
            onUpdateAppearance({ textSize: v })
            onToast({ message: `Text size set to ${v === 'large' ? 'Large (1.15x)' : 'Standard'}`, tone: 'neutral' })
          }}
          options={[
            { id: 'standard', label: 'Standard' },
            { id: 'large', label: 'Large' },
          ]}
        />
      </div>

      <h2 className="m2-section-h2">Reduced motion</h2>
      <div className="m2-group m3-group" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Phase3Segmented
          label="Reduced motion"
          value={reduced}
          onChange={(v) => {
            onUpdateAppearance({ reducedMotion: v })
            onToast({
              message:
                v === 'on'
                  ? 'Reduced motion turned on'
                  : v === 'off'
                    ? 'Full smooth motion turned on'
                    : 'Following system reduced motion',
              tone: 'neutral',
            })
          }}
          options={[
            { id: 'system', label: 'System' },
            { id: 'on', label: 'On' },
            { id: 'off', label: 'Off' },
          ]}
        />
      </div>

      <h2 className="m2-section-h2">Language</h2>
      <div className="m2-group m3-group">
        <div className="m2-row">
          <span className="m2-row-copy">
            <b>Language</b>
            <span>English · Inter Tight</span>
          </span>
          <span className="m5-row-trail m5-row-trail--muted">Default</span>
        </div>
      </div>

      <h2 className="m2-section-h2">Preview</h2>
      <div className="m5-live-preview-card">
        <span className="m2-row-copy">
          <b>Sample row at current text size</b>
          <span>Changes apply immediately without restarting the app.</span>
        </span>
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--primary"
          onClick={() => onToast({ message: 'Preview interaction works cleanly', tone: 'success' })}
        >
          Test feedback
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}

