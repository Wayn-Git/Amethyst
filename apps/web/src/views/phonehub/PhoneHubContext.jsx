import { createContext, useContext } from 'react'

/* Shared read/write surface for the desktop Phone Hub views.
 * Provided once by PhoneHub.jsx; section components stay presentational and
 * pull device data, UI prefs and binder actions from here. */
export const PhoneHubContext = createContext(null)

export function usePhoneHub() {
  const value = useContext(PhoneHubContext)
  if (!value) throw new Error('usePhoneHub must be used inside PhoneHub')
  return value
}
