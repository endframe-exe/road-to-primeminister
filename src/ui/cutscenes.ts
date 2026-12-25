import gsap from 'gsap';
import {
  getOfficeById,
  getStoryCatalog,
  type StoryChapterBeat,
  type StoryOffice,
} from '../data/storyContent.ts';
import { MotionScope, isReducedMotionPreferred, type MotionWidgetController } from './gsapMotion.ts';

export const CUTSCENE_CSS = `
  .ps-story-overlay {
    position: absolute;
    top: calc(82px + env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    width: min(460px, calc(100vw - 36px));
    pointer-events: none;
    z-index: 26;
  }
  .ps-story-card {
    background: linear-gradient(155deg, rgba(15, 23, 42, 0.88), rgba(22, 42, 74, 0.88));
    border: 1px solid rgba(125, 211, 252, 0.36);
    border-radius: 20px;
    padding: 12px 16px;
    color: #f8fafc;
    backdrop-filter: blur(18px) saturate(150%);
    box-shadow: 0 18px 42px rgba(2, 6, 23, 0.58);
    pointer-events: none;
  }
  .ps-story-card button {
    pointer-events: auto;
  }
  .ps-story-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }
  .ps-story-kicker {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #7dd3fc;
  }
  .ps-story-title {
    margin: 2px 0 4px 0;
    font-size: 18px;
    font-weight: 800;
    line-height: 1.2;
  }
  .ps-villain-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: 14px;
    background: rgba(15, 23, 42, 0.65);
    border: 1px solid rgba(186, 230, 253, 0.2);
  }
  .ps-villain-crest {
    width: 44px;
    height: 44px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 20px;
    font-weight: 800;
    flex-shrink: 0;
    border: 2px solid #f8fafc;
    box-shadow: 0 0 18px rgba(168, 85, 247, 0.45);
  }
  .ps-dialogue-list {
    display: grid;
    gap: 6px;
    margin-top: 8px;
  }
  .ps-dialogue-line {
    background: rgba(30, 41, 59, 0.72);
    border-left: 3px solid #38bdf8;
    border-radius: 10px;
    padding: 6px 10px;
    font-size: 12px;
    line-height: 1.38;
  }
  .ps-promo-stage {
    display: grid;
    gap: 10px;
    margin: 12px 0 16px 0;
    text-align: center;
  }
  .ps-promo-old {
    font-size: 13px;
    color: #94a3b8;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(30, 41, 59, 0.6);
    display: inline-block;
    margin: 0 auto;
  }
  .ps-promo-badge {
    margin: 0 auto;
    padding: 14px 20px;
    border-radius: 18px;
    background: linear-gradient(135deg, rgba(30, 58, 95, 0.92), rgba(76, 29, 149, 0.78));
    border: 2px solid #facc15;
    box-shadow: 0 0 32px rgba(250, 204, 21, 0.35);
    color: #fef9c3;
  }
  .ps-result-star {
    display: inline-block;
    min-width: 34px;
    text-align: center;
  }
  .ps-dialogue-bubble {
    position: absolute;
    top: calc(78px + env(safe-area-inset-top));
    max-width: min(340px, 42vw);
    background: linear-gradient(155deg, rgba(15, 23, 42, 0.9), rgba(22, 42, 74, 0.9));
    border: 1px solid rgba(125, 211, 252, 0.48);
    border-radius: 16px;
    padding: 8px 12px;
    color: #f8fafc;
    backdrop-filter: blur(14px);
    box-shadow: 0 12px 28px rgba(2, 6, 23, 0.5);
    pointer-events: none;
    z-index: 24;
  }
  .ps-bubble-left {
    left: calc(18px + env(safe-area-inset-left));
    right: auto;
  }
  .ps-bubble-right {
    right: calc(18px + env(safe-area-inset-right));
    left: auto;
  }
  .ps-bubble-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    font-weight: 800;
    color: #7dd3fc;
    margin-bottom: 2px;
  }
  .ps-bubble-mood {
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.16);
    border: 1px solid rgba(125, 211, 252, 0.35);
    text-transform: uppercase;
    font-size: 10px;
    color: #e0f2fe;
  }
  .ps-bubble-text {
    font-size: 13px;
    line-height: 1.32;
    font-weight: 600;
    color: #f8fafc;
  }
  .ps-chapter-card {
    background: rgba(30, 41, 59, 0.72);
    border: 1px solid rgba(186, 230, 253, 0.22);
    border-radius: 18px;
    padding: 14px 16px;
    text-align: left;
    margin-bottom: 12px;
  }
  .ps-chapter-locked {
    opacity: 0.62;
    filter: grayscale(0.35);
  }
  @media (max-height: 520px) {
    .ps-dialogue-bubble {
      top: calc(56px + env(safe-area-inset-top));
      max-width: min(290px, 40vw);
      padding: 6px 10px;
    }
    .ps-bubble-text {
      font-size: 12px;
    }
    .ps-story-overlay {
      top: calc(58px + env(safe-area-inset-top));
      width: min(360px, 60vw);
    }
    .ps-story-card {
      padding: 10px 12px;
    }
    .ps-story-title {
      font-size: 15px;
    }
  }
`;

