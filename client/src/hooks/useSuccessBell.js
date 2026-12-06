import { useCallback, useRef } from 'react'

export function useSuccessBell() {
  const contextRef = useRef(null)

  const getContext = useCallback(() => {
    if (contextRef.current) return contextRef.current
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) return null
    try {
      contextRef.current = new AudioContextClass()
    } catch {
      return null
    }
    return contextRef.current
  }, [])

  const prime = useCallback(() => {
    const context = getContext()
    if (context?.state === 'suspended') context.resume().catch(() => {})
  }, [getContext])

  const play = useCallback(() => {
    const context = getContext()
    if (!context) return

    const playTone = () => {
      if (context.state !== 'running') return
      const start = context.currentTime
      const master = context.createGain()
      master.gain.setValueAtTime(0.0001, start)
      master.gain.exponentialRampToValueAtTime(0.68, start + 0.004)
      master.gain.exponentialRampToValueAtTime(0.0001, start + 0.135)
      master.connect(context.destination)

      for (const [frequency, volume] of [[4938, 62], [2310, 0.2], [3380, 0.08]]) {
        const oscillator = context.createOscillator()
        const voice = context.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.setValueAtTime(frequency, start)
        voice.gain.setValueAtTime(volume, start)
        oscillator.connect(voice)
        voice.connect(master)
        oscillator.start(start)
        oscillator.stop(start + 0.14)
      }
    }

    if (context.state === 'running') {
      playTone()
      return
    }
    context.resume().then(playTone).catch(() => {})
  }, [getContext])

  return { play, prime }
}
