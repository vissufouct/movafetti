import './ui/styles.css'
import { MotionPartyApp } from './app/controller'
import { SimulatorStudio } from './simulator/studio'
import { CameraSpaceLab } from './camera-lab/lab'
import { RehearsalTrainLab } from './train-lab/lab'
import { TelemetryDashboard } from './telemetry/dashboard'
import { mountWithLabGate } from './core/lab-gate'

const root = document.getElementById('app')
if (!root) throw new Error('Missing #app mount point')

// Restore deep-linked subpath after GitHub Pages 404.html redirect
try {
  const spaRedirect = window.sessionStorage.getItem('movafetti_spa_redirect')
  if (spaRedirect) {
    window.sessionStorage.removeItem('movafetti_spa_redirect')
    window.history.replaceState(null, '', spaRedirect)
  }
} catch {
  /* ignore */
}

const path = window.location.pathname.replace(/\/+$/, '')
const hashRoute = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '')
const queryRoute = new URLSearchParams(window.location.search).get('route') ?? ''
const isCameraLabRoute = path.endsWith('/camera') || hashRoute === 'camera' || queryRoute === 'camera'
const isTrainLabRoute = path.endsWith('/train') || hashRoute === 'train' || queryRoute === 'train'
const isTelemetryRoute = path.endsWith('/telemetry') || hashRoute === 'telemetry' || queryRoute === 'telemetry'
const isSimulatorRoute = path.endsWith('/simulator') || hashRoute === 'simulator' || queryRoute === 'simulator'

if (isCameraLabRoute) {
  const handle = mountWithLabGate(root, '📷 Camera Space Lab', () => new CameraSpaceLab(root))
  window.addEventListener('beforeunload', () => handle.dispose())
} else if (isTrainLabRoute) {
  const handle = mountWithLabGate(root, '🧪 Rehearsal Train Lab', () => new RehearsalTrainLab(root))
  window.addEventListener('beforeunload', () => handle.dispose())
} else if (isTelemetryRoute) {
  const handle = mountWithLabGate(root, '📊 Telemetry & Statistics', () => new TelemetryDashboard(root))
  window.addEventListener('beforeunload', () => handle.dispose())
} else if (isSimulatorRoute) {
  const handle = mountWithLabGate(root, '🤖 Simulator Studio', () => {
    const app = new MotionPartyApp(root)
    let studio: SimulatorStudio | null = null
    void app.enableSyntheticTestMode().then(() => {
      studio = new SimulatorStudio(app)
    })
    return {
      dispose() {
        studio?.dispose()
        app.dispose()
      },
    }
  })
  window.addEventListener('beforeunload', () => handle.dispose())
} else {
  const app = new MotionPartyApp(root)
  window.addEventListener('beforeunload', () => app.dispose())
}
