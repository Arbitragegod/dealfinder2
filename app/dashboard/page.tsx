import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import DashboardClient from './DashboardClient'

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('*, plans(*)')
    .eq('id', user.id)
    .single()

  const { data: outreachLog } = await supabase
    .from('outreach_log')
    .select('*')
    .eq('user_id', user.id)
    .order('sent_at', { ascending: false })
    .limit(50)

  const { data: scanHistory } = await supabase
    .from('scan_history')
    .select('*')
    .eq('user_id', user.id)
    .order('started_at', { ascending: false })
    .limit(10)

  const { data: scanConfig } = await supabase
    .from('scan_configs')
    .select('*')
    .eq('user_id', user.id)
    .single()

  return (
    <DashboardClient
      user={user}
      profile={profile}
      outreachLog={outreachLog || []}
      scanHistory={scanHistory || []}
      scanConfig={scanConfig}
    />
  )
}
