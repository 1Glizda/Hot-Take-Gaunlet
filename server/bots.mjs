/**
 * In-Process Solo-Test Bot Manager
 * Lets a single host test the full 3..150-player gameflow locally with any number of bots.
 */

import { PHASES } from './engine/tournament.mjs';

const BOT_QUIPS = [
  'Cu siguranță șeful!',
  'Un pui de somn',
  'Șaorma cu de toate',
  'Vecinul de la etajul patru',
  'Laptopul fără baterie',
  'Pisica pe tastatură',
  'Luni dimineața la șapte',
  'Bunică-mea pe trotinetă',
  'Cafeaua fără zahăr',
  'Semaforul pe roșu',
  'Un flamingo în șlapi',
  'Semnalul de la metrou',
  'Ursulețul cu proteză',
  'O roșie la sală',
  'Frigiderul gol',
  'Controlorul din autobuz',
  'Maimuța cu permis',
  'Un avocado supărat',
  'Tastatura cu fir',
  'Ploaia de vineri seara',
  'Cartoful prăjit suprem',
  'O rață cu ochelari',
  'Bateria la un procent',
  'Sarmalele de Crăciun',
  'Căpitanul de scară',
  'Pinguinul în costum',
  'Un hamster la sală',
  'Papagalul cu diplomă',
  'Pizza cu ananas caldă',
  'Găina cu plan secret',
  'Bufnița de serviciu',
  'Șoferul de duminică',
  'Un pepene în sacou',
  'Cățelul cu cravată',
  'Telecomanda pierdută',
  'Șoseta desperecheată',
  'Alarma amânată iar',
  'Un robot cu emoții',
  'Mămăliga cu brânză',
  'Covrigul cald din gară',
  'Bicicleta fără lanț',
  'Cactusul din bucătărie',
  'Umbrela întoarsă pe dos',
  'Melcul pe autostradă',
  'Păunul la ședință',
  'Castorul arhitect',
  'Biscuitele înmuiat prea mult',
  'Înghețata pe calorifer',
  'Un leu fără coamă',
  'Fantoma cu Wi-Fi slab',
  'Broasca cu ochelari de soare',
  'Ketchup pe clătite',
  'Muzica de lift',
  'Tigaia cu personalitate',
  'Un nor cu program fix',
  'Cireșele din iunie',
];

export class BotManager {
  constructor(engine, { onUpdate } = {}) {
    this.engine = engine;
    this.onUpdate = onUpdate || (() => {});
    this.timers = new Set();
    this.seq = 0;
  }

  getBotIds() {
    const ids = [];
    for (const p of this.engine.players.values()) {
      if (p.isBot) ids.push(p.id);
    }
    return ids;
  }

  spawn(count) {
    if (this.engine.phase !== PHASES.LOBBY) {
      return { ok: false, message: 'Bots can only be added in the Lobby.' };
    }
    const maxAllowed = Math.max(0, 150 - this.engine.players.size);
    const n = Math.max(1, Math.min(maxAllowed, Math.floor(Number(count) || 0)));
    if (n <= 0) {
      return { ok: false, message: 'Lobby already has 150 players.' };
    }

    let added = 0;
    for (let i = 0; i < n; i++) {
      this.seq++;
      const name = `BOT ${String(this.seq).padStart(2, '0')}`.slice(0, 14);
      const res = this.engine.joinOrRejoin({ name });
      if (res.ok && res.player) {
        res.player.isBot = true;
        this.engine.updatePlayerAvatar(res.player.id, {
          avatarIndex: (this.seq - 1) % 16,
          clearSelfie: true,
        });
        added++;
      }
    }
    this.onUpdate();
    return { ok: true, added, totalBots: this.getBotIds().length };
  }

  clear() {
    this.clearTimers();
    const botIds = this.getBotIds();
    for (const id of botIds) {
      this.engine.kickPlayer(id);
    }
    if (botIds.length > 0) this.onUpdate();
    return { ok: true, removed: botIds.length };
  }

  clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  destroy() {
    this.clearTimers();
  }

