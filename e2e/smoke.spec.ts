import { expect, test } from '@playwright/test'

type TestHook = {
  enableSynthetic(): Promise<void>
  autoCalibrate(): void
  setAction(lane: 'P1' | 'P2', action: string): void
  setThrottleMs(ms: number): void
  getState(): {
    screen: string
    selectedGame: string
    playMode: string
    cameraActive: boolean
    isTestMode: boolean
    enginePhase: string | null
    pauseReason: string | null
    matchTimeMs: number
    lastResult: { winner: string; scores: Record<'P1' | 'P2', number> } | null
    circuitStandings: Record<'P1' | 'P2', number> | null
  }
  fastStepMatch(ms: number): void
}

test('A01 & A14: browse without camera, deny permission then retry, zero external network requests', async ({ page }) => {
  const externalRequests: string[] = []
  page.on('request', (req) => {
    const url = req.url()
    if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url)
    }
  })

  // Inject a temporary permission-denied mock on first getUserMedia call
  await page.addInitScript(() => {
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    let deny = true
    ;(window as unknown as { __allowCam?: () => void }).__allowCam = () => {
      deny = false
    }
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (deny) {
        const err = new Error('Permission denied')
        err.name = 'NotAllowedError'
        throw err
      }
      return orig(constraints)
    }
  })

  await page.goto('/')
  // All 12 games visible without camera permission
  await expect(page.locator('.game-card')).toHaveCount(12)
  await expect(page.getByText('100% On-Device Privacy')).toBeVisible()

  // Rules stay available without camera
  await page.getByRole('button', { name: 'How to Play' }).click()
  await expect(page.getByRole('heading', { name: 'How to Play' })).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()

  // Navigate to Camera Setup and attempt Enable Camera -> denied
  await page.getByRole('button', { name: 'Enable Camera' }).click()
  await page.getByRole('button', { name: 'Enable Camera' }).click()
  await expect(page.getByRole('alert')).toContainText('Camera permission was denied')
  await expect(page.getByRole('button', { name: 'How to Play' })).toBeVisible()

  // Allow camera and click Retry Camera -> reaches setup with Camera On badge
  await page.evaluate(() => (window as unknown as { __allowCam: () => void }).__allowCam())
  await page.getByRole('button', { name: 'Retry Camera' }).click()
  await expect(page.getByTestId('camera-on-badge')).toBeVisible({ timeout: 15_000 })

  // Stop camera cleanly
  await page.getByRole('button', { name: 'Stop camera' }).click()
  await expect(page.getByTestId('camera-on-badge')).toHaveCount(0)

  // A14: Zero outbound network requests & clean storage
  expect(externalRequests).toEqual([])
  const storageKeys = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }))
  expect(storageKeys.session).toEqual([])
  for (const k of storageKeys.local) {
    expect(k).toBe('motion-party:prefs:v1')
  }
})

