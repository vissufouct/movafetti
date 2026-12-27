import './ui/styles.css'
import { MotionPartyApp } from './app/controller'
import { SimulatorStudio } from './simulator/studio'

const root = document.getElementById('app')
if (!root) throw new Error('Missing #app mount point')

const app = new MotionPartyApp(root)

// Mount the separate Simulator Studio ONLY on the special `/simulator` URL.
const isSimulatorRoute = window.location.pathname.replace(/\/+$/, '').endsWith('/simulator')
let studio: SimulatorStudio | null = null
if (isSimulatorRoute) {
  void app.enableSyntheticTestMode().then(() => {
    studio = new SimulatorStudio(app)
  })
}

window.addEventListener('beforeunload', () => {
  studio?.dispose()
  app.dispose()
})
