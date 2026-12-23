/**
 * ChaiChowk – Social Table Arena & Multiplayer Gaming
 *
 * Implements:
 *   - Live Table-to-Table Multiplayer Challenges between different clients & tables
 *   - Real-time polling for incoming challenges (Tic-Tac-Toe, RPS, Chess)
 *   - Instant Solo / Demo Guest Arena vs Cafe Bots
 *   - Turn-based live synchronization across tables
 *   - Exclusive Champion Reward Winning Coupon (ARENA10) with 1-tap cart application
 *   - Confetti celebration on victory
 */

import { api, getDeviceUUID, getTableNumber, showToast, startPolling } from './api.js';
import { CONFIG } from './config.js';
import { ChessGame } from './games/chess.js';
import { TriviaGame } from './games/trivia.js';
import { TicTacToeGame } from './games/ttt.js';
import { RPSGame } from './games/rps.js';

class ArenaApp {
  constructor() {
    this.tableNumber = getTableNumber();
    this.deviceUUID = getDeviceUUID();
    this.nicknameKey = `cc_nickname_table_${this.tableNumber}`;
    this.nickname = sessionStorage.getItem(this.nicknameKey) || localStorage.getItem(this.nicknameKey) || `Table ${this.tableNumber} Guest`;
    this.activeGame = null;
    this.currentGameInstance = null;
    this.playerRole = null; // 'challenger' | 'opponent'
    this.gamePollStop = null;
    this.invitePollStop = null;
    this.currentPendingInviteId = null;

    this.initElements();
    this.bindEvents();

    // Start background polling for incoming table challenges every 1.2s (live, no reload needed)
    this.pollInvites();
    this.invitePollStop = startPolling(() => this.pollInvites(), 1200);
  }

  initElements() {
    this.arenaModal = document.getElementById('arena-modal');
    this.arenaTriggerBtn = document.getElementById('arena-trigger-btn');
    this.arenaCloseBtn = document.getElementById('arena-close-btn');
    this.lobbyView = document.getElementById('arena-lobby-view');
    this.gameView = document.getElementById('arena-game-view');
    this.activeTablesList = document.getElementById('arena-active-tables');
    this.nicknameDisplay = document.getElementById('arena-nickname');
    this.editNickBtn = document.getElementById('arena-edit-nick-btn');
    this.gameContainer = document.getElementById('arena-game-container');
    this.confettiCanvas = document.getElementById('confetti-canvas');
    this.incomingInviteBanner = document.getElementById('arena-incoming-invite-banner');

    // Global challenge popup elements
    this.globalChallengeModal = document.getElementById('global-challenge-modal');
    this.challengePopupTitle = document.getElementById('challenge-popup-title');
    this.challengePopupTimer = document.getElementById('challenge-popup-timer');
    this.challengePopupText = document.getElementById('challenge-popup-text');
    this.challengePopupGameDesc = document.getElementById('challenge-popup-game-desc');
    this.globalChallengeAcceptBtn = document.getElementById('global-challenge-accept-btn');
    this.globalChallengeDeclineBtn = document.getElementById('global-challenge-decline-btn');

    if (this.nicknameDisplay) this.nicknameDisplay.textContent = this.nickname;
  }

