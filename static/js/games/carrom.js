/**
 * ChaiChowk – Carrom Board (Interactive Canvas Physics Solo vs Cafe Champ Bot)
 * Zero emojis, 100% vector canvas rendering, roasted copper aesthetic.
 */

export class CarromGame {
  constructor(container, options = {}) {
    this.container = container;
    this.onExit = options.onExit || (() => {});
    this.onWin = options.onWin || (() => {});
    this.onChallenge = options.onChallenge || null;
    this.multiplayer = options.multiplayer || false;
    this.playerRole = options.playerRole || 'challenger'; // 'challenger' | 'opponent'
    this.challengerName = options.challengerName || 'You (Player)';
    this.opponentName = options.opponentName || 'Cafe Champ Bot';
    this.onMove = options.onMove || (() => {});

    this.width = 360;
    this.height = 360;
    this.playerScore = 0;
    this.botScore = 0;
    this.turn = 'player'; // 'player' (Challenger) | 'bot' (Opponent)
    this.shotsRemaining = 10;
    this.gameOver = false;
    this.statusMessage = this.isMyTurn()
      ? 'Your shot! Position striker and drag back to aim.'
      : `Waiting for ${this.getOpponentDisplayName()}...`;
    this.isDragging = false;
    this.dragStart = { x: 0, y: 0 };
    this.dragCurrent = { x: 0, y: 0 };
    this.animating = false;

    this.pocketRadius = 20;
    this.pockets = [
      { x: 26, y: 26 },
      { x: 334, y: 26 },
      { x: 26, y: 334 },
      { x: 334, y: 334 },
    ];

    this.strikerBaselineY = 300;
    this.strikerX = 180;
    this.strikerRadius = 14;

    this.initPieces();
    this.render();
  }

  getPlayerDisplayName() {
    if (!this.multiplayer) return 'You (Player)';
    return this.playerRole === 'challenger' ? this.challengerName : this.opponentName;
  }

  getOpponentDisplayName() {
    if (!this.multiplayer) return 'Cafe Champ Bot';
    return this.playerRole === 'challenger' ? this.opponentName : this.challengerName;
  }

  isMyTurn() {
    if (!this.multiplayer) {
      return this.turn === 'player';
    }
    return this.playerRole === 'challenger' ? this.turn === 'player' : this.turn === 'bot';
  }

  syncRemoteState(state, currentTurnRole) {
    if (!state) return;
    if (state.pieces) {
      this.pieces = state.pieces.map((p) => ({
        ...p,
        vx: 0,
        vy: 0,
        r: p.r || 9.5,
      }));
    }
    if (typeof state.playerScore === 'number') this.playerScore = state.playerScore;
    if (typeof state.botScore === 'number') this.botScore = state.botScore;
    if (typeof state.shotsRemaining === 'number') this.shotsRemaining = state.shotsRemaining;
    if (state.turn) this.turn = state.turn;
    else if (currentTurnRole) {
      this.turn = currentTurnRole === 'challenger' ? 'player' : 'bot';
    }
    if (state.statusMessage) this.statusMessage = state.statusMessage;
    if (state.gameOver !== undefined) this.gameOver = state.gameOver;
    this.render();
  }

  initPieces() {
    this.pieces = [];
    const cx = 180;
    const cy = 180;
    const r = 9.5;

    // Red Queen in center
    this.pieces.push({ id: 'queen', type: 'queen', x: cx, y: cy, vx: 0, vy: 0, r: 10, color: '#C4533F', points: 25 });

    // Inner circle of 6 alternating white/black pieces
    const angleStep = (Math.PI * 2) / 6;
    for (let i = 0; i < 6; i++) {
      const a = i * angleStep;
      const dist = 22;
      const isWhite = i % 2 === 0;
      this.pieces.push({
        id: `p_${i}`,
        type: isWhite ? 'white' : 'black',
        x: cx + Math.cos(a) * dist,
        y: cy + Math.sin(a) * dist,
        vx: 0,
        vy: 0,
        r,
        color: isWhite ? '#F4EBDD' : '#2A211B',
        points: isWhite ? 10 : 5,
      });
    }

    // Striker
    this.striker = {
      x: this.strikerX,
      y: this.strikerBaselineY,
      vx: 0,
      vy: 0,
      r: this.strikerRadius,
      active: true,
    };
  }

