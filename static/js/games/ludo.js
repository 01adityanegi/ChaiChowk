/**
 * ChaiChowk – Ludo Star Sprint (Interactive Solo vs 3 Cafe Bots)
 * Zero emojis, 100% SVG piece rendering, roasted copper aesthetic.
 */

export class LudoGame {
  constructor(container, options = {}) {
    this.container = container;
    this.onExit = options.onExit || (() => {});
    this.onWin = options.onWin || (() => {});
    this.onChallenge = options.onChallenge || null;
    this.multiplayer = options.multiplayer || false;
    this.playerRole = options.playerRole || 'challenger'; // 'challenger' | 'opponent'
    this.challengerName = options.challengerName || 'You (Guest)';
    this.opponentName = options.opponentName || 'Opponent Guest';
    this.onMove = options.onMove || (() => {});
    this.myPlayerIndex = this.multiplayer && this.playerRole === 'opponent' ? 1 : 0;

    const p0Name = this.multiplayer ? this.challengerName : 'You (Guest)';
    const p1Name = this.multiplayer ? this.opponentName : 'Barista Bot';
    const isP1Bot = !this.multiplayer;

    // Players: 0 = Challenger (Copper), 1 = Opponent (Sage), 2 = Chef Bot (Amber), 3 = Chai Bot (Blue)
    this.players = [
      { id: 0, name: p0Name, color: '#C8773E', bg: 'rgba(200, 119, 62, 0.15)', pos: -1, isBot: this.multiplayer && this.playerRole === 'opponent' },
      { id: 1, name: p1Name, color: '#7C9A82', bg: 'rgba(124, 154, 130, 0.15)', pos: -1, isBot: isP1Bot || (this.multiplayer && this.playerRole === 'challenger') },
      { id: 2, name: 'Chef Bot', color: '#E0A93B', bg: 'rgba(224, 169, 59, 0.15)', pos: -1, isBot: true },
      { id: 3, name: 'Chai Bot', color: '#8A9BA8', bg: 'rgba(138, 155, 168, 0.15)', pos: -1, isBot: true },
    ];

    this.currentTurn = 0; // 0 = Challenger
    this.lastDice = 1;
    this.isRolling = false;
    this.statusMessage = this.isMyTurn() ? 'Your turn! Tap the dice to roll.' : `Waiting for ${this.players[this.currentTurn].name}...`;
    this.gameOver = false;
    this.trackLength = 24; // Circular sprint path; reaching 24 wins!

    this.render();
  }

  isMyTurn() {
    return this.currentTurn === this.myPlayerIndex;
  }

  syncRemoteState(state, currentTurnRole) {
    if (!state) return;
    if (state.players) {
      this.players.forEach((p, idx) => {
        if (state.players[idx]) p.pos = state.players[idx].pos;
      });
    }
    if (state.lastDice) this.lastDice = state.lastDice;
    if (typeof state.currentTurn === 'number') {
      this.currentTurn = state.currentTurn;
    } else if (currentTurnRole) {
      this.currentTurn = currentTurnRole === 'challenger' ? 0 : 1;
    }
    if (state.statusMessage) this.statusMessage = state.statusMessage;
    if (state.gameOver) this.gameOver = state.gameOver;
    this.render();
  }

