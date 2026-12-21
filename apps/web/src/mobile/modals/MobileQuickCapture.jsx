import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { saveCapture, flushCaptures } from '../captures.js'
import { api } from '../../api.js'

export default function MobileQuickCapture({ open, onClose, isOnline, onSaved }) {
  const [target, setTarget] = useState('library') // 'library' | 'task' | 'agent'
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [notes, setNotes] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')

  const handleSend = async (e) => {
    e.preventDefault()
    let rawTitle = title.trim()
    let rawUrl = url.trim()
    const rawNotes = notes.trim()

    if (!rawTitle && !rawUrl && !rawNotes) return

    // Smart URL detection: if user pasted a link into title, move it to url
    const isUrl = (s) => /^(https?:\/\/[^\s]+)$/i.test(s)
    if (!rawUrl && isUrl(rawTitle)) {
      rawUrl = rawTitle
      rawTitle = ''
    }

    setSending(true)
    setNotice('')

    try {
      let domainName = 'Web'
      if (rawUrl) {
        try { domainName = new URL(rawUrl).hostname.replace(/^www\./, '') } catch {}
      }

      const payload = {
        title: rawTitle || (rawUrl ? `${domainName} save` : 'Untitled capture'),
        url: rawUrl,
        text: rawNotes,
        destination: target,
      }

      if (target === 'task') {
        try {
          await api.createTask({
            title: payload.title,
            notes: `${payload.url ? payload.url + '\n' : ''}${payload.text}`,
            status: 'todo',
            context: 'Quick capture',
          })
        } catch {
          await saveCapture(payload)
        }
      } else {
        // Immediate optimistic entry in local collection store so user sees it right away
        const isReel = payload.url.includes('/reel/') || payload.url.includes('/shorts/') || payload.url.includes('tiktok.com') || payload.url.includes('youtube.com')
        const optimisticItem = {
          id: `temp_${Date.now()}`,
          uuid: `temp_${Date.now()}`,
          title: payload.title,
          url: payload.url,
          notes: payload.text,
          author: domainName,
          kind: isReel ? 'video' : 'article',
          status: 'processing',
          created_at: new Date().toISOString(),
          is_optimistic: true,
        }

        try {
          const { getStoredCollections, saveCollectionsToStore } = await import('../collectionsSync.js')
          const store = getStoredCollections()
          store.items = [optimisticItem, ...(store.items || []).filter((it) => it.id !== optimisticItem.id)]
          await saveCollectionsToStore(store)
        } catch {}

        // 1. Queue or flush capture through PC if reachable
        let savedToPc = false
        try {
          await saveCapture(payload)
          await flushCaptures().catch(() => {})
          savedToPc = true
        } catch {}

        // 2. Direct Drive fallback if off-LAN
        if (!savedToPc) {
          try {
            const { getBundle } = await import('../bundle.js')
            const bundle = await getBundle()
            const inboxFolderId = bundle?.drive?.inbox_folder_id || bundle?.drive?.root_folder_id
            if (bundle?.composio?.api_key && inboxFolderId) {
              const { executeComposioTool } = await import('../composioClient.js')
              const mdContent = `# ${payload.title}\n\n${payload.url ? `URL: ${payload.url}\n\n` : ''}${payload.text}\n\n*Captured from mobile phone companion*`
              const fileName = `mobile-${Date.now()}.md`
              await executeComposioTool({
                composioConfig: bundle.composio,
                toolSlug: 'GOOGLEDRIVE_CREATE_FILE_FROM_TEXT',
                args: {
                  file_name: fileName,
                  text_content: mdContent,
                  parent_id: inboxFolderId,
                },
              })
            }
          } catch (driveErr) {
            console.warn('[QuickCapture] Direct Drive upload attempt:', driveErr.message)
          }
        }
      }

      if (onSaved) onSaved()
      setTitle('')
      setUrl('')
      setNotes('')
      setTarget('library')
      setNotice('')
      onClose()
    } catch (err) {
      setNotice(`Failed to save: ${err.message}`)
    } finally {
      setSending(false)
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="quick-capture"
          className="s"
          role="dialog"
          aria-modal="true"
          aria-label="Send to Amethyst"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 150,
            background: 'rgba(0, 0, 0, 0.42)',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            maxWidth: 480,
            margin: '0 auto',
          }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          onClick={onClose}
        >
          {/* Bottom Sheet */}
          <motion.div
            style={{
              background: '#FFFFFF',
              borderRadius: '32px 32px 0 0',
              padding: '10px 20px max(40px, calc(env(safe-area-inset-bottom, 16px) + 24px))',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              boxShadow: '0 -10px 40px rgba(0,0,0,0.15)',
            }}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 340, damping: 34, mass: 0.9 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div aria-hidden="true" style={{ width: 36, height: 5, borderRadius: 3, background: '#D8D8DE', margin: '0 auto 2px' }} />

            {/* Header */}
            <div className="r sp">
              <div className="ttl" style={{ fontSize: 18 }}>
                Send to Amethyst
              </div>
              <button
                type="button"
                className="ib"
                style={{ width: 36, height: 36, background: '#F2F2F7', boxShadow: 'none' }}
                aria-label="Close"
                onClick={onClose}
              >
                ✕
              </button>
            </div>

            {/* Destination Segmented Control */}
            <div className="seg">
              <span
                className={target === 'library' ? 'on' : ''}
                onClick={() => setTarget('library')}
              >
                Save to Library
              </span>
              <span
                className={target === 'task' ? 'on' : ''}
                onClick={() => setTarget('task')}
              >
                New Task
              </span>
              <span
                className={target === 'agent' ? 'on' : ''}
                onClick={() => setTarget('agent')}
              >
                Ask Agent
              </span>
            </div>

            {/* Inputs Form */}
            <form onSubmit={handleSend} className="col" style={{ gap: 10 }}>
              <input
                className="in"
                style={{
                  background: '#F2F2F7',
                  borderRadius: 14,
                  padding: '0 16px',
                  fontSize: 15,
                  fontWeight: 500,
                }}
                placeholder={target === 'task' ? 'Task title…' : 'Title / Topic…'}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
              />

              {target !== 'task' && (
                <input
                  className="in"
                  style={{
                    background: '#F2F2F7',
                    borderRadius: 14,
                    padding: '0 16px',
                    fontSize: 14,
                  }}
                  placeholder="URL (optional, https://…)"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              )}

              <textarea
                placeholder={
                  target === 'task'
                    ? 'Task notes or context…'
                    : target === 'agent'
                      ? 'What would you like the agent to do with this?'
                      : 'Notes or private summary…'
                }
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                style={{
                  background: '#F2F2F7',
                  border: 0,
                  borderRadius: 14,
                  padding: '12px 16px',
                  fontFamily: 'inherit',
                  fontSize: 14,
                  outline: 0,
                  resize: 'none',
                  minHeight: 80,
                  color: '#1D1D1F',
                }}
              />

              {notice && (
                <div className="m" style={{ color: '#DC2626' }}>
                  {notice}
                </div>
              )}

              <button
                type="submit"
                disabled={sending || (!title.trim() && !url.trim() && !notes.trim())}
                className="bt l"
                style={{ width: '100%', marginTop: 6 }}
              >
                {sending ? 'Saving…' : 'Send'}
              </button>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
