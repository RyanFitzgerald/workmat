import { relay } from './relay'

// The launchers run this with ELECTRON_RUN_AS_NODE: adapter.cjs PROFILE [SOURCE]
// On Windows the Electron app itself cannot read stdin, so clients must connect this way.
const [profile, ...launchArgs] = process.argv.slice(2)
relay(profile, launchArgs, (code) => process.exit(code))
