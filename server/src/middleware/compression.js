const zlib = require('zlib')

const COMPRESSION_THRESHOLD_BYTES = 1024
const COMPRESSIBLE_CONTENT_TYPE_RE = /^(?:text\/|application\/(?:javascript|ecmascript|json|xml|wasm)|image\/svg\+xml)/i

function appendVaryHeader(res, value) {
  const existing = res.getHeader('Vary')
  if (!existing) {
    res.setHeader('Vary', value)
    return
  }
  const values = Array.isArray(existing) ? existing.join(',') : String(existing)
  const parts = values.split(',').map((part) => part.trim().toLowerCase())
  if (!parts.includes(value.toLowerCase())) {
    res.setHeader('Vary', `${values}, ${value}`)
  }
}

function selectEncoding(acceptEncodingHeader) {
  if (!acceptEncodingHeader || typeof acceptEncodingHeader !== 'string') {
    return null
  }
  const normalized = acceptEncodingHeader.toLowerCase()
  if (/\bbr\b/.test(normalized) && !/\bbr\s*;\s*q=0(?:\.0+)?(?:\s|,|$)/.test(normalized)) {
    return 'br'
  }
  if (/\bgzip\b/.test(normalized) && !/\bgzip\s*;\s*q=0(?:\.0+)?(?:\s|,|$)/.test(normalized)) {
    return 'gzip'
  }
  return null
}

function createCompressor(encoding) {
  if (encoding === 'br') {
    return zlib.createBrotliCompress({
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
      },
    })
  }
  return zlib.createGzip({ level: 6 })
}

function isCompressible(req, res) {
  if (req.method === 'HEAD') return false
  if (req.headers.range) return false
  if (res.statusCode === 204 || res.statusCode === 304 || res.statusCode < 200) return false

  const cacheControl = String(res.getHeader('Cache-Control') || '')
  if (/\bno-transform\b/i.test(cacheControl)) return false

  if (res.getHeader('Content-Encoding')) return false

  const contentType = String(res.getHeader('Content-Type') || '').split(';')[0].trim()
  if (!contentType || contentType === 'text/event-stream') return false
  if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) return false

  const contentLength = Number(res.getHeader('Content-Length'))
  if (Number.isFinite(contentLength) && contentLength < COMPRESSION_THRESHOLD_BYTES) {
    return false
  }

  return true
}

function compressionMiddleware(req, res, next) {
  const encoding = selectEncoding(req.headers['accept-encoding'])
  appendVaryHeader(res, 'Accept-Encoding')

  if (!encoding || req.method === 'HEAD') {
    return next()
  }

  const rawWrite = res.write.bind(res)
  const rawEnd = res.end.bind(res)
  const rawOn = res.on.bind(res)

  let decided = false
  let compressing = false
  let compressor = null
  let bufferedChunks = []
  let bufferedLength = 0
  let ended = false

  const listeners = []

  function startPassthrough() {
    decided = true
    compressing = false
    for (const chunk of bufferedChunks) {
      rawWrite(chunk)
    }
    bufferedChunks = []
  }

  function startCompression() {
    decided = true
    compressing = true

    const etag = res.getHeader('ETag')
    if (typeof etag === 'string' && etag && !etag.startsWith('W/')) {
      res.setHeader('ETag', `W/${etag}`)
    }
    res.removeHeader('Content-Length')
    res.setHeader('Content-Encoding', encoding)

    compressor = createCompressor(encoding)
    compressor.on('data', (compressedChunk) => {
      if (rawWrite(compressedChunk) === false && compressor) {
        compressor.pause()
      }
    })
    compressor.on('end', () => {
      rawEnd()
    })
    compressor.on('error', () => {
      compressor = null
      if (!res.writableEnded) {
        rawEnd()
      }
    })

    for (const [event, listener] of listeners) {
      if (event === 'drain') {
        compressor.on('drain', listener)
      }
    }

    for (const chunk of bufferedChunks) {
      compressor.write(chunk)
    }
    bufferedChunks = []
  }

  res.on = function on(event, listener) {
    if (event === 'drain') {
      listeners.push([event, listener])
      rawOn('drain', () => {
        if (compressor) {
          compressor.resume()
        } else {
          listener()
        }
      })
      return res
    }
    return rawOn(event, listener)
  }

  rawOn('drain', () => {
    if (compressor) {
      compressor.resume()
    }
  })

  res.once('close', () => {
    if (compressor) {
      compressor.destroy()
      compressor = null
    }
    bufferedChunks = []
  })

  function toBuffer(chunk, chunkEncoding) {
    if (chunk == null) return Buffer.alloc(0)
    if (Buffer.isBuffer(chunk)) return chunk
    return Buffer.from(String(chunk), typeof chunkEncoding === 'string' ? chunkEncoding : 'utf8')
  }

  res.write = function write(chunk, chunkEncoding, callback) {
    if (ended) return false

    let cb = callback
    let enc = chunkEncoding
    if (typeof enc === 'function') {
      cb = enc
      enc = undefined
    }

    if (decided) {
      if (compressing && compressor) {
        return compressor.write(toBuffer(chunk, enc), cb)
      }
      return rawWrite(chunk, enc, cb)
    }

    if (!isCompressible(req, res)) {
      startPassthrough()
      return rawWrite(chunk, enc, cb)
    }

    const buf = toBuffer(chunk, enc)
    const contentLength = Number(res.getHeader('Content-Length'))
    if (Number.isFinite(contentLength) && contentLength >= COMPRESSION_THRESHOLD_BYTES) {
      startCompression()
      const ok = compressor.write(buf, cb)
      return ok
    }

    if (buf.length > 0) {
      bufferedChunks.push(buf)
      bufferedLength += buf.length
    }

    if (bufferedLength >= COMPRESSION_THRESHOLD_BYTES) {
      startCompression()
      if (cb) cb()
      return true
    }

    if (cb) cb()
    return true
  }

  res.end = function end(chunk, chunkEncoding, callback) {
    if (ended) return res
    ended = true

    let finalChunk = chunk
    let enc = chunkEncoding
    let cb = callback

    if (typeof finalChunk === 'function') {
      cb = finalChunk
      finalChunk = undefined
      enc = undefined
    } else if (typeof enc === 'function') {
      cb = enc
      enc = undefined
    }

    if (cb) {
      res.once('finish', cb)
    }

    const buf = toBuffer(finalChunk, enc)

    if (!decided) {
      const contentLength = Number(res.getHeader('Content-Length'))
      const knownLargeEnough = Number.isFinite(contentLength) && contentLength >= COMPRESSION_THRESHOLD_BYTES
      const totalLength = bufferedLength + buf.length

      if (isCompressible(req, res) && (knownLargeEnough || totalLength >= COMPRESSION_THRESHOLD_BYTES)) {
        startCompression()
        if (buf.length > 0) {
          compressor.end(buf)
        } else {
          compressor.end()
        }
        return res
      }

      startPassthrough()
      return rawEnd(buf.length > 0 ? buf : undefined)
    }

    if (compressing && compressor) {
      if (buf.length > 0) {
        compressor.end(buf)
      } else {
        compressor.end()
      }
      return res
    }

    return rawEnd(buf.length > 0 ? buf : undefined)
  }

  return next()
}

module.exports = compressionMiddleware
