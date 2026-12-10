import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, getAuthHeaders, getBase } from '../api'
import Button from '../components/ui/AppButton.jsx'
import NativeSelect from '../components/ui/NativeSelect.jsx'
import { Input } from '../components/ui/input.tsx'
import { Textarea } from '../components/ui/bento/index.jsx'
import './phone-features.css'

const asList = (value) => Array.isArray(value) ? value : []
const fieldName = (f) => f.name || f.id

export default function PhoneFeatures({ devices = [], disabled = false, onNearbyPaired }) {
  const [catalog, setCatalog] = useState([])
  const [limitations, setLimitations] = useState([])
  const [selected, setSelected] = useState('')
  const [device, setDevice] = useState('')
  const [values, setValues] = useState({})
  const [uploads, setUploads] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState(false)
  const [output, setOutput] = useState('')
  const [session, setSession] = useState(null)
  const sessionRunning = session?.running === true || session?.state === 'running'
  const [receivedFiles, setReceivedFiles] = useState([])
  const [nearby, setNearby] = useState([])
  const [nearbyDevice, setNearbyDevice] = useState('')
  const [nearbySearched, setNearbySearched] = useState(false)
  const [nearbyReview, setNearbyReview] = useState(false)

  const refreshCatalog = useCallback(async () => {
    try {
      const result = await api.get('/nectarlink/features')
      setCatalog(asList(result?.features))
      setLimitations(asList(result?.limitations))
      setError('')
    } catch (e) { setError(e.message || 'Could not load NectarLink features.') }
  }, [])

  const refreshFiles = useCallback(async () => {
    try { const result = await api.get('/nectarlink/files'); setReceivedFiles(asList(result?.files)) }
    catch (e) { setError(e.message || 'Could not load received files.') }
  }, [])

  const refreshSession = useCallback(async () => {
    try { setSession(await api.get('/nectarlink/session')) }
    catch (e) { setError(e.message || 'Could not read the NectarLink session.') }
  }, [])

  useEffect(() => { refreshCatalog(); refreshSession(); refreshFiles() }, [refreshCatalog, refreshSession, refreshFiles])
  useEffect(() => {
    if (!sessionRunning) return undefined
    const timer = window.setInterval(refreshSession, 1800)
    return () => window.clearInterval(timer)
  }, [sessionRunning, refreshSession])

  const feature = useMemo(() => catalog.find((f) => f.id === selected), [catalog, selected])
  const requiresDevice = feature?.device_required !== false
  const requiredMissing = feature?.fields?.some((f) => f.required && (f.type === 'boolean' ? values[fieldName(f)] === undefined : f.type === 'file' ? !uploads[fieldName(f)] : values[fieldName(f)] === undefined || values[fieldName(f)] === ''))
  const canExecute = !!feature && (!requiresDevice || !!device) && !requiredMissing && !disabled && !busy
  const updateFeature = (id) => {
    const item = catalog.find((f) => f.id === id)
    setSelected(id)
    setValues(Object.fromEntries(asList(item?.fields).filter((f) => f.type === 'boolean').map((f) => [fieldName(f), false])))
    setUploads({}); setReview(false); setOutput('')
  }

  async function upload(field, file) {
    if (!file) return
    setBusy(true); setError('')
    try {
      const form = new FormData(); form.append('confirmed', 'true'); form.append('file', file)
      const response = await fetch(`${getBase()}/nectarlink/files`, { method: 'POST', headers: getAuthHeaders(), body: form })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `Upload failed (${response.status}).`)
      const result = await response.json()
      if (!result?.token) throw new Error('Upload response did not include a file token.')
      setUploads((old) => ({ ...old, [field]: result }))
    } catch (e) { setError(e.message || 'File upload failed.') }
    finally { setBusy(false) }
  }

  async function execute() {
    if (!canExecute) return
    setBusy(true); setError(''); setOutput(''); setReview(false)
    const params = { ...values }
    for (const [name, file] of Object.entries(uploads)) params[name] = file.token
    try {
      const result = await api.post('/nectarlink/features/execute', { feature: feature.id, device: requiresDevice ? device : null, params, confirmed: true })
      setOutput(typeof result?.output === 'string' ? result.output : JSON.stringify(result, null, 2))
    } catch (e) { setError(e.message || 'Feature execution failed.') }
    finally { setBusy(false) }
  }

  async function sessionAction(action) {
    setBusy(true); setError('')
    try { setSession(await api.post(`/nectarlink/session/${action}`, { confirmed: true })) }
    catch (e) { setError(e.message || `Could not ${action} the session.`) }
    finally { setBusy(false) }
  }

  const categories = [...new Set(catalog.map((f) => f.category || 'Other'))]
  const events = asList(session?.events)
  const receivedMedia = receivedFiles.map((file) => {
    const ext = String(file.name || '').split('.').pop()?.toLowerCase()
    const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4' }
    const mime = String(file.type || types[ext] || '').toLowerCase()
    const safe = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|webm)|audio\/(mpeg|mp4|wav|ogg))$/.test(mime)
    let url = ''
    try { const candidate = new URL(file.url, window.location.origin); if (candidate.origin === window.location.origin && candidate.protocol === window.location.protocol) url = candidate.href } catch { /* invalid download URL */ }
    return { ...file, url, mime, safe }
  })
  return <section className="phone-features" aria-labelledby="phone-features-title">
    <header className="phone-features__header"><div><h2 id="phone-features-title">NectarLink features</h2><p>Available actions depend on the connected phone and installed NectarLink capabilities. Interactive Qt/native phone UI is not available; screen output, when supported, is a finite recorded capture.</p><Button onClick={refreshCatalog} disabled={busy || disabled}>Refresh features</Button></div>
      <div className="phone-features__session"><span>Live session: {sessionRunning ? 'Running' : 'Stopped'}</span><Button onClick={() => sessionAction(sessionRunning ? 'stop' : 'start')} disabled={busy || disabled}>{sessionRunning ? 'Stop session' : 'Start session'}</Button></div>
    </header>
    {error && <p className="phone-features__alert" role="alert">{error}</p>}
    <section className="phone-features__nearby" aria-label="Nearby phone pairing"><h3>Pair a nearby phone</h3><p>Discover phones nearby, then choose one to begin the normal safety-code verification.</p>
      <Button disabled={busy || disabled} onClick={async () => { setBusy(true); setError(''); try { const r = await api.post('/nectarlink/nearby', { confirmed: true }); setNearby(asList(r?.devices)); setNearbyDevice(''); setNearbySearched(true) } catch (e) { setError(e.message || 'Nearby discovery failed.') } finally { setBusy(false) } }}>Discover nearby phones</Button>
      {nearby.length > 0 && <><label htmlFor="nectar-nearby">Discovered phone</label><NativeSelect id="nectar-nearby" value={nearbyDevice} onChange={(e) => setNearbyDevice(e.target.value)} disabled={busy || disabled}><option value="">Choose a phone</option>{nearby.filter((d) => d?.id).map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}</NativeSelect><Button disabled={!nearbyDevice || busy || disabled} onClick={() => setNearbyReview(true)}>Review pairing</Button></>}
      {nearbySearched && nearby.length === 0 && <small>No nearby phones were found.</small>}
      {nearbyReview && <div className="phone-features__review" role="dialog" aria-label="Review nearby pairing"><strong>Pair {nearby.find((d) => d.id === nearbyDevice)?.name || 'selected phone'}?</strong><p>Pairing starts the existing safety-code verification. Nothing is paired until you confirm here and compare the codes.</p><Button disabled={busy || disabled} onClick={async () => { setBusy(true); setError(''); try { await api.post('/nectarlink/pair/nearby', { device: nearbyDevice, confirmed: true }); setNearby([]); setNearbyDevice(''); setNearbyReview(false); onNearbyPaired?.() } catch (e) { setError(e.message || 'Nearby pairing failed.') } finally { setBusy(false) } }}>Confirm pairing</Button><Button disabled={busy} onClick={() => setNearbyReview(false)}>Go back</Button></div>}
    </section>
    {limitations.length > 0 && <aside className="phone-features__limitations"><strong>Limitations</strong><ul>{limitations.map((item, i) => <li key={i}>{typeof item === 'string' ? item : item.description || item.message || JSON.stringify(item)}</li>)}</ul></aside>}
    {catalog.length === 0 ? <p className="phone-features__empty">No supported features were returned by this NectarLink engine.</p> : <div className="phone-features__layout">
      <div className="phone-features__catalog"><label htmlFor="nectar-feature">Feature</label>
        <NativeSelect id="nectar-feature" value={selected} onChange={(e) => updateFeature(e.target.value)} disabled={busy || disabled}>
          <option value="">Choose a feature</option>{categories.map((category) => <optgroup key={category} label={category}>{catalog.filter((f) => (f.category || 'Other') === category).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</optgroup>)}
        </NativeSelect>
        {feature && <><p className="phone-features__description">{feature.description}</p><p className="phone-features__risk">{feature.risk === 'write' ? 'Changes or sends data' : 'Read-only action'}</p>
          {requiresDevice && <><label htmlFor="nectar-device">Paired phone</label><NativeSelect id="nectar-device" value={device} onChange={(e) => setDevice(e.target.value)} disabled={busy || disabled}><option value="">Choose a paired phone</option>{devices.filter((d) => d?.id).map((d) => <option key={d.id} value={d.id}>{d.name || d.id}</option>)}</NativeSelect>{devices.length === 0 && <small>No paired phones are available.</small>}</>}
          <form onSubmit={(e) => { e.preventDefault(); if (canExecute) setReview(true) }}>
            {asList(feature.fields).map((field) => { const name = fieldName(field); if (!name) return null
              return <div className="phone-features__field" key={name}><label htmlFor={`nectar-${name}`}>{field.label || name}{field.required ? ' *' : ''}</label>
                {field.type === 'textarea' ? <Textarea id={`nectar-${name}`} required={field.required} value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} disabled={busy || disabled} />
                : field.type === 'select' ? <NativeSelect id={`nectar-${name}`} required={field.required} value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} disabled={busy || disabled}><option value="">Choose…</option>{asList(field.options).map((o) => { const v = typeof o === 'string' ? o : o.value ?? o.id; const label = typeof o === 'string' ? o : o.label ?? String(v); return <option key={v} value={v}>{label}</option> })}</NativeSelect>
                : field.type === 'boolean' ? <Input id={`nectar-${name}`} type="checkbox" checked={!!values[name]} onChange={(e) => setValues({ ...values, [name]: e.target.checked })} disabled={busy || disabled} />
                : field.type === 'file' ? <><Input id={`nectar-${name}`} type="file" required={field.required && !uploads[name]} onChange={(e) => upload(name, e.target.files?.[0])} disabled={busy || disabled} />{uploads[name] && <small>Uploaded: {uploads[name].name}</small>}</>
                : <Input id={`nectar-${name}`} type={['integer', 'number'].includes(field.type) ? 'number' : 'text'} step={field.type === 'integer' ? '1' : field.type === 'number' ? 'any' : undefined} required={field.required} value={values[name] ?? ''} onChange={(e) => setValues({ ...values, [name]: ['integer', 'number'].includes(field.type) && e.target.value !== '' ? Number(e.target.value) : e.target.value })} disabled={busy || disabled} />}</div>
            })}
            <Button type="submit" disabled={!canExecute}>Review action</Button>
          </form>
          {review && <div className="phone-features__review" role="dialog" aria-label="Review feature action"><strong>Confirm {feature.label}?</strong><p>{feature.risk === 'write' ? 'This action may change or send data.' : 'This action will read data from the selected phone.'} Nothing runs until you confirm.</p><Button onClick={execute} disabled={busy}>Confirm and run</Button><Button onClick={() => setReview(false)} disabled={busy}>Go back</Button></div>}
        </>}
      </div>
    </div>}
    <section className="phone-features__downloads"><header><h3>Received files</h3><Button onClick={refreshFiles} disabled={busy || disabled}>Refresh files</Button></header>
      {receivedMedia.length === 0 ? <p>No managed downloads are available.</p> : <ul>{receivedMedia.map((file, i) => <li key={file.token || i}><div><strong>{file.name || 'Received file'}</strong><small>{Number.isFinite(Number(file.size)) ? ` · ${Number(file.size).toLocaleString()} bytes` : ''}</small></div>
        {file.url ? <a href={file.url} download={file.name || undefined} target="_self" rel="noreferrer">Download</a> : <span>Download unavailable (invalid same-origin URL)</span>}
        {file.safe && file.url && file.mime.startsWith('image/') && <img className="phone-features__preview" src={file.url} alt={`Preview of ${file.name || 'received image'}`} loading="lazy" />}
        {file.safe && file.url && file.mime.startsWith('video/') && <video className="phone-features__preview" controls preload="metadata"><source src={file.url} type={file.mime} /></video>}
        {file.safe && file.url && file.mime.startsWith('audio/') && <audio controls preload="metadata"><source src={file.url} type={file.mime} /></audio>}
      </li>)}</ul>}
    </section>
    {output && <section className="phone-features__output" aria-live="polite"><h3>Result</h3><pre>{output}</pre></section>}
    {sessionRunning && <section className="phone-features__events"><h3>Live phone events</h3><p>Live events may include private phone data. Stop the session to end event collection.</p>{events.length ? <ol>{events.map((event, i) => <li key={event.id ?? i}>{event.text ?? event.message ?? JSON.stringify(event)}</li>)}</ol> : <p>Waiting for session events…</p>}</section>}
  </section>
}
