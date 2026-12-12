import type { KillFeedEntry, PlayerSnapshot } from '@fps/shared';
import { classifyPing } from '../motion.js';
import { isAssetGateBlocking, type AppState, type AppStateStore } from '../state.js';

export interface AppViewOptions {
  readonly onRequestPlay?: () => void;
}

interface HudDomRefs {
  readonly hud: HTMLElement;
  readonly fpsValue: HTMLElement;
  readonly pingValue: HTMLElement;
  readonly audioStatusValue: HTMLElement;
  readonly scoreRed: HTMLElement;
  readonly scoreBlue: HTMLElement;
  readonly codeCaption: HTMLElement;
  readonly roomCode: HTMLElement;
  readonly killFeed: HTMLUListElement;
  readonly crosshair: HTMLElement;
  readonly crosshairTop: HTMLElement;
  readonly crosshairBottom: HTMLElement;
  readonly crosshairLeft: HTMLElement;
  readonly crosshairRight: HTMLElement;
  readonly hitMarker: HTMLElement;
  readonly healthValue: HTMLElement;
  readonly teamValue: HTMLElement;
  readonly healthBarFill: HTMLElement;
  readonly weaponPanel: HTMLElement;
  readonly weaponValue: HTMLElement;
  readonly ammoValue: HTMLElement;
  readonly reloadBadge: HTMLElement;
  readonly scoreboard: HTMLElement;
  readonly redHeading: HTMLElement;
  readonly blueHeading: HTMLElement;
  readonly redList: HTMLUListElement;
  readonly blueList: HTMLUListElement;
  readonly pausedWrap: HTMLElement;
  readonly pausedHeading: HTMLElement;
  readonly volumeSlider: HTMLInputElement;
  readonly volumePercent: HTMLElement;
  readonly muteToggleBtn: HTMLButtonElement;
  readonly pausedActions: HTMLElement;
  readonly copyStatus: HTMLElement;
  readonly leaveBtn: HTMLButtonElement;
  readonly elimWrap: HTMLElement;
  readonly elimInfo: HTMLElement;
  readonly elimCountdown: HTMLElement;
  readonly matchEndWrap: HTMLElement;
  readonly matchEndHeading: HTMLElement;
  readonly matchEndScore: HTMLElement;
  readonly matchEndPlayers: HTMLUListElement;
  readonly matchEndCountdown: HTMLElement;
  readonly disconnectBanner: HTMLElement;
  readonly disconnectMsg: HTMLElement;
  readonly assetLoadingWrap: HTMLElement;
  readonly assetProgressBar: HTMLElement;
  readonly assetProgressFill: HTMLElement;
  readonly assetProgressText: HTMLElement;
  readonly assetErrorWrap: HTMLElement;
  readonly assetErrorMsg: HTMLElement;
  lastPausedState: boolean | null;
  lastKillFeedKey: string;
  lastRedKey: string;
  lastBlueKey: string;
  lastMatchEndPlayersKey: string;
}

/**
 * Taktiksel FPS Lobi ve HUD DOM bileşeni.
 * Güvenlik (docs/security.md): Asla innerHTML kullanmaz; yalnızca textContent kullanır.
 * Mimari (docs/architecture.md Yasak 4): Three.js veya scene.ts import etmez.
 * Performans (H-1): HUD düğümleri kalıcıdır, sıcak yolda (mousemove/30Hz) yıkılıp yeniden kurulmaz.
 */
