/** Was der Spieler pro Bild an Eingaben liest */
export type Controls = Pick<
  Input,
  'down' | 'pressed' | 'left' | 'right' | 'leftPressed' | 'leftReleased' | 'rightPressed' | 'rightReleased' | 'mouseDX' | 'mouseDY' | 'wheel' | 'moveX' | 'moveY'
>;

/** Nichts gedrückt: die Welt läuft weiter, aber die Hände sind beschäftigt (Erzabbau). */
export const IDLE_CONTROLS: Readonly<Controls> = {
  down: () => false,
  pressed: () => false,
  left: false,
  right: false,
  leftPressed: false,
  leftReleased: false,
  rightPressed: false,
  rightReleased: false,
  mouseDX: 0,
  mouseDY: 0,
  wheel: 0,
  moveX: 0,
  moveY: 0,
};

/** Sammelt Tastatur-, Maus- und Pointer-Lock-Zustand. "pressed"/"released" gelten genau einen Frame. */
export class Input {
  private keys = new Set<string>();
  private pressedKeys = new Set<string>();

  left = false;
  right = false;
  leftPressed = false;
  leftReleased = false;
  rightPressed = false;
  rightReleased = false;

  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  /** Analoge Stick-Bewegung für Touch-Steuerung (-1..1, +Y = vorwärts) */
  moveX = 0;
  moveY = 0;
  /** Aktiv auf Touch-Geräten: verhindert doppelte Maus-Events auf der 3D-Fläche */
  touchMode = false;

  locked = false;
  /** Fallback, falls Pointer Lock vom Browser verweigert wird. */
  allowUnlocked = false;
  /** Nur im aktiven Kampf sollen Space/Tab nicht scrollen oder Fokus wandern lassen. */
  captureKeys: () => boolean = () => false;
  onLockChange: ((locked: boolean) => void) | null = null;
  onLockError: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) this.pressedKeys.add(e.code);
      this.keys.add(e.code);
      if ((e.code === 'Space' || e.code === 'Tab') && this.captureKeys()) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    const clearHeld = () => {
      this.keys.clear();
      this.pressedKeys.clear();
      this.left = false;
      this.right = false;
      this.moveX = 0;
      this.moveY = 0;
    };
    window.addEventListener('blur', clearHeld);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearHeld();
    });

    canvas.addEventListener('mousedown', (e) => {
      if (this.touchMode) return;
      if (!this.locked && !this.allowUnlocked) return;
      if (e.button === 0) {
        this.left = true;
        this.leftPressed = true;
      } else if (e.button === 2) {
        this.right = true;
        this.rightPressed = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (this.touchMode) return;
      if (e.button === 0 && this.left) {
        this.left = false;
        this.leftReleased = true;
      } else if (e.button === 2 && this.right) {
        this.right = false;
        this.rightReleased = true;
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (this.touchMode) return;
      if (!this.locked && !this.allowUnlocked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('pointerlockerror', () => {
      this.onLockError?.();
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        this.wheel += Math.sign(e.deltaY);
        e.preventDefault();
      },
      { passive: false },
    );

    document.addEventListener('pointerlockchange', () => {
      const wasLocked = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (wasLocked !== this.locked) {
        if (!this.locked) {
          this.left = false;
          this.right = false;
          this.keys.clear();
        }
        this.onLockChange?.(this.locked);
      }
    });
  }

  lock(): void {
    if (this.locked) return;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* Browser verweigert ggf. direkt nach Esc – dann bleibt das Pause-Menü offen. */
    }
  }

  unlock(): void {
    if (this.locked) document.exitPointerLock();
  }

  down(code: string): boolean {
    return this.keys.has(code);
  }

  pressed(code: string): boolean {
    return this.pressedKeys.has(code);
  }

  anyDown(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  setMove(x: number, y: number): void {
    this.moveX = x;
    this.moveY = y;
  }

  tapKey(code: string): void {
    this.pressedKeys.add(code);
  }

  setLeft(down: boolean): void {
    if (down && !this.left) {
      this.left = true;
      this.leftPressed = true;
    } else if (!down && this.left) {
      this.left = false;
      this.leftReleased = true;
    }
  }

  setRight(down: boolean): void {
    if (down && !this.right) {
      this.right = true;
      this.rightPressed = true;
    } else if (!down && this.right) {
      this.right = false;
      this.rightReleased = true;
    }
  }

  addLook(dx: number, dy: number): void {
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  clearVirtual(): void {
    this.moveX = 0;
    this.moveY = 0;
    this.left = false;
    this.right = false;
  }

  endFrame(): void {
    this.pressedKeys.clear();
    this.leftPressed = false;
    this.leftReleased = false;
    this.rightPressed = false;
    this.rightReleased = false;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
  }
}
