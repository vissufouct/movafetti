import type { GameId } from '../core/types'

/**
 * Original lightweight SVG diagrams for the Home tiles and Quick Play rule
 * cards. Keeps everything local and original (never using mock-up PNGs as
 * gameplay backgrounds).
 */
export function gameDiagramSvg(id: GameId): string {
  switch (id) {
    case 'pose-wall':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#091326"/>
        <line x1="160" y1="8" x2="160" y2="172" stroke="#f8fafc" stroke-width="2" opacity="0.8"/>
        <g stroke="#22e5ff" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="80" cy="54" r="11"/>
          <path d="M80 68 L80 112 M80 78 L44 50 M80 78 L116 50 M80 112 L54 156 M80 112 L106 156"/>
        </g>
        <g stroke="#84ff00" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="240" cy="54" r="11"/>
          <path d="M240 68 L240 112 M240 78 L204 50 M240 78 L276 50 M240 112 L214 156 M240 112 L266 156"/>
        </g>
        <circle cx="160" cy="90" r="22" fill="#0b1830" stroke="#22e5ff" stroke-width="3"/>
        <text x="160" y="98" text-anchor="middle" fill="#fff" font-weight="900" font-size="22">2</text>
      </svg>`
    case 'laser-dodge':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0c1222"/>
        <line x1="160" y1="8" x2="160" y2="172" stroke="#f8fafc" stroke-width="2" opacity="0.8"/>
        <line x1="12" y1="68" x2="154" y2="68" stroke="#ff3355" stroke-width="6" stroke-linecap="round"/>
        <line x1="166" y1="142" x2="308" y2="142" stroke="#ff3355" stroke-width="6" stroke-linecap="round"/>
        <circle cx="82" cy="112" r="10" fill="#22e5ff"/>
        <path d="M82 122 L82 146 M64 134 L100 134" stroke="#22e5ff" stroke-width="5" stroke-linecap="round"/>
        <circle cx="238" cy="64" r="10" fill="#84ff00"/>
        <path d="M238 74 L238 106 M218 88 L258 88 M238 106 L224 126 M238 106 L252 126" stroke="#84ff00" stroke-width="5" stroke-linecap="round"/>
        <polygon points="282,28 272,46 281,46 276,62 292,42 282,42" fill="#ffd84d"/>
      </svg>`
    case 'rhythm-strike':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0b1120"/>
        <line x1="160" y1="8" x2="160" y2="152" stroke="#f8fafc" stroke-width="2" opacity="0.8"/>
        <circle cx="95" cy="68" r="24" fill="none" stroke="#22e5ff" stroke-width="4"/>
        <circle cx="95" cy="68" r="10" fill="none" stroke="#22e5ff" stroke-width="3"/>
        <circle cx="242" cy="108" r="24" fill="none" stroke="#84ff00" stroke-width="4"/>
        <circle cx="242" cy="108" r="10" fill="none" stroke="#84ff00" stroke-width="3"/>
        <line x1="20" y1="162" x2="300" y2="162" stroke="#94a3b8" stroke-width="2"/>
        <polygon points="80,155 87,162 80,169 73,162" fill="#22e5ff"/>
        <polygon points="160,154 168,162 160,170 152,162" fill="#ffffff"/>
        <polygon points="240,155 247,162 240,169 233,162" fill="#84ff00"/>
      </svg>`
    case 'puppet-volley':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#091322"/>
        <line x1="160" y1="88" x2="160" y2="168" stroke="#22e5ff" stroke-width="5" stroke-linecap="round"/>
        <path d="M98 48 Q168 32 232 108" fill="none" stroke="#a3e635" stroke-width="3" stroke-dasharray="7 6"/>
        <circle cx="96" cy="48" r="15" fill="#a3e635" stroke="#ecfccb" stroke-width="2"/>
        <circle cx="80" cy="128" r="9" fill="none" stroke="#22e5ff" stroke-width="3"/>
        <circle cx="240" cy="132" r="9" fill="none" stroke="#84ff00" stroke-width="3"/>
      </svg>`
    case 'avatar-brawl':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0b1020"/>
        <rect x="20" y="146" width="280" height="8" rx="4" fill="#1e293b"/>
        <rect x="20" y="16" width="110" height="10" rx="5" fill="#22e5ff"/>
        <rect x="190" y="16" width="110" height="10" rx="5" fill="#84ff00"/>
        <g stroke="#22e5ff" stroke-width="6" stroke-linecap="round" fill="none">
          <circle cx="104" cy="64" r="13" fill="#0f2538"/>
          <path d="M104 78 L104 114 M104 88 L152 84 M104 88 L82 96 M104 114 L88 144 M104 114 L120 144"/>
        </g>
        <g stroke="#84ff00" stroke-width="6" stroke-linecap="round" fill="none">
          <circle cx="212" cy="64" r="13" fill="#2e1808"/>
          <path d="M212 78 L212 114 M212 88 L184 74 M212 88 L190 96 M212 114 L196 144 M212 114 L228 144"/>
        </g>
        <polygon points="164,66 170,80 184,84 170,88 164,102 158,88 144,84 158,80" fill="#ffd84d"/>
      </svg>`
    case 'lava-circle':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#140908"/>
        <line x1="160" y1="8" x2="160" y2="172" stroke="#f8fafc" stroke-width="2" opacity="0.7"/>
        <ellipse cx="80" cy="144" rx="46" ry="14" fill="rgba(255,68,20,0.45)" stroke="#ff5522" stroke-width="4"/>
        <ellipse cx="240" cy="144" rx="46" ry="14" fill="rgba(255,68,20,0.45)" stroke="#ff5522" stroke-width="4"/>
        <g stroke="#22e5ff" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="128" cy="54" r="10"/>
          <path d="M128 65 L128 102 M128 74 L106 60 M128 74 L148 60 M128 102 L116 130 M128 102 L140 130"/>
        </g>
        <g stroke="#84ff00" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="240" cy="76" r="10"/>
          <path d="M240 87 L240 122 M240 96 L220 112 M240 96 L260 112 M240 122 L228 146 M240 122 L252 146"/>
        </g>
      </svg>`
    case 'punch-lines':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0d1122"/>
        <line x1="160" y1="8" x2="160" y2="172" stroke="#f8fafc" stroke-width="2" opacity="0.7"/>
        <line x1="10" y1="68" x2="86" y2="68" stroke="#ff3355" stroke-width="10" stroke-linecap="round"/>
        <circle cx="88" cy="68" r="10" fill="#ffd84d"/>
        <line x1="310" y1="112" x2="234" y2="112" stroke="#ff3355" stroke-width="10" stroke-linecap="round"/>
        <circle cx="232" cy="112" r="10" fill="#ffd84d"/>
        <g stroke="#22e5ff" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="118" cy="56" r="9"/>
          <path d="M118 66 L118 106 M118 76 L100 94 M118 76 L136 94 M118 106 L106 146 M118 106 L130 146"/>
        </g>
        <g stroke="#84ff00" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="202" cy="56" r="9"/>
          <path d="M202 66 L202 106 M202 76 L184 94 M202 76 L220 94 M202 106 L190 146 M202 106 L214 146"/>
        </g>
      </svg>`
    case 'bug-smash':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#091512"/>
        <line x1="160" y1="8" x2="160" y2="172" stroke="#f8fafc" stroke-width="2" opacity="0.7"/>
        <circle cx="80" cy="64" r="14" fill="#34d399" stroke="#ecfdf5" stroke-width="2"/>
        <circle cx="118" cy="116" r="11" fill="#ffd84d"/>
        <path d="M230 62 Q212 40 206 62 Q212 84 230 62 M230 62 Q248 40 254 62 Q248 84 230 62" fill="#f472b6"/>
        <circle cx="230" cy="62" r="22" fill="none" stroke="#ff3355" stroke-width="2.5" stroke-dasharray="5 4"/>
        <circle cx="256" cy="120" r="14" fill="#34d399"/>
      </svg>`
    case 'sky-juggle':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#081326"/>
        <line x1="160" y1="8" x2="160" y2="172" stroke="#f8fafc" stroke-width="2" opacity="0.7"/>
        <circle cx="58" cy="52" r="13" fill="#34d399"/>
        <circle cx="96" cy="84" r="13" fill="#38bdf8"/>
        <circle cx="122" cy="44" r="13" fill="#ffd84d"/>
        <circle cx="212" cy="64" r="13" fill="#34d399"/>
        <circle cx="256" cy="48" r="13" fill="#ffd84d"/>
        <path d="M68 150 Q80 120 92 150" stroke="#22e5ff" stroke-width="5" fill="none" stroke-linecap="round"/>
        <path d="M228 150 Q240 120 252 150" stroke="#84ff00" stroke-width="5" fill="none" stroke-linecap="round"/>
      </svg>`
    case 'pose-memory':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#100f26"/>
        <g fill="#1e293b" stroke="#22e5ff" stroke-width="2">
          <rect x="44" y="24" width="68" height="58" rx="8"/>
          <rect x="126" y="24" width="68" height="58" rx="8"/>
          <rect x="208" y="24" width="68" height="58" rx="8"/>
          <rect x="44" y="96" width="68" height="58" rx="8"/>
          <rect x="126" y="96" width="68" height="58" rx="8"/>
          <rect x="208" y="96" width="68" height="58" rx="8"/>
        </g>
        <text x="78" y="61" text-anchor="middle" fill="#34d399" font-size="22" font-weight="900">✓</text>
        <text x="160" y="61" text-anchor="middle" fill="#ffd84d" font-size="22" font-weight="900">?</text>
        <text x="242" y="61" text-anchor="middle" fill="#ffd84d" font-size="22" font-weight="900">?</text>
        <text x="78" y="133" text-anchor="middle" fill="#ffd84d" font-size="22" font-weight="900">?</text>
        <text x="160" y="133" text-anchor="middle" fill="#34d399" font-size="22" font-weight="900">✓</text>
        <text x="242" y="133" text-anchor="middle" fill="#ffd84d" font-size="22" font-weight="900">?</text>
      </svg>`
    case 'jump-tug':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0c1222"/>
        <line x1="20" y1="36" x2="300" y2="36" stroke="#f8fafc" stroke-width="6" stroke-linecap="round"/>
        <polygon points="184,36 212,24 212,48" fill="#ffd84d"/>
        <line x1="160" y1="20" x2="160" y2="52" stroke="#22e5ff" stroke-width="2" stroke-dasharray="4 3"/>
        <g stroke="#22e5ff" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="80" cy="76" r="10"/>
          <path d="M80 87 L80 120 M80 96 L58 80 M80 96 L102 80 M80 120 L68 144 M80 120 L92 144"/>
        </g>
        <g stroke="#84ff00" stroke-width="5" stroke-linecap="round" fill="none">
          <circle cx="240" cy="96" r="10"/>
          <path d="M240 107 L240 140 M240 116 L220 128 M240 116 L260 128 M240 140 L228 164 M240 140 L252 164"/>
        </g>
      </svg>`
    case 'cyber-hoverboard':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#170a2e"/>
        <circle cx="160" cy="42" r="26" fill="#f472b6" opacity="0.65"/>
        <polygon points="134,42 186,42 292,174 28,174" fill="rgba(20,12,48,0.85)" stroke="#f472b6" stroke-width="3"/>
        <line x1="151" y1="42" x2="116" y2="174" stroke="#94a3b8" stroke-width="2" stroke-dasharray="6 5"/>
        <line x1="169" y1="42" x2="204" y2="174" stroke="#94a3b8" stroke-width="2" stroke-dasharray="6 5"/>
        <rect x="64" y="102" width="54" height="22" rx="5" fill="#ff3355" stroke="#ffd84d" stroke-width="2"/>
        <circle cx="160" cy="96" r="10" fill="#ffd84d" stroke="#ffffff" stroke-width="2"/>
        <ellipse cx="160" cy="146" rx="28" ry="8" fill="#0f172a" stroke="#22e5ff" stroke-width="3"/>
      </svg>`
    case 'fruit-slice':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0c1222"/>
        <path d="M46 138 Q154 78 274 36" stroke="#22e5ff" stroke-width="8" stroke-linecap="round" fill="none" opacity="0.85"/>
        <path d="M46 138 Q154 78 274 36" stroke="#ffffff" stroke-width="3" stroke-linecap="round" fill="none"/>
        <circle cx="116" cy="96" r="22" fill="#22c55e" stroke="#ffffff" stroke-width="2"/>
        <circle cx="116" cy="96" r="16" fill="#ef4444"/>
        <circle cx="204" cy="64" r="18" fill="#fb923c" stroke="#ffffff" stroke-width="2"/>
        <circle cx="242" cy="128" r="17" fill="#1e293b" stroke="#ff3355" stroke-width="3" stroke-dasharray="5 3"/>
        <text x="242" y="134" text-anchor="middle" fill="#ffffff" font-size="16">💣</text>
      </svg>`
    case 'goofy-dance':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0c1222"/>
        <rect x="26" y="34" width="18" height="116" rx="9" fill="#1e293b" stroke="#22e5ff" stroke-width="2"/>
        <rect x="28" y="62" width="14" height="86" rx="7" fill="#ffd84d"/>
        <circle cx="160" cy="54" r="14" fill="none" stroke="#f472b6" stroke-width="4"/>
        <path d="M160 68 L160 112 M160 80 L124 62 L112 88 M160 80 L204 48 M160 112 L140 154 M160 112 L182 154" stroke="#f472b6" stroke-width="5" stroke-linecap="round" fill="none"/>
      </svg>`
    case 'freeze-statue':
      return `<svg viewBox="0 0 320 180" width="100%" height="100%" aria-hidden="true">
        <rect width="320" height="180" fill="#0c1222"/>
        <ellipse cx="160" cy="44" rx="44" ry="20" fill="rgba(255,51,85,0.22)" stroke="#ff3355" stroke-width="3"/>
        <circle cx="160" cy="44" r="10" fill="#ff3355"/>
        <rect x="44" y="142" width="232" height="12" rx="6" fill="#1e293b"/>
        <rect x="44" y="142" width="150" height="12" rx="6" fill="#22e5ff"/>
      </svg>`
  }
}
