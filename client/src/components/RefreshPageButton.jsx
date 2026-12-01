import { Button } from './Button'

export function RefreshPageButton({ size = 'md' }) {
  return (
    <Button
      type="button"
      variant="secondary"
      size={size}
      onClick={() => window.location.reload()}
      className="shrink-0"
    >
      <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 11.6-2L20 8M4 16l2.4 3A7 7 0 0 0 18 17" />
      </svg>
      Refresh
    </Button>
  )
}
