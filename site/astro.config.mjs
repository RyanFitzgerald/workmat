import { defineConfig } from 'astro/config'
import { loadEnv } from 'vite'

const { PUBLIC_SITE_URL } = loadEnv(process.env.NODE_ENV || 'development', process.cwd(), 'PUBLIC_')

export default defineConfig({
  site: PUBLIC_SITE_URL?.trim() || 'https://workmat.dev',
  devToolbar: { enabled: false },
})
