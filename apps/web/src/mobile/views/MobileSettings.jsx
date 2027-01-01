import { useState, useEffect, useCallback, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { storedIdentity, saveIdentity } from '../../lib/credentials.js'
import { safeStorage } from '../../lib/storage.js'
import { getTransportManager } from '../../lib/sync/transportManager.js'
import { api } from '../../api.js'
import { resetGeminiHealth } from '../llmClient.js'
import { BottomSheet } from '../components/libraryUi.jsx'
import LibrarySettingsScreen from '../components/library/LibrarySettingsScreen.jsx'
import MobilePhoneBridge from './MobilePhoneBridge.jsx'

const THEMES = [
  { id: 'Dark', label: 'Dark', desc: 'Pure black & violet' },
  { id: 'Light', label: 'Light', desc: 'Clean off-white & violet' },
  { id: 'System', label: 'System', desc: 'Match device dark/light mode' },
]

const LANGUAGES = [
  { code: 'en', label: 'English (US)' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'ja', label: '日本語' },
  { code: 'zh', label: '中文' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'ar', label: 'العربية' },
]

export default function MobileSettings({
  onClose,
  onOpenDiagnostics,
  onOpenSpikes,
  onUnpair,
  transportMode,
}) {
  // Modal / Subview State: null | 'profile' | 'appearance' | 'language' | 'notifications' | 'models' | 'connectors' | 'mstodo' | 'library'
  const [activeModal, setActiveModal] = useState(null)

  // Profile State
  const [profile, setProfile] = useState(() => {
    const id = storedIdentity()
    return {
      name: id?.name || id?.user_name || 'Nova',
      full_name: id?.full_name || '',
      email: id?.email || '',
      handle: id?.handle || '',
    }
  })
  const [profileDraft, setProfileDraft] = useState({ name: '', full_name: '', email: '', handle: '' })
  const [savingProfile, setSavingProfile] = useState(false)

  // Appearance & Language State
  const [appearance, setAppearance] = useState(() => safeStorage.getItem('amethyst.theme') || 'Dark')
  const [language, setLanguage] = useState(() => safeStorage.getItem('amethyst.language') || 'en')

  // Notification Switches
  const [pushEnabled, setPushEnabled] = useState(() => safeStorage.getItem('amethyst.push_notifications') === '1')
  const [soundEnabled, setSoundEnabled] = useState(() => safeStorage.getItem('amethyst.sound_effects') !== '0')
  const [taskAlertsEnabled, setTaskAlertsEnabled] = useState(() => safeStorage.getItem('amethyst.task_alerts') !== '0')
  const [briefingEnabled, setBriefingEnabled] = useState(() => safeStorage.getItem('amethyst.briefing_alerts') !== '0')

  // Security & Sync
  const [faceIdEnabled, setFaceIdEnabled] = useState(true)
  const [phoneSharingEnabled, setPhoneSharingEnabled] = useState(true)
  const initialHost = storedIdentity()?.hostUrl || safeStorage.getItem('amethyst.pc_host') || ''
  const [pcHost, setPcHost] = useState(initialHost)
  const [editingHost, setEditingHost] = useState(false)
  const [hostInput, setHostInput] = useState(initialHost)
  const [testShareStatus, setTestShareStatus] = useState('')
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false)
  const [revoking, setRevoking] = useState(false)

  // Models State
  const [providers, setProviders] = useState([])
  const [loadingProviders, setLoadingProviders] = useState(false)
  const [selectedProviderSlug, setSelectedProviderSlug] = useState('google')
  const [providerApiKey, setProviderApiKey] = useState('')
  const [savingKey, setSavingKey] = useState(false)

  // Connectors State
  const [connections, setConnections] = useState([])
  const [loadingConnections, setLoadingConnections] = useState(false)

  // Microsoft To Do State
  const [msStatus, setMsStatus] = useState({ connected: false, loading: true })
  const [msDeviceFlow, setMsDeviceFlow] = useState(null)
  const [msPolling, setMsPolling] = useState(false)
  const msPollTimerRef = useRef(null)

  // Feedback Toast
  const [toastMsg, setToastMsg] = useState('')
  const showToast = useCallback((msg) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg(''), 3000)
  }, [])

  // Initial Data Fetch
  useEffect(() => {
    api.userProfile().then((res) => {
      if (res && res.name) {
        setProfile((prev) => ({
          ...prev,
          name: res.name,
          full_name: res.full_name || '',
          email: res.email || '',
          handle: res.handle || '',
        }))
      }
    }).catch(() => {})

    api.microsoftStatus?.().then((res) => {
      setMsStatus({
        connected: Boolean(res?.connected || res?.active),
        email: res?.user_email || res?.email || '',
        loading: false,
      })
    }).catch(() => setMsStatus({ connected: false, loading: false }))
  }, [])

  // Load Models when Models modal opens
  useEffect(() => {
    if (activeModal === 'models') {
      setLoadingProviders(true)
      api.providers().then((res) => {
        if (Array.isArray(res)) setProviders(res)
      }).catch(() => {}).finally(() => setLoadingProviders(false))
    }
    if (activeModal === 'connectors') {
      setLoadingConnections(true)
      api.connections().then((res) => {
        if (Array.isArray(res)) setConnections(res)
      }).catch(() => {}).finally(() => setLoadingConnections(false))
    }
    if (activeModal === 'profile') {
      setProfileDraft({
        name: profile.name || '',
        full_name: profile.full_name || '',
        email: profile.email || '',
        handle: profile.handle || '',
      })
    }
  }, [activeModal, profile])

  // Profile Save
  const handleSaveProfile = async (e) => {
    e?.preventDefault()
    if (!profileDraft.name.trim()) return
    setSavingProfile(true)
    try {
      const payload = {
        name: profileDraft.name.trim(),
        full_name: profileDraft.full_name.trim(),
        email: profileDraft.email.trim(),
        handle: profileDraft.handle.trim(),
      }
      await api.updateProfile(payload)
      const nextProfile = { ...(profile || {}), ...payload }
      setProfile(nextProfile)
      try {
        safeStorage.setItem('amethyst_user_profile', JSON.stringify(nextProfile))
      } catch {}
      window.dispatchEvent(new CustomEvent('amethyst:profile-updated', { detail: nextProfile }))
      const current = storedIdentity()
      if (current) {
        await saveIdentity({ ...current, ...payload })
      }
      showToast('Profile updated successfully')
      setActiveModal(null)
    } catch (err) {
      showToast(`Failed to update profile: ${err.message}`)
    } finally {
      setSavingProfile(false)
    }
  }

  // Theme Select
  const handleSelectTheme = (themeId) => {
    setAppearance(themeId)
    safeStorage.setItem('amethyst.theme', themeId)
    const normalized = themeId.toLowerCase()
    document.documentElement.dataset.theme = normalized === 'system' ? 'dark' : normalized
    showToast(`Appearance set to ${themeId}`)
    setActiveModal(null)
  }

  // Language Select
  const handleSelectLanguage = (code) => {
    setLanguage(code)
    safeStorage.setItem('amethyst.language', code)
    const lang = LANGUAGES.find((l) => l.code === code)
    showToast(`Language set to ${lang?.label || code}`)
    setActiveModal(null)
  }

  // Save Host Address
  const handleSaveHost = async () => {
    const trimmed = hostInput.trim().replace(/\/+$/, '')
    const formatted = trimmed.startsWith('http') ? trimmed : `http://${trimmed}`
    setPcHost(formatted)
    safeStorage.setItem('amethyst.pc_host', formatted)
    const current = storedIdentity()
    if (current) {
      await saveIdentity({ ...current, hostUrl: formatted })
    }
    try {
      const tm = getTransportManager()
      tm.forcePath('direct')
      await tm.probe()
    } catch {}
    setEditingHost(false)
    showToast('PC host updated')
  }

  // Save API Key for Model Provider
  const handleSaveProviderKey = async () => {
    if (!providerApiKey.trim()) return
    setSavingKey(true)
    try {
      await api.addProvider({
        provider: selectedProviderSlug,
        api_key: providerApiKey.trim(),
      })
      showToast(`${selectedProviderSlug.toUpperCase()} API key saved`)
      setProviderApiKey('')
      if (selectedProviderSlug === 'google' || selectedProviderSlug === 'gemini') {
        resetGeminiHealth()
      }
      const fresh = await api.providers()
      if (Array.isArray(fresh)) setProviders(fresh)
    } catch (err) {
      showToast(`Key error: ${err.message}`)
    } finally {
      setSavingKey(false)
    }
  }

  // Microsoft To Do Device Auth Flow
  const handleStartMsDeviceAuth = async () => {
    try {
      setMsPolling(true)
      const res = await api.startMicrosoftDeviceAuth()
      if (res && res.user_code) {
        setMsDeviceFlow({
          userCode: res.user_code,
          deviceCode: res.device_code,
          verificationUri: res.verification_uri || 'https://microsoft.com/devicelogin',
        })

        if (msPollTimerRef.current) clearInterval(msPollTimerRef.current)
        msPollTimerRef.current = setInterval(async () => {
          try {
            const pollRes = await api.pollMicrosoftDeviceAuth(res.device_code)
            if (pollRes && (pollRes.status === 'success' || pollRes.access_token)) {
              clearInterval(msPollTimerRef.current)
              setMsPolling(false)
              setMsDeviceFlow(null)
              setMsStatus({ connected: true, email: pollRes.user_email || 'Connected', loading: false })
              showToast('Microsoft To Do connected!')
            }
          } catch {
            // Keep polling until user completes login or timeout
          }
        }, 3000)
      }
    } catch (err) {
      setMsPolling(false)
      showToast(`Could not start Microsoft login: ${err.message}`)
    }
  }

  const handleDisconnectMs = async () => {
    try {
      if (msPollTimerRef.current) clearInterval(msPollTimerRef.current)
      await api.disconnectMicrosoft()
      setMsStatus({ connected: false, email: '', loading: false })
      setMsDeviceFlow(null)
      setMsPolling(false)
      showToast('Microsoft To Do disconnected')
    } catch (err) {
      showToast(`Disconnect error: ${err.message}`)
    }
  }

  // Test Share
  const handleTestShare = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        setTestShareStatus('Opening Android share menu…')
        await navigator.share({
          title: 'Amethyst Article',
          text: 'Check this article saved to Amethyst: https://amethyst.local/test-share',
          url: 'https://amethyst.local/test-share',
        })
        setTestShareStatus('Share sheet opened! Long-press Amethyst to Pin.')
        setTimeout(() => setTestShareStatus(''), 5000)
        return
      }
      setTestShareStatus('Enqueuing test link…')
      const { enqueueShare } = await import('../shareQueue.js')
      await enqueueShare('https://github.com/amethyst/amethyst')
      setTestShareStatus('Test item added! Check Library & share queue.')
      setTimeout(() => setTestShareStatus(''), 4500)
    } catch (err) {
      if (err.name === 'AbortError') {
        setTestShareStatus('')
      } else {
        setTestShareStatus(`Failed: ${err.message}`)
      }
    }
  }

  return (
    <motion.div
      className="s"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 140,
        background: '#F2F2F7',
        maxWidth: 480,
        margin: '0 auto',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
      }}
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="b" style={{ paddingBottom: 40, gap: 14 }}>
        {/* Header */}
        <div className="r sp" style={{ paddingTop: 8 }}>
          <button
            type="button"
            className="ib"
            aria-label="Back"
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <div className="ttl" style={{ fontSize: 17, fontWeight: 700 }}>
            Settings
          </div>
          <span style={{ width: 44 }} />
        </div>

        {/* User Profile Card */}
        <div
          className="c"
          style={{
            padding: '14px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            boxShadow: '0 2px 10px rgba(0,0,0,0.04)',
          }}
          onClick={() => setActiveModal('profile')}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: '50%',
                background: '#0F0F12',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 18,
                fontWeight: 700,
              }}
            >
              {profile.name.charAt(0).toUpperCase()}
            </div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#0F0F12' }}>{profile.name}</div>
              <div style={{ fontSize: 13, color: '#8E8E93' }}>
                {profile.handle || profile.email || 'Customize profile & identity'}
              </div>
            </div>
          </div>
          <button
            type="button"
            className="ch glass"
            style={{ fontSize: 12, padding: '5px 12px', cursor: 'pointer' }}
            onClick={(e) => {
              e.stopPropagation()
              setActiveModal('profile')
            }}
          >
            Edit
          </button>
        </div>

        {/* General Preferences */}
        <div className="m" style={{ margin: '4px 0 -6px 4px' }}>
          General
        </div>
        <div className="c" style={{ padding: '4px 16px' }}>
          {/* Appearance */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('appearance')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93 6.34 6.34M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66 4.93 19.07M19.07 4.93l-1.41 1.41" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Appearance</div>
              <div className="m">{appearance}</div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          <div className="hr" />

          {/* Language */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('language')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Language</div>
              <div className="m">
                {LANGUAGES.find((l) => l.code === language)?.label || 'English (US)'}
              </div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          <div className="hr" />

          {/* Notifications */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('notifications')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Notifications</div>
              <div className="m">{pushEnabled ? 'Enabled' : 'Customized alerts'}</div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          <div className="hr" />

          {/* Phone bridge (native companion features) */}
        <div
          className="r"
          style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
          onClick={() => setActiveModal('phonebridge')}
        >
          <span className="it">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="7" y="2" width="10" height="20" rx="2" />
              <path d="M11 18h2" />
            </svg>
          </span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 500 }}>Phone bridge</div>
            <div className="m">Notifications, clipboard, files, controls</div>
          </div>
          <span style={{ color: '#8E8E93', display: 'flex' }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 18 6-6-6-6" />
            </svg>
          </span>
        </div>

        {/* Library & Saves Settings */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('library')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Library &amp; Saves</div>
              <div className="m">Auto-save, default view, reminders, tags</div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>
        </div>

        {/* AI & Integrations Section */}
        <div className="m" style={{ margin: '4px 0 -6px 4px' }}>
          AI, Integrations &amp; Tools
        </div>
        <div className="c" style={{ padding: '4px 16px' }}>
          {/* Models & Keys */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('models')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect width="16" height="16" x="4" y="4" rx="2" />
                <rect width="6" height="6" x="9" y="9" rx="1" />
                <path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Models &amp; Keys</div>
              <div className="m">Claude, Gemini, OpenAI, Ollama</div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          <div className="hr" />

          {/* Connectors */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('connectors')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Connectors</div>
              <div className="m">Mail, calendar, GitHub, Slack</div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          <div className="hr" />

          {/* Microsoft To Do */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setActiveModal('mstodo')}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="m9 12 2 2 4-4" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Microsoft To Do</div>
              <div className="m">
                {msStatus.connected ? `Connected (${msStatus.email || 'Active'})` : 'Sign in to sync tasks'}
              </div>
            </div>
            <span className={`ch ${msStatus.connected ? 'is-active' : ''}`} style={{ fontSize: 11, padding: '3px 8px' }}>
              {msStatus.connected ? 'Linked' : 'Setup'}
            </span>
          </div>

          <div className="hr" />

          {/* Phone sharing queue */}
          <div className="r" style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}>
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Phone sharing</div>
              <div className="m">Queue captures while PC is offline</div>
            </div>
            <button
              type="button"
              className={`tg ${phoneSharingEnabled ? '' : 'off'}`}
              aria-label="Toggle phone sharing"
              onClick={() => setPhoneSharingEnabled(!phoneSharingEnabled)}
            >
              <i />
            </button>
          </div>
        </div>

        {/* Connections & Devices Section */}
        <div className="m" style={{ margin: '4px 0 -6px 4px' }}>
          Connections &amp; Sync
        </div>
        <div className="c" style={{ padding: '4px 16px' }}>
          {/* PC Host IP */}
          <div style={{ padding: '12px 0' }}>
            <div className="r sp" style={{ marginBottom: editingHost ? 8 : 0 }}>
              <div className="r" style={{ gap: 12 }}>
                <span className="it">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect width="20" height="14" x="2" y="3" rx="2" />
                    <line x1="8" x2="16" y1="21" y2="21" />
                    <line x1="12" x2="12" y1="17" y2="21" />
                  </svg>
                </span>
                <div>
                  <div style={{ fontWeight: 500 }}>PC Host Address</div>
                  <div className="m" style={{ fontFamily: 'monospace', fontSize: 11.5 }}>
                    {pcHost || 'Not configured'}
                  </div>
                </div>
              </div>
              {!editingHost ? (
                <button
                  type="button"
                  className="ch glass"
                  style={{ fontSize: 12, padding: '5px 12px', cursor: 'pointer' }}
                  onClick={() => {
                    setHostInput(pcHost)
                    setEditingHost(true)
                  }}
                >
                  Edit
                </button>
              ) : null}
            </div>

            {editingHost && (
              <div className="r" style={{ gap: 8, marginTop: 8 }}>
                <input
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  placeholder="e.g. 192.168.1.100:8000"
                  style={{
                    flex: 1,
                    height: 38,
                    padding: '0 12px',
                    borderRadius: 10,
                    border: '1px solid #D1D1D6',
                    fontSize: 13,
                    fontFamily: 'monospace',
                  }}
                />
                <button
                  type="button"
                  className="bt"
                  style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                  onClick={handleSaveHost}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="ch"
                  style={{ minHeight: 38, padding: '0 12px', fontSize: 13 }}
                  onClick={() => setEditingHost(false)}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          <div className="hr" />

          {/* Connection Diagnostics */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={onOpenDiagnostics}
          >
            <span className="it">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500 }}>Connection diagnostics</div>
              <div className="m">Ping, latency, network trace</div>
            </div>
            <span style={{ color: '#8E8E93', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          {/* Spike Harness */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer', borderTop: '1px solid rgba(0,0,0,0.06)' }}
            onClick={onOpenSpikes}
          >
            <span className="it" style={{ color: 'var(--ok)' }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500, color: 'var(--ok)' }}>Spike Harness (Debug)</div>
              <div className="m">Run tests &amp; export results.json</div>
            </div>
            <span style={{ color: 'var(--ok)', display: 'flex' }}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </div>

          <div className="hr" />

          {/* Revoke This Phone */}
          <div
            className="r"
            style={{ padding: '12px 0', gap: 12, cursor: 'pointer' }}
            onClick={() => setShowRevokeConfirm(true)}
          >
            <span className="it" style={{ background: '#FEE2E2', color: '#DC2626' }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                <line x1="2" x2="22" y1="2" y2="22" />
              </svg>
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 500, color: '#DC2626' }}>Revoke this phone</div>
              <div className="m">Clear paired credentials</div>
            </div>
          </div>
        </div>
      </div>

      {/* Profile Edit BottomSheet */}
      <BottomSheet open={activeModal === 'profile'} onClose={() => setActiveModal(null)} headTitle="Edit Profile">
        <form onSubmit={handleSaveProfile} style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#8E8E93', marginBottom: 6 }}>
              DISPLAY NAME
            </label>
            <input
              type="text"
              value={profileDraft.name}
              onChange={(e) => setProfileDraft((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. Wayne"
              style={{ width: '100%', height: 46, borderRadius: 12, border: '1px solid #D1D1D6', padding: '0 12px', fontSize: 16 }}
              required
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#8E8E93', marginBottom: 6 }}>
              FULL NAME
            </label>
            <input
              type="text"
              value={profileDraft.full_name}
              onChange={(e) => setProfileDraft((p) => ({ ...p, full_name: e.target.value }))}
              placeholder="e.g. Bruce Wayne"
              style={{ width: '100%', height: 46, borderRadius: 12, border: '1px solid #D1D1D6', padding: '0 12px', fontSize: 16 }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#8E8E93', marginBottom: 6 }}>
              EMAIL
            </label>
            <input
              type="email"
              value={profileDraft.email}
              onChange={(e) => setProfileDraft((p) => ({ ...p, email: e.target.value }))}
              placeholder="wayne@example.com"
              style={{ width: '100%', height: 46, borderRadius: 12, border: '1px solid #D1D1D6', padding: '0 12px', fontSize: 16 }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#8E8E93', marginBottom: 6 }}>
              HANDLE
            </label>
            <input
              type="text"
              value={profileDraft.handle}
              onChange={(e) => setProfileDraft((p) => ({ ...p, handle: e.target.value }))}
              placeholder="@wayne"
              style={{ width: '100%', height: 46, borderRadius: 12, border: '1px solid #D1D1D6', padding: '0 12px', fontSize: 16 }}
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile || !profileDraft.name.trim()}
            style={{
              width: '100%',
              height: 48,
              borderRadius: 14,
              border: 0,
              background: '#0B5FD9',
              color: '#fff',
              fontSize: 16,
              fontWeight: 700,
              cursor: 'pointer',
              marginTop: 6,
            }}
          >
            {savingProfile ? 'Saving…' : 'Save Profile'}
          </button>
        </form>
      </BottomSheet>

      {/* Appearance BottomSheet */}
      <BottomSheet open={activeModal === 'appearance'} onClose={() => setActiveModal(null)} headTitle="Select Theme">
        <div style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleSelectTheme(t.id)}
              style={{
                width: '100%',
                padding: '12px 14px',
                borderRadius: 14,
                border: 'none',
                background: appearance === t.id ? '#E5E5EA' : '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <div>
                <div style={{ fontSize: 16, fontWeight: 600, color: '#0F0F12' }}>{t.label}</div>
                <div style={{ fontSize: 12, color: '#8E8E93' }}>{t.desc}</div>
              </div>
              {appearance === t.id && (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0B5FD9" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* Language BottomSheet */}
      <BottomSheet open={activeModal === 'language'} onClose={() => setActiveModal(null)} headTitle="Select Language">
        <div style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => handleSelectLanguage(l.code)}
              style={{
                width: '100%',
                padding: '14px',
                borderRadius: 14,
                border: 'none',
                background: language === l.code ? '#E5E5EA' : '#FFFFFF',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                cursor: 'pointer',
              }}
            >
              <span style={{ fontSize: 16, fontWeight: 600, color: '#0F0F12' }}>{l.label}</span>
              {language === l.code && (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0B5FD9" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* Notifications BottomSheet */}
      <BottomSheet open={activeModal === 'notifications'} onClose={() => setActiveModal(null)} headTitle="Notifications">
        <div style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#fff', borderRadius: 16, padding: '6px 16px' }}>
            {/* Push */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0' }}>
              <div>
                <div style={{ fontWeight: 600 }}>Push Notifications</div>
                <div style={{ fontSize: 12, color: '#8E8E93' }}>Alerts on background events</div>
              </div>
              <button
                type="button"
                className={`tg ${pushEnabled ? '' : 'off'}`}
                onClick={async () => {
                  const next = !pushEnabled
                  if (next && typeof Notification !== 'undefined' && Notification.requestPermission) {
                    await Notification.requestPermission()
                  }
                  setPushEnabled(next)
                  safeStorage.setItem('amethyst.push_notifications', next ? '1' : '0')
                }}
              >
                <i />
              </button>
            </div>
            <div className="hr" />
            {/* Sound */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0' }}>
              <div>
                <div style={{ fontWeight: 600 }}>Sound Effects</div>
                <div style={{ fontSize: 12, color: '#8E8E93' }}>Play audio on completion</div>
              </div>
              <button
                type="button"
                className={`tg ${soundEnabled ? '' : 'off'}`}
                onClick={() => {
                  const next = !soundEnabled
                  setSoundEnabled(next)
                  safeStorage.setItem('amethyst.sound_effects', next ? '1' : '0')
                }}
              >
                <i />
              </button>
            </div>
            <div className="hr" />
            {/* Task Alerts */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0' }}>
              <div>
                <div style={{ fontWeight: 600 }}>Task Completion Alerts</div>
                <div style={{ fontSize: 12, color: '#8E8E93' }}>Notify when long tasks finish</div>
              </div>
              <button
                type="button"
                className={`tg ${taskAlertsEnabled ? '' : 'off'}`}
                onClick={() => {
                  const next = !taskAlertsEnabled
                  setTaskAlertsEnabled(next)
                  safeStorage.setItem('amethyst.task_alerts', next ? '1' : '0')
                }}
              >
                <i />
              </button>
            </div>
            <div className="hr" />
            {/* Morning Briefing */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0' }}>
              <div>
                <div style={{ fontWeight: 600 }}>Morning Briefing</div>
                <div style={{ fontSize: 12, color: '#8E8E93' }}>Daily overview summary</div>
              </div>
              <button
                type="button"
                className={`tg ${briefingEnabled ? '' : 'off'}`}
                onClick={() => {
                  const next = !briefingEnabled
                  setBriefingEnabled(next)
                  safeStorage.setItem('amethyst.briefing_alerts', next ? '1' : '0')
                }}
              >
                <i />
              </button>
            </div>
          </div>
        </div>
      </BottomSheet>

      {/* Models & Keys BottomSheet */}
      <BottomSheet open={activeModal === 'models'} onClose={() => setActiveModal(null)} headTitle="Models & API Keys">
        <div style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {loadingProviders ? (
            <div style={{ padding: 20, textAlign: 'center', color: '#8E8E93' }}>Loading providers…</div>
          ) : (
            <>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#8E8E93', marginBottom: 6 }}>
                  SELECT PROVIDER
                </label>
                <select
                  value={selectedProviderSlug}
                  onChange={(e) => setSelectedProviderSlug(e.target.value)}
                  style={{ width: '100%', height: 44, borderRadius: 12, border: '1px solid #D1D1D6', padding: '0 12px', fontSize: 15 }}
                >
                  <option value="google">Google Gemini (Gemini 2.0 Flash / Pro)</option>
                  <option value="anthropic">Anthropic Claude (Claude 3.7 Sonnet)</option>
                  <option value="openai">OpenAI (GPT-4o / o3-mini)</option>
                  <option value="ollama">Ollama (Local models)</option>
                  <option value="groq">Groq (Ultra-fast Llama)</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#8E8E93', marginBottom: 6 }}>
                  API KEY
                </label>
                <input
                  type="password"
                  placeholder={`Paste ${selectedProviderSlug.toUpperCase()} API key…`}
                  value={providerApiKey}
                  onChange={(e) => setProviderApiKey(e.target.value)}
                  style={{ width: '100%', height: 44, borderRadius: 12, border: '1px solid #D1D1D6', padding: '0 12px', fontSize: 15 }}
                />
              </div>

              <button
                type="button"
                disabled={savingKey || !providerApiKey.trim()}
                onClick={handleSaveProviderKey}
                style={{
                  width: '100%',
                  height: 46,
                  borderRadius: 14,
                  border: 0,
                  background: '#0B5FD9',
                  color: '#fff',
                  fontSize: 15,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {savingKey ? 'Saving…' : 'Save API Key'}
              </button>

              {providers.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#8E8E93', marginBottom: 8 }}>
                    CONFIGURED PROVIDERS
                  </div>
                  <div style={{ background: '#fff', borderRadius: 14, overflow: 'hidden' }}>
                    {providers.map((p, idx) => (
                      <div
                        key={p.name || idx}
                        style={{
                          padding: '10px 14px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          borderBottom: idx === providers.length - 1 ? 'none' : '1px solid #E5E5EA',
                        }}
                      >
                        <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>{p.name}</span>
                        <span style={{ fontSize: 12, color: p.configured ? '#34C759' : '#8E8E93' }}>
                          {p.configured ? 'Active' : 'Not configured'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </BottomSheet>

      {/* Connectors BottomSheet */}
      <BottomSheet open={activeModal === 'connectors'} onClose={() => setActiveModal(null)} headTitle="Connectors & Tools">
        <div style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {loadingConnections ? (
            <div style={{ padding: 20, textAlign: 'center', color: '#8E8E93' }}>Loading connectors…</div>
          ) : (
            <div style={{ background: '#fff', borderRadius: 16, overflow: 'hidden' }}>
              {[
                { name: 'Gmail', desc: 'Read and draft replies', connected: true },
                { name: 'Google Calendar', desc: 'Sync agenda and events', connected: true },
                { name: 'GitHub', desc: 'PRs, issues, commits', connected: false },
                { name: 'Slack', desc: 'Direct messages & channels', connected: false },
                { name: 'Notion', desc: 'Search and sync workspace pages', connected: false },
              ].map((conn, idx, arr) => (
                <div
                  key={conn.name}
                  style={{
                    padding: '12px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderBottom: idx === arr.length - 1 ? 'none' : '1px solid #E5E5EA',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{conn.name}</div>
                    <div style={{ fontSize: 12, color: '#8E8E93' }}>{conn.desc}</div>
                  </div>
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: conn.connected ? '#34C759' : '#0B5FD9',
                      background: conn.connected ? 'rgba(52, 199, 89, 0.1)' : 'rgba(11, 95, 217, 0.1)',
                      padding: '4px 10px',
                      borderRadius: 8,
                    }}
                  >
                    {conn.connected ? 'Connected' : 'Connect'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Microsoft To Do BottomSheet */}
      <BottomSheet open={activeModal === 'mstodo'} onClose={() => setActiveModal(null)} headTitle="Microsoft To Do">
        <div style={{ padding: '8px 16px 28px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {msStatus.connected ? (
            <div style={{ background: '#fff', borderRadius: 16, padding: '18px 16px', textAlign: 'center' }}>
              <div style={{ width: 48, height: 48, borderRadius: 24, background: '#E8F5E9', color: '#2E7D32', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 10px' }}>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <div style={{ fontSize: 17, fontWeight: 700, color: '#0F0F12' }}>Microsoft Account Connected</div>
              <div style={{ fontSize: 13, color: '#8E8E93', margin: '4px 0 16px' }}>
                {msStatus.email || 'Tasks synchronize automatically with your phone and desktop.'}
              </div>
              <button
                type="button"
                onClick={handleDisconnectMs}
                style={{
                  width: '100%',
                  height: 44,
                  borderRadius: 12,
                  border: '1px solid #FF3B30',
                  background: 'transparent',
                  color: '#FF3B30',
                  fontSize: 15,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Disconnect Account
              </button>
            </div>
          ) : (
            <div style={{ background: '#fff', borderRadius: 16, padding: '18px 16px' }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#0F0F12', marginBottom: 4 }}>
                Connect Microsoft To Do
              </div>
              <p style={{ fontSize: 13, color: '#8E8E93', lineHeight: 1.4, margin: '0 0 16px' }}>
                Sign in to sync your Microsoft To Do task lists with Amethyst tasks and widgets.
              </p>

              {msDeviceFlow ? (
                <div style={{ background: '#F2F2F7', borderRadius: 12, padding: 14, textAlign: 'center', marginBottom: 14 }}>
                  <div style={{ fontSize: 12, color: '#8E8E93', marginBottom: 6 }}>ENTER THIS CODE:</div>
                  <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: 2, color: '#0B5FD9', fontFamily: 'monospace' }}>
                    {msDeviceFlow.userCode}
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <a
                      href={msDeviceFlow.verificationUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'inline-block',
                        padding: '8px 16px',
                        background: '#0B5FD9',
                        color: '#fff',
                        borderRadius: 8,
                        fontSize: 13,
                        fontWeight: 600,
                        textDecoration: 'none',
                      }}
                    >
                      Open Microsoft Login ↗
                    </a>
                  </div>
                  <div style={{ fontSize: 12, color: '#8E8E93', marginTop: 10 }}>
                    {msPolling ? 'Waiting for authentication…' : 'Code generated'}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleStartMsDeviceAuth}
                  style={{
                    width: '100%',
                    height: 46,
                    borderRadius: 14,
                    border: 0,
                    background: '#0B5FD9',
                    color: '#fff',
                    fontSize: 15,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Start Microsoft Sign In
                </button>
              )}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* Library Settings Modal */}
      <BottomSheet open={activeModal === 'phonebridge'} onClose={() => setActiveModal(null)} headTitle="Phone bridge">
        <MobilePhoneBridge onClose={() => setActiveModal(null)} />
      </BottomSheet>

      {activeModal === 'library' && (
        <LibrarySettingsScreen
          open={true}
          onClose={() => setActiveModal(null)}
          onBack={() => setActiveModal(null)}
          onSignOut={onUnpair}
          showToast={showToast}
        />
      )}

      {/* Toast Banner */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            style={{
              position: 'fixed',
              bottom: 24,
              left: 20,
              right: 20,
              maxWidth: 440,
              margin: '0 auto',
              background: '#0F0F12',
              color: '#FFFFFF',
              borderRadius: 14,
              padding: '12px 16px',
              fontSize: 14,
              fontWeight: 600,
              textAlign: 'center',
              boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
              zIndex: 300,
            }}
          >
            {toastMsg}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Revoke Confirm Dialog */}
      <AnimatePresence>
        {showRevokeConfirm && (
          <motion.div
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 200,
              background: 'rgba(0, 0, 0, 0.4)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              padding: '0 16px calc(16px + env(safe-area-inset-bottom, 0px)) 16px',
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowRevokeConfirm(false)}
          >
            <motion.div
              initial={{ y: 80, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 80, opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                maxWidth: 400,
                width: '100%',
                margin: '0 auto',
              }}
            >
              <div
                style={{
                  background: 'rgba(255, 255, 255, 0.94)',
                  borderRadius: 14,
                  overflow: 'hidden',
                  backdropFilter: 'blur(20px)',
                  WebkitBackdropFilter: 'blur(20px)',
                  boxShadow: '0 10px 25px rgba(0, 0, 0, 0.15)',
                  textAlign: 'center',
                }}
              >
                <div style={{ padding: '16px 20px 14px' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#8E8E93', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 }}>
                    Revoke This Phone
                  </div>
                  <div style={{ fontSize: 13, color: '#3A3A3C', lineHeight: 1.4 }}>
                    This phone will be removed from your PC and its access token revoked immediately. Synced encrypted credentials will be permanently erased.
                  </div>
                </div>
                <div style={{ height: 1, background: 'rgba(60, 60, 67, 0.12)' }} />
                <button
                  type="button"
                  disabled={revoking}
                  onClick={async () => {
                    setRevoking(true)
                    try {
                      await onUnpair?.()
                    } finally {
                      setRevoking(false)
                      setShowRevokeConfirm(false)
                    }
                  }}
                  style={{
                    width: '100%',
                    padding: '16px',
                    background: 'transparent',
                    border: 'none',
                    color: '#FF3B30',
                    fontSize: 17,
                    fontWeight: 600,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: 'inherit',
                  }}
                >
                  {revoking ? 'Revoking…' : 'Revoke Phone & Disconnect'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowRevokeConfirm(false)}
                style={{
                  width: '100%',
                  padding: '16px',
                  background: '#FFFFFF',
                  borderRadius: 14,
                  border: 'none',
                  color: '#007AFF',
                  fontSize: 17,
                  fontWeight: 600,
                  cursor: 'pointer',
                  boxShadow: '0 10px 25px rgba(0, 0, 0, 0.15)',
                  fontFamily: 'inherit',
                }}
              >
                Cancel
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
