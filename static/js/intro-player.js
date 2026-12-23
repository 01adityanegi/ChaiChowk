

import { CONFIG } from './config.js';
import { getTableNumber } from './api.js';

class IntroPlayer {
  constructor() {
    this.canvas = document.getElementById('intro-canvas');
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');

    this.container = document.getElementById('intro-container');
    this.scrollTrack = document.getElementById('intro-scroll-track');
    this.captionsOverlay = document.getElementById('intro-captions-overlay');
    this.captionTitle = document.getElementById('intro-caption-title') || document.getElementById('intro-caption-text');
    this.captionSubtitle = document.getElementById('intro-caption-subtitle');
    this.progressBar = document.getElementById('intro-progress-bar');
    this.loader = document.getElementById('intro-loader');
    this.loaderProgress = document.getElementById('intro-loader-progress');
    this.loaderLabel = document.getElementById('intro-loader-label');
    this.hotspotContainer = document.getElementById('intro-hotspot-container');
    this.openMenuBtn = document.getElementById('intro-open-menu-btn');
    this.skipBtn = document.getElementById('intro-skip-btn');
    this.replayBtn = document.getElementById('replay-intro-btn');
    this.tableBadgeText = document.getElementById('intro-table-text');
    this.scanBtn = document.getElementById('front-scan-qr-btn');

    this.cfg = CONFIG.intro;
    this.frameCount = this.cfg.frameCount || 300;
    this.targetProgress = 0;
    this.currentProgress = 0;
    this.animationFrameId = null;

    // Cache of loaded images & in-flight requests
    this.framesMap = new Map();
    this.loadingFrames = new Set();
    this.isTransitioning = false;
    this.hasSuccessfullyRendered = false;

    // Real cafe photograph fallbacks (loaded lazily only when intro actually runs)
    this.realFallbackImage = new Image();
    this.realFallbackImage.onload = () => {
      if (!this.hasSuccessfullyRendered) {
        this.renderFrame(this.currentProgress);
      }
    };

    this.realPosterImage = new Image();
    this.realPosterImage.onload = () => {
      if (!this.hasSuccessfullyRendered) {
        this.renderFrame(this.currentProgress);
      }
    };

    this.lastW = 0;
    this.lastH = 0;

    this.init();
  }

