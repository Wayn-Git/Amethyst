import { Capacitor } from '@capacitor/core'
import { sendRemoteWsBinary, sendRemoteWsOrRest, subscribeRemoteBinaryFrames } from './liveBridge.js'

function getNativePhone() {
  if (typeof window === 'undefined') return null
  return window.Capacitor?.Plugins?.NativePhone || null
}

let webAudioCtx = null
let nextPlayTime = 0
let unsubBinary = null
let micStream = null
let micCtx = null
let micProc = null

function ensureWebAudioContext() {
  if (webAudioCtx) {
    if (webAudioCtx.state === 'suspended') {
      webAudioCtx.resume().catch(() => {})
    }
    return webAudioCtx
  }
  const Ctx = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null
  if (!Ctx) return null
  webAudioCtx = new Ctx({ sampleRate: 24000, latencyHint: 'interactive' })
  nextPlayTime = webAudioCtx.currentTime
  return webAudioCtx
}

function playWebPcmFrame(bytes) {
  if (!bytes || bytes.length <= 1 || bytes[0] !== 0x01) return
  const ctx = ensureWebAudioContext()
  if (!ctx) return
  const pcmLen = (bytes.length - 1) >> 1
  if (pcmLen <= 0) return
  const buf = ctx.createBuffer(1, pcmLen, 24000)
  const channel = buf.getChannelData(0)
  const view = new DataView(bytes.buffer, bytes.byteOffset + 1, pcmLen * 2)
  for (let i = 0; i < pcmLen; i++) {
    channel[i] = view.getInt16(i * 2, true) / 32768.0
  }
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.connect(ctx.destination)
  const now = ctx.currentTime
  if (nextPlayTime < now || nextPlayTime - now > 0.08) {
    nextPlayTime = now + 0.015
  }
  src.start(nextPlayTime)
  nextPlayTime += buf.duration
}

export async function setSpeakerOn(enabled) {
  const plugin = getNativePhone()
  if (plugin && Capacitor.isNativePlatform() && typeof plugin.startSpeakerStream === 'function') {
    try {
      if (enabled) {
        return await plugin.startSpeakerStream()
      }
      return await plugin.stopSpeakerStream()
    } catch {
      // Fall through to web audio fallback if native method unavailable
    }
  }

  if (enabled) {
    ensureWebAudioContext()
    if (!unsubBinary) {
      unsubBinary = subscribeRemoteBinaryFrames(playWebPcmFrame)
    }
    return sendRemoteWsOrRest({ type: 'speaker_start' })
  }
  if (unsubBinary) {
    unsubBinary()
    unsubBinary = null
  }
  nextPlayTime = 0
  return sendRemoteWsOrRest({ type: 'speaker_stop' })
}

export async function replaySpeakerAudio() {
  const plugin = getNativePhone()
  if (plugin && Capacitor.isNativePlatform() && typeof plugin.replaySpeakerAudio === 'function') {
    return plugin.replaySpeakerAudio().catch(() => ({ ok: false }))
  }
  const ctx = ensureWebAudioContext()
  if (ctx && ctx.state === 'suspended') {
    await ctx.resume().catch(() => {})
  }
  return { ok: true }
}

export async function setMicOn(enabled) {
  const plugin = getNativePhone()
  if (plugin && Capacitor.isNativePlatform() && typeof plugin.startMicStream === 'function') {
    try {
      if (enabled) {
        return await plugin.startMicStream()
      }
      return await plugin.stopMicStream()
    } catch {
      // Fall through to web mic capture
    }
  }

  if (enabled) {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return { ok: false, error: 'Microphone unavailable' }
    }
    try {
      await sendRemoteWsOrRest({ type: 'mic_start' })
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: 24000,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      })
      const Ctx = window.AudioContext || window.webkitAudioContext
      micCtx = new Ctx({ sampleRate: 24000, latencyHint: 'interactive' })
      const source = micCtx.createMediaStreamSource(micStream)
      micProc = micCtx.createScriptProcessor(512, 1, 1)
      micProc.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0)
        const out = new Uint8Array(input.length * 2 + 1)
        out[0] = 0x02
        const view = new DataView(out.buffer)
        for (let i = 0; i < input.length; i++) {
          const s = Math.max(-1, Math.min(1, input[i]))
          view.setInt16(1 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
        }
        sendRemoteWsBinary(out)
      }
      source.connect(micProc)
      micProc.connect(micCtx.destination)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err?.message || 'Microphone capture failed' }
    }
  }

  try {
    micProc?.disconnect?.()
    micStream?.getTracks?.().forEach((t) => t.stop())
    micCtx?.close?.()
  } catch {
    // Ignore teardown errors
  }
  micProc = null
  micStream = null
  micCtx = null
  return sendRemoteWsOrRest({ type: 'mic_stop' })
}

export async function setPlayPhoneSoundOnPc(enabled) {
  const plugin = getNativePhone()
  if (plugin && Capacitor.isNativePlatform() && typeof plugin.setPlayPhoneSoundOnPc === 'function') {
    return plugin.setPlayPhoneSoundOnPc({ enabled: Boolean(enabled) }).catch(() => ({ ok: false }))
  }
  return { ok: true, enabled: Boolean(enabled) }
}

