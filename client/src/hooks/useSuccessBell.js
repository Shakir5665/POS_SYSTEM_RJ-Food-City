import { useCallback, useEffect, useRef } from 'react'

const BELL_URL = '/sounds/bell.mp3'
const PLAYER_COUNT = 4

export function useSuccessBell() {
  const playersRef = useRef([])
  const warmupPlayerRef = useRef(null)
  const isPrimedRef = useRef(false)
  const isPrimingRef = useRef(false)
  const nextPlayerIndexRef = useRef(0)
  const objectUrlRef = useRef(null)
  const initPromiseRef = useRef(null)
  const mountedRef = useRef(false)

  const initializePlayers = useCallback(() => {
    if (playersRef.current.length > 0) return Promise.resolve(playersRef.current)
    if (initPromiseRef.current) return initPromiseRef.current

    const createPlayersFromSrc = (src) => {
      if (!mountedRef.current) return []
      const players = Array.from({ length: PLAYER_COUNT }, () => {
        const audio = new Audio(src)
        audio.preload = 'auto'
        audio.volume = 1
        return audio
      })
      playersRef.current = players

      const warmupPlayer = new Audio(src)
      warmupPlayer.preload = 'auto'
      warmupPlayer.volume = 0
      warmupPlayerRef.current = warmupPlayer
      return players
    }

    const canFetchSingleAudio = typeof window !== 'undefined' && typeof window.fetch === 'function' && typeof URL?.createObjectURL === 'function'
    const initPromise = canFetchSingleAudio
      ? window.fetch(BELL_URL, { credentials: 'same-origin' })
          .then((res) => (res.ok ? res.blob() : null))
          .then((blob) => {
            if (!mountedRef.current) return []
            if (blob) {
              const objectUrl = URL.createObjectURL(blob)
              objectUrlRef.current = objectUrl
              return createPlayersFromSrc(objectUrl)
            }
            return createPlayersFromSrc(BELL_URL)
          })
          .catch(() => createPlayersFromSrc(BELL_URL))
      : Promise.resolve(createPlayersFromSrc(BELL_URL))

    initPromiseRef.current = initPromise
    return initPromise
  }, [])

  useEffect(() => {
    mountedRef.current = true
    let idleId = null
    let timerId = null

    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(() => {
        initializePlayers()
      }, { timeout: 1200 })
    } else if (typeof window !== 'undefined') {
      timerId = window.setTimeout(() => {
        initializePlayers()
      }, 600)
    } else {
      initializePlayers()
    }

    return () => {
      mountedRef.current = false
      if (idleId !== null && typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId)
      }
      if (timerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerId)
      }
      const allPlayers = playersRef.current.concat(warmupPlayerRef.current || [])
      allPlayers.forEach((audio) => {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
      })
      if (objectUrlRef.current && typeof URL?.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      playersRef.current = []
      warmupPlayerRef.current = null
      initPromiseRef.current = null
      isPrimedRef.current = false
      isPrimingRef.current = false
    }
  }, [initializePlayers])

  const prime = useCallback(() => {
    initializePlayers().then(() => {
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
    }).catch(() => {})
  }, [initializePlayers])

  const play = useCallback(() => {
    const startPlayback = (players) => {
      if (!players || !players.length) return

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
    }

    if (playersRef.current.length > 0) {
      startPlayback(playersRef.current)
      return
    }
    initializePlayers().then(startPlayback).catch(() => {})
  }, [initializePlayers])

  return { play, prime }
}
