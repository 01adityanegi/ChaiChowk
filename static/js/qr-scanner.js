/**
 * ChaiChowk – Front QR Scanner
 * Real-time camera viewfinder, BarcodeDetector API, jsQR canvas fallback,
 * mobile camera capture, and manual table selection.
 * Secure: Manual table switching is disabled; tables must be unlocked by scanning.
 */

import { showToast, resetClientState, setTableNumber } from './api.js';

class QRScanner {
  constructor() {
    this.modal = document.getElementById('qr-scanner-modal');
    this.viewfinderBox = document.getElementById('scanner-viewfinder-box');
    this.video = document.getElementById('scanner-video');
    this.canvas = document.getElementById('scanner-canvas');
    this.statusEl = document.getElementById('scanner-status');
    this.loadingIndicator = document.getElementById('scanner-loading-indicator');
    this.loadingText = document.getElementById('scanner-loading-text');
    this.cameraInput = document.getElementById('scanner-camera-input');
    this.fileInput = document.getElementById('scanner-file-input');
    this.closeBtn = document.getElementById('qr-scanner-close-btn');

    this.stream = null;
    this.animId = null;
    this.isScanning = false;
    this.barcodeDetector = null;

    this.init();
  }

  isMobileDevice() {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
      || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  async init() {
    if ('BarcodeDetector' in window) {
      try {
        const formats = await BarcodeDetector.getSupportedFormats();
        if (formats.includes('qr_code')) {
          this.barcodeDetector = new BarcodeDetector({ formats: ['qr_code'] });
        }
      } catch (e) {
        console.warn('BarcodeDetector fallback to jsQR', e);
      }
    }

    this.bindEvents();
  }

  bindEvents() {
    // Event delegation so dynamically rendered buttons (scan gate, cleaning state) always work
    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-action="open-scanner"], #front-scan-qr-btn, #open-scan-gate-btn, #cleaning-scan-another-btn');
      if (trigger) {
        e.preventDefault();
        this.open();
      }
    });

    this.closeBtn?.addEventListener('click', () => this.close());
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });

    // Camera & file inputs (delegated for dynamic scan-gate inputs as well)
    this.cameraInput?.addEventListener('change', (e) => this.handleFileUpload(e));
    this.fileInput?.addEventListener('change', (e) => this.handleFileUpload(e));
    document.addEventListener('change', (e) => {
      if (e.target && (e.target.id === 'scan-gate-file-input' || e.target.id === 'scan-gate-camera-input')) {
        this.handleFileUpload(e);
      }
    });
  }

  open() {
    if (!this.modal) return;
    this.modal.hidden = false;
    this.isScanning = true;

    const hasGetUserMedia = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    if (!hasGetUserMedia) {
      // Plain HTTP LAN on mobile: WebRTC getUserMedia requires HTTPS.
      // Hide empty black viewfinder and immediately launch native phone camera synchronously inside user gesture.
      if (this.viewfinderBox) this.viewfinderBox.hidden = true;
      if (this.loadingIndicator) this.loadingIndicator.style.display = 'none';
      if (this.statusEl) {
        this.statusEl.textContent = 'Tap "Open Phone Camera" below to scan your table QR code.';
      }
      if (this.isMobileDevice() && this.cameraInput) {
        try {
          this.cameraInput.click();
        } catch (err) {
          console.warn('Auto-trigger camera input blocked:', err);
        }
      }
      return;
    }

    if (this.viewfinderBox) this.viewfinderBox.hidden = false;
    if (this.statusEl) this.statusEl.textContent = 'Align Table QR Code within frame';
    if (this.loadingIndicator) this.loadingIndicator.style.display = 'flex';
    if (this.loadingText) this.loadingText.textContent = 'Starting Camera...';

    this.startCamera();
  }

  close() {
    if (!this.modal) return;
    this.modal.hidden = true;
    this.isScanning = false;
    this.stopCamera();
  }

  async startCamera() {
    if (this.stream) return;
    const hasGetUserMedia = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    if (!hasGetUserMedia) {
      // Over plain HTTP LAN (e.g. http://192.168.x.x on mobile), browser WebRTC requires HTTPS
      if (this.loadingIndicator) this.loadingIndicator.style.display = 'none';
      if (this.statusEl) {
        this.statusEl.textContent = 'Tap "Take Photo with Camera" or select table below';
      }
      return;
    }

    try {
      let stream = null;
      try {
        // Try environment (back) camera first without overly strict resolution constraints
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      } catch (err1) {
        // Fallback to any camera available (front webcam on laptop / Mac)
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      this.stream = stream;
      if (this.video) {
        this.video.setAttribute('playsinline', '');
        this.video.setAttribute('webkit-playsinline', '');
        this.video.setAttribute('autoplay', '');
        this.video.muted = true;
        this.video.srcObject = stream;
        await this.video.play();
        if (this.loadingIndicator) this.loadingIndicator.style.display = 'none';
        if (this.statusEl) this.statusEl.textContent = 'Align Table QR Code within frame';
        this.scanLoop();
      }
    } catch (err) {
      console.warn('Camera stream could not start:', err);
      if (this.loadingIndicator) this.loadingIndicator.style.display = 'none';
      if (this.viewfinderBox) this.viewfinderBox.hidden = true;
      if (this.statusEl) {
        this.statusEl.textContent = 'Live camera unavailable – Tap "Open Phone Camera" below to scan.';
      }
    }
  }

  stopCamera() {
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
  }

  async scanLoop() {
    if (!this.isScanning || !this.video) return;

    if (this.video.readyState === this.video.HAVE_ENOUGH_DATA) {
      // 1. Try native BarcodeDetector if available
      if (this.barcodeDetector) {
        try {
          const barcodes = await this.barcodeDetector.detect(this.video);
          if (barcodes.length > 0 && barcodes[0].rawValue) {
            this.handleScannedValue(barcodes[0].rawValue);
            return;
          }
        } catch {
          // Fall through to jsQR
        }
      }

      // 2. Fallback to jsQR canvas decode
      if (window.jsQR && this.canvas) {
        const vWidth = this.video.videoWidth || 640;
        const vHeight = this.video.videoHeight || 480;
        this.canvas.width = vWidth;
        this.canvas.height = vHeight;
        const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(this.video, 0, 0, vWidth, vHeight);
          const imgData = ctx.getImageData(0, 0, vWidth, vHeight);
          const code = window.jsQR(imgData.data, imgData.width, imgData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code && code.data) {
            this.handleScannedValue(code.data);
            return;
          }
        }
      }
    }

    this.animId = requestAnimationFrame(() => this.scanLoop());
  }

  async handleFileUpload(e) {
    const file = e.target?.files?.[0];
    if (!file) return;

    try {
      if (this.statusEl) this.statusEl.textContent = 'Analyzing QR code...';
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.src = objectUrl;
      await img.decode();
      URL.revokeObjectURL(objectUrl);

      // 1. Try BarcodeDetector
      if (this.barcodeDetector) {
        try {
          const barcodes = await this.barcodeDetector.detect(img);
          if (barcodes.length > 0 && barcodes[0].rawValue) {
            this.handleScannedValue(barcodes[0].rawValue);
            return;
          }
        } catch {}
      }

      // 2. Try jsQR canvas decode (downscale large mobile camera photos for fast, reliable detection)
      if (window.jsQR) {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        const sizes = [1024, 1600];

        for (const maxDim of sizes) {
          const scale = Math.min(1, maxDim / Math.max(origW, origH));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(origW * scale));
          c.height = Math.max(1, Math.round(origH * scale));
          const ctx = c.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(img, 0, 0, c.width, c.height);
            const imgData = ctx.getImageData(0, 0, c.width, c.height);
            const code = window.jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (code && code.data) {
              this.handleScannedValue(code.data);
              return;
            }
          }
          if (scale === 1) break;
        }
      }

      if (this.statusEl) {
        this.statusEl.textContent = 'Could not detect table QR. Try another photo or enter table number.';
      }
      showToast('Could not detect QR code in photo.', { type: 'error' });
    } catch (err) {
      console.error('File decode error:', err);
      if (this.statusEl) {
        this.statusEl.textContent = 'Error processing photo. Enter table number below.';
      }
      showToast('Error processing photo.', { type: 'error' });
    } finally {
      // Reset input value so same photo can be re-selected if needed
      if (e.target) e.target.value = '';
    }
  }

  handleScannedValue(text) {
    let tableNum = null;

    // Check URL parameter: ?table=N or /qr/N or table=N or pure table number
    const match = text.match(/[?&]table=(\d+)/i) || text.match(/\/qr\/(\d+)/i) || text.match(/table[:\s-]*(\d+)/i) || text.match(/\/(\d+)$/);
    if (match) {
      tableNum = parseInt(match[1], 10);
    } else {
      const pureNum = parseInt(text.trim(), 10);
      if (!isNaN(pureNum) && pureNum >= 1 && pureNum <= 30) {
        tableNum = pureNum;
      }
    }

    if (tableNum && tableNum >= 1 && tableNum <= 30) {
      this.onTableResolved(tableNum);
    } else {
      if (this.statusEl) this.statusEl.textContent = 'Scanned code is not a valid Chai Chowk table QR.';
      showToast('Invalid QR Code. Please scan the Chai Chowk table stand.', { type: 'error' });
      setTimeout(() => {
        if (this.isScanning) this.scanLoop();
      }, 1500);
    }
  }

  onTableResolved(tableNum) {
    this.isScanning = false;
    this.stopCamera();

    if ('vibrate' in navigator) {
      try {
        navigator.vibrate([40, 60, 40]);
      } catch {}
    }

    if (this.statusEl) this.statusEl.textContent = `Table ${tableNum} verified! Unlocking menu...`;
    showToast(`Table ${tableNum} verified! Opening your menu...`, { type: 'success' });

    // Enforce table security & cross-table isolation: clean client state and set table
    resetClientState(true);
    setTableNumber(tableNum);
    sessionStorage.setItem('cc_table_number', tableNum.toString());

    setTimeout(() => {
      this.close();
      window.location.href = `/?table=${tableNum}`;
    }, 450);
  }
}

// Safe instantiation (handles cases where DOM is already ready)
function initQRScanner() {
  if (!window.qrScanner) {
    window.qrScanner = new QRScanner();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initQRScanner);
} else {
  initQRScanner();
}

export { QRScanner };
