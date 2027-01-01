import type { CalPrompt, SpotLockIssue } from './calibration'
import { GAMES, UI, type GameMeta } from './strings'
import type { Difficulty, GameId } from './types'

export type Language = 'en' | 'pt'

let currentLang: Language = 'en'

export function getLanguage(): Language {
  return currentLang
}

export function setLanguage(lang: Language) {
  currentLang = lang === 'pt' ? 'pt' : 'en'
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLang
  }
}

const PT_GAMES: Record<GameId, Partial<GameMeta>> = {
  'pose-wall': {
    title: 'Parede de Poses',
    action: 'Encaixa na silhueta',
    finish: 'Oito paredes ou nocaute',
    intensity: 'Moderate',
    instruction: 'Encaixa na silhueta e fica parado quando a parede chegar.',
    lowImpactNote: 'Substitui afundos por alcances de pé e cotovelos dobrados.',
    practicePrompt: 'Faz a pose da estrela e segura um instante.',
  },
  'laser-dodge': {
    title: 'Desvia dos Lasers',
    action: 'Baixa, desvia ou salta',
    finish: 'Três toques ou 60 segundos',
    intensity: 'High',
    instruction: 'Evita os lasers vermelhos. Toca nos dourados para contra-atacar.',
    lowImpactNote: 'Substitui saltos por passos laterais.',
    practicePrompt: 'Baixa-te sob o laser de treino ou desvia para o lado.',
  },
  'rhythm-strike': {
    title: 'Golpe no Ritmo',
    action: 'Acerta na batida',
    finish: 'Fim da música',
    intensity: 'High',
    instruction: 'Acerta cada anel quando fechar. Baixa-te nas barras.',
    lowImpactNote: 'Substitui pontapés por alvos de mão.',
    practicePrompt: 'Dá um soco no anel de treino quando fechar.',
  },
  'puppet-volley': {
    title: 'Vólei Virtual',
    action: 'Devolve a bola virtual',
    finish: 'Primeiro a cinco',
    intensity: 'Moderate',
    instruction: 'Mantém a bola no ar e passa-a por cima da rede. Primeiro a 5 vence.',
    lowImpactNote: 'Lançamentos ao alcance de pé com círculos maiores.',
    practicePrompt: 'Dá um toque na bola de treino com a mão.',
  },
  'avatar-brawl': {
    title: 'Duelo de Avatares',
    action: 'Soca, chuta e bloqueia',
    finish: 'K.O. ou 60 segundos',
    intensity: 'High',
    instruction: 'Ataca para avançar! Dá socos, pontapés ou levanta as mãos para bloquear.',
    lowImpactNote: 'Substitui pontapés por golpes aéreos com as mãos.',
    practicePrompt: 'Dá um soco rápido ou levanta as duas mãos para bloquear.',
  },
  'lava-circle': {
    title: 'Círculo de Lava',
    action: 'Salta para fora da lava',
    finish: 'Primeiro a 5 pontos',
    intensity: 'High',
    instruction: 'Sai rapidamente do círculo de lava! O primeiro a escapar ganha ponto.',
    lowImpactNote: 'Passos laterais substituem saltos.',
    practicePrompt: 'Dá um passo rápido para fora do círculo.',
  },
  'punch-lines': {
    title: 'Linhas de Soco',
    action: 'Desvia das linhas rápidas',
    finish: 'Menos toques em 45 s',
    intensity: 'High',
    instruction: 'Desvia, baixa ou salta das linhas que vêm da esquerda e da direita.',
    lowImpactNote: 'Substitui saltos por desvios laterais.',
    practicePrompt: 'Baixa-te ou desvia para o lado.',
  },
  'bug-smash': {
    title: 'Esmaga Insetos',
    action: 'Apanha insetos, evita borboletas',
    finish: 'Mais pontos em 45 s',
    intensity: 'Moderate',
    instruction: 'Esmaga o máximo de insetos em cada onda — evita as borboletas!',
    lowImpactNote: 'Mantém os insetos na zona superior confortável.',
    practicePrompt: 'Toca num inseto de treino com a mão.',
  },
  'sky-juggle': {
    title: 'Malabarismo Aéreo',
    action: 'Mantém as bolas no ar',
    finish: 'Mais bolas no ar aos 45 s',
    intensity: 'Moderate',
    instruction: 'Toca nas bolas com mãos, joelhos ou pés para não caírem!',
    lowImpactNote: 'Mantém as bolas ao alcance das mãos.',
    practicePrompt: 'Levanta uma mão para manter a bola no ar.',
  },
  'pose-memory': {
    title: 'Memória de Poses',
    action: 'Memoriza 6 poses e repete',
    finish: '3 rondas crescentes',
    intensity: 'Light',
    instruction: 'Estuda o cartão de 6 poses antes de virar e faz todas as que lembrares!',
    lowImpactNote: 'Usa apenas poses de pé com braços e tronco.',
    practicePrompt: 'Levanta os dois braços em V ou estrela.',
  },
  'jump-tug': {
    title: 'Cabo de Saltos',
    action: 'Salta para puxar a bandeira',
    finish: 'Bandeira no lado adversário',
    intensity: 'High',
    instruction: 'Salta rapidamente para empurrar a bandeira para o campo adversário!',
    lowImpactNote: 'Movimentos rápidos de braços acima da cabeça substituem saltos.',
    practicePrompt: 'Dá um salto rápido (ou ergue os braços em Baixo Impacto).',
  },
  'cyber-hoverboard': {
    title: 'Hoverboard Cyber',
    action: 'Pés fixos — inclina à esquerda/direita e salta no lugar!',
    finish: '60 s ou 3 corações',
    intensity: 'Moderate',
    instruction: 'Fica no mesmo sítio! Inclina o tronco para a esquerda ou direita para mudar de faixa, salta barreiras largas, baixa-te nos portões e apanha rampas!',
    lowImpactNote: 'Levanta as duas mãos para saltar barreiras.',
    practicePrompt: 'Fica no lugar e inclina o tronco para a esquerda ou direita.',
  },
  'fruit-slice': {
    title: 'Fatia Fruta',
    action: 'Corta as frutas voadoras com as mãos e evita as bombas!',
    finish: '45 s de cortes',
    intensity: 'Moderate',
    instruction: 'Passa as mãos depressa como lâminas neon para cortar as frutas ao meio e fazer combos, mas nunca toques nas bombas!',
    lowImpactNote: 'Movimentos suaves com as mãos cortam as frutas facilmente.',
    practicePrompt: 'Passa uma mão rapidamente pelo ecrã.',
  },
  'goofy-dance': {
    title: 'Dança Maluca',
    action: 'Vê a dança, memoriza e mantém a Barra de Ritmo lá em cima!',
    finish: '60 s de memória',
    intensity: 'Moderate',
    instruction: 'Vê a sequência maluca de dança e repete os passos de memória ao teu ritmo! A Barra de Ritmo sobe quando acertas e desce se hesitares.',
    lowImpactNote: 'Substitui agachamentos por passos divertidos de braços.',
    practicePrompt: 'Faz uma pose maluca de dança com os braços!',
  },
  'freeze-statue': {
    title: 'Estátua Congelada',
    action: 'Corre no Sinal Verde — congela como estátua no Vermelho!',
    finish: 'Primeiro a 100% ou 60 s',
    intensity: 'High',
    instruction: 'Corre no lugar e mexe os braços no Sinal Verde para avançar até à meta. Quando o Olho abrir a Vermelho, congela imóvel ou és empurrado para trás!',
    lowImpactNote: 'Mexe apenas os braços no Sinal Verde — sem saltar nem correr.',
    practicePrompt: 'Mexe os braços depressa e depois congela!',
  },
}

