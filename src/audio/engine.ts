import type { GameId } from '../core/types'

export type SfxName =
  | 'ready'
  | 'countdown'
  | 'go'
  | 'hit'
  | 'miss'
  | 'perfect'
  | 'good'
  | 'shield'
  | 'push'
  | 'charge'
  | 'point'
  | 'finish'
  | 'orb'
  | 'warn'
  | 'cal-bip'
  | 'cal-beep'

/**
 * Original procedural Web Audio synthesizer for Motion Party:
 * - Distinct SFX for every game event (PRD §5)
 * - Original locally synthesized percussion track for Rhythm Strike scheduled
 *   against AudioContext.currentTime (PRD §4 G3)
 * - Independent music and SFX volumes plus mute, zero network assets.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private musicGain: GainNode | null = null
  private sfxGain: GainNode | null = null
  private musicVol = 0.7
  private sfxVol = 0.85
  private muted = false

  // Rhythm percussion scheduler state
  private trackTimer: number | null = null
  private trackBpm = 100
  private trackStartCtxTime = 0
  private nextBeatIndex = 0
  private totalBeats = 100
  private trackPlaying = false

  // Per-game procedural BGM scheduler state
  private bgmTimer: number | null = null
  private bgmStep = 0
  private bgmPlaying = false
  private bgmGameId: GameId | null = null

  // SpeechSynthesis Chrome macOS reliability guard
  private speakTimer: number | null = null
  private lastUtterance: SpeechSynthesisUtterance | null = null
  private lang: 'en' | 'pt' = 'en'

  setLanguage(lang: 'en' | 'pt') {
    this.lang = lang
  }

  ensure(): boolean {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {})
      }
      return true
    }
    const Ctor =
      typeof window !== 'undefined'
        ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined
    if (!Ctor) return false
    try {
      this.ctx = new Ctor()
      this.musicGain = this.ctx.createGain()
      this.sfxGain = this.ctx.createGain()
      this.musicGain.connect(this.ctx.destination)
      this.sfxGain.connect(this.ctx.destination)
      this.applyVolumes()
      return true
    } catch {
      return false
    }
  }

  setVolumes(music: number, sfx: number, muted: boolean) {
    this.musicVol = Math.max(0, Math.min(1, music))
    this.sfxVol = Math.max(0, Math.min(1, sfx))
    this.muted = muted
    this.applyVolumes()
  }

  private applyVolumes() {
    if (!this.ctx || !this.musicGain || !this.sfxGain) return
    const now = this.ctx.currentTime
    this.musicGain.gain.setTargetAtTime(this.muted ? 0 : this.musicVol, now, 0.015)
    this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : this.sfxVol, now, 0.015)
  }

  playSfx(name: SfxName) {
    if (this.muted || this.sfxVol <= 0) return
    if (!this.ensure() || !this.ctx || !this.sfxGain) return
    const t = this.ctx.currentTime
    const out = this.sfxGain

    const tone = (freq: number, dur: number, type: OscillatorType, gain = 0.28, start = t, endFreq?: number) => {
      if (!this.ctx) return
      const osc = this.ctx.createOscillator()
      const g = this.ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, start)
      if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + dur)
      g.gain.setValueAtTime(0.001, start)
      g.gain.linearRampToValueAtTime(gain, start + 0.01)
      g.gain.exponentialRampToValueAtTime(0.0008, start + dur)
      osc.connect(g)
      g.connect(out)
      osc.start(start)
      osc.stop(start + dur + 0.02)
    }

    switch (name) {
      case 'ready':
        tone(523.25, 0.14, 'triangle', 0.22, t)
        tone(659.25, 0.18, 'triangle', 0.22, t + 0.09)
        break
      case 'countdown':
        tone(440, 0.12, 'sine', 0.26, t)
        break
      case 'go':
        tone(880, 0.24, 'triangle', 0.3, t)
        break
      case 'hit':
        tone(170, 0.22, 'sawtooth', 0.32, t, 55)
        break
      case 'miss':
        tone(220, 0.18, 'sawtooth', 0.2, t, 140)
        break
      case 'perfect':
        tone(660, 0.1, 'triangle', 0.26, t)
        tone(990, 0.16, 'triangle', 0.24, t + 0.06)
        break
      case 'good':
        tone(520, 0.12, 'triangle', 0.22, t)
        break
      case 'shield':
        tone(280, 0.2, 'sine', 0.28, t, 520)
        break
      case 'push':
        tone(190, 0.18, 'square', 0.24, t, 90)
        break
      case 'charge':
        tone(340, 0.18, 'triangle', 0.22, t, 680)
        break
      case 'orb':
        tone(784, 0.1, 'sine', 0.24, t)
        tone(1046.5, 0.18, 'sine', 0.24, t + 0.08)
        break
      case 'warn':
        tone(310, 0.09, 'square', 0.14, t)
        break
      case 'point':
        tone(523.25, 0.11, 'triangle', 0.24, t)
        tone(659.25, 0.11, 'triangle', 0.24, t + 0.09)
        tone(783.99, 0.2, 'triangle', 0.26, t + 0.18)
        break
      case 'finish':
        tone(523.25, 0.14, 'triangle', 0.24, t)
        tone(659.25, 0.14, 'triangle', 0.24, t + 0.12)
        tone(783.99, 0.14, 'triangle', 0.24, t + 0.24)
        tone(1046.5, 0.38, 'triangle', 0.28, t + 0.36)
        break
      case 'cal-bip':
        tone(780, 0.08, 'sine', 0.24, t)
        break
      case 'cal-beep':
        tone(1046.5, 0.32, 'triangle', 0.3, t)
        break
    }
  }

  /** Local on-device spoken prompt via Web Speech API (silent if muted or unsupported). */
  speak(text: string) {
    if (this.muted || this.sfxVol <= 0) return
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    try {
      const synth = window.speechSynthesis
      if (this.speakTimer !== null) {
        window.clearTimeout(this.speakTimer)
        this.speakTimer = null
      }
      const needsCancel = synth.speaking || synth.pending
      if (needsCancel) synth.cancel()
      if (synth.paused) synth.resume()

      const fire = () => {
        this.speakTimer = null
        try {
          if (synth.paused) synth.resume()
          const utt = new SpeechSynthesisUtterance(text)
          // Explicitly pick a local on-device voice matching the active language so Chrome never picks a cloud voice blocked by offline CSP
          const voices = synth.getVoices()
          const wantPt = this.lang === 'pt'
          const localVoice = wantPt
            ? (voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('pt-pt')) ??
              voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('pt-br')) ??
              voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('pt')))
            : (voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('en-us') && v.default) ??
              voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('en-us')) ??
              voices.find((v) => v.localService && v.lang.toLowerCase().startsWith('en')) ??
              voices.find((v) => v.localService && v.default))
          if (localVoice) {
            utt.voice = localVoice
            utt.lang = localVoice.lang
          } else if (wantPt) {
            utt.lang = 'pt-PT'
          }
          utt.rate = 1.06
          utt.volume = Math.max(0.15, Math.min(1, this.sfxVol))
          this.lastUtterance = utt
          utt.onend = () => {
            if (this.lastUtterance === utt) this.lastUtterance = null
          }
          synth.speak(utt)
        } catch {
          // ignore if speech synthesis unavailable
        }
      }

      // On Chrome macOS, calling speak() synchronously right after cancel() can silently drop the utterance.
      if (needsCancel) {
        this.speakTimer = window.setTimeout(fire, 50)
      } else {
        fire()
      }
    } catch {
      // ignore if speech synthesis unavailable
    }
  }

  stopSpeaking() {
    if (this.speakTimer !== null) {
      window.clearTimeout(this.speakTimer)
      this.speakTimer = null
    }
    this.lastUtterance = null
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    try {
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
  }

  /**
   * Start or resume the original percussion track anchored to matchTimeMs.
   * Schedules beats ahead on AudioContext.currentTime so timing stays rock-solid.
   */
  startPercussion(bpm: number, totalBeats: number, matchTimeMs: number) {
    this.stopMusic()
    if (!this.ensure() || !this.ctx) return
    this.trackBpm = bpm
    this.totalBeats = totalBeats
    this.trackStartCtxTime = this.ctx.currentTime - matchTimeMs / 1000
    const beatSec = 60 / bpm
    this.nextBeatIndex = Math.max(0, Math.floor(matchTimeMs / 1000 / beatSec))
    this.trackPlaying = true

    const schedule = () => {
      if (!this.trackPlaying || !this.ctx || !this.musicGain) return
      const lookahead = 0.22
      const bSec = 60 / this.trackBpm
      while (this.nextBeatIndex < this.totalBeats) {
        const beatTime = this.trackStartCtxTime + this.nextBeatIndex * bSec
        if (beatTime > this.ctx.currentTime + lookahead) break
        if (beatTime >= this.ctx.currentTime - 0.05) {
          this.schedulePercussionBeat(this.nextBeatIndex, Math.max(this.ctx.currentTime, beatTime), bSec)
        }
        this.nextBeatIndex += 1
      }
      if (this.nextBeatIndex >= this.totalBeats) {
        this.stopPercussion()
      }
    }
    schedule()
    this.trackTimer = window.setInterval(schedule, 60)
  }

  /** Current match time in ms according to the AudioContext clock (or null if stopped). */
  getPercussionMatchMs(): number | null {
    if (!this.trackPlaying || !this.ctx) return null
    return Math.max(0, (this.ctx.currentTime - this.trackStartCtxTime) * 1000)
  }

  stopPercussion() {
    this.trackPlaying = false
    if (this.trackTimer !== null) {
      clearInterval(this.trackTimer)
      this.trackTimer = null
    }
  }

  /**
   * Start a distinct original procedural Web Audio background music loop for
   * each game (routed through musicGain, respecting musicVolume & mute).
   */
  startGameMusic(gameId: GameId) {
    if (gameId === 'rhythm-strike') return // Rhythm Strike uses its beat-locked percussion track
    this.stopMusic()
    if (!this.ensure() || !this.ctx) return

    const themes: Record<
      Exclude<GameId, 'rhythm-strike'>,
      { bpm: number; bass: number[]; lead: number[]; wave: OscillatorType; kick: number[]; hat: boolean }
    > = {
      'pose-wall': { bpm: 118, bass: [130.8, 130.8, 155.6, 174.6], lead: [261.6, 311.1, 392, 523.3, 392, 311.1, 349.2, 392], wave: 'triangle', kick: [0, 4], hat: true },
      'laser-dodge': { bpm: 132, bass: [82.4, 82.4, 98, 110], lead: [329.6, 0, 392, 329.6, 493.9, 0, 440, 392], wave: 'sawtooth', kick: [0, 2, 4, 6], hat: true },
      'puppet-volley': { bpm: 122, bass: [196, 146.8, 164.8, 146.8], lead: [392, 493.9, 587.3, 493.9, 659.3, 587.3, 493.9, 440], wave: 'triangle', kick: [0, 4], hat: true },
      'avatar-brawl': { bpm: 140, bass: [110, 110, 130.8, 98], lead: [440, 493.9, 523.3, 659.3, 587.3, 523.3, 493.9, 392], wave: 'square', kick: [0, 2, 4, 6], hat: true },
      'lava-circle': { bpm: 134, bass: [82.4, 87.3, 82.4, 110], lead: [329.6, 349.2, 440, 349.2, 329.6, 293.7, 329.6, 0], wave: 'sawtooth', kick: [0, 2, 4, 5], hat: true },
      'punch-lines': { bpm: 128, bass: [130.8, 116.5, 130.8, 98], lead: [523.3, 0, 392, 466.2, 523.3, 0, 622.3, 523.3], wave: 'square', kick: [0, 4], hat: true },
      'bug-smash': { bpm: 126, bass: [130.8, 164.8, 196, 164.8], lead: [523.3, 659.3, 587.3, 523.3, 659.3, 784, 659.3, 523.3], wave: 'triangle', kick: [0, 4], hat: false },
      'sky-juggle': { bpm: 112, bass: [146.8, 185, 220, 185], lead: [587.3, 740, 880, 740, 659.3, 587.3, 493.9, 587.3], wave: 'sine', kick: [0, 4], hat: false },
      'pose-memory': { bpm: 104, bass: [110, 130.8, 146.8, 130.8], lead: [440, 0, 523.3, 0, 587.3, 523.3, 440, 0], wave: 'sine', kick: [0, 4], hat: false },
      'jump-tug': { bpm: 146, bass: [98, 98, 116.5, 130.8], lead: [392, 466.2, 523.3, 587.3, 523.3, 466.2, 392, 587.3], wave: 'square', kick: [0, 2, 4, 6], hat: true },
      'cyber-hoverboard': { bpm: 132, bass: [87.3, 110, 130.8, 146.8], lead: [523.3, 659.3, 784, 659.3, 587.3, 659.3, 523.3, 440], wave: 'sawtooth', kick: [0, 2, 4, 6], hat: true },
      'fruit-slice': { bpm: 138, bass: [146.8, 146.8, 174.6, 196], lead: [587.3, 659.3, 784, 880, 784, 659.3, 587.3, 523.3], wave: 'triangle', kick: [0, 2, 4, 6], hat: true },
      'goofy-dance': { bpm: 124, bass: [130.8, 164.8, 196, 220], lead: [523.3, 659.3, 784, 659.3, 880, 784, 659.3, 587.3], wave: 'triangle', kick: [0, 2, 4, 6], hat: true },
      'freeze-statue': { bpm: 136, bass: [110, 110, 130.8, 146.8], lead: [440, 0, 523.3, 587.3, 659.3, 0, 587.3, 523.3], wave: 'square', kick: [0, 2, 4, 6], hat: true },
    }

    const theme = themes[gameId]
    this.bgmGameId = gameId
    this.bgmStep = 0
    this.bgmPlaying = true
    const stepMs = (60_000 / theme.bpm) / 2 // eighth-note pulse

    const tick = () => {
      if (!this.bgmPlaying || !this.ctx || !this.musicGain) return
      const now = this.ctx.currentTime + 0.02
      const step = this.bgmStep % 8
      const out = this.musicGain

      // Bass on quarter-note beats
      if (step % 2 === 0) {
        const bf = theme.bass[(step / 2) % theme.bass.length]
        const osc = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        osc.type = 'triangle'
        osc.frequency.setValueAtTime(bf, now)
        g.gain.setValueAtTime(0.14, now)
        g.gain.exponentialRampToValueAtTime(0.001, now + (stepMs * 1.7) / 1000)
        osc.connect(g)
        g.connect(out)
        osc.start(now)
        osc.stop(now + (stepMs * 1.8) / 1000)
      }

      // Lead motif
      const lf = theme.lead[step]
      if (lf > 0) {
        const osc = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        osc.type = theme.wave
        osc.frequency.setValueAtTime(lf, now)
        const vol = theme.wave === 'sawtooth' || theme.wave === 'square' ? 0.055 : 0.1
        g.gain.setValueAtTime(vol, now)
        g.gain.exponentialRampToValueAtTime(0.001, now + (stepMs * 0.9) / 1000)
        osc.connect(g)
        g.connect(out)
        osc.start(now)
        osc.stop(now + stepMs / 1000)
      }

      // Kick drum
      if (theme.kick.includes(step)) {
        const osc = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(125, now)
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.1)
        g.gain.setValueAtTime(0.24, now)
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.12)
        osc.connect(g)
        g.connect(out)
        osc.start(now)
        osc.stop(now + 0.13)
      }

      // Crisp hi-hat
      if (theme.hat) {
        const len = Math.floor(this.ctx.sampleRate * 0.025)
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate)
        const d = buf.getChannelData(0)
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.008))
        const src = this.ctx.createBufferSource()
        src.buffer = buf
        const hp = this.ctx.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.setValueAtTime(7000, now)
        const g = this.ctx.createGain()
        g.gain.setValueAtTime(step % 2 === 0 ? 0.06 : 0.035, now)
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.025)
        src.connect(hp)
        hp.connect(g)
        g.connect(out)
        src.start(now)
      }

      this.bgmStep += 1
    }

    tick()
    this.bgmTimer = window.setInterval(tick, stepMs)
  }

  stopGameMusic() {
    this.bgmPlaying = false
    this.bgmGameId = null
    if (this.bgmTimer !== null) {
      clearInterval(this.bgmTimer)
      this.bgmTimer = null
    }
  }

  stopMusic() {
    this.stopPercussion()
    this.stopGameMusic()
  }

  get activeBgmGameId(): GameId | null {
    return this.bgmGameId
  }

  private schedulePercussionBeat(beat: number, time: number, beatSec: number) {
    if (!this.ctx || !this.musicGain) return
    const ctx = this.ctx
    const out = this.musicGain
    const inBar = beat % 4
    const isCountIn = beat < 4

    // Count-in: crisp woodblock clicks
    if (isCountIn) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(inBar === 0 ? 1000 : 750, time)
      g.gain.setValueAtTime(0.32, time)
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.08)
      osc.connect(g)
      g.connect(out)
      osc.start(time)
      osc.stop(time + 0.09)
      return
    }

    // Kick on beats 0 and 2
    if (inBar === 0 || inBar === 2) {
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(140, time)
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.12)
      g.gain.setValueAtTime(0.42, time)
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.16)
      osc.connect(g)
      g.connect(out)
      osc.start(time)
      osc.stop(time + 0.18)
    }

    // Snare/clap on beats 1 and 3
    if (inBar === 1 || inBar === 3) {
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.11), ctx.sampleRate)
      const data = buf.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.035))
      const src = ctx.createBufferSource()
      src.buffer = buf
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(1600, time)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.28, time)
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.11)
      src.connect(filter)
      filter.connect(g)
      g.connect(out)
      src.start(time)
    }

    // Hi-hat on every eighth note
    for (const sub of [0, 0.5]) {
      const t = time + sub * beatSec
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.035), ctx.sampleRate)
      const data = buf.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.01))
      const src = ctx.createBufferSource()
      src.buffer = buf
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.setValueAtTime(6500, t)
      const g = ctx.createGain()
      g.gain.setValueAtTime(sub === 0 ? 0.12 : 0.07, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.035)
      src.connect(hp)
      hp.connect(g)
      g.connect(out)
      src.start(t)
    }

    // Melodic bass pulse on bar downbeat
    if (inBar === 0) {
      const bar = Math.floor((beat - 4) / 4) % 4
      const notes = [110, 130.81, 146.83, 130.81] // A2 C3 D3 C3
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(notes[bar], time)
      g.gain.setValueAtTime(0.18, time)
      g.gain.exponentialRampToValueAtTime(0.001, time + beatSec * 0.9)
      osc.connect(g)
      g.connect(out)
      osc.start(time)
      osc.stop(time + beatSec)
    }
  }

  dispose() {
    this.stopMusic()
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
      this.ctx = null
      this.musicGain = null
      this.sfxGain = null
    }
  }
}
