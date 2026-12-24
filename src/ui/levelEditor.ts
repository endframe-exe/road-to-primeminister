import { CONFIG, type MaterialKind, type ProjectileKind } from '../config.ts';
import { validateLevelDefinition } from '../game/levelSchema.ts';
import type { LevelDefinition } from '../game/types.ts';
import type { EditorGhostItem } from '../render/renderer.ts';

export type EditorTool =
  | 'select'
  | 'delete'
  | 'wood-beam'
  | 'wood-pillar'
  | 'glass-panel'
  | 'stone-block'
  | 'gloop'
  | 'tnt';

export interface SelectedTarget {
  kind: 'block' | 'gloop' | 'tnt';
  index: number;
}

export class LevelEditorController {
  private draft: LevelDefinition;
  private tool: EditorTool = 'wood-pillar';
  private selected: SelectedTarget | null = null;
  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;

  constructor(initialLevel?: LevelDefinition) {
    this.draft = initialLevel
      ? structuredClone(initialLevel)
      : {
          id: `custom-${Date.now()}`,
          name: 'Custom Siege',
          description: 'Built in Pinch Siege Level Editor.',
          projectiles: ['plain', 'splitter', 'bomb'],
          blocks: [
            { x: 1080, y: 588, width: 24, height: 120, material: 'wood', angle: 0 },
            { x: 1200, y: 588, width: 24, height: 120, material: 'wood', angle: 0 },
            { x: 1140, y: 517, width: 160, height: 22, material: 'wood', angle: 0 },
          ],
          gloops: [{ x: 1140, y: 624, radius: CONFIG.gloop.radius }],
          tnts: [],
        };
  }

  getDraft(): LevelDefinition {
    return this.draft;
  }

  setDraft(level: LevelDefinition): void {
    this.draft = structuredClone(level);
    this.selected = null;
    this.dragging = false;
  }

  getTool(): EditorTool {
    return this.tool;
  }

  setTool(tool: EditorTool): void {
    this.tool = tool;
    if (tool !== 'select') {
      this.dragging = false;
    }
  }

  setLevelName(name: string): void {
    this.draft.name = name;
  }

  addProjectile(kind: ProjectileKind): void {
    if (this.draft.projectiles.length < 8) {
      this.draft.projectiles.push(kind);
    }
  }

  removeProjectile(index: number): void {
    if (this.draft.projectiles.length > 1) {
      this.draft.projectiles.splice(index, 1);
    }
  }

  deleteSelected(): boolean {
    if (!this.selected) {
      return false;
    }
    const { kind, index } = this.selected;
    if (kind === 'block') this.draft.blocks.splice(index, 1);
    if (kind === 'gloop') this.draft.gloops.splice(index, 1);
    if (kind === 'tnt') this.draft.tnts.splice(index, 1);
    this.selected = null;
    return true;
  }

  validateDraft() {
    return validateLevelDefinition(this.draft);
  }

  exportJson(): string {
    return JSON.stringify(this.draft, null, 2);
  }