  render() {
    this.container.innerHTML = `
      <div class="ludo-wrapper">
        <div class="ludo-header-bar">
          <div class="ludo-turn-info">
            <span class="ludo-turn-pill" style="border-color: ${this.players[this.currentTurn].color}; color: ${this.players[this.currentTurn].color};">
              ${this.players[this.currentTurn].name}'s Turn
            </span>
            <span class="ludo-status-text" id="ludo-status-text">${this.statusMessage}</span>
          </div>
        </div>

        <div class="ludo-board-card">
          <!-- 4 Home Bases -->
          <div class="ludo-bases-grid">
            ${this.players.map((p) => `
              <div class="ludo-base ${this.currentTurn === p.id ? 'active-turn' : ''}" style="background: ${p.bg}; border-color: ${p.color};">
                <span class="base-player-title" style="color: ${p.color};">${p.name}</span>
                <div class="base-token-slot">
                  <div class="ludo-token ${p.pos === -1 ? 'in-base' : 'on-track'}" style="background: ${p.color};">
                    <svg width="12" height="12" fill="var(--cream)"><use href="#icon-star"/></svg>
                  </div>
                </div>
                <span class="base-progress-label">${p.pos === -1 ? 'Base' : p.pos >= this.trackLength ? 'Won!' : `Step ${p.pos}/${this.trackLength}`}</span>
              </div>
            `).join('')}
          </div>

          <!-- Central Sprint Track -->
          <div class="ludo-track-strip" id="ludo-track-strip">
            ${this.renderTrack()}
          </div>
        </div>

        <!-- Dice & Actions Bar -->
        <div class="ludo-controls-panel">
          <div class="dice-roller-box">
            <button id="ludo-dice-btn" class="ludo-dice-btn ${this.isRolling ? 'rolling' : ''}" ${!this.isMyTurn() || this.isRolling || this.gameOver ? 'disabled' : ''} aria-label="Roll Dice">
              ${this.renderDiceSVG(this.lastDice)}
            </button>
            <span class="dice-number-banner">Rolled: <strong>${this.lastDice}</strong></span>
          </div>

          <div class="ludo-action-buttons flex gap-2 flex-wrap items-center">
            ${this.onChallenge && !this.multiplayer ? `
              <button class="btn btn-primary btn-sm" id="ludo-challenge-btn" title="Challenge another table to Ludo">
                <svg width="14" height="14"><use href="#icon-gamepad"/></svg>
                <span>Challenge Player</span>
              </button>
            ` : ''}
            <button class="btn btn-secondary btn-sm" id="ludo-restart-btn">
              <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
              <span>Restart</span>
            </button>
            <button class="btn btn-ghost btn-sm" id="ludo-exit-btn">Exit</button>
          </div>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  renderTrack() {
    let cells = '';
    for (let i = 0; i < this.trackLength; i++) {
      const tokensOnCell = this.players.filter((p) => p.pos === i);
      const isStar = i === 0 || i === 6 || i === 12 || i === 18;

      cells += `
        <div class="ludo-track-cell ${isStar ? 'star-cell' : ''}" data-step="${i}">
          ${isStar ? '<svg class="star-icon" width="8" height="8"><use href="#icon-star"/></svg>' : ''}
          <div class="tokens-layer">
            ${tokensOnCell.map((t) => `<div class="mini-token" style="background: ${t.color};" title="${t.name}"></div>`).join('')}
          </div>
          <span class="cell-num">${i + 1}</span>
        </div>
      `;
    }
    return cells;
  }

  renderDiceSVG(val) {
    const dotsMap = {
      1: [[12, 12]],
      2: [[8, 8], [16, 16]],
      3: [[7, 7], [12, 12], [17, 17]],
      4: [[8, 8], [16, 8], [8, 16], [16, 16]],
      5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
      6: [[8, 6], [8, 12], [8, 18], [16, 6], [16, 12], [16, 18]],
    };
    const dots = dotsMap[val] || dotsMap[1];

    return `
      <svg width="50" height="50" viewBox="0 0 24 24" class="dice-svg">
        <rect width="22" height="22" x="1" y="1" rx="4" fill="var(--bg-card)" stroke="var(--copper)" stroke-width="2"/>
        ${dots.map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="2" fill="var(--copper)"/>`).join('')}
      </svg>
    `;
  }

  bindEvents() {
    this.container.querySelector('#ludo-dice-btn')?.addEventListener('click', () => {
      if (!this.isMyTurn() || this.isRolling || this.gameOver) return;
      this.rollDice();
    });

    this.container.querySelector('#ludo-challenge-btn')?.addEventListener('click', () => {
      if (this.onChallenge) this.onChallenge('ludo');
    });

    this.container.querySelector('#ludo-restart-btn')?.addEventListener('click', () => {
      this.players.forEach((p) => (p.pos = -1));
      this.currentTurn = 0;
      this.lastDice = 1;
      this.isRolling = false;
      this.gameOver = false;
      this.statusMessage = 'New match started! Tap the dice to roll.';
      this.render();
    });

    this.container.querySelector('#ludo-exit-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }

  rollDice() {
    this.isRolling = true;
    this.render();

    let count = 0;
    const interval = setInterval(() => {
      this.lastDice = Math.floor(Math.random() * 6) + 1;
      const btn = this.container.querySelector('#ludo-dice-btn');
      if (btn) btn.innerHTML = this.renderDiceSVG(this.lastDice);
      count++;
      if (count > 7) {
        clearInterval(interval);
        this.isRolling = false;
        this.resolveRoll(this.lastDice);
      }
    }, 50);
  }

  resolveRoll(diceVal) {
    const player = this.players[this.currentTurn];

    if (player.pos === -1) {
      if (diceVal === 6) {
        player.pos = 0;
        this.statusMessage = `${player.name} rolled a 6 and stepped onto the track!`;
      } else {
        this.statusMessage = `${player.name} rolled a ${diceVal}. Needs a 6 to start!`;
      }
    } else {
      player.pos += diceVal;
      if (player.pos >= this.trackLength) {
        player.pos = this.trackLength;
        this.gameOver = true;
        this.statusMessage = `${player.name} reached Home and won the Ludo Sprint!`;
        if (player.id === 0) {
          this.onWin('Ludo Champion Coupon (Free Chai with Snacks)!');
        }
        this.render();
        return;
      } else {
        this.statusMessage = `${player.name} advanced to Step ${player.pos + 1}!`;

        // Check if knocking other player on non-safe tiles
        const isSafeTile = player.pos === 0 || player.pos === 6 || player.pos === 12 || player.pos === 18;
        if (!isSafeTile) {
          this.players.forEach((other) => {
            if (other.id !== player.id && other.pos === player.pos) {
              other.pos = -1;
              this.statusMessage += ` Knocked ${other.name} back to base!`;
            }
          });
        }
      }
    }

    // Pass turn unless rolled a 6
    if (diceVal !== 6) {
      this.currentTurn = (this.currentTurn + 1) % 4;
    } else {
      this.statusMessage += ' Bonus roll for rolling a 6!';
    }

    this.render();

    if (this.multiplayer && this.onMove) {
      this.onMove({
        players: this.players,
        currentTurn: this.currentTurn,
        lastDice: diceVal,
        statusMessage: this.statusMessage,
        game_over: this.gameOver,
        winner: this.gameOver ? (player.id === 0 ? 'challenger' : 'opponent') : null,
      });
    }

    // If next turn is a bot, trigger automatically
    if (this.players[this.currentTurn].isBot && !this.gameOver) {
      setTimeout(() => this.runBotTurn(), 600);
    }
  }

  runBotTurn() {
    if (this.gameOver) return;
    this.lastDice = Math.floor(Math.random() * 6) + 1;
    this.resolveRoll(this.lastDice);
  }
}

