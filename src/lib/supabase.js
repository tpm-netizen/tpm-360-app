import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const configValida = Boolean(
  supabaseUrl && supabaseAnonKey && !supabaseUrl.includes('PEGA-AQUI')
)
export const supabase = configValida ? createClient(supabaseUrl, supabaseAnonKey) : null
