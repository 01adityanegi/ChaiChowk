/**
 * ChaiChowk – Global configuration
 * Edit this file to adjust frame paths, polling intervals, and story chapters.
 * Do NOT put secrets here — this file is served to the browser.
 */

export const CONFIG = {
  // ── Intro sequence ─────────────────────────────────────────────────────
  intro: {
    frameCount: 300,
    framePadding: 3,          // zero-pad width for filenames (ezgif-frame-001.jpg)
    pathDesktop: '/static/frames/desktop/ezgif-frame-{n}.jpg',
    pathMobile: '/static/frames/desktop/ezgif-frame-{n}.jpg',
    mobileBreak: 768,        // px: use mobile frames below this width
    scrollHeight: 14,         // px per frame of scroll travel (height = count * this)
    direction: 'vertical', // 'vertical' | 'horizontal'
    lerpFactor: 0.14,       // lerp smoothing (0 = frozen, 1 = instant)
    preloadInitial: 30,        // frames to load before showing canvas
    preloadChunk: 25,         // subsequent background chunk size

    // Memory management: release bitmaps farther than this many frames from current
    memoryRadius: 80,

    // Story chapter captions [{from, to, title, subtitle, align}] – progress 0..1
    chapters: [
      {
        from: 0.00,
        to: 0.18,
        title: 'Chai Chowk',
        subtitle: 'Artisanal Brews & Slow-Crafted Delights',
        align: 'left',
      },
      {
        from: 0.19,
        to: 0.42,
        title: 'Step Inside',
        subtitle: 'Warm roasted aromas & ambient chatter',
        align: 'right',
      },
      {
        from: 0.43,
        to: 0.68,
        title: 'Your Table Awaits',
        subtitle: 'A quiet haven crafted just for you',
        align: 'left',
      },
      {
        from: 0.69,
        to: 0.88,
        title: 'Take A Seat & Relax',
        subtitle: 'QR table ordering at your fingertips',
        align: 'right',
      },
      {
        from: 0.89,
        to: 1.00,
        title: 'Curated Menu',
        subtitle: 'Single-origin brews, chais & artisanal treats',
        align: 'center',
      },
    ],

    // Hotspot buttons visible when progress >= hotspotThreshold
    hotspotThreshold: 0.93,
    hotspots: [
      // { x: %, y: %, label: '', icon: 'icon-id' }
      { x: 50, y: 60, label: 'Open Menu', icon: 'book-open', primary: true },
    ],
  },

  // ── Polling intervals (ms) ─────────────────────────────────────────────
  poll: {
    orders: 4000,
    games: 1500,
    kitchen: 3000,
  },

  // ── API base URL (empty = same origin) ────────────────────────────────
  apiBase: '',

  // ── Currency ───────────────────────────────────────────────────────────
  currency: {
    symbol: 'Rs.',
    code: 'INR',
  },
};

