'use client'

import { useState } from 'react'

function bufferToBase64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let str = ''
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i])
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

function base64urlToBuffer(str: string): ArrayBuffer {
  str = str.replace(/-/g, '+').replace(/_/g, '/')
  while (str.length % 4) str += '='
  const binary = atob(str)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

export function AdminWebAuthn() {
  const [status, setStatus] = useState<string>('')
  const [loading, setLoading] = useState(false)

  async function register() {
    setLoading(true)
    setStatus('')
    try {
      const res = await fetch('/api/admin/webauthn/register/options')
      if (!res.ok) throw new Error('options failed')
      const { options, challengeToken } = await res.json()
      options.challenge = base64urlToBuffer(options.challenge)
      options.user.id = base64urlToBuffer(options.user.id)
      if (options.excludeCredentials) {
        options.excludeCredentials = options.excludeCredentials.map((c: any) => ({ ...c, id: base64urlToBuffer(c.id) }))
      }
      const credential = await navigator.credentials.create({ publicKey: options })
      if (!credential) throw new Error('no credential')
      const cred: any = credential
      const attResp = cred.response
      const body = {
        credential: {
          id: cred.id,
          rawId: bufferToBase64url(cred.rawId),
          type: cred.type,
          response: {
            attestationObject: bufferToBase64url(attResp.attestationObject),
            clientDataJSON: bufferToBase64url(attResp.clientDataJSON),
            transports: attResp.getTransports ? attResp.getTransports() : []
          }
        },
        challengeToken,
        deviceName: 'Platform'
      }
      const vres = await fetch('/api/admin/webauthn/register/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (!vres.ok) throw new Error('verify failed')
      setStatus('اثر انگشت ثبت شد')
    } catch (e: any) {
      setStatus(e.message || 'خطا')
    } finally {
      setLoading(false)
    }
  }

  async function auth() {
    setLoading(true)
    setStatus('')
    try {
      const res = await fetch('/api/admin/webauthn/auth/options')
      if (!res.ok) throw new Error('options failed')
      const { options, challengeToken } = await res.json()
      options.challenge = base64urlToBuffer(options.challenge)
      if (options.allowCredentials) {
        options.allowCredentials = options.allowCredentials.map((c: any) => ({ ...c, id: base64urlToBuffer(c.id) }))
      }
      const credential = await navigator.credentials.get({ publicKey: options })
      if (!credential) throw new Error('no credential')
      const cred: any = credential
      const authResp = cred.response
      const body = {
        credential: {
          id: cred.id,
          rawId: bufferToBase64url(cred.rawId),
          type: cred.type,
          response: {
            authenticatorData: bufferToBase64url(authResp.authenticatorData),
            clientDataJSON: bufferToBase64url(authResp.clientDataJSON),
            signature: bufferToBase64url(authResp.signature),
            userHandle: authResp.userHandle ? bufferToBase64url(authResp.userHandle) : null
          }
        },
        challengeToken
      }
      const vres = await fetch('/api/admin/webauthn/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (!vres.ok) throw new Error('verify failed')
      setStatus('ورود با اثر انگشت موفق')
      window.location.reload()
    } catch (e: any) {
      setStatus(e.message || 'خطا')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 mt-4">
      <h2 className="text-sm font-bold">ورود با اثر انگشت / Face ID</h2>
      <p className="mt-1 text-xs text-slate-400">با استفاده از حسگر بیومتریک دستگاه</p>
      <div className="mt-3 flex gap-2">
        <button onClick={register} disabled={loading} className="rounded-xl bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">ثبت اثر انگشت</button>
        <button onClick={auth} disabled={loading} className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold text-slate-300 disabled:opacity-50">ورود با اثر انگشت</button>
      </div>
      {status ? <p className="mt-2 text-xs text-slate-300">{status}</p> : null}
    </div>
  )
}