export function getGameMeta(id: GameId): GameMeta {
  const base = GAMES[id]
  if (currentLang === 'en') return base
  return { ...base, ...PT_GAMES[id] }
}

export function getUiStrings() {
  if (currentLang === 'en') return UI
  return {
    appName: 'MOVAFETTI',
    tagline: 'Move mais. Diverte-te mais.',
    subtitle: 'Jogos de festa com câmara para ti e os teus amigos.',
    privacyNotice:
      'O vídeo da câmara e o rastreio de pose correm localmente no teu navegador. Nenhum vídeo ou dado pessoal é gravado ou enviado.',
    safetyNotice:
      'Deixa espaço entre os jogadores, limpa obstáculos no chão e verifica o teto. Ativa Baixo Impacto a qualquer momento.',
    returnToSide: 'Volta para o teu lado',
    extraPerson: 'Pessoa extra na área de jogo — por favor afasta-te',
    idleCameraWarning: 'A câmara vai desligar em 10 segundos por inatividade.',
    portraitHint: 'Roda o dispositivo para horizontal para melhor vista de dois jogadores.',
  } as const
}

const DICT: Record<string, { en: string; pt: string }> = {
  // Home & Navigation
  quickPlay: { en: 'Quick Play', pt: 'Jogo Rápido' },
  partyCircuit: { en: 'Party Circuit', pt: 'Circuito de Festa' },
  tournament: { en: 'Tournament', pt: 'Torneio' },
  onlineRoom: { en: 'Online Room', pt: 'Sala Online' },
  howToPlay: { en: 'How to Play', pt: 'Como Jogar' },
  settings: { en: 'Settings', pt: 'Definições' },
  back: { en: 'Back', pt: 'Voltar' },
  done: { en: 'Done', pt: 'Concluir' },
  continue: { en: 'Continue', pt: 'Continuar' },
  home: { en: 'Home', pt: 'Início' },
  players1: { en: '1 Player', pt: '1 Jogador' },
  players2: { en: '2 Players', pt: '2 Jogadores' },
  pureSolo: { en: 'Pure Solo (High Score)', pt: 'Solo Puro (Recorde)' },
  vsComputer: { en: 'Vs Computer', pt: 'Contra o Computador' },
  watchDemo: { en: 'Watch Demo', pt: 'Ver Demo' },
  soundOn: { en: '🔊 Sound', pt: '🔊 Som' },
  soundMuted: { en: '🔇 Muted', pt: '🔇 Sem Som' },
  cameraOn: { en: 'Camera on', pt: 'Câmara ativa' },
  stopCamera: { en: 'Stop camera', pt: 'Parar câmara' },

  // Camera Setup & Profiles
  cameraSetup: { en: 'Camera Setup', pt: 'Configurar Câmara' },
  privacyShort: {
    en: '100% private on your device — no video is ever recorded or sent.',
    pt: '100% privado no teu dispositivo — nenhum vídeo é gravado ou enviado.',
  },
  chooseYourSpace: { en: 'Choose your space', pt: 'Escolhe o teu espaço' },
  cameraProfileLabel: { en: 'Camera Profile', pt: 'Perfil de Câmara' },
  enableCamera: { en: 'Enable Camera', pt: 'Ativar Câmara' },
  retryCamera: { en: 'Retry Camera', pt: 'Tentar Câmara Novamente' },
  gettingCameraReady: { en: 'Getting camera ready…', pt: 'A preparar câmara…' },
  startCalibration: { en: 'Start Calibration', pt: 'Iniciar Calibração' },
  profileSmallRoom: { en: 'Small Room', pt: 'Espaço Pequeno' },
  profileSmallRoomDesc: {
    en: 'Close to screen (1–2 m) · Works even if legs are cut off',
    pt: 'Perto do ecrã (1–2 m) · Funciona mesmo sem ver os pés',
  },
  profileSmallRoomBadge: { en: 'Recommended', pt: 'Recomendado' },
  profileFullRoom: { en: 'Full Room', pt: 'Espaço Amplo' },
  profileFullRoomDesc: {
    en: 'Plenty of space (2–3 m) · Full head-to-toe tracking',
    pt: 'Bastante espaço (2–3 m) · Corpo inteiro da cabeça aos pés',
  },
  profileFullRoomBadge: { en: 'Wide Space', pt: 'Espaço Largo' },
  profileFastDevice: { en: 'Older / Slower Device', pt: 'Dispositivo Mais Lento' },
  profileFastDeviceDesc: {
    en: 'Lighter mode for phones or older laptops',
    pt: 'Modo mais leve para telemóveis ou portáteis antigos',
  },
  profileFastDeviceBadge: { en: 'Fastest', pt: 'Mais Rápido' },
  activeBadge: { en: 'ACTIVE', pt: 'ATIVO' },

  // Settings & Toggles
  warmUpPractice: {
    en: 'Warm-Up Practice (try move, then raise hands to start)',
    pt: 'Treino Rápido (pratica o movimento e levanta as mãos para começar)',
  },
  warmUpPracticeShort: { en: 'Warm-Up Practice before each game', pt: 'Treino Rápido antes de cada jogo' },
  lowImpact: { en: 'Low Impact (no jumps or kicks)', pt: 'Baixo Impacto (sem saltos nem pontapés)' },
  tallView: { en: 'Tall View (4:3 · extra headroom)', pt: 'Vista Alta (4:3 · mais altura)' },
  reducedMotion: { en: 'Reduced Motion', pt: 'Movimento Reduzido' },
  highContrast: { en: 'High Contrast', pt: 'Alto Contraste' },
  muteAll: { en: 'Mute All Audio', pt: 'Silenciar Todo o Áudio' },
  musicVolume: { en: 'Music Volume', pt: 'Volume da Música' },
  effectsVolume: { en: 'Effects Volume', pt: 'Volume dos Efeitos' },
  languageLabel: { en: 'Language', pt: 'Idioma' },
  resetSettings: { en: 'Reset Settings', pt: 'Repor Definições' },
  difficulty: { en: 'Difficulty', pt: 'Dificuldade' },
  easy: { en: 'Easy', pt: 'Fácil' },
  standard: { en: 'Standard', pt: 'Normal' },
  expert: { en: 'Expert', pt: 'Avançado' },

  // Calibration & Step 0
  step0Title: { en: 'STEP 0 · CHOOSE YOUR SPOTS', pt: 'PASSO 0 · ESCOLHE O TEU LUGAR' },
  step0BottomHint: {
    en: 'Step 0: Find your center & safe spacing, then raise a hand to lock your spots.',
    pt: 'Passo 0: Encontra o centro e espaço seguro, depois levanta a mão para confirmar.',
  },
  confirmSpotsNow: { en: 'Confirm Spots Now', pt: 'Confirmar Lugares Agora' },
  startNextCal: { en: 'Start {name} Now', pt: 'Iniciar {name} Agora' },
  reset: { en: 'Reset', pt: 'Reiniciar' },
  recalibrate: { en: 'Recalibrate', pt: 'Recalibrar' },
  examplePose: { en: 'EXAMPLE POSE', pt: 'POSE DE EXEMPLO' },
  calStep1: { en: '1. STAND RELAXED', pt: '1. FICA RELAXADO' },
  calStep2Wide: { en: '2. ARMS WIDE', pt: '2. BRAÇOS ABERTOS' },
  calStep2Bent: { en: '2. BENT ELBOWS', pt: '2. COTOVELOS DOBRADOS' },
  calStep3: { en: '3. HANDS UP!', pt: '3. MÃOS AO ALTO!' },
  calibratingName: { en: 'CALIBRATING {name}', pt: 'A CALIBRAR {name}' },
  raiseHandNext: {
    en: 'Raise one hand above shoulder to calibrate next',
    pt: 'Levanta uma mão acima do ombro para calibrar',
  },
  safeSpacing: { en: '✓ SAFE SPACING', pt: '✓ ESPAÇO SEGURO' },
  stepApart: { en: '◀  STEP APART  ▶', pt: '◀  AFASTAM-SE  ▶' },
  shiftLeftCanvas: { en: '◀ SHIFT LEFT', pt: '◀ PARA A ESQUERDA' },
  shiftRightCanvas: { en: 'SHIFT RIGHT ▶', pt: 'PARA A DIREITA ▶' },
  raiseHandConfirmSolo: { en: '✋ RAISE HAND TO CONFIRM', pt: '✋ LEVANTA A MÃO PARA CONFIRMAR' },
  raiseHandConfirm2p: { en: '✋ BOTH RAISE A HAND TO CONFIRM', pt: '✋ AMBOS LEVANTEM A MÃO' },
  p1Spot: { en: 'P1 SPOT', pt: 'LUGAR J1' },
  p2Spot: { en: 'P2 SPOT', pt: 'LUGAR J2' },

  // Practice, Ready, Intro, Pause, Result
  startMatch: { en: 'Start Match', pt: 'Iniciar Jogo' },
  startMatchNow: { en: 'Start Match Now', pt: 'Começar Jogo Agora' },
  skipPractice: { en: 'Skip Practice', pt: 'Saltar Treino' },
  practiceBtn: { en: 'Practice', pt: 'Praticar' },
  startCountdownNow: { en: 'Start Countdown Now', pt: 'Iniciar Contagem Agora' },
  warmUpBanner: { en: 'WARM-UP PRACTICE', pt: 'TREINO RÁPIDO' },
  doneRaiseHand: { en: 'Done ✓ — Raise hand when ready!', pt: 'Feito ✓ — Levanta a mão quando pronto!' },
  handUpToStart: { en: 'HAND UP TO START!', pt: 'MÃO AO ALTO PARA COMEÇAR!' },
  bothHandsUpToStart: { en: 'BOTH HANDS UP TO START!', pt: 'AMBOS MÃO AO ALTO!' },
  rematch: { en: 'Rematch', pt: 'Desforra' },
  nextGame: { en: 'Next Game', pt: 'Próximo Jogo' },
  viewCircuitChampions: { en: 'View Circuit Champions', pt: 'Ver Campeões do Circuito' },
  changeGame: { en: 'Change Game', pt: 'Mudar de Jogo' },
  endSession: { en: 'End Session', pt: 'Terminar Sessão' },
  playCircuitAgain: { en: 'Play Circuit Again', pt: 'Jogar Circuito Novamente' },
  handsFreeContinue: {
    en: '✋ Hands-free: raise a hand to continue now',
    pt: '✋ Sem mãos no PC: levanta a mão para avançar já',
  },
  handsFreePlayAgain: {
    en: '✋ Raise a hand to play another circuit hands-free',
    pt: '✋ Levanta a mão para jogar outro circuito',
  },
  resume: { en: 'Resume', pt: 'Retomar' },
  restart: { en: 'Restart', pt: 'Recomeçar' },
  leave: { en: 'Leave', pt: 'Sair' },

  // Circuit & Tournament Config
  selectAll: { en: 'Select All', pt: 'Selecionar Todos' },
  clear: { en: 'Clear', pt: 'Limpar' },
  shuffleGames: { en: 'Shuffle game order', pt: 'Baralhar ordem dos jogos' },
  randomGamesPerMatch: { en: 'Random Games per Match (Odd):', pt: 'Jogos Aleatórios por Partida (Ímpar):' },
  oddOnlyHint: { en: 'odd only · always decides a winner', pt: 'apenas ímpar · garante sempre vencedor' },
  timePerGame: { en: 'Time per Game:', pt: 'Tempo por Jogo:' },
  eligibleGamePool: { en: 'Eligible Game Pool', pt: 'Jogos Disponíveis no Sorteio' },
  generateBracket: { en: 'Generate Bracket & Start Tournament', pt: 'Gerar Chave e Iniciar Torneio' },
  addPlayer: { en: 'Add Player', pt: 'Adicionar Jogador' },
  fillSample4: { en: 'Fill 4 Sample Players', pt: 'Preencher 4 Jogadores' },
  playerPlaceholder: { en: 'Enter player name…', pt: 'Nome do jogador…' },

  // Voice cues (spoken via SpeechSynthesis)
  voiceSpotLockSolo: {
    en: 'Step into the center circle, then raise your hand to lock your spot.',
    pt: 'Coloca-te no círculo central e levanta a mão para confirmar o teu lugar.',
  },
  voiceSpotLock2p: {
    en: 'Both players, step onto your spots with space between you, then raise your hands to confirm.',
    pt: 'Ambos os jogadores, coloquem-se nos vossos lugares com espaço entre vocês e levantem a mão para confirmar.',
  },
  voiceSpotOkSolo: { en: 'Great spot! Raise your hand to confirm.', pt: 'Ótimo lugar! Levanta a mão para confirmar.' },
  voiceSpotOk2p: { en: 'Great spacing! Both raise a hand to confirm.', pt: 'Ótimo espaço! Ambos levantem a mão para confirmar.' },
  voiceTooClose: { en: 'Too close! Step apart so your arms do not bump.', pt: 'Demasiado perto! Afastem-se para não baterem com os braços.' },
  voiceShiftLeft: { en: 'Shift slightly left.', pt: 'Desloca-te um pouco para a esquerda.' },
  voiceShiftRight: { en: 'Shift slightly right.', pt: 'Desloca-te um pouco para a direita.' },
  voiceStepBack: { en: 'Step back slightly.', pt: 'Dá um passo atrás.' },
  voiceSpotsLocked: { en: 'Spots locked! {name}, stand relaxed to calibrate.', pt: 'Lugares confirmados! {name}, fica relaxado para calibrar.' },
  voiceHoldStill: { en: 'Hold still', pt: 'Fica quieto' },
  voiceArmsWide: { en: 'Arms wide', pt: 'Braços abertos' },
  voiceBendElbows: { en: 'Bend elbows slightly', pt: 'Dobra ligeiramente os cotovelos' },
  voiceHandsOverhead: { en: 'Hands overhead', pt: 'Mãos ao alto' },
  voiceNextPlayerCal: {
    en: '{prev} ready! {next}, raise your hand to calibrate.',
    pt: '{prev} pronto! {next}, levanta a mão para calibrar.',
  },
  voiceStandRelaxed: { en: '{name}, stand relaxed.', pt: '{name}, fica relaxado.' },
  voiceCalComplete: { en: 'Calibration complete! Hand up to start.', pt: 'Calibração concluída! Mão ao alto para começar.' },
  voiceCalCompletePrefix: { en: 'Calibration complete! ', pt: 'Calibração concluída! ' },
  voicePracticeStart: {
    en: 'Practice {game}! {prompt} When you are ready, {hand} to start the match!',
    pt: 'Treino de {game}! {prompt} Quando estiveres pronto, {hand} para começar o jogo!',
  },
  voicePracticeDoneSolo: {
    en: 'Nice! Raise your hand whenever you are ready to start!',
    pt: 'Muito bem! Levanta a mão quando quiseres começar!',
  },
  voicePracticeDone2p: {
    en: 'Nice! Both players raise a hand when you are ready to start!',
    pt: 'Muito bem! Ambos levantem a mão quando estiverem prontos!',
  },
  voiceHandSolo: { en: 'raise your hand', pt: 'levanta a mão' },
  voiceHand2p: { en: 'both players raise a hand', pt: 'ambos levantem a mão' },
  voiceCircuitGame: {
    en: '{prefix}Game {num} of {total}: {game}. {action}. {hand} to start!',
    pt: '{prefix}Jogo {num} de {total}: {game}. {action}. {hand} para começar!',
  },
  voicePausedLane: { en: 'Paused. Return to your side to resume.', pt: 'Em pausa. Volta para o teu lado para retomar.' },
  voicePausedGap: { en: 'Paused. Step back into view to resume.', pt: 'Em pausa. Volta para a câmara para retomar.' },
  voiceCircuitNext: {
    en: '{win} Next up: {next} in 5 seconds, or raise a hand now!',
    pt: '{win} Próximo jogo: {next} em 5 segundos, ou levanta a mão já!',
  },
  voiceCircuitChampsSoon: {
    en: '{win} Showing Circuit Champions in 5 seconds, or raise a hand now!',
    pt: '{win} Campeões do Circuito em 5 segundos, ou levanta a mão já!',
  },
  voiceCircuitDone: {
    en: '{title} Final score {p1} {s1} to {s2} {p2}. Raise your hand to play another circuit!',
    pt: '{title} Pontuação final {p1} {s1} contra {s2} {p2}. Levanta a mão para jogar outro circuito!',
  },
}

