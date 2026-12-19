import { PixelCanvas } from '../utils/pngCanvas';

export interface SampleScene {
  id: string;
  name: string;
  hint: string;
  description: string;
  getDataUrl: () => string;
}

let cachedDesk: string | null = null;
let cachedKitchen: string | null = null;

function buildDeskJunglePng(): string {
  if (cachedDesk) return cachedDesk;
  const c = new PixelCanvas(320, 200, '#0f172a');

  // Subtle wall band
  c.fillRect(0, 0, 320, 115, '#1e293b');
  // Wooden desk
  c.fillRect(0, 168, 320, 32, '#5c3d2e');
  c.fillRect(0, 168, 320, 4, '#754f3b');

  // Stack of books (bottom-left)
  c.fillRect(18, 150, 64, 18, '#2563eb');
  c.fillRect(24, 136, 54, 14, '#ef4444');
  c.fillRect(28, 140, 46, 6, '#e2e8f0');

  // Keyboard (mid-bottom)
  c.fillRect(102, 156, 86, 12, '#334155');
  for (let i = 0; i < 10; i++) {
    c.fillRect(107 + i * 8, 159, 5, 5, '#94a3b8');
  }

  // Coffee mug (mid-right)
  c.fillRect(208, 136, 32, 32, '#f97316');
  c.fillRect(240, 144, 7, 16, '#fb923c');
  c.fillRect(216, 124, 3, 9, '#cbd5e1');
  c.fillRect(226, 121, 3, 12, '#cbd5e1');

  // Potted cactus (right hazard)
  c.fillRect(264, 148, 26, 20, '#b45309');
  c.fillRect(271, 118, 12, 30, '#16a34a');
  c.fillRect(263, 128, 8, 10, '#16a34a');
  c.fillRect(283, 124, 8, 10, '#16a34a');

  // Wall shelf 1 (mid-left)
  c.fillRect(46, 96, 76, 10, '#92400e');
  c.fillCircle(72, 86, 9, '#fbbf24');
  c.fillCircle(72, 86, 6, '#1e293b');

  // Monitor (center-upper)
  c.fillRect(140, 72, 78, 48, '#475569');
  c.fillRect(145, 77, 68, 38, '#0ea5e9');
  c.fillRect(172, 120, 14, 15, '#64748b');
  c.fillRect(160, 133, 38, 5, '#64748b');

  // Sticky note collectible
  c.fillRect(106, 48, 18, 18, '#fde047');

  // Upper-right trophy shelf
  c.fillRect(238, 60, 62, 9, '#92400e');
  c.fillRect(262, 40, 14, 16, '#facc15');
  c.fillRect(266, 55, 6, 5, '#facc15');

  cachedDesk = c.toPngDataUrl();
  return cachedDesk;
}

function buildKitchenCanyonPng(): string {
  if (cachedKitchen) return cachedKitchen;
  const c = new PixelCanvas(320, 200, '#18181b');

  // Tile lines
  for (let x = 20; x < 320; x += 30) {
    c.fillRect(x, 0, 1, 166, '#27272a');
  }
  for (let y = 20; y < 166; y += 22) {
    c.fillRect(0, y, 320, 1, '#27272a');
  }

  // Countertop
  c.fillRect(0, 166, 320, 34, '#3f3f46');
  c.fillRect(0, 166, 320, 4, '#52525b');

  // Cutting board (left)
  c.fillRect(16, 150, 68, 16, '#b45309');

  // Toaster (trampoline)
  c.fillRect(100, 136, 42, 30, '#cbd5e1');
  c.fillRect(108, 126, 26, 10, '#d97706');

  // Hot burner (hazard)
  c.fillRect(162, 155, 44, 11, '#27272a');
  for (let i = 0; i < 5; i++) {
    c.fillRect(166 + i * 8, 147, 5, 8, '#ef4444');
  }

  // Fruit bowl (right)
  c.fillRect(230, 145, 56, 21, '#14b8a6');
  c.fillCircle(248, 142, 7, '#fb923c');
  c.fillCircle(266, 141, 8, '#facc15');

  // Spice rack (mid-left)
  c.fillRect(36, 96, 70, 9, '#78350f');
  c.fillRect(42, 80, 11, 16, '#ef4444');
  c.fillRect(58, 80, 11, 16, '#eab308');
  c.fillRect(74, 80, 11, 16, '#22c55e');
  c.fillRect(90, 80, 11, 16, '#f97316');

  // Microwave (center-upper)
  c.fillRect(136, 80, 72, 36, '#64748b');
  c.fillRect(142, 86, 44, 24, '#0f172a');
  c.fillRect(191, 88, 11, 8, '#38bdf8');

  // Top Cookie Jar shelf (upper-right)
  c.fillRect(236, 58, 66, 8, '#78350f');
  c.fillRect(258, 36, 22, 22, '#f59e0b');
  c.fillRect(261, 32, 16, 4, '#fde68a');

  cachedKitchen = c.toPngDataUrl();
  return cachedKitchen;
}

export const SAMPLE_SCENES: SampleScene[] = [
  {
    id: 'desk-jungle',
    name: 'Desk Jungle',
    hint: 'desk with books, keyboard, coffee mug, cactus, monitor, and trophy shelf',
    description: 'Books, steaming mug, monitor ledge, cactus hazard & trophy shelf.',
    getDataUrl: buildDeskJunglePng,
  },
  {
    id: 'kitchen-canyon',
    name: 'Kitchen Canyon',
    hint: 'kitchen counter with cutting board, toaster, burner, spice rack, microwave, and cookie jar',
    description: 'Cutting board, spring toaster, hot burner, spice rack & cookie jar.',
    getDataUrl: buildKitchenCanyonPng,
  },
];
