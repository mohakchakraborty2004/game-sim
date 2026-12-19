import { ROLE_DEFAULT_COLORS, type LevelBlueprint } from '../../../shared/types';
import { enforceLevelGuardrails } from '../../../shared/guardrails';

export interface SampleScene {
  id: string;
  name: string;
  subtitle: string;
  imageDataUrl: string;
  blueprint: LevelBlueprint;
}

function svgToDataUrl(svg: string): string {
  const encoded = encodeURIComponent(svg.trim())
    .replace(/'/g, '%27')
    .replace(/"/g, '%22');
  return `data:image/svg+xml;charset=utf-8,${encoded}`;
}

const MESSY_DESK_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <defs>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
    <linearGradient id="wood" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#5c3a21"/>
      <stop offset="50%" stop-color="#6d4628"/>
      <stop offset="100%" stop-color="#4e301b"/>
    </linearGradient>
    <radialGradient id="lampGlow" cx="50%" cy="30%" r="55%">
      <stop offset="0%" stop-color="#fef08a" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#fef08a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="540" fill="url(#wall)"/>
  <ellipse cx="780" cy="200" rx="220" ry="180" fill="url(#lampGlow)"/>

  <!-- Background window frame -->
  <rect x="60" y="38" width="220" height="170" rx="8" fill="#172554" stroke="#334155" stroke-width="5"/>
  <line x1="170" y1="38" x2="170" y2="208" stroke="#334155" stroke-width="4"/>
  <line x1="60" y1="123" x2="280" y2="123" stroke="#334155" stroke-width="4"/>
  <circle cx="220" cy="84" r="18" fill="#fef3c7" opacity="0.8"/>

  <!-- Wall corkboard with sticky note (collectible at x=0.58,y=0.33,w=0.06,h=0.08) -->
  <rect x="490" y="135" width="180" height="115" rx="6" fill="#7c5434" stroke="#92633d" stroke-width="5"/>
  <rect x="556" y="178" width="58" height="44" rx="2" fill="#facc15" transform="rotate(-3 585 200)"/>
  <circle cx="585" cy="183" r="4" fill="#ef4444"/>

  <!-- Desk surface -->
  <rect x="0" y="458" width="960" height="82" fill="url(#wood)"/>
  <rect x="0" y="458" width="960" height="6" fill="#855834"/>

  <!-- Mechanical Keyboard (platform at x=0.04,y=0.78,w=0.28,h=0.07) -->
  <g>
    <rect x="38" y="421" width="268" height="38" rx="7" fill="#1e293b" stroke="#475569" stroke-width="2"/>
    <g fill="#334155">
      <rect x="48" y="428" width="16" height="10" rx="2"/><rect x="68" y="428" width="16" height="10" rx="2"/>
      <rect x="88" y="428" width="16" height="10" rx="2"/><rect x="108" y="428" width="16" height="10" rx="2"/>
      <rect x="128" y="428" width="16" height="10" rx="2"/><rect x="148" y="428" width="16" height="10" rx="2"/>
      <rect x="168" y="428" width="16" height="10" rx="2"/><rect x="188" y="428" width="16" height="10" rx="2"/>
      <rect x="208" y="428" width="16" height="10" rx="2"/><rect x="228" y="428" width="16" height="10" rx="2"/>
      <rect x="248" y="428" width="16" height="10" rx="2"/><rect x="268" y="428" width="26" height="10" rx="2"/>
      <rect x="52" y="442" width="38" height="10" rx="2"/><rect x="96" y="442" width="118" height="10" rx="2"/>
      <rect x="220" y="442" width="74" height="10" rx="2"/>
    </g>
  </g>

  <!-- Coffee Mug (trampoline at x=0.36,y=0.67,w=0.095,h=0.14) -->
  <g>
    <path d="M432 380 C454 380 454 418 432 418" fill="none" stroke="#e2e8f0" stroke-width="8" stroke-linecap="round"/>
    <rect x="346" y="362" width="88" height="76" rx="10" fill="#f1f5f9"/>
    <rect x="346" y="384" width="88" height="24" fill="#0ea5e9"/>
    <ellipse cx="390" cy="364" rx="40" ry="7" fill="#78350f"/>
    <path d="M372 350 Q366 336 376 326 M392 348 Q386 334 396 322 M410 350 Q404 336 414 326" fill="none" stroke="#cbd5e1" stroke-width="2.5" stroke-linecap="round" opacity="0.7"/>
  </g>

  <!-- Hardcover Book Stack (platform at x=0.49,y=0.52,w=0.20,h=0.08) -->
  <g>
    <rect x="470" y="281" width="192" height="16" rx="3" fill="#2563eb"/>
    <rect x="476" y="297" width="184" height="15" rx="3" fill="#dc2626"/>
    <rect x="472" y="312" width="190" height="14" rx="3" fill="#059669"/>
    <rect x="480" y="284" width="160" height="4" fill="#bfdbfe" opacity="0.6"/>
  </g>

  <!-- Spiky Cactus Pot (hazard at x=0.54,y=0.75,w=0.095,h=0.14) -->
  <g>
    <polygon points="528,448 600,448 590,486 538,486" fill="#c2410c"/>
    <rect x="524" y="440" width="80" height="12" rx="3" fill="#ea580c"/>
    <rect x="548" y="388" width="32" height="54" rx="16" fill="#16a34a"/>
    <rect x="530" y="405" width="18" height="26" rx="9" fill="#15803d"/>
    <rect x="580" y="400" width="18" height="28" rx="9" fill="#15803d"/>
  </g>

  <!-- Floating Monitor / Shelf (moving_platform at x=0.19,y=0.42,w=0.19,h=0.06) -->
  <g>
    <rect x="182" y="227" width="182" height="32" rx="6" fill="#334155" stroke="#64748b" stroke-width="2"/>
    <rect x="190" y="233" width="166" height="20" rx="3" fill="#0f172a"/>
  </g>

  <!-- Retro Portal Coaster (portal at x=0.10,y=0.24,w=0.07,h=0.11) -->
  <g>
    <ellipse cx="130" cy="160" rx="32" ry="30" fill="#4c1d95" stroke="#a855f7" stroke-width="4"/>
    <ellipse cx="130" cy="160" rx="18" ry="17" fill="#7e22ce"/>
  </g>

  <!-- Desk Lamp Head & Shelf (platform at x=0.72,y=0.35,w=0.21,h=0.065) -->
  <g>
    <path d="M880 458 L895 270 L810 212" fill="none" stroke="#94a3b8" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="692" y="189" width="200" height="35" rx="9" fill="#475569" stroke="#cbd5e1" stroke-width="2"/>
    <rect x="706" y="220" width="172" height="6" rx="3" fill="#fef08a"/>
  </g>

  <!-- Golden Trophy Goal (near x=0.83,y=0.24) -->
  <g transform="translate(796,125)">
    <path d="M-16,-18 L16,-18 L10,6 L-10,6 Z" fill="#facc15" stroke="#fef08a" stroke-width="2"/>
    <rect x="-4" y="6" width="8" height="12" fill="#eab308"/>
    <rect x="-14" y="18" width="28" height="6" rx="2" fill="#ca8a04"/>
  </g>
</svg>
`;

const HAND_DRAWN_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <defs>
    <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#cbd5e1" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="960" height="540" fill="#f8f5ec"/>
  <rect width="960" height="540" fill="url(#grid)" opacity="0.75"/>
  <!-- Red notebook margin line -->
  <line x1="76" y1="0" x2="76" y2="540" stroke="#fca5a5" stroke-width="2.5"/>

  <!-- Hand-drawn Start Platform (x=0.05,y=0.77,w=0.25,h=0.065) -->
  <path d="M50 420 Q168 412 288 422 L286 452 Q165 446 48 450 Z" fill="#1e293b" stroke="#0f172a" stroke-width="4" stroke-linejoin="round"/>

  <!-- Coiled Spring Doodle (x=0.35,y=0.70,w=0.11,h=0.09) -->
  <g stroke="#15803d" stroke-width="5" fill="none" stroke-linecap="round">
    <line x1="338" y1="382" x2="440" y2="382"/>
    <polyline points="352,385 426,396 352,408 426,420 352,430"/>
    <line x1="342" y1="432" x2="438" y2="432"/>
  </g>

  <!-- Red Marker Spikes (x=0.50,y=0.81,w=0.18,h=0.075) -->
  <polygon points="480,478 498,438 516,478 534,438 552,478 570,438 588,478 606,438 624,478 642,438 654,478" fill="#ef4444" stroke="#991b1b" stroke-width="3" stroke-linejoin="round"/>

  <!-- Floating Slider Bar (x=0.44,y=0.51,w=0.20,h=0.055) -->
  <rect x="422" y="276" width="192" height="30" rx="8" fill="#2563eb" stroke="#1e3a8a" stroke-width="4" stroke-dasharray="10 5"/>

  <!-- Swirl Portal A (x=0.18,y=0.48,w=0.075,h=0.11) -->
  <g stroke="#7c3aed" stroke-width="4" fill="none">
    <ellipse cx="208" cy="288" rx="32" ry="30"/>
    <ellipse cx="208" cy="288" rx="18" ry="17"/>
    <circle cx="208" cy="288" r="6" fill="#7c3aed"/>
  </g>

  <!-- Swirl Portal B (x=0.69,y=0.56,w=0.075,h=0.11) -->
  <g stroke="#7c3aed" stroke-width="4" fill="none">
    <ellipse cx="698" cy="332" rx="32" ry="30"/>
    <ellipse cx="698" cy="332" rx="18" ry="17"/>
    <circle cx="698" cy="332" r="6" fill="#7c3aed"/>
  </g>

  <!-- Marker Star Collectible (x=0.51,y=0.34,w=0.06,h=0.08) -->
  <polygon points="518,184 526,202 545,204 530,216 534,234 518,224 502,234 506,216 491,204 510,202" fill="#facc15" stroke="#a16207" stroke-width="3"/>

  <!-- Summit Marker Platform (x=0.71,y=0.33,w=0.23,h=0.06) -->
  <path d="M682 180 Q790 174 902 182 L900 212 Q790 206 680 210 Z" fill="#1e293b" stroke="#0f172a" stroke-width="4"/>

  <!-- Hand-drawn Checkered Flag Goal (near x=0.84,y=0.23) -->
  <g transform="translate(806,120)">
    <line x1="-14" y1="-26" x2="-14" y2="34" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/>
    <rect x="-12" y="-24" width="38" height="24" fill="#ffffff" stroke="#0f172a" stroke-width="3"/>
    <rect x="-12" y="-24" width="12" height="12" fill="#0f172a"/>
    <rect x="12" y="-24" width="14" height="12" fill="#0f172a"/>
    <rect x="0" y="-12" width="12" height="12" fill="#0f172a"/>
  </g>
</svg>
`;

const NEON_SHELF_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <defs>
    <linearGradient id="synthBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#170b2b"/>
      <stop offset="60%" stop-color="#22103f"/>
      <stop offset="100%" stop-color="#090717"/>
    </linearGradient>
    <linearGradient id="sun" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#fde047"/>
      <stop offset="55%" stop-color="#f43f5e"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
  </defs>
  <rect width="960" height="540" fill="url(#synthBg)"/>
  <circle cx="480" cy="240" r="125" fill="url(#sun)" opacity="0.28"/>
  <g stroke="#c026d3" stroke-opacity="0.2" stroke-width="1.5">
    <line x1="0" y1="440" x2="960" y2="440"/>
    <line x1="0" y1="472" x2="960" y2="472"/>
    <line x1="0" y1="510" x2="960" y2="510"/>
  </g>

  <!-- Retro CRT Monitor (platform at x=0.05,y=0.74,w=0.22,h=0.14) -->
  <g>
    <rect x="48" y="400" width="211" height="76" rx="10" fill="#27272a" stroke="#06b6d4" stroke-width="3"/>
    <rect x="62" y="410" width="148" height="56" rx="6" fill="#083344"/>
    <circle cx="234" cy="426" r="7" fill="#f43f5e"/>
    <circle cx="234" cy="448" r="7" fill="#22d3ee"/>
  </g>

  <!-- Lava Lamp (hazard at x=0.33,y=0.69,w=0.08,h=0.18) -->
  <g>
    <polygon points="334,374 374,374 388,468 320,468" fill="#4c0519" stroke="#fb7185" stroke-width="2.5"/>
    <circle cx="354" cy="410" r="14" fill="#fb7185" opacity="0.85"/>
    <circle cx="348" cy="440" r="10" fill="#f97316" opacity="0.9"/>
  </g>

  <!-- Cassette Deck (trampoline at x=0.45,y=0.71,w=0.18,h=0.10) -->
  <g>
    <rect x="432" y="384" width="173" height="54" rx="8" fill="#1e1b4b" stroke="#34d399" stroke-width="3"/>
    <circle cx="482" cy="411" r="14" fill="#0f172a" stroke="#6ee7b7" stroke-width="2.5"/>
    <circle cx="554" cy="411" r="14" fill="#0f172a" stroke="#6ee7b7" stroke-width="2.5"/>
    <rect x="502" y="405" width="32" height="12" fill="#334155"/>
  </g>

  <!-- Floating Vinyl Record (moving_platform at x=0.26,y=0.46,w=0.20,h=0.055) -->
  <g>
    <rect x="250" y="248" width="192" height="30" rx="14" fill="#18181b" stroke="#60a5fa" stroke-width="3"/>
    <rect x="316" y="254" width="60" height="18" rx="8" fill="#ec4899"/>
  </g>

  <!-- Neon Cartridge Collectible (x=0.52,y=0.43,w=0.06,h=0.08) -->
  <g>
    <rect x="499" y="232" width="58" height="44" rx="6" fill="#eab308" stroke="#fef08a" stroke-width="2.5"/>
    <rect x="509" y="242" width="38" height="22" rx="3" fill="#1e1b4b"/>
  </g>

  <!-- Upper Arcade Shelf (platform at x=0.68,y=0.37,w=0.25,h=0.06) -->
  <g>
    <rect x="653" y="200" width="240" height="32" rx="6" fill="#312e81" stroke="#c084fc" stroke-width="3"/>
  </g>

  <!-- Synth Portal Ring (x=0.76,y=0.67,w=0.08,h=0.13) -->
  <g>
    <ellipse cx="768" cy="396" rx="34" ry="34" fill="#3b0764" stroke="#e879f9" stroke-width="4"/>
    <ellipse cx="768" cy="396" rx="18" ry="18" fill="#a21caf"/>
  </g>
</svg>
`;

export const SAMPLE_SCENES: SampleScene[] = [
  {
    id: 'messy-desk',
    name: 'Messy Desk',
    subtitle: 'Keyboard, Espresso Mug Trampoline, Cactus & Desk Lamp',
    imageDataUrl: svgToDataUrl(MESSY_DESK_SVG),
    blueprint: enforceLevelGuardrails(
      {
        themeName: 'Midnight Studio Desk',
        palette: {
          accent: '#22d3ee',
          glow: '#a855f7',
          backgroundTint: 'rgba(8, 12, 28, 0.36)',
        },
        spawn: { x: 0.14, y: 0.68 },
        goal: { x: 0.83, y: 0.24, label: 'Golden Trophy' },
        objects: [
          {
            id: 'desk_keyboard',
            realLabel: 'Mechanical Keyboard',
            gameRole: 'platform',
            gameTagline: 'Mechanical Keyboard → Launch Deck',
            x: 0.04,
            y: 0.78,
            w: 0.28,
            h: 0.07,
            color: ROLE_DEFAULT_COLORS.platform,
          },
          {
            id: 'desk_mug',
            realLabel: 'Coffee Mug',
            gameRole: 'trampoline',
            gameTagline: 'Coffee Mug → Espresso Trampoline',
            x: 0.36,
            y: 0.67,
            w: 0.095,
            h: 0.14,
            color: ROLE_DEFAULT_COLORS.trampoline,
            bouncyMultiplier: 1.75,
          },
          {
            id: 'desk_books',
            realLabel: 'Book Stack',
            gameRole: 'platform',
            gameTagline: 'Book Stack → Mid-Air Bridge',
            x: 0.49,
            y: 0.52,
            w: 0.2,
            h: 0.08,
            color: ROLE_DEFAULT_COLORS.platform,
          },
          {
            id: 'desk_cactus',
            realLabel: 'Spiky Cactus',
            gameRole: 'hazard',
            gameTagline: 'Spiky Cactus → Prickly Hazard',
            x: 0.54,
            y: 0.75,
            w: 0.095,
            h: 0.14,
            color: ROLE_DEFAULT_COLORS.hazard,
          },
          {
            id: 'desk_sticky',
            realLabel: 'Sticky Note',
            gameRole: 'collectible',
            gameTagline: 'Sticky Note → Bonus Spark',
            x: 0.58,
            y: 0.33,
            w: 0.06,
            h: 0.08,
            color: ROLE_DEFAULT_COLORS.collectible,
          },
          {
            id: 'desk_slider',
            realLabel: 'Monitor Shelf',
            gameRole: 'moving_platform',
            gameTagline: 'Monitor Shelf → Gliding Deck',
            x: 0.19,
            y: 0.42,
            w: 0.19,
            h: 0.06,
            color: ROLE_DEFAULT_COLORS.moving_platform,
            moving: true,
          },
          {
            id: 'desk_portal',
            realLabel: 'Vinyl Coaster',
            gameRole: 'portal',
            gameTagline: 'Vinyl Coaster → Warp Portal',
            x: 0.1,
            y: 0.24,
            w: 0.07,
            h: 0.11,
            color: ROLE_DEFAULT_COLORS.portal,
          },
          {
            id: 'desk_lamp',
            realLabel: 'Desk Lamp',
            gameRole: 'platform',
            gameTagline: 'Desk Lamp → Summit Ledge',
            x: 0.72,
            y: 0.35,
            w: 0.21,
            h: 0.065,
            color: ROLE_DEFAULT_COLORS.platform,
          },
        ],
      },
      0,
      'sample',
    ),
  },
  {
    id: 'hand-drawn-level',
    name: 'Hand-Drawn Level',
    subtitle: 'Graph-Paper Ink Ledges, Coiled Spring, Portals & Marker Spikes',
    imageDataUrl: svgToDataUrl(HAND_DRAWN_SVG),
    blueprint: enforceLevelGuardrails(
      {
        themeName: 'Sketchbook Sprint',
        palette: {
          accent: '#38bdf8',
          glow: '#a855f7',
          backgroundTint: 'rgba(15, 23, 42, 0.28)',
        },
        spawn: { x: 0.15, y: 0.67 },
        goal: { x: 0.84, y: 0.22, label: 'Checkered Flag' },
        objects: [
          {
            id: 'ink_start',
            realLabel: 'Ink Ledge',
            gameRole: 'platform',
            gameTagline: 'Ink Ledge → Launch Platform',
            x: 0.05,
            y: 0.77,
            w: 0.25,
            h: 0.065,
            color: ROLE_DEFAULT_COLORS.platform,
          },
          {
            id: 'ink_spring',
            realLabel: 'Coiled Spring',
            gameRole: 'trampoline',
            gameTagline: 'Coiled Spring → Super Bounce',
            x: 0.35,
            y: 0.7,
            w: 0.11,
            h: 0.09,
            color: ROLE_DEFAULT_COLORS.trampoline,
            bouncyMultiplier: 1.8,
          },
          {
            id: 'ink_spikes',
            realLabel: 'Red Spikes',
            gameRole: 'hazard',
            gameTagline: 'Red Spikes → Spike Pit',
            x: 0.5,
            y: 0.81,
            w: 0.18,
            h: 0.075,
            color: ROLE_DEFAULT_COLORS.hazard,
          },
          {
            id: 'ink_slider',
            realLabel: 'Blue Marker Bar',
            gameRole: 'moving_platform',
            gameTagline: 'Blue Marker Bar → Hover Slider',
            x: 0.44,
            y: 0.51,
            w: 0.2,
            h: 0.055,
            color: ROLE_DEFAULT_COLORS.moving_platform,
            moving: true,
          },
          {
            id: 'ink_portal_a',
            realLabel: 'Left Swirl',
            gameRole: 'portal',
            gameTagline: 'Left Swirl → Warp Portal A',
            x: 0.18,
            y: 0.48,
            w: 0.075,
            h: 0.11,
            color: ROLE_DEFAULT_COLORS.portal,
          },
          {
            id: 'ink_portal_b',
            realLabel: 'Right Swirl',
            gameRole: 'portal',
            gameTagline: 'Right Swirl → Warp Portal B',
            x: 0.69,
            y: 0.56,
            w: 0.075,
            h: 0.11,
            color: ROLE_DEFAULT_COLORS.portal,
          },
          {
            id: 'ink_star',
            realLabel: 'Sketch Star',
            gameRole: 'collectible',
            gameTagline: 'Sketch Star → Golden Star',
            x: 0.51,
            y: 0.34,
            w: 0.06,
            h: 0.08,
            color: ROLE_DEFAULT_COLORS.collectible,
          },
          {
            id: 'ink_summit',
            realLabel: 'Summit Line',
            gameRole: 'platform',
            gameTagline: 'Summit Line → Finish Ledge',
            x: 0.71,
            y: 0.33,
            w: 0.23,
            h: 0.06,
            color: ROLE_DEFAULT_COLORS.platform,
          },
        ],
      },
      0,
      'sample',
    ),
  },
  {
    id: 'neon-arcade-shelf',
    name: 'Neon Arcade Shelf',
    subtitle: 'Retro CRT, Lava Lamp, Cassette Trampoline & Synth Vinyl',
    imageDataUrl: svgToDataUrl(NEON_SHELF_SVG),
    blueprint: enforceLevelGuardrails(
      {
        themeName: 'Synthwave Shelf Run',
        palette: {
          accent: '#e879f9',
          glow: '#22d3ee',
          backgroundTint: 'rgba(18, 8, 36, 0.34)',
        },
        spawn: { x: 0.15, y: 0.62 },
        goal: { x: 0.81, y: 0.25, label: 'Arcade Crown' },
        objects: [
          {
            id: 'shelf_crt',
            realLabel: 'Retro CRT Monitor',
            gameRole: 'platform',
            gameTagline: 'Retro CRT → Start Platform',
            x: 0.05,
            y: 0.74,
            w: 0.22,
            h: 0.14,
            color: ROLE_DEFAULT_COLORS.platform,
          },
          {
            id: 'shelf_lava_lamp',
            realLabel: 'Lava Lamp',
            gameRole: 'hazard',
            gameTagline: 'Lava Lamp → Molten Hazard',
            x: 0.33,
            y: 0.69,
            w: 0.08,
            h: 0.18,
            color: ROLE_DEFAULT_COLORS.hazard,
          },
          {
            id: 'shelf_cassette',
            realLabel: 'Cassette Deck',
            gameRole: 'trampoline',
            gameTagline: 'Cassette Deck → Bass Bounce',
            x: 0.45,
            y: 0.71,
            w: 0.18,
            h: 0.1,
            color: ROLE_DEFAULT_COLORS.trampoline,
            bouncyMultiplier: 1.75,
          },
          {
            id: 'shelf_vinyl',
            realLabel: 'Vinyl Record',
            gameRole: 'moving_platform',
            gameTagline: 'Vinyl Record → Hover Disc',
            x: 0.26,
            y: 0.46,
            w: 0.2,
            h: 0.055,
            color: ROLE_DEFAULT_COLORS.moving_platform,
            moving: true,
          },
          {
            id: 'shelf_cartridge',
            realLabel: 'Gold Cartridge',
            gameRole: 'collectible',
            gameTagline: 'Gold Cartridge → Power Cart',
            x: 0.52,
            y: 0.43,
            w: 0.06,
            h: 0.08,
            color: ROLE_DEFAULT_COLORS.collectible,
          },
          {
            id: 'shelf_portal',
            realLabel: 'Neon Ring',
            gameRole: 'portal',
            gameTagline: 'Neon Ring → Synth Portal',
            x: 0.76,
            y: 0.67,
            w: 0.08,
            h: 0.13,
            color: ROLE_DEFAULT_COLORS.portal,
          },
          {
            id: 'shelf_top',
            realLabel: 'Arcade Shelf',
            gameRole: 'platform',
            gameTagline: 'Arcade Shelf → Crown Deck',
            x: 0.68,
            y: 0.37,
            w: 0.25,
            h: 0.06,
            color: ROLE_DEFAULT_COLORS.platform,
          },
        ],
      },
      0,
      'sample',
    ),
  },
];
