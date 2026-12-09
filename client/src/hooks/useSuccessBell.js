import { useCallback, useEffect, useRef } from 'react'

const BELL_URL = '/sounds/bell.mp3'
const PLAYER_COUNT = 4

export function useSuccessBell() {
  const playersRef = useRef([])
  const warmupPlayerRef = useRef(null)
  const isPrimedRef = useRef(false)
  const isPrimingRef = useRef(false)
  const nextPlayerIndexRef = useRef(0)

  useEffect(() => {
    const players = Array.from({ length: PLAYER_COUNT }, () => {
      const audio = new Audio(BELL_URL)
      audio.preload = 'auto'
      audio.volume = 1
      audio.load()
      return audio
    })

    playersRef.current = players
    const warmupPlayer = new Audio(BELL_URL)
    warmupPlayer.preload = 'auto'
    warmupPlayer.volume = 0
    warmupPlayer.load()
    warmupPlayerRef.current = warmupPlayer

    return () => {
      const allPlayers = players.concat(warmupPlayer)
      allPlayers.forEach((audio) => {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      })
      playersRef.current = []
      warmupPlayerRef.current = null
      isPrimedRef.current = false
      isPrimingRef.current = false
    }
  }, [])

  const prime = useCallback(() => {
    // Preload on mount, then silently unlock media playback on the user's first interaction.
    playersRef.current.forEach((audio) => {
      if (audio.readyState === 0) audio.load()
    })
    const warmupPlayer = warmupPlayerRef.current
    if (!warmupPlayer || isPrimedRef.current || isPrimingRef.current) return

    isPrimingRef.current = true
    warmupPlayer.muted = true
    warmupPlayer.play().then(() => {
      warmupPlayer.pause()
      warmupPlayer.currentTime = 0
      warmupPlayer.muted = false
      isPrimedRef.current = true
      isPrimingRef.current = false
    }).catch(() => {
      warmupPlayer.muted = false
      isPrimingRef.current = false
    })
  }, [])

  const play = useCallback(() => {
    const players = playersRef.current
    if (!players.length) return

    const player = players.find((audio) => audio.paused || audio.ended)
      ?? players[nextPlayerIndexRef.current % players.length]
    nextPlayerIndexRef.current += 1

    try {
      player.currentTime = 0
    } catch {
      // The media is still loading; play() can start as soon as it is ready.
    }
    player.volume = 1
    player.play().catch(() => {})
  }, [])

  return { play, prime }
}