  render() {
    this.container.innerHTML = `
      <div class="carrom-wrapper">
        <div class="carrom-score-header">
          <div class="carrom-score-card">
            <span class="text-xs text-muted block">${this.getPlayerDisplayName()}</span>
            <span class="carrom-score-val text-copper" id="carrom-p-score">${this.playerScore}</span>
          </div>
          <div class="carrom-info-center">
            <span class="carrom-turn-label" id="carrom-turn-text">${this.statusMessage}</span>
            <span class="carrom-shots-badge">Shots: ${this.shotsRemaining}</span>
          </div>
          <div class="carrom-score-card">
            <span class="text-xs text-muted block">${this.getOpponentDisplayName()}</span>
            <span class="carrom-score-val text-sage" id="carrom-b-score">${this.botScore}</span>
          </div>
        </div>

        <div class="carrom-canvas-container">
          <canvas id="carrom-canvas" width="${this.width}" height="${this.height}"></canvas>
        </div>

        <div class="carrom-controls-bar">
          <div class="striker-slider-group">
            <span class="text-xs text-muted">Striker Position:</span>
            <input type="range" id="striker-pos-slider" min="60" max="300" value="${this.strikerX}" ${!this.isMyTurn() || this.animating ? 'disabled' : ''}>
          </div>
          <div class="flex gap-2">
            ${!this.multiplayer ? `
              <button class="btn btn-primary btn-sm" id="carrom-challenge-btn">
                <svg width="14" height="14"><use href="#icon-zap"/></svg>
                <span>Challenge Player</span>
              </button>
            ` : ''}
            <button class="btn btn-secondary btn-sm" id="carrom-restart-btn">
              <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
              <span>Reset</span>
            </button>
            <button class="btn btn-ghost btn-sm" id="carrom-exit-btn">Exit</button>
          </div>
        </div>
      </div>
    `;

    this.canvas = this.container.querySelector('#carrom-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.slider = this.container.querySelector('#striker-pos-slider');

    this.bindEvents();
    this.drawBoard();
  }

  bindEvents() {
    this.container.querySelector('#carrom-challenge-btn')?.addEventListener('click', () => {
      if (this.onChallenge) {
        this.onChallenge('carrom');
      }
    });

    this.slider?.addEventListener('input', (e) => {
      if (!this.isMyTurn() || this.animating) return;
      this.strikerX = parseFloat(e.target.value);
      this.striker.x = this.strikerX;
      this.drawBoard();
    });

    const getPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      return {
        x: (clientX - rect.left) * (this.width / rect.width),
        y: (clientY - rect.top) * (this.height / rect.height),
      };
    };

    const onStart = (e) => {
      if (!this.isMyTurn() || this.animating || this.gameOver) return;
      const pos = getPos(e);
      const dist = Math.hypot(pos.x - this.striker.x, pos.y - this.striker.y);
      if (dist < 35) {
        this.isDragging = true;
        this.dragStart = { x: this.striker.x, y: this.striker.y };
        this.dragCurrent = pos;
      }
    };

    const onMove = (e) => {
      if (!this.isDragging) return;
      this.dragCurrent = getPos(e);
      this.drawBoard();
    };

    const onEnd = () => {
      if (!this.isDragging) return;
      this.isDragging = false;
      const dx = this.dragStart.x - this.dragCurrent.x;
      const dy = this.dragStart.y - this.dragCurrent.y;
      const power = Math.hypot(dx, dy);

      if (power > 6) {
        const speed = Math.min(power * 0.18, 16);
        const angle = Math.atan2(dy, dx);
        this.fireStriker(Math.cos(angle) * speed, Math.sin(angle) * speed);
      } else {
        this.drawBoard();
      }
    };

    this.canvas.addEventListener('mousedown', onStart);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);

