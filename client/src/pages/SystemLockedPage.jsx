import { Button } from '../components/Button'
import './system-locked.css'

const DASHBOARD_IMAGE = '/NexTill%20POS%20Dashboard%20Laptop%20Render.png'

function ShieldIcon({ className = '' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3 20 6v5c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6l8-3Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="m9 12 2 2 4-4" />
    </svg>
  )
}

export default function SystemLockedPage({ onRetry, message }) {
  return (
    <main className="system-locked-page">
      <div aria-hidden="true" className="system-locked-backdrop" style={{ backgroundImage: `url("${DASHBOARD_IMAGE}")` }} />
      <div aria-hidden="true" className="system-locked-scrim" />
      <div aria-hidden="true" className="system-locked-ambient system-locked-ambient-one" />
      <div aria-hidden="true" className="system-locked-ambient system-locked-ambient-two" />

      <header className="system-locked-header">
        <img src="/logo.png" alt="NexTill POS" className="system-locked-logo" />
        <div className="system-locked-badge">
          <span className="system-locked-status-dot" />
          Staff access paused
        </div>
      </header>

      <section className="system-locked-main" aria-labelledby="locked-title">
        <div className="system-locked-card">
          <div className="system-locked-icon-wrap">
            <ShieldIcon className="system-locked-icon" />
          </div>
          <p className="system-locked-eyebrow">Access status</p>
          <h1 id="locked-title" className="system-locked-title">Staff access is temporarily Blocked</h1>
          

          <div className="system-locked-message">
            <div className="system-locked-message-heading">
              <span className="system-locked-message-mark" aria-hidden="true">i</span>
              Notice..!
            </div>
            <p className="system-locked-message-text">
              {message || 'Please contact your system owner for help restoring access.'}
            </p>
          </div>

          <Button className="system-locked-retry" onClick={onRetry}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M20 7v5h-5M4 17v-5h5" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2" />
            </svg>
            Check access again
          </Button>
          <p className="system-locked-hint">Access is checked securely when you retry.</p>
        </div>
      </section>

      <footer className="system-locked-footer">
        <span><ShieldIcon className="system-locked-footer-icon" /> Secure access control</span>
        <span>NexTill POS</span>
      </footer>
    </main>
  )
}