export class AppView {
  private nicknameDraft = '';
  private roomCodeDraft = '';
  private hudDom: HudDomRefs | null = null;
  private lastHudState: AppState | null = null;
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
    this.hudDom = null;
    this.lastHudState = null;
    this.root.replaceChildren();
  }

  private render(state: AppState): void {
    if (state.status === 'success' || state.status === 'disconnected') {
      if (this.shouldSkipHudUpdate(state)) {
        return;
      }
      this.lastHudState = state;
      this.renderHudInPlace(state);
    } else {
      this.hudDom = null;
      this.lastHudState = null;
      this.renderLobby(state);
    }
  }

  /**
   * H-1: Yalnızca localYawRad / localPitchRad değiştiyse (mousemove) HUD güncellemesi yapılmaz.
   */
  private shouldSkipHudUpdate(next: AppState): boolean {
    const prev = this.lastHudState;
    if (!prev || !this.hudDom) return false;
    return (
      prev.status === next.status &&
      prev.playerId === next.playerId &&
      prev.room === next.room &&
      prev.errorMessage === next.errorMessage &&
      prev.isLeaving === next.isLeaving &&
      prev.pointerLocked === next.pointerLocked &&
      prev.scoreboardOpen === next.scoreboardOpen &&
      prev.hitMarkerActive === next.hitMarkerActive &&
      prev.hitMarkerEliminated === next.hitMarkerEliminated &&
      prev.recoil.pitchRad === next.recoil.pitchRad &&
      prev.fps === next.fps &&
      prev.pingMs === next.pingMs &&
      prev.audioVolume === next.audioVolume &&
      prev.audioMuted === next.audioMuted &&
      prev.assetStatus === next.assetStatus
    );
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

  private mountHud(): HudDomRefs {
    const hud = document.createElement('section');
    hud.className = 'hud-screen';
    hud.setAttribute('aria-label', 'Oyun HUD');

    // 0) Sol Üst Telemetri Şeridi: FPS + Renkli Ping (ms) + Ses Durumu
    const telemetry = document.createElement('div');
    telemetry.className = 'hud-telemetry';
    telemetry.setAttribute('aria-label', 'Performans ve Ses Göstergesi');

    const fpsValue = document.createElement('span');
    fpsValue.id = 'hud-fps';
    fpsValue.className = 'telemetry-pill';

    const pingValue = document.createElement('span');
    pingValue.id = 'hud-ping';
    pingValue.className = 'telemetry-pill ping-unknown';

    const audioStatusValue = document.createElement('span');
    audioStatusValue.id = 'hud-audio-status';
    audioStatusValue.className = 'telemetry-pill';

    telemetry.append(fpsValue, pingValue, audioStatusValue);
    hud.appendChild(telemetry);

    // 1) Üst Merkez Skor Tabelası + Oda Kodu
    const scorebar = document.createElement('header');
    scorebar.className = 'hud-scorebar';

    const redScoreCell = document.createElement('div');
    redScoreCell.className = 'score-cell red';
    const redLabel = document.createElement('span');
    redLabel.textContent = 'KIRMIZI';
    const scoreRed = document.createElement('strong');
    scoreRed.id = 'hud-score-red';
    scoreRed.className = 'score-value';
    redScoreCell.append(redLabel, scoreRed);

    const metaCell = document.createElement('div');
    metaCell.className = 'score-meta';
    const codeCaption = document.createElement('span');
    const roomCode = document.createElement('strong');
    roomCode.id = 'hud-room-code';
    metaCell.append(codeCaption, roomCode);

    const blueScoreCell = document.createElement('div');
    blueScoreCell.className = 'score-cell blue';
    const scoreBlue = document.createElement('strong');
    scoreBlue.id = 'hud-score-blue';
    scoreBlue.className = 'score-value';
    const blueLabel = document.createElement('span');
    blueLabel.textContent = 'MAVİ';
    blueScoreCell.append(scoreBlue, blueLabel);

    scorebar.append(redScoreCell, metaCell, blueScoreCell);
    hud.appendChild(scorebar);

    // 2) Sağ Üst Kill-Feed
    const killFeed = document.createElement('ul');
    killFeed.id = 'kill-feed';
    killFeed.className = 'kill-feed';
    killFeed.setAttribute('aria-label', 'Öldürme Akışı');
    hud.appendChild(killFeed);

    // 3) Dinamik Nişangâh ve Hit-Marker (kalıcı düğümler, görünürlük değişince eklenip çıkarılır)
    const crosshair = document.createElement('div');
    crosshair.id = 'crosshair';
    crosshair.className = 'crosshair';
    crosshair.setAttribute('aria-hidden', 'true');
    const crosshairTop = document.createElement('span');
    crosshairTop.className = 'crosshair-bar top';
    const crosshairBottom = document.createElement('span');
    crosshairBottom.className = 'crosshair-bar bottom';
    const crosshairLeft = document.createElement('span');
    crosshairLeft.className = 'crosshair-bar left';
    const crosshairRight = document.createElement('span');
    crosshairRight.className = 'crosshair-bar right';
    crosshair.append(crosshairTop, crosshairBottom, crosshairLeft, crosshairRight);

    const hitMarker = document.createElement('div');
    hitMarker.id = 'hit-marker';
    hitMarker.className = 'hit-marker';
    hitMarker.setAttribute('aria-hidden', 'true');
    hitMarker.textContent = '×';

    // 4) Alt Sol Can ve Takım
    const vitals = document.createElement('div');
    vitals.className = 'hud-vitals';
    const vitalsRow = document.createElement('div');
    vitalsRow.className = 'vitals-row';
    const healthValue = document.createElement('strong');
    healthValue.id = 'hud-health';
    healthValue.className = 'health-number';
    const teamValue = document.createElement('strong');
    teamValue.id = 'hud-team';
    vitalsRow.append(healthValue, teamValue);

    const barTrack = document.createElement('div');
    barTrack.className = 'health-bar-track';
    const healthBarFill = document.createElement('div');
    healthBarFill.className = 'health-bar-fill';
    barTrack.appendChild(healthBarFill);
    vitals.append(vitalsRow, barTrack);
    hud.appendChild(vitals);

    // 5) Alt Sağ Silah ve Şarjör
    const weaponPanel = document.createElement('div');
    weaponPanel.className = 'hud-weapon-panel';
    const weaponValue = document.createElement('strong');
    weaponValue.id = 'hud-weapon';
    weaponValue.className = 'weapon-name';
    const ammoValue = document.createElement('div');
    ammoValue.id = 'hud-ammo';
    ammoValue.className = 'ammo-readout';
    weaponPanel.append(weaponValue, ammoValue);
    hud.appendChild(weaponPanel);

    const reloadBadge = document.createElement('span');
    reloadBadge.id = 'hud-reload-badge';
    reloadBadge.className = 'reload-badge';
    reloadBadge.setAttribute('role', 'status');
    reloadBadge.textContent = 'DOLDURULUYOR…';

    // 6) Tab Skor Tablosu (DOM'da kalıcı, Tab kapalıyken CSS/aria-hidden)
    const scoreboard = document.createElement('div');
    scoreboard.id = 'scoreboard-overlay';
    scoreboard.className = 'scoreboard-overlay is-hidden';
    scoreboard.setAttribute('aria-hidden', 'true');

    const redPanel = document.createElement('div');
    redPanel.className = 'team-panel';
    const redHeading = document.createElement('h2');
    redHeading.className = 'team-red';
    const redList = document.createElement('ul');
    redList.id = 'team-list-red';
    redPanel.append(redHeading, redList);

    const bluePanel = document.createElement('div');
    bluePanel.className = 'team-panel';
    const blueHeading = document.createElement('h2');
    blueHeading.className = 'team-blue';
    const blueList = document.createElement('ul');
    blueList.id = 'team-list-blue';
    bluePanel.append(blueHeading, blueList);

    scoreboard.append(redPanel, bluePanel);
    hud.appendChild(scoreboard);

    // 7) Kalıcı Odadan Ayrıl düğmesi + Paused katmanı
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.id = 'leave-room-btn';
    leaveBtn.className = 'danger';
    leaveBtn.textContent = 'Odadan Ayrıl';
    leaveBtn.addEventListener('click', () => {
      this.store.leaveRoom();
    });

    const pausedWrap = document.createElement('div');
    pausedWrap.id = 'paused-overlay';
    pausedWrap.className = 'center-overlay';
    pausedWrap.setAttribute('role', 'status');
    const pausedPanel = document.createElement('div');
    pausedPanel.className = 'overlay-panel';
    const pausedHeading = document.createElement('h2');
    const controls = document.createElement('div');
    controls.className = 'controls-strip';
    controls.textContent =
      'WASD: Hareket · Fare: Nişan · Sol Tık: Ateş · R: Doldur · M: Ses · Tab: Skor · Esc: Duraklat';

    // Spec 0004 AC-9: zıplama ve sessiz yürüme kontrolleri (okunabilir metin, odaklanamaz — Tab sırası değişmez)
    const movementControls = document.createElement('ul');
    movementControls.id = 'movement-controls';
    movementControls.className = 'controls-list';
    movementControls.setAttribute('aria-label', 'Hareket kontrolleri');
    for (const [key, action] of [
      ['Space', 'Zıpla'],
      ['Shift (basılı tut)', 'Sessiz yürü'],
    ] as const) {
      const item = document.createElement('li');
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      item.append(kbd, `: ${action}`);
      movementControls.appendChild(item);
    }

    // AC-7: Erişilebilir ses düzeyi kaydırıcısı (label + aria-valuetext) ve sessize alma düğmesi (aria-pressed)
    const audioControls = document.createElement('div');
    audioControls.className = 'audio-controls';

    const sliderRow = document.createElement('div');
    sliderRow.className = 'audio-slider-row';
    const volumeLabel = document.createElement('label');
    volumeLabel.htmlFor = 'volume-slider';
    volumeLabel.textContent = 'Ses Düzeyi';
    const volumePercent = document.createElement('span');
    volumePercent.id = 'volume-value-label';
    sliderRow.append(volumeLabel, volumePercent);

    const volumeSlider = document.createElement('input');
    volumeSlider.id = 'volume-slider';
    volumeSlider.type = 'range';
    volumeSlider.min = '0';
    volumeSlider.max = '100';
    volumeSlider.step = '1';
    volumeSlider.addEventListener('input', () => {
      const pct = Number(volumeSlider.value);
      if (Number.isFinite(pct)) {
        this.store.setAudioVolume(pct / 100);
      }
    });

    const muteToggleBtn = document.createElement('button');
    muteToggleBtn.type = 'button';
    muteToggleBtn.id = 'mute-toggle-btn';
    muteToggleBtn.className = 'secondary';
    muteToggleBtn.addEventListener('click', () => {
      this.store.toggleAudioMuted();
    });

    audioControls.append(sliderRow, volumeSlider, muteToggleBtn);

    const pausedActions = document.createElement('div');
    pausedActions.className = 'actions-row';
    pausedActions.style.justifyContent = 'center';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.id = 'resume-play-btn';
    playBtn.textContent = 'Oyuna Başlamak İçin Tıkla';
    playBtn.addEventListener('click', () => {
      this.options.onRequestPlay?.();
    });

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.id = 'copy-room-code-btn';
    copyBtn.className = 'secondary';
    copyBtn.textContent = 'Oda Kodunu Kopyala';

    const copyStatus = document.createElement('p');
    copyStatus.id = 'copy-room-status';
    copyStatus.setAttribute('role', 'status');
    copyStatus.style.minHeight = '1.1rem';

    copyBtn.addEventListener('click', () => {
      const code = this.store.getState().room?.roomCode;
      if (!code) return;
      const clipboard = navigator.clipboard;
      if (clipboard && typeof clipboard.writeText === 'function') {
        void clipboard.writeText(code).then(
          () => {
            copyStatus.textContent = `Oda kodu kopyalandı: ${code}`;
          },
          () => {
            copyStatus.textContent = `Oda kodu: ${code}`;
          },
        );
      } else {
        copyStatus.textContent = `Oda kodu: ${code}`;
      }
    });

    pausedActions.append(playBtn, copyBtn);
    pausedPanel.append(pausedHeading, controls, movementControls, audioControls, pausedActions, copyStatus);
    pausedWrap.appendChild(pausedPanel);

    // 8) Ölüm katmanı (eliminated)
    const elimWrap = document.createElement('div');
    elimWrap.id = 'eliminated-overlay';
    elimWrap.className = 'center-overlay';
    elimWrap.setAttribute('role', 'status');
    const elimPanel = document.createElement('div');
    elimPanel.className = 'overlay-panel';
    const elimHeading = document.createElement('h2');
    elimHeading.className = 'team-red';
    elimHeading.textContent = 'ELENDİNİZ';
    const elimInfo = document.createElement('p');
    const elimCountdown = document.createElement('p');
    elimCountdown.id = 'respawn-countdown';
    elimPanel.append(elimHeading, elimInfo, elimCountdown);
    elimWrap.appendChild(elimPanel);

    // 9) Maç sonu katmanı (match_end)
    const matchEndWrap = document.createElement('div');
    matchEndWrap.id = 'match-end-overlay';
    matchEndWrap.className = 'center-overlay';
    matchEndWrap.setAttribute('role', 'status');
    const matchEndPanel = document.createElement('div');
    matchEndPanel.className = 'overlay-panel';
    const matchEndHeading = document.createElement('h2');
    const matchEndScore = document.createElement('p');
    matchEndScore.id = 'match-end-score';
    const matchEndPlayers = document.createElement('ul');
    matchEndPlayers.id = 'match-end-players';
    matchEndPlayers.style.listStyle = 'none';
    matchEndPlayers.style.padding = '0';
    matchEndPlayers.style.margin = '0';
    const matchEndCountdown = document.createElement('p');
    matchEndCountdown.id = 'match-reset-countdown';
    matchEndPanel.append(matchEndHeading, matchEndScore, matchEndPlayers, matchEndCountdown);
    matchEndWrap.appendChild(matchEndPanel);

    // 10) Bağlantı Kopması katmanı (disconnected)
    const disconnectBanner = document.createElement('div');
    disconnectBanner.className = 'disconnect-banner';
    disconnectBanner.setAttribute('role', 'alert');
    const disconnectMsg = document.createElement('span');
    const discActions = document.createElement('div');
    discActions.className = 'actions-row';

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

    discActions.append(retryBtn, backBtn);
    disconnectBanner.append(disconnectMsg, discActions);

    // 11) Spec 0005: asset yükleme ekranı (ilerleme yüzdesi, ekran okuyucuya duyurulur)
    const assetLoadingWrap = document.createElement('div');
    assetLoadingWrap.id = 'asset-loading-overlay';
    assetLoadingWrap.className = 'center-overlay';
    const assetLoadingPanel = document.createElement('div');
    assetLoadingPanel.className = 'overlay-panel';
    const assetLoadingHeading = document.createElement('h2');
    assetLoadingHeading.textContent = 'OYUN YÜKLENİYOR';
    const assetProgressBar = document.createElement('div');
    assetProgressBar.id = 'asset-progress';
    assetProgressBar.className = 'asset-progress';
    assetProgressBar.setAttribute('role', 'progressbar');
    assetProgressBar.setAttribute('aria-label', 'Oyun dosyalarının yüklenme ilerlemesi');
    assetProgressBar.setAttribute('aria-valuemin', '0');
    assetProgressBar.setAttribute('aria-valuemax', '100');
    const assetProgressFill = document.createElement('div');
    assetProgressFill.className = 'asset-progress-fill';
    assetProgressBar.appendChild(assetProgressFill);
    const assetProgressText = document.createElement('p');
    assetProgressText.id = 'asset-progress-text';
    assetProgressText.setAttribute('aria-live', 'polite');
    assetLoadingPanel.append(assetLoadingHeading, assetProgressBar, assetProgressText);
    assetLoadingWrap.appendChild(assetLoadingPanel);

    // 12) Spec 0005: asset yükleme hatası (yüklenemeyen asset adı + klavyeyle kullanılabilen Yeniden dene)
    const assetErrorWrap = document.createElement('div');
    assetErrorWrap.id = 'asset-error-overlay';
    assetErrorWrap.className = 'center-overlay';
    assetErrorWrap.setAttribute('role', 'alert');
    const assetErrorPanel = document.createElement('div');
    assetErrorPanel.className = 'overlay-panel';
    const assetErrorHeading = document.createElement('h2');
    assetErrorHeading.className = 'team-red';
    assetErrorHeading.textContent = 'OYUN DOSYALARI YÜKLENEMEDİ';
    const assetErrorMsg = document.createElement('p');
    assetErrorMsg.id = 'asset-error-message';
    const assetRetryBtn = document.createElement('button');
    assetRetryBtn.type = 'button';
    assetRetryBtn.id = 'asset-retry-btn';
    assetRetryBtn.textContent = 'Yeniden dene';
    assetRetryBtn.addEventListener('click', () => {
      this.store.retryAssets();
    });
    assetErrorPanel.append(assetErrorHeading, assetErrorMsg, assetRetryBtn);
    assetErrorWrap.appendChild(assetErrorPanel);

    this.root.replaceChildren(hud);

    return {
      hud,
      fpsValue,
      pingValue,
      audioStatusValue,
      scoreRed,
      scoreBlue,
      codeCaption,
      roomCode,
      killFeed,
      crosshair,
      crosshairTop,
      crosshairBottom,
      crosshairLeft,
      crosshairRight,
      hitMarker,
      healthValue,
      teamValue,
      healthBarFill,
      weaponPanel,
      weaponValue,
      ammoValue,
      reloadBadge,
      scoreboard,
      redHeading,
      blueHeading,
      redList,
      blueList,
      pausedWrap,
      pausedHeading,
      volumeSlider,
      volumePercent,
      muteToggleBtn,
      pausedActions,
      copyStatus,
      leaveBtn,
      elimWrap,
      elimInfo,
      elimCountdown,
      matchEndWrap,
      matchEndHeading,
      matchEndScore,
      matchEndPlayers,
      matchEndCountdown,
      disconnectBanner,
      disconnectMsg,
      assetLoadingWrap,
      assetProgressBar,
      assetProgressFill,
      assetProgressText,
      assetErrorWrap,
      assetErrorMsg,
      lastPausedState: null,
      lastKillFeedKey: '',
      lastRedKey: '',
      lastBlueKey: '',
      lastMatchEndPlayersKey: '',
    };
  }

  private renderHudInPlace(state: AppState): void {
    const dom = this.hudDom ?? (this.hudDom = this.mountHud());
    const room = state.room;
    const selfPlayer = room?.players.find((p) => p.id === state.playerId) ?? null;
    const isMatchEnd = room?.matchStatus === 'match_end';
    const isEliminated = Boolean(selfPlayer && !selfPlayer.alive && !isMatchEnd);
    // Spec 0005: yükleme / hata ekranı oda ekranını örter; idle (testMode) ve ready engellemez
    const assetBlocking = isAssetGateBlocking(state.assetStatus);
    const isPaused =
      state.status === 'success' &&
      !state.pointerLocked &&
      !isEliminated &&
      !isMatchEnd &&
      !assetBlocking;

    // 0) Telemetri: FPS + Renkli Ping (ms) + Ses Durumu
    // Ölçüm yokken (ilk 500 ms veya rAF kapalı statik mod) yanıltıcı "0 FPS" yerine "—" göster
    dom.fpsValue.textContent = state.fps > 0 ? `${state.fps} FPS` : '— FPS';
    if (state.pingMs === null) {
      dom.pingValue.textContent = 'Ping: — ms';
      dom.pingValue.className = 'telemetry-pill ping-unknown';
    } else {
      const quality = classifyPing(state.pingMs);
      dom.pingValue.textContent = `Ping: ${state.pingMs} ms`;
      dom.pingValue.className = `telemetry-pill ping-${quality}`;
    }

    const volPct = Math.round(state.audioVolume * 100);
    const isEffectivelyMuted = state.audioMuted || volPct <= 0;
    dom.audioStatusValue.textContent = isEffectivelyMuted ? 'Ses: Sessiz (M)' : `Ses: %${volPct}`;
    dom.audioStatusValue.className = isEffectivelyMuted
      ? 'telemetry-pill audio-muted'
      : 'telemetry-pill';

    // Paused ses denetimleri (AC-7)
    dom.volumeSlider.value = String(volPct);
    dom.volumeSlider.setAttribute('aria-valuetext', `%${volPct}`);
    dom.volumePercent.textContent = `%${volPct}`;
    dom.muteToggleBtn.setAttribute('aria-pressed', state.audioMuted ? 'true' : 'false');
    dom.muteToggleBtn.textContent = state.audioMuted ? 'Sesi Aç (M)' : 'Sesi Kapat (M)';

    // 1) Skor & Oda Kodu
    dom.scoreRed.textContent = String(room?.scores.red ?? 0);
    dom.scoreBlue.textContent = String(room?.scores.blue ?? 0);
    dom.codeCaption.textContent = `ODA · HEDEF ${room?.scoreLimit ?? 30}`;
    dom.roomCode.textContent = room?.roomCode ?? '—';

    // 2) Kill-Feed (yalnızca değiştiğinde güncelle)
    const entries: readonly KillFeedEntry[] = room?.killFeed ?? [];
    const killFeedKey = entries
      .map((e) => `${e.id}:${e.killerNickname}:${e.weapon}:${e.victimNickname}`)
      .join('|');
    if (killFeedKey !== dom.lastKillFeedKey) {
      dom.lastKillFeedKey = killFeedKey;
      const items = entries.map((entry) => {
        const li = document.createElement('li');
        li.textContent = `${entry.killerNickname} [${entry.weapon}] ${entry.victimNickname}`;
        return li;
      });
      dom.killFeed.replaceChildren(...items);
    }

    // 3) Dinamik Nişangâh ve Hit-Marker
    const showCrosshair = Boolean(selfPlayer?.alive && !isMatchEnd);
    this.syncChildPresence(dom.hud, dom.crosshair, showCrosshair);
    if (showCrosshair) {
      const gapPx = `${Math.round(5 + Math.min(18, state.recoil.pitchRad * 65))}px`;
      dom.crosshairTop.style.bottom = gapPx;
      dom.crosshairBottom.style.top = gapPx;
      dom.crosshairLeft.style.right = gapPx;
      dom.crosshairRight.style.left = gapPx;
    }

    this.syncChildPresence(dom.hud, dom.hitMarker, state.hitMarkerActive);
    if (state.hitMarkerActive) {
      dom.hitMarker.className = state.hitMarkerEliminated ? 'hit-marker eliminated' : 'hit-marker';
    }

    // 4) Can & Takım
    dom.healthValue.textContent = selfPlayer ? String(selfPlayer.health) : '0';
    dom.teamValue.className = selfPlayer?.team === 'red' ? 'team-red' : 'team-blue';
    dom.teamValue.textContent = selfPlayer
      ? selfPlayer.team === 'red'
        ? 'Kırmızı'
        : 'Mavi'
      : '—';
    dom.healthBarFill.style.width = `${Math.max(0, Math.min(100, selfPlayer?.health ?? 0))}%`;

    // 5) Silah & Şarjör
    dom.weaponValue.textContent = selfPlayer?.weapon ?? '—';
    dom.ammoValue.textContent = selfPlayer ? `${selfPlayer.ammo} / ${selfPlayer.maxAmmo}` : '0 / 0';
    this.syncChildPresence(dom.weaponPanel, dom.reloadBadge, Boolean(selfPlayer?.reloading));

    // 6) Tab Skor Tablosu (kalıcı DOM düğümleri)
    const scoreboardVisible = state.scoreboardOpen && !isMatchEnd;
    dom.scoreboard.className = scoreboardVisible
      ? 'scoreboard-overlay'
      : 'scoreboard-overlay is-hidden';
    dom.scoreboard.setAttribute('aria-hidden', scoreboardVisible ? 'false' : 'true');

    const redPlayers = room?.players.filter((p) => p.team === 'red') ?? [];
    const bluePlayers = room?.players.filter((p) => p.team === 'blue') ?? [];
    dom.redHeading.textContent = `Kırmızı Takım (AK-47) (${redPlayers.length})`;
    dom.blueHeading.textContent = `Mavi Takım (M4) (${bluePlayers.length})`;

    const redKey = this.playersKey(redPlayers);
    if (redKey !== dom.lastRedKey) {
      dom.lastRedKey = redKey;
      dom.redList.replaceChildren(...this.buildPlayerItems(redPlayers));
    }

    const blueKey = this.playersKey(bluePlayers);
    if (blueKey !== dom.lastBlueKey) {
      dom.lastBlueKey = blueKey;
      dom.blueList.replaceChildren(...this.buildPlayerItems(bluePlayers));
    }

    // 7) Odadan Ayrıl düğmesi ve Paused katmanı (düğüm kimliği ve klavye odağı korunur)
    dom.leaveBtn.textContent = state.isLeaving ? 'Ayrılınıyor…' : 'Odadan Ayrıl';
    dom.leaveBtn.disabled = state.isLeaving;
    dom.pausedHeading.textContent = `ODA ${room?.roomCode ?? '—'} · HAZIR`;

    if (dom.lastPausedState !== isPaused) {
      dom.lastPausedState = isPaused;
      if (isPaused) {
        dom.leaveBtn.style.position = '';
        dom.leaveBtn.style.top = '';
        dom.leaveBtn.style.left = '';
        dom.leaveBtn.style.pointerEvents = '';
        dom.pausedActions.appendChild(dom.leaveBtn);
        this.syncChildPresence(dom.hud, dom.pausedWrap, true);
      } else {
        this.syncChildPresence(dom.hud, dom.pausedWrap, false);
        dom.leaveBtn.style.position = 'absolute';
        dom.leaveBtn.style.top = '3.35rem';
        dom.leaveBtn.style.left = '1rem';
        dom.leaveBtn.style.pointerEvents = 'auto';
        dom.hud.appendChild(dom.leaveBtn);
      }
    }

    // 8) Ölüm katmanı
    this.syncChildPresence(dom.hud, dom.elimWrap, isEliminated);
    if (isEliminated && selfPlayer && room) {
      const remainingSec =
        selfPlayer.respawnAtMs !== null
          ? Math.max(0, Math.ceil((selfPlayer.respawnAtMs - room.serverTimeMs) / 1000))
          : 3;
      const latestKill = [...room.killFeed]
        .reverse()
        .find((k) => k.victimNickname === selfPlayer.nickname);
      dom.elimInfo.textContent = latestKill
        ? `${latestKill.killerNickname} [${latestKill.weapon}] tarafından elendiniz.`
        : 'Yeniden doğma bekleniyor…';
      dom.elimCountdown.textContent = `${remainingSec} sn içinde yeniden doğacaksınız`;
    }

    // 9) Maç sonu katmanı
    this.syncChildPresence(dom.hud, dom.matchEndWrap, Boolean(isMatchEnd && room));
    if (isMatchEnd && room) {
      dom.matchEndHeading.className = room.winnerTeam === 'red' ? 'team-red' : 'team-blue';
      dom.matchEndHeading.textContent =
        room.winnerTeam === 'red' ? 'KIRMIZI TAKIM KAZANDI!' : 'MAVİ TAKIM KAZANDI!';
      dom.matchEndScore.textContent = `Final Skor: Kırmızı ${room.scores.red} – ${room.scores.blue} Mavi`;
      const resetSec =
        room.matchResetAtMs !== null
          ? Math.max(0, Math.ceil((room.matchResetAtMs - room.serverTimeMs) / 1000))
          : 5;
      dom.matchEndCountdown.textContent = `Yeni maç ${resetSec} sn içinde başlıyor…`;

      const matchPlayersKey = this.playersKey(room.players);
      if (matchPlayersKey !== dom.lastMatchEndPlayersKey) {
        dom.lastMatchEndPlayersKey = matchPlayersKey;
        const items = room.players.map((p) => {
          const li = document.createElement('li');
          li.textContent = `${p.nickname} (${p.team === 'red' ? 'Kırmızı' : 'Mavi'}) — ${p.kills}K / ${p.deaths}D`;
          return li;
        });
        dom.matchEndPlayers.replaceChildren(...items);
      }
    }

    // 10) Bağlantı kopması katmanı
    const isDisconnected = state.status === 'disconnected';
    this.syncChildPresence(dom.hud, dom.disconnectBanner, isDisconnected);
    if (isDisconnected) {
      dom.disconnectMsg.textContent = state.errorMessage ?? 'Sunucu bağlantısı koptu.';
    }

    // 11–12) Spec 0005: asset yükleme ve hata ekranları
    const asset = state.assetStatus;
    this.syncChildPresence(dom.hud, dom.assetLoadingWrap, asset.phase === 'loading');
    if (asset.phase === 'loading') {
      const pct = String(asset.progress);
      dom.assetProgressBar.setAttribute('aria-valuenow', pct);
      dom.assetProgressBar.setAttribute('aria-valuetext', `%${pct}`);
      dom.assetProgressFill.style.width = `${pct}%`;
      dom.assetProgressText.textContent = `Yükleniyor… %${pct}`;
    }
    this.syncChildPresence(dom.hud, dom.assetErrorWrap, asset.phase === 'error');
    if (asset.phase === 'error') {
      dom.assetErrorMsg.textContent = `${asset.failedAsset} yüklenemedi. Bağlantını kontrol edip yeniden dene.`;
    }
  }

  private syncChildPresence(parent: HTMLElement, child: HTMLElement, present: boolean): void {
    if (present) {
      if (child.parentElement !== parent) {
        parent.appendChild(child);
      }
    } else if (child.parentElement === parent) {
      child.remove();
    }
  }

  private playersKey(players: readonly PlayerSnapshot[]): string {
    return players
      .map((p) => `${p.id}:${p.nickname}:${p.weapon}:${p.kills}:${p.deaths}:${p.health}`)
      .join('|');
  }

  private buildPlayerItems(players: readonly PlayerSnapshot[]): HTMLLIElement[] {
    return players.map((player) => {
      const li = document.createElement('li');
      li.textContent = `${player.nickname} — ${player.weapon} · ${player.kills}K/${player.deaths}D (${player.health} HP)`;
      return li;
    });
  }
}