export function t(key: keyof typeof DICT, params?: Record<string, string | number>): string {
  const entry = DICT[key]
  let str = entry ? entry[currentLang] : String(key)
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      str = str.replaceAll(`{${k}}`, String(v))
    }
  }
  return str
}

export function getDifficultyLabel(d: Difficulty): string {
  return t(d)
}

export function getPromptText(p: Exclude<CalPrompt, null>): string {
  const en: Record<Exclude<CalPrompt, null>, string> = {
    'step-in': 'Step into your lane',
    'step-back': 'Step back so head & ankles are visible',
    'move-left': 'Move left',
    'move-right': 'Move right',
    'improve-lighting': 'Improve lighting',
    'bend-elbows': 'Bend elbows slightly (reduced range)',
    relax: 'Stand relaxed (1.5 s)',
    'arms-wide': 'Spread arms wide (1 s)',
    'hands-up': 'Raise both hands overhead (1 s)',
  }
  const pt: Record<Exclude<CalPrompt, null>, string> = {
    'step-in': 'Entra na tua zona',
    'step-back': 'Dá um passo atrás para caberes no ecrã',
    'move-left': 'Move-te para a esquerda',
    'move-right': 'Move-te para a direita',
    'improve-lighting': 'Melhora a iluminação',
    'bend-elbows': 'Dobra ligeiramente os cotovelos',
    relax: 'Fica relaxado (1,5 s)',
    'arms-wide': 'Abre bem os braços (1 s)',
    'hands-up': 'Levanta as duas mãos ao alto (1 s)',
  }
  return currentLang === 'pt' ? pt[p] : en[p]
}

