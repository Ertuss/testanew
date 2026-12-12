import type { PlayerSnapshot } from '@fps/shared';
import type { AppState, AppStateStore } from '../state.js';

export interface AppViewOptions {
  readonly onRequestPlay?: () => void;
}

/**
 * Taktiksel FPS Lobi ve HUD DOM bileşeni.
 * Güvenlik (docs/security.md): Asla innerHTML kullanmaz; yalnızca textContent kullanır.
 * Mimari (docs/architecture.md Yasak 4): Three.js veya scene.ts import etmez.
 */
export class AppView {
  private nicknameDraft = '';
  private roomCodeDraft = '';
  private readonly unsubscribe: () => void;

  constructor(
    private readonly root: HTMLElement,
    private readonly store: AppStateStore,
    private readonly options: AppViewOptions = {},
  ) {
    this.unsubscribe = store.subscribe((state) => this.render(state));
  }

  dispose(): void {
    this.unsubscribe();
    this.root.replaceChildren();
  }

  private render(state: AppState): void {
    if (state.status === 'success' || state.status === 'disconnected') {
      this.renderHud(state);
    } else {
      this.renderLobby(state);
    }
  }

  private renderLobby(state: AppState): void {
    const isLoading = state.status === 'loading';

    const screen = document.createElement('section');
    screen.className = 'lobby-screen';
    screen.setAttribute('aria-label', 'Oyun Lobisi');

    const card = document.createElement('div');
    card.className = 'lobby-card';
    if (isLoading) {
      card.setAttribute('aria-busy', 'true');
    }

    const brand = document.createElement('div');
    brand.className = 'lobby-brand';

    const title = document.createElement('h1');
    title.textContent = 'STRIKE5 // ARENA';

    const tag = document.createElement('span');
    tag.className = 'lobby-tag';
    tag.textContent = '5V5 TDM · 30 SKOR';
    brand.append(title, tag);
    card.appendChild(brand);

    const factions = document.createElement('div');
    factions.className = 'faction-strip';

    const redPill = document.createElement('div');
    redPill.className = 'faction-pill red';
    redPill.textContent = 'KIRMIZI TAKIM · AK-47';

    const bluePill = document.createElement('div');
    bluePill.className = 'faction-pill blue';
    bluePill.textContent = 'MAVİ TAKIM · M4';

    factions.append(redPill, bluePill);
    card.appendChild(factions);

    const subtitle = document.createElement('p');
    subtitle.className = 'lobby-subtitle';
    subtitle.textContent = 'Takma adını gir, yeni oda kur veya 6 karakterli oda koduyla maça katıl.';
    card.appendChild(subtitle);

    // Takma ad alanı + Oda Kur formu
    const createForm = document.createElement('form');
    createForm.id = 'create-room-form';

    const nickGroup = document.createElement('div');
    nickGroup.className = 'field-group';

    const nickLabel = document.createElement('label');
    nickLabel.htmlFor = 'nickname-input';
    nickLabel.textContent = 'Takma Ad';

    const nickInput = document.createElement('input');
    nickInput.id = 'nickname-input';
    nickInput.name = 'nickname';
    nickInput.type = 'text';
    nickInput.autocomplete = 'off';
    nickInput.placeholder = 'Örn: Şahin_01';
    nickInput.maxLength = 32;
    nickInput.value = this.nicknameDraft;
    nickInput.disabled = isLoading;
    nickInput.addEventListener('input', () => {
      this.nicknameDraft = nickInput.value;
    });

    nickGroup.append(nickLabel, nickInput);
    createForm.appendChild(nickGroup);

    const createRow = document.createElement('div');
    createRow.className = 'actions-row';
    createRow.style.marginTop = '0.75rem';

    const createBtn = document.createElement('button');
    createBtn.type = 'submit';
    createBtn.id = 'create-room-btn';
    createBtn.textContent = isLoading ? 'Bağlanıyor…' : 'Oda Kur';
    createBtn.disabled = isLoading;
    createRow.appendChild(createBtn);
    createForm.appendChild(createRow);

    createForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this.nicknameDraft = nickInput.value;
      void this.store.createRoom(nickInput.value);
    });

    card.appendChild(createForm);

    // Oda kodu + Odaya Katıl formu
    const joinForm = document.createElement('form');
    joinForm.id = 'join-room-form';

    const codeGroup = document.createElement('div');
    codeGroup.className = 'field-group';

    const codeLabel = document.createElement('label');
    codeLabel.htmlFor = 'room-code-input';
    codeLabel.textContent = 'Oda Kodu';

    const codeInput = document.createElement('input');
    codeInput.id = 'room-code-input';
    codeInput.name = 'roomCode';
    codeInput.type = 'text';
    codeInput.autocomplete = 'off';
    codeInput.placeholder = '6 karakterli oda kodu';
    codeInput.maxLength = 12;
    codeInput.value = this.roomCodeDraft;
    codeInput.disabled = isLoading;
    codeInput.addEventListener('input', () => {
      this.roomCodeDraft = codeInput.value;
    });

    codeGroup.append(codeLabel, codeInput);
    joinForm.appendChild(codeGroup);

    const joinRow = document.createElement('div');
    joinRow.className = 'actions-row';
    joinRow.style.marginTop = '0.75rem';

    const joinBtn = document.createElement('button');
    joinBtn.type = 'submit';
    joinBtn.id = 'join-room-btn';
    joinBtn.className = 'secondary';
    joinBtn.textContent = 'Odaya Katıl';
    joinBtn.disabled = isLoading;
    joinRow.appendChild(joinBtn);
    joinForm.appendChild(joinRow);

    joinForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this.nicknameDraft = nickInput.value;
      this.roomCodeDraft = codeInput.value;
      void this.store.joinRoom(codeInput.value, nickInput.value);
    });

    card.appendChild(joinForm);

    if (isLoading) {
      const loadingBanner = document.createElement('p');
      loadingBanner.className = 'status-banner';
      loadingBanner.setAttribute('role', 'status');
      loadingBanner.textContent = 'Sunucuya bağlanılıyor…';
      card.appendChild(loadingBanner);
    }

    if (state.status === 'error' && state.errorMessage) {
      const errorBanner = document.createElement('p');
      errorBanner.className = 'error-banner';
      errorBanner.setAttribute('role', 'alert');
      errorBanner.textContent = state.errorMessage;
      card.appendChild(errorBanner);
    }

    screen.appendChild(card);
    this.root.replaceChildren(screen);
  }

  private renderHud(state: AppState): void {
    const room = state.room;
    const selfPlayer = room?.players.find((p) => p.id === state.playerId) ?? null;
    const isMatchEnd = room?.matchStatus === 'match_end';
    const isEliminated = Boolean(selfPlayer && !selfPlayer.alive && !isMatchEnd);
    const isPaused =
      state.status === 'success' && !state.pointerLocked && !isEliminated && !isMatchEnd;

    const hud = document.createElement('section');
    hud.className = 'hud-screen';
    hud.setAttribute('aria-label', 'Oyun HUD');

    // 1) Üst Merkez Skor Tabelası + Oda Kodu
    const scorebar = document.createElement('header');
    scorebar.className = 'hud-scorebar';

    const redScoreCell = document.createElement('div');
    redScoreCell.className = 'score-cell red';
    const redLabel = document.createElement('span');
    redLabel.textContent = 'KIRMIZI';
    const redScoreVal = document.createElement('strong');
    redScoreVal.id = 'hud-score-red';
    redScoreVal.className = 'score-value';
    redScoreVal.textContent = String(room?.scores.red ?? 0);
    redScoreCell.append(redLabel, redScoreVal);

    const metaCell = document.createElement('div');
    metaCell.className = 'score-meta';
    const codeCaption = document.createElement('span');
    codeCaption.textContent = `ODA · HEDEF ${room?.scoreLimit ?? 30}`;
    const codeStrong = document.createElement('strong');
    codeStrong.id = 'hud-room-code';
    codeStrong.textContent = room?.roomCode ?? '—';
    metaCell.append(codeCaption, codeStrong);

    const blueScoreCell = document.createElement('div');
    blueScoreCell.className = 'score-cell blue';
    const blueScoreVal = document.createElement('strong');
    blueScoreVal.id = 'hud-score-blue';
    blueScoreVal.className = 'score-value';
    blueScoreVal.textContent = String(room?.scores.blue ?? 0);
    const blueLabel = document.createElement('span');
    blueLabel.textContent = 'MAVİ';
    blueScoreCell.append(blueScoreVal, blueLabel);

    scorebar.append(redScoreCell, metaCell, blueScoreCell);
    hud.appendChild(scorebar);

    // 2) Sağ Üst Kill-Feed (yalnızca textContent)
    const killFeed = document.createElement('ul');
    killFeed.id = 'kill-feed';
    killFeed.className = 'kill-feed';
    killFeed.setAttribute('aria-label', 'Öldürme Akışı');
    for (const entry of room?.killFeed ?? []) {
      const li = document.createElement('li');
      li.textContent = `${entry.killerNickname} [${entry.weapon}] ${entry.victimNickname}`;
      killFeed.appendChild(li);
    }
    hud.appendChild(killFeed);

    // 3) Merkez Dinamik Nişangâh ve Hit-Marker
    if (selfPlayer?.alive && !isMatchEnd) {
      const crosshair = document.createElement('div');
      crosshair.id = 'crosshair';
      crosshair.className = 'crosshair';
      crosshair.setAttribute('aria-hidden', 'true');

      const gapPx = Math.round(5 + Math.min(18, state.recoil.pitchRad * 65));
      const topBar = document.createElement('span');
      topBar.className = 'crosshair-bar top';
      topBar.style.bottom = `${gapPx}px`;

      const bottomBar = document.createElement('span');
      bottomBar.className = 'crosshair-bar bottom';
      bottomBar.style.top = `${gapPx}px`;

      const leftBar = document.createElement('span');
      leftBar.className = 'crosshair-bar left';
      leftBar.style.right = `${gapPx}px`;

      const rightBar = document.createElement('span');
      rightBar.className = 'crosshair-bar right';
      rightBar.style.left = `${gapPx}px`;

      crosshair.append(topBar, bottomBar, leftBar, rightBar);
      hud.appendChild(crosshair);
    }

    if (state.hitMarkerActive) {
      const hitMarker = document.createElement('div');
      hitMarker.id = 'hit-marker';
      hitMarker.className = state.hitMarkerEliminated ? 'hit-marker eliminated' : 'hit-marker';
      hitMarker.setAttribute('aria-hidden', 'true');
      hitMarker.textContent = '×';
      hud.appendChild(hitMarker);
    }

    // 4) Alt Sol Can ve Takım
    const vitals = document.createElement('div');
    vitals.className = 'hud-vitals';
    const vitalsRow = document.createElement('div');
    vitalsRow.className = 'vitals-row';

    const healthStrong = document.createElement('strong');
    healthStrong.id = 'hud-health';
    healthStrong.className = 'health-number';
    healthStrong.textContent = selfPlayer ? String(selfPlayer.health) : '0';

    const teamStrong = document.createElement('strong');
    teamStrong.id = 'hud-team';
    teamStrong.className = selfPlayer?.team === 'red' ? 'team-red' : 'team-blue';
    teamStrong.textContent = selfPlayer ? (selfPlayer.team === 'red' ? 'Kırmızı' : 'Mavi') : '—';

    vitalsRow.append(healthStrong, teamStrong);

    const barTrack = document.createElement('div');
    barTrack.className = 'health-bar-track';
    const barFill = document.createElement('div');
    barFill.className = 'health-bar-fill';
    barFill.style.width = `${Math.max(0, Math.min(100, selfPlayer?.health ?? 0))}%`;
    barTrack.appendChild(barFill);

    vitals.append(vitalsRow, barTrack);
    hud.appendChild(vitals);

    // 5) Alt Sağ Silah ve Şarjör
    const weaponPanel = document.createElement('div');
    weaponPanel.className = 'hud-weapon-panel';

    const weaponStrong = document.createElement('strong');
    weaponStrong.id = 'hud-weapon';
    weaponStrong.className = 'weapon-name';
    weaponStrong.textContent = selfPlayer?.weapon ?? '—';

    const ammoEl = document.createElement('div');
    ammoEl.id = 'hud-ammo';
    ammoEl.className = 'ammo-readout';
    ammoEl.textContent = selfPlayer ? `${selfPlayer.ammo} / ${selfPlayer.maxAmmo}` : '0 / 0';

    weaponPanel.append(weaponStrong, ammoEl);

    if (selfPlayer?.reloading) {
      const reloadBadge = document.createElement('span');
      reloadBadge.id = 'hud-reload-badge';
      reloadBadge.className = 'reload-badge';
      reloadBadge.setAttribute('role', 'status');
      reloadBadge.textContent = 'DOLDURULUYOR…';
      weaponPanel.appendChild(reloadBadge);
    }
    hud.appendChild(weaponPanel);

    // 6) Tab Skor Tablosu (L-1: #team-list-red ve #team-list-blue DOM'da korunur, Tab kapalıyken CSS/aria-hidden)
    const scoreboardVisible = state.scoreboardOpen && !isMatchEnd;
    const scoreboard = document.createElement('div');
    scoreboard.id = 'scoreboard-overlay';
    scoreboard.className = scoreboardVisible
      ? 'scoreboard-overlay'
      : 'scoreboard-overlay is-hidden';
    scoreboard.setAttribute('aria-hidden', scoreboardVisible ? 'false' : 'true');

    const redPlayers = room?.players.filter((p) => p.team === 'red') ?? [];
    const bluePlayers = room?.players.filter((p) => p.team === 'blue') ?? [];

    scoreboard.append(
      this.makeTeamPanel('Kırmızı Takım (AK-47)', 'team-list-red', 'team-red', redPlayers),
      this.makeTeamPanel('Mavi Takım (M4)', 'team-list-blue', 'team-blue', bluePlayers),
    );
    hud.appendChild(scoreboard);

    // 7) Duraklama Katmanı (paused) — #leave-room-btn burada görünür; oynarken de DOM'da erişilebilir kalır
    if (isPaused) {
      const pausedWrap = document.createElement('div');
      pausedWrap.id = 'paused-overlay';
      pausedWrap.className = 'center-overlay';
      pausedWrap.setAttribute('role', 'status');

      const panel = document.createElement('div');
      panel.className = 'overlay-panel';

      const heading = document.createElement('h2');
      heading.textContent = `ODA ${room?.roomCode ?? '—'} · HAZIR`;

      const controls = document.createElement('div');
      controls.className = 'controls-strip';
      controls.textContent =
        'WASD: Hareket · Fare: Nişan · Sol Tık: Ateş · R: Doldur · Tab: Skor · Esc: Duraklat';

      const actions = document.createElement('div');
      actions.className = 'actions-row';
      actions.style.justifyContent = 'center';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.id = 'resume-play-btn';
      playBtn.textContent = 'Oyuna Başlamak İçin Tıkla';
      playBtn.addEventListener('click', () => {
        this.options.onRequestPlay?.();
      });

      const leaveBtn = this.makeLeaveButton(state);
      actions.append(playBtn, leaveBtn);
      panel.append(heading, controls, actions);
      pausedWrap.appendChild(panel);
      hud.appendChild(pausedWrap);
    } else {
      // Oynarken veya diğer durumlarda #leave-room-btn erişilebilir kalır
      const leaveBtn = this.makeLeaveButton(state);
      leaveBtn.style.position = 'absolute';
      leaveBtn.style.top = '0.85rem';
      leaveBtn.style.left = '1rem';
      leaveBtn.style.pointerEvents = 'auto';
      hud.appendChild(leaveBtn);
    }

    // 8) Ölüm / Yeniden Doğma Katmanı (eliminated)
    if (isEliminated && selfPlayer && room) {
      const elimWrap = document.createElement('div');
      elimWrap.id = 'eliminated-overlay';
      elimWrap.className = 'center-overlay';
      elimWrap.setAttribute('role', 'status');

      const panel = document.createElement('div');
      panel.className = 'overlay-panel';

      const heading = document.createElement('h2');
      heading.className = 'team-red';
      heading.textContent = 'ELENDİNİZ';

      const remainingSec =
        selfPlayer.respawnAtMs !== null
          ? Math.max(0, Math.ceil((selfPlayer.respawnAtMs - room.serverTimeMs) / 1000))
          : 3;

      const latestKill = [...room.killFeed]
        .reverse()
        .find((k) => k.victimNickname === selfPlayer.nickname);

      const info = document.createElement('p');
      info.textContent = latestKill
        ? `${latestKill.killerNickname} [${latestKill.weapon}] tarafından elendiniz.`
        : 'Yeniden doğma bekleniyor…';

      const countdown = document.createElement('p');
      countdown.id = 'respawn-countdown';
      countdown.textContent = `${remainingSec} sn içinde yeniden doğacaksınız`;

      panel.append(heading, info, countdown);
      elimWrap.appendChild(panel);
      hud.appendChild(elimWrap);
    }

    // 9) Maç Sonu Katmanı (match_end)
    if (isMatchEnd && room) {
      const endWrap = document.createElement('div');
      endWrap.id = 'match-end-overlay';
      endWrap.className = 'center-overlay';
      endWrap.setAttribute('role', 'status');

      const panel = document.createElement('div');
      panel.className = 'overlay-panel';

      const heading = document.createElement('h2');
      heading.className = room.winnerTeam === 'red' ? 'team-red' : 'team-blue';
      heading.textContent =
        room.winnerTeam === 'red' ? 'KIRMIZI TAKIM KAZANDI!' : 'MAVİ TAKIM KAZANDI!';

      const scoreLine = document.createElement('p');
      scoreLine.id = 'match-end-score';
      scoreLine.textContent = `Final Skor: Kırmızı ${room.scores.red} – ${room.scores.blue} Mavi`;

      const resetSec =
        room.matchResetAtMs !== null
          ? Math.max(0, Math.ceil((room.matchResetAtMs - room.serverTimeMs) / 1000))
          : 5;

      const countdown = document.createElement('p');
      countdown.id = 'match-reset-countdown';
      countdown.textContent = `Yeni maç ${resetSec} sn içinde başlıyor…`;

      const summaryList = document.createElement('ul');
      summaryList.id = 'match-end-players';
      summaryList.style.listStyle = 'none';
      summaryList.style.padding = '0';
      summaryList.style.margin = '0';
      for (const p of room.players) {
        const li = document.createElement('li');
        li.textContent = `${p.nickname} (${p.team === 'red' ? 'Kırmızı' : 'Mavi'}) — ${p.kills}K / ${p.deaths}D`;
        summaryList.appendChild(li);
      }

      panel.append(heading, scoreLine, summaryList, countdown);
      endWrap.appendChild(panel);
      hud.appendChild(endWrap);
    }

    // 10) Bağlantı Kopması Katmanı (disconnected)
    if (state.status === 'disconnected') {
      const banner = document.createElement('div');
      banner.className = 'disconnect-banner';
      banner.setAttribute('role', 'alert');

      const msg = document.createElement('span');
      msg.textContent = state.errorMessage ?? 'Sunucu bağlantısı koptu.';

      const actions = document.createElement('div');
      actions.className = 'actions-row';

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.id = 'retry-btn';
      retryBtn.textContent = 'Tekrar Dene';
      retryBtn.addEventListener('click', () => {
        void this.store.retryLastAction();
      });

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.id = 'back-to-lobby-btn';
      backBtn.className = 'secondary';
      backBtn.textContent = 'Lobiye Dön';
      backBtn.addEventListener('click', () => {
        this.store.returnToLobby();
      });

      actions.append(retryBtn, backBtn);
      banner.append(msg, actions);
      hud.appendChild(banner);
    }

    this.root.replaceChildren(hud);
  }

  private makeLeaveButton(state: AppState): HTMLButtonElement {
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.id = 'leave-room-btn';
    leaveBtn.className = 'danger';
    leaveBtn.textContent = state.isLeaving ? 'Ayrılınıyor…' : 'Odadan Ayrıl';
    leaveBtn.disabled = state.isLeaving;
    leaveBtn.addEventListener('click', () => {
      this.store.leaveRoom();
    });
    return leaveBtn;
  }

  private makeTeamPanel(
    heading: string,
    listId: string,
    colorClass: string,
    players: readonly PlayerSnapshot[],
  ): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'team-panel';

    const h2 = document.createElement('h2');
    h2.className = colorClass;
    h2.textContent = `${heading} (${players.length})`;

    const ul = document.createElement('ul');
    ul.id = listId;
    for (const player of players) {
      const li = document.createElement('li');
      li.textContent = `${player.nickname} — ${player.weapon} · ${player.kills}K/${player.deaths}D (${player.health} HP)`;
      ul.appendChild(li);
    }

    panel.append(h2, ul);
    return panel;
  }
}