  bindEvents() {
    // Bind all Arena trigger buttons (both desktop header and mobile bottom navigation)
    document.querySelectorAll('#arena-trigger-btn, .mobile-nav-item[data-nav="arena"], [data-open-arena]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.openArena();
      });
    });

    this.arenaCloseBtn?.addEventListener('click', () => this.closeArena());
    document.getElementById('arena-exit-btn')?.addEventListener('click', () => this.closeArena());
    document.getElementById('arena-game-exit-btn')?.addEventListener('click', () => this.returnToLobby());

    // Click outside modal sheet to close
    this.arenaModal?.addEventListener('click', (e) => {
      if (e.target === this.arenaModal) {
        this.closeArena();
      }
    });

    this.editNickBtn?.addEventListener('click', () => {
      const newNick = prompt('Enter your Arena nickname:', this.nickname);
      if (newNick && newNick.trim()) {
        this.nickname = newNick.trim().slice(0, 30);
        sessionStorage.setItem(this.nicknameKey, this.nickname);
        localStorage.setItem(this.nicknameKey, this.nickname);
        if (this.nicknameDisplay) this.nicknameDisplay.textContent = this.nickname;
      }
    });

    // Demo / Solo Guest game launch buttons
    this.bindDemoButtons();
  }

  bindDemoButtons() {
    document.querySelectorAll('.demo-game-card').forEach((card) => {
      card.addEventListener('click', () => {
        const gameType = card.getAttribute('data-demo-game');
        this.launchDemoGame(gameType);
      });
    });
  }

  openArena() {
    if (!this.arenaModal) {
      this.arenaModal = document.getElementById('arena-modal');
    }
    if (this.arenaModal) {
      this.arenaModal.removeAttribute('hidden');
      this.arenaModal.hidden = false;
      this.arenaModal.style.display = 'flex';
      if (this.lobbyView) this.lobbyView.hidden = false;
      if (this.gameView) this.gameView.hidden = true;
      this.refreshLobby();
      this.bindDemoButtons();
    }
  }

  closeArena() {
    if (!this.arenaModal) {
      this.arenaModal = document.getElementById('arena-modal');
    }
    if (this.arenaModal) {
      this.arenaModal.setAttribute('hidden', '');
      this.arenaModal.hidden = true;
      this.arenaModal.style.display = 'none';
    }
    if (this.gamePollStop) {
      this.gamePollStop();
      this.gamePollStop = null;
    }
  }

  returnToLobby() {
    this.gameView.hidden = true;
    this.lobbyView.hidden = false;
    this.currentGameInstance = null;
    this.activeGame = null;
    if (this.gamePollStop) {
      this.gamePollStop();
      this.gamePollStop = null;
    }
    this.refreshLobby();
  }

  launchDemoGame(gameType) {
    this.lobbyView.hidden = true;
    this.gameView.hidden = false;
    this.gameContainer.innerHTML = '';

    const opts = {
      onExit: () => this.returnToLobby(),
      onWin: () => {
        this.showVictoryReward(gameType);
      },
      onChallenge: (gType) => {
        this.openChallengeModal(gType || gameType);
      },
    };

    switch (gameType) {
      case 'chess':
        this.currentGameInstance = new ChessGame(this.gameContainer, opts);
        break;
      case 'trivia':
        this.currentGameInstance = new TriviaGame(this.gameContainer, opts);
        break;
      case 'ttt':
        this.currentGameInstance = new TicTacToeGame(this.gameContainer, opts);
        break;
      case 'rps':
        this.currentGameInstance = new RPSGame(this.gameContainer, opts);
        break;
      default:
        this.returnToLobby();
        break;
    }
  }

  async openChallengeModal(gameType) {
    const gameNames = {
      ttt: 'Tic-Tac-Toe',
      rps: 'Rock-Paper-Scissors',
      trivia: 'Chai Quiz',
      chess: 'Royal Chess',
    };
    const title = gameNames[gameType] || (gameType || '').toUpperCase();

    try {
      const res = await api.get(`/api/arena/lobby?table=${this.tableNumber}`);
      const tables = res.tables || [];

      if (tables.length === 0) {
        showToast(`No other active tables found right now. You are playing solo vs Cafe Bot! Once another table joins, you can challenge them.`, { type: 'info' });
        return;
      }

      let selectorModal = document.getElementById('arena-challenge-picker-modal');
      if (!selectorModal) {
        selectorModal = document.createElement('div');
        selectorModal.id = 'arena-challenge-picker-modal';
        selectorModal.className = 'modal-backdrop';
        selectorModal.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.65); display: flex; align-items: center; justify-content: center; z-index: 99999; backdrop-filter: blur(4px);';
        document.body.appendChild(selectorModal);
      }

      selectorModal.innerHTML = `
        <div class="modal-sheet card p-4" style="max-width: 420px; width: 92%; background: var(--bg-card); border: 1px solid var(--copper); box-shadow: 0 12px 36px rgba(0,0,0,0.45); border-radius: var(--radius-lg);">
          <div class="flex items-center justify-between pb-3 mb-3" style="border-bottom: 1px solid var(--line);">
            <div>
              <h3 class="font-display text-base text-cream">Challenge Table to ${title}</h3>
              <p class="text-xs text-muted">Select an active seated table in Chai Chowk:</p>
            </div>
            <button class="btn btn-ghost btn-sm" id="close-challenge-picker">
              <svg width="18" height="18"><use href="#icon-x"/></svg>
            </button>
          </div>
          <div class="flex flex-col gap-2 max-h-60 overflow-y-auto pr-1">
            ${tables.map(t => `
              <div class="card p-3 flex items-center justify-between" style="border: 1px solid var(--line); background: var(--bg-deep);">
                <div>
                  <div class="flex items-center gap-2">
                    <span class="font-display text-sm text-cream font-bold">Table ${t.table_number}</span>
                    <span class="status-pulse-dot" aria-hidden="true"></span>
                  </div>
                  <span class="text-xs text-muted">${t.label || 'Active Guest Session'}</span>
                </div>
                <button class="btn btn-primary btn-sm btn-send-table-challenge" data-table="${t.table_number}">
                  <svg width="12" height="12"><use href="#icon-zap"/></svg>
                  <span>Challenge</span>
                </button>
              </div>
            `).join('')}
          </div>
        </div>
      `;

      selectorModal.style.display = 'flex';
      selectorModal.hidden = false;

      selectorModal.querySelector('#close-challenge-picker')?.addEventListener('click', () => {
        selectorModal.style.display = 'none';
        selectorModal.hidden = true;
      });

      selectorModal.querySelectorAll('.btn-send-table-challenge').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetTable = parseInt(btn.getAttribute('data-table'), 10);
          selectorModal.style.display = 'none';
          selectorModal.hidden = true;
          this.sendInvite(targetTable, gameType);
        });
      });
    } catch (err) {
      showToast(err.message || 'Could not load active tables', { type: 'error' });
    }
  }

  hideGlobalChallengePopup() {
    if (this.globalChallengeModal) {
      this.globalChallengeModal.hidden = true;
    }
  }

  showGlobalChallengePopup(inv, gName) {
    if (!this.globalChallengeModal) return;

    if (this.challengePopupTimer) {
      this.challengePopupTimer.textContent = `${inv.seconds_left || 60}s`;
    }
    if (this.challengePopupText) {
      this.challengePopupText.textContent = `Table ${inv.from_table} (${inv.challenger_nickname}) challenged you!`;
    }
    if (this.challengePopupGameDesc) {
      this.challengePopupGameDesc.textContent = `Challenged Table ${this.tableNumber} to a live match of ${gName} for 10% OFF Cafe coupons!`;
    }

    if (this.globalChallengeAcceptBtn) {
      const newBtn = this.globalChallengeAcceptBtn.cloneNode(true);
      this.globalChallengeAcceptBtn.parentNode.replaceChild(newBtn, this.globalChallengeAcceptBtn);
      this.globalChallengeAcceptBtn = newBtn;
      this.globalChallengeAcceptBtn.addEventListener('click', () => {
        this.respondInvite(inv.id, inv.from_table, true, inv.game_type);
      });
    }

    if (this.globalChallengeDeclineBtn) {
      const newBtn = this.globalChallengeDeclineBtn.cloneNode(true);
      this.globalChallengeDeclineBtn.parentNode.replaceChild(newBtn, this.globalChallengeDeclineBtn);
      this.globalChallengeDeclineBtn = newBtn;
      this.globalChallengeDeclineBtn.addEventListener('click', () => {
        this.respondInvite(inv.id, inv.from_table, false, inv.game_type);
      });
    }

    this.globalChallengeModal.hidden = false;

    // Haptic buzz alert
    if (navigator.vibrate) {
      navigator.vibrate([200, 100, 200]);
    }
  }

  async pollInvites() {
    if (!this.tableNumber) return;
    try {
      const res = await api.get(`/api/arena/invites?table=${this.tableNumber}`);
      const invites = res?.invites || [];
      const banner = this.incomingInviteBanner || document.getElementById('arena-incoming-invite-banner');

      if (invites.length === 0) {
        if (banner) {
          banner.innerHTML = '';
          banner.hidden = true;
        }
        this.hideGlobalChallengePopup();
        this.currentPendingInviteId = null;
        return;
      }

      const inv = invites[0];
      const gameNames = {
        ttt: 'Tic-Tac-Toe',
        rps: 'Rock-Paper-Scissors',
        trivia: 'Chai Quiz',
        chess: 'Royal Chess',
      };
      const gName = gameNames[inv.game_type] || (inv.game_type || '').toUpperCase();

      // Always show unmissable global popup modal across any screen on this table
      this.showGlobalChallengePopup(inv, gName);

      if (this.currentPendingInviteId === inv.id && banner && !banner.hidden) {
        return;
      }
      this.currentPendingInviteId = inv.id;

      if (banner) {
        banner.hidden = false;
        banner.innerHTML = `
          <div class="incoming-invite-card">
            <div class="incoming-invite-header">
              <span class="status-pulse-dot" aria-hidden="true"></span>
              <span class="font-bold text-sm text-copper">Incoming Challenge from Table ${inv.from_table}!</span>
              <span class="text-xs text-muted">(${inv.seconds_left || 60}s left)</span>
            </div>
            <p class="text-xs text-cream mt-1">
              <strong>${inv.challenger_nickname}</strong> challenged your table to a match of <strong>${gName}</strong>!
            </p>
            <div class="incoming-invite-actions mt-3 flex gap-2">
              <button type="button" class="btn btn-primary btn-sm flex-1" id="accept-challenge-btn">
                <svg width="14" height="14"><use href="#icon-zap"/></svg>
                <span>Accept Challenge</span>
              </button>
              <button type="button" class="btn btn-ghost btn-sm flex-1" id="decline-challenge-btn">Decline</button>
            </div>
          </div>
        `;

        document.getElementById('accept-challenge-btn')?.addEventListener('click', () => {
          this.respondInvite(inv.id, inv.from_table, true, inv.game_type);
        });

        document.getElementById('decline-challenge-btn')?.addEventListener('click', () => {
          this.respondInvite(inv.id, inv.from_table, false, inv.game_type);
        });
      }
    } catch {
      // Quiet fail
    }
  }

  async respondInvite(gameId, fromTable, accept, gameType) {
    try {
      this.hideGlobalChallengePopup();
      if (this.incomingInviteBanner) {
        this.incomingInviteBanner.innerHTML = '';
        this.incomingInviteBanner.hidden = true;
      }
      this.currentPendingInviteId = null;

      await api.post('/api/arena/respond', {
        game_id: gameId,
        to_table: this.tableNumber,
        accept,
        nickname: this.nickname,
        device_uuid: this.deviceUUID,
      });

      if (!accept) {
        showToast('Challenge declined', { type: 'info' });
        return;
      }

      showToast(`Challenge accepted! Starting game with Table ${fromTable}...`, { type: 'success' });
      this.playerRole = 'opponent';
      this.openArena();

      // Fetch game and launch UI
      const gRes = await api.get(`/api/games/${gameId}`);
      if (gRes?.game) {
        this.launchGameUI(gRes.game);
      }
    } catch (err) {
      showToast(err.message || 'Could not respond to challenge', { type: 'error' });
    }
  }

  async refreshLobby() {
    if (!this.activeTablesList) return;
    try {
      const res = await api.get(`/api/arena/lobby?table=${this.tableNumber}`);
      const tables = res.tables || [];

      if (tables.length === 0) {
        this.activeTablesList.innerHTML = `
          <div class="empty-state" style="padding: 1.5rem 1rem;">
            <svg width="28" height="28" class="text-copper"><use href="#icon-coffee"/></svg>
            <p class="font-display text-sm text-cream mt-2">No other tables currently available</p>
            <p class="text-xs text-muted">Play any game above as a Demo Guest vs Cafe Bots, or invite other tables once they join!</p>
          </div>
        `;
        return;
      }

      this.activeTablesList.innerHTML = tables
        .map((t) => {
          const isOnline = t.is_active_session;
          const statusText = isOnline ? 'Active Guest' : 'Available';

          return `
            <div class="arena-table-card" data-table="${t.table_number}">
              <div class="arena-table-header">
                <div class="arena-table-info">
                  <div class="arena-table-avatar" title="Table ${t.table_number}">
                    <span>T${t.table_number}</span>
                  </div>
                  <div class="arena-table-details">
                    <div class="arena-table-name">
                      Table ${t.table_number}
                      ${t.label ? `<span class="arena-table-label">• ${t.label}</span>` : ''}
                    </div>
                    <div class="arena-table-status">
                      <span class="arena-status-dot ${isOnline ? 'online' : 'idle'}"></span>
                      <span>${statusText}</span>
                    </div>
                  </div>
                </div>
                <span class="arena-challenge-cue">Challenge:</span>
              </div>

              <div class="arena-challenge-row">
                <button type="button" class="btn-challenge-pill btn-invite" data-target="${t.table_number}" data-game="chess" title="Challenge Table ${t.table_number} to Chess">
                  <svg width="14" height="14"><use href="#icon-crown"/></svg>
                  <span>Chess</span>
                </button>

                <button type="button" class="btn-challenge-pill btn-invite" data-target="${t.table_number}" data-game="trivia" title="Challenge Table ${t.table_number} to Chai Quiz">
                  <svg width="14" height="14"><use href="#icon-coffee"/></svg>
                  <span>Chai Quiz</span>
                </button>

                <button type="button" class="btn-challenge-pill btn-invite" data-target="${t.table_number}" data-game="ttt" title="Challenge Table ${t.table_number} to Tic-Tac-Toe">
                  <svg width="14" height="14"><use href="#icon-gamepad"/></svg>
                  <span>Tic-Tac-Toe</span>
                </button>

                <button type="button" class="btn-challenge-pill btn-invite" data-target="${t.table_number}" data-game="rps" title="Challenge Table ${t.table_number} to Rock Paper Scissors">
                  <svg width="14" height="14"><use href="#icon-zap"/></svg>
                  <span>RPS</span>
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      this.activeTablesList.querySelectorAll('.btn-invite').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetTable = parseInt(btn.getAttribute('data-target'), 10);
          const gameType = btn.getAttribute('data-game');
          this.sendInvite(targetTable, gameType);
        });
      });
    } catch {
      // Quiet fail
    }
  }

  async sendInvite(toTable, gameType) {
    try {
      const res = await api.post('/api/arena/invite', {
        from_table: this.tableNumber,
        to_table: toTable,
        game_type: gameType,
        nickname: this.nickname,
        device_uuid: this.deviceUUID,
      });

      showToast(`Challenge sent to Table ${toTable}!`, { type: 'info' });
      this.playerRole = 'challenger';
      this.startWaitingForAccept(res.game_id);
    } catch (err) {
      showToast(err.message || 'Could not send challenge', { type: 'error' });
    }
  }

  startWaitingForAccept(gameId) {
    this.lobbyView.hidden = true;
    this.gameView.hidden = false;
    this.gameContainer.innerHTML = `
      <div class="text-center py-8">
        <svg class="text-copper mb-3 animate-spin m-auto" width="40" height="40"><use href="#icon-rotate-ccw"/></svg>
        <h3 class="font-display text-lg text-cream">Waiting for opponent to accept...</h3>
        <p class="text-xs text-muted mt-1">Challenge expires in 60 seconds.</p>
        <button id="cancel-invite-btn" class="btn btn-secondary btn-sm mt-4">Cancel</button>
      </div>
    `;

    document.getElementById('cancel-invite-btn')?.addEventListener('click', () => {
      this.returnToLobby();
    });

    if (this.gamePollStop) {
      this.gamePollStop();
      this.gamePollStop = null;
    }

    this.gamePollStop = startPolling(async () => {
      const res = await api.get(`/api/games/${gameId}`);
      if (res?.game?.status === 'active') {
        if (this.gamePollStop) {
          this.gamePollStop();
          this.gamePollStop = null;
        }
        showToast('Challenge accepted! Starting game...', { type: 'success' });
        this.launchGameUI(res.game);
      } else if (['cancelled', 'expired'].includes(res?.game?.status)) {
        if (this.gamePollStop) {
          this.gamePollStop();
          this.gamePollStop = null;
        }
        showToast('Challenge was declined or expired.', { type: 'info' });
        this.returnToLobby();
      }
    }, 1000);
  }

  launchGameUI(game) {
    if (this.gamePollStop) {
      this.gamePollStop();
      this.gamePollStop = null;
    }

    this.activeGame = game;
    this.lobbyView.hidden = true;
    this.gameView.hidden = false;
    this.gameContainer.innerHTML = '';

    const commonOpts = {
      onExit: () => this.returnToLobby(),
      onWin: () => this.showVictoryReward(game.game_type),
      multiplayer: true,
      playerRole: this.playerRole,
      challengerName: game.challenger_nickname || `Table ${game.challenger_table || 'Challenger'}`,
      opponentName: game.opponent_nickname || `Table ${game.opponent_table || 'Opponent'}`,
      onMove: (moveData) => this.submitMove(moveData),
    };

    if (game.game_type === 'ttt') {
      this.renderTicTacToe(game);
    } else if (game.game_type === 'rps') {
      this.renderRPS(game);
    } else if (game.game_type === 'chess') {
      this.currentGameInstance = new ChessGame(this.gameContainer, commonOpts);
    } else if (game.game_type === 'trivia') {
      this.currentGameInstance = new TriviaGame(this.gameContainer, commonOpts);
    }

    // Start active game state polling every 1s
    this.gamePollStop = startPolling(async () => {
      const res = await api.get(`/api/games/${game.id}`);
      if (res?.game) {
        this.syncGameMove(res.game, res.game.status === 'completed', res.game.winner);
      }
    }, 1000);
  }

  renderTicTacToe(game) {
    const isMyTurn = game.current_turn === this.playerRole;
    const state = typeof game.state === 'string' ? JSON.parse(game.state) : game.state;
    const board = state.board || Array(9).fill(null);

    this.gameContainer.innerHTML = `
      <div class="game-turn-indicator font-semibold text-sm mb-2 text-center text-copper">
        ${isMyTurn ? 'Your Turn (Make a move)' : "Waiting for opponent's move..."}
      </div>
      <div class="ttt-board">
        ${board
          .map((cell, idx) => {
            const cellClass = cell === 'X' ? 'x-mark' : cell === 'O' ? 'o-mark' : '';
            return `<button class="ttt-cell ${cellClass}" data-cell="${idx}" ${cell || !isMyTurn ? 'disabled' : ''}>${cell || ''}</button>`;
          })
          .join('')}
      </div>
    `;

    this.gameContainer.querySelectorAll('.ttt-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cellIndex = parseInt(btn.getAttribute('data-cell'), 10);
        this.submitMove(cellIndex);
      });
    });
  }

  renderRPS(game) {
    const state = typeof game.state === 'string' ? JSON.parse(game.state) : game.state;

    this.gameContainer.innerHTML = `
      <div class="rps-score-board mb-4 flex justify-around items-center card p-3">
        <div class="text-center">
          <span class="text-xs text-muted block">${game.challenger_nickname}</span>
          <span class="font-display text-xl text-copper">${state.challenger_score || 0}</span>
        </div>
        <div class="font-display text-base text-muted">VS</div>
        <div class="text-center">
          <span class="text-xs text-muted block">${game.opponent_nickname || 'Opponent'}</span>
          <span class="font-display text-xl text-sage">${state.opponent_score || 0}</span>
        </div>
      </div>
      <div class="game-turn-indicator text-center font-medium text-sm mb-3">Choose your move for Round ${state.current_round || 1}:</div>
      <div class="rps-options-row">
        <button class="rps-choice-btn" data-move="rock">
          <svg width="32" height="32" class="text-copper"><use href="#icon-package"/></svg>
          <span class="font-medium text-sm">Rock</span>
        </button>
        <button class="rps-choice-btn" data-move="paper">
          <svg width="32" height="32" class="text-cream"><use href="#icon-book-open"/></svg>
          <span class="font-medium text-sm">Paper</span>
        </button>
        <button class="rps-choice-btn" data-move="scissors">
          <svg width="32" height="32" class="text-amber"><use href="#icon-utensils"/></svg>
          <span class="font-medium text-sm">Scissors</span>
        </button>
      </div>
    `;

    this.gameContainer.querySelectorAll('.rps-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const move = btn.getAttribute('data-move');
        this.submitMove(move);
        btn.classList.add('selected');
      });
    });
  }

  async submitMove(moveData) {
    if (!this.activeGame) return;
    try {
      const res = await api.post(`/api/games/${this.activeGame.id}/move`, {
        player_role: this.playerRole,
        move: moveData,
        device_uuid: this.deviceUUID,
      });

      this.syncGameMove(res.game, res.game_over, res.winner);
    } catch (err) {
      showToast(err.message || 'Move failed', { type: 'error' });
    }
  }

  syncGameMove(game, gameOver = false, winner = null) {
    this.activeGame = game;

    if (game.status === 'completed' || gameOver) {
      if (this.gamePollStop) this.gamePollStop();
      const didIWin = (game.winner && game.winner === this.playerRole);
      if (didIWin) {
        this.showVictoryReward(game.game_type);
      } else {
        this.renderGameOver(game.winner || winner);
      }
      return;
    }

    const state = typeof game.state === 'string' ? JSON.parse(game.state) : game.state;

    if (this.currentGameInstance?.syncRemoteState) {
      this.currentGameInstance.syncRemoteState(state, game.current_turn);
    } else if (game.game_type === 'ttt') {
      this.renderTicTacToe(game);
    } else if (game.game_type === 'rps') {
      this.renderRPS(game);
    }
  }

  async showVictoryReward(gameTitle = 'Arena') {
    this.triggerConfetti();

    let couponCode = 'ARENA10';
    let discountText = '10% OFF on your table order';
    let discountType = 'percent';
    let discountVal = 10;

    try {
      const res = await api.post('/api/arena/claim-reward', {
        table_number: this.tableNumber,
        device_uuid: this.deviceUUID,
        game_type: gameTitle,
      });
      if (res?.coupon) {
        couponCode = res.coupon.code;
        discountText = res.coupon.description || `${res.coupon.discount_value}% OFF on your table order`;
        discountType = res.coupon.discount_type;
        discountVal = res.coupon.discount_value;
      }
    } catch {
      // Fallback to ARENA10
    }

    if (!this.gameContainer) return;

    this.gameContainer.innerHTML = `
      <div class="arena-victory-card text-center py-4">
        <div class="victory-crown-wrap mb-2">
          <svg width="40" height="40" class="text-amber"><use href="#icon-crown"/></svg>
        </div>
        <h2 class="victory-title font-display text-2xl text-cream mb-1">Victory! You Won!</h2>
        <p class="text-xs text-muted mb-3">Congratulations! You defeated your opponent in the Table Arena.</p>

        <!-- Winning Coupon Box -->
        <div class="winning-coupon-ticket">
          <div class="ticket-header-row">
            <span class="ticket-badge">CHAMPION REWARD COUPON</span>
            <span class="text-xs text-copper font-semibold">${discountType === 'percent' ? `${discountVal}% OFF` : `Rs. ${discountVal} OFF`}</span>
          </div>
          <div class="ticket-code-row">
            <span class="ticket-code">${couponCode}</span>
            <button type="button" class="btn btn-secondary btn-xs btn-copy-coupon" id="btn-copy-winning-code" data-code="${couponCode}" title="Copy code">
              <svg width="12" height="12"><use href="#icon-share"/></svg>
              <span>Copy</span>
            </button>
          </div>
          <div class="ticket-desc">${discountText}</div>
        </div>

        <div class="victory-actions-col mt-4 flex flex-col gap-2">
          <button type="button" class="btn btn-primary btn-full" id="btn-apply-winning-coupon" data-code="${couponCode}">
            <svg width="16" height="16"><use href="#icon-shopping-bag"/></svg>
            <span>Apply to Table Cart (1-Tap)</span>
          </button>
          <button type="button" class="btn btn-secondary btn-full" id="btn-arena-rematch">
            <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
            <span>Play Another Match</span>
          </button>
        </div>
      </div>
    `;

    document.getElementById('btn-copy-winning-code')?.addEventListener('click', (e) => {
      e.stopPropagation();
      navigator.clipboard?.writeText(couponCode);
      showToast(`Coupon code ${couponCode} copied to clipboard!`, { type: 'success' });
    });

    document.getElementById('btn-apply-winning-coupon')?.addEventListener('click', async () => {
      if (window.cartApp) {
        await window.cartApp.applyCouponCode(couponCode);
      }
      this.closeArena();
      const cartBtn = document.getElementById('cart-trigger-btn');
      if (cartBtn) cartBtn.click();
    });

    document.getElementById('btn-arena-rematch')?.addEventListener('click', () => {
      this.returnToLobby();
    });
  }

  renderGameOver(winner) {
    const didWin = winner === this.playerRole;
    const isDraw = winner === 'draw';

    if (didWin) {
      this.showVictoryReward(this.activeGame?.game_type || 'Arena');
      return;
    }

    this.gameContainer.innerHTML = `
      <div class="text-center py-6">
        <h2 class="font-display text-3xl mb-2 ${isDraw ? 'text-amber' : 'text-brick'}">
          ${isDraw ? 'Draw Game!' : 'Match Finished'}
        </h2>
        <p class="text-sm text-muted mb-4">
          ${isDraw ? 'A thrilling evenly-matched contest!' : 'Well played! Your opponent took this round.'}
        </p>
        <div class="flex justify-center gap-3">
          <button id="arena-back-btn" class="btn btn-secondary">Back to Lobby</button>
        </div>
      </div>
    `;

    document.getElementById('arena-back-btn')?.addEventListener('click', () => {
      this.returnToLobby();
    });
  }

  triggerConfetti() {
    const canvas = this.confettiCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = canvas.offsetWidth || 340;
    canvas.height = canvas.offsetHeight || 300;

    const particles = Array.from({ length: 60 }).map(() => ({
      x: canvas.width * 0.5,
      y: canvas.height * 0.5,
      vx: (Math.random() - 0.5) * 8,
      vy: (Math.random() - 0.5) * 8 - 4,
      color: ['#C8773E', '#7C9A82', '#E0A93B', '#F4EBDD'][Math.floor(Math.random() * 4)],
      size: Math.random() * 6 + 4,
      alpha: 1,
    }));

    let frames = 0;
    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.2;
        p.alpha -= 0.015;

        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillRect(p.x, p.y, p.size, p.size);
      });

      frames++;
      if (frames < 70) {
        requestAnimationFrame(animate);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    };
    animate();
  }
}

// Safe instantiation (handles cases where DOM is already ready)
function initArena() {
  if (!window.arenaApp) {
    window.arenaApp = new ArenaApp();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initArena);
} else {
  initArena();
}

export { ArenaApp };