export function getSpotLockMessage(issue: SpotLockIssue, solo: boolean): string {
  if (currentLang === 'en') {
    if (!issue) return solo ? 'Great spot! Raise your hand to confirm' : 'Great spacing! Both raise a hand to lock spots'
    if (issue === 'need-players') return solo ? 'Step into the center circle' : 'Both players step onto your left & right spots'
    if (issue === 'too-close') return 'Too close! Step apart so arms do not bump'
    if (issue === 'shift-left') return solo ? 'Move slightly left toward center' : 'Both players shift slightly left'
    if (issue === 'shift-right') return solo ? 'Move slightly right toward center' : 'Both players shift slightly right'
    return 'Step back slightly for headroom'
  }
  if (!issue) return solo ? 'Ótimo lugar! Levanta a mão para confirmar' : 'Ótimo espaço! Ambos levantem a mão'
  if (issue === 'need-players') return solo ? 'Entra no círculo central' : 'Ambos os jogadores coloquem-se nos seus lugares'
  if (issue === 'too-close') return 'Demasiado perto! Afastem-se um do outro'
  if (issue === 'shift-left') return solo ? 'Desloca-te um pouco para a esquerda' : 'Ambos desloquem-se para a esquerda'
  if (issue === 'shift-right') return solo ? 'Desloca-te um pouco para a direita' : 'Ambos desloquem-se para a direita'
  return 'Dá um passo atrás para caberes bem'
}

