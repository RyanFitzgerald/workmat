import { relay } from './relay'

// The macOS launcher runs this with ELECTRON_RUN_AS_NODE: adapter.cjs PROFILE [SOURCE]
const [profile, ...launchArgs] = process.argv.slice(2)
relay(profile, launchArgs, (code) => process.exit(code))