  _schedule(ms, fn) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (this.engine.paused) return;
      fn();
    }, ms);
    this.timers.add(id);
  }

  _pickAnswer(botIndex) {
    // Rotate through clean, suffix-free quips; append Roman/word suffix only if pool wraps >56
    const quip = BOT_QUIPS[botIndex % BOT_QUIPS.length];
    const pass = Math.floor(botIndex / BOT_QUIPS.length);
    return (pass === 0 ? quip : `${quip} v${pass + 1}`).slice(0, 64);
  }

  onPhaseChange(phase) {
    this.clearTimers();
    const botIds = this.getBotIds();
    if (botIds.length === 0) return;

    if (phase === PHASES.STAGE1_WRITING && this.engine.stage1Wave) {
      botIds.forEach((pid, idx) => {
        const delay = 450 + Math.floor(Math.random() * 1400);
        this._schedule(delay, () => {
          if (this.engine.phase !== PHASES.STAGE1_WRITING || !this.engine.stage1Wave) return;
          const g = this.engine.stage1Wave.getGroupForPlayer(pid);
          if (g) {
            let res = this.engine.handleSubmitAnswer(pid, this._pickAnswer(idx + g.index * 7));
            if (!res.ok && (res.code === 'DUPLICATE' || res.code === 'TOO_CLOSE')) {
              res = this.engine.handleSubmitAnswer(pid, `${this._pickAnswer(idx + 17)} (${idx + 1})`);
            }
            this.onUpdate();
          } else if (this.engine.stage1Wave.audienceChallenge) {
            const opts = this.engine.stage1Wave.audienceChallenge.options;
            if (opts.length > 0) {
              this.engine.handleAudienceGuess(pid, opts[Math.floor(Math.random() * opts.length)]);
            }
          }
        });
      });
      return;
    }

    if (phase === PHASES.STAGE1_VOTING && this.engine.stage1Wave) {
      botIds.forEach((pid) => {
        const delay = 450 + Math.floor(Math.random() * 1300);
        this._schedule(delay, () => {
          if (this.engine.phase !== PHASES.STAGE1_VOTING || !this.engine.stage1Wave) return;
          const ballot = this.engine.stage1Wave.getVotingBallotFor(pid);
          if (ballot && ballot.options.length > 0) {
            const pick = ballot.options[Math.floor(Math.random() * ballot.options.length)];
            this.engine.handleCastVote(pid, { entryId: pick.id });
            this.onUpdate();
          }
        });
      });
      return;
    }

    if (phase === PHASES.STAGE2_WRITING && this.engine.stage2Bracket) {
      botIds.forEach((pid, idx) => {
        const slots = this.engine.stage2Bracket.assignments.get(pid) || [];
        if (slots.length > 0) {
          slots.forEach((_, slotNum) => {
            const delay = 500 + slotNum * 450 + Math.floor(Math.random() * 1200);
            this._schedule(delay, () => {
              if (this.engine.phase !== PHASES.STAGE2_WRITING || !this.engine.stage2Bracket) return;
              let res = this.engine.handleSubmitAnswer(pid, this._pickAnswer(idx + slotNum * 19));
              if (!res.ok && (res.code === 'DUPLICATE' || res.code === 'TOO_CLOSE')) {
                res = this.engine.handleSubmitAnswer(pid, `${this._pickAnswer(idx + 23)} (${slotNum + 1})`);
              }
              this.onUpdate();
            });
          });
        } else if (this.engine.stage2AudienceChallenge && idx % 3 === 0) {
          this._schedule(900 + Math.floor(Math.random() * 1800), () => {
            if (this.engine.phase !== PHASES.STAGE2_WRITING) return;
            const opts = this.engine.stage2AudienceChallenge?.options || [];
            if (opts.length > 0) {
              this.engine.handleAudienceGuess(pid, opts[Math.floor(Math.random() * opts.length)]);
            }
            this.engine.handleHypePulse(pid, ['fire', 'zap', 'laugh'][idx % 3]);
            this.onUpdate();
          });
        }
      });
      return;
    }

    if (phase === PHASES.STAGE2_PREDICT && this.engine.stage2Bracket) {
      const contenders = Array.from(this.engine.stage2Bracket.entries.values()).filter((e) => e.text);
      if (contenders.length === 0) return;
      botIds.forEach((pid) => {
        const delay = 350 + Math.floor(Math.random() * 1200);
        this._schedule(delay, () => {
          if (this.engine.phase !== PHASES.STAGE2_PREDICT) return;
          const pick = contenders[Math.floor(Math.random() * contenders.length)];
          this.engine.handlePredictPick(pid, pick.id);
          this.onUpdate();
        });
      });
      return;
    }

    if (phase === PHASES.STAGE2_MATCHUP_VOTE && this.engine.stage2Bracket) {
      botIds.forEach((pid) => {
        const delay = 550 + Math.floor(Math.random() * 1400);
        this._schedule(delay, () => {
          if (this.engine.phase !== PHASES.STAGE2_MATCHUP_VOTE || !this.engine.stage2Bracket) return;
          const m = this.engine.stage2Bracket.getCurrentMatchup();
          const perm = m ? this.engine.stage2Bracket.playerCanVoteOnMatchup(pid, m) : { canVote: false };
          if (perm.canVote) {
            const side = Math.random() < 0.5 ? 'left' : 'right';
            this.engine.handleCastVote(pid, { side });
          }
        });
      });
      return;
    }

    if (phase === PHASES.STAGE2_OVERTIME && this.engine.stage2Bracket) {
      botIds.forEach((pid) => {
        const side = Math.random() < 0.5 ? 'left' : 'right';
        for (let k = 0; k < 3; k++) {
          this._schedule(400 + k * 700 + Math.floor(Math.random() * 400), () => {
            if (this.engine.phase !== PHASES.STAGE2_OVERTIME) return;
            this.engine.handleOvertimeTap(pid, side, 2);
          });
        }
      });
    }
  }
}
