/**
 * ChaiChowk – Rock-Paper-Scissors (Solo Best of 3 vs Cafe Bot)
 * Zero emojis, 100% SVG, roasted copper aesthetic.
 */

export class RPSGame {
  constructor(container, options = {}) {
    this.container = container;
    this.onExit = options.onExit || (() => {});
    this.onWin = options.onWin || (() => {});
    this.onChallenge = options.onChallenge || null;

    this.round = 1;
    this.maxRounds = 3;
    this.playerScore = 0;
    this.botScore = 0;
    this.lastPlayerMove = null;
    this.lastBotMove = null;
    this.roundResult = null;
    this.gameOver = false;

    this.render();
  }

  render() {
    this.container.innerHTML = `
      <div class="rps-wrapper">
        <div class="rps-score-board mb-4">
          <div class="text-center">
            <span class="text-xs text-muted block">You (Guest)</span>
            <span class="font-display text-2xl text-copper" id="rps-p-score">${this.playerScore}</span>
          </div>
          <div class="font-display text-sm text-muted flex items-center">
            Round ${Math.min(this.round, this.maxRounds)} / ${this.maxRounds}
          </div>
          <div class="text-center">
            <span class="text-xs text-muted block">Barista Bot</span>
            <span class="font-display text-2xl text-sage" id="rps-b-score">${this.botScore}</span>
          </div>
        </div>

        ${this.roundResult ? `
          <div class="card p-3 mb-4 text-center" style="border: 1px solid var(--line);">
            <p class="text-sm font-medium text-cream">${this.roundResult}</p>
            <span class="text-xs text-muted block mt-1">You picked <strong>${this.lastPlayerMove}</strong>, Bot picked <strong>${this.lastBotMove}</strong></span>
          </div>
        ` : ''}

        ${!this.gameOver ? `
          <div class="game-turn-indicator text-center">Choose your strike:</div>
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
        ` : `
          <div class="text-center py-4">
            <svg width="44" height="44" class="text-copper mb-2 m-auto"><use href="#icon-trophy"/></svg>
            <h3 class="font-display text-xl text-cream">${this.playerScore > this.botScore ? 'Match Won!' : this.botScore > this.playerScore ? 'Bot Won the Match!' : 'Match Tied!'}</h3>
            <p class="text-xs text-muted mt-1">Final Score: ${this.playerScore} - ${this.botScore}</p>
          </div>
        `}

        <div class="flex gap-2 justify-center mt-4">
          <button class="btn btn-primary btn-sm" id="rps-challenge-btn">
            <svg width="14" height="14"><use href="#icon-zap"/></svg>
            <span>Challenge Player</span>
          </button>
          <button class="btn btn-secondary btn-sm" id="rps-restart-btn">
            <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
            <span>Restart</span>
          </button>
          <button class="btn btn-ghost btn-sm" id="rps-exit-btn">Exit</button>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.container.querySelector('#rps-challenge-btn')?.addEventListener('click', () => {
      if (this.onChallenge) this.onChallenge('rps');
    });

    this.container.querySelectorAll('.rps-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.gameOver) return;
        const move = btn.getAttribute('data-move');
        this.playRound(move);
      });
    });

    this.container.querySelector('#rps-restart-btn')?.addEventListener('click', () => {
      this.round = 1;
      this.playerScore = 0;
      this.botScore = 0;
      this.lastPlayerMove = null;
      this.lastBotMove = null;
      this.roundResult = null;
      this.gameOver = false;
      this.render();
    });

    this.container.querySelector('#rps-exit-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }

  playRound(playerMove) {
    const choices = ['rock', 'paper', 'scissors'];
    const botMove = choices[Math.floor(Math.random() * 3)];
    this.lastPlayerMove = playerMove;
    this.lastBotMove = botMove;

    const beats = { rock: 'scissors', scissors: 'paper', paper: 'rock' };

    if (playerMove === botMove) {
      this.roundResult = "Round tied! Both chose " + playerMove;
    } else if (beats[playerMove] === botMove) {
      this.playerScore++;
      this.roundResult = `You won Round ${this.round}! ${playerMove} beats ${botMove}`;
    } else {
      this.botScore++;
      this.roundResult = `Bot won Round ${this.round}! ${botMove} beats ${playerMove}`;
    }

    this.round++;
    if (this.round > this.maxRounds) {
      this.gameOver = true;
      if (this.playerScore > this.botScore) {
        this.onWin('RPS Victor Badge & Free Beverage Upgrade!');
      }
    }

    this.render();
  }
}