    this.canvas.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);

    this.container.querySelector('#carrom-restart-btn')?.addEventListener('click', () => {
      this.playerScore = 0;
      this.botScore = 0;
      this.shotsRemaining = 10;
      this.gameOver = false;
      this.turn = 'player';
      this.statusMessage = 'Your shot! Position striker and drag back to aim.';
      this.initPieces();
      this.render();
    });

    this.container.querySelector('#carrom-exit-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }

  drawBoard() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Board wood rim
    ctx.fillStyle = '#2A211B';
    ctx.fillRect(0, 0, this.width, this.height);

    // Inner playing surface
    ctx.fillStyle = '#EBDDC9';
    ctx.fillRect(16, 16, this.width - 32, this.height - 32);

    // Decorative center rings
    ctx.strokeStyle = 'rgba(200, 119, 62, 0.4)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(180, 180, 40, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(180, 180, 12, 0, Math.PI * 2);
    ctx.stroke();

    // Baseline for Player
    ctx.strokeStyle = 'rgba(200, 119, 62, 0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(50, this.strikerBaselineY);
    ctx.lineTo(310, this.strikerBaselineY);
    ctx.stroke();

    // Baseline circles
    [50, 310].forEach((bx) => {
      ctx.beginPath();
      ctx.arc(bx, this.strikerBaselineY, 10, 0, Math.PI * 2);
      ctx.stroke();
    });

    // Pockets
    this.pockets.forEach((p) => {
      ctx.fillStyle = '#14100D';
      ctx.beginPath();
      ctx.arc(p.x, p.y, this.pocketRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#2A211B';
      ctx.lineWidth = 2;
      ctx.stroke();
    });

    // Draw pieces
    this.pieces.forEach((p) => {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = p.type === 'white' ? '#BFB3A3' : '#3E3129';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });

    // Draw Striker
    if (this.striker.active) {
      ctx.fillStyle = '#C8773E';
      ctx.beginPath();
      ctx.arc(this.striker.x, this.striker.y, this.striker.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#F4EBDD';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Striker inner ring
      ctx.strokeStyle = '#DE8B50';
      ctx.beginPath();
      ctx.arc(this.striker.x, this.striker.y, 6, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Aiming vector line while dragging
    if (this.isDragging) {
      const dx = this.dragStart.x - this.dragCurrent.x;
      const dy = this.dragStart.y - this.dragCurrent.y;
      const angle = Math.atan2(dy, dx);
      const aimLen = Math.min(Math.hypot(dx, dy) * 1.8, 120);

      ctx.strokeStyle = '#C8773E';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(this.striker.x, this.striker.y);
      ctx.lineTo(this.striker.x + Math.cos(angle) * aimLen, this.striker.y + Math.sin(angle) * aimLen);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  fireStriker(vx, vy) {
    this.animating = true;
    this.striker.vx = vx;
    this.striker.vy = vy;

    if (this.turn === 'player') {
      this.shotsRemaining = Math.max(0, this.shotsRemaining - 1);
    }

    this.runPhysicsLoop();
  }

  runPhysicsLoop() {
    const minWall = 18;
    const maxWall = this.width - 18;
    let anyMoving = false;
    let pocketedInThisTurn = 0;

    // Move striker
    if (this.striker.active) {
      this.striker.x += this.striker.vx;
      this.striker.y += this.striker.vy;
      this.striker.vx *= 0.982;
      this.striker.vy *= 0.982;

      // Wall bounce
      if (this.striker.x - this.striker.r < minWall) { this.striker.x = minWall + this.striker.r; this.striker.vx *= -0.8; }
      if (this.striker.x + this.striker.r > maxWall) { this.striker.x = maxWall - this.striker.r; this.striker.vx *= -0.8; }
      if (this.striker.y - this.striker.r < minWall) { this.striker.y = minWall + this.striker.r; this.striker.vy *= -0.8; }
      if (this.striker.y + this.striker.r > maxWall) { this.striker.y = maxWall - this.striker.r; this.striker.vy *= -0.8; }

      if (Math.hypot(this.striker.vx, this.striker.vy) > 0.12) anyMoving = true;
    }

    // Move pieces
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.982;
      p.vy *= 0.982;

      // Wall bounce
      if (p.x - p.r < minWall) { p.x = minWall + p.r; p.vx *= -0.8; }
      if (p.x + p.r > maxWall) { p.x = maxWall - p.r; p.vx *= -0.8; }
      if (p.y - p.r < minWall) { p.y = minWall + p.r; p.vy *= -0.8; }
      if (p.y + p.r > maxWall) { p.y = maxWall - p.r; p.vy *= -0.8; }

      // Pocket check
      for (const pocket of this.pockets) {
        if (Math.hypot(p.x - pocket.x, p.y - pocket.y) < this.pocketRadius) {
          pocketedInThisTurn += p.points;
          if (this.turn === 'player') this.playerScore += p.points;
          else this.botScore += p.points;
          this.pieces.splice(i, 1);
          break;
        }
      }

      if (Math.hypot(p.vx, p.vy) > 0.12) anyMoving = true;
    }

    // Collisions between striker and pieces
    if (this.striker.active) {
      this.pieces.forEach((p) => {
        this.resolveCollision(this.striker, p);
      });
    }

    // Collisions between pieces
    for (let i = 0; i < this.pieces.length; i++) {
      for (let j = i + 1; j < this.pieces.length; j++) {
        this.resolveCollision(this.pieces[i], this.pieces[j]);
      }
    }

    this.drawBoard();

    if (anyMoving) {
      requestAnimationFrame(() => this.runPhysicsLoop());
    } else {
      this.onPhysicsSettle(pocketedInThisTurn);
    }
  }

  resolveCollision(c1, c2) {
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const dist = Math.hypot(dx, dy);
    const minDist = c1.r + c2.r;

    if (dist < minDist && dist > 0) {
      const nx = dx / dist;
      const ny = dy / dist;
      const kx = c1.vx - c2.vx;
      const ky = c1.vy - c2.vy;
      const p = 2 * (nx * kx + ny * ky) / 2; // equal mass approximation

      c1.vx -= p * nx * 0.9;
      c1.vy -= p * ny * 0.9;
      c2.vx += p * nx * 0.9;
      c2.vy += p * ny * 0.9;

      // Positional separation
      const overlap = (minDist - dist) / 2;
      c1.x -= nx * overlap;
      c1.y -= ny * overlap;
      c2.x += nx * overlap;
      c2.y += ny * overlap;
    }
  }

  onPhysicsSettle(pocketedScore) {
    this.animating = false;

    // Reset striker
    this.striker.vx = 0;
    this.striker.vy = 0;
    this.striker.x = this.strikerX;
    this.striker.y = this.strikerBaselineY;

    // Update scoreboard
    const pEl = this.container.querySelector('#carrom-p-score');
    const bEl = this.container.querySelector('#carrom-b-score');
    if (pEl) pEl.textContent = this.playerScore;
    if (bEl) bEl.textContent = this.botScore;

    if (this.pieces.length === 0 || this.shotsRemaining <= 0) {
      this.gameOver = true;
      if (this.playerScore >= this.botScore) {
        this.statusMessage = 'Game Over! You won the Carrom match!';
        this.onWin('Carrom Champion Coupon (10% off)!');
      } else {
        this.statusMessage = 'Game Over! Opponent scored higher.';
      }
      this.render();
      if (this.multiplayer) {
        this.onMove({
          pieces: this.pieces.map((p) => ({ id: p.id, type: p.type, x: p.x, y: p.y, points: p.points, color: p.color, r: p.r })),
          playerScore: this.playerScore,
          botScore: this.botScore,
          shotsRemaining: this.shotsRemaining,
          turn: this.turn,
          statusMessage: this.statusMessage,
          game_over: true,
          winner: this.playerScore >= this.botScore ? 'challenger' : 'opponent',
        });
      }
      return;
    }

    // Switch turns or extra shot
    if (pocketedScore > 0) {
      this.statusMessage = `Nice pocket! Extra shot for ${this.turn === 'player' ? 'You' : 'Opponent'}!`;
    } else {
      this.turn = this.turn === 'player' ? 'bot' : 'player';
      this.statusMessage = this.isMyTurn()
        ? 'Your shot! Drag back to strike.'
        : `Waiting for ${this.getOpponentDisplayName()}...`;
    }

    this.render();

    if (this.multiplayer) {
      this.onMove({
        pieces: this.pieces.map((p) => ({ id: p.id, type: p.type, x: p.x, y: p.y, points: p.points, color: p.color, r: p.r })),
        playerScore: this.playerScore,
        botScore: this.botScore,
        shotsRemaining: this.shotsRemaining,
        turn: this.turn,
        statusMessage: this.statusMessage,
        game_over: false,
        winner: null,
      });
      return;
    }

    if (this.turn === 'bot') {
      setTimeout(() => this.triggerBotTurn(), 700);
    }
  }

  triggerBotTurn() {
    if (this.gameOver || this.pieces.length === 0) return;

    // Bot picks random target piece
    const target = this.pieces[Math.floor(Math.random() * this.pieces.length)];
    const dx = target.x - this.striker.x;
    const dy = target.y - this.striker.y;
    const dist = Math.hypot(dx, dy);

    const speed = 10 + Math.random() * 4;
    const vx = (dx / dist) * speed;
    const vy = (dy / dist) * speed;

    this.fireStriker(vx, vy);
  }
}

