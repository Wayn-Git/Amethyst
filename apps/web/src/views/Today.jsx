import BrandMark from '../components/BrandMark.jsx'
import './today/dashboard.css'

/**
 * The Today surface is paused while its data wiring is rebuilt.
 *
 * It used to fan out to mail, messages, projects, calendar, library, and tasks
 * on every focus. Keeping that half-working while the underlying sources are
 * reworked showed stale and contradictory state, so the section is honest
 * about being offline instead.
 */
export default function Today() {
  return (
    <main className="day-maintenance" aria-labelledby="day-maintenance-title">
      <div className="day-maintenance__mark" aria-hidden="true">
        <BrandMark size={46} glow />
      </div>
      <p className="day-maintenance__eyebrow">Today</p>
      <h1 id="day-maintenance-title">Under maintenance</h1>
      <p className="day-maintenance__body">
        We are rebuilding this screen. Your tasks, mail, and library are still
        available from their own sections and nothing has been deleted.
      </p>
      <p className="day-maintenance__meta">Back soon.</p>
    </main>
  )
}