/** Crisp 1–2 sentence spoken How-to-Play voice explanation for all 12 games (EN + PT). */
export function getHowToPlayVoice(id: GameId): string {
  const en: Record<GameId, string> = {
    'pose-wall': 'Pose Wall! Match each incoming silhouette like Star, Overhead V, or Squat, and hold still until the wall passes!',
    'laser-dodge': 'Laser Dodge! Duck under high red beams, jump or step past low ones, and touch gold beams to counterattack!',
    'rhythm-strike': 'Rhythm Strike! Punch and kick each target ring right on the beat, clap on double rings, and duck under bars!',
    'puppet-volley': 'Puppet Volley! Bounce the balls over the net using your hands, knees, or feet — watch out as more balls join the rally!',
    'avatar-brawl': 'Avatar Brawl! Throw punches and kicks to charge forward and deal damage, or raise both hands to block incoming hits!',
    'lava-circle': 'Lava Circle! When the glowing lava ring appears beneath you, jump or step outside it first to score a point!',
    'punch-lines': 'Punch Lines! Jump, crouch, or step sideways to dodge the fast lines shooting from left and right — fewest hits wins!',
    'bug-smash': 'Bug Smash! Smash as many bugs as you can in every wave with your hands, knees, or feet, but avoid the butterflies!',
    'sky-juggle': 'Sky Juggle! Keep as many falling balls in the air as possible using your hands, knees, or feet until time runs out!',
    'pose-memory': 'Pose Memory! Study the six poses on the card before it flips, then strike every pose you remember to score!',
    'jump-tug': 'Jump Tug! Jump rapidly to push the top rope flag into your opponent’s side before the timer hits zero!',
    'cyber-hoverboard': 'Cyber Hoverboard! Stay in one spot — lean your body left or right to steer lanes, jump full-track hurdles, duck under gates, and launch off golden ramps!',
    'fruit-slice': 'Fruit Slice! Swipe both hands fast like neon katanas to slice flying fruit in half and chain combos, but watch out for bombs!',
    'goofy-dance': 'Groove Goof! Watch the goofy dance combo, then copy every move from memory at your own pace to keep your Groove Bar growing!',
    'freeze-statue': 'Freeze Statue! Run in place and pump your arms on Green Light to race to the finish, then freeze completely still when the Guard Eye snaps Red!',
  }
  const pt: Record<GameId, string> = {
    'pose-wall': 'Parede de Poses! Encaixa o corpo em cada silhueta, como Estrela, V ao Alto ou Agachamento, e fica imóvel até a parede passar!',
    'laser-dodge': 'Desvia dos Lasers! Baixa-te nos lasers vermelhos altos, salta ou desvia dos baixos, e toca nos dourados para contra-atacar!',
    'rhythm-strike': 'Golpe no Ritmo! Dá socos e pontapés nos anéis no tempo certo da batida, bate palmas nos anéis duplos e baixa-te nas barras!',
    'puppet-volley': 'Vólei Virtual! Devolve as bolas por cima da rede com as mãos, joelhos ou pés — atenção que vão entrando mais bolas!',
    'avatar-brawl': 'Duelo de Avatares! Dá socos e pontapés para avançar e atacar, ou levanta as duas mãos para bloquear os golpes!',
    'lava-circle': 'Círculo de Lava! Quando o círculo de lava aparecer debaixo de ti, salta ou sai dele primeiro para ganhar ponto!',
    'punch-lines': 'Linhas de Soco! Salta, baixa-te ou desvia para o lado para escapar das linhas rápidas — quem levar menos toques vence!',
    'bug-smash': 'Esmaga Insetos! Esmaga o máximo de insetos em cada onda com mãos, joelhos ou pés, mas não toques nas borboletas!',
    'sky-juggle': 'Malabarismo Aéreo! Mantém o máximo de bolas no ar usando mãos, joelhos ou pés até o tempo acabar!',
    'pose-memory': 'Memória de Poses! Memoriza as seis poses do cartão antes de virar e faz todas as que te lembrares para pontuar!',
    'jump-tug': 'Cabo de Saltos! Salta rapidamente para empurrar a bandeira da corda para o lado do adversário antes de acabar o tempo!',
    'cyber-hoverboard': 'Hoverboard Cyber! Fica no mesmo sítio — inclina o tronco para a esquerda ou direita para mudar de faixa, salta as barreiras largas, baixa-te nos portões e apanha rampas douradas!',
    'fruit-slice': 'Fatia Fruta! Passa as duas mãos depressa como lâminas neon para cortar as frutas ao meio e fazer combos, mas foge das bombas!',
    'goofy-dance': 'Dança Maluca! Vê a coreografia maluca e repete cada passo de memória ao teu ritmo para fazer a Barra de Ritmo subir!',
    'freeze-statue': 'Estátua Congelada! Corre no lugar e mexe os braços no Sinal Verde para chegar à meta, e congela totalmente imóvel quando o Olho abrir a Vermelho!',
  }
  return currentLang === 'pt' ? pt[id] : en[id]
}

