'use client'
import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'

interface Props {
  user: any
  profile: any
  outreachLog: any[]
  scanHistory: any[]
  scanConfig: any
}

export default function DashboardClient({ user, profile, outreachLog, scanHistory, scanConfig }: Props) {
  const [tab, setTab] = useState('dashboard')
  const [listings, setListings] = useState<any[]>([])
  const [emailLog, setEmailLog] = useState<any[]>(outreachLog)
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [runStatus, setRunStatus] = useState('Ready to scan')
  const [runDetail, setRunDetail] = useState('Configure your criteria then run a scan')
  const [zips, setZips] = useState<string[]>(scanConfig?.zip_codes || [])
  const [zipInput, setZipInput] = useState('')
  const [filter, setFilter] = useState('all')
  const [subject, setSubject] = useState('Cash offer inquiry — {address}')
  const [body, setBody] = useState(`Hi {agent_name},\n\nI came across the listing at {address} and wanted to reach out with a cash offer inquiry.\n\nThe property has been listed for {dom} days and I'm prepared to move quickly with a straightforward all-cash offer. I'm an active buyer in South Florida.\n\nWould you be open to a brief conversation? I'm flexible on closing timeline.\n\nBest regards,\n[Your name]\n[Your phone number]`)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [apifyKey, setApifyKey] = useState(profile?.apify_api_key || '')
  const [apiSaved, setApiSaved] = useState(false)
  const router = useRouter()
  const supabase = createClient()
  const plan = profile?.plans

  const statFound = listings.length
  const statEmail = listings.filter((l: any) => l.agentEmail).length
  const statSent = emailLog.length

  async function logout() {
    await supabase.auth.signOut()
    router.push('/')
  }

  function addZip(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      const val = zipInput.trim()
      if (val.length === 5 && /^\d+$/.test(val) && !zips.includes(val)) setZips(prev => [...prev, val])
      setZipInput('')
    }
  }

  function fill(str: string, l: any) {
    return str
      .replace(/\{address\}/g, l.address)
      .replace(/\{price\}/g, '$' + Number(l.price).toLocaleString())
      .replace(/\{dom\}/g, l.daysOnZillow)
      .replace(/\{agent_name\}/g, l.agentName)
  }

  async function runScan() {
    if (zips.length === 0) { alert('Add at least one ZIP code first.'); return }
    setScanning(true); setProgress(5)
    setRunStatus('Scanning via Apify...')
    setRunDetail(`Searching ${Math.min(zips.length, 5)} ZIP codes for motivated sellers`)

    const key = apifyKey || profile?.apify_api_key || ''
    if (!key) { simulateScan(); return }

    try {
      const input = { mode: 'zip', zipCodes: zips.slice(0, 5), status_type: 'ForSale', doz: '90', isForSaleByAgent: true, isForSaleByOwner: true }
      const res = await fetch('https://api.apify.com/v2/acts/afanasenko~zillow-property-agent-data-scraper/runs', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: JSON.stringify(input)
      })
      const data = await res.json()
      const runId = data.data?.id
      if (!runId) throw new Error('No run ID returned')
      setRunDetail(`Run started (${runId}) — polling for results...`)
      let p = 10
      const poll = setInterval(async () => {
        p = Math.min(p + 7, 85); setProgress(p)
        const sr = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${key}`)
        const sd = await sr.json()
        if (sd.data?.status === 'SUCCEEDED') {
          clearInterval(poll); setProgress(95)
          const ir = await fetch(`https://api.apify.com/v2/datasets/${sd.data.defaultDatasetId}/items?token=${key}`)
          const items = await ir.json()
          setProgress(100); processResults(items)
        } else if (sd.data?.status === 'FAILED') {
          clearInterval(poll); setRunStatus('Scan failed'); setScanning(false)
        }
      }, 4000)
    } catch (err: any) {
      setRunStatus('Error: ' + err.message); setScanning(false)
    }
  }

  function simulateScan() {
    setRunDetail('No API key — running demo mode')
    let p = 5
    const iv = setInterval(() => {
      p += Math.random() * 15
      if (p >= 100) { p = 100; clearInterval(iv); processResults(demoData) }
      setProgress(Math.min(p, 100))
    }, 280)
  }

  function processResults(items: any[]) {
    const mapped = items.map((item: any, i: number) => ({
      id: item.zpid || i + 1,
      address: item.address || item.streetAddress || 'Address unavailable',
      price: item.price || 0,
      daysOnZillow: item.daysOnZillow || 0,
      type: item.homeType || 'Unknown',
      beds: item.bedrooms || 0,
      baths: item.bathrooms || 0,
      sqft: item.livingArea || 0,
      agentName: item.agentName || 'Unknown agent',
      agentEmail: item.agentEmail || null,
      agentPhone: item.agentPhone || null,
      emailed: false
    }))
    setListings(mapped)
    setRunStatus('Scan complete')
    setRunDetail(`${mapped.length} listings found — ${mapped.filter((l: any) => l.agentEmail).length} have agent emails`)
    setScanning(false)
    setTab('listings')
  }

  async function draftEmail(listing: any) {
    if (!listing.agentEmail || listing.emailed) return
    const s = fill(subject, listing)
    const b = fill(body, listing)
    const entry = { to: listing.agentEmail, agent: listing.agentName, address: listing.address, subject: s, time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) }
    setEmailLog(prev => [entry, ...prev])
    setListings(prev => prev.map(l => l.id === listing.id ? { ...l, emailed: true } : l))
    await supabase.from('outreach_log').insert({ user_id: user.id, to_email: listing.agentEmail, to_name: listing.agentName, subject: s, body: b, address: listing.address, status: 'drafted' })
  }

  async function saveApiKey() {
    await supabase.from('profiles').update({ apify_api_key: apifyKey }).eq('id', user.id)
    setApiSaved(true); setTimeout(() => setApiSaved(false), 2000)
  }

  const getFiltered = () => {
    if (filter === 'has-email') return listings.filter(l => l.agentEmail)
    if (filter === 'hot') return listings.filter(l => l.daysOnZillow >= 90)
    if (filter === 'warm') return listings.filter(l => l.daysOnZillow >= 60 && l.daysOnZillow < 90)
    if (filter === 'unsent') return listings.filter(l => !l.emailed)
    return listings
  }

  const s = { input: { width: '100%', padding: '0.625rem 0.875rem', border: '1px solid #e0e0de', borderRadius: '8px', fontSize: '0.9rem', background: '#fff', color: '#1a1a1a', fontFamily: 'inherit' } as React.CSSProperties, label: { display: 'block', fontSize: '0.8rem', color: '#666', marginBottom: '0.35rem', fontWeight: 500 } as React.CSSProperties, card: { background: '#fff', borderRadius: '12px', border: '1px solid #eee', padding: '1.25rem' } as React.CSSProperties, section: { fontSize: '0.72rem', fontWeight: 600, color: '#999', textTransform: 'uppercase' as const, letterSpacing: '0.07em', marginBottom: '10px', marginTop: '1.25rem' } }

  return (
    <div style={{ minHeight: '100vh', background: '#f9f9f8', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      {/* Top nav */}
      <nav style={{ background: '#fff', borderBottom: '1px solid #eee', padding: '0 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: '56px' }}>
        <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>Deal<span style={{ color: '#1D9E75' }}>Hunter</span> FL</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
          <span style={{ fontSize: '0.8rem', background: plan?.slug === 'pro' ? '#e1f5ee' : plan?.slug === 'agency' ? '#fef3e2' : '#f0f0f0', color: plan?.slug === 'pro' ? '#0F6E56' : plan?.slug === 'agency' ? '#92400e' : '#666', padding: '0.25rem 0.75rem', borderRadius: '20px', fontWeight: 500 }}>
            {plan?.name || 'Free'} plan
          </span>
          <span style={{ fontSize: '0.85rem', color: '#666' }}>{profile?.email || user.email}</span>
          <button onClick={logout} style={{ fontSize: '0.85rem', color: '#999', background: 'none', border: 'none', cursor: 'pointer' }}>Sign out</button>
        </div>
      </nav>

      <div style={{ maxWidth: '960px', margin: '0 auto', padding: '1.5rem' }}>
        {/* Tabs */}
        <div style={{ display: 'flex', gap: '4px', borderBottom: '1px solid #eee', marginBottom: '1.5rem', overflowX: 'auto' }}>
          {[['dashboard', 'Dashboard'], ['criteria', 'Search criteria'], ['listings', `Listings (${listings.length})`], ['email', 'Email template'], ['log', `Outreach log (${emailLog.length})`], ['api', 'API setup']].map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} style={{ padding: '0.625rem 1rem', fontSize: '0.875rem', border: 'none', background: 'none', cursor: 'pointer', borderBottom: tab === id ? '2px solid #1D9E75' : '2px solid transparent', color: tab === id ? '#1a1a1a' : '#888', fontWeight: tab === id ? 600 : 400, whiteSpace: 'nowrap', marginBottom: '-1px' }}>
              {label}
            </button>
          ))}
        </div>

        {/* DASHBOARD */}
        {tab === 'dashboard' && (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '1rem' }}>
              {[['Listings found', statFound, 'last scan'], ['With agent email', statEmail, 'actionable leads'], ['Emails drafted', statSent, 'all time']].map(([label, val, sub]) => (
                <div key={label as string} style={s.card}>
                  <div style={{ fontSize: '0.8rem', color: '#888', marginBottom: '4px' }}>{label}</div>
                  <div style={{ fontSize: '1.75rem', fontWeight: 600 }}>{val}</div>
                  <div style={{ fontSize: '0.75rem', color: '#aaa', marginTop: '2px' }}>{sub}</div>
                </div>
              ))}
            </div>
            <div style={{ ...s.card, marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600, marginBottom: '2px' }}>{runStatus}</div>
                  <div style={{ fontSize: '0.825rem', color: '#888' }}>{runDetail}</div>
                  <div style={{ height: '3px', background: '#f0f0f0', borderRadius: '2px', marginTop: '10px', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${progress}%`, background: '#1D9E75', borderRadius: '2px', transition: 'width 0.4s ease' }} />
                  </div>
                </div>
                <button onClick={runScan} disabled={scanning} style={{ background: '#1D9E75', color: '#fff', border: 'none', padding: '0.625rem 1.25rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.9rem', whiteSpace: 'nowrap' }}>
                  {scanning ? 'Scanning...' : 'Run scan'}
                </button>
              </div>
            </div>
            <div style={s.card}>
              <div style={{ fontSize: '0.8rem', color: '#888', marginBottom: '0.75rem', fontWeight: 500 }}>Recent scans</div>
              {scanHistory.length === 0 ? <div style={{ color: '#bbb', fontSize: '0.875rem' }}>No scans yet — run your first scan above</div> : scanHistory.slice(0, 5).map((s: any, i: number) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', padding: '0.5rem 0', borderBottom: i < 4 ? '1px solid #f5f5f5' : 'none' }}>
                  <span style={{ color: '#555' }}>{new Date(s.started_at).toLocaleDateString()}</span>
                  <span>{s.total_found} listings, {s.with_email} emails</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CRITERIA */}
        {tab === 'criteria' && (
          <div>
            <div style={{ ...s.card, marginBottom: '1rem' }}>
              <div style={s.section}>ZIP codes (up to 5 per run)</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', padding: '0.5rem 0.75rem', border: '1px solid #e0e0de', borderRadius: '8px', marginBottom: '0.75rem', minHeight: '42px' }}>
                {zips.map(z => (
                  <span key={z} style={{ background: '#e1f5ee', color: '#0F6E56', fontSize: '0.8rem', padding: '2px 8px', borderRadius: '20px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {z} <button onClick={() => setZips(prev => prev.filter(x => x !== z))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#0F6E56', fontSize: '14px', lineHeight: 1 }}>×</button>
                  </span>
                ))}
                <input value={zipInput} onChange={e => setZipInput(e.target.value)} onKeyDown={addZip} placeholder={zips.length === 0 ? 'Type a ZIP code and press Enter' : 'Add another...'} style={{ border: 'none', outline: 'none', fontSize: '0.875rem', minWidth: '140px', flex: 1, background: 'transparent' }} maxLength={5} />
              </div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {[['+ Miami-Dade', ['33101','33125','33126','33130','33131','33132','33133','33134','33135','33139','33140','33141','33143','33145','33146','33155','33156','33157','33160','33172','33174','33176','33180','33183','33186','33193','33196']], ['+ Broward', ['33301','33304','33305','33308','33309','33311','33312','33313','33314','33315','33316','33317','33319','33322','33324','33325','33326','33328','33330','33331','33334']], ['+ Palm Beach', ['33401','33403','33404','33405','33407','33409','33410','33411','33412','33418','33426','33431','33432','33433','33434','33436','33444','33445','33458','33460','33461','33463','33467','33480','33483','33486','33487','33496','33498']]].map(([label, codes]) => (
                  <button key={label as string} onClick={() => { (codes as string[]).forEach(z => { if (!zips.includes(z)) setZips(prev => [...prev, z]) }) }} style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '0.8rem', border: '1px solid #ddd', background: 'none', cursor: 'pointer', color: '#555' }}>{label}</button>
                ))}
              </div>
            </div>
            <div style={s.card}>
              <div style={s.section}>Property filters</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div><label style={s.label}>Min price ($)</label><input style={s.input} type="number" placeholder="No minimum" /></div>
                <div><label style={s.label}>Max price ($)</label><input style={s.input} type="number" placeholder="No maximum" /></div>
              </div>
              <div style={{ marginTop: '12px' }}>
                <label style={s.label}>Days on market filter</label>
                <select style={{ ...s.input }}>
                  <option value="90">90+ days (highly motivated)</option>
                  <option value="30">30+ days</option>
                  <option value="60">60+ days</option>
                  <option value="6m">6+ months</option>
                  <option value="12m">12+ months</option>
                </select>
              </div>
              <button onClick={runScan} disabled={scanning} style={{ marginTop: '1.25rem', background: '#1D9E75', color: '#fff', border: 'none', padding: '0.75rem 1.5rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.9rem' }}>
                {scanning ? 'Scanning...' : 'Save & run scan'}
              </button>
            </div>
          </div>
        )}

        {/* LISTINGS */}
        {tab === 'listings' && (
          <div>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '1rem', flexWrap: 'wrap' }}>
              {[['all', 'All'], ['has-email', 'Has email'], ['hot', '90+ days'], ['warm', '60–89 days'], ['unsent', 'Not drafted']].map(([id, label]) => (
                <button key={id} onClick={() => setFilter(id as string)} style={{ padding: '5px 14px', borderRadius: '20px', fontSize: '0.8rem', border: filter === id ? 'none' : '1px solid #ddd', background: filter === id ? '#1D9E75' : 'none', color: filter === id ? '#fff' : '#666', cursor: 'pointer' }}>{label}</button>
              ))}
            </div>
            {getFiltered().length === 0 ? (
              <div style={{ textAlign: 'center', padding: '3rem', color: '#bbb' }}>{listings.length === 0 ? 'Run a scan to find motivated sellers' : 'No listings match this filter'}</div>
            ) : getFiltered().map((l: any) => {
              const domColor = l.daysOnZillow >= 90 ? { bg: '#fef2f2', color: '#dc2626' } : l.daysOnZillow >= 60 ? { bg: '#fefce8', color: '#ca8a04' } : { bg: '#f5f5f5', color: '#666' }
              const initials = l.agentName.split(' ').map((w: string) => w[0]).slice(0, 2).join('').toUpperCase()
              return (
                <div key={l.id} style={{ ...s.card, marginBottom: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px', gap: '12px' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>{l.address}</div>
                      <span style={{ fontSize: '0.75rem', padding: '2px 8px', borderRadius: '20px', background: domColor.bg, color: domColor.color, fontWeight: 500, display: 'inline-block', marginTop: '5px' }}>
                        {l.daysOnZillow} days {l.daysOnZillow >= 90 ? '— very motivated' : l.daysOnZillow >= 60 ? '— motivated' : ''}
                      </span>
                    </div>
                    <div style={{ fontSize: '1rem', fontWeight: 600, color: '#1D9E75', whiteSpace: 'nowrap' }}>${Number(l.price).toLocaleString()}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '12px', fontSize: '0.8rem', color: '#888', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <span>{l.beds} bd</span><span>{l.baths} ba</span>
                    {l.sqft > 0 && <span>{l.sqft.toLocaleString()} sqft</span>}
                    {l.sqft > 0 && <span>${Math.round(l.price / l.sqft)}/sqft</span>}
                    <span>{l.type}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', background: '#f9f9f8', borderRadius: '8px', marginBottom: '10px' }}>
                    <div style={{ width: '28px', height: '28px', borderRadius: '50%', background: '#dbeafe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 600, color: '#1d4ed8', flexShrink: 0 }}>{initials}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '0.85rem', fontWeight: 500 }}>{l.agentName}</div>
                      <div style={{ fontSize: '0.78rem', color: l.agentEmail ? '#1D9E75' : '#bbb', fontStyle: l.agentEmail ? 'normal' : 'italic', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {l.agentEmail || 'No email in listing'}
                      </div>
                    </div>
                    {l.agentPhone && <span style={{ fontSize: '0.78rem', color: '#888', flexShrink: 0 }}>{l.agentPhone}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                    <button onClick={() => setListings(prev => prev.filter(x => x.id !== l.id))} style={{ padding: '5px 12px', fontSize: '0.8rem', borderRadius: '8px', border: '1px solid #e0e0de', background: 'none', cursor: 'pointer', color: '#888' }}>Skip</button>
                    {l.emailed ? (
                      <span style={{ fontSize: '0.8rem', color: '#1D9E75', fontWeight: 600, padding: '5px 0' }}>✓ Draft created</span>
                    ) : l.agentEmail ? (
                      <button onClick={() => draftEmail(l)} style={{ padding: '5px 14px', fontSize: '0.8rem', borderRadius: '8px', border: 'none', background: '#1D9E75', color: '#fff', cursor: 'pointer', fontWeight: 500 }}>Draft offer</button>
                    ) : (
                      <button disabled style={{ padding: '5px 14px', fontSize: '0.8rem', borderRadius: '8px', border: 'none', background: '#f0f0f0', color: '#bbb', cursor: 'default' }}>No email</button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* EMAIL TEMPLATE */}
        {tab === 'email' && (
          <div style={s.card}>
            <div style={{ background: '#e1f5ee', borderRadius: '8px', padding: '10px 14px', marginBottom: '1rem', fontSize: '0.85rem', color: '#0F6E56', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>✓</span> Sending from <strong>{profile?.gmail_address || user.email}</strong>
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label style={s.label}>Subject — variables: {'{address}'}, {'{price}'}, {'{dom}'}, {'{agent_name}'}</label>
              <input style={s.input} value={subject} onChange={e => setSubject(e.target.value)} />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label style={s.label}>Body</label>
              <textarea value={body} onChange={e => setBody(e.target.value)} style={{ ...s.input, minHeight: '200px', resize: 'vertical', lineHeight: 1.6 }} />
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={() => setPreviewOpen(!previewOpen)} style={{ padding: '0.625rem 1.25rem', borderRadius: '8px', border: '1px solid #ddd', background: 'none', fontSize: '0.875rem', cursor: 'pointer' }}>
                {previewOpen ? 'Hide preview' : 'Preview'}
              </button>
            </div>
            {previewOpen && (
              <div style={{ marginTop: '1rem', padding: '1.25rem', background: '#f9f9f8', borderRadius: '10px', border: '1px solid #eee' }}>
                <div style={{ fontSize: '0.75rem', color: '#888', marginBottom: '4px' }}>Subject</div>
                <div style={{ fontWeight: 600, marginBottom: '1rem', fontSize: '0.9rem' }}>{fill(subject, { address: '1234 Ocean Dr, Miami Beach, FL 33139', price: 485000, daysOnZillow: 91, agentName: 'Jane Smith' })}</div>
                <div style={{ fontSize: '0.75rem', color: '#888', marginBottom: '4px' }}>Body</div>
                <div style={{ fontSize: '0.875rem', whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{fill(body, { address: '1234 Ocean Dr, Miami Beach, FL 33139', price: 485000, daysOnZillow: 91, agentName: 'Jane Smith' })}</div>
              </div>
            )}
          </div>
        )}

        {/* LOG */}
        {tab === 'log' && (
          <div>
            <div style={{ fontSize: '0.85rem', color: '#888', marginBottom: '1rem' }}>{emailLog.length} drafts created</div>
            {emailLog.length === 0 ? <div style={{ textAlign: 'center', padding: '3rem', color: '#bbb' }}>No emails drafted yet</div> : emailLog.map((e: any, i: number) => (
              <div key={i} style={{ ...s.card, marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '3px' }}>
                  <span style={{ fontWeight: 500, fontSize: '0.9rem' }}>
                    <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', background: '#1D9E75', marginRight: '6px', verticalAlign: 'middle' }} />
                    {e.to_name || e.agent}
                  </span>
                  <span style={{ fontSize: '0.78rem', color: '#bbb' }}>{e.time || new Date(e.sent_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div style={{ fontSize: '0.8rem', color: '#1D9E75' }}>{e.to_email || e.to}</div>
                <div style={{ fontSize: '0.78rem', color: '#aaa', marginTop: '2px' }}>{e.address}</div>
              </div>
            ))}
          </div>
        )}

        {/* API SETUP */}
        {tab === 'api' && (
          <div style={s.card}>
            <div style={{ background: '#e1f5ee', borderRadius: '8px', padding: '10px 14px', marginBottom: '1.25rem', fontSize: '0.85rem', color: '#0F6E56' }}>
              ✓ Gmail connected: <strong>{profile?.gmail_address || user.email}</strong>
            </div>
            <div style={s.section}>Apify API key</div>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '0.5rem' }}>
              <input type="password" value={apifyKey} onChange={e => setApifyKey(e.target.value)} placeholder="apify_api_xxxxxxxxxxxx" style={{ ...s.input, flex: 1 }} />
              <button onClick={saveApiKey} style={{ background: '#1D9E75', color: '#fff', border: 'none', padding: '0 1.25rem', borderRadius: '8px', fontWeight: 600, fontSize: '0.875rem', whiteSpace: 'nowrap' }}>Save</button>
            </div>
            {apiSaved && <div style={{ fontSize: '0.8rem', color: '#1D9E75', marginBottom: '0.75rem' }}>✓ Saved to your account</div>}
            <div style={{ fontSize: '0.8rem', color: '#aaa', marginBottom: '1.5rem' }}>Get your key at console.apify.com → Settings → Integrations</div>
            <div style={s.section}>Actor</div>
            <div style={{ fontSize: '0.85rem', color: '#666', fontFamily: 'monospace', background: '#f5f5f5', padding: '0.75rem', borderRadius: '8px' }}>afanasenko/zillow-property-agent-data-scraper</div>
          </div>
        )}
      </div>
    </div>
  )
}

const demoData = [
  { id: 1, address: '1234 NW 52nd Ave, Miami, FL 33126', price: 285000, daysOnZillow: 97, homeType: 'SingleFamily', bedrooms: 3, bathrooms: 2, livingArea: 1450, agentName: 'Carlos Rivera', agentEmail: 'crivera@miamirealty.com', agentPhone: '(305) 555-0112' },
  { id: 2, address: '877 S Ocean Blvd #4B, Boca Raton, FL 33432', price: 540000, daysOnZillow: 115, homeType: 'Condo', bedrooms: 2, bathrooms: 2, livingArea: 1200, agentName: 'Sandra Lee', agentEmail: 'slee@palmrealty.com', agentPhone: '(561) 555-0234' },
  { id: 3, address: '3301 NE 183rd St, Aventura, FL 33160', price: 189000, daysOnZillow: 74, homeType: 'Condo', bedrooms: 1, bathrooms: 1, livingArea: 720, agentName: 'Mike Torres', agentEmail: null, agentPhone: '(305) 555-0345' },
  { id: 4, address: '611 SW 9th Ave, Fort Lauderdale, FL 33315', price: 375000, daysOnZillow: 91, homeType: 'SingleFamily', bedrooms: 3, bathrooms: 2, livingArea: 1680, agentName: 'Lisa Park', agentEmail: 'lpark@browardprop.com', agentPhone: '(954) 555-0456' },
  { id: 5, address: '2200 Palm Beach Lakes Blvd #305, WPB, FL 33409', price: 165000, daysOnZillow: 143, homeType: 'Condo', bedrooms: 2, bathrooms: 1, livingArea: 950, agentName: 'James Webb', agentEmail: 'jwebb@pbcrealty.com', agentPhone: '(561) 555-0567' },
  { id: 6, address: '9820 SW 168th St, Palmetto Bay, FL 33157', price: 620000, daysOnZillow: 62, homeType: 'SingleFamily', bedrooms: 4, bathrooms: 3, livingArea: 2400, agentName: 'Ana Gomez', agentEmail: 'agomez@sfloridahomes.com', agentPhone: '(305) 555-0678' },
]
