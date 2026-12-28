import './ui/styles.css'
import { MotionPartyApp } from './app/controller'
import { SimulatorStudio } from './simulator/studio'
import { CameraSpaceLab } from './camera-lab/lab'
import { RehearsalTrainLab } from './train-lab/lab'

const root = document.getElementById('app')
if (!root) throw new Error('Missing #app mount point')

const path = window.location.pathname.replace(/\/+$/, '')
const isCameraLabRoute = path.endsWith('/camera')
const isTrainLabRoute = path.endsWith('/train')
const isSimulatorRoute = path.endsWith('/simulator')

if (isCameraLabRoute) {
  const lab = new CameraSpaceLab(root)
  window.addEventListener('beforeunload', () => lab.dispose())
} else if (isTrainLabRoute) {
  const lab = new RehearsalTrainLab(root)
  window.addEventListener('beforeunload', () => lab.dispose())
} else {
  const app = new MotionPartyApp(root)

  // Mount the separate Simulator Studio ONLY on the special `/simulator` URL.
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
}