const PT_EXACT_CUES: Record<string, string> = {
  'HOLD STILL!': 'SEGURA!',
  'MATCH SHAPE': 'ENCAIXA!',
  'MATCH POSE': 'ENCAIXA!',
  'PASS +95': 'PASSOU +95',
  '▼ DUCK': '▼ BAIXA',
  '▼ DUCK!': '▼ BAIXA!',
  '▲ JUMP': '▲ SALTA',
  '▲ JUMP!': '▲ SALTA!',
  '◀ STEP LEFT!': '◀ DESVIA ESQ!',
  'STEP RIGHT! ▶': 'DESVIA DIR! ▶',
  '⚡ GOLD = ATTACK': '⚡ DOURADO = ATAQUE',
  '⚡ COUNTER!': '⚡ CONTRA-ATAQUE!',
  'PERFECT!': 'PERFEITO!',
  'HIT ON BEAT': 'NA BATIDA!',
  'STRIKE!': 'ACERTA!',
  'FREEZE': 'CONGELA',
  'COPY': 'COPIA',
  'MATCH!': 'IGUAL!',
  'OVER NET': 'POR CIMA',
  'PUNCH!': 'SOCO!',
  'KICK!': 'PONTAPÉ!',
  'BLOCK': 'BLOQUEIO',
  'BLOCK!': 'BLOQUEIO!',
  'MOVE': 'MOVE',
  'FIGHT': 'LUTA',
  '+1 FIRST OUT!': '+1 PRIMEIRO!',
  'JUMP OUT!': 'SALTA FORA!',
  'LAVA! JUMP OUT!': 'LAVA! SALTA FORA!',
  'SAFE': 'SEGURO',
  'SAFE!': 'SEGURO!',
  'ESCAPE!': 'FOGE!',
  'SCORCHED!': 'QUEIMADO!',
  '🔥 JUMP OUTSIDE!': '🔥 SALTA PARA FORA!',
  '⚠ LAVA FORMING!': '⚠ LAVA A FORMAR!',
  'CROUCH / DODGE!': 'BAIXA / DESVIA!',
  'JUMP / DODGE!': 'SALTA / DESVIA!',
  'SWAT BUGS!': 'ESMAGA INSETOS!',
  '+10 SMASH!': '+10 ESMAGADO!',
  '✕ AVOID BUTTERFLY': '✕ EVITA BORBOLETA',
  'SMASH BUGS · NO 🦋': 'ESMAGA · SEM 🦋',
  'KEEP BALLS IN AIR!': 'MANTÉM NO AR!',
  'KEEP BALLS UP!': 'NÃO DEIXES CAIR!',
  'MEMORIZE 6 POSES': 'MEMORIZA 6 POSES',
  'RECALL!': 'REPETE!',
  'JUMP FAST → PUSH FLAG!': 'SALTA RÁPIDO → EMPURRA!',
  'JUMP TO PUSH FLAG!': 'SALTA PARA EMPURRAR!',
  'JUMP FAST!': 'SALTA RÁPIDO!',
  'READY ✓': 'PRONTO ✓',
  'ARENA READY': 'ARENA PRONTA',
  'DONE ✓': 'FEITO ✓',
  'WAIT': 'ESPERA',
  'LOCK YOUR POSE!': 'BLOQUEIA A POSE!',
  'COPY THE POSE!': 'COPIA A POSE!',
  'MAKE A POSE!': 'FAZ UMA POSE!',
  'HOLD POSE!': 'SEGURA A POSE!',
  'DODGE HIGH!': 'BAIXA-TE!',
  'DODGE LOW!': 'SALTA!',
  'DODGE!': 'DESVIA!',
  'PUNCH INCOMING!': 'SOCO A CHEGAR!',
  'JUMP!': 'SALTA!',
  'DUCK!': 'BAIXA!',
  'STEP!': 'DESVIA!',
}