test('A03 & A05: synthetic test mode badge, rotate-pause, pause/restart/exit hygiene', async ({ page }) => {
  await page.goto('/?testmode=1')
  await expect(page.getByTestId('test-mode-badge')).toBeVisible()

  // Pick Laser Dodge -> Continue -> How-to-Play intro (before calibration!) -> Auto-calibrate -> Skip Practice -> Start Match
  await page.locator('[data-game="laser-dodge"]').click()
  await page.getByRole('button', { name: /Continue/ }).click()
  await expect(page.getByRole('button', { name: /Continue to Calibration|Skip to Arena/ })).toBeVisible()
  await page.getByRole('button', { name: /Continue to Calibration|Skip to Arena/ }).click()
  await page.evaluate(() => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.autoCalibrate())
  // Calibration now goes straight into arena (HAND UP TO START) without blocking on Practice!
  await page.waitForTimeout(1000)
  await page.getByRole('button', { name: /Start Match|Skip Practice/ }).click()
  // Wait for 3-2-1 countdown to enter play
  await page.waitForFunction(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().screen === 'play',
    undefined,
    { timeout: 8000 },
  )

  // A03: Rotate to portrait -> must pause with reason 'rotated' and freeze match time
  await page.setViewportSize({ width: 720, height: 1280 })
  await page.waitForFunction(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().pauseReason === 'rotated',
  )
  const frozenTime = await page.evaluate(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().matchTimeMs,
  )
  await page.waitForTimeout(300)
  const stillFrozen = await page.evaluate(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().matchTimeMs,
  )
  expect(stillFrozen).toBe(frozenTime)

  // Rotate back to landscape and resume (enters 3s countdown)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole('button', { name: /Resume/ }).click()
  await expect(page.getByText(/Resuming in/)).toBeVisible()

  // A05: Pause via Escape, restart with confirmation, then Leave
  await page.waitForFunction(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().enginePhase === 'playing',
    undefined,
    { timeout: 6000 },
  )
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Restart' }).click()
  await page.getByRole('button', { name: 'Yes, Restart' }).click()
  await page.waitForFunction(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().enginePhase === 'playing',
  )

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Leave' }).click()
  await page.getByRole('button', { name: 'Yes, Leave' }).click()
  const st = await page.evaluate(() => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState())
  expect(st.screen).toBe('choose')
})

test('A12 & A13: complete full 6-game Party Circuit without reload under Mute + Low Impact + Reduced Motion', async ({ page }) => {
  let navigations = 0
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) navigations += 1
  })

  await page.goto('/?testmode=1')
  await expect(page.getByTestId('test-mode-badge')).toBeVisible()

  // Enable Mute, Low Impact, Reduced Motion (A13)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.locator('[data-set="lowImpact"]').check()
  await page.locator('[data-set="reducedMotion"]').check()
  await page.locator('[data-set="muted"]').check()
  await page.getByRole('button', { name: 'Done' }).click()

  // Start Party Circuit -> all 12 games checked by default; uncheck 6 to run a 6-game circuit
  await page.getByRole('button', { name: 'Party Circuit' }).click()
  await expect(page.locator('[data-cgame]')).toHaveCount(12)
  for (const id of ['lava-circle', 'punch-lines', 'bug-smash', 'sky-juggle', 'pose-memory', 'jump-tug']) {
    await page.locator(`[data-cgame="${id}"]`).uncheck()
  }
  await page.getByRole('button', { name: /Continue/ }).click()
  await page.getByRole('button', { name: /Continue to Calibration|Skip to Arena/ }).click()
  await page.evaluate(() => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.autoCalibrate())

  // Play all 6 games in circuit order without reload (hands-free: How-to-Play -> Warm-Up Practice -> Play!)
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(900)
    if (i > 0) {
      await page.getByRole('button', { name: /Start Countdown Now/ }).click()
      await page.getByRole('button', { name: /Start Match|Skip Practice/ }).click()
    } else {
      await page.getByRole('button', { name: /Start Match|Skip Practice/ }).click()
    }
    await page.waitForFunction(
      () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().screen === 'play',
      undefined,
      { timeout: 8000 },
    )
    // Drive the real game loop to completion
    await page.evaluate(() => {
      const api = (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest
      api.fastStepMatch(130_000)
    })
    await expect(page.getByTestId('result-headline')).toBeVisible({ timeout: 5000 })
    await expect(page.getByTestId('circuit-standings')).toBeVisible()
    await page.getByRole('button', { name: /Next Game|View Circuit Champions/ }).click()
  }

  await expect(page.getByTestId('final-standings')).toBeVisible()
  await expect(page.locator('.circuit-table tbody tr')).toHaveCount(6)
  // Only the single initial page load — zero reloads across the entire 6-game circuit!
  expect(navigations).toBe(1)

  // End Session cleans up cleanly
  await page.getByRole('button', { name: 'End Session' }).click()
  await expect(page.locator('.game-card')).toHaveCount(12)
})