export function playScreenTransitionTimeline(containerEl: HTMLElement): MotionWidgetController {
  const scope = new MotionScope();
  const panelEl = containerEl.querySelector<HTMLElement>('.ps-panel');
  if (!panelEl) {
    return { destroy: () => scope.destroy() };
  }

  scope.trackTarget(panelEl);
  if (isReducedMotionPreferred()) {
    gsap.set(panelEl, { opacity: 1, y: 0, scale: 1 });
    return { destroy: () => scope.destroy() };
  }

  const tl = scope.trackTimeline(gsap.timeline());
  tl.fromTo(
    panelEl,
    { opacity: 0, y: 18, scale: 0.96 },
    { opacity: 1, y: 0, scale: 1, duration: 0.24, ease: 'power3.out' },
  );

  return {
    destroy() {
      scope.destroy();
    },
  };
}

export function playResultScoreStarsTimeline(
  modalEl: HTMLElement,
  finalScore: number,
  earnedStars: number,
): MotionWidgetController {
  const scope = new MotionScope();
  const scoreEl = modalEl.querySelector<HTMLElement>('[data-testid="result-score-value"]');
  const starEls = Array.from(modalEl.querySelectorAll<HTMLElement>('[data-result-star]'));
  const skipBtn = modalEl.querySelector<HTMLButtonElement>('[data-testid="result-skip-anim"]');

  for (const s of starEls) scope.trackTarget(s);

  if (isReducedMotionPreferred()) {
    if (scoreEl) scoreEl.textContent = String(finalScore);
    starEls.forEach((el, idx) => {
      el.textContent = idx < earnedStars ? '★' : '☆';
    });
    if (skipBtn) skipBtn.style.display = 'none';
    return { destroy: () => scope.destroy() };
  }

  const counter = { val: 0 };
  scope.trackTarget(counter);

  const tl = scope.trackTimeline(gsap.timeline());
  if (scoreEl) {
    scoreEl.textContent = '0';
    tl.to(counter, {
      val: finalScore,
      duration: 0.65,
      ease: 'power2.out',
      onUpdate: () => {
        scoreEl.textContent = String(Math.round(counter.val));
      },
    });
  }

  starEls.forEach((starEl, idx) => {
    const earned = idx < earnedStars;
    starEl.textContent = earned ? '★' : '☆';
    if (earned) {
      tl.fromTo(
        starEl,
        { scale: 0.2, opacity: 0.2, rotation: -18 },
        {
          scale: 1,
          opacity: 1,
          rotation: 0,
          duration: 0.34,
          ease: 'elastic.out(1, 0.48)',
        },
        idx === 0 ? '-=0.2' : '>-0.18',
      );
    }
  });

  if (skipBtn) {
    tl.call(() => {
      skipBtn.style.display = 'none';
    });
    scope.on(skipBtn, 'click', () => {
      tl.progress(1);
    });
  }

  return {
    destroy() {
      scope.destroy();
    },
  };
}

/**
 * Non-blocking Story Cutscene Overlay (Chapter Title Card -> Villain Entrance -> Dialogue Box).
 * Never pauses physics or blocks canvas slingshot input; includes instant Skip.
 */
export class NonBlockingStoryCutscene implements MotionWidgetController {
  private readonly scope = new MotionScope();
  private readonly hostEl: HTMLElement;
  private readonly tl: gsap.core.Timeline | null = null;
  private onCompleteClose: () => void;