/**
 * Translates any short animation tag, game cue pill, or HUD label into Portuguese
 * when `language === 'pt'`. Zero overhead in English.
 */
export function localizeCue(text: string): string {
  if (currentLang === 'en' || !text) return text
  const exact = PT_EXACT_CUES[text]
  if (exact) return exact

  // Translate game titles if passed directly to HUD
  for (const id of Object.keys(GAMES) as GameId[]) {
    if (text === GAMES[id].title) return getGameMeta(id).title
    if (text === `${GAMES[id].title} · PRACTICE`) return `${getGameMeta(id).title} · TREINO`
  }

  // Dynamic patterns (countdowns, hits, waves, balls, etc.)
  return text
    .replace(/^STARTING IN (\d+)…$/i, 'A COMEÇAR EM $1…')
    .replace(/^START IN (\d+)$/i, 'COMEÇA EM $1')
    .replace(/^HITS:\s*(\d+)$/i, 'TOQUES: $1')
    .replace(/^⚡ \+1 BALL! \((\d+) IN PLAY\)$/i, '⚡ +1 BOLA! ($1 EM JOGO)')
    .replace(/^WAVE (\d+)/i, 'ONDA $1')
    .replace(/^ROUND (\d+)/i, 'RONDA $1')
    .replace(/^WALL (\d+)/i, 'PAREDE $1')
    .replace(/DUCK!/g, 'BAIXA!')
    .replace(/JUMP!/g, 'SALTA!')
    .replace(/STEP!/g, 'DESVIA!')
    .replace(/COUNTER!/g, 'CONTRA-ATAQUE!')
    .replace(/INCOMING!/g, 'A CHEGAR!')
    .replace(/HOLD STILL/g, 'SEGURA')
    .replace(/LOCK POSE/g, 'BLOQUEIA POSE')
    .replace(/COPY POSE/g, 'COPIA POSE')
    .replace(/JUMPED!/g, 'SALTOU!')
    .replace(/LAVA!/g, 'LAVA!')
}