  async init() {
    // 1. Check table number from URL / stored session
    const tableNum = getTableNumber();
    if (this.tableBadgeText) {
      this.tableBadgeText.textContent = tableNum ? `Table ${tableNum}` : 'Welcome';
    }

    // 2. Set scroll track height (4 full viewport heights for a natural, complete scroll travel)
    this.updateTrackHeight();

    // 3. Setup Canvas size & resize listeners
    this.handleResize();
    window.addEventListener('resize', () => {
      this.updateTrackHeight();
      this.handleResize();
    }, { passive: true });

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        this.updateTrackHeight();
        this.handleResize();
      }, { passive: true });
    }

    // 4. Setup Controls (Always attach so Replay Intro button is ready!)
    this.setupControls();

    // 5. Smart skip: if user already saw intro in this session, came to /menu, or scanned a table QR (?table=N)
    const isDirectMenu = window.location.pathname.startsWith('/menu') || Boolean(tableNum);
    const introSeen = sessionStorage.getItem('cc_intro_seen');
    if (introSeen === '1' || isDirectMenu) {
      this.finishIntro(true); // instant skip
      return;
    }

    // Immediate render attempt
    this.renderFrame(0);

    // 6. Defer heavy frame & fallback preloading until after window.load so browser tab spinner stops immediately
    const startAssets = async () => {
      this.realFallbackImage.src = '/static/images/cafe-interior.jpg';
      this.realPosterImage.src = '/static/images/cafe-poster.jpg';
      await this.preloadMilestoneFrames();
      this.startLoop();
    };

    if (document.readyState === 'complete') {
      startAssets();
    } else {
      window.addEventListener('load', startAssets, { once: true });
    }
  }

  updateTrackHeight() {
    if (!this.scrollTrack) return;
    const isMobile = window.innerWidth <= 768;
    const multiplier = isMobile ? 3.8 : 4.5;
    const vh = window.innerHeight || 800;
    const trackHeight = Math.round(vh * multiplier);
    this.scrollTrack.style.height = `${trackHeight}px`;
  }

  handleResize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2); // Cap at 2 to protect mobile GPU memory
    const width = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;

    // Prevent re-rendering on minor address bar height shifts
    if (this.lastW === width && Math.abs((this.lastH || 0) - height) < 35) {
      return;
    }
    this.lastW = width;
    this.lastH = height;

    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;

    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = 'high';

    this.renderFrame(this.currentProgress);
  }

  setupControls() {
    // ── 1. Native Scroll-Driven Progress ──────────────────────
    const onScroll = () => {
      if (this.isTransitioning) return;
      const scrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
      const trackH = this.scrollTrack?.offsetHeight || 0;
      const docH = document.documentElement.scrollHeight || trackH;
      const scrollableHeight = Math.max(trackH, docH);
      const vh = window.innerHeight || 800;
      const maxScroll = Math.max(1, scrollableHeight - vh);

      this.targetProgress = Math.min(1, Math.max(0, scrollTop / maxScroll));
    };

    window.addEventListener('scroll', onScroll, { passive: true });

    // ── 2. Keyboard Navigation (Arrow Keys & Space) ───────────
    window.addEventListener('keydown', (e) => {
      if (this.isTransitioning) return;
      const trackH = this.scrollTrack?.offsetHeight || (window.innerHeight * 4);
      const maxScroll = Math.max(1, trackH - window.innerHeight);
      const step = maxScroll * 0.10;

      if (['ArrowDown', 'ArrowRight', ' '].includes(e.key)) {
        window.scrollBy({ top: step, behavior: 'auto' });
      } else if (['ArrowUp', 'ArrowLeft'].includes(e.key)) {
        window.scrollBy({ top: -step, behavior: 'auto' });
      }
    });

    // ── 3. Buttons ───────────────────────────────────────────
    this.skipBtn?.addEventListener('click', () => this.finishIntro());
    this.openMenuBtn?.addEventListener('click', () => this.finishIntro());
    this.scanBtn?.addEventListener('click', () => {
      this.finishIntro(true);
      const qrModal = document.getElementById('qr-scanner-modal');
      if (qrModal) qrModal.hidden = false;
      if (window.qrScanner) window.qrScanner.open();
    });
    this.replayBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      this.replayIntro();
    });
  }

  getFrameUrl(index) {
    const padded = String(index).padStart(this.cfg.framePadding || 3, '0');
    const isMobile = window.innerWidth <= (this.cfg.mobileBreak || 768);
    const pattern = isMobile ? this.cfg.pathMobile : this.cfg.pathDesktop;
    return pattern.replace('{n}', padded);
  }

  requestFrame(index) {
    if (this.framesMap.has(index) || this.loadingFrames.has(index)) return;
    this.loadingFrames.add(index);

    const img = new Image();
    img.onload = () => {
      this.loadingFrames.delete(index);
      this.framesMap.set(index, img);

      // If user is currently looking near this frame, re-render immediately
      const currentIdx = Math.max(1, Math.min(this.frameCount, Math.round(this.currentProgress * (this.frameCount - 1)) + 1));
      if (Math.abs(currentIdx - index) <= 4) {
        this.renderFrame(this.currentProgress);
      }
    };
    img.onerror = () => {
      this.loadingFrames.delete(index);
    };
    img.src = this.getFrameUrl(index);
  }

  async preloadMilestoneFrames() {
    // Load frame 1 first
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        this.framesMap.set(1, img);
        this.renderFrame(0);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = this.getFrameUrl(1);
    });

    // Key milestone frames spanning all 5 chapters (never blocks main thread)
    const milestones = [1, 25, 60, 95, 135, 175, 210, 245, 275, 300];
    let loaded = 0;
    const total = milestones.length;

    const timer = setTimeout(() => this.hideLoader(), 600);

    await Promise.allSettled(
      milestones.map((idx) => {
        return new Promise((resolve) => {
          if (this.framesMap.has(idx)) {
            loaded++;
            return resolve();
          }
          const img = new Image();
          img.onload = () => {
            this.framesMap.set(idx, img);
            loaded++;
            this.updateLoader(loaded / total);
            resolve();
          };
          img.onerror = () => {
            loaded++;
            resolve();
          };
          img.src = this.getFrameUrl(idx);
        });
      })
    );

    clearTimeout(timer);
    this.hideLoader();
  }

  pruneDistantFrames(currentFrameIdx) {
    const isMobile = window.innerWidth <= 768;
    const maxCache = isMobile ? 35 : 80;
    if (this.framesMap.size <= maxCache) return;

    // Prune frames furthest from current index
    const sorted = Array.from(this.framesMap.keys()).sort(
      (a, b) => Math.abs(b - currentFrameIdx) - Math.abs(a - currentFrameIdx)
    );

    while (this.framesMap.size > maxCache && sorted.length > 0) {
      const removeIdx = sorted.shift();
      this.framesMap.delete(removeIdx);
    }
  }

  updateLoader(ratio) {
    const clamped = Math.min(1, Math.max(0, ratio));
    if (this.loaderProgress) {
      const full = 125.6; // 2 * pi * 20
      this.loaderProgress.style.strokeDashoffset = `${full - clamped * full}`;
    }
    if (this.loaderLabel) {
      const percent = Math.round(clamped * 100);
      this.loaderLabel.textContent = `Welcome to Chai Chowk (${percent}%)...`;
    }
  }

  hideLoader() {
    if (this.loader) {
      this.loader.classList.add('fade-out');
      setTimeout(() => {
        if (this.loader) this.loader.style.display = 'none';
      }, 350);
    }
  }

  startLoop() {
    const loop = () => {
      if (this.isTransitioning) return;

      // Lerp smoothing: progress += (target - progress) * lerpFactor
      const diff = this.targetProgress - this.currentProgress;
      const lerp = 0.22;
      this.currentProgress += diff * lerp;

      // Render if progress changed OR if an image hasn't successfully drawn yet
      if (Math.abs(diff) > 0.0001 || !this.hasSuccessfullyRendered) {
        const drawn = this.renderFrame(this.currentProgress);
        if (drawn) {
          this.hasSuccessfullyRendered = true;
        }
        this.updateOverlays(this.currentProgress);
      }

      // Finish intro when user scrolls to the absolute end of the intro track
      if (this.targetProgress >= 0.99 && this.currentProgress >= 0.98 && !this.isTransitioning && this.hasSuccessfullyRendered) {
        this.finishIntro();
        return;
      }

      this.animationFrameId = requestAnimationFrame(loop);
    };

    this.animationFrameId = requestAnimationFrame(loop);
  }

  renderFrame(progress) {
    if (!this.ctx || !this.canvas) return false;
    const width = window.visualViewport ? window.visualViewport.width : window.innerWidth;
    const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;

    let frame = null;
    const frameIdx = Math.max(1, Math.min(this.frameCount, Math.round(progress * (this.frameCount - 1)) + 1));

    if (this.framesMap.size > 0) {
      frame = this.framesMap.get(frameIdx);

      // Nearest loaded frame fallback
      if (!frame) {
        let bestDist = Infinity;
        for (const [idx, f] of this.framesMap.entries()) {
          const dist = Math.abs(idx - frameIdx);
          if (dist < bestDist) {
            bestDist = dist;
            frame = f;
          }
        }
      }

      // Stream / buffer nearby frames dynamically around current position
      this.requestFrame(frameIdx);
      if (frameIdx + 1 <= this.frameCount) this.requestFrame(frameIdx + 1);
      if (frameIdx - 1 >= 1) this.requestFrame(frameIdx - 1);

      // Safe prune without crashing
      this.pruneDistantFrames(frameIdx);
    }

    if (frame) {
      const ok = this.drawCover(frame, width, height);
      if (ok) return true;
    }

    if (this.realFallbackImage && this.realFallbackImage.complete && this.realFallbackImage.naturalWidth > 0) {
      const ok = this.drawCover(this.realFallbackImage, width, height);
      if (ok) return true;
    }

    if (this.realPosterImage && this.realPosterImage.complete && this.realPosterImage.naturalWidth > 0) {
      const ok = this.drawCover(this.realPosterImage, width, height);
      if (ok) return true;
    }

    return false;
  }

  drawCover(img, width, height) {
    if (!img) return false;
    const imgW = img.width || img.naturalWidth;
    const imgH = img.height || img.naturalHeight;
    if (!imgW || !imgH) return false;

    const imgRatio = imgW / imgH;
    const canvasRatio = width / height;
    let renderW, renderH, offsetX, offsetY;

    if (canvasRatio > imgRatio) {
      renderW = width;
      renderH = width / imgRatio;
      offsetX = 0;
      offsetY = (height - renderH) / 2;
    } else {
      renderH = height;
      renderW = height * imgRatio;
      offsetX = (width - renderW) / 2;
      offsetY = 0;
    }

    try {
      this.ctx.clearRect(0, 0, width, height);
      this.ctx.drawImage(img, offsetX, offsetY, renderW, renderH);
      return true;
    } catch {
      return false;
    }
  }

  updateOverlays(progress) {
    // 1. Progress rail
    if (this.progressBar) {
      this.progressBar.style.width = `${Math.round(progress * 100)}%`;
    }

    // 2. Story chapters
    if (this.captionsOverlay && this.cfg.chapters) {
      const activeChapter = this.cfg.chapters.find(
        (ch) => progress >= ch.from && progress <= ch.to
      );

      if (activeChapter) {
        const titleText = activeChapter.title || activeChapter.text || '';
        const subtitleText = activeChapter.subtitle || '';
        const align = activeChapter.align || 'center';

        if (this.captionTitle && this.captionTitle.textContent !== titleText) {
          this.captionTitle.textContent = titleText;
        }
        if (this.captionSubtitle) {
          this.captionSubtitle.textContent = subtitleText;
          this.captionSubtitle.style.display = subtitleText ? 'block' : 'none';
        }

        this.captionsOverlay.className = `intro-captions-overlay align-${align} visible`;
      } else {
        this.captionsOverlay.classList.remove('visible');
      }
    }

    // 3. Hotspot CTA at final chapter
    const threshold = this.cfg.hotspotThreshold || 0.90;
    if (this.hotspotContainer) {
      this.hotspotContainer.hidden = progress < threshold;
    }
  }

  finishIntro(instant = false) {
    if (this.isTransitioning) return;
    this.isTransitioning = true;
    sessionStorage.setItem('cc_intro_seen', '1');

    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
    }

    const intro = this.container;
    const menu = document.getElementById('menu-container');

    if (instant) {
      if (intro) intro.style.display = 'none';
      if (menu) menu.hidden = false;
      window.scrollTo(0, 0);
      window.dispatchEvent(new CustomEvent('chaichowk:intro-completed'));
      return;
    }

    // Smooth cinematic zoom and crossfade
    if (intro) {
      intro.style.transition = 'opacity 450ms cubic-bezier(.16,1,.3,1), transform 450ms ease';
      intro.style.opacity = '0';
      intro.style.transform = 'scale(1.04)';
    }

    setTimeout(() => {
      if (intro) intro.style.display = 'none';
      if (menu) {
        menu.hidden = false;
        menu.style.opacity = '0';
        menu.style.transition = 'opacity 350ms ease';
        requestAnimationFrame(() => {
          menu.style.opacity = '1';
        });
      }
      window.scrollTo(0, 0);
      window.dispatchEvent(new CustomEvent('chaichowk:intro-completed'));
    }, 420);
  }

  async replayIntro() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
    }
    this.isTransitioning = false;
    this.targetProgress = 0;
    this.currentProgress = 0;
    this.hasSuccessfullyRendered = false;

    const intro = this.container;
    const menu = document.getElementById('menu-container');

    if (menu) {
      menu.hidden = true;
    }

    if (intro) {
      intro.style.display = 'block';
      intro.style.transition = 'opacity 300ms ease';
      intro.style.transform = 'none';
      intro.style.opacity = '1';
    }

    if (this.loader) {
      this.loader.style.display = 'none';
    }

    if (this.hotspotContainer) {
      this.hotspotContainer.hidden = true;
    }

    this.updateTrackHeight();
    window.scrollTo({ top: 0, behavior: 'instant' });
    this.handleResize();

    if (this.framesMap.size === 0) {
      await this.preloadMilestoneFrames();
    }

    this.startLoop();
  }
}

// Safe auto-instantiation
function initIntro() {
  if (!window.introPlayer) {
    window.introPlayer = new IntroPlayer();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initIntro);
} else {
  initIntro();
}

export { IntroPlayer };
