import { useState } from 'react'
import { Monitor, Radio, ShieldCheck, Smartphone } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { scanLiveNearbyDevices } from '../liveBridge.js'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { PermissionGateCard, Phase3Segmented, Phase3SkyShell } from './Phase3Chrome.jsx'

const NEARBY_PICKER_FILES = [
  { fileName: 'weekend-notes.pdf', mime: 'application/pdf', kind: 'file', size: 1400 * 1024 },
  { fileName: 'photo-batch.zip', mime: 'application/zip', kind: 'file', size: 8600 * 1024 },
]

export default function NearbyScreen({
  nearby,
  onBack,
  onOpenTab,
  onUpdateNearby,
  onSendToDevice,
  onRequestNearbyPermission,
  onToast,
}) {
  const [selectedDevice, setSelectedDevice] = useState(null)
  const [pickedFile, setPickedFile] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [chooseDeviceOpen, setChooseDeviceOpen] = useState(false)

  const discoveryEnabled = nearby?.discoveryEnabled !== false
  const permissionState = nearby?.permissionState || 'allowed'
  const visibleToOthers = nearby?.visibleToOthers !== false
  const scanning = Boolean(nearby?.scanning)
  const devices = nearby?.devices || []

  const handleScan = async () => {
    onUpdateNearby({ discoveryEnabled: true, scanning: true })
    const found = await scanLiveNearbyDevices()
    onUpdateNearby({
      scanning: false,
      ...(Array.isArray(found) ? { devices: found } : {}),
    })
  }

  const handlePickForDevice = (device) => {
    setSelectedDevice(device)
    setPickerOpen(true)
  }

  const confirmSend = (file, device) => {
    onSendToDevice(file, device)
    setPickerOpen(false)
    setChooseDeviceOpen(false)
    setSelectedDevice(null)
    setPickedFile(null)
  }

  return (
    <Phase3SkyShell
      title="Nearby devices"
      subtitle="LocalSend, no pairing needed"
      onBack={onBack}
      screenName="nearby"
      footer={
        <footer className="m3-bottom-bar">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={!discoveryEnabled || permissionState !== 'allowed' || devices.length === 0}
            onClick={() => {
              setSelectedDevice(null)
              setPickerOpen(true)
            }}
          >
            Send files
          </AppButton>
        </footer>
      }
    >
      <Phase3Segmented
        label="Files sections"
        value="nearby"
        onChange={(next) => {
          if (next === 'transfers') onOpenTab('files')
          else if (next === 'shared') onOpenTab('shared')
          else if (next === 'pc') onOpenTab('files-pc')
        }}
        options={[
          { id: 'transfers', label: 'Transfers' },
          { id: 'shared', label: 'Synced' },
          { id: 'pc', label: 'PC files' },
          { id: 'nearby', label: 'Nearby' },
        ]}
      />

      {permissionState !== 'allowed' ? (
        <PermissionGateCard
          title="Nearby devices permission needed"
          body="Needed to find phones and PCs on the same Wi-Fi without pairing."
          denied={permissionState === 'denied'}
          onGrant={onRequestNearbyPermission}
          onOpenSettings={onRequestNearbyPermission}
        />
      ) : !discoveryEnabled ? (
        <div className="m3-banner m3-banner--info" role="status">
          <Radio size={20} strokeWidth={1.8} color="#0A5FE0" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>Local discovery is off</b>
            <span>Turn on discovery to scan for LocalSend devices on your Wi-Fi.</span>
          </span>
          <AppButton variant="plain" className="m3-row-trail" onClick={handleScan}>
            Turn on
          </AppButton>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h2 className="m2-section-h2">
              {scanning ? 'Scanning Wi-Fi…' : 'Found'}
            </h2>
            <AppButton variant="plain" className="m3-row-trail" onClick={handleScan}>
              {scanning ? 'Scanning…' : 'Rescan'}
            </AppButton>
          </div>

          {devices.length === 0 ? (
            <div className="m2-group m3-group" style={{ padding: 20, textAlign: 'center' }}>
              <Radio size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 15, fontWeight: 600 }}>No nearby devices found</p>
              <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                Make sure the other phone or PC has LocalSend or Amethyst open on the same Wi-Fi.
              </p>
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" style={{ marginTop: 12 }} onClick={handleScan}>
                Scan again
              </AppButton>
            </div>
          ) : (
            <div className="m2-group m3-group">
              {devices.map((dev) => (
                <div key={dev.id} className="m2-row">
                  <span className="m2-row-ic">
                    {dev.kind === 'phone' ? (
                      <Smartphone size={18} strokeWidth={1.8} />
                    ) : (
                      <Monitor size={18} strokeWidth={1.8} />
                    )}
                  </span>
                  <span className="m2-row-copy">
                    <b>{dev.name}</b>
                    <span>{dev.transport}</span>
                  </span>
                  <AppButton
                    variant="plain"
                    className="m3-row-trail"
                    onClick={() => handlePickForDevice(dev)}
                  >
                    Send
                  </AppButton>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <div className="m3-banner m3-banner--info" role="status">
        <ShieldCheck size={20} strokeWidth={1.8} color="#0A5FE0" style={{ flex: 'none' }} />
        <span className="m3-banner-copy">
          <b>Only devices on your network can see you</b>
          <span>Visibility can be turned off in Settings.</span>
        </span>
        <Phase2Switch
          label="Visible to nearby devices"
          checked={visibleToOthers}
          onToggle={(next) => {
            onUpdateNearby({ visibleToOthers: next })
            onToast(next ? 'Visible on local Wi-Fi' : 'Visibility hidden on Wi-Fi')
          }}
        />
      </div>

      {pickerOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Pick file to send nearby">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">
              {selectedDevice ? `Send to ${selectedDevice.name}` : 'Choose a file first'}
            </h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              Direct encrypted transfer over local Wi-Fi.
            </p>
            <div className="m2-group m3-group">
              {NEARBY_PICKER_FILES.map((file) => (
                <AppButton
                  key={file.fileName}
                  variant="plain"
                  className="m3-row-btn"
                  onClick={() => {
                    if (selectedDevice) {
                      confirmSend(file, selectedDevice)
                    } else {
                      setPickedFile(file)
                      setPickerOpen(false)
                      setChooseDeviceOpen(true)
                    }
                  }}
                >
                  <span className="m2-row-ic">
                    <Monitor size={18} strokeWidth={1.8} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{file.fileName}</b>
                    <span>{Math.round(file.size / 1024)} KB</span>
                  </span>
                  <span className="m3-row-trail">Select</span>
                </AppButton>
              ))}
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setPickerOpen(false)}>
              Cancel
            </AppButton>
          </div>
        </div>
      )}

      {chooseDeviceOpen && pickedFile && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Choose nearby device">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Send {pickedFile.fileName} to…</h2>
            <div className="m2-group m3-group">
              {devices.map((dev) => (
                <AppButton
                  key={dev.id}
                  variant="plain"
                  className="m3-row-btn"
                  onClick={() => confirmSend(pickedFile, dev)}
                >
                  <span className="m2-row-ic">
                    {dev.kind === 'phone' ? <Smartphone size={18} /> : <Monitor size={18} />}
                  </span>
                  <span className="m2-row-copy">
                    <b>{dev.name}</b>
                    <span>{dev.transport}</span>
                  </span>
                  <span className="m3-row-trail">Send</span>
                </AppButton>
              ))}
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setChooseDeviceOpen(false)}>
              Cancel
            </AppButton>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