  constructor(hostEl: HTMLElement, beat: StoryChapterBeat, onClose: () => void) {
    this.hostEl = hostEl;
    this.onCompleteClose = onClose;

    const office = getOfficeById(beat.officeId);
    const catalog = getStoryCatalog();
    const linesHtml = beat.dialogue
      .map(
        (d) => `
      <div class="ps-dialogue-line" data-cutscene-dialogue>
        <strong style="color:${d.role === 'Challenger' ? '#7dd3fc' : '#f0abfc'}">${escapeHtml(d.speaker)}</strong>
        <span style="color:#94a3b8;font-size:11px"> (${escapeHtml(d.role)})</span>:
        ${escapeHtml(d.line)}
      </div>
    `,
      )
      .join('');

    this.hostEl.style.display = 'block';
    this.hostEl.dataset.testid = 'story-cutscene-overlay';
    this.hostEl.innerHTML = `
      <div class="ps-story-card" data-cutscene-card>
        <div class="ps-story-head">
          <div data-cutscene-chapter>
            <div class="ps-story-kicker">${escapeHtml(beat.chapterNumber)} • ${escapeHtml(office.title)}</div>
            <h3 class="ps-story-title">${escapeHtml(beat.chapterTitle)}</h3>
          </div>
          <button class="ps-btn ps-btn-compact" data-cutscene="skip" data-testid="cutscene-skip">Skip</button>
        </div>
        <div class="ps-villain-row" data-cutscene-villain>
          <div class="ps-villain-crest" style="background:${beat.villainColor}">${escapeHtml(beat.villainName.charAt(0))}</div>
          <div style="text-align:left">
            <div style="font-weight:800;font-size:14px">${escapeHtml(beat.villainName)}</div>
            <div style="font-size:11px;color:#cbd5e1">${escapeHtml(beat.villainTitle)} • ${escapeHtml(beat.villainParty)}</div>
          </div>
        </div>
        <div class="ps-dialogue-list">${linesHtml}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px">
          <span style="font-size:10px;color:#94a3b8" data-testid="cutscene-satire-notice">${escapeHtml(catalog.satireNotice)}</span>
          <button class="ps-btn ps-btn-compact" data-cutscene="advance" data-testid="cutscene-fastforward">Fast-Forward</button>
        </div>
      </div>
    `;

    const cardEl = this.hostEl.querySelector<HTMLElement>('[data-cutscene-card]')!;
    const chapterEl = this.hostEl.querySelector<HTMLElement>('[data-cutscene-chapter]')!;
    const villainEl = this.hostEl.querySelector<HTMLElement>('[data-cutscene-villain]')!;
    const dialogueEls = Array.from(
      this.hostEl.querySelectorAll<HTMLElement>('[data-cutscene-dialogue]'),
    );

    this.scope.trackTarget(cardEl);
    this.scope.trackTarget(chapterEl);
    this.scope.trackTarget(villainEl);
    for (const d of dialogueEls) this.scope.trackTarget(d);

    const skipBtn = this.hostEl.querySelector<HTMLButtonElement>('[data-cutscene="skip"]');
    const ffBtn = this.hostEl.querySelector<HTMLButtonElement>('[data-cutscene="advance"]');
    if (skipBtn) {
      this.scope.on(skipBtn, 'click', () => {
        this.skip();
      });
    }
    if (ffBtn) {
      this.scope.on(ffBtn, 'click', () => {
        if (this.tl && this.tl.progress() < 1) {
          this.tl.progress(1);
        } else {
          this.skip();
        }
      });
    }

    if (isReducedMotionPreferred()) {
      return;
    }

    const tl = this.scope.trackTimeline(gsap.timeline());
    this.tl = tl;
    tl.fromTo(
      cardEl,
      { opacity: 0, x: 24, scale: 0.96 },
      { opacity: 1, x: 0, scale: 1, duration: 0.25, ease: 'power3.out' },
    )
      .addLabel('chapterTitle')
      .fromTo(
        chapterEl,
        { opacity: 0, y: -10 },
        { opacity: 1, y: 0, duration: 0.28, ease: 'power2.out' },
      )
      .addLabel('villainEntrance', '+=0.08')
      .fromTo(
        villainEl,
        { opacity: 0, x: 28, scale: 0.9 },
        { opacity: 1, x: 0, scale: 1, duration: 0.36, ease: 'back.out(1.4)' },
      )
      .addLabel('dialogue', '+=0.08')
      .fromTo(
        dialogueEls,
        { opacity: 0, y: 10 },
        { opacity: 1, y: 0, duration: 0.26, stagger: 0.14, ease: 'power2.out' },
      );
  }

  skip(): void {
    this.tl?.progress(1);
    this.destroy();
    this.onCompleteClose();
  }

  destroy(): void {
    this.hostEl.style.display = 'none';
    this.hostEl.innerHTML = '';
    this.scope.destroy();
  }
}