test('1-Player Solo mode + Avatar Brawl + animated intro before calibration + HAND UP TO START', async ({ page }) => {
  await page.goto('/?testmode=1')
  await page.getByRole('button', { name: '1 Player', exact: true }).click()
  await page.locator('[data-game="avatar-brawl"]').click()
  await page.getByRole('button', { name: /Continue/ }).click()
  // Intro plays BEFORE calibration
  await expect(page.getByRole('button', { name: 'Continue to Calibration' })).toBeVisible()
  await page.getByRole('button', { name: 'Continue to Calibration' }).click()
  await page.evaluate(() => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.autoCalibrate())
  await page.waitForTimeout(900)
  await page.getByRole('button', { name: /Start Match|Skip Practice/ }).click()
  await page.waitForFunction(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().screen === 'play',
    undefined,
    { timeout: 8000 },
  )
  await page.evaluate(() => {
    const api = (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest
    api.fastStepMatch(65_000)
  })
  await expect(page.getByTestId('result-headline')).toBeVisible({ timeout: 5000 })
})

test('absent camera error and slow tracking stability', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const err = new Error('No camera')
      err.name = 'NotFoundError'
      throw err
    }
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Enable Camera' }).click()
  await page.getByRole('button', { name: 'Enable Camera' }).click()
  await expect(page.getByRole('alert')).toContainText('No usable camera was found')

  // Switch to synthetic test mode with throttled slow tracking (200 ms = 5 Hz)
  await page.getByRole('button', { name: 'Dev: Synthetic Test Mode' }).click()
  await expect(page.getByTestId('test-mode-badge')).toBeVisible()
  await page.evaluate(() => {
    const api = (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest
    api.setThrottleMs(200)
    api.autoCalibrate()
  })
  await expect(page.getByRole('button', { name: /Start Match|Skip Practice/ })).toBeVisible()
})

test('simulator is hidden on / and active on /simulator for both 1P and 2P', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('simulator-studio')).toHaveCount(0)

  await page.goto('/simulator')
  await expect(page.getByTestId('simulator-studio')).toBeVisible()
  await expect(page.getByTestId('test-mode-badge')).toBeVisible()

  // Launch a 2P simulated match directly (How-to-Play animation -> Auto-Sim hand up -> 3-2-1 -> play)
  await page.getByRole('button', { name: /Enter Simulated Match/ }).click()
  await page.waitForFunction(
    () => (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState().screen === 'play',
    undefined,
    { timeout: 10000 },
  )

  // Switch to 1P and launch Avatar Brawl directly
  await page.getByRole('button', { name: '1P', exact: true }).click()
  await page.locator('[data-sim="game"]').selectOption('avatar-brawl')
  await page.getByRole('button', { name: /Enter Simulated Match/ }).click()
  await page.waitForFunction(
    () => {
      const s = (window as unknown as { __motionPartyTest: TestHook }).__motionPartyTest.getState()
      return s.screen === 'play' && s.selectedGame === 'avatar-brawl'
    },
    undefined,
    { timeout: 10000 },
  )
})

test('Online Lobby supports no-login nickname, Single Game/Circuit toggle, numeric-only room codes, and ?room invite links', async ({ page }) => {
  await page.goto('/?room=482915')
  await expect(page.getByRole('heading', { name: /Play Online/i })).toBeVisible()
  // Host can choose Single Game or Party Circuit before creating the room
  await expect(page.getByRole('button', { name: 'Create Single Game Room' })).toBeVisible()
  await page.getByRole('button', { name: 'Party Circuit', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Create Circuit Room' })).toBeVisible()
  // Numeric room code pre-filled from invite link
  const roomInput = page.locator('#mp-room-code')
  await expect(roomInput).toHaveValue('482915')
  // Typing letters strips non-digits
  await roomInput.fill('ab12cd')
  await expect(roomInput).toHaveValue('12')
  // Trying to join with <6 digits shows validation error without network calls
  await page.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('6-digit room number')
})

