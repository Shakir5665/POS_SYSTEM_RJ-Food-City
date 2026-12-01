// Use the server's field-level explanation when it identifies what staff can correct.
export function fieldErrors(error) {
  const details = error.response?.data?.error?.details
  if (!Array.isArray(details)) return {}
  return Object.fromEntries(details.filter(item => item?.field && typeof item.message === 'string')
    .map(item => [item.field, item.message.replace(/\bSKU\b/g, 'item code')]))
}

export function staffMessage(error, fallback) {
  const status = error.response?.status
  const problem = error.response?.data?.error
  if (problem?.code === 'CLOUDINARY_UNAVAILABLE') return 'Image uploads need to be set up. Ask the system owner for help.'
  if (problem?.code === 'IMAGE_UPLOAD_FAILED') return 'The picture couldn’t be uploaded. Check the connection and try again.'
  if (status === 403) return 'Your account can’t do this. Ask your store admin for help.'
  if (status === 429) return 'Please wait a minute and try again.'
  const detail = Object.values(fieldErrors(error))[0]
  if (detail) return detail
  if (status && status < 500 && typeof problem?.message === 'string') return problem.message
  if (!status || status >= 500) {
    if (error.config?.method && error.config.method !== 'get') {
      return 'NexTill couldn’t confirm the change. Check the record before trying again.'
    }
  }
  return fallback
}
