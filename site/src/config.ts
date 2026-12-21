import { repository } from '../../package.json'

export const github = repository.url.replace(/^git\+|\.git$/g, '')
export const downloads = [
  {
    platform: 'macOS',
    icon: 'apple-logo',
    url: import.meta.env.PUBLIC_MACOS_DOWNLOAD_URL?.trim(),
    setup: '/docs/#macos',
  },
  {
    platform: 'Windows',
    icon: 'windows-logo',
    url: import.meta.env.PUBLIC_WINDOWS_DOWNLOAD_URL?.trim(),
    setup: '/docs/#windows',
  },
]
