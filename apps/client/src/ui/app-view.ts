import type { PlayerSnapshot } from '@fps/shared';
import type { AppState, AppStateStore } from '../state.js';

/**
 * Lobi ve HUD DOM bileşeni.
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

    const title = document.createElement('h1');
    title.textContent = 'Web FPS — 5v5 Arena';
    card.appendChild(title);

    const subtitle = document.createElement('p');
    subtitle.className = 'lobby-subtitle';
    subtitle.textContent = 'Kırmızı (AK-47) ve Mavi (M4) takımlar — oda kur veya koda katıl.';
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

    const hud = document.createElement('section');
    hud.className = 'hud-screen';
    hud.setAttribute('aria-label', 'Oyun HUD');

    const topbar = document.createElement('header');
    topbar.className = 'hud-topbar';

    const stats = document.createElement('div');
    stats.className = 'hud-stats';

    stats.append(
      this.makeBadge('Oda Kodu:', room?.roomCode ?? '—', 'hud-room-code'),
      this.makeBadge(
        'Takım:',
        selfPlayer ? (selfPlayer.team === 'red' ? 'Kırmızı' : 'Mavi') : '—',
        'hud-team',
        selfPlayer?.team === 'red' ? 'team-red' : 'team-blue',
      ),
      this.makeBadge('Silah:', selfPlayer?.weapon ?? '—', 'hud-weapon'),
      this.makeBadge('Can:', selfPlayer ? String(selfPlayer.health) : '0', 'hud-health'),
    );

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.id = 'leave-room-btn';
    leaveBtn.className = 'danger';
    leaveBtn.textContent = state.isLeaving ? 'Ayrılınıyor…' : 'Odadan Ayrıl';
    leaveBtn.disabled = state.isLeaving;
    leaveBtn.addEventListener('click', () => {
      this.store.leaveRoom();
    });

    topbar.append(stats, leaveBtn);
    hud.appendChild(topbar);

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

    const teamsContainer = document.createElement('div');
    teamsContainer.className = 'hud-teams';

    const redPlayers = room?.players.filter((p) => p.team === 'red') ?? [];
    const bluePlayers = room?.players.filter((p) => p.team === 'blue') ?? [];

    teamsContainer.append(
      this.makeTeamPanel('Kırmızı Takım (AK-47)', 'team-list-red', 'team-red', redPlayers),
      this.makeTeamPanel('Mavi Takım (M4)', 'team-list-blue', 'team-blue', bluePlayers),
    );

    hud.appendChild(teamsContainer);
    this.root.replaceChildren(hud);
  }

  private makeBadge(label: string, value: string, id: string, extraClass?: string): HTMLElement {
    const span = document.createElement('span');
    span.className = 'hud-badge';
    span.textContent = label;

    const strong = document.createElement('strong');
    strong.id = id;
    if (extraClass) {
      strong.className = extraClass;
    }
    strong.textContent = value;

    span.appendChild(strong);
    return span;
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
      li.textContent = `${player.nickname} — ${player.weapon} (${player.health} HP)`;
      ul.appendChild(li);
    }

    panel.append(h2, ul);
    return panel;
  }
}
