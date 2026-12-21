import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { createNeutralGamepadInput } from './phase4Data'

/**
 * Virtual landscape gamepad controller (/pc/gamepad, 844x390).
 * Supports multi-touch sticks/triggers/buttons and releases all active inputs
 * automatically when disconnected or unmounted.
 */
export function GamepadScreen({ pcName, pcConnected, session, onGamepadChange, onBack }) {
  const [rawInputState, setRawInputState] = useState(() => createNeutralGamepadInput())
  const inputState = pcConnected ? rawInputState : createNeutralGamepadInput()
  const changeRef = useRef(onGamepadChange)
  useEffect(() => {
    changeRef.current = onGamepadChange
  }, [onGamepadChange])

  useEffect(() => {
    if (!pcConnected) {
      changeRef.current?.({
        pressed: [],
        left: { x: 0, y: 0 },
        right: { x: 0, y: 0 },
        lt: 0,
        rt: 0,
      })
      return
    }
    changeRef.current?.({
      pressed: inputState.pressed,
      left: inputState.leftStick || { x: 0, y: 0 },
      right: inputState.rightStick || { x: 0, y: 0 },
      lt: inputState.lt || 0,
      rt: inputState.rt || 0,
    })
  }, [pcConnected, inputState])

  useEffect(() => {
    return () => {
      changeRef.current?.({
        pressed: [],
        left: { x: 0, y: 0 },
        right: { x: 0, y: 0 },
        lt: 0,
        rt: 0,
      })
    }
  }, [])

  const setPressed = (btn, down) => {
    if (!pcConnected) return
    setRawInputState((prev) => {
      const has = prev.pressed.includes(btn)
      if (down && !has) return { ...prev, pressed: [...prev.pressed, btn] }
      if (!down && has) {
        return { ...prev, pressed: prev.pressed.filter((b) => b !== btn) }
      }
      return prev
    })
  }

  const moveStick = (side, e) => {
    if (!pcConnected) return
    const rect = e.currentTarget.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    const maxR = Math.max(18, rect.width / 2 - 26)
    const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / maxR))
    const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / maxR))
    setRawInputState((prev) => ({
      ...prev,
      [side]: { x: Math.round(nx * 100) / 100, y: Math.round(ny * 100) / 100 },
    }))
  }

  const resetStick = (side) => {
    setRawInputState((prev) => ({ ...prev, [side]: { x: 0, y: 0 } }))
  }

  const isDown = (btn) => inputState.pressed.includes(btn)

  return (
    <div
      className="m4-landscape-screen m4-gamepad-root"
      data-screen="gamepad"
    >
      <h1 className="m4-sr-only">Gamepad for {pcName}</h1>

      <div className="m4-gamepad-top">
        <div className="m4-shoulder-pair">
          <AppButton
            variant="plain"
            className={`m4-shoulder-btn ${isDown('LT') ? 'm4-shoulder-btn--pressed' : ''}`}
            onPointerDown={() => {
              setPressed('LT', true)
              setRawInputState((p) => ({ ...p, lt: 1 }))
            }}
            onPointerUp={() => {
              setPressed('LT', false)
              setRawInputState((p) => ({ ...p, lt: 0 }))
            }}
            onPointerCancel={() => {
              setPressed('LT', false)
              setRawInputState((p) => ({ ...p, lt: 0 }))
            }}
          >
            <span
              className="m4-trigger-fill"
              style={{ transform: `scaleX(${inputState.lt})` }}
            />
            <span style={{ position: 'relative' }}>LT</span>
          </AppButton>
          <AppButton
            variant="plain"
            className={`m4-shoulder-btn ${isDown('LB') ? 'm4-shoulder-btn--pressed' : ''}`}
            onPointerDown={() => setPressed('LB', true)}
            onPointerUp={() => setPressed('LB', false)}
            onPointerCancel={() => setPressed('LB', false)}
          >
            LB
          </AppButton>
        </div>

        <div className="m4-gamepad-center-bar">
          <AppButton
            variant="plain"
            className="m4-mini-pill-btn"
            aria-label="Exit full screen"
            onClick={() => {
              setRawInputState(createNeutralGamepadInput())
              onBack()
            }}
          >
            <ChevronLeft size={16} strokeWidth={2.2} />
            <span>Exit full screen</span>
          </AppButton>
          <div className="m4-top-pill" aria-live="polite">
            <span
              className={`m4-live-dot ${
                pcConnected ? '' : 'm4-live-dot--warn'
              }`}
            />
            <span>
              {pcConnected ? (typeof session?.latencyMs === 'number' ? `${session.latencyMs} ms` : 'Connected') : 'Disconnected'}
            </span>
          </div>
        </div>

        <div className="m4-shoulder-pair">
          <AppButton
            variant="plain"
            className={`m4-shoulder-btn ${isDown('RB') ? 'm4-shoulder-btn--pressed' : ''}`}
            onPointerDown={() => setPressed('RB', true)}
            onPointerUp={() => setPressed('RB', false)}
            onPointerCancel={() => setPressed('RB', false)}
          >
            RB
          </AppButton>
          <AppButton
            variant="plain"
            className={`m4-shoulder-btn ${isDown('RT') ? 'm4-shoulder-btn--pressed' : ''}`}
            onPointerDown={() => {
              setPressed('RT', true)
              setRawInputState((p) => ({ ...p, rt: 1 }))
            }}
            onPointerUp={() => {
              setPressed('RT', false)
              setRawInputState((p) => ({ ...p, rt: 0 }))
            }}
            onPointerCancel={() => {
              setPressed('RT', false)
              setRawInputState((p) => ({ ...p, rt: 0 }))
            }}
          >
            <span
              className="m4-trigger-fill"
              style={{ transform: `scaleX(${inputState.rt})` }}
            />
            <span style={{ position: 'relative' }}>RT</span>
          </AppButton>
        </div>
      </div>

      <div className="m4-gamepad-body">
        <div className="m4-gamepad-side">
          <div
            className="m4-stick-well"
            role="slider"
            aria-label="Left stick"
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={Math.round(inputState.leftStick.x * 100)}
            tabIndex={0}
            onPointerDown={(e) => moveStick('leftStick', e)}
            onPointerMove={(e) => {
              if (e.buttons > 0 || e.pressure > 0) moveStick('leftStick', e)
            }}
            onPointerUp={() => resetStick('leftStick')}
            onPointerCancel={() => resetStick('leftStick')}
          >
            <div
              className="m4-stick-nub"
              style={{
                transform: `translate(${inputState.leftStick.x * 26}px, ${
                  inputState.leftStick.y * 26
                }px)`,
              }}
            >
              L
            </div>
          </div>

          <div className="m4-dpad" role="group" aria-label="D-pad">
            <span />
            <AppButton
              variant="plain"
              className={`m4-dpad-btn ${isDown('Up') ? 'm4-dpad-btn--pressed' : ''}`}
              aria-label="D-pad up"
              onPointerDown={() => setPressed('Up', true)}
              onPointerUp={() => setPressed('Up', false)}
              onPointerCancel={() => setPressed('Up', false)}
            >
              <ArrowUp size={18} strokeWidth={2.2} />
            </AppButton>
            <span />
            <AppButton
              variant="plain"
              className={`m4-dpad-btn ${isDown('Left') ? 'm4-dpad-btn--pressed' : ''}`}
              aria-label="D-pad left"
              onPointerDown={() => setPressed('Left', true)}
              onPointerUp={() => setPressed('Left', false)}
              onPointerCancel={() => setPressed('Left', false)}
            >
              <ArrowLeft size={18} strokeWidth={2.2} />
            </AppButton>
            <span />
            <AppButton
              variant="plain"
              className={`m4-dpad-btn ${isDown('Right') ? 'm4-dpad-btn--pressed' : ''}`}
              aria-label="D-pad right"
              onPointerDown={() => setPressed('Right', true)}
              onPointerUp={() => setPressed('Right', false)}
              onPointerCancel={() => setPressed('Right', false)}
            >
              <ArrowRight size={18} strokeWidth={2.2} />
            </AppButton>
            <span />
            <AppButton
              variant="plain"
              className={`m4-dpad-btn ${isDown('Down') ? 'm4-dpad-btn--pressed' : ''}`}
              aria-label="D-pad down"
              onPointerDown={() => setPressed('Down', true)}
              onPointerUp={() => setPressed('Down', false)}
              onPointerCancel={() => setPressed('Down', false)}
            >
              <ArrowDown size={18} strokeWidth={2.2} />
            </AppButton>
            <span />
          </div>
        </div>

        <div className="m4-menu-mid">
          <AppButton
            variant="plain"
            className={`m4-mini-pill-btn ${isDown('Back') ? 'm4-mini-pill-btn--pressed' : ''}`}
            onPointerDown={() => setPressed('Back', true)}
            onPointerUp={() => setPressed('Back', false)}
            onPointerCancel={() => setPressed('Back', false)}
          >
            Back
          </AppButton>
          <AppButton
            variant="plain"
            className={`m4-mini-pill-btn ${isDown('Start') ? 'm4-mini-pill-btn--pressed' : ''}`}
            onPointerDown={() => setPressed('Start', true)}
            onPointerUp={() => setPressed('Start', false)}
            onPointerCancel={() => setPressed('Start', false)}
          >
            Start
          </AppButton>
        </div>

        <div className="m4-gamepad-side">
          <div
            className="m4-stick-well m4-stick-well--right"
            role="slider"
            aria-label="Right stick"
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={Math.round(inputState.rightStick.x * 100)}
            tabIndex={0}
            onPointerDown={(e) => moveStick('rightStick', e)}
            onPointerMove={(e) => {
              if (e.buttons > 0 || e.pressure > 0) moveStick('rightStick', e)
            }}
            onPointerUp={() => resetStick('rightStick')}
            onPointerCancel={() => resetStick('rightStick')}
          >
            <div
              className="m4-stick-nub"
              style={{
                transform: `translate(${inputState.rightStick.x * 22}px, ${
                  inputState.rightStick.y * 22
                }px)`,
              }}
            >
              R
            </div>
          </div>

          <div className="m4-face-diamond" role="group" aria-label="Face buttons">
            <span />
            <AppButton
              variant="plain"
              className={`m4-face-btn ${isDown('Y') ? 'm4-face-btn--pressed' : ''}`}
              onPointerDown={() => setPressed('Y', true)}
              onPointerUp={() => setPressed('Y', false)}
              onPointerCancel={() => setPressed('Y', false)}
            >
              Y
            </AppButton>
            <span />
            <AppButton
              variant="plain"
              className={`m4-face-btn ${isDown('X') ? 'm4-face-btn--pressed' : ''}`}
              onPointerDown={() => setPressed('X', true)}
              onPointerUp={() => setPressed('X', false)}
              onPointerCancel={() => setPressed('X', false)}
            >
              X
            </AppButton>
            <span />
            <AppButton
              variant="plain"
              className={`m4-face-btn ${isDown('B') ? 'm4-face-btn--pressed' : ''}`}
              onPointerDown={() => setPressed('B', true)}
              onPointerUp={() => setPressed('B', false)}
              onPointerCancel={() => setPressed('B', false)}
            >
              B
            </AppButton>
            <span />
            <AppButton
              variant="plain"
              className={`m4-face-btn ${isDown('A') ? 'm4-face-btn--pressed' : ''}`}
              onPointerDown={() => setPressed('A', true)}
              onPointerUp={() => setPressed('A', false)}
              onPointerCancel={() => setPressed('A', false)}
            >
              A
            </AppButton>
            <span />
          </div>
        </div>
      </div>
    </div>
  )
}