  importJson(jsonText: string): { ok: true; level: LevelDefinition } | { ok: false; errors: string[] } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      return {
        ok: false,
        errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`],
      };
    }
    const check = validateLevelDefinition(parsed);
    if (!check.valid || !check.level) {
      return { ok: false, errors: check.errors };
    }
    this.setDraft(check.level);
    return { ok: true, level: check.level };
  }

  onPointerDown(x: number, y: number): void {
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const clampedY = Math.max(40, Math.min(groundTopY - 12, y));
    const clampedX = Math.max(360, Math.min(CONFIG.display.logicalWidth - 40, x));

    if (this.tool === 'select') {
      const hit = this.hitTest(x, y);
      this.selected = hit;
      if (hit) {
        const pos = this.getItemPosition(hit);
        if (pos) {
          this.dragging = true;
          this.dragOffsetX = pos.x - x;
          this.dragOffsetY = pos.y - y;
        }
      }
      return;
    }

    if (this.tool === 'delete') {
      const hit = this.hitTest(x, y);
      if (hit) {
        this.selected = hit;
        this.deleteSelected();
      }
      return;
    }

    if (this.tool === 'gloop') {
      const r = CONFIG.gloop.radius;
      const gy = Math.min(groundTopY - r, clampedY);
      this.draft.gloops.push({ x: Math.round(clampedX), y: Math.round(gy), radius: r });
      this.selected = { kind: 'gloop', index: this.draft.gloops.length - 1 };
      return;
    }

    if (this.tool === 'tnt') {
      const s = CONFIG.tnt.size;
      const ty = Math.min(groundTopY - s / 2, clampedY);
      this.draft.tnts.push({ x: Math.round(clampedX), y: Math.round(ty), size: s });
      this.selected = { kind: 'tnt', index: this.draft.tnts.length - 1 };
      return;
    }

    const blockSpec = this.toolToBlockSpec(this.tool);
    if (blockSpec) {
      const by = Math.min(groundTopY - blockSpec.height / 2, clampedY);
      this.draft.blocks.push({
        x: Math.round(clampedX),
        y: Math.round(by),
        width: blockSpec.width,
        height: blockSpec.height,
        material: blockSpec.material,
        angle: 0,
      });
      this.selected = { kind: 'block', index: this.draft.blocks.length - 1 };
    }
  }

  onPointerMove(x: number, y: number): void {
    if (!this.dragging || !this.selected) {
      return;
    }
    const groundTopY = CONFIG.physics.groundCenterY - CONFIG.physics.groundHeight / 2;
    const nx = Math.round(Math.max(360, Math.min(CONFIG.display.logicalWidth - 40, x + this.dragOffsetX)));
    const nyRaw = Math.round(Math.max(40, y + this.dragOffsetY));

    const { kind, index } = this.selected;
    if (kind === 'block') {
      const b = this.draft.blocks[index];
      if (b) {
        b.x = nx;
        b.y = Math.min(groundTopY - b.height / 2, nyRaw);
      }
    } else if (kind === 'gloop') {
      const g = this.draft.gloops[index];
      if (g) {
        const r = g.radius ?? CONFIG.gloop.radius;
        g.x = nx;
        g.y = Math.min(groundTopY - r, nyRaw);
      }
    } else if (kind === 'tnt') {
      const t = this.draft.tnts[index];
      if (t) {
        const s = t.size ?? CONFIG.tnt.size;
        t.x = nx;
        t.y = Math.min(groundTopY - s / 2, nyRaw);
      }
    }
  }

  onPointerUp(): void {
    this.dragging = false;
  }

  getOverlayItems(): EditorGhostItem[] {
    const items: EditorGhostItem[] = [];
    this.draft.blocks.forEach((b, index) => {
      items.push({
        kind: 'block',
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        material: b.material,
        selected: this.selected?.kind === 'block' && this.selected.index === index,
      });
    });
    this.draft.gloops.forEach((g, index) => {
      items.push({
        kind: 'gloop',
        x: g.x,
        y: g.y,
        radius: g.radius ?? CONFIG.gloop.radius,
        selected: this.selected?.kind === 'gloop' && this.selected.index === index,
      });
    });
    this.draft.tnts.forEach((t, index) => {
      items.push({
        kind: 'tnt',
        x: t.x,
        y: t.y,
        width: t.size ?? CONFIG.tnt.size,
        height: t.size ?? CONFIG.tnt.size,
        selected: this.selected?.kind === 'tnt' && this.selected.index === index,
      });
    });
    return items;
  }

  private toolToBlockSpec(
    tool: EditorTool,
  ): { width: number; height: number; material: MaterialKind } | null {
    switch (tool) {
      case 'wood-pillar':
        return { width: 24, height: 120, material: 'wood' };
      case 'wood-beam':
        return { width: 150, height: 22, material: 'wood' };
      case 'glass-panel':
        return { width: 20, height: 100, material: 'glass' };
      case 'stone-block':
        return { width: 32, height: 120, material: 'stone' };
      default:
        return null;
    }
  }

  private getItemPosition(target: SelectedTarget): { x: number; y: number } | null {
    if (target.kind === 'block') {
      const b = this.draft.blocks[target.index];
      return b ? { x: b.x, y: b.y } : null;
    }
    if (target.kind === 'gloop') {
      const g = this.draft.gloops[target.index];
      return g ? { x: g.x, y: g.y } : null;
    }
    const t = this.draft.tnts[target.index];
    return t ? { x: t.x, y: t.y } : null;
  }

  private hitTest(x: number, y: number): SelectedTarget | null {
    for (let i = this.draft.gloops.length - 1; i >= 0; i--) {
      const g = this.draft.gloops[i]!;
      const r = (g.radius ?? CONFIG.gloop.radius) + 6;
      if (Math.hypot(x - g.x, y - g.y) <= r) {
        return { kind: 'gloop', index: i };
      }
    }
    for (let i = this.draft.tnts.length - 1; i >= 0; i--) {
      const t = this.draft.tnts[i]!;
      const half = (t.size ?? CONFIG.tnt.size) / 2 + 4;
      if (Math.abs(x - t.x) <= half && Math.abs(y - t.y) <= half) {
        return { kind: 'tnt', index: i };
      }
    }
    for (let i = this.draft.blocks.length - 1; i >= 0; i--) {
      const b = this.draft.blocks[i]!;
      if (Math.abs(x - b.x) <= b.width / 2 + 4 && Math.abs(y - b.y) <= b.height / 2 + 4) {
        return { kind: 'block', index: i };
      }
    }
    return null;
  }
}