export function playPromotionCeremonyModal(
  modalEl: HTMLElement,
  promo: { fromOffice: StoryOffice; toOffice: StoryOffice },
  onDismiss: () => void,
): MotionWidgetController {
  const scope = new MotionScope();
  const satire = getStoryCatalog().satireNotice;

  modalEl.style.display = 'flex';
  modalEl.dataset.testid = 'promotion-modal';
  modalEl.innerHTML = `
    <div class="ps-panel" style="max-width:520px;text-align:center">
      <div class="ps-story-kicker">Promotion Ceremony • Fictional Satire</div>
      <h2 style="margin-top:4px">Promoted to Next Office!</h2>
      <div class="ps-promo-stage">
        <div class="ps-promo-old" data-promo-old>Outgoing: ${escapeHtml(promo.fromOffice.title)}</div>
        <div class="ps-promo-badge" data-promo-new>
          <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.06em;color:#fde68a">New Office</div>
          <div style="font-size:24px;font-weight:900;margin:4px 0" data-testid="promoted-office-title">${escapeHtml(promo.toOffice.title)}</div>
          <div style="font-size:13px;color:#e0f2fe">${escapeHtml(promo.toOffice.party)} • Crest: ${escapeHtml(promo.toOffice.symbol)}</div>
        </div>
      </div>
      <p style="font-size:12px;color:#94a3b8">${escapeHtml(satire)}</p>
      <div class="ps-group" style="justify-content:center">
        <button class="ps-btn ps-btn-primary" data-promo="continue" data-testid="promotion-skip">Continue</button>
      </div>
    </div>
  `;

  const oldEl = modalEl.querySelector<HTMLElement>('[data-promo-old]');
  const newEl = modalEl.querySelector<HTMLElement>('[data-promo-new]');
  const continueBtn = modalEl.querySelector<HTMLButtonElement>('[data-promo="continue"]');

  if (oldEl) scope.trackTarget(oldEl);
  if (newEl) scope.trackTarget(newEl);

  const tl = scope.trackTimeline(gsap.timeline());
  if (!isReducedMotionPreferred() && oldEl && newEl) {
    tl.fromTo(oldEl, { opacity: 1, y: 0 }, { opacity: 0.55, y: -4, duration: 0.25, ease: 'power2.out' })
      .fromTo(
        newEl,
        { opacity: 0, scale: 1.45, y: 12 },
        { opacity: 1, scale: 1, y: 0, duration: 0.52, ease: 'elastic.out(1, 0.5)' },
        '-=0.1',
      );
  }

  if (continueBtn) {
    scope.on(continueBtn, 'click', () => {
      tl.progress(1);
      scope.destroy();
      onDismiss();
    });
  }

  return {
    destroy() {
      scope.destroy();
    },
  };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export class StoryBubbleController {
  private readonly el: HTMLElement;
  private activeTimeline: gsap.core.Timeline | null = null;
  private currentLineId: string | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ps-dialogue-bubble ps-bubble-left';
    this.el.dataset.testid = 'story-bubble';
    this.el.style.display = 'none';
    root.appendChild(this.el);
  }

  getActiveLineId(): string | null {
    return this.currentLineId;
  }

  show(
    line: { id: string; speaker: string; mood: string; text: string },
    slingshotOnRight: boolean,
  ): void {
    this.activeTimeline?.kill();
    this.currentLineId = line.id;

    // Place bubble strictly on the OPPOSITE horizontal side from the slingshot
    this.el.classList.toggle('ps-bubble-left', slingshotOnRight);
    this.el.classList.toggle('ps-bubble-right', !slingshotOnRight);
    this.el.style.display = 'block';
    this.el.dataset.mood = line.mood;
    this.el.dataset.lineId = line.id;
    this.el.innerHTML = `
      <div class="ps-bubble-head">
        <span data-testid="story-bubble-speaker">${escapeHtml(line.speaker)}</span>
        <span class="ps-bubble-mood" data-testid="story-bubble-mood">${escapeHtml(line.mood)}</span>
      </div>
      <div class="ps-bubble-text" data-testid="story-bubble-text">${escapeHtml(line.text)}</div>
    `;

    const tl = gsap.timeline({
      onComplete: () => {
        this.hide();
      },
    });
    this.activeTimeline = tl;

    if (isReducedMotionPreferred()) {
      gsap.set(this.el, { opacity: 1, y: 0, scale: 1 });
      tl.to({}, { duration: 3.1 });
      return;
    }

    tl.fromTo(
      this.el,
      { opacity: 0, y: -10, scale: 0.94 },
      { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: 'back.out(1.4)' },
    )
      .to({}, { duration: 2.8 })
      .to(this.el, { opacity: 0, y: -6, duration: 0.25, ease: 'power2.in' });
  }

  hide(): void {
    this.activeTimeline?.kill();
    this.activeTimeline = null;
    this.currentLineId = null;
    this.el.style.display = 'none';
  }
}
